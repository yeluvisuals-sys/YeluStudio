// Kant-en-klare ontwerpen: de beschrijving van een ontwerp en het omrekenen naar een ander formaat.
// Een ontwerp is gewoon een lijst lagen. Wie het gebruikt, vult foto's en teksten in; al de rest staat klaar.
import type { ArtFill, ArtLook } from './art';
import type { DesignFamily } from './design';
import type { LayerStyle, TextStyle } from './document';
import type { Lettering } from './lettering';
import type { SubPath, Vec } from './path';

export type TemplateCat = 'poster' | 'post' | 'story';
export type DesignPick = [DesignFamily, string, Record<string, number>?, string[]?, number?];

interface Common {
  name?: string;
  op?: number;
  blend?: string;
  /** alleen te zien op de laag eronder */
  clip?: boolean;
  design?: DesignPick;
  style?: { [K in keyof LayerStyle]?: Partial<NonNullable<LayerStyle[K]>> };
  /** meegerekt met het formaat, of juist nooit (standaard: wat van rand tot rand loopt, rekt mee) */
  flex?: boolean;
  /** hoort bij dit punt: schuift daarmee mee en rekt nooit */
  pin?: [number, number];
}
export interface FillL extends Common { k: 'fill'; c: string }
export interface ArtL extends Common { k: 'art'; look: ArtLook; set?: Partial<ArtFill> }
export interface PhotoTone { bw?: boolean; contrast?: number; bright?: number; /** donker en licht, sRGB */ duo?: [string, string] }
export interface Frame { x: number; y: number; w: number; h: number; r?: number | number[]; /** eigen vorm, in 0..1 van het kader */ subs?: SubPath[]; rot?: number }
export interface PhotoView { zoom: number; fx: number; fy: number }
export interface PhotoL extends Common, Frame, Partial<PhotoView> {
  k: 'photo';
  id: string;
  label?: string;
  /** het onderwerp uitgeknipt, helemaal in het kader */
  cut?: boolean;
  tone?: PhotoTone;
  flip?: boolean;
}
export interface TextL extends Common {
  k: 'text';
  /** teksten met hetzelfde id veranderen samen; zonder id is het een vaste tekst die je in de laag zelf wijzigt */
  id?: string;
  label?: string;
  t: string;
  x: number;
  y: number;
  size?: number;
  /** ankerpunt links/midden/rechts volgt `align`; hoogte: bovenkant van de letters (of midden, of onderkant) */
  v?: 'mid' | 'bottom';
  /** letters worden kleiner als de tekst breder wordt dan dit */
  max?: number;
  rot?: number;
  set?: Partial<TextStyle>;
  fit?: Lettering;
  /** chroom uit het paneel Stijlen */
  look?: string;
}
export interface ShapeL extends Common { k: 'shape'; subs: SubPath[]; fill?: string; stroke?: string; sw?: number; round?: boolean; dash?: [number, number]; rule?: 'nonzero' }
/** Zachte schaduw of verloop: een gewone pixellaag. */
export interface SoftL extends Common { k: 'soft'; x: number; y: number; w: number; h: number; oval?: boolean; blur?: number; c?: string; /** verloop van boven naar onder (of onder een hoek), met doorzichtigheid */ grad?: [string, number][]; angle?: number }
export interface SkyL extends Common { k: 'sky'; sky: string }
/** Kader als pad in pixels, vanaf (0,0). */
export function framePath(f: { w: number; h: number; r?: number | number[]; subs?: SubPath[] }): SubPath[] | null {
  if (!f.subs) return null;
  const at = ([x, y]: Vec): Vec => [x * f.w, y * f.h];
  return f.subs.map((s) => ({ closed: true, anchors: s.anchors.map((a) => ({ p: at(a.p), i: at(a.i), o: at(a.o) })) }));
}

export type TemplateLayer = FillL | ArtL | PhotoL | TextL | ShapeL | SoftL | SkyL;

export interface Template {
  id: string;
  nl: string;
  cat: TemplateCat;
  w: number;
  h: number;
  /** onderste laag eerst */
  layers: () => TemplateLayer[];
}

export interface TemplateFormat { id: string; nl: string; en: string; w: number; h: number; cat: TemplateCat | 'square' }
export const TEMPLATE_FORMATS: TemplateFormat[] = [
  { id: 'poster', nl: 'Poster A4', en: 'A4 Poster', w: 2480, h: 3508, cat: 'poster' },
  { id: 'post', nl: 'Post 4:5', en: 'Portrait Post', w: 1080, h: 1350, cat: 'post' },
  { id: 'square', nl: 'Vierkant', en: 'Square Post', w: 1080, h: 1080, cat: 'square' },
  { id: 'story', nl: 'Story 9:16', en: 'Story', w: 1080, h: 1920, cat: 'story' },
];
export const formatFor = (cat: TemplateCat) => TEMPLATE_FORMATS.find((f) => f.cat === cat)!;

