// Lokale AI in de interface: modellen downloaden (alleen na toestemming), selecteren met een klik,
// onderwerp selecteren, achtergrond verwijderen en object verwijderen. Alles draait op deze computer.
import type { AiModelInfo } from '../../shared/api';
import type { SelectMode } from '../../core/selection';
import type { Selection } from '../../core/document';
import { TILE, allTileKeys, find, flatList, insertLayer, newAdjustLayer, newGroup, newId, type Mask, type MaskTileRef, type PixelLayer } from '../../core/document';
import { fromHalf, toHalf } from '../../core/half';
import { activePixelLayer, filteredLayer, renderSmart } from '../doc/filterOps';
import { invertMaskTiles } from '../gpu/brush';
import type { DocSession } from '../doc/session';
import { confirmDialog, runTask, setUi, toast, ui } from './store';
import { prepareImage } from '../doc/smartSelect';
import { agreement, blobs, pickBlobs, type Blob } from '../../core/findObjects';
import type { ObjectAction } from '../../core/promptPlan';
import { combine, modifiedSelection, selectionToLayer, setSelection } from '../doc/selectionOps';
import { gatherMask, scatterMask } from '../doc/region';
import { aiRemoveObject } from '../doc/retouchOps';
import { selectionWithShadow } from '../doc/sceneOps';
import { SKY_PRESETS, renderSky } from '../doc/skies';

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
export async function withImage(d: DocSession, op: 'ai_select' | 'ai_subject' | 'ai_sky' | 'ai_text' | 'ai_depth' | 'ai_faces' | 'ai_face_mask', params: Record<string, unknown>, progress?: (f: number) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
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
export function toShape(d: DocSession, res: ArrayBuffer): Selection | null {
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

// ---- Selecteren met tekst (CLIPSeg) ----------------------------------------------------------

// Het model kent alleen Engels: veelgebruikte Nederlandse woorden worden vertaald.
const NL_EN: Record<string, string> = {
  auto: 'car', wagen: 'car', autos: 'cars', "auto's": 'cars', persoon: 'person', mens: 'person', mensen: 'people', personen: 'people', man: 'man', vrouw: 'woman', kind: 'child', kinderen: 'children',
  lucht: 'sky', hemel: 'sky', wolk: 'cloud', wolken: 'clouds', boom: 'tree', bomen: 'trees', gras: 'grass', gazon: 'lawn', struik: 'bush', bloem: 'flower', bloemen: 'flowers', plant: 'plant', planten: 'plants',
  huis: 'house', gebouw: 'building', raam: 'window', ramen: 'windows', deur: 'door', dak: 'roof', muur: 'wall', vloer: 'floor', plafond: 'ceiling', trap: 'stairs', keuken: 'kitchen', zwembad: 'swimming pool',
  tafel: 'table', stoel: 'chair', zetel: 'couch', bank: 'couch', bed: 'bed', lamp: 'lamp', spiegel: 'mirror', kast: 'cabinet', tv: 'television', televisie: 'television', schilderij: 'painting', tapijt: 'rug',
  weg: 'road', straat: 'street', stoep: 'sidewalk', oprit: 'driveway', water: 'water', zee: 'sea', meer: 'lake', rivier: 'river', strand: 'beach', berg: 'mountain', bergen: 'mountains', zand: 'sand', sneeuw: 'snow', ijs: 'ice',
  wiel: 'wheel', wielen: 'wheels', velg: 'rim', velgen: 'rims', band: 'tire', banden: 'tires', koplamp: 'headlight', koplampen: 'headlights', nummerplaat: 'license plate', kentekenplaat: 'license plate', kenteken: 'license plate', motorkap: 'hood', voorruit: 'windshield',
  fiets: 'bicycle', motor: 'motorcycle', hond: 'dog', kat: 'cat', paard: 'horse', vogel: 'bird', gezicht: 'face', haar: 'hair', ogen: 'eyes', hand: 'hand', handen: 'hands', kleding: 'clothes', schaduw: 'shadow', schaduwen: 'shadows', weerspiegeling: 'reflection', reflectie: 'reflection',
  rood: 'red', rode: 'red', blauw: 'blue', blauwe: 'blue', groen: 'green', groene: 'green', geel: 'yellow', gele: 'yellow', wit: 'white', witte: 'white', zwart: 'black', zwarte: 'black', grijs: 'gray', grijze: 'gray',
  de: '', het: '', een: '', en: 'and', met: 'with', op: 'on', in: 'in', links: 'left', rechts: 'right', grote: 'big', kleine: 'small',
};
export const translatePrompt = (p: string) =>
  p
    .toLowerCase()
    .split(/\s+/)
    .map((w) => (w in NL_EN ? NL_EN[w] : w))
    .filter(Boolean)
    .join(' ');

async function textShape(d: DocSession, prompt: string, threshold: number, progress: (f: number) => void, signal: AbortSignal, minPx?: number, crop?: [number, number, number, number], relative = false): Promise<Selection | null> {
  const dir = await ensureModel('clipseg');
  if (!dir) return null;
  const res = await withImage(d, 'ai_text', { model: dir, prompt: translatePrompt(prompt), threshold, min_px: minPx, crop, relative }, (f) => progress(f * 0.5), signal);
  if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  return toShape(d, res);
}

const AREA = /\b(sky|clouds?|grass|lawn|water|sea|lake|river|beach|sand|snow|ice|road|street|sidewalk|driveway|floor|ceiling|walls?|mountains?|shadows?|reflection|hair|trees)\b/;
/** Selecteren > Met tekst: selecteert wat je beschrijft. */
export async function selectByText(d: DocSession, prompt: string, mode: SelectMode = 'replace', threshold = 0.4) {
  const clip = await ensureModel('clipseg');
  if (!clip) return;
  await runTask('Selecteren met tekst', async (progress, signal) => {
    const words = translatePrompt(prompt);
    const hit = await findByText(d, clip, words, [threshold], (f) => progress(f * 0.5), signal);
    // een voorwerp krijgt een precieze omtrek; lucht, gras of water heeft geen vorm om te volgen
    const sam = AREA.test(words) ? undefined : (await api().aiModels()).find((m) => m.id === 'sam2-small' && m.installed)?.dir;
    const shape = !hit ? null : sam ? await fineShape(d, sam, hit.rough, hit.found, (f) => progress(0.5 + f * 0.5), signal) : toShape(d, hit.rough);
    if (!shape) return toast(`Niets gevonden voor "${prompt}". Probeer een ander woord, of in het Engels.`, 'warning');
    setSelection(d, await combine(d, d.history.current.selection ?? null, shape, mode), `Selecteren: ${prompt}`);
  });
}

/** Bewerken > Mensen verwijderen: zoekt personen, maakt de selectie wat ruimer en vult ze weg. */
export async function removePeople(d: DocSession) {
  if (!(await ensureModel('clipseg'))) return;
  const lama = await ensureModel('lama');
  if (!lama) return;
  await runTask('Mensen verwijderen', async (progress, signal) => {
    const shape = await textShape(d, 'person', 0.35, (f) => progress(f * 0.5), signal);
    if (!shape) return toast('Er zijn geen mensen gevonden in deze foto.', 'warning');
    const st = d.history.current;
    const grown = (await modifiedSelection(d, shape, 'expand', Math.max(4, Math.round(Math.max(st.width, st.height) / 250)), signal)) ?? shape;
    setSelection(d, grown, 'Mensen selecteren');
    await aiRemoveObject(d, lama, (f) => progress(0.5 + f * 0.5), signal);
  });
}

// ---- Onderwerp en achtergrond ----------------------------------------------------------------

export async function subjectShape(d: DocSession, progress: (f: number) => void, signal: AbortSignal): Promise<Selection | null> {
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
export async function removeObject(d: DocSession, shadow = false) {
  if (!d.history.current.selection) return toast('Selecteer eerst wat weg moet (bv. met Objectselectie of de lasso).', 'warning');
  const dir = await ensureModel('lama');
  if (!dir) return;
  if (!shadow) return void (await runTask('Object verwijderen', (progress, signal) => aiRemoveObject(d, dir, progress, signal)));
  await runTask('Object met schaduw verwijderen', (progress, signal) =>
    d.atomic('Object met schaduw verwijderen (AI)', async () => {
      const all = await selectionWithShadow(d, d.history.current.selection!, signal);
      if (all) setSelection(d, all, 'Selectie uitbreiden met schaduw');
      else toast('Er is geen schaduw of spiegeling gevonden; alleen het voorwerp zelf wordt verwijderd.', 'info');
      await aiRemoveObject(d, dir, progress, signal);
    }),
  );
}

/** Selecteren > Uitbreiden met schaduw: neemt de schaduw of spiegeling van het voorwerp mee. */
export async function addShadowToSelection(d: DocSession) {
  if (!d.history.current.selection) return toast('Selecteer eerst een voorwerp (bv. met Objectselectie).', 'warning');
  await runTask('Schaduw zoeken', async (_p, signal) => {
    const s = await selectionWithShadow(d, d.history.current.selection!, signal);
    if (!s) return toast('Er is geen schaduw of spiegeling gevonden bij dit voorwerp.', 'info');
    setSelection(d, s, 'Selectie uitbreiden met schaduw');
  });
}

/** Voor het instellingenvenster: welke modellen staan er, en hoe groot zijn ze. */
export const listModels = () => api().aiModels();
export async function deleteModel(id: string) {
  await api().aiModelRemove(id);
  setUi({});
}

/** Keert maskertegels om (ontbrekende tegels = 0 worden met fill 1 opgevangen). */
export async function invertTiles(d: DocSession, tiles: Record<string, MaskTileRef>): Promise<Record<string, MaskTileRef>> {
  const ids = Object.values(tiles).filter((t): t is string => typeof t === 'string');
  const map = await invertMaskTiles(d.gpu, d.tiles, ids);
  const out: Record<string, MaskTileRef> = {};
  for (const [k, t] of Object.entries(tiles)) out[k] = typeof t === 'string' ? map.get(t)! : { solid: 1 - t.solid };
  return out;
}

// ---- Lucht vervangen ------------------------------------------------------------------------

/** Verkleint een RGBA-half-beeld met een geheel getal (blokgemiddelde). */
function shrink(px: Uint16Array, w: number, h: number, k: number): { px: Uint16Array; w: number; h: number } {
  if (k <= 1) return { px, w, h };
  const W = Math.floor(w / k), H = Math.floor(h / k);
  const lut = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) lut[i] = fromHalf(i);
  const out = new Uint16Array(W * H * 4);
  const acc = new Float32Array(4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      acc.fill(0);
      for (let yy = 0; yy < k; yy++) {
        let o = ((y * k + yy) * w + x * k) * 4;
        for (let xx = 0; xx < k; xx++, o += 4) for (let c = 0; c < 4; c++) acc[c] += lut[px[o + c]];
      }
      const n = k * k, q = (y * W + x) * 4;
      for (let c = 0; c < 4; c++) out[q + c] = toHalf(acc[c] / n);
    }
  return { px: out, w: W, h: H };
}

/** Gemiddelde kleur van het onderste derde van de lucht (de horizon kleurt de voorgrond). */
function horizonColor(px: Uint16Array, w: number, h: number): [number, number, number] {
  const s = [0, 0, 0];
  let n = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 40000)));
  for (let y = Math.floor((h * 2) / 3); y < h; y += step)
    for (let x = 0; x < w; x += step) {
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) s[c] += fromHalf(px[o + c]);
      n++;
    }
  return [s[0] / n, s[1] / n, s[2] / n];
}

