// Chroom met lagen: een look die uit meer bestaat dan één laagstijl. De gekozen laag (tekst, vorm of logo)
// blijft gewoon te bewerken en komt in een groep met een Curvenlaag, een kleurlaag, een gloed en glinsteringen.
import type { Adjustment, Pt } from '../../core/adjust';
import { defaultAdjustment } from '../../core/adjust';
import { allTileKeys, find, insertLayer, mapLayer, newAdjustLayer, newGroup, newPixelLayer, parseKey, removeLayer, TILE, type GroupLayer, type Layer, type LayerStyle, type TileRef } from '../../core/document';
import type { BlendMode } from '../../core/blend';
import type { GradientStop } from '../../core/gradient';
import { scaleStyle } from '../../core/fxCompute';
import { placeSparkles, sparkleAt, strokeWidth, type SparkleOpts } from '../../core/sparkles';
import { hexToRgb } from '../../core/color';
import { toHalf } from '../../core/half';
import { canStyle, FX_DEFAULTS as D, layerAlpha } from './layerStyles';
import { scatterColor } from './region';
import type { DocSession } from './session';

export interface LookClip { name: string; adjust: Adjustment; opacity?: number; blend?: BlendMode }
export interface Look {
  id: string;
  name: string;
  en: string;
  /** maten voor streken van 100 pixels dik */
  style: LayerStyle;
  /** extra randen eromheen, van binnen naar buiten: elke stijl komt op een eigen groep */
  rims?: LayerStyle[];
  /** van onder naar boven */
  clips: LookClip[];
  /** stijl op de groep rond de letters: gloed, rand */
  group: LayerStyle;
  sparkles: SparkleOpts | null;
  /** gekleurd licht rond de eerste glinstering; straal in keren de dikte van de letters */
  light?: { color: string; size: number; opacity: number };
  /** fijne korrel over de letters, 0..1 */
  grain?: number;
}

const stops = (...s: [number, string][]): GradientStop[] => s.map(([pos, hex]) => ({ pos, hex, alpha: 1 }));
const curves = (name: string, c: { rgb?: Pt[]; r?: Pt[]; g?: Pt[]; b?: Pt[] }): LookClip => {
  const a = defaultAdjustment('curves') as Extract<Adjustment, { type: 'curves' }>;
  return { name, adjust: { ...a, curves: { ...a.curves, ...c } } };
};
const map = (name: string, s: GradientStop[]): LookClip => ({ name, adjust: { type: 'gradientMap', stops: s, reverse: false, dither: true } });
const own = { global: undefined };

const rim = (size: number, position: 'inside' | 'outside'): NonNullable<LayerStyle['stroke']> => ({
  ...D.stroke, size, position, fill: 'gradient', gradient: { stops: stops([0, '#707070'], [1, '#ffffff']), smooth: 1, shape: 'linear', angle: 90, scale: 100, reverse: false },
});

