// Voert een tekstopdracht uit met de bestaande bewerkingen van YeluStudio. Alles komt op aparte lagen of in de
// RAW-instellingen, zodat het achteraf aan te passen is; Terugdraaien springt terug naar de toestand ervoor.
import type { DocSession } from '../doc/session';
import { TILE, allTileKeys, flatList, insertLayer, newAdjustLayer, parseKey, type Layer, type Mask, type MaskTileRef, type PixelLayer } from '../../core/document';
import { describeStep, RATIOS, type PromptPlan, type PromptStep } from '../../core/promptPlan';
import { adjustmentsFor, fitsRaw, rawWith } from '../../core/promptApply';
import { RAW_DEFAULTS, type RawSettings } from '../../shared/api';
import { MaskOps } from '../gpu/maskops';
import { applyFilter, convertToSmart } from '../doc/filterOps';
import { applyLensBlur, depthAt, lensSource } from '../doc/lensBlur';
import { deselect } from '../doc/selectionOps';
import { aiDenoise, dayToDusk, objectByText, partMask, portraitRetouch, removeBackground, removeByText, removeObject, removePeople, replaceSky } from './ai';
import { applyRawStep, rawLayer } from './automation';
import { autoCrop, docPreview, findFocus } from './crop';
import { FILTER_BY_ID } from './filters';
import { runTask, toast, ui } from './store';

const api = () => window.yelu;

export interface StepResult { text: string; ok: boolean; why?: string }
export interface PromptResult { steps: StepResult[]; before: number; after: number }

const pixels = (d: DocSession) => flatList(d.state.layers).filter((l): l is PixelLayer => l.kind === 'pixel' && l.visible && !l.text && !l.shape);

/** De fotolaag: de RAW-laag, anders de actieve pixellaag, anders de onderste. */
function photoLayer(d: DocSession): PixelLayer | null {
  const list = pixels(d);
  return list.find((l) => l.raw) ?? list.find((l) => l.id === d.state.activeLayerId) ?? list[list.length - 1] ?? null;
}

/**
 * Is de RAW-laag sinds het ontwikkelen niet met de hand bewerkt? Opnieuw ontwikkelen zou retouches wissen.
 * Bij een geopend project is dat niet te zien; dan komen er aanpassingslagen.
 */
function rawUntouched(d: DocSession, id: string): boolean {
  let ok = !d.filePath;
  let prev: PixelLayer | null = null;
  for (let i = 0; i <= d.history.index; i++) {
    const l = flatList(d.history.entries[i].state.layers).find((x) => x.id === id) as PixelLayer | undefined;
    if (!l?.raw) continue;
    if (prev) {
      if (prev.raw!.settings !== l.raw.settings) ok = true;
      else if ((prev.raw!.crops?.length ?? 0) === (l.raw.crops?.length ?? 0) && prev.tiles !== l.tiles) ok = false;
    }
    prev = l;
  }
  return ok;
}

/** Zet de fotolaag klaar voor een bewerking op pixels. Ligt er al iets over of is ze slim, dan op een samengevoegde kopie. */
async function toPhoto(d: DocSession, plain: boolean, p: (f: number) => void, signal: AbortSignal) {
  const l = photoLayer(d);
  if (!l) throw new Error('er is geen fotolaag');
  const list = pixels(d);
  if (plain && (l.smart || l.mask || list[0].id !== l.id)) return void (await d.mergeVisible(true, p, signal));
  d.setUiState({ activeLayerId: l.id, editMask: false });
}

/** Laag bovenaan zetten. */
function addOnTop(d: DocSession, layers: Layer[], label: string) {
  let st = d.history.current;
  for (const l of layers) st = { ...st, layers: insertLayer(st.layers, null, 0, l), activeLayerId: l.id, editMask: false };
  d.commit(st, label);
}

/** Masker dat naar de hoeken toe oploopt (vignet). */
function cornerMask(d: DocSession): Mask {
  const { width: W, height: H } = d.state;
  const tiles: Record<string, MaskTileRef> = {};
  const ops = MaskOps.for(d.gpu);
  for (const k of allTileKeys(d.state)) {
    const [tx, ty] = parseKey(k);
    const px = new Float32Array(TILE * TILE);
    for (let y = 0; y < TILE; y++) {
      const v = ((ty * TILE + y + 0.5) / H) * 2 - 1;
      for (let x = 0; x < TILE; x++) {
        const u = ((tx * TILE + x + 0.5) / W) * 2 - 1;
        const t = Math.max(0, Math.min(1, (Math.sqrt(u * u + v * v) - 0.55) / 0.86));
        px[y * TILE + x] = t * t * (3 - 2 * t);
      }
    }
    tiles[k] = ops.uploadCoverage(d.tiles, px);
  }
  d.tiles.flushMips();
  return { tiles, fill: 0, enabled: true };
}

