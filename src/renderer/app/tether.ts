// Tethered fotograferen: elke nieuwe opname in de bewaakte map meteen openen (RAW met de gekozen
// instellingen), de vorige opname sluiten als je er niets aan veranderde, en de map in de bibliotheek zetten.
import type { DocSession } from '../doc/session';
import { addDoc, discardDoc, openForBatch } from './actions';
import { setUi, toast, ui } from './store';

const api = () => window.yelu;
const queue: string[] = [];
let busy = false;
let prev: DocSession | null = null;
const revs = new WeakMap<DocSession, number>();

export async function tetherStart(o: NonNullable<ReturnType<typeof ui>['tether']>) {
  await api().tetherStart(o.dir);
  setUi({ tether: { ...o, count: 0, last: null } });
  // de map ook in de bibliotheek, zodat je achteraf kunt kiezen en beoordelen
  const lib = await api().libLoad();
  if (!lib.folders.includes(o.dir)) await api().libSave({ ...lib, folders: [...lib.folders, o.dir] });
  toast(`Tethering gestart. Nieuwe opnamen in ${o.dir} openen hier vanzelf.`, 'info');
}

export async function tetherStop() {
  await api().tetherStop();
  const t = ui().tether;
  setUi({ tether: null });
  prev = null;
  if (t) toast(`Tethering gestopt na ${t.count} opname${t.count === 1 ? '' : 'n'}.`, 'info');
}

/** Aangeroepen voor elk nieuw bestand; werkt ze één voor één af. */
export function onTetherFile(p: string) {
  if (!ui().tether) return;
  queue.push(p);
  void drain();
}

async function drain() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      // bij een snelle reeks alleen de laatste openen; de rest staat in de bibliotheek
      const skipped = queue.splice(0, queue.length - 1).length;
      const p = queue.shift()!;
      const t = ui().tether;
      if (!t) break;
      try {
        let raw = t.raw;
        let settings: Record<string, unknown> | null = null;
        if (raw.mode === 'preset' && raw.presetId) settings = (await api().presetList()).find((x) => x.id === raw.presetId)?.settings ?? null;
        if (raw.mode === 'preset' && !settings) raw = { mode: 'sidecar' };
        const d = await openForBatch(p, raw, settings, new AbortController().signal);
        const old = prev;
        addDoc(d);
        prev = d;
        // vorige opname sluiten als ze ongewijzigd is (anders blijft ze open)
        if (t.closePrev && old && ui().docs.includes(old) && old.history.entries.length === revs.get(old)) await discardDoc(old);
        revs.set(d, d.history.entries.length);
        setUi({ tether: { ...t, count: t.count + 1 + skipped, last: p.split(/[\\/]/).pop() ?? p } });
      } catch (e) {
        toast(`Opname ${p.split(/[\\/]/).pop()} kon niet geopend worden: ${String((e as Error)?.message ?? e)}`, 'error');
      }
    }
  } finally {
    busy = false;
  }
}