export const LOOKS: Look[] = [
  {
    id: 'look:blue', name: 'Chroom blauw', en: 'Y2K Chrome',
    style: {
      colorOverlay: { ...D.colorOverlay, color: '#ffffff' },
      bevel: { ...D.bevel, ...own, size: 60, depth: 130, soften: 12, angle: 175, altitude: 45, gloss: 'ring', glossAa: true, highlight: 0.3, shadow: 0.6 },
      innerShadow: { ...D.innerShadow, ...own, opacity: 0.16, distance: 0, size: 43 },
    },
    clips: [
      curves('Chroomcurve', { rgb: [[0, 0.15], [0.35, 0.2], [0.5, 0.6], [0.65, 1], [0.8, 0.35], [0.92, 0.6], [1, 0.95]] }),
      map('Blauw', stops([0, '#16246f'], [0.25, '#3f5cd8'], [0.5, '#8f9ff2'], [0.75, '#d3dbff'], [1, '#ffffff'])),
    ],
    group: {
      outerGlow: { ...D.outerGlow, color: '#8fa0ff', opacity: 0.5, size: 130 },
      innerGlow: { ...D.innerGlow, color: '#dfe6ff', opacity: 0.8, size: 14 },
    },
    sparkles: { count: 14, size: 2.6, angle: 45 },
  },
  {
    id: 'look:purple', name: 'Chroom paars en oranje', en: 'Purple Orange Chrome',
    style: {
      bevel: { ...D.bevel, ...own, size: 25, depth: 1000, soften: 5, angle: 120, altitude: 30, gloss: 'ringDouble', glossAa: true, highlight: 0.9, shadow: 0.25 },
      innerShadow: { ...D.innerShadow, ...own, blend: 'overlay', opacity: 0.6, angle: 90, distance: 20, spread: 0.07, size: 170 },
      satin: { ...D.satin, color: '#ffffff', blend: 'vividLight', opacity: 0.52, angle: -135, distance: 70, size: 110, contour: 'ringDouble', invert: true },
      gradientOverlay: { ...D.gradientOverlay, angle: -45, scale: 87, stops: stops([0, '#101010'], [0.14, '#e8e8e8'], [0.3, '#202020'], [0.42, '#e8e8e8'], [0.6, '#181818'], [0.78, '#f0f0f0'], [1, '#303030']) },
    },
    clips: [map('Paars en oranje', stops([0, '#000000'], [0.22, '#08000c'], [0.45, '#c223d8'], [0.6, '#f03ad0'], [0.7, '#ff8a1c'], [0.9, '#ff981c'], [1, '#fff3cf']))],
    group: { outerGlow: { ...D.outerGlow, color: '#d420ff', opacity: 0.8, size: 38, noise: 0.35 } },
    sparkles: { count: 1, size: 1.1, angle: 20 },
  },
  {
    id: 'look:iris', name: 'Chroom regenboog', en: 'Iridescent Chrome',
    style: {
      gradientOverlay: { ...D.gradientOverlay, angle: 78, stops: stops([0, '#565656'], [0.2, '#a8a8a8'], [0.42, '#626262'], [0.62, '#b8b8b8'], [0.8, '#5a5a5a'], [1, '#a4a4a4']) },
      satin: { ...D.satin, color: '#ffffff', blend: 'overlay', opacity: 0.3, angle: 17, distance: 60, size: 90, contour: 'gaussian', invert: false },
      bevel: { ...D.bevel, ...own, size: 30, depth: 140, soften: 10, angle: 110, altitude: 50, highlight: 1, shadow: 0.95 },
    },
    clips: [
      // drie kanalen die uit elkaar lopen, zoals olie op water
      curves('Regenboogcurve', {
        r: [[0, 0.92], [0.05, 0.2], [0.1, 0.95], [0.16, 0.95], [0.22, 0.2], [0.3, 0.72], [0.4, 0.5], [0.5, 0.08], [0.6, 0.1], [0.68, 0.5], [0.76, 0.98], [0.84, 0.3], [0.92, 0.95], [1, 0.3]],
        g: [[0, 0.93], [0.05, 0.2], [0.1, 0.95], [0.16, 0.45], [0.22, 0.6], [0.3, 0.3], [0.4, 0.33], [0.5, 0.1], [0.6, 0.45], [0.68, 0.85], [0.76, 0.9], [0.84, 0.35], [0.92, 0.95], [1, 0.32]],
        b: [[0, 0.95], [0.05, 0.25], [0.1, 0.9], [0.16, 0.15], [0.22, 0.85], [0.3, 0.15], [0.4, 0.22], [0.5, 0.3], [0.6, 0.82], [0.68, 0.95], [0.76, 0.6], [0.84, 0.9], [0.92, 0.9], [1, 0.4]],
      }),
      { name: 'Kleur dempen', adjust: defaultAdjustment('blackWhite'), opacity: 0.12 },
    ],
    group: {
      bevel: { ...D.bevel, ...own, size: 10, depth: 272, angle: 90, altitude: 30, hiBlend: 'multiply', hiColor: '#000000', highlight: 0.25, shadow: 0.45 },
      stroke: { ...D.stroke, color: '#5d626c', size: 2 },
    },
    sparkles: null,
  },
  {
    id: 'look:pink', name: 'Chroom paars en roze', en: 'Purple Pink Chrome',
    style: {
      gradientOverlay: { ...D.gradientOverlay, angle: -100, stops: stops([0, '#0c0c0c'], [1, '#f4f4f4']) },
      bevel: { ...D.bevel, ...own, size: 30, depth: 200, soften: 3, angle: 120, altitude: 30, gloss: 'ring', glossAa: true, highlight: 0.45, shadow: 0.35 },
    },
    clips: [
      curves('Chroomcurve', { rgb: [[0, 0.75], [0.12, 0.15], [0.25, 0.9], [0.4, 0.55], [0.5, 0.08], [0.62, 0.95], [0.75, 0.6], [0.86, 0.15], [1, 0.9]] }),
      map('Paars en roze', stops([0, '#0d0838'], [0.2, '#2a1a94'], [0.38, '#6a3fd0'], [0.55, '#c566dc'], [0.72, '#f0a4e6'], [0.88, '#fbdcf4'], [1, '#ffffff'])),
    ],
    group: {},
    sparkles: { count: 1, size: 3.2, angle: 20 },
    light: { color: '#3a1fd0', size: 12, opacity: 0.6 },
    grain: 0.16,
  },
  {
    id: 'look:dark', name: 'Chroom donker', en: 'Dark Chrome',
    style: {
      colorOverlay: { ...D.colorOverlay, color: '#808080' },
      bevel: { ...D.bevel, ...own, size: 100, depth: 300, soften: 14, angle: 148, altitude: 30, gloss: 'ringDouble', glossAa: true, highlight: 0.9, shadow: 0.9 },
    },
    rims: [
      { stroke: rim(6, 'inside'), bevel: { ...D.bevel, ...own, kind: 'stroke', size: 7, depth: 100, soften: 0, angle: 90, altitude: 30, gloss: 'ring', glossAa: true, highlight: 0.75, shadow: 0.9 } },
      { stroke: rim(4, 'outside'), bevel: { ...D.bevel, ...own, kind: 'stroke', size: 4, depth: 95, soften: 0, angle: 90, altitude: 30, gloss: 'ringDouble', glossAa: true, highlight: 0.75, shadow: 0 } },
    ],
    clips: [map('Donkerblauw', stops([0, '#000000'], [0.2, '#05030f'], [0.34, '#30245f'], [0.5, '#4a78cc'], [0.66, '#8fc0ee'], [0.82, '#dff0f8'], [1, '#f2fafc']))],
    group: {},
    sparkles: null,
    grain: 0.12,
  },
];