async function smartFilter(d: DocSession, spec: string, values: Record<string, number | boolean | string>, p: (f: number) => void, signal: AbortSignal) {
  const l = photoLayer(d);
  if (!l) throw new Error('er is geen fotolaag');
  d.setUiState({ activeLayerId: l.id, editMask: false });
  if (l.raw) await d.mergeVisible(true, p, signal);
  await convertToSmart(d, signal);
  const f = FILTER_BY_ID[spec];
  await applyFilter(d, f.build(values), f.nl, p, signal, { spec, values });
}

type Masks = Map<string, Mask | null>;

async function colorStep(d: DocSession, s: PromptStep, masks: Masks, user: Mask | null) {
  const where = 'waar' in s ? s.waar : 'alles';
  await runTask(describeStep(s), async (progress, signal) => {
    let mask = where === 'alles' ? user : null;
    if (where !== 'alles') {
      if (!masks.has(where)) masks.set(where, await partMask(d, where, progress, signal));
      mask = masks.get(where)!;
      if (!mask) return toast(`"${where}" is niet gevonden in deze foto.`, 'warning');
    }
    const at = where === 'alles' ? '' : ` (${where})`;
    const layers = adjustmentsFor(s).map((a) => ({ ...newAdjustLayer(a.name + at, a.adjust), mask: mask && { ...mask, tiles: { ...mask.tiles } } }));
    if (layers.length) addOnTop(d, layers, describeStep(s));
  });
}

async function runStep(d: DocSession, s: PromptStep, masks: Masks, user: Mask | null) {
  switch (s.soort) {
    case 'licht':
    case 'kleur':
    case 'kleurband':
    case 'zwartwit':
      return colorStep(d, s, masks, user);
    case 'effect':
      if (s.nevel) await colorStep(d, s, masks, user);
      await runTask(describeStep(s), async (p, signal) => {
        const r = Math.max(d.state.width, d.state.height);
        const sel = d.state.selection;
        if (sel) deselect(d);
        if (s.helderheid > 0) await smartFilter(d, 'unsharpMask', { amount: Math.max(1, Math.round(s.helderheid * 0.6)), radius: Math.max(2, Math.round(r / 90)), threshold: 0 }, p, signal);
        if (s.helderheid < 0) await smartFilter(d, 'surfaceBlur', { radius: Math.max(2, Math.round(r / 700)), threshold: Math.max(4, Math.round(-s.helderheid * 0.3)) }, p, signal);
        if (s.scherpte) await smartFilter(d, 'smartSharpen', { amount: Math.max(1, Math.round(s.scherpte * 2.2)), radius: r > 3500 ? 1.4 : 0.9, reduceNoise: 10 }, p, signal);
        if (s.korrel) await smartFilter(d, 'addNoise', { amount: Math.max(0.1, s.korrel * 0.12), distribution: 'gaussian', mono: true }, p, signal);
        if (s.vignet) addOnTop(d, [{ ...newAdjustLayer('Vignet', { type: 'exposure', exposure: -s.vignet / 40, offset: 0, gamma: 1 }), mask: cornerMask(d) }], 'Vignet');
      });
      return;
    case 'lucht':
      return replaceSky(d, s.soortlucht);
    case 'avond':
      return dayToDusk(d);
    case 'ruis':
      await runTask('Laag klaarzetten', (p, signal) => toPhoto(d, false, p, signal));
      return aiDenoise(d);
    case 'portret':
      await runTask('Laag klaarzetten', (p, signal) => toPhoto(d, true, p, signal));
      if (s.huid || s.ogen || s.tanden) await portraitRetouch(d, { smooth: s.huid / 100, eyes: s.ogen, teeth: s.tanden });
      return;
    case 'verwijder': {
      const own = d.state.selection && /^(dit|dat|deze|die|selectie|de selectie|hier)$/.test(s.wat.toLowerCase());
      await runTask('Laag klaarzetten', (p, signal) => toPhoto(d, true, p, signal));
      if (own) await removeObject(d);
      else {
        if (d.state.selection) deselect(d);
        if (/^(de )?(mensen|personen|persoon|voorbijgangers|toeristen)$/.test(s.wat.toLowerCase())) await removePeople(d);
        else await removeByText(d, s.wat);
      }
      if (d.state.selection) deselect(d);
      return;
    }
    case 'object':
      return objectByText(d, s.wat, s.actie);
    case 'achtergrond':
      if (s.actie === 'verwijderen') {
        await runTask('Laag klaarzetten', (p, signal) => toPhoto(d, true, p, signal));
        // alles eronder zou door de weggehaalde achtergrond heen komen
        const id = d.state.activeLayerId;
        await removeBackground(d);
        const st = d.history.current;
        const l = flatList(st.layers).find((x) => x.id === id);
        const i = st.layers.findIndex((x) => x.id === id);
        if (l?.mask && i >= 0 && st.layers.slice(i + 1).some((x) => x.visible)) d.commit({ ...st, layers: st.layers.map((x, n) => (n > i ? { ...x, visible: false } : x)) }, 'Lagen eronder verbergen');
        return;
      }
      await runTask('Achtergrond vervagen', async (p, signal) => {
        await toPhoto(d, true, p, signal);
        const img = await docPreview(d);
        const f = (await findFocus(d, img, signal)).sort((a, b) => b.weight - a.weight)[0];
        const src = await lensSource(d, (x) => p(x * 0.6), signal);
        if (!src) return;
        const { w, h } = src.small;
        const [cx, cy] = f ? [(f.x + f.w / 2) / d.state.width, (f.y + f.h / 2) / d.state.height] : [0.5, 0.55];
        await applyLensBlur(d, src, { focus: depthAt(src, cx * w, cy * h), range: 0.18, radius: Math.max(2, (Math.max(d.state.width, d.state.height) / 90) * (s.sterkte / 50)) }, (x) => p(0.6 + x * 0.4));
      });
      return;
    case 'bijsnijden': {
      let ratio: number | null = RATIOS[s.verhouding] || null;
      if (!s.voorstel && !ratio && !s.rechtzetten) return;
      const mode = s.voorstel || ratio ? 'suggest' : 'level';
      await runTask('Bijsnijden', async (p, signal) => {
        if (!(await autoCrop(d, mode, ratio, p, signal))) toast(mode === 'level' ? 'De foto staat al recht, of er zijn geen duidelijke rechte lijnen.' : 'De uitsnede is al goed.', 'warning');
      });
      masks.clear();
    }
  }
}

