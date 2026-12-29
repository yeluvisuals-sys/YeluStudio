// Vertaling tussen de lagen van YeluStudio en de instellingen in een PSD (aanpassingen, vullagen,
// laagstijlen, tekst, vormen, maskers). De beeldmotor leest en schrijft de blokken in het bestand
// (engine/src/psdmeta.rs); de veldnamen hier zijn die van photocraft-doc. Alleen rekenwerk, geen pixels.
import { adjustFn, bandWeights, hslToRgb, defaultAdjustment, type Adjustment, type Levels, type PatternRef, type Pt } from '../../core/adjust';
import { BLEND_BY_ID, type BlendMode } from '../../core/blend';
import { BLEND_IF_CHANNELS, cleanBlendIf, type BlendIf, type BlendRange } from '../../core/blendIf';
import { convertColor, hexToRgb, rgbToHex } from '../../core/color';
import { CONTOURS, contourPoints, curveTable, type Contour, type ContourPt } from '../../core/contour';
import type { FxBevel, FxGlow, FxGradient, FxOverlay, FxPattern, FxSatin, FxShadow, FxStroke, LayerStyle, Locks, ShapeInfo, TextInfo, TextRun, TextRunStyle, VectorMask } from '../../core/document';
import { plainStops, type GradientStop } from '../../core/gradient';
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
  /** het gedeelde licht van het document */
  light?: { angle: number; altitude: number };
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
  return { stops: s.filter((x) => x.k !== 'o').map((x) => [x.pos, colorOut(x.hex, c)]), opacity_stops: s.filter((x) => x.k !== 'c').map((x) => [x.pos, x.alpha]) };
};
/** de precieze punten met middelpunten en vloeiendheid (de gewone punten zijn de grove vorm) */
const interpolationOut = (stops: GradientStop[], smooth: number | undefined, c: MapCtx): J => {
  const s = [...stops].sort((a, b) => a.pos - b.pos), g = stopsOut(stops, c);
  const mids = (l: GradientStop[]) => l.slice(0, -1).map((x) => x.mid ?? 0.5);
  return { method: 'classic', smoothness: (smooth ?? 0) * 100, stops: g.stops, midpoints: mids(s.filter((x) => x.k !== 'o')), opacity_stops: g.opacity_stops, opacity_midpoints: mids(s.filter((x) => x.k !== 'c')) };
};

/** De punten van een verloop; kleur en dekking samen als ze op dezelfde plaatsen staan, anders los van elkaar. */
export function stopsIn(g: J, c: MapCtx): GradientStop[] {
  const src = g.interpolation?.stops?.length >= 2 ? g.interpolation : g;
  type P<T> = [number, T, number];
  const own = src !== g;
  let colors: P<J>[] = ((src.stops ?? []) as [number, J][]).map((x, i) => [x[0], x[1], (own && src.midpoints?.[i]) || 0.5]);
  const opsRaw = (own && src.opacity_stops?.length ? src.opacity_stops : g.opacity_stops) ?? [];
  let ops: P<number>[] = (opsRaw as [number, number][]).map((x, i) => [x[0], x[1], (own && src.opacity_stops?.length && src.opacity_midpoints?.[i]) || 0.5]);
  // een dicht uitgerekend verloop uitdunnen tot werkbare punten
  const thin = <T,>(l: P<T>[], n: number) => (l.length <= n ? l : Array.from({ length: n }, (_, i): P<T> => [...l[Math.round((i * (l.length - 1)) / (n - 1))].slice(0, 2), 0.5] as unknown as P<T>));
  colors = thin([...colors].sort((a, b) => a[0] - b[0]), 32);
  ops = thin([...ops].sort((a, b) => a[0] - b[0]), 32);
  if (!colors.length) return [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 1, hex: '#ffffff', alpha: 1 }];
  const pos = (v: number) => Math.round(v * 1e4) / 1e4, mid = (m: number) => (Math.abs(m - 0.5) < 0.005 ? {} : { mid: m });
  const hex = (v: J) => rgbIn(v.rgb, c);
  const solid = ops.every((o) => o[1] >= 0.999);
  const same = ops.length === colors.length && ops.every((o, i) => pos(o[0]) === pos(colors[i][0]) && Math.abs(o[2] - colors[i][2]) < 0.005);
  const out: GradientStop[] =
    solid || same
      ? colors.map(([p, v, m], i) => ({ pos: pos(p), hex: hex(v), alpha: ops.length ? (same ? ops[i][1] : 1) : (v.alpha ?? 1), ...mid(m) }))
      : [...colors.map(([p, v, m]): GradientStop => ({ pos: pos(p), hex: hex(v), alpha: 1, k: 'c', ...mid(m) })), ...ops.map(([p, v, m]): GradientStop => ({ pos: pos(p), hex: '#000000', alpha: v, k: 'o', ...mid(m) }))].sort((a, b) => a.pos - b.pos);
  if (out.length === 1) out.push({ ...out[0], pos: 1 });
  return out;
}
const smoothIn = (g: J): { smooth?: number } => (g.interpolation?.smoothness ? { smooth: g.interpolation.smoothness / 100 } : {});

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
      if (a.tint) return { HueSaturation: { hue: a.tint.hue, saturation: a.tint.sat, lightness: a.tint.lum, colorize: true, ranges: RANGES.map((_, i) => neutralRange(i)) } };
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
        const t = defaultAdjustment('hsl') as Extract<Adjustment, { type: 'hsl' }>;
        t.tint = { hue: a.hue, sat: a.saturation, lum: a.lightness };
        return t;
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