/** De look-groep waar deze laag in zit (of die ze zelf is). */
export function lookOf(layers: Layer[], id: string | null): GroupLayer | null {
  let f = find(layers, id);
  while (f) {
    if (f.layer.kind === 'group' && f.layer.look) return f.layer;
    f = f.parent ? find(layers, f.parent.id) : null;
  }
  return null;
}

/** De laag waar een look omheen gebouwd is. */
function coreOf(g: GroupLayer): Layer | null {
  const hit = find(g.children, g.look!.layer)?.layer;
  if (hit) return hit;
  // een gedupliceerde look heeft lagen met een nieuwe naamplaat: de letters liggen onder de aanpassingen
  let l: Layer | undefined = g.children.find((x) => x.kind === 'group');
  while (l?.kind === 'group') l = l.children[l.children.length - 1];
  return l ?? null;
}

/** Vorm van een laag, verkleind tot een vlotte maat. */
async function shapeOf(d: DocSession, l: Layer) {
  const s = await layerAlpha(d, l, 1.5e6);
  if (!s) return null;
  const k = 2 ** s.lod;
  return { ...s, k, stem: strokeWidth(s.a, s.R.w, s.R.h) * k };
}

/** Tekent een kleur met een sterkte per punt op een nieuwe laag, alleen in de tegels waar iets komt. */
function drawLayer(d: DocSession, name: string, color: [number, number, number], discs: { x: number; y: number; r: number }[], at: (x: number, y: number) => number) {
  const st = d.history.current, T = TILE, tiles: Record<string, TileRef> = {}, c = color.map(toHalf);
  for (const key of allTileKeys(st)) {
    const [tx, ty] = parseKey(key), X = tx * T, Y = ty * T;
    if (!discs.some((q) => q.x + q.r > X && q.x - q.r < X + T && q.y + q.r > Y && q.y - q.r < Y + T)) continue;
    const px = new Uint16Array(T * T * 4);
    for (let y = 0, i = 0; y < T; y++)
      for (let x = 0; x < T; x++, i += 4) {
        const v = at(X + x + 0.5, Y + y + 0.5);
        if (v < 1 / 2048) continue;
        for (let k = 0; k < 3; k++) px[i + k] = c[k];
        px[i + 3] = toHalf(v);
      }
    for (const [k, t] of Object.entries(scatterColor(d, px, { x: X, y: Y, w: T, h: T }))) if (t) tiles[k] = t;
  }
  return Object.keys(tiles).length ? { ...newPixelLayer(name, tiles), sparkles: true } : null;
}

