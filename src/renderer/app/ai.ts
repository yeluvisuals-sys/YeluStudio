// Lokale AI in de interface: modellen downloaden (alleen na toestemming), selecteren met een klik,
// onderwerp selecteren, achtergrond verwijderen en object verwijderen. Alles draait op deze computer.
import type { AiModelInfo } from '../../shared/api';
import type { SelectMode } from '../../core/selection';
import type { Selection } from '../../core/document';
import { TILE } from '../../core/document';
import type { DocSession } from '../doc/session';
import { confirmDialog, runTask, setUi, toast } from './store';
import { prepareImage } from '../doc/smartSelect';
import { combine, setSelection } from '../doc/selectionOps';
import { scatterMask } from '../doc/region';
import { aiRemoveObject } from '../doc/retouchOps';

const api = () => window.yelu;
const mb = (b: number) => `${Math.round(b / 1e6)} MB`;

let progressHook: ((p: { id: string; done: number; total: number }) => void) | null = null;
let listening = false;

/**
 * Geeft de map van een model terug. Staat het er nog niet, dan vragen we eerst toestemming om het
 * (eenmalig) te downloaden; geen toestemming = null.
 */
export async function ensureModel(id: string): Promise<string | null> {
  const models = await api().aiModels();
  const m = models.find((x) => x.id === id);
  if (!m) throw new Error(`Onbekend AI-model: ${id}`);
  if (m.installed) return m.dir;
  const ok = await confirmDialog({
    title: `${m.title}: model downloaden`,
    text:
      `Voor deze functie is het AI-model ${m.en} nodig (${mb(m.bytes)}). ${m.purpose}\n\n` +
      `Het wordt één keer gedownload van huggingface.co en blijft daarna op deze computer. ` +
      `Je foto's gaan nooit naar buiten: alles wordt hier berekend.\n\nLicentie: ${m.licence} (commercieel gebruik toegestaan).`,
    buttons: [
      { label: 'Niet nu', value: 'no' },
      { label: `Downloaden (${mb(m.bytes)})`, value: 'yes', primary: true },
    ],
  });
  if (ok !== 'yes') return null;
  const r = await download(m);
  return r?.installed ? r.dir : null;
}

function download(m: AiModelInfo) {
  if (!listening) {
    listening = true;
    api().onAiProgress((p) => progressHook?.(p));
  }
  return runTask(`${m.title}: model downloaden`, async (progress, signal) => {
    progressHook = (p) => {
      if (p.id === m.id) progress(p.total ? p.done / p.total : 0);
    };
    const stop = () => void api().aiModelCancel(m.id);
    signal.addEventListener('abort', stop);
    try {
      const r = await api().aiModelDownload(m.id);
      toast(`${m.title}: model staat klaar.`, 'info');
      return r;
    } catch (e: any) {
      if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
      throw e;
    } finally {
      signal.removeEventListener('abort', stop);
      progressHook = null;
    }
  });
}

/** Stuurt een AI-opdracht die het beeld van het document nodig heeft; stuurt het beeld opnieuw als de beeldmotor het kwijt is. */
async function withImage(d: DocSession, op: 'ai_select' | 'ai_subject', params: Record<string, unknown>, progress?: (f: number) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
  let key = await prepareImage(d, progress, signal);
  try {
    return await d.api.engineOp(op, { ...params, key, tile: TILE }, new ArrayBuffer(0));
  } catch (e) {
    if (!String(e).includes('geen beeld')) throw e;
    key = await prepareImage(d, progress, signal, true);
    return d.api.engineOp(op, { ...params, key, tile: TILE }, new ArrayBuffer(0));
  }
}

/** Maskerantwoord van de beeldmotor (vak + halve waarden) als selectievorm. */
function toShape(d: DocSession, res: ArrayBuffer): Selection | null {
  const [x, y, w, h] = new Uint32Array(res, 0, 4);
  if (!w || !h) return null;
  const all = scatterMask(d, new Uint16Array(res, 16, w * h), { x, y, w, h });
  const tiles = Object.fromEntries(Object.entries(all).filter(([, r]) => !(typeof r === 'object' && r.solid <= 0)));
  return Object.keys(tiles).length ? { tiles } : null;
}

// ---- Objectselectie (klikken) -------------------------------------------------------------

