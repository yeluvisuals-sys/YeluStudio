// Korte schrijfwijze voor de lijst ontwerpen (templateList*.ts).
import type { TextStyle } from './document';
import type { Lettering } from './lettering';
import { box } from './ornaments';
import type { SubPath } from './path';
import type { FillL, PhotoL, ShapeL, SoftL, Template, TemplateCat, TemplateLayer, TextL } from './templates';

type Opt = Partial<Omit<TextL, 'k' | 't' | 'x' | 'y' | 'size' | 'set'>> & { b?: boolean; it?: boolean; al?: TextStyle['align']; tr?: number; ld?: number; set?: Partial<TextStyle> };
const text = (t: string, x: number, y: number, font: string, color: string, o: Opt): TextL => {
  const { b, it, al, tr, ld, set, ...rest } = o;
  return { k: 'text', t, x, y, ...rest, set: { font, color, ...(b && { bold: true }), ...(it && { italic: true }), ...(al && { align: al }), ...(tr != null && { tracking: tr }), ...(ld != null && { leading: ld }), ...set } };
};
/** Tekst: veldnaam, inhoud, plaats, grootte, lettertype en kleur. */
export const T = (label: string, t: string, x: number, y: number, size: number, font: string, color: string, o: Opt = {}): TextL => ({ ...text(t, x, y, font, color, o), id: o.id ?? label.toLowerCase().replace(/[^a-z0-9]+/g, '-'), label, size });
/** Letterwerk: tekst die een vak vult. */
export const L = (label: string, t: string, x: number, y: number, w: number, h: number, font: string, color: string, fit: Partial<Lettering> = {}, o: Opt = {}): TextL => ({ ...text(t, x, y, font, color, o), id: o.id ?? label.toLowerCase().replace(/[^a-z0-9]+/g, '-'), label, size: 200, fit: { w, h, ...fit } });
export const P = (id: string, label: string, x: number, y: number, w: number, h: number, o: Partial<PhotoL> = {}): PhotoL => ({ k: 'photo', id, label, x, y, w, h, ...o });
export const S = (subs: SubPath | SubPath[], fill: string, o: Partial<ShapeL> = {}): ShapeL => ({ k: 'shape', subs: Array.isArray(subs) ? subs : [subs], fill, ...o });
export const LN = (subs: SubPath | SubPath[], stroke: string, sw: number, o: Partial<ShapeL> = {}): ShapeL => ({ k: 'shape', subs: Array.isArray(subs) ? subs : [subs], stroke, sw, ...o });
export const R = (x: number, y: number, w: number, h: number, fill: string, o: Partial<ShapeL> = {}): ShapeL => S(box(x, y, w, h), fill, o);
/** Rand langs het hele blad. */
export const FRAME = (w: number, h: number, t: number, fill: string): ShapeL => S([box(0, 0, w, h), box(t, t, w - 2 * t, h - 2 * t)], fill, { name: 'Rand', flex: true });
export const F = (c: string): FillL => ({ k: 'fill', c });
export const G = (x: number, y: number, w: number, h: number, o: Partial<SoftL> = {}): SoftL => ({ k: 'soft', x, y, w, h, ...o });

export const PW = 1400, PH = 1980;
const size: Record<TemplateCat, [number, number]> = { poster: [PW, PH], post: [1080, 1350], story: [1080, 1920] };
export const make = (id: string, nl: string, cat: TemplateCat, layers: () => TemplateLayer[]): Template => ({ id, nl, cat, w: size[cat][0], h: size[cat][1], layers });

/** Lagen die samen één geheel zijn en dat in elk formaat blijven. */
export const pin = (x: number, y: number, ...layers: TemplateLayer[]): TemplateLayer[] => layers.map((l) => ({ ...l, pin: [x, y] }));
