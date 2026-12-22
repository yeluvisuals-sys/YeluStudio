// Bewerkingen overzetten: RAW-instellingen kopiëren/plakken, naar alle open foto's, en virtuele kopieën.
import type { RawSettings } from '../../shared/api';
import { DocSession } from '../doc/session';
import { activeDoc, runTask, setUi, toast, ui } from './store';
import { addDoc } from './actions';
import { cropDocument } from '../doc/cropOps';
import { ensureRawClean } from './rawAi';
import { applyRawStep, rawLayer } from './automation';

const api = () => window.yelu;

/** Wat er bij plakken meegaat: alles behalve bijsnijden en rechtzetten (dat hoort bij één foto). */
let clip: Omit<RawSettings, 'geometry'> | null = null;

function settingsOf(d: DocSession | null): RawSettings {
  const l = d && rawLayer(d);
  if (!l || l.kind !== 'pixel' || !l.raw) throw new Error('Deze foto heeft geen RAW-laag om instellingen van te kopiëren.');
  return l.raw.settings;
}

export function copyRawSettings() {
  const { geometry: _g, ...rest } = settingsOf(activeDoc());
  clip = structuredClone(rest);
  setUi({ rev: ui().rev + 1 });
  toast('RAW-instellingen gekopieerd (zonder bijsnijden en rechtzetten).', 'info');
}

export const hasRawClipboard = () => clip !== null;

async function pasteInto(d: DocSession, signal?: AbortSignal) {
  if (!clip) throw new Error('Kopieer eerst de instellingen van een foto (Ctrl+Shift+C).');
  const cur = settingsOf(d);
  await applyRawStep(d, { ...cur, ...structuredClone(clip), geometry: cur.geometry }, signal);
}

export function pasteRawSettings() {
  const d = activeDoc();
  if (!d) return;
  return runTask('RAW-instellingen plakken', (_p, signal) => pasteInto(d, signal));
}

/** Synchroniseren: plakken in alle open documenten met een RAW-laag (behalve het actieve). */
export function pasteRawSettingsAll() {
  const docs = ui().docs.filter((d) => d !== activeDoc() && rawLayer(d));
  if (!docs.length) throw new Error('Er zijn geen andere open RAW-foto\u2019s.');
  return runTask(`Instellingen naar ${docs.length} foto's`, async (p, signal) => {
    for (let i = 0; i < docs.length; i++) {
      p(i / docs.length);
      await pasteInto(docs[i], signal);
    }
  });
}

/** Virtuele kopie: hetzelfde RAW-bestand nog eens openen met de huidige instellingen, om een tweede versie te maken. */
export function virtualCopy() {
  const d = activeDoc();
  const settings = structuredClone(settingsOf(d));
  const gpu = ui().gpu;
  if (!d || !gpu) return;
  return runTask('Virtuele kopie maken', async (_p, signal) => {
    const src = await api().sessionSourcePath(d.id);
    if (!src) throw new Error('Het originele RAW-bestand is niet bij dit document bewaard.');
    await api().rawOpen(src);
    await ensureRawClean(src, settings, _p, signal);
    const r = await api().rawRender(src, settings, d.state.space, null);
    if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    const c = await DocSession.fromRaw(gpu, api(), src, r, d.state.space, settings);
    // zelfde uitsnede als het origineel
    for (const k of rawLayer(d)?.raw?.crops ?? []) await cropDocument(c, k, 'Bijsnijden', undefined, signal);
    c.history.reset({ ...c.state, title: `${d.state.title} (kopie)` }, 'Virtuele kopie');
    addDoc(c);
  });
}
