// Bestand > Scripts > Script uitvoeren: een eigen .js-bestand dat YeluStudio bestuurt via `yelu`.
// Elke yelu-functie geeft een belofte terug: zet er altijd `await` voor. Voorbeeld:
//   const d = await yelu.doc();
//   if (d.height > d.width) await yelu.run('image.rot90');
//   await yelu.filter('unsharpMask', { amount: 80, radius: 1.2, threshold: 2 });
//   await yelu.adjust('exposure', { exposure: 0.3 });
//   await yelu.action('Mijn look');
import { defaultAdjustment, type Adjustment } from '../../core/adjust';
import { applyFilter } from '../doc/filterOps';
import { selectShape } from '../doc/selectionOps';
import { flatList } from '../../core/document';
import { FILTER_BY_ID } from './filters';
import { playAction } from './automation';
import { activeDoc, confirmDialog, runTask, toast, ui } from './store';
import { runAsync } from './actions';

/** De functies die een script krijgt. Alles werkt op de actieve foto. */
function scriptApi(signal: AbortSignal, log: string[]) {
  const doc = () => {
    if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    const d = activeDoc();
    if (!d) throw new Error('er is geen foto open');
    return d;
  };
  return Object.freeze({
    /** gegevens van de actieve foto */
    doc: () => {
      const d = doc();
      return { name: d.title, width: d.state.width, height: d.state.height, space: d.state.space, layers: flatList(d.state.layers).map((l) => l.name), activeLayer: d.activeLayer?.name ?? null };
    },
    /** een menuopdracht uitvoeren, met dezelfde naam als in Sneltoetsen (bv. 'image.rot90') */
    run: async (id: string) => {
      doc();
      await runAsync(String(id));
    },
    /** een filter met instellingen, zoals in het filtervenster */
    filter: async (id: string, values: Record<string, number> = {}) => {
      const d = doc();
      const spec = FILTER_BY_ID[id];
      if (!spec) throw new Error(`onbekend filter "${id}"`);
      const v = Object.fromEntries(spec.params.map((p) => [p.key, p.def]));
      await applyFilter(d, spec.build({ ...v, ...values } as never), spec.nl, undefined, signal, { spec: id, values: { ...v, ...values } as never });
    },
    /** een aanpassingslaag, bv. adjust('exposure', { exposure: 0.5 }) */
    adjust: async (type: string, settings: Record<string, unknown> = {}, name?: string) => {
      const d = doc();
      const a = { ...defaultAdjustment(type as Adjustment['type']), ...settings } as Adjustment;
      d.addAdjustment(a, name ?? type);
    },
    /** rechthoek selecteren, in delen van de breedte en hoogte (0..1) */
    selectRect: async (x: number, y: number, w: number, h: number) => {
      const d = doc();
      const W = d.state.width, H = d.state.height;
      await selectShape(d, [[[x * W, y * H], [(x + w) * W, y * H], [(x + w) * W, (y + h) * H], [x * W, (y + h) * H]]], 'replace', 'Script: selectie');
    },
    /** een opgenomen actie afspelen (op naam) */
    action: async (name: string) => {
      const d = doc();
      const a = (ui().prefs.actions ?? []).find((x) => x.name === name);
      if (!a) throw new Error(`actie "${name}" niet gevonden`);
      await playAction(d, a, runAsync, signal);
    },
    /** een melding onderaan tonen */
    log: (...msg: unknown[]) => {
      const t = msg.map(String).join(' ');
      log.push(t);
      toast(t, 'info');
    },
  });
}

export async function runScriptFile() {
  const f = await window.yelu.openScript();
  if (!f) return;
  const ok = await confirmDialog({
    title: 'Script uitvoeren',
    text: `"${f.name}" uitvoeren? Een script kan alles wat in de menu's zit op je open foto's. Voer alleen scripts uit die je zelf schreef of vertrouwt.`,
    buttons: [{ label: 'Annuleren', value: 'no' }, { label: 'Uitvoeren', value: 'yes', primary: true }],
  });
  if (ok !== 'yes') return;
  await runScript(f.name, f.code);
}

export async function runScript(name: string, code: string) {
  const log: string[] = [];
  const r = await runTask(`Script ${name}`, async (_p, signal) => {
    const api = scriptApi(signal, log) as unknown as Record<string, (...a: unknown[]) => unknown>;
    (window as any).__yeluScript = {
      call: async (fn: string, args: unknown[]) => {
        try {
          if (!(fn in api)) throw new Error(`onbekende functie yelu.${fn}`);
          return { ok: true, value: await api[fn](...args) };
        } catch (e: any) {
          return { ok: false, error: String(e?.message ?? e) };
        }
      },
    };
    try {
      return await window.yelu.runScriptCode(code);
    } finally {
      delete (window as any).__yeluScript;
    }
  });
  if (r?.ok) toast(`Script "${name}" klaar.`, 'info');
  else if (r) toast(`Script "${name}" is niet gelukt: ${r.error}`, 'error', 9000);
  return log;
}
