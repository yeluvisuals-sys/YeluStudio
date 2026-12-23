// Vertaling tussen de lagen van YeluStudio en de instellingen in een PSD (aanpassingen, vullagen,
// laagstijlen, tekst, vormen, maskers). De beeldmotor leest en schrijft de blokken in het bestand
// (engine/src/psdmeta.rs); de veldnamen hier zijn die van photocraft-doc. Alleen rekenwerk, geen pixels.
import { adjustFn, bandWeights, hslToRgb, lum, defaultAdjustment, type Adjustment, type Levels, type PatternRef, type Pt } from '../../core/adjust';
import { BLEND_BY_ID, type BlendMode } from '../../core/blend';
import { BLEND_IF_CHANNELS, cleanBlendIf, type BlendIf, type BlendRange } from '../../core/blendIf';
import { convertColor, hexToRgb, rgbToHex } from '../../core/color';
import { CONTOURS } from '../../core/contour';
import type { FxBevel, FxGlow, FxGradient, FxOverlay, FxPattern, FxSatin, FxShadow, FxStroke, LayerStyle, Locks, ShapeInfo, TextInfo, TextRun, TextRunStyle, VectorMask } from '../../core/document';
import type { GradientStop } from '../../core/gradient';
import { toHalf } from '../../core/half';
import type { SubPath, Vec } from '../../core/path';
import { WARP_STYLES, type WarpStyle } from '../../core/warps';
import type { SpaceId } from '../../shared/api';

type J = any; // JSON in de vorm van photocraft-doc

export interface MapCtx {
  space: SpaceId;
  ppi: number;
  /** wat niet precies over te zetten was, in gewone taal */
  notes: Set<string>;
}

// ---------------------------------------------------------------- kleuren, modi, verlopen

const colorOut = (hex: string, c: MapCtx, alpha = 1): J => ({ mode: 'Rgb', c: [...convertColor(hexToRgb(hex), 'srgb', c.space), 0], alpha });
const rgbOut = (hex: string, c: MapCtx) => convertColor(hexToRgb(hex), 'srgb', c.space);
const rgbIn = (rgb: number[], c: MapCtx) => rgbToHex(convertColor(rgb as [number, number, number], c.space, 'srgb'));
const colorIn = (v: J, c: MapCtx): string => rgbIn(v?.rgb ?? [0, 0, 0], c);

export const blendOut = (b: string) => b[0].toUpperCase() + b.slice(1);
export const blendIn = (b: string): BlendMode => {
  const id = b[0].toLowerCase() + b.slice(1);
  return id in BLEND_BY_ID ? (id as BlendMode) : 'normal';
};

const SHAPES: [NonNullable<FxGradient['shape']>, string][] = [['linear', 'Linear'], ['radial', 'Radial'], ['angle', 'Angle'], ['reflected', 'Reflected'], ['diamond', 'Diamond']];
const shapeOut = (s: string | undefined) => SHAPES.find((x) => x[0] === (s ?? 'linear'))?.[1] ?? 'Linear';
const shapeIn = (s: string) => SHAPES.find((x) => x[1] === s)?.[0] ?? 'linear';

const stopsOut = (stops: GradientStop[], c: MapCtx) => {
  const s = [...stops].sort((a, b) => a.pos - b.pos);
  return { stops: s.map((x) => [x.pos, colorOut(x.hex, c)]), opacity_stops: s.map((x) => [x.pos, x.alpha]) };
};

function lerpAt(list: [number, number][], t: number) {
  if (!list.length) return 1;
  if (t <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) if (t <= list[i][0]) {
    const [a, b] = [list[i - 1], list[i]];
    return a[1] + ((b[1] - a[1]) * (t - a[0])) / Math.max(1e-6, b[0] - a[0]);
  }
  return list[list.length - 1][1];
}

/** Kleur- en dekkingspunten samen; de oorspronkelijke punten uit het bestand als die er zijn. */
function stopsIn(g: J, c: MapCtx): GradientStop[] {
  const src = g.interpolation?.stops?.length >= 2 ? g.interpolation : g;
  let colors: [number, J][] = src.stops ?? [];
  let ops: [number, number][] = (src === g ? g.opacity_stops : src.opacity_stops?.length ? src.opacity_stops : g.opacity_stops) ?? [];
  // een dicht uitgerekend verloop uitdunnen tot werkbare punten
  const thin = <T,>(l: T[], n: number) => (l.length <= n ? l : Array.from({ length: n }, (_, i) => l[Math.round((i * (l.length - 1)) / (n - 1))]));
  colors = thin([...colors].sort((a, b) => a[0] - b[0]), 16);
  ops = thin([...ops].sort((a, b) => a[0] - b[0]), 16);
  const rgb = (t: number): [number, number, number] => [0, 1, 2].map((k) => lerpAt(colors.map(([p, v]) => [p, v.rgb[k]]), t)) as [number, number, number];
  const pos = [...new Set([...colors.map((x) => x[0]), ...ops.map((x) => x[0])].map((v) => Math.round(v * 1e4) / 1e4))].sort((a, b) => a - b);
  const alpha = (t: number) => (ops.length ? lerpAt(ops, t) : lerpAt(colors.map(([p, v]) => [p, v.alpha ?? 1]), t));
  const out = pos.map((p) => ({ pos: p, hex: rgbIn(rgb(p), c), alpha: alpha(p) }));
  return out.length >= 2 ? out : [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 1, hex: '#ffffff', alpha: 1 }];
}

// ---------------------------------------------------------------- aanpassingen