/**
 * Bewerken > Lucht vervangen: zoekt de lucht en zet er een gekozen luchtfoto in. Alles blijft
 * aanpasbaar: een groep met de lucht als slim object (Ctrl+T om te verschuiven of te schalen) met
 * een laagmasker, en een kleurbalanslaag die de voorgrond iets in de kleur van de nieuwe lucht zet.
 */
export async function replaceSky(d: DocSession, preset?: string) {
  const dir = await ensureModel('skyseg');
  if (!dir) return;
  const sky = preset ? SKY_PRESETS.find((p) => p.id === preset) : undefined;
  const file = sky ? null : (await api().openImageDialog())?.[0];
  if (!sky && !file) return;
  await runTask('Lucht vervangen', async (progress, signal) => {
    const found = await findSky(d, dir, progress, signal);
    if (!found) return toast('Er is geen lucht gevonden in deze foto.', 'warning');
    let src: { name: string; px: Uint16Array; w: number; h: number };
    if (sky) src = { name: sky.nl.toLowerCase(), ...renderSky(sky, d.state.space) };
    else {
      const img = await api().decodeImage(file!, d.state.space);
      src = { name: img.name.replace(/\.[^.]+$/, ''), px: new Uint16Array(img.pixels), w: img.info.width, h: img.info.height };
    }
    if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    progress(0.6);
    const layers = await skyLayers(d, found, src, progress, signal);
    insertGroup(d, newGroup('Lucht vervangen', [...layers]), layers[1].id, 'Lucht vervangen');
    progress(1);
    toast('Lucht vervangen. Verschuif of schaal de lucht met Ctrl+T; het masker en de voorgrondkleur kun je bijwerken.', 'info');
  });
}