export const contourOut = (v: Contour | undefined): J => {
  if (!v || v === 'linear') return 'Linear';
  const def = typeof v === 'string' ? CONTOURS.find((x) => x.id === v) : null;
  if (typeof v === 'string' && !def) return 'Linear';
  // Photoshop bewaart hoogstens 16 punten
  let pts = contourPoints(v);
  if (pts.length > 16) {
    const t = curveTable(pts);
    pts = Array.from({ length: 16 }, (_, i): ContourPt => [i / 15, t[Math.round((i / 15) * (t.length - 1))]]);
  }
  return { Custom: { name: def ? def.en : (v as { name: string }).name, points: pts.map(([input, output]) => ({ input, output })), ...(pts.some((p) => p[2]) ? { corners: pts.map((p) => !!p[2]) } : {}) } };
};
export function contourIn(v: J): Contour {
  const cu = v?.Custom;
  if (!cu?.points?.length) return 'linear';
  const round = (x: number) => Math.round(x * 1e4) / 1e4;
  const pts = (cu.points as J[]).map((p, i): ContourPt => (cu.corners?.[i] ? [round(p.input), round(p.output), true] : [round(p.input), round(p.output)]));
  const own = curveTable(pts);
  // een ingebouwde contour (of iets wat er niet van te onderscheiden is) houdt haar naam
  for (const k of CONTOURS) {
    const t = curveTable(k.pts), near = String(cu.name).toLowerCase() === k.en.toLowerCase() ? 0.08 : 0.01;
    let e = 0;
    for (let i = 0; i <= 1024; i += 16) e = Math.max(e, Math.abs(t[i] - own[i]));
    if (e < near) return k.id;
  }
  return { name: String(cu.name || 'Eigen contour'), pts };
}

const common = (f: { enabled: boolean; opacity: number; blend: BlendMode }) => ({ enabled: f.enabled, blend: blendOut(f.blend), opacity: f.opacity });
const commonIn = (x: J) => ({ enabled: x.enabled as boolean, opacity: x.opacity as number, blend: blendIn(x.blend) });
const flag = <K extends string>(k: K, v: unknown) => (v ? { [k]: true } : {}) as { [P in K]?: true };
const num = <K extends string>(k: K, v: number | undefined) => (v ? { [k]: v } : {}) as { [P in K]?: number };