const levelsOut = (l: Levels) => ({ in_black: l.inBlack, in_white: l.inWhite, gamma: l.gamma, out_black: l.outBlack, out_white: l.outWhite });
const levelsIn = (l: J): Levels => ({ inBlack: l.in_black, inWhite: l.in_white, gamma: l.gamma, outBlack: l.out_black, outWhite: l.out_white });
const curveOut = (p: Pt[]) => (p.length < 2 ? [[0, 0], [1, 1]] : [...p].sort((a, b) => a[0] - b[0])).map(([input, output]) => ({ input, output }));
const curveIn = (p: J[]): Pt[] => {
  if (!p || p.length < 2) return [[0, 0], [1, 1]];
  // een met de hand getekende kromme heeft 256 punten: er 17 van houden
  const l = p.length > 19 ? Array.from({ length: 17 }, (_, i) => p[Math.round((i * (p.length - 1)) / 16)]) : p;
  return l.map((q) => [q.input, q.output]);
};

/** Een aanpassing die Photoshop niet zo kent, als kleurtabel van 33 stappen. */
function asTable(a: Adjustment, name: string, c: MapCtx): J {
  const fn = adjustFn(a, c.space), n = 33;
  const lut: number[] = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) for (const v of fn([r / (n - 1), g / (n - 1), b / (n - 1)])) lut.push(Math.min(1, Math.max(0, v)));
  c.notes.add(`${name} (als kleurtabel, dus zonder schuifjes)`);
  return { ColorLookup: { name, lut, size: n, tetrahedral: false, dither: false } };
}