type SkyFound = { shape: Selection; sy: number; sh: number };

async function findSky(d: DocSession, dir: string, progress: (f: number) => void, signal: AbortSignal): Promise<SkyFound | null> {
  const res = await withImage(d, 'ai_sky', { model: dir }, (f) => progress(f * 0.3), signal);
  if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  const [, sy, , sh] = new Uint32Array(res, 0, 4);
  const shape = toShape(d, res);
  progress(0.4);
  return shape ? { shape, sy, sh } : null;
}

function insertGroup(d: DocSession, g: ReturnType<typeof newGroup>, activeId: string, label: string) {
  const st = d.history.current;
  const f = find(st.layers, st.activeLayerId);
  const parentId = f?.parent?.id ?? null, index = f ? f.index : 0;
  d.commit({ ...st, layers: insertLayer(st.layers, parentId, index, { ...g, expanded: true }), activeLayerId: activeId, editMask: false }, label);
}

/** De lucht als slim object met masker, plus een kleurbalans van de voorgrond naar de horizonkleur. */
async function skyLayers(d: DocSession, found: SkyFound, img: { name: string; px: Uint16Array; w: number; h: number }, progress: (f: number) => void, signal: AbortSignal) {
  const { shape, sy, sh } = found;
  const st0 = d.history.current;
  const W = st0.width, H = st0.height;
  // bron binnen het document houden (slim object), daarna schalen via de transformatie
  const k = Math.max(1, Math.ceil(Math.max(img.w / W, img.h / H)));
  const small = shrink(img.px, img.w, img.h, k);
  const ox = Math.floor((W - small.w) / 2), oy = Math.floor((H - small.h) / 2);
  let sky = d.smartLayer(`Lucht: ${img.name}`, new Uint8Array(small.px.buffer), small.w, small.h, ox, oy);
  // de lucht bedekt de hele breedte en loopt 8 % voorbij de laagste lucht
  const need = Math.min(H, (sy + sh) * 1.08);
  let tw = W, th = (W * small.h) / small.w;
  if (th < need) {
    th = need;
    tw = (th * small.w) / small.h;
  }
  const x0 = (W - tw) / 2;
  const quad: [number, number][] = [[x0, 0], [x0 + tw, 0], [x0 + tw, th], [x0, th]];
  const smart = { ...sky.smart!, transform: { quad } };
  const tiles = await renderSmart(d, smart, (f) => progress(0.6 + f * 0.3), signal);
  sky = { ...sky, smart, tiles, mask: { tiles: { ...shape.tiles }, fill: 0, enabled: true } };
  // voorgrond: kleurbalans naar de horizonkleur, alleen buiten de lucht (masker omgekeerd)
  const [r, g, b] = horizonColor(small.px, small.w, small.h);
  const m = (r + g + b) / 3 || 1;
  const shift = (v: number) => Math.max(-100, Math.min(100, Math.round(((v - m) / m) * 60)));
  const bal = newAdjustLayer('Voorgrond in luchtkleur', { type: 'colorBalance', shadows: [0, 0, 0], midtones: [shift(r), shift(g), shift(b)], highlights: [0, 0, 0], preserveLum: true });
  const fg = { ...bal, opacity: 0.5, mask: { tiles: await invertTiles(d, shape.tiles), fill: 1, enabled: true } };
  return [fg, sky] as [typeof fg, typeof sky];
}