export function styleOut(s: LayerStyle, c: MapCtx, pattern: (p: PatternRef) => string): J[] {
  const out: J[] = [];
  const L = c.light;
  const all = <T extends { enabled: boolean }>(one: T | undefined, more: T[] | undefined) => [...(one ? [one] : []), ...(more ?? [])].map((f) => (s.off ? { ...f, enabled: false } : f));
  const lit = (f: { global?: boolean; angle: number }) => !!(f.global && L && Math.abs(L.angle - f.angle) < 0.01);
  const shadow = (f: FxShadow, drop: boolean) => ({ common: common(f), color: colorOut(f.color, c), angle: f.angle, use_global_light: lit(f), distance: f.distance, spread: f.spread, size: f.size, contour: contourOut(f.contour), anti_alias: !!f.aa, noise: f.noise ?? 0, knocks_out: drop && f.knock !== false });
  // een PSD-verloop loopt hier recht van punt tot punt: vloeiendheid en middelpunten worden extra punten
  const grad = (g: J) => ({ ...stopsOut(plainStops(g.stops, 48, g.smooth ?? 0), c), style: g.shape === 'burst' ? 'ShapeBurst' : shapeOut(g.shape), angle: g.angle, scale: (g.scale ?? 100) / 100, reverse: g.reverse, align: g.align !== false, offset: [g.x ?? 0, g.y ?? 0] });
  const glow = (f: FxGlow) => ({
    common: common(f), paint: f.stops ? { Gradient: { ...grad({ stops: f.stops, smooth: f.smooth, angle: 90, reverse: false }) } } : { Color: colorOut(f.color, c) },
    technique: f.technique === 'precise' ? 'Precise' : 'Softer', spread: f.spread, size: f.size, contour: contourOut(f.contour), anti_alias: !!f.aa, range: f.range ?? 1, jitter: f.jitter ?? 0, noise: f.noise ?? 0, source: f.source === 'center' ? 'Center' : 'Edge',
  });
  for (const f of all(s.dropShadow, s.more?.dropShadow)) out.push({ DropShadow: shadow(f, true) });
  for (const f of all(s.innerShadow, s.more?.innerShadow)) out.push({ InnerShadow: shadow(f, false) });
  for (const f of all(s.outerGlow, undefined)) out.push({ OuterGlow: glow(f) });
  for (const f of all(s.innerGlow, undefined)) out.push({ InnerGlow: glow(f) });
  for (const b of all(s.bevel, undefined)) {
    const both = (o: number, blend: BlendMode) => ({ enabled: true, blend: blendOut(blend), opacity: o });
    const contour = b.contourOn === true || (b.contourOn === undefined && contourOut(b.contour) !== 'Linear');
    out.push({ BevelEmboss: {
      enabled: b.enabled, style: { inner: 'InnerBevel', outer: 'OuterBevel', emboss: 'Emboss', pillow: 'PillowEmboss', stroke: 'StrokeEmboss' }[b.kind ?? 'inner'], technique: { smooth: 'Smooth', chisel: 'ChiselHard', chiselSoft: 'ChiselSoft' }[b.technique ?? 'smooth'],
      depth: b.depth / 100, up: !b.down, size: b.size, soften: b.soften, angle: b.angle, altitude: b.altitude, use_global_light: lit(b) && Math.abs(L!.altitude - b.altitude) < 0.01, gloss_contour: contourOut(b.gloss), gloss_anti_alias: !!b.glossAa,
      highlight: both(b.highlight, b.hiBlend ?? 'screen'), highlight_color: colorOut(b.hiColor ?? '#ffffff', c), shadow: both(b.shadow, b.loBlend ?? 'multiply'), shadow_color: colorOut(b.loColor ?? '#000000', c),
      ...(contour ? { contour: { contour: contourOut(b.contour), range: b.range ?? 0.5, anti_alias: !!b.contourAa } } : {}),
      ...(b.texture?.on ? { texture: { name: b.texture.pattern.name, id: pattern(b.texture.pattern), scale: b.texture.scale / 100, depth: b.texture.depth / 100, invert: !!b.texture.invert, link: b.texture.link !== false, phase: [b.texture.x ?? 0, b.texture.y ?? 0] } } : {}),
    } });
  }
  for (const f of all(s.satin, undefined)) out.push({ Satin: { common: common(f), color: colorOut(f.color, c), angle: f.angle, distance: f.distance, size: f.size, contour: contourOut(f.contour), anti_alias: !!f.aa, invert: f.invert } });
  for (const f of all(s.colorOverlay, s.more?.colorOverlay)) out.push({ ColorOverlay: { common: common(f), color: colorOut(f.color, c) } });
  for (const f of all(s.gradientOverlay, s.more?.gradientOverlay)) {
    const stops = f.stops ?? [{ pos: 0, hex: f.from, alpha: 1 }, { pos: 1, hex: f.to, alpha: 1 }];
    out.push({ GradientOverlay: { common: common(f), gradient: grad({ ...f, stops }), dither: f.dither ?? false, interpolation: interpolationOut(stops, f.smooth, c) } });
  }
  for (const f of all(s.patternOverlay, undefined)) out.push({ PatternOverlay: { common: common(f), name: f.pattern.name, id: pattern(f.pattern), scale: f.scale / 100, angle: f.angle, link: f.link === true, phase: [f.x ?? 0, f.y ?? 0] } });
  for (const f of all(s.stroke, s.more?.stroke)) {
    const paint = f.fill === 'gradient' && f.gradient ? { Gradient: grad(f.gradient) } : f.fill === 'pattern' && f.pattern ? { Pattern: { name: f.pattern.pattern.name, id: pattern(f.pattern.pattern), scale: f.pattern.scale / 100 } } : { Color: colorOut(f.color, c) };
    out.push({ Stroke: { common: common(f), size: f.size, position: blendOut(f.position), paint } });
  }
  return out;
}

