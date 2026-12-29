// Generatief vullen en uitbreiden (Stable Diffusion 1.5 Inpainting, lokaal).
// Het resultaat komt altijd op een nieuwe laag; de foto zelf blijft onaangeroerd.
import { find, insertLayer, mapLayer, newGroup, TILE, type GroupLayer, type Layer } from '../../core/document';
import { compile } from '../gpu/compositor';
import { shrinkRegion, smallImage } from '../doc/sceneOps';
import { fromHalf, toHalf } from '../../core/half';
import type { DocSession } from '../doc/session';
import { gatherMask } from '../doc/region';
import { cover, selectionBounds } from '../doc/retouchOps';
import { ensureModel } from './ai';
import { runTask, setUi, toast, ui } from './store';

const api = () => window.yelu;

export type GenQuality = 'snel' | 'goed';
interface GenHow { steps: number; guidance: number; lcm: boolean }
/** Snel gebruikt het LCM-model: enkele stappen, en per stap half zoveel rekenwerk (geen sturing nodig). */
const GEN: Record<GenQuality, GenHow> = { snel: { steps: 8, guidance: 1, lcm: true }, goed: { steps: 18, guidance: 7.5, lcm: false } };
/** Bij een beschrijving volgt het model in dit deel van de stappen eerst de tekst; daarna sluit het aan op de omgeving. */
const FOLLOW = 0.4;
const SLOW_DRAFT: GenHow = { steps: 10, guidance: 7.5, lcm: false };

/** Wat we het model vragen te vermijden (tekst en kaders in een foto zijn bijna altijd fout). */
const NEGATIVE = 'blurry, low quality, distorted, deformed, watermark, text, letters, logo, signature, frame, border, cartoon, painting';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const aborted = (s: AbortSignal) => {
  if (s.aborted) throw new DOMException('Geannuleerd', 'AbortError');
};