interface ObjectState {
  doc: DocSession;
  points: [number, number, number][];
  base: Selection | null;
  mode: SelectMode;
  result: Selection | null;
}
let current: ObjectState | null = null;

/** Wordt de volgende klik een nieuw object, of verfijnt hij het laatste? (voor de hulptekst) */
export const objectActive = (d: DocSession) => !!current && current.doc === d && current.result === (d.history.current.selection ?? null);

export function objectReset() {
  current = null;
}

/**
 * Klik met Objectselectie. Gewone klik: selecteer wat er staat (of, vlak na een klik, verfijn
 * dat object). Shift-klik: nog een object erbij. Alt-klik: dit stuk hoort er niet bij.
 */
export async function objectClick(d: DocSession, p: [number, number], alt: boolean, shift: boolean) {
  const dir = await ensureModel('sam2-small');
  if (!dir) return;
  const sel = d.history.current.selection ?? null;
  const go = !shift && objectActive(d);
  if (!go) {
    const mode: SelectMode = shift ? 'add' : alt ? 'subtract' : 'replace';
    if (mode === 'subtract' && !sel) return toast('Er is nog geen selectie om iets van af te trekken.', 'warning');
    current = { doc: d, points: [], base: mode === 'replace' ? null : sel, mode, result: null };
  }
  const st = current!;
  st.points.push([p[0], p[1], go && alt ? 0 : 1]);
  await runTask('Objectselectie', async (progress, signal) => {
    const res = await withImage(d, 'ai_select', { model: dir, points: st.points }, (f) => progress(f * 0.5), signal);
    if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    const shape = toShape(d, res);
    const next = await combine(d, st.base, shape, st.mode);
    setSelection(d, next, 'Objectselectie');
    st.result = d.history.current.selection ?? null;
  });
}

// ---- Onderwerp en achtergrond ----------------------------------------------------------------

async function subjectShape(d: DocSession, progress: (f: number) => void, signal: AbortSignal): Promise<Selection | null> {
  const dir = await ensureModel('birefnet-lite');
  if (!dir) return null;
  const res = await withImage(d, 'ai_subject', { model: dir }, (f) => progress(f * 0.3), signal);
  if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  return toShape(d, res);
}

/** Selecteren > Onderwerp: selecteert het belangrijkste onderwerp (auto, persoon, product). */
export async function selectSubject(d: DocSession, mode: SelectMode = 'replace') {
  const dir = await ensureModel('birefnet-lite');
  if (!dir) return;
  await runTask('Onderwerp selecteren', async (progress, signal) => {
    const shape = await subjectShape(d, progress, signal);
    if (!shape) return toast('Er is geen duidelijk onderwerp gevonden.', 'warning');
    setSelection(d, await combine(d, d.history.current.selection ?? null, shape, mode), 'Onderwerp selecteren');
  });
}

/** Laag > Achtergrond verwijderen: een laagmasker dat alleen het onderwerp toont (niets wordt gewist). */
export async function removeBackground(d: DocSession) {
  const l = d.activeLayer;
  if (!l || l.kind !== 'pixel') return toast('Kies een pixellaag.', 'warning');
  if (l.mask) return toast('Deze laag heeft al een masker. Verwijder het eerst, of maak een kopie van de laag.', 'warning');
  const dir = await ensureModel('birefnet-lite');
  if (!dir) return;
  await runTask('Achtergrond verwijderen', async (progress, signal) => {
    const shape = await subjectShape(d, progress, signal);
    if (!shape) return toast('Er is geen duidelijk onderwerp gevonden.', 'warning');
    setSelection(d, shape, 'Onderwerp selecteren');
    await d.addMask(false);
    setSelection(d, null, 'Deselecteren');
  });
}

/** Bewerken > Object verwijderen: vult de selectie opnieuw in met het LaMa-model. */
export async function removeObject(d: DocSession) {
  if (!d.history.current.selection) return toast('Selecteer eerst wat weg moet (bv. met Objectselectie of de lasso).', 'warning');
  const dir = await ensureModel('lama');
  if (!dir) return;
  await runTask('Object verwijderen', (progress, signal) => aiRemoveObject(d, dir, progress, signal));
}

/** Voor het instellingenvenster: welke modellen staan er, en hoe groot zijn ze. */
export const listModels = () => api().aiModels();
export async function deleteModel(id: string) {
  await api().aiModelRemove(id);
  setUi({});
}