export function subBounds(subs: SubPath[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of subs) for (const a of s.anchors) { x0 = Math.min(x0, a.p[0]); x1 = Math.max(x1, a.p[0]); y0 = Math.min(y0, a.p[1]); y1 = Math.max(y1, a.p[1]); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const PX = ['size', 'distance'];
/** Een laagstijl op een andere maat. */
export function scaleStyle<T extends object>(s: T, k: number): T {
  return Object.fromEntries(Object.entries(s).map(([n, e]) => [n, e && typeof e === 'object' ? Object.fromEntries(Object.entries(e).map(([p, v]) => [p, PX.includes(p) && typeof v === 'number' ? v * k : v])) : e])) as T;
}

/** Plaats langs één kant: dicht bij een rand blijft de afstand tot die rand, het midden vangt het verschil op. */
function axis(from: number, to: number, k: number) {
  const a = from * 0.3, b = from * 0.7, s = (to - 0.6 * from * k) / (from * 0.4);
  return (p: number) => (p <= a ? p * k : p >= b ? to - (from - p) * k : a * k + (p - a) * s);
}

/**
 * Rekent de lagen om naar een ander formaat. Foto's, letterwerk en vlakken van rand tot rand rekken mee;
 * gewone tekst en losse vormen houden hun verhouding en schuiven naar dezelfde plaats.
 */
export function reflow(layers: TemplateLayer[], from: { w: number; h: number }, to: { w: number; h: number }): TemplateLayer[] {
  const k = Math.min(to.w / from.w, to.h / from.h), mx = axis(from.w, to.w, k), my = axis(from.h, to.h, k);
  const at = (l: TemplateLayer, x: number, y: number): Vec => (l.pin ? [mx(l.pin[0]) + (x - l.pin[0]) * k, my(l.pin[1]) + (y - l.pin[1]) * k] : [mx(x), my(y)]);
  /** meerekken: de vier randen schuiven elk apart; anders schuift het midden */
  const place = (l: TemplateLayer, b: { x: number; y: number; w: number; h: number }, flex: boolean) => {
    if (flex && !l.pin) { const x = mx(b.x), y = my(b.y); return { x, y, w: mx(b.x + b.w) - x, h: my(b.y + b.h) - y }; }
    const [cx, cy] = at(l, b.x + b.w / 2, b.y + b.h / 2);
    return { x: cx - (b.w * k) / 2, y: cy - (b.h * k) / 2, w: b.w * k, h: b.h * k };
  };
  const spans = (b: { x: number; y: number; w: number; h: number }) => (b.x <= 0 && b.x + b.w >= from.w) || (b.y <= 0 && b.y + b.h >= from.h);
  return layers.map((l0): TemplateLayer => {
    const l = l0.style ? { ...l0, style: scaleStyle(l0.style, k) } : l0;
    switch (l.k) {
      case 'photo':
        return { ...l, ...place(l, l, l.flex ?? !(l.cut || l.rot)), r: typeof l.r === 'number' ? l.r * k : l.r?.map((v) => v * k) };
      case 'soft':
        return { ...l, ...place(l, l, l.flex ?? (!l.oval && spans(l))), blur: (l.blur ?? 0) * k };
      case 'text': {
        if (l.fit) {
          const p = place(l, { x: l.x, y: l.y, w: l.fit.w, h: l.fit.h }, l.flex ?? !(l.fit.ring || l.fit.keep || l.rot));
          return { ...l, x: p.x, y: p.y, fit: { ...l.fit, w: p.w, h: p.h } };
        }
        const [x, y] = at(l, l.x, l.y);
        return { ...l, x, y, size: (l.size ?? 40) * k, max: l.max && l.max * k };
      }
      case 'shape': {
        const b = subBounds(l.subs), flex = !l.pin && (l.flex ?? spans(b)), p = place(l, b, false);
        const f = ([x, y]: Vec): Vec => (flex ? [mx(x), my(y)] : [p.x + (x - b.x) * k, p.y + (y - b.y) * k]);
        return { ...l, sw: l.sw && l.sw * k, dash: l.dash, subs: l.subs.map((s) => ({ closed: s.closed, anchors: s.anchors.map((a) => ({ p: f(a.p), i: f(a.i), o: f(a.o) })) })) };
      }
      default:
        return l;
    }
  });
}

/** Wat er in een ontwerp in te vullen is. */
export function templateFields(t: Template): { photos: { id: string; label: string; cut: boolean }[]; texts: { id: string; label: string; text: string }[] } {
  const photos = new Map<string, { id: string; label: string; cut: boolean }>(), texts = new Map<string, { id: string; label: string; text: string }>();
  for (const l of t.layers()) {
    if (l.k === 'photo') { const had = photos.get(l.id); photos.set(l.id, { id: l.id, label: l.label ?? had?.label ?? 'Foto', cut: !!l.cut || !!had?.cut }); }
    else if (l.k === 'text' && l.id && !texts.has(l.id)) texts.set(l.id, { id: l.id, label: l.label ?? 'Tekst', text: l.t });
  }
  return { photos: [...photos.values()], texts: [...texts.values()] };
}