// ---------- vastgoed: ramen ophalen en dag naar avond ----------

/** Lichte delen binnen een vorm (raamzicht): masker = vorm × helderheid tussen lo en hi. */
async function brightWithin(d: DocSession, shape: Selection, lo: number, hi: number, signal: AbortSignal): Promise<Selection | null> {
  const st = d.history.current;
  const W = st.width, H = st.height;
  const R = { x: 0, y: 0, w: W, h: H };
  const px = new Uint16Array(await d.compositePixels(undefined, signal));
  const m = await gatherMask(d, shape.tiles, 0, R, signal);
  const out = new Uint16Array(W * H);
  for (let i = 0, o = 0; o < out.length; i += 4, o++) {
    const s = fromHalf(m[o]);
    if (s <= 0) continue;
    const v = 0.2126 * fromHalf(px[i]) + 0.7152 * fromHalf(px[i + 1]) + 0.0722 * fromHalf(px[i + 2]);
    const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
    out[o] = toHalf(s * t * t * (3 - 2 * t));
  }
  return toShape(d, maskRes(out, W, H));
}

/** Zet een volledig masker om naar het antwoordformaat van de beeldmotor (vak + halve waarden). */
function maskRes(m: Uint16Array, W: number, H: number): ArrayBuffer {
  const buf = new ArrayBuffer(16 + m.byteLength);
  new Uint32Array(buf, 0, 4).set([0, 0, W, H]);
  new Uint16Array(buf, 16).set(m);
  return buf;
}

/** Vastgoed > Ramen ophalen: maakt overbelichte ramen weer zichtbaar met een belichtingslaag. */
export async function windowPull(d: DocSession) {
  if (!(await ensureModel('clipseg'))) return;
  await runTask('Ramen ophalen', async (progress, signal) => {
    const win = await textShape(d, 'window', 0.35, (f) => progress(f * 0.6), signal);
    if (!win) return toast('Er zijn geen ramen gevonden.', 'warning');
    const bright = await brightWithin(d, win, 0.55, 0.95, signal);
    if (!bright) return toast('De ramen zijn niet overbelicht; er is niets op te halen.', 'info');
    progress(0.9);
    const l = newAdjustLayer('Ramen ophalen', { type: 'exposure', exposure: -1.5, offset: 0, gamma: 1 });
    const layer = { ...l, mask: { tiles: bright.tiles, fill: 0, enabled: true } };
    const st = d.history.current;
    const f = find(st.layers, st.activeLayerId);
    d.commit({ ...st, layers: insertLayer(st.layers, f?.parent?.id ?? null, f ? f.index : 0, layer), activeLayerId: layer.id, editMask: false }, 'Ramen ophalen');
    toast('Ramen opgehaald met een belichtingslaag. Pas de belichting aan in Eigenschappen, of schilder op het masker.', 'info');
  });
}


/** Vastgoed > Dag naar avond: avondlucht, donkerdere en koelere voorgrond, warm licht in de ramen. */
export async function dayToDusk(d: DocSession) {
  const skyDir = await ensureModel('skyseg');
  if (!skyDir) return;
  const hasText = await ensureModel('clipseg');
  await runTask('Dag naar avond', async (progress, signal) => {
    const found = await findSky(d, skyDir, (f) => progress(f * 0.4), signal);
    if (!found) return toast('Er is geen lucht gevonden; dag naar avond heeft een buitenfoto met lucht nodig.', 'warning');
    const space = d.state.space;
    const [fg, sky] = await skyLayers(d, found, { name: 'avond', ...renderSky(SKY_PRESETS.find((p) => p.id === 'dusk')!, space, 1024, 512) }, (f) => progress(0.4 + f * 0.3), signal);
    const fgMask = await invertTiles(d, found.shape.tiles);
    const dark = { ...newAdjustLayer('Avond: donkerder', { type: 'exposure', exposure: -1.3, offset: 0, gamma: 1 }), mask: { tiles: fgMask, fill: 1, enabled: true } };
    const cool = { ...newAdjustLayer('Avond: koeler', { type: 'colorBalance', shadows: [-10, 0, 20], midtones: [-15, 0, 25], highlights: [0, 0, 0], preserveLum: true }), mask: { tiles: { ...fgMask }, fill: 1, enabled: true } };
    const layers = [dark, cool, { ...fg, visible: false }, sky];
    if (hasText) {
      const win = await textShape(d, 'window', 0.35, (f) => progress(0.75 + f * 0.2), signal);
      if (win) {
        const glow = { ...newAdjustLayer('Avond: licht in de ramen', { type: 'exposure', exposure: 1.6, offset: 0, gamma: 1 }), mask: { tiles: win.tiles, fill: 0, enabled: true } };
        const warm = { ...newAdjustLayer('Avond: warm raamlicht', { type: 'colorBalance', shadows: [0, 0, 0], midtones: [45, 10, -55], highlights: [20, 5, -30], preserveLum: true }), mask: { tiles: { ...win.tiles }, fill: 0, enabled: true } };
        layers.unshift(warm, glow);
      }
    }
    insertGroup(d, newGroup('Dag naar avond', layers), sky.id, 'Dag naar avond');
    progress(1);
    toast('Avondsfeer gemaakt als groep met aparte lagen: lucht, donkerder, koeler en raamlicht. Pas elke laag aan of zet ze uit.', 'info');
  });
}