function join(...parts: Uint16Array[]) {
  const out = new Uint16Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/**
 * Laat het model één gebied invullen. `px` is rechte RGBA (f16), `mask` f16 (1 = invullen).
 * Geeft rechte RGBA terug met alfa = waar het nieuwe beeld komt (zachte rand).
 */
export async function generate(
  dir: string,
  upscaler: string | null,
  px: Uint16Array,
  mask: Uint16Array,
  w: number,
  h: number,
  prompt: string,
  how: GenHow,
  seed: number,
  progress: (f: number) => void,
  signal: AbortSignal,
): Promise<Uint16Array> {
  const payload = join(mask, px);
  const { steps, guidance, lcm } = how;
  await api().engineOp('gen_start', { w, h, model: dir, prompt: prompt.trim(), negative: NEGATIVE, steps, guidance, seed, lcm, free: FOLLOW }, payload.buffer as ArrayBuffer);
  try {
    progress(0.06);
    for (let i = 0; i < steps; i++) {
      aborted(signal);
      await api().engineOp('gen_step', {}, new ArrayBuffer(0));
      progress(0.06 + 0.86 * ((i + 1) / steps));
    }
    aborted(signal);
    const res = new Uint16Array(await api().engineOp('gen_finish', upscaler ? { upscaler } : {}, new ArrayBuffer(0)));
    if (res.length !== w * h * 4) throw new Error('onverwacht antwoord van het generatieve model');
    progress(1);
    return res;
  } catch (e) {
    await api().engineOp('gen_cancel', {}, new ArrayBuffer(0)).catch(() => undefined);
    throw e;
  }
}

/** Een willekeurig startpunt, zodat elke poging een andere variant geeft. */
const newSeed = () => Math.floor(Math.random() * 2 ** 31);

/**
 * Vierkant met context rond een gebied: daarop is het model getraind, en voor die ene maat kan de videokaart klaargezet
 * worden. Is de foto te smal, dan hoogstens 2:1.
 */
export function contextRect(b: Rect, W: number, H: number): Rect {
  const pad = Math.round(Math.max(48, 0.4 * Math.max(b.w, b.h)));
  let r = { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
  const s = Math.max(r.w, r.h);
  r = { x: r.x - (s - r.w) / 2, y: r.y - (s - r.h) / 2, w: s, h: s };
  // binnen het document schuiven in plaats van afknippen (houdt de verhouding)
  r.w = Math.min(r.w, W);
  r.h = Math.min(r.h, H);
  r.x = Math.max(0, Math.min(r.x, W - r.w));
  r.y = Math.max(0, Math.min(r.y, H - r.h));
  return { x: Math.floor(r.x), y: Math.floor(r.y), w: Math.round(r.w), h: Math.round(r.h) };
}

async function models(quality: GenQuality) {
  const dir = await ensureModel('sd15-inpaint');
  if (!dir) return null;
  const up = await ensureModel('realesr-general');
  return { dir, up, how: quality === 'snel' && (await fastModel(dir)) ? GEN.snel : quality === 'snel' ? SLOW_DRAFT : GEN.goed };
}

/** Zet het snelle model klaar (één keer). Lukt dat niet of wil de gebruiker het niet, dan werkt Snel met het gewone model. */
async function fastModel(dir: string): Promise<boolean> {
  const lora = await ensureModel('lcm-lora-sd15');
  if (!lora) return false;
  return !!(await runTask('Snel vulmodel klaarzetten', async () => {
    await api().engineOp('gen_fast', { model: dir, lora: `${lora}/pytorch_lora_weights.safetensors` }, new ArrayBuffer(0));
    return true;
  }));
}

const label = (prompt: string) => (prompt.trim() ? `: ${prompt.trim().slice(0, 40)}` : '');

/** Bewerken > Generatief vullen: tekent nieuwe inhoud in de selectie, op een nieuwe laag. */
export async function generativeFill(d: DocSession, prompt: string, quality: GenQuality, count = 1) {
  const sel = d.history.current.selection;
  if (!sel) return toast('Selecteer eerst waar iets nieuws moet komen.', 'warning');
  const m = await models(quality);
  if (!m) return;
  const made = await runTask('Generatief vullen (AI)', async (progress, signal) => {
    const st = d.history.current;
    const b = await selectionBounds(d, sel, signal);
    if (!b) return void toast('De selectie is leeg.', 'warning');
    const R = cover(st, contextRect(b, st.width, st.height));
    if (!R) return;
    const mask = await gatherMask(d, sel.tiles, 0, R, signal);
    const px = new Uint16Array(await d.compositePixels(undefined, signal, R));
    progress(0.03);
    const out: Uint16Array[] = [], seed = newSeed();
    for (let i = 0; i < count; i++) {
      out.push(await generate(m.dir, m.up, px, mask, R.w, R.h, prompt, m.how, (seed + i * 7919) % 2 ** 31, (f) => progress(0.03 + ((i + f) / count) * 0.95), signal));
      aborted(signal);
    }
    const cur = d.history.current, name = d.nextName('Generatief' + label(prompt));
    const layers = out.map((res, i) => ({ ...d.pixelLayerFrom(count > 1 ? `Variant ${i + 1}` : name, new Uint8Array(res.buffer), R.w, R.h, R.x, R.y), visible: i === 0 }));
    const layer: Layer = count > 1 ? { ...newGroup(name, layers), expanded: false, variants: true } : layers[0];
    const f = find(cur.layers, cur.activeLayerId);
    const parentId = f?.parent?.id ?? null;
    const index = f ? f.index : 0;
    d.commit({ ...cur, layers: insertLayer(cur.layers, parentId, index, layer), activeLayerId: layer.id, editMask: false }, 'Generatief vullen');
    return true;
  });
  if (made && count > 1) setUi({ dialog: 'variants' });
  else if (made) toast('Klaar: het resultaat staat op een nieuwe laag. Niet goed? Verberg of verwijder de laag en probeer opnieuw voor een andere variant.', 'info');
}

/** De groep met varianten waar de actieve laag bij hoort. */
export function variantGroup(d: DocSession): GroupLayer | null {
  const st = d.history.current, f = find(st.layers, st.activeLayerId);
  for (const l of [f?.layer, f?.parent]) if (l?.kind === 'group' && l.variants && l.children.length > 1) return l;
  return null;
}

export interface VariantThumb {
  id: string;
  name: string;
  image: ImageData;
}

/** Kleine beelden van elke variant, in de foto gezet. */
export async function variantThumbs(d: DocSession, signal: AbortSignal): Promise<{ thumbs: VariantThumb[]; shown: string } | null> {
  const g = variantGroup(d), st = d.history.current;
  if (!g) return null;
  let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0;
  for (const c of g.children) if (c.kind === 'pixel') for (const k of Object.keys(c.tiles)) {
    const [tx, ty] = k.split(',').map(Number);
    x0 = Math.min(x0, tx * TILE);
    y0 = Math.min(y0, ty * TILE);
    x1 = Math.max(x1, (tx + 1) * TILE);
    y1 = Math.max(y1, (ty + 1) * TILE);
  }
  const R = cover(st, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  if (!R) return null;
  const thumbs: VariantThumb[] = [];
  for (const c of g.children) {
    const layers = mapLayer(st.layers, g.id, (l) => ({ ...l, visible: true, children: g.children.map((q) => ({ ...q, visible: q.id === c.id })) }) as GroupLayer);
    const one = { ...st, layers };
    const px = new Uint16Array(await d.compositor.readComposite(one, compile(one, { fx: d.fx }), undefined, signal, R));
    aborted(signal);
    thumbs.push({ id: c.id, name: c.name, image: smallImage(d, shrinkRegion(px, R, 420)) });
  }
  return { thumbs, shown: g.children.find((c) => c.visible)?.id ?? g.children[0].id };
}

const show = (d: DocSession, id: string) => {
  const g = variantGroup(d);
  return g && { ...g, visible: true, children: g.children.map((c) => ({ ...c, visible: c.id === id })) };
};

export function chooseVariant(d: DocSession, id: string) {
  const g = show(d, id), st = d.history.current;
  if (g) d.commit({ ...st, layers: mapLayer(st.layers, g.id, () => g), activeLayerId: g.id, editMask: false }, 'Variant kiezen');
}

/** Houdt één variant over, als gewone laag op de plaats van de groep. */
export function keepVariant(d: DocSession, id: string) {
  const g = show(d, id), st = d.history.current, one = g?.children.find((c) => c.id === id);
  if (!g || !one) return;
  const layer = { ...one, name: g.name, visible: true, opacity: g.opacity, blend: g.blend === 'passThrough' ? one.blend : g.blend } as Layer;
  d.commit({ ...st, layers: mapLayer(st.layers, g.id, () => layer), activeLayerId: layer.id, editMask: false }, 'Andere varianten weggooien');
}

export interface Expand {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Grootste toegelaten document na uitbreiden. */
export const EXPAND_MAX_PX = 150e6;

/**
 * Afbeelding > Generatief uitbreiden: maakt een nieuw, groter document met de foto als onderste
 * laag en de AI-aanvulling buiten de rand als aparte laag. Het origineel blijft ongewijzigd.
 */
export async function generativeExpand(d: DocSession, e: Expand, prompt: string, quality: GenQuality) {
  const st = d.history.current;
  const W = st.width;
  const H = st.height;
  const ex = { left: Math.max(0, Math.round(e.left)), right: Math.max(0, Math.round(e.right)), top: Math.max(0, Math.round(e.top)), bottom: Math.max(0, Math.round(e.bottom)) };
  const NW = W + ex.left + ex.right;
  const NH = H + ex.top + ex.bottom;
  if (NW === W && NH === H) return toast('Geef aan hoeveel pixels er bij moeten.', 'warning');
  if (NW * NH > EXPAND_MAX_PX) return toast(`Te groot: het resultaat zou ${Math.round((NW * NH) / 1e6)} MP worden (hoogstens ${EXPAND_MAX_PX / 1e6} MP).`, 'error');
  const m = await models(quality);
  if (!m) return;
  const gpu = ui().gpu;
  if (!gpu) throw new Error('geen videokaart');
  const out = await runTask('Generatief uitbreiden (AI)', async (progress, signal) => {
    const src = new Uint16Array(await d.compositePixels((f) => progress(f * 0.04), signal));
    // werkdoek: de foto op zijn plek, de rest leeg; `filled` zegt wat al beeld heeft
    const canvas = new Uint16Array(NW * NH * 4);
    const filled = new Uint8Array(NW * NH);
    for (let y = 0; y < H; y++) {
      canvas.set(src.subarray(y * W * 4, (y + 1) * W * 4), ((y + ex.top) * NW + ex.left) * 4);
      filled.fill(1, (y + ex.top) * NW + ex.left, (y + ex.top) * NW + ex.left + W);
    }
    // de nieuwe laag: alleen wat het model maakt (en een zachte overgang over de rand)
    const gen = new Uint16Array(NW * NH * 4);
    // één stuk per kant, met genoeg foto erbij als voorbeeld (vierkant als het kan, zoals bij vullen)
    const sides: Rect[] = [];
    if (ex.left) sides.push({ x: 0, y: 0, w: Math.min(NW, Math.max(ex.left * 2, NH)), h: NH });
    if (ex.right) { const w = Math.min(NW, Math.max(ex.right * 2, NH)); sides.push({ x: NW - w, y: 0, w, h: NH }); }
    if (ex.top) sides.push({ x: 0, y: 0, w: NW, h: Math.min(NH, Math.max(ex.top * 2, NW)) });
    if (ex.bottom) { const h = Math.min(NH, Math.max(ex.bottom * 2, NW)); sides.push({ x: 0, y: NH - h, w: NW, h }); }
    const seed = newSeed();
    const one = 0.94 / sides.length;
    for (let s = 0; s < sides.length; s++) {
      const R = sides[s];
      const px = new Uint16Array(R.w * R.h * 4);
      const mask = new Uint16Array(R.w * R.h);
      const ONE = toHalf(1);
      let todo = 0;
      for (let y = 0; y < R.h; y++) {
        const row = (R.y + y) * NW + R.x;
        px.set(canvas.subarray(row * 4, (row + R.w) * 4), y * R.w * 4);
        for (let x = 0; x < R.w; x++)
          if (!filled[row + x]) {
            mask[y * R.w + x] = ONE;
            todo++;
          }
      }
      if (!todo) continue;
      const res = await generate(m.dir, m.up, px, mask, R.w, R.h, prompt, m.how, seed + s, (f) => progress(0.04 + one * (s + f)), signal);
      aborted(signal);
      // in het werkdoek en de nieuwe laag zetten (zacht over wat er al stond)
      for (let y = 0; y < R.h; y++)
        for (let x = 0; x < R.w; x++) {
          const i = (y * R.w + x) * 4;
          const a = fromHalf(res[i + 3]);
          if (a <= 0) continue;
          const j = ((R.y + y) * NW + R.x + x) * 4;
          // de laag heeft rechte (niet voorvermenigvuldigde) kleur: mengen met wat de laag al had
          const ga = fromHalf(gen[j + 3]);
          const na = ga + a * (1 - ga);
          for (let c = 0; c < 3; c++) {
            const v = fromHalf(res[i + c]);
            canvas[j + c] = toHalf(fromHalf(canvas[j + c]) * (1 - a) + v * a);
            gen[j + c] = toHalf((fromHalf(gen[j + c]) * ga * (1 - a) + v * a) / na);
          }
          canvas[j + 3] = toHalf(1);
          gen[j + 3] = toHalf(na);
          filled[(R.y + y) * NW + R.x + x] = 1;
        }
    }
    // de foto zelf op het nieuwe doek (rest doorzichtig)
    const base = new Uint16Array(NW * NH * 4);
    for (let y = 0; y < H; y++) base.set(src.subarray(y * W * 4, (y + 1) * W * 4), ((y + ex.top) * NW + ex.left) * 4);
    return { base, gen };
  });
  if (!out) return;
  const { DocSession: DS } = await import('../doc/session');
  const { addDoc } = await import('./actions');
  const title = `${st.title.replace(/\.[^.]+$/, '')} uitgebreid`;
  const nd = await runTask(
    'Nieuw document maken',
    () =>
      DS.fromLayers(
        gpu,
        api(),
        { title, width: NW, height: NH, space: st.space },
        [
          { name: 'Origineel', pixels: out.base.buffer as ArrayBuffer },
          { name: 'Uitbreiding (AI)' + label(prompt), pixels: out.gen.buffer as ArrayBuffer },
        ],
        'Generatief uitbreiden',
      ),
    false,
  );
  if (nd) {
    addDoc(nd);
    toast(`Uitgebreid naar ${NW} × ${NH} px in een nieuw document. De aanvulling staat op een eigen laag; het origineel blijft ongewijzigd.`, 'info');
  }
}