export function styleIn(items: J[], c: MapCtx, pattern: (id: string, name?: string) => PatternRef | null): LayerStyle | undefined {
  const out: LayerStyle = {};
  const put = (k: 'dropShadow' | 'innerShadow' | 'colorOverlay' | 'gradientOverlay' | 'stroke', f: J) => {
    if (!out[k]) out[k] = f;
    else ((out.more ??= {})[k] ??= [] as J).push(f);
  };
  const pat = (f: J) => pattern(f.id, f.name);
  const angle = (f: J): { angle: number; global?: true } => (f.use_global_light ? { angle: c.light?.angle ?? f.angle, global: true } : { angle: f.angle });
  const grad = (g: J): NonNullable<FxStroke['gradient']> => ({
    stops: stopsIn(g, c), ...smoothIn(g), shape: g.style === 'ShapeBurst' ? 'burst' : shapeIn(g.style), angle: g.angle, scale: g.scale * 100, reverse: g.reverse,
    ...(g.align === false ? { align: false } : {}), ...num('x', g.offset?.[0]), ...num('y', g.offset?.[1]),
  });
  const shadow = (f: J, drop: boolean): FxShadow => ({
    ...commonIn(f.common), color: colorIn(f.color, c), ...angle(f), distance: f.distance, spread: f.spread, size: f.size, contour: contourIn(f.contour),
    ...flag('aa', f.anti_alias), ...num('noise', f.noise), ...(drop && !f.knocks_out ? { knock: false } : {}),
  });
  const glow = (f: J): FxGlow => {
    const g = f.paint.Gradient, stops = g ? stopsIn(g, c) : null;
    return {
      ...commonIn(f.common), color: stops ? stops[0].hex : f.paint.Color ? colorIn(f.paint.Color, c) : '#ffffff', ...(stops ? { stops, ...smoothIn(g) } : {}),
      spread: f.spread, size: f.size, contour: contourIn(f.contour), ...flag('aa', f.anti_alias), ...num('noise', f.noise), ...num('jitter', f.jitter), range: f.range,
      ...(f.technique === 'Precise' ? { technique: 'precise' as const } : {}), ...(f.source === 'Center' ? { source: 'center' as const } : {}),
    };
  };
  const stroke = (f: J): FxStroke => {
    const base = { ...commonIn(f.common), color: '#000000', size: f.size, position: f.position.toLowerCase() } as FxStroke;
    if (f.paint.Color) return { ...base, color: colorIn(f.paint.Color, c) };
    if (f.paint.Gradient) {
      const gradient = grad(f.paint.Gradient);
      return { ...base, color: gradient.stops[0].hex, fill: 'gradient', gradient };
    }
    const p = f.paint.Pattern && pat(f.paint.Pattern);
    if (p) return { ...base, fill: 'pattern', pattern: { pattern: p, scale: f.paint.Pattern.scale * 100, angle: 0, link: true } };
    c.notes.add('patroon in een lijn (het patroon zit niet in het bestand)');
    return { ...base, color: '#808080' };
  };
  for (const e of items) {
    const [k, f] = Object.entries(e)[0] as [string, J];
    if (k === 'DropShadow') put('dropShadow', shadow(f, true));
    else if (k === 'InnerShadow') put('innerShadow', shadow(f, false));
    else if (k === 'OuterGlow') out.outerGlow = glow(f);
    else if (k === 'InnerGlow') out.innerGlow = glow(f);
    else if (k === 'Stroke') put('stroke', stroke(f));
    else if (k === 'ColorOverlay') put('colorOverlay', { ...commonIn(f.common), color: colorIn(f.color, c) } as FxOverlay);
    else if (k === 'GradientOverlay') {
      const g = grad({ ...f.gradient, interpolation: f.interpolation });
      const one: FxGradient = { ...commonIn(f.common), from: g.stops[0].hex, to: g.stops[g.stops.length - 1].hex, ...g, shape: g.shape === 'burst' ? 'linear' : g.shape, ...flag('dither', f.dither) };
      put('gradientOverlay', one);
    } else if (k === 'PatternOverlay') {
      const p = pat(f);
      if (p) out.patternOverlay = { ...commonIn(f.common), pattern: p, scale: f.scale * 100, angle: f.angle, link: f.link, ...num('x', f.phase?.[0]), ...num('y', f.phase?.[1]) } as FxPattern;
      else c.notes.add('patroonbedekking (het patroon zit niet in het bestand)');
    } else if (k === 'Satin') out.satin = { ...commonIn(f.common), color: colorIn(f.color, c), angle: f.angle, distance: f.distance, size: f.size, invert: f.invert, contour: contourIn(f.contour), ...flag('aa', f.anti_alias) } as FxSatin;
    else if (k === 'BevelEmboss') {
      const kind = ({ InnerBevel: 'inner', OuterBevel: 'outer', Emboss: 'emboss', PillowEmboss: 'pillow', StrokeEmboss: 'stroke' } as const)[f.style as 'Emboss'];
      const technique = ({ Smooth: 'smooth', ChiselHard: 'chisel', ChiselSoft: 'chiselSoft' } as const)[f.technique as 'Smooth'];
      const t = f.texture, p = t && pat(t);
      if (t && !p) c.notes.add('structuur in schuine kant en reliëf (het patroon zit niet in het bestand)');
      const global = f.use_global_light, light = (global && c.light) || f;
      out.bevel = {
        enabled: f.enabled, size: f.size, depth: f.depth * 100, angle: light.angle, altitude: light.altitude, ...flag('global', global), soften: f.soften,
        highlight: f.highlight.opacity, shadow: f.shadow.opacity, hiBlend: blendIn(f.highlight.blend), loBlend: blendIn(f.shadow.blend), down: !f.up, kind, technique,
        hiColor: colorIn(f.highlight_color, c), loColor: colorIn(f.shadow_color, c), gloss: contourIn(f.gloss_contour), ...flag('glossAa', f.gloss_anti_alias),
        contourOn: !!f.contour, contour: contourIn(f.contour?.contour), ...(f.contour ? { range: f.contour.range, ...flag('contourAa', f.contour.anti_alias) } : {}),
        ...(p ? { texture: { on: true, pattern: p, scale: t.scale * 100, depth: t.depth * 100, invert: t.invert, link: t.link, x: t.phase[0], y: t.phase[1] } } : {}),
      } as FxBevel;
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