// ---------- dieptekaart ----------

/** Dieptekaart van de zichtbare foto als maskertegels (1 = dichtbij), of null zonder model. */
export async function depthTiles(d: DocSession, progress: (f: number) => void, signal: AbortSignal): Promise<Record<string, MaskTileRef> | null> {
  const dir = await ensureModel('depth-anything-v2-small');
  if (!dir) return null;
  const res = await withImage(d, 'ai_depth', { model: dir }, progress, signal);
  if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  const [x, y, w, h] = new Uint32Array(res, 0, 4);
  return scatterMask(d, new Uint16Array(res, 16, w * h), { x, y, w, h }) as Record<string, MaskTileRef>;
}

// ---------- gezichten ----------

export interface FoundFace {
  box: [number, number, number, number];
  blink: number;
  smile: number;
  score: number;
  /** 478 punten in documentpixels */
  pts: [number, number][];
}

/** Gezichten in het samengestelde beeld, grootste eerst (meegeleverd model, geen download). */
export async function findFaces(d: DocSession, progress?: (f: number) => void, signal?: AbortSignal): Promise<FoundFace[]> {
  const dir = await ensureModel('face-landmarker');
  if (!dir) return [];
  const res = await withImage(d, 'ai_faces', { model: dir }, progress, signal);
  return JSON.parse(new TextDecoder().decode(res)) as FoundFace[];
}

/** Masker van huid, ogen of tanden van alle gezichten. */
async function faceShape(d: DocSession, part: 'skin' | 'eyes' | 'teeth', progress?: (f: number) => void, signal?: AbortSignal) {
  const dir = await ensureModel('face-landmarker');
  return dir ? toShape(d, await withImage(d, 'ai_face_mask', { model: dir, part }, progress, signal)) : null;
}

// ---------- delen van de foto voor een tekstopdracht ----------

/** Masker van een deel van de foto ("onderwerp", "achtergrond", "lucht", "gezicht" of een eigen woord); null = niet gevonden. */
export async function partMask(d: DocSession, part: string, progress: (f: number) => void, signal: AbortSignal): Promise<Mask | null> {
  const on = (s: Selection | null): Mask | null => (s ? { tiles: s.tiles, fill: 0, enabled: true } : null);
  if (part === 'onderwerp') return on(await subjectShape(d, progress, signal));
  if (part === 'achtergrond') {
    const s = await subjectShape(d, progress, signal);
    return s && { tiles: await invertTiles(d, s.tiles), fill: 1, enabled: true };
  }
  if (part === 'lucht') {
    const dir = await ensureModel('skyseg');
    return dir ? on((await findSky(d, dir, progress, signal))?.shape ?? null) : null;
  }
  if (part === 'gezicht') return on(await faceShape(d, 'skin', progress, signal));
  return on(await textShape(d, part, 0.35, progress, signal));
}

/**
 * Zoekt een genoemd voorwerp en geeft de precieze omtrek: het tekstmodel zegt waar het ongeveer staat, het objectmodel
 * (dat van Objectselectie) volgt daarna de rand. Zonder objectmodel blijft de grove omtrek over.
 */
async function objectShape(d: DocSession, what: string, progress: (f: number) => void, signal: AbortSignal): Promise<Selection | null> {
  if (/^(onderwerp|achtergrond|lucht|hemel|gezicht|gezichten)$/.test(what)) {
    const m = await partMask(d, what === 'hemel' ? 'lucht' : what === 'gezichten' ? 'gezicht' : what, progress, signal);
    if (!m) return null;
    // een selectie kent geen vulling: ontbrekende tegels voluit schrijven
    return { tiles: m.fill ? Object.fromEntries(allTileKeys(d.history.current).map((k) => [k, m.tiles[k] ?? { solid: m.fill }])) : m.tiles };
  }
  const clip = await ensureModel('clipseg');
  if (!clip) throw new Error('zonder het model voor selecteren met tekst kan ik geen voorwerpen zoeken');
  const sam = await ensureModel('sam2-small');
  const prompt = translatePrompt(what.replace(/\b(linkse?|linker|rechtse?|rechter|alle|beide)\b/g, ' ').trim() || what);
  const hit = await findByText(d, clip, prompt, [0.4, 0.25], (f) => progress(f * 0.4), signal);
  if (!hit) return null;
  return sam ? fineShape(d, sam, hit.rough, pickBlobs(hit.found, what), (f) => progress(0.4 + f * 0.6), signal) : toShape(d, hit.rough);
}

const readBlobs = (res: ArrayBuffer) => {
  const [x, y, w, h] = new Uint32Array(res, 0, 4);
  return w && h ? blobs(new Uint16Array(res, 16, w * h), w, h, x, y) : [];
};

/**
 * Zoekt een woord met het tekstmodel. Dat bekijkt de foto heel klein; vindt het niets, dan kijkt het nog eens van
 * dichterbij, in vier overlappende stukken (voor kleine dingen zoals een nummerplaat).
 */