function tableIn(name: string, size: number, values: ArrayLike<number>): Adjustment {
  const h = new Uint16Array(values.length);
  for (let i = 0; i < h.length; i++) h[i] = toHalf(values[i]);
  const bytes = new Uint8Array(h.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { type: 'lut', name, size, data: btoa(bin) };
}

/** De zes kleurbereiken van Photoshop als plaats in onze acht banden. */
const RANGES = [0, 2, 3, 4, 5, 7];
const neutralRange = (i: number) => ({ hue: 0, saturation: 0, lightness: 0, bounds: [60 * i - 45, 60 * i - 15, 60 * i + 15, 60 * i + 45] });

/** null = bestaat niet in een PSD. */
export function adjustOut(a: Adjustment, c: MapCtx): J | null {
  switch (a.type) {
    case 'curves': return { Curves: { master: curveOut(a.curves.rgb), per_channel: [curveOut(a.curves.r), curveOut(a.curves.g), curveOut(a.curves.b)] } };
    case 'levels': return { Levels: { master: levelsOut(a.levels.rgb), per_channel: [levelsOut(a.levels.r), levelsOut(a.levels.g), levelsOut(a.levels.b)] } };
    case 'exposure': return { Exposure: { exposure: a.exposure, offset: a.offset, gamma: a.gamma } };
    case 'hsl': {
      const own = [1, 6].some((i) => a.hue[i] || a.sat[i] || a.lum[i]);
      if (own) return asTable(a, 'Kleurtoon per kleur', c);
      const ranges = RANGES.map((b, i) => ({ ...neutralRange(i), hue: a.hue[b] * 0.3, saturation: a.sat[b], lightness: a.lum[b] }));
      return { HueSaturation: { hue: a.master.hue, saturation: a.master.sat, lightness: a.master.lum, colorize: false, ranges } };
    }
    case 'colorBalance': return { ColorBalance: { shadows: a.shadows, midtones: a.midtones, highlights: a.highlights, preserve_luminosity: a.preserveLum } };
    case 'blackWhite': return { BlackWhite: { weights: a.weights, tint: a.tint ? hslToRgb(a.tintHue, a.tintSat / 100, 0.7) : null } };
    case 'lut': {
      if (!a.data) return null;
      return { ...asTable(a, a.name || 'Kleurtabel', { ...c, notes: new Set() }) };
    }
    case 'brightnessContrast': return { BrightnessContrast: { brightness: a.brightness, contrast: a.contrast, legacy: false } };
    case 'vibrance': return { Vibrance: { vibrance: a.vibrance, saturation: a.saturation, use_legacy: false } };
    case 'photoFilter': return { PhotoFilter: { color: rgbOut(a.color, c), density: a.density / 100, preserve_luminosity: a.preserveLum } };
    case 'channelMixer': {
      const row = (r: number[]) => r.map((v) => v / 100);
      return { ChannelMixer: { matrix: a.mono ? [row(a.gray), row(a.gray), row(a.gray)] : a.rows.map(row), monochrome: a.mono } };
    }
    case 'selectiveColor': return { SelectiveColor: { relative: a.relative, adjustments: a.values } };
    case 'gradientMap': return { GradientMap: { stops: [...a.stops].sort((x, y) => x.pos - y.pos).map((s) => [s.pos, rgbOut(s.hex, c)]), reverse: a.reverse, dither: a.dither } };
    case 'invert': return 'Invert';
    case 'posterize': return { Posterize: { levels: Math.round(a.levels) } };
    case 'threshold': return { Threshold: { level: a.level } };
    case 'modelCurves': return asTable(a, a.model === 'cmyk' ? 'Curven per inkt' : 'Curven in Lab', c);
    case 'matchColor': return a.source && a.target ? asTable(a, 'Kleur afstemmen', c) : null;
    default: return null;
  }
}

/** null = kan YeluStudio niet overnemen. */
export function adjustIn(v: J, c: MapCtx): Adjustment | null {
  if (v === 'Invert') return { type: 'invert' };
  const [k, a] = Object.entries(v ?? {})[0] as [string, J];
  switch (k) {
    case 'Curves': return a.space && a.space !== 'Rgb' ? null : { type: 'curves', curves: { rgb: curveIn(a.master), r: curveIn(a.per_channel[0]), g: curveIn(a.per_channel[1]), b: curveIn(a.per_channel[2]) } };
    case 'Levels': return a.space && a.space !== 'Rgb' ? null : { type: 'levels', levels: { rgb: levelsIn(a.master), r: levelsIn(a.per_channel[0]), g: levelsIn(a.per_channel[1]), b: levelsIn(a.per_channel[2]) } };
    case 'Exposure': return { type: 'exposure', exposure: a.exposure, offset: a.offset, gamma: a.gamma };
    case 'HueSaturation': {
      if (a.colorize) {
        // alles in één kleur: YeluStudio kent dat niet als schuifjes, wel als kleurtabel
        const n = 33, t: number[] = [];
        for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
          let l = lum(r / 32, g / 32, b / 32);
          const d = a.lightness / 100;
          l = d > 0 ? l + (1 - l) * d : l * (1 + d);
          t.push(...hslToRgb(a.hue, a.saturation / 100, l));
        }
        c.notes.add('Kleurtoon met "Vullen met kleur" (als kleurtabel)');
        return tableIn('Vullen met kleur', n, t);
      }
      const d = defaultAdjustment('hsl') as Extract<Adjustment, { type: 'hsl' }>;
      d.master = { hue: a.hue, sat: a.saturation, lum: a.lightness };
      const src = a.ranges as J[];
      const used = src.some((r) => r.hue || r.saturation || r.lightness);
      // de tussenbanden (oranje, paars) krijgen wat Photoshop daar mengt uit de twee buren
      if (used) for (let i = 0; i < 8; i++) {
        const mid = [0, 30, 60, 120, 180, 240, 270, 300][i], x = mid / 60, lo = Math.floor(x) % 6, f = x - Math.floor(x);
        const mix = (key: string) => src[lo][key] * (1 - f) + src[(lo + 1) % 6][key] * f;
        d.hue[i] = Math.min(100, Math.max(-100, mix('hue') / 0.3));
        d.sat[i] = mix('saturation');
        d.lum[i] = mix('lightness');
      }
      return d;
    }
    case 'ColorBalance': return { type: 'colorBalance', shadows: a.shadows, midtones: a.midtones, highlights: a.highlights, preserveLum: a.preserve_luminosity };
    case 'BlackWhite': {
      const t = a.tint as number[] | null;
      let hue = 35, sat = 25;
      if (t) {
        const mx = Math.max(...t), mn = Math.min(...t), dd = mx - mn, l = (mx + mn) / 2;
        if (dd > 1e-5) {
          hue = 60 * (mx === t[0] ? ((t[1] - t[2]) / dd + 6) % 6 : mx === t[1] ? (t[2] - t[0]) / dd + 2 : (t[0] - t[1]) / dd + 4);
          sat = (100 * dd) / (l > 0.5 ? 2 - mx - mn : mx + mn);
        }
      }
      return { type: 'blackWhite', weights: a.weights, tint: !!t, tintHue: Math.round(hue), tintSat: Math.round(sat) };
    }
    case 'ColorLookup': return a.lut ? tableIn(a.name || 'Kleurtabel', a.size, a.lut) : null;
    case 'BrightnessContrast': return { type: 'brightnessContrast', brightness: Math.max(-100, Math.min(100, a.brightness)), contrast: Math.max(-100, Math.min(100, a.contrast)) };
    case 'Vibrance': return { type: 'vibrance', vibrance: a.vibrance, saturation: a.saturation };
    case 'PhotoFilter': return { type: 'photoFilter', color: rgbIn(a.color, c), density: Math.round(a.density * 100), preserveLum: a.preserve_luminosity };
    case 'ChannelMixer': {
      if (a.cmyk) return null;
      const row = (r: number[]) => r.map((x) => Math.round(x * 100)) as [number, number, number, number];
      return { type: 'channelMixer', rows: a.monochrome ? [[100, 0, 0, 0], [0, 100, 0, 0], [0, 0, 100, 0]] : a.matrix.map(row), mono: a.monochrome, gray: a.monochrome ? row(a.matrix[0]) : [40, 40, 20, 0] };
    }
    case 'SelectiveColor': return { type: 'selectiveColor', relative: a.relative, values: a.adjustments };
    case 'GradientMap': {
      const src = (a.source?.stops?.length >= 2 ? a.source.stops : a.stops) as [number, number[]][];
      const keep = src.length > 16 ? Array.from({ length: 16 }, (_, i) => src[Math.round((i * (src.length - 1)) / 15)]) : src;
      return { type: 'gradientMap', stops: keep.map(([pos, rgb]) => ({ pos, hex: rgbIn(rgb, c), alpha: 1 })), reverse: a.reverse, dither: a.dither };
    }
    case 'Posterize': return { type: 'posterize', levels: a.levels };
    case 'Threshold': return { type: 'threshold', level: a.level };
    default: return null;
  }
}
// bandWeights hoort bij dezelfde banden als RANGES; een verschuiving daar moet hier opvallen
if (bandWeights(120)[RANGES[2]] !== 1) throw new Error('kleurbanden kloppen niet');

// ---------------------------------------------------------------- vullagen

export function fillOut(a: Adjustment, c: MapCtx, pattern: (p: PatternRef) => string): J | null {
  if (a.type === 'fillColor') return { Solid: colorOut(a.color, c) };
  if (a.type === 'fillGradient') return { Gradient: { ...stopsOut(a.stops, c), angle: a.angle, scale: a.scale / 100, style: shapeOut(a.shape), reverse: a.reverse, dither: a.dither, align: true, offset: [a.x / 100 - 0.5, a.y / 100 - 0.5] } };
  if (a.type === 'fillPattern') return { Pattern: { name: a.pattern.name, id: pattern(a.pattern), scale: a.scale / 100, angle: a.angle } };
  return null;
}