// eerst de pixels in orde, dan de grote veranderingen, dan licht en kleur over alles, bijsnijden het laatst
const ORDER: Record<PromptStep['soort'], number> = { ruis: 0, verwijder: 1, portret: 2, achtergrond: 3, object: 3.5, lucht: 4, avond: 5, licht: 6, kleur: 6, kleurband: 6, zwartwit: 7, effect: 8, bijsnijden: 9 };

export async function runPlan(d: DocSession, plan: PromptPlan, onStep?: (done: StepResult[], now: string | null) => void): Promise<PromptResult> {
  const before = d.history.index;
  const res: StepResult[] = [];
  // een gevraagde selectie komt het laatst: andere stappen zouden ze weer opheffen
  const at = (s: PromptStep) => (s.soort === 'object' && s.actie === 'selecteren' ? 10 : ORDER[s.soort]);
  const steps = [...plan.stappen].sort((a, b) => at(a) - at(b));
  const masks: Masks = new Map();
  const sel = d.state.selection;
  const user: Mask | null = sel ? { tiles: sel.tiles, fill: 0, enabled: true } : null;
  const attempt = async (list: PromptStep[], fn: () => Promise<unknown>) => {
    const cur = d.history.current, seen = new Set(ui().toasts.map((t) => t.id));
    onStep?.([...res], describeStep(list[0]));
    let why = '';
    try {
      await fn();
    } catch (e: any) {
      why = String(e?.message ?? e);
    }
    const changed = d.history.current.layers !== cur.layers || (list[0].soort === 'object' && !why && d.history.current.selection !== cur.selection);
    if (!changed && !why) why = ui().toasts.filter((t) => !seen.has(t.id)).pop()?.text ?? 'niets veranderd';
    for (const s of list) res.push(changed ? { text: describeStep(s), ok: true } : { text: describeStep(s), ok: false, why });
    onStep?.([...res], null);
  };

  // RAW: licht, kleur, effect en ruis samen in één keer opnieuw ontwikkelen
  const raw = rawLayer(d);
  const scene = steps.some((s) => s.soort === 'lucht' || s.soort === 'avond');
  let rest = steps;
  if (raw && !user && !scene && pixels(d).length === 1 && rawUntouched(d, raw.id)) {
    const own = steps.filter(fitsRaw);
    if (own.length) {
      rest = steps.filter((s) => !fitsRaw(s));
      await attempt(own, () =>
        runTask('RAW opnieuw ontwikkelen', async (_p, signal) => {
          const src = await api().sessionSourcePath(d.id);
          if (!src) throw new Error('het originele RAW-bestand is niet bij dit document bewaard');
          const info = await api().rawOpen(src);
          await applyRawStep(d, rawWith({ ...RAW_DEFAULTS, ...(raw.raw!.settings as RawSettings) }, own, { temperature: info.asShotTemperature, tint: info.asShotTint }), signal);
        }),
      );
    }
  }
  for (const s of rest) await attempt([s], () => runStep(d, s, masks, user));
  return { steps: res, before, after: d.history.index };
}