async function findByText(d: DocSession, clip: string, prompt: string, thresholds: number[], progress: (f: number) => void, signal: AbortSignal): Promise<{ rough: ArrayBuffer; found: Blob[] } | null> {
  const look = async (threshold: number, crop?: [number, number, number, number]) => {
    const rough = await withImage(d, 'ai_text', { model: clip, prompt, threshold, crop }, crop ? undefined : (f) => progress(f * 0.5), signal);
    if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    return { rough, found: readBlobs(rough) };
  };
  for (const t of thresholds) {
    const r = await look(t);
    if (r.found.length) return r;
  }
  const { width: W, height: H } = d.state;
  const w = Math.round(W * 0.6), h = Math.round(H * 0.6);
  let best: { rough: ArrayBuffer; found: Blob[] } | null = null;
  for (const [i, [x, y]] of [[0, 0], [W - w, 0], [0, H - h], [W - w, H - h]].entries()) {
    const r = await look(Math.max(0.45, thresholds[0]), [x, y, w, h]);
    if (r.found.length && (!best || r.found[0].area > best.found[0].area)) best = r;
    progress(0.5 + (i + 1) / 8);
  }
  return best;
}

/** Van ruwe vlekken naar een precieze omtrek met het objectmodel; past die niet bij de vlek, dan blijft de vlek staan. */
async function fineShape(d: DocSession, sam: string, rough: ArrayBuffer, picked: Blob[], progress: (f: number) => void, signal: AbortSignal): Promise<Selection | null> {
  const stop = () => { if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError'); };
  let all: Selection | null = null;
  for (const [i, b] of picked.entries()) {
    const pad = Math.round(Math.max(b.box[2] - b.box[0], b.box[3] - b.box[1]) * 0.04);
    const box = [Math.max(0, b.box[0] - pad), Math.max(0, b.box[1] - pad), Math.min(d.state.width, b.box[2] + pad), Math.min(d.state.height, b.box[3] + pad)];
    let res: ArrayBuffer;
    try {
      res = await withImage(d, 'ai_select', { model: sam, points: [[...b.point, 1]], box }, undefined, signal);
    } catch (e) {
      stop();
      console.warn('objectmodel mislukt, grove omtrek gebruikt:', e);
      return toShape(d, rough);
    }
    stop();
    progress((i + 1) / picked.length);
    const fine = readBlobs(res);
    // koos het objectmodel iets heel anders (een wiel, of de hele straat), dan is de grove omtrek beter
    const ok = fine.length && agreement(b, fine.reduce<[number, number, number, number]>((a, f) => [Math.min(a[0], f.box[0]), Math.min(a[1], f.box[1]), Math.max(a[2], f.box[2]), Math.max(a[3], f.box[3])], [...fine[0].box])) > 0.4;
    if (!ok) return toShape(d, rough);
    all = await combine(d, all, toShape(d, res), all ? 'add' : 'replace');
  }
  return all;
}

/** De laag waar een voorwerp uit komt: de bovenste zichtbare pixellaag die de hele foto vult. */
function sourceLayer(d: DocSession): PixelLayer | null {
  const n = allTileKeys(d.state).length;
  const list = flatList(d.state.layers).filter((l): l is PixelLayer => l.kind === 'pixel' && l.visible && !l.text && !l.shape);
  return list.find((l) => Object.keys(l.tiles).length === n) ?? list[list.length - 1] ?? null;
}

/** "Selecteer de wagen", "zet de wagen op een aparte laag": zoekt het voorwerp en selecteert, kopieert of knipt het. */
export async function objectByText(d: DocSession, what: string, action: ObjectAction) {
  await runTask(action === 'selecteren' ? `Selecteren: ${what}` : `Op een aparte laag: ${what}`, async (progress, signal) => {
    const own = /^(selectie|huidige selectie|geselecteerde.*)$/.test(what);
    const shape = own ? d.history.current.selection ?? null : await objectShape(d, what, (f) => progress(f * 0.9), signal);
    if (!shape) return toast(own ? 'Er is nog geen selectie. Zeg erbij welk voorwerp je bedoelt.' : `"${what}" is niet gevonden in deze foto. Probeer een ander woord, of klik het aan met Objectselectie.`, 'warning');
    if (action === 'selecteren') return setSelection(d, shape, `Selecteren: ${what}`);
    let l = sourceLayer(d);
    if (!l) throw new Error('er is geen fotolaag');
    d.setUiState({ activeLayerId: l.id, editMask: false });
    if (l.smart || l.mask) {
      await d.mergeVisible(true, undefined, signal);
      l = d.activeLayer as PixelLayer;
    }
    if (!own) setSelection(d, shape, `Selecteren: ${what}`);
    await selectionToLayer(d, action === 'knippen', own ? undefined : what[0].toUpperCase() + what.slice(1));
    setSelection(d, null, 'Deselecteren');
  });
}

/** Zoekt wat je beschrijft op de foto en vult het weg op de actieve laag. */
export async function removeByText(d: DocSession, what: string) {
  if (!(await ensureModel('clipseg'))) return;
  const lama = await ensureModel('lama');
  if (!lama) return;
  await runTask(`Verwijderen: ${what}`, async (progress, signal) => {
    const shape = await textShape(d, what, 0.35, (f) => progress(f * 0.5), signal);
    if (!shape) return toast(`"${what}" is niet gevonden in deze foto. Selecteer het zelf en gebruik Object verwijderen.`, 'warning');
    const st = d.history.current;
    const grown = (await modifiedSelection(d, shape, 'expand', Math.max(4, Math.round(Math.max(st.width, st.height) / 250)), signal)) ?? shape;
    setSelection(d, grown, `Selecteren: ${what}`);
    await aiRemoveObject(d, lama, (f) => progress(0.5 + f * 0.5), signal);
    setSelection(d, null, 'Deselecteren');
  });
}

// ---------- portretretouche ----------

export interface PortraitOptions {
  /** 0..1: hoe sterk de huid gladder wordt (dekking van de gladde laag) */
  smooth: number;
  eyes: boolean;
  teeth: boolean;
}

/**
 * Afbeelding > Portretretouche: zoekt huid, ogen en tanden met de gezichtspunten (meegeleverd model) en maakt een groep
 * met aparte lagen: een gladgemaakte kopie met huidmasker, ogen ophelderen en tanden witten.
 * Alles blijft aanpasbaar: dekking, maskers en instellingen.
 */
export async function portraitRetouch(d: DocSession, o: PortraitOptions) {
  const src = activePixelLayer(d);
  await runTask('Portretretouche', async (progress, signal) => {
    const skin = await faceShape(d, 'skin', (f) => progress(f * 0.3), signal);
    if (!skin) return toast('Er is geen gezicht gevonden. Portretretouche werkt op foto\'s met mensen.', 'warning');
    const st = d.history.current;
    const r = Math.max(3, Math.round(Math.max(st.width, st.height) / 350));
    const patch = await filteredLayer(d, src, { filter: 'surfaceBlur', radius: r, threshold: 20 } as never, 'Huid gladmaken', (f) => progress(0.3 + f * 0.4), signal);
    const smooth = { ...src, ...patch, id: newId('l'), name: 'Huid gladmaken', opacity: Math.max(0, Math.min(1, o.smooth)), visible: true, mask: { tiles: skin.tiles, fill: 0, enabled: true } };
    const layers: unknown[] = [smooth];
    let found = 'huid';
    if (o.eyes) {
      const eyes = await faceShape(d, 'eyes', (f) => progress(0.7 + f * 0.15), signal);
      if (eyes) {
        layers.unshift({ ...newAdjustLayer('Ogen ophelderen', { type: 'exposure', exposure: 0.4, offset: 0, gamma: 1.05 }), mask: { tiles: eyes.tiles, fill: 0, enabled: true } });
        found += ', ogen';
      }
    }
    if (o.teeth) {
      const teeth = await faceShape(d, 'teeth', (f) => progress(0.85 + f * 0.15), signal);
      if (teeth) {
        const sat = Array(8).fill(0), lum = Array(8).fill(0);
        sat[1] = -40; sat[2] = -70; lum[1] = 10; lum[2] = 15;
        layers.unshift({ ...newAdjustLayer('Tanden witten', { type: 'hsl', master: { hue: 0, sat: -10, lum: 5 }, hue: Array(8).fill(0), sat, lum }), mask: { tiles: teeth.tiles, fill: 0, enabled: true } });
        found += ', tanden';
      }
    }
    insertGroup(d, newGroup('Portretretouche', layers as never), smooth.id, 'Portretretouche');
    progress(1);
    toast(`Portretretouche gemaakt (${found}). Elke laag heeft een eigen masker; schilder erop om bij te werken, of pas de dekking aan.`, 'info');
  });
}

// ---------- opschalen (Real-ESRGAN, meegeleverd) ----------

/** Hoogstens zoveel pixels in het resultaat (werkgeheugen en videokaart). */
export const UPSCALE_MAX_PX = 150e6;

/**
 * Maakt een nieuw document met de (samengevoegde) afbeelding 2× of 4× zo groot. Het model werkt per
 * tegel van 256 px met een rand erbij, zodat er geen naden ontstaan en annuleren steeds kan.
 */
export async function upscaleImage(d: DocSession, scale: 2 | 4) {
  const st = d.history.current;
  const W = st.width;
  const H = st.height;
  const OW = W * scale;
  const OH = H * scale;
  if (OW * OH > UPSCALE_MAX_PX) {
    toast(`Te groot om ${scale}× op te schalen: het resultaat zou ${Math.round((OW * OH) / 1e6)} MP worden (hoogstens ${UPSCALE_MAX_PX / 1e6} MP). Snijd eerst bij of kies 2×.`, 'error');
    return;
  }
  const dir = await ensureModel('realesr-general');
  if (!dir) return;
  const gpu = ui().gpu;
  if (!gpu) throw new Error('geen videokaart');
  const out = await runTask(`Opschalen ${scale}× (AI)`, async (progress, signal) => {
    const src = new Uint16Array(await d.compositePixels((f) => progress(f * 0.08), signal));
    const res = new Uint16Array(OW * OH * 4);
    const T = 232; // met de rand van 12 erbij precies 256: de maat waarvoor het model klaargezet is
    const P = 12;
    const nx = Math.ceil(W / T);
    const ny = Math.ceil(H / T);
    let done = 0;
    for (let ty = 0; ty < ny; ty++)
      for (let tx = 0; tx < nx; tx++) {
        if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
        const x0 = tx * T;
        const y0 = ty * T;
        const x1 = Math.min(W, x0 + T);
        const y1 = Math.min(H, y0 + T);
        const rx0 = Math.max(0, x0 - P);
        const ry0 = Math.max(0, y0 - P);
        const rx1 = Math.min(W, x1 + P);
        const ry1 = Math.min(H, y1 + P);
        const rw = rx1 - rx0;
        const rh = ry1 - ry0;
        const tile = new Uint16Array(rw * rh * 4);
        for (let y = 0; y < rh; y++) tile.set(src.subarray(((ry0 + y) * W + rx0) * 4, ((ry0 + y) * W + rx1) * 4), y * rw * 4);
        const up = new Uint16Array(await api().engineOp('ai_upscale', { w: rw, h: rh, model: dir, scale }, tile.buffer));
        const uw = rw * scale;
        if (up.length !== uw * rh * scale * 4) throw new Error('onverwacht antwoord van het opschaalmodel');
        // alleen het eigen stuk (zonder de rand) overnemen
        const cx = (x0 - rx0) * scale;
        const cw = (x1 - x0) * scale;
        for (let y = (y0 - ry0) * scale; y < (y1 - ry0) * scale; y++) {
          const oy = ry0 * scale + y;
          res.set(up.subarray((y * uw + cx) * 4, (y * uw + cx + cw) * 4), (oy * OW + x0 * scale) * 4);
        }
        done++;
        progress(0.08 + 0.9 * (done / (nx * ny)));
      }
    return res;
  });
  if (!out) return;
  const { DocSession: DS } = await import('../doc/session');
  const { addDoc } = await import('./actions');
  const title = `${st.title.replace(/\.[^.]+$/, '')} ${scale}×`;
  const nd = await runTask('Nieuw document maken', () => DS.fromLayers(gpu, api(), { title, width: OW, height: OH, space: st.space }, [{ name: `Opgeschaald ${scale}×`, pixels: out.buffer as ArrayBuffer }], `Opschalen ${scale}×`), false);
  if (nd) {
    addDoc(nd);
    toast(`Opgeschaald naar ${OW} × ${OH} px in een nieuw document. Het origineel blijft ongewijzigd.`);
  }
}

// ---------- ruisonderdrukking (SCUNet, meegeleverd) ----------

/**
 * Filter > Ruis verminderen (AI): maakt een kopie van de actieve laag met minder ruis, erboven.
 * Met de dekking van die laag regel je de sterkte; het origineel blijft ongewijzigd.
 */
export async function aiDenoise(d: DocSession) {
  const l = d.activeLayer;
  if (!l || l.kind !== 'pixel') return toast('Kies een pixellaag.', 'warning');
  const { regionAround, gatherColor } = await import('../doc/region');
  const st = d.history.current;
  const R = regionAround(st, Object.keys(l.tiles), 0);
  if (!R) return toast('Deze laag is leeg.', 'warning');
  const T = 224;
  const P = 16;
  const nx = Math.ceil(R.w / T);
  const ny = Math.ceil(R.h / T);
  const minutes = Math.max(1, Math.round((nx * ny * 0.8) / 60));
  const ok = await confirmDialog({
    title: 'Ruis verminderen (AI)',
    text: `De AI haalt ruis weg en houdt details en randen scherp. Voor deze laag (${Math.round((R.w * R.h) / 1e6)} MP) duurt dat ongeveer ${minutes} tot ${minutes * 2} minuten; je kunt altijd annuleren.\n\nHet resultaat komt op een nieuwe laag erboven. Met de dekking van die laag kies je hoe sterk het effect is.`,
    buttons: [
      { label: 'Annuleren', value: 'no' },
      { label: 'Ruis verminderen', value: 'yes', primary: true },
    ],
  });
  if (ok !== 'yes') return;
  const dir = await ensureModel('scunet');
  if (!dir) return;
  await runTask('Ruis verminderen (AI)', async (progress, signal) => {
    const src = await gatherColor(d, l.tiles, R, signal);
    const res = new Uint16Array(src.length);
    let done = 0;
    for (let ty = 0; ty < ny; ty++)
      for (let tx = 0; tx < nx; tx++) {
        if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
        const x0 = tx * T, y0 = ty * T;
        const x1 = Math.min(R.w, x0 + T), y1 = Math.min(R.h, y0 + T);
        const rx0 = Math.max(0, x0 - P), ry0 = Math.max(0, y0 - P);
        const rx1 = Math.min(R.w, x1 + P), ry1 = Math.min(R.h, y1 + P);
        const rw = rx1 - rx0, rh = ry1 - ry0;
        const tile = new Uint16Array(rw * rh * 4);
        for (let y = 0; y < rh; y++) tile.set(src.subarray(((ry0 + y) * R.w + rx0) * 4, ((ry0 + y) * R.w + rx1) * 4), y * rw * 4);
        const out = new Uint16Array(await api().engineOp('ai_denoise', { w: rw, h: rh, model: dir }, tile.buffer));
        for (let y = y0; y < y1; y++) res.set(out.subarray(((y - ry0) * rw + (x0 - rx0)) * 4, ((y - ry0) * rw + (x1 - rx0)) * 4), (y * R.w + x0) * 4);
        progress(++done / (nx * ny));
      }
    const layer = d.pixelLayerFrom(`${l.name} – ruis verminderd (AI)`, new Uint8Array(res.buffer), R.w, R.h, R.x, R.y);
    const cur = d.history.current;
    const f = find(cur.layers, l.id);
    d.commit({ ...cur, layers: insertLayer(cur.layers, f?.parent?.id ?? null, f ? f.index : 0, layer), activeLayerId: layer.id, editMask: false }, 'Ruis verminderen (AI)');
    toast('Klaar: de laag met minder ruis staat erboven. Verlaag de dekking als het te glad oogt.', 'info');
  });
}