export function fillIn(v: J, c: MapCtx, pattern: (id: string) => PatternRef | null): Adjustment | null {
  const [k, a] = Object.entries(v)[0] as [string, J];
  if (k === 'Solid') return { type: 'fillColor', color: colorIn(a, c) };
  if (k === 'Gradient') return { type: 'fillGradient', stops: stopsIn(a, c), shape: shapeIn(a.style), angle: a.angle, scale: a.scale * 100, x: (a.offset[0] + 0.5) * 100, y: (a.offset[1] + 0.5) * 100, reverse: a.reverse, dither: a.dither };
  const p = pattern(a.id);
  return p ? { type: 'fillPattern', pattern: p, scale: a.scale * 100, angle: a.angle } : null;
}

// ---------------------------------------------------------------- laagstijlen

const contourOut = (id: string | undefined): J => {
  const def = CONTOURS.find((x) => x.id === id);
  if (!def || def.id === 'linear') return 'Linear';
  return { Custom: { name: def.en, points: def.pts.map(([input, output]) => ({ input, output })), ...(def.sharp ? { corners: def.pts.map(() => true) } : {}) } };
};
function contourIn(v: J, c: MapCtx): string {
  const cu = v?.Custom;
  if (!cu) return 'linear';
  const at = (pts: number[][], t: number) => lerpAt(pts as [number, number][], t);
  const own = (cu.points as J[]).map((p) => [p.input, p.output]);
  // de ingebouwde contour die er het dichtst bij ligt
  let best = 'linear', err = Infinity;
  for (const k of CONTOURS) {
    let e = 0;
    for (let i = 0; i <= 20; i++) e = Math.max(e, Math.abs(at(k.pts, i / 20) - at(own, i / 20)));
    if (e < err) [best, err] = [k.id, e];
  }
  if (err > 0.12) c.notes.add('eigen contouren van laagstijlen (de dichtstbijzijnde ingebouwde)');
  return best;
}

const common = (f: { enabled: boolean; opacity: number; blend: BlendMode }) => ({ enabled: f.enabled, blend: blendOut(f.blend), opacity: f.opacity });
const commonIn = (x: J) => ({ enabled: x.enabled as boolean, opacity: x.opacity as number, blend: blendIn(x.blend) });

export function styleOut(s: LayerStyle, c: MapCtx, pattern: (p: PatternRef) => string): J[] {
  const out: J[] = [];
  const all = <T,>(one: T | undefined, more: T[] | undefined) => [...(one ? [one] : []), ...(more ?? [])];
  const shadow = (f: FxShadow, drop: boolean) => ({ common: common(f), color: colorOut(f.color, c), angle: f.angle, use_global_light: false, distance: f.distance, spread: f.spread, size: f.size, contour: contourOut(f.contour), anti_alias: false, noise: 0, knocks_out: drop });
  const glow = (f: FxGlow) => ({ common: common(f), paint: { Color: colorOut(f.color, c) }, technique: 'Softer', spread: f.spread, size: f.size, contour: contourOut(f.contour), anti_alias: false, range: 0.5, jitter: 0, noise: 0, source: 'Edge' });
  for (const f of all(s.dropShadow, s.more?.dropShadow)) out.push({ DropShadow: shadow(f, true) });
  for (const f of all(s.innerShadow, s.more?.innerShadow)) out.push({ InnerShadow: shadow(f, false) });
  if (s.outerGlow) out.push({ OuterGlow: glow(s.outerGlow) });
  if (s.innerGlow) out.push({ InnerGlow: glow(s.innerGlow) });
  if (s.bevel) {
    const b = s.bevel, both = (o: number, blend: string) => ({ enabled: true, blend, opacity: o });
    out.push({ BevelEmboss: {
      enabled: b.enabled, style: { inner: 'InnerBevel', outer: 'OuterBevel', emboss: 'Emboss', pillow: 'PillowEmboss' }[b.kind ?? 'inner'], technique: b.technique === 'chisel' ? 'ChiselHard' : 'Smooth',
      depth: b.depth / 100, up: !b.down, size: b.size, soften: b.soften, angle: b.angle, altitude: b.altitude, use_global_light: false, gloss_contour: contourOut(b.contour),
      highlight: both(b.highlight, 'Screen'), highlight_color: colorOut(b.hiColor ?? '#ffffff', c), shadow: both(b.shadow, 'Multiply'), shadow_color: colorOut(b.loColor ?? '#000000', c),
    } });
  }
  if (s.satin) out.push({ Satin: { common: common(s.satin), color: colorOut(s.satin.color, c), angle: s.satin.angle, distance: s.satin.distance, size: s.satin.size, contour: contourOut(s.satin.contour), anti_alias: false, invert: s.satin.invert } });
  for (const f of all(s.colorOverlay, s.more?.colorOverlay)) out.push({ ColorOverlay: { common: common(f), color: colorOut(f.color, c) } });
  for (const f of all(s.gradientOverlay, s.more?.gradientOverlay)) {
    const stops = f.stops ?? [{ pos: 0, hex: f.from, alpha: 1 }, { pos: 1, hex: f.to, alpha: 1 }];
    out.push({ GradientOverlay: { common: common(f), gradient: { ...stopsOut(stops, c), style: shapeOut(f.shape), angle: f.angle, scale: (f.scale ?? 100) / 100, reverse: f.reverse, align: true, offset: [0, 0] }, dither: true } });
  }
  if (s.patternOverlay) out.push({ PatternOverlay: { common: common(s.patternOverlay), name: s.patternOverlay.pattern.name, id: pattern(s.patternOverlay.pattern), scale: s.patternOverlay.scale / 100, angle: s.patternOverlay.angle } });
  for (const f of all(s.stroke, s.more?.stroke)) out.push({ Stroke: { common: common(f), size: f.size, position: blendOut(f.position), paint: { Color: colorOut(f.color, c) } } });
  return out;
}