/** Glinsteringen, en daaronder het licht eromheen als de look dat heeft. */
async function sparkleLayers(d: DocSession, l: Layer, o: SparkleOpts, light?: Look['light']): Promise<Layer[]> {
  const s = await shapeOf(d, l);
  if (!s) return [];
  const list = placeSparkles(s.a, s.R.w, s.R.h, s.stem / s.k, o).map((q) => ({ ...q, x: (q.x + s.R.x) * s.k, y: (q.y + s.R.y) * s.k, r: Math.max(6, q.r * s.k) }));
  if (!list.length) return [];
  const out: (Layer | null)[] = [drawLayer(d, 'Glinsteringen', [1, 1, 1], list, (x, y) => {
    let v = 0;
    for (const q of list) if (Math.abs(q.x - x) < q.r && Math.abs(q.y - y) < q.r) v += (1 - v) * sparkleAt(q, x, y);
    return v;
  })];
  if (light) {
    const q = list[0], r = Math.max(24, light.size * s.stem);
    const made = drawLayer(d, 'Licht', hexToRgb(light.color), [{ ...q, r }], (x, y) => Math.max(0, 1 - Math.hypot(x - q.x, y - q.y) / r) ** 2);
    if (made) out.push({ ...made, blend: 'linearDodge', opacity: light.opacity });
  }
  return out.filter((x): x is Layer => !!x);
}

/** Korrel: één tegel met grijze ruis, overal dezelfde, dus nauwelijks extra geheugen. */
function grainLayer(d: DocSession, amount: number): Layer {
  const T = TILE, px = new Uint16Array(T * T * 4), one = toHalf(1);
  let q = 0x2f6e2b1;
  for (let i = 0; i < px.length; i += 4) {
    let v = 0;
    for (let k = 0; k < 3; k++) { q = (Math.imul(q, 1664525) + 1013904223) | 0; v += (q >>> 8) / 16777216; }
    px[i] = px[i + 1] = px[i + 2] = toHalf(v / 3);
    px[i + 3] = one;
  }
  const t = d.tiles.upload('color', px, 0, T * 8, T, T, 0);
  d.tiles.flushMips();
  return { ...newPixelLayer('Korrel', Object.fromEntries(allTileKeys(d.history.current).map((k) => [k, t]))), clipped: true, blend: 'overlay', opacity: amount };
}

