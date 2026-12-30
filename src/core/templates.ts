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
export interface SoftL extends Common { k: 'soft'; x: number; y: number; w: number; h: number; oval?: boolean; blur?: number; c?: string; /** verloop van boven naar onder (of onder een hoek), met doorzichtigheid */ grad?: [number, string][]; angle?: number }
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

/**
 * Rekent de lagen om naar een ander formaat. Foto's, letterwerk en vlakken van rand tot rand rekken mee;
 * gewone tekst en losse vormen houden hun verhouding en schuiven naar dezelfde plaats.
 */
export function reflow(layers: TemplateLayer[], from: { w: number; h: number }, to: { w: number; h: number }): TemplateLayer[] {
  const kx = to.w / from.w, ky = to.h / from.h, k = Math.min(kx, ky);
  const place = (b: { x: number; y: number; w: number; h: number }, flex: boolean | undefined) => {
    const wide = b.x <= 0 && b.x + b.w >= from.w, high = b.y <= 0 && b.y + b.h >= from.h;
    const sx = flex ?? wide ? kx : k, sy = flex ?? high ? ky : k;
    // wat aan een rand vastzit, blijft daar
    const at = (p: number, len: number, all: number, s: number, big: number) => (p <= 0 && p + len < all ? p * s : p + len >= all && p > 0 ? big - (all - p) * s : ((p + len / 2) / all) * big - (len * s) / 2);
    return { x: at(b.x, b.w, from.w, sx, to.w), y: at(b.y, b.h, from.h, sy, to.h), sx, sy };
  };
  return layers.map((l0): TemplateLayer => {
    const l = l0.style ? { ...l0, style: scaleStyle(l0.style, k) } : l0;
    switch (l.k) {
      case 'photo': {
        const p = place(l, l.flex ?? (l.cut || l.rot ? false : true));
        return { ...l, x: p.x, y: p.y, w: l.w * p.sx, h: l.h * p.sy, r: typeof l.r === 'number' ? l.r * k : l.r?.map((v) => v * k) };
      }
      case 'soft': {
        const p = place(l, l.flex);
        return { ...l, x: p.x, y: p.y, w: l.w * p.sx, h: l.h * p.sy, blur: (l.blur ?? 0) * k };
      }
      case 'text': {
        if (l.fit) {
          const p = place({ x: l.x, y: l.y, w: l.fit.w, h: l.fit.h }, l.flex ?? !(l.fit.ring || l.fit.keep || l.rot));
          return { ...l, x: p.x, y: p.y, fit: { ...l.fit, w: l.fit.w * p.sx, h: l.fit.h * p.sy } };
        }
        // links of rechts uitgelijnde tekst houdt haar afstand tot die kant
        const al = l.set?.align, x = al === 'right' ? to.w - (from.w - l.x) * k : al === 'center' ? l.x * kx : l.x * (l.x < from.w * 0.25 ? k : kx);
        return { ...l, x, y: l.y * ky, size: (l.size ?? 40) * k, max: l.max && l.max * (al === 'center' ? kx : k) };
      }
      case 'shape': {
        const b = subBounds(l.subs), p = place(b, l.flex), f = ([x, y]: Vec): Vec => [p.x + (x - b.x) * p.sx, p.y + (y - b.y) * p.sy];
        return { ...l, sw: l.sw && l.sw * k, subs: l.subs.map((s) => ({ closed: s.closed, anchors: s.anchors.map((a) => ({ p: f(a.p), i: f(a.i), o: f(a.o) })) })) };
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