export function styleIn(items: J[], c: MapCtx, pattern: (id: string) => PatternRef | null): LayerStyle | undefined {
  const out: LayerStyle = {};
  const put = (k: 'dropShadow' | 'innerShadow' | 'colorOverlay' | 'gradientOverlay' | 'stroke', f: J) => {
    if (!out[k]) out[k] = f;
    else ((out.more ??= {})[k] ??= [] as J).push(f);
  };
  const paint = (p: J): string => {
    if (p.Color) return colorIn(p.Color, c);
    c.notes.add('verloop of patroon in een gloed of lijn (als één kleur)');
    const g = p.Gradient ? stopsIn(p.Gradient, c) : null;
    return g ? g[Math.floor(g.length / 2)].hex : '#808080';
  };
  const shadow = (f: J): FxShadow => ({ ...commonIn(f.common), color: colorIn(f.color, c), angle: f.angle, distance: f.distance, spread: f.spread, size: f.size, contour: contourIn(f.contour, c) });
  const glow = (f: J): FxGlow => ({ ...commonIn(f.common), color: paint(f.paint), spread: f.spread, size: f.size, contour: contourIn(f.contour, c) });
  for (const e of items) {
    const [k, f] = Object.entries(e)[0] as [string, J];
    if (k === 'DropShadow') put('dropShadow', shadow(f));
    else if (k === 'InnerShadow') put('innerShadow', shadow(f));
    else if (k === 'OuterGlow') out.outerGlow = glow(f);
    else if (k === 'InnerGlow') {
      if (f.source === 'Center') c.notes.add('gloed vanuit het midden (als gloed vanaf de rand)');
      out.innerGlow = glow(f);
    } else if (k === 'Stroke') put('stroke', { ...commonIn(f.common), color: paint(f.paint), size: f.size, position: f.position.toLowerCase() } as FxStroke);
    else if (k === 'ColorOverlay') put('colorOverlay', { ...commonIn(f.common), color: colorIn(f.color, c) } as FxOverlay);
    else if (k === 'GradientOverlay') {
      const g = f.gradient, stops = stopsIn({ ...g, interpolation: f.interpolation }, c);
      put('gradientOverlay', { ...commonIn(f.common), from: stops[0].hex, to: stops[stops.length - 1].hex, stops, angle: g.angle, reverse: g.reverse, shape: shapeIn(g.style), scale: g.scale * 100 } as FxGradient);
    } else if (k === 'PatternOverlay') {
      const p = pattern(f.id);
      if (p) out.patternOverlay = { ...commonIn(f.common), pattern: p, scale: f.scale * 100, angle: f.angle } as FxPattern;
      else c.notes.add('patroonbedekking (het patroon zit niet in het bestand)');
    } else if (k === 'Satin') out.satin = { ...commonIn(f.common), color: colorIn(f.color, c), angle: f.angle, distance: f.distance, size: f.size, invert: f.invert, contour: contourIn(f.contour, c) } as FxSatin;
    else if (k === 'BevelEmboss') {
      if (f.texture) c.notes.add('structuur in schuine kant en reliëf');
      const kind = ({ InnerBevel: 'inner', OuterBevel: 'outer', Emboss: 'emboss', PillowEmboss: 'pillow', StrokeEmboss: 'emboss' } as const)[f.style as 'Emboss'];
      out.bevel = { enabled: f.enabled, size: f.size, depth: f.depth * 100, angle: f.angle, altitude: f.altitude, soften: f.soften, highlight: f.highlight.opacity, shadow: f.shadow.opacity, down: !f.up, kind, technique: f.technique === 'Smooth' ? 'smooth' : 'chisel', hiColor: colorIn(f.highlight_color, c), loColor: colorIn(f.shadow_color, c), contour: contourIn(f.gloss_contour, c) } as FxBevel;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

// ---------------------------------------------------------------- overvloeien, vergrendeling, paden

export function blendIfOut(b: BlendIf | undefined): J | null {
  if (!b) return null;
  const r = (v: BlendRange | undefined) => {
    const q = (v ?? [0, 0, 1, 1]).map((x) => Math.round(x * 255));
    return { black: [q[0], q[1]], white: [q[2], q[3]] };
  };
  return { ranges: BLEND_IF_CHANNELS.map(({ id }) => [r(b[id]?.self), r(b[id]?.under)]) };
}
export function blendIfIn(v: J): BlendIf | undefined {
  if (!v) return undefined;
  const out: BlendIf = {};
  const r = (x: J): BlendRange => [x.black[0] / 255, x.black[1] / 255, x.white[0] / 255, x.white[1] / 255];
  (v.ranges as J[]).slice(0, 4).forEach((p, i) => { out[BLEND_IF_CHANNELS[i].id] = { self: r(p[0]), under: r(p[1]) }; });
  return cleanBlendIf(out);
}

export const locksOut = (l: Locks | undefined): J | null => (l ? { transparency: !!l.alpha, pixels: !!l.pixels, position: !!l.position, artboard: false, all: !!l.all } : null);
export function locksIn(v: J): Locks | undefined {
  const l: Locks = { ...(v?.transparency && { alpha: true }), ...(v?.pixels && { pixels: true }), ...(v?.position && { position: true }), ...(v?.all && { all: true }) };
  return Object.keys(l).length ? l : undefined;
}

const pt = (v: Vec) => ({ x: v[0], y: v[1] });
const near = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3;
const isSmooth = (a: SubPath['anchors'][number]) => {
  if (near(a.p, a.i) || near(a.p, a.o)) return false;
  const u = [a.p[0] - a.i[0], a.p[1] - a.i[1]], w = [a.o[0] - a.p[0], a.o[1] - a.p[1]];
  return Math.abs(u[0] * w[1] - u[1] * w[0]) < 0.01 * Math.hypot(...(u as Vec)) * Math.hypot(...(w as Vec)) && u[0] * w[0] + u[1] * w[1] > 0;
};
export const pathOut = (subs: SubPath[], rule: 'nonzero' | 'evenodd' = 'nonzero', inverted = false): J => ({
  subpaths: subs.map((s, i) => ({ closed: s.closed, op: i && rule === 'evenodd' ? 'Exclude' : 'Combine', knots: s.anchors.map((a) => ({ anchor: pt(a.p), in_ctrl: pt(a.i), out_ctrl: pt(a.o), smooth: isSmooth(a) })) })),
  fill_rule: rule === 'evenodd' ? 'EvenOdd' : 'NonZero',
  inverted,
});
export const pathIn = (p: J): SubPath[] => (p.subpaths as J[]).filter((s) => s.knots.length).map((s) => ({ closed: s.closed, anchors: s.knots.map((k: J) => ({ p: [k.anchor.x, k.anchor.y], i: [k.in_ctrl.x, k.in_ctrl.y], o: [k.out_ctrl.x, k.out_ctrl.y] })) }));
export const pathRule = (p: J): 'nonzero' | 'evenodd' => ((p.subpaths as J[]).some((s) => !['Combine', 'Join'].includes(s.op ?? 'Combine')) ? 'evenodd' : 'nonzero');

export const vectorMaskOut = (m: VectorMask | undefined): J | null => (m ? { path: pathOut(m.subpaths, 'nonzero', !!m.invert), enabled: m.enabled, linked: true, density: m.density ?? 1, feather: m.feather ?? 0 } : null);
export function vectorMaskIn(v: J): VectorMask | undefined {
  if (!v) return undefined;
  const subpaths = pathIn(v.path).filter((s) => s.closed);
  if (!subpaths.length) return undefined;
  return { subpaths, enabled: v.enabled, ...(v.path.inverted && { invert: true }), ...(v.density < 1 && { density: v.density }), ...(v.feather > 0 && { feather: v.feather }) };
}

// ---------------------------------------------------------------- vormen

/** De vorm als pad met vulling en omlijning. `subs`: de contouren in documentpixels. */
export function shapeOutMeta(s: ShapeInfo, subs: SubPath[], rule: 'nonzero' | 'evenodd', plain: boolean, c: MapCtx): J {
  const solid = (hex: string) => ({ Solid: colorOut(hex, c) });
  const x = Math.min(s.a[0], s.b[0]), y = Math.min(s.a[1], s.b[1]), w = Math.abs(s.b[0] - s.a[0]), h = Math.abs(s.b[1] - s.a[1]);
  // een rechthoek of ovaal zonder draaiing blijft in Photoshop met maten aan te passen
  const live = !plain ? null : s.kind === 'rect' ? { kind: 'rect', rect: [x, y, w, h], radii: s.radii ?? [s.radius, s.radius, s.radius, s.radius] } : s.kind === 'ellipse' ? { kind: 'ellipse', rect: [x, y, w, h] } : null;
  const line = s.kind === 'line';
  return {
    path: pathOut(subs, rule),
    fill: line ? solid(s.stroke ?? s.fill ?? '#000000') : s.fill ? solid(s.fill) : null,
    stroke: !line && s.stroke && s.strokeWidth > 0
      ? { width: s.strokeWidth, paint: solid(s.stroke), opacity: 1, align: s.strokePos === 'inside' ? 'Inside' : s.strokePos === 'outside' ? 'Outside' : 'Center', cap: s.cap === 'round' ? 'Round' : s.cap === 'square' ? 'Square' : 'Butt', join: s.join === 'miter' ? 'Miter' : s.join === 'bevel' ? 'Bevel' : 'Round', miter_limit: 100, dashes: s.dash ? [...s.dash] : [], dash_offset: 0 }
      : null,
    live,
  };
}

export type ShapeIn = { style: Omit<ShapeInfo, 'kind' | 'a' | 'b'>; live: Pick<ShapeInfo, 'kind' | 'a' | 'b'> | null; subs: SubPath[]; rule: 'nonzero' | 'evenodd' };
/** null = een vulling die YeluStudio niet als vorm kent (verloop, patroon). */
export function shapeInMeta(v: J, c: MapCtx): ShapeIn | null {
  const solid = (f: J): string | null | undefined => (!f ? null : f.Solid ? colorIn(f.Solid, c) : undefined);
  const fill = solid(v.fill), stroke = v.stroke && v.stroke.width > 0 ? solid(v.stroke.paint) : null;
  if (fill === undefined || stroke === undefined) return null;
  const st = v.stroke, L = v.live;
  const radii = (L?.kind === 'rect' ? L.radii : undefined) as [number, number, number, number] | undefined;
  const same = !!radii && radii.every((r) => r === radii[0]);
  const rect = (L?.kind === 'rect' || L?.kind === 'ellipse' ? L.rect : undefined) as number[] | undefined;
  return {
    style: {
      fill, stroke, strokeWidth: st?.width ?? 0, radius: same ? radii![0] : 0, ...(radii && !same && { radii }), sides: 5, star: false, starDepth: 0.5, custom: '', arrow: false,
      ...(st?.dashes?.length >= 2 && { dash: [st.dashes[0], st.dashes[1]] as [number, number] }),
      ...(st && st.cap !== 'Butt' && { cap: st.cap.toLowerCase() }), ...(st && st.join !== 'Round' && { join: st.join.toLowerCase() }), ...(st && st.align !== 'Center' && { strokePos: st.align.toLowerCase() }),
    },
    live: rect ? { kind: L.kind as 'rect' | 'ellipse', a: [rect[0], rect[1]], b: [rect[0] + rect[2], rect[1] + rect[3]] } : null,
    subs: pathIn(v.path),
    rule: pathRule(v.path),
  };
}

// ---------------------------------------------------------------- tekst

const utf8 = new TextEncoder();
const ALIGN: [TextInfo['align'], string][] = [['left', 'Left'], ['center', 'Center'], ['right', 'Right'], ['justify', 'JustifyLeft'], ['justifyAll', 'JustifyAll']];
const warpName = (s: string) => 'warp' + s[0].toUpperCase() + s.slice(1);

export interface TextPlace {
  /** basislijn van de eerste regel vanaf het ankerpunt */
  base: number;
  /** hoogte van het tekstvak */
  height: number;
  /** verplaatsing, draaiing en schaal van Ctrl+T: [a, b, c, d, e, f] */
  matrix: number[];
}

/** null = tekst op een pad of verticale tekst met iets dat Photoshop anders opbouwt. */
export function textOut(t: TextInfo, place: TextPlace, c: MapCtx): J | null {
  if (t.path) return null;
  const k = 72 / c.ppi;
  const text = t.content.replace(/\r/g, '').replace(/\n/g, '\r');
  const style = (s: TextRunStyle): J => ({
    font_family: s.font, font_style: s.bold ? (s.italic ? 'Bold Italic' : 'Bold') : s.italic ? 'Italic' : 'Regular', weight: s.bold ? 700 : 400, italic: s.italic,
    size_pt: s.size * k, color: colorOut(s.color, c), tracking: (s.tracking / s.size) * 1000, leading_pt: s.size * t.leading * k, baseline_shift_pt: (s.shift ?? 0) * k, horizontal_scale: (s.hs ?? 100) / 100,
    underline: !!s.underline, strikethrough: !!s.strike, caps: s.caps === 'all' ? 'AllCaps' : s.caps === 'small' ? 'SmallCaps' : 'Normal', baseline: s.pos === 'super' ? 'Superscript' : s.pos === 'sub' ? 'Subscript' : 'Normal',
    features: (s.feat ?? '').split(/\s+/).filter(Boolean).map((f) => ({ tag: f.split('=')[0], value: Number(f.split('=')[1] ?? 1) })),
  });
  const runs: J[] = [];
  let at = 0;
  for (const r of t.runs ?? [{ n: t.content.length }] as TextRun[]) {
    const part = t.content.slice(at, at + r.n).replace(/\r/g, '');
    at += r.n;
    if (part) runs.push({ len: utf8.encode(part).length, style: style({ ...t, ...r.s }) });
  }
  const para = { align: ALIGN.find((a) => a[0] === t.align)![1], first_line_indent_pt: (t.indent ?? 0) * k, start_indent_pt: (t.indentL ?? 0) * k, end_indent_pt: (t.indentR ?? 0) * k, space_before_pt: (t.before ?? 0) * k, space_after_pt: (t.after ?? 0) * k, hyphenate: !!t.hyphen };
  const paras = text.split('\r');
  const [a, b, cc, d, e, f] = place.matrix;
  // het nulpunt van de tekst in Photoshop: de basislijn (losse tekst) of de hoek van het vak
  const ox = t.x, oy = t.box || t.vertical ? t.y : t.y + place.base;
  return {
    text,
    transform: [a, b, cc, d, a * ox + cc * oy + e, b * ox + d * oy + f],
    runs,
    paragraphs: paras.map((p, i) => ({ len: utf8.encode(p).length + (i < paras.length - 1 ? 1 : 0), style: para })),
    shape: t.box && !t.vertical ? { Box: { x: 0, y: 0, width: t.box, height: Math.max(place.height, t.size * t.leading) } } : 'Point',
    orientation: t.vertical ? 'Vertical' : 'Horizontal',
    warp: t.warp ? { style: warpName(t.warp.style), value: t.warp.bend, horizontal_distortion: t.warp.h, vertical_distortion: t.warp.v, horizontal: true } : null,
  };
}

export interface TextIn {
  info: TextInfo;
  /** draaiing, schuinte en ongelijke schaal rond (ox, oy); null = recht */
  matrix: number[] | null;
  origin: Vec;
  /** losse tekst: y hoort nog met de basislijn verlaagd te worden */
  baseline: boolean;
}

/** null = tekst op een pad of in een vrije vorm. `family` zoekt de naam van het lettertype op. */
export function textIn(v: J, c: MapCtx, family: (name: string, post: string | null) => string): TextIn | null {
  const box = v.shape?.Box;
  if (!box && v.shape !== 'Point') return null;
  const k = c.ppi / 72;
  const [a, b, cc, d, e, f] = v.transform as number[];
  const scale = Math.hypot(cc, d) || 1;
  const straight = Math.abs(b) < 1e-4 * scale && Math.abs(cc) < 1e-4 * scale && Math.abs(a - d) < 0.002 * scale && d > 0;
  const content = (v.text as string).replace(/\r\n?/g, '\n').replace(/\u0003/g, '\n').replace(/\n$/, '');
  const conv = (s: J): TextRunStyle & { leading: number } => {
    const size = Math.max(1, s.size_pt * k * scale * (s.vertical_scale || 1));
    const feats = (s.features as J[]).map((x) => (x.value === 1 ? x.tag : `${x.tag}=${x.value}`));
    if (s.ligatures === false) feats.push('liga=0');
    if (s.discretionary_ligatures) feats.push('dlig');
    return {
      font: family(s.font_family, s.postscript_name), size: Math.round(size * 100) / 100, bold: s.weight >= 600 || s.faux_bold, italic: s.italic || s.faux_italic, color: colorIn(s.color, c),
      tracking: Math.round((s.tracking / 1000) * size * 100) / 100, leading: s.leading_pt ? (s.leading_pt * k * scale) / size : 1.2,
      ...(s.underline && { underline: true }), ...(s.strikethrough && { strike: true }), ...(s.caps === 'AllCaps' ? { caps: 'all' as const } : s.caps === 'SmallCaps' ? { caps: 'small' as const } : {}),
      ...(s.baseline === 'Superscript' ? { pos: 'super' as const } : s.baseline === 'Subscript' ? { pos: 'sub' as const } : {}), ...(s.baseline_shift_pt && { shift: Math.round(s.baseline_shift_pt * k * scale * 100) / 100 }),
      ...(Math.abs(s.horizontal_scale / (s.vertical_scale || 1) - 1) > 0.005 && { hs: Math.round((100 * s.horizontal_scale) / (s.vertical_scale || 1)) }), ...(feats.length && { feat: feats.sort().join(' ') }),
    };
  };
  const bytes = utf8.encode(v.text as string), dec = new TextDecoder();
  const list: { n: number; s: ReturnType<typeof conv> }[] = [];
  let at = 0, left = content.length;
  for (const r of v.runs as J[]) {
    const n = Math.min(left, dec.decode(bytes.subarray(at, at + r.len)).length);
    at += r.len;
    left -= n;
    if (n > 0) list.push({ n, s: conv(r.style) });
  }
  if (!list.length) return null;
  const { leading, ...base } = list[0].s;
  if (list.some((r) => Math.abs(r.s.leading - leading) > 0.05)) c.notes.add('verschillende regelafstanden binnen één tekst (één regelafstand gekozen)');
  const runs: TextRun[] = list.map((r) => {
    const s: J = {};
    const all = r.s as J, b0 = base as J;
    for (const key of new Set([...Object.keys(all), ...Object.keys(b0)])) if (key !== 'leading' && all[key] !== b0[key]) s[key] = all[key];
    return Object.keys(s).length ? { n: r.n, s } : { n: r.n };
  });
  const p = v.paragraphs[0]?.style ?? { align: 'Left' };
  const px = (x: number | undefined) => Math.round((x ?? 0) * k * scale * 100) / 100;
  const align = ALIGN.find((x) => x[1] === p.align)?.[0] ?? (p.align?.startsWith('Justify') ? 'justify' : 'left');
  const w = v.warp && v.warp.style !== 'warpNone' ? WARP_STYLES.find((x) => warpName(x[0]) === v.warp.style)?.[0] : undefined;
  if (v.warp && v.warp.style !== 'warpNone' && !w) c.notes.add('een tekstvervorming die YeluStudio niet kent');
  // rechte tekst: de schaal zit in de lettergrootte; anders blijft de matrix (gedeeld door de schaal) over
  const m = [a / scale, b / scale, cc / scale, d / scale, e, f];
  const bx = box ? { x: box.x * scale, y: box.y * scale } : { x: 0, y: 0 };
  return {
    info: {
      ...base, leading: Math.round(leading * 1000) / 1000, align: !box && align.startsWith('justify') ? 'left' : align, content, x: e + bx.x, y: f + bx.y, vertical: v.orientation === 'Vertical',
      ...(runs.length > 1 && { runs }), ...(box && v.orientation !== 'Vertical' && { box: box.width * scale }),
      ...(box && { ...(p.first_line_indent_pt && { indent: px(p.first_line_indent_pt) }), ...(p.start_indent_pt && { indentL: px(p.start_indent_pt) }), ...(p.end_indent_pt && { indentR: px(p.end_indent_pt) }) }),
      ...(p.space_before_pt && { before: px(p.space_before_pt) }), ...(p.space_after_pt && { after: px(p.space_after_pt) }), ...(box && p.hyphenate && { hyphen: 'nl' as const }),
      ...(w && { warp: { style: w as WarpStyle, bend: v.warp.value, h: v.warp.horizontal_distortion, v: v.warp.vertical_distortion } }),
    },
    matrix: straight ? null : m,
    origin: [e, f],
    baseline: !box && v.orientation !== 'Vertical',
  };
}

/** De PostScript-naam of een net andere schrijfwijze naar een bekende lettertypenaam. */
export function matchFamily(name: string, post: string | null, known: string[]): string {
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const tries = [name, (post ?? '').split('-')[0], (post ?? '').replace(/(MT|PS|PSMT)$/i, ''), name.replace(/\s+(Regular|Medium|Light|Bold|SemiBold|Black|Thin)$/i, '')].filter(Boolean);
  for (const t of tries) {
    const hit = known.find((f) => key(f) === key(t));
    if (hit) return hit;
  }
  return name || (post ?? '').split('-')[0] || 'Arial';
}