/** Zet een look op elke gekozen laag, als één stap. Zit de laag al in een look, dan komt de nieuwe in de plaats. */
export async function applyLook(d: DocSession, look: Look): Promise<number> {
  let st = d.history.current, active: string | null = null;
  const done = new Set<string>();
  for (const id of d.selectedLayerIds()) {
    const old = lookOf(st.layers, id);
    const target = old ?? find(st.layers, id)?.layer;
    const core = old ? coreOf(old) : target;
    if (!target || !core || !canStyle(core) || done.has(core.id)) continue;
    const shape = await shapeOf(d, core);
    if (!shape) continue;
    done.add(core.id);
    const k = Math.min(12, Math.max(0.03, shape.stem / 100));
    // uitknippen, stand en masker van de laag zelf blijven; alleen haar stijl verandert
    const inner = { ...core, clipped: false, style: scaleStyle(look.style, k), fillOpacity: undefined } as Layer;
    const clips = look.clips.map((c): Layer => ({ ...newAdjustLayer(c.name, c.adjust), mask: null, clipped: true, opacity: c.opacity ?? 1, blend: c.blend ?? 'normal' }));
    if (look.grain) clips.push(grainLayer(d, look.grain));
    let body = inner;
    for (const st of look.rims ?? []) body = { ...newGroup('Rand', [body]), style: scaleStyle(st, k) };
    const letters: GroupLayer = { ...newGroup('Letters', [...clips.reverse(), body]), style: scaleStyle(look.group, k) };
    const stars = look.sparkles ? await sparkleLayers(d, core, look.sparkles, look.light) : [];
    const group: GroupLayer = { ...newGroup(look.name, [...stars, letters]), look: { id: look.id, layer: core.id } };
    st = { ...st, layers: mapLayer(st.layers, target.id, () => group) };
    active = core.id;
  }
  if (done.size) d.commit({ ...st, activeLayerId: active, selectedIds: undefined, editMask: false }, `Stijl: ${look.name}`);
  return done.size;
}

/** Haalt een look weg: de laag zelf komt terug op haar plaats, zonder stijl. */
export function removeLook(d: DocSession): boolean {
  let st = d.history.current, active: string | null = null;
  for (const id of d.selectedLayerIds()) {
    const g = lookOf(st.layers, id), core = g && coreOf(g);
    if (!g || !core) continue;
    st = { ...st, layers: mapLayer(st.layers, g.id, () => ({ ...core, style: undefined }) as Layer) };
    active = core.id;
  }
  if (!active) return false;
  d.commit({ ...st, activeLayerId: active, selectedIds: undefined, editMask: false }, 'Stijl wissen');
  return true;
}

/** Glinsteringen op de hoeken van de gekozen laag; staan ze er al, dan worden ze opnieuw geplaatst. */
export async function addSparkles(d: DocSession): Promise<boolean> {
  const st = d.history.current, g = lookOf(st.layers, st.activeLayerId);
  const l = g ? coreOf(g) : d.activeLayer;
  if (!l || !canStyle(l)) return false;
  const look = LOOKS.find((x) => x.id === g?.look?.id);
  const made = await sparkleLayers(d, l, look?.sparkles ?? LOOKS[0].sparkles!, look?.light);
  if (!made.length) return false;
  let layers = st.layers;
  const f = find(layers, g?.id ?? l.id)!, near = g ? g.children : f.siblings;
  // in een look alle oude weg; bij een losse laag alleen de laag die er vlak boven ligt
  for (const x of near) if (x.kind === 'pixel' && x.sparkles && (g || near.indexOf(x) === f.index - 1)) layers = removeLayer(layers, x.id);
  const at = g ? 0 : find(layers, l.id)!.index;
  made.forEach((m, i) => (layers = insertLayer(layers, g ? g.id : (f.parent?.id ?? null), at + i, m)));
  d.commit({ ...st, layers }, 'Glinsteringen');
  return true;
}
