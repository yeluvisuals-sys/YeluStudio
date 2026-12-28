// Bestanden uit Photoshop laden en bewaren: stijlen (.asl), contouren (.shc), verlopen (.grd), patronen (.pat)
// en curven (.acv). De beeldmotor leest de bestanden zelf; psdMap vertaalt ze naar onze instellingen.
import type { Channel, PatternRef, Pt } from '../../core/adjust';
import { newId } from '../../core/document';
import { PATTERN_MAX, patternPixels, patternRef } from '../../core/pattern';
import type { GradientStop } from '../../core/gradient';
import type { StylePreset } from '../doc/stylePresets';
import { contourOut, stopsIn, styleIn, styleOut, type MapCtx } from './psdMap';
import { saveContours, saveGradients, savePatterns, saveStyles, type OwnContour, type OwnGradient } from './library';
import { runTask, toast, ui } from './store';

type J = any;
const ctx = (): MapCtx => ({ space: 'srgb', ppi: 300, notes: new Set() });
const read = (kind: string, data: ArrayBuffer) => window.yelu.engineCall('ps_read', { kind }, data);
const write = async (kind: string, v: J, px: ArrayBuffer = new ArrayBuffer(0)) => (await window.yelu.engineCall('ps_write', { kind, ...v }, px)).payload;
const plural = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/** Kleiner maken als een patroon groter is dan we bewaren. */
function shrink(w: number, h: number, px: Uint8Array): { w: number; h: number; px: Uint8Array } {
  const f = Math.min(1, PATTERN_MAX / Math.max(w, h));
  if (f === 1) return { w, h, px };
  const W = Math.max(1, Math.round(w * f)), H = Math.max(1, Math.round(h * f)), out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const x0 = Math.floor((x * w) / W), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / W)), y0 = Math.floor((y * h) / H), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / H));
      const s = [0, 0, 0, 0];
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
        const o = (j * w + i) * 4, a = px[o + 3];
        for (let c = 0; c < 3; c++) s[c] += px[o + c] * a;
        s[3] += a;
      }
      const o = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) out[o + c] = s[3] ? Math.round(s[c] / s[3]) : 0;
      out[o + 3] = Math.round(s[3] / ((x1 - x0) * (y1 - y0)));
    }
  return { w: W, h: H, px: out };
}

/** De patronen uit een antwoord van de beeldmotor, op hun naamplaatje in het bestand. */
function patternsOf(head: J, payload: ArrayBuffer): Map<string, { ref: PatternRef; k: number }> {
  const out = new Map<string, { ref: PatternRef; k: number }>();
  let at = 0;
  for (const p of (head.patterns ?? []) as J[]) {
    const n = p.w * p.h * 4, s = shrink(p.w, p.h, new Uint8Array(payload, at, n));
    at += n;
    out.set(p.id, { ref: patternRef(p.name || 'Patroon', s), k: p.w / s.w });
  }
  return out;
}

/** Leest een stijlbestand; `lost` noemt wat er niet in stond of niet over te nemen is. */
export async function readAsl(name: string, data: ArrayBuffer): Promise<{ styles: StylePreset[]; lost: string[] }> {
  const { head, payload } = await read('asl', data);
  const pats = patternsOf(head, payload), c = ctx(), styles: StylePreset[] = [];
  let empty = 0;
  for (const s of head.styles as J[]) {
    const style = styleIn(s.effects, c, (id, n) => (pats.get(id) ?? [...pats.values()].find((p) => p.ref.name === n))?.ref ?? null);
    if (!style) {
      empty++;
      continue;
    }
    // een verkleind patroon moet even groot blijven op de foto
    const fix = (o: J) => {
      const k = o?.pattern && [...pats.values()].find((p) => p.ref.id === o.pattern.id)?.k;
      if (k && k !== 1) o.scale *= k;
    };
    fix(style.patternOverlay);
    fix(style.bevel?.texture);
    for (const st of [style.stroke, ...(style.more?.stroke ?? [])]) fix(st?.pattern);
    styles.push({ id: newId('st'), name: s.name || 'Naamloos', style, group: name, ...(typeof s.fill === 'number' && s.fill < 1 ? { fillOpacity: s.fill } : {}) });
  }
  return { styles, lost: [...c.notes, ...(empty ? [plural(empty, 'stijl zonder effecten overgeslagen', 'stijlen zonder effecten overgeslagen')] : [])] };
}

export async function loadStyles(): Promise<StylePreset[]> {
  const files = await window.yelu.openDataFiles('Stijlen laden', 'Photoshop-stijlen', ['asl']);
  if (!files.length) return [];
  return (
    (await runTask('Stijlen laden', async () => {
      const all: StylePreset[] = [], lost = new Set<string>();
      for (const f of files) {
        const r = await readAsl(f.name, f.data);
        all.push(...r.styles);
        for (const l of r.lost) lost.add(l);
      }
      if (all.length) await saveStyles([...ui().styles, ...all]);
      toast(`${plural(all.length, 'stijl', 'stijlen')} geladen.${lost.size ? ` Niet overgenomen: ${[...lost].join(', ')}.` : ''}`, lost.size || !all.length ? 'warning' : 'info', lost.size ? 9000 : undefined);
      return all;
    })) ?? []
  );
}

export async function exportStyles(list: StylePreset[], name = 'Mijn stijlen') {
  const pats = new Map<string, { id: string; ref: PatternRef }>();
  const c = ctx();
  const styles = list.map((s) => ({
    name: s.name,
    ...(s.fillOpacity !== undefined ? { fill: s.fillOpacity } : {}),
    effects: styleOut(s.style, c, (p) => {
      if (!pats.has(p.id)) pats.set(p.id, { id: crypto.randomUUID(), ref: p });
      return pats.get(p.id)!.id;
    }),
  }));
  const { patterns, px } = pack([...pats.values()]);
  const path = await window.yelu.saveDataFile('Stijlen bewaren', 'Photoshop-stijlen', name, 'asl', await write('asl', { styles, patterns }, px));
  if (path) toast(`${plural(list.length, 'stijl', 'stijlen')} bewaard.`);
}

function pack(list: { id: string; ref: PatternRef }[]) {
  const all = list.map((p) => ({ ...p, img: patternPixels(p.ref) }));
  const px = new Uint8Array(all.reduce((n, p) => n + p.img.px.length, 0));
  let at = 0;
  for (const p of all) {
    px.set(p.img.px, at);
    at += p.img.px.length;
  }
  return { patterns: all.map((p) => ({ id: p.id, name: p.ref.name, w: p.img.w, h: p.img.h })), px: px.buffer as ArrayBuffer };
}

export async function loadContours(): Promise<OwnContour[]> {
  const files = await window.yelu.openDataFiles('Contouren laden', 'Photoshop-contouren', ['shc']);
  const made: OwnContour[] = [];
  for (const f of files) for (const c of (await read('shc', f.data)).head.contours as J[]) if (c.points.length > 1) made.push({ id: newId('co'), name: c.name || f.name, pts: c.points.map((p: J) => (p[2] ? [p[0], p[1], true] : [p[0], p[1]])) });
  if (made.length) await saveContours([...ui().contours, ...made]);
  if (files.length) toast(`${plural(made.length, 'contour', 'contouren')} geladen.`);
  return made;
}
export async function exportContours(list: { name: string; pts: OwnContour['pts'] }[], name: string) {
  // Photoshop kent hoogstens 16 punten per contour
  const contours = list.map((c) => {
    const v = contourOut({ name: c.name, pts: c.pts });
    return v === 'Linear' ? { name: c.name, points: [[0, 0, false], [1, 1, false]] } : { name: c.name, points: v.Custom.points.map((p: J, i: number) => [p.input, p.output, !!v.Custom.corners?.[i]]) };
  });
  if (await window.yelu.saveDataFile('Contour bewaren', 'Photoshop-contouren', name, 'shc', await write('shc', { contours }))) toast(`${plural(list.length, 'contour', 'contouren')} bewaard.`);
}

export async function loadGradients(): Promise<OwnGradient[]> {
  const files = await window.yelu.openDataFiles('Verlopen laden', 'Photoshop-verlopen', ['grd']);
  const made: OwnGradient[] = [];
  let noise = 0;
  for (const f of files)
    for (const g of (await read('grd', f.data)).head.gradients as J[]) {
      if (g.noise || g.stops.length < 1) {
        noise++;
        continue;
      }
      for (const l of [g.stops, g.opacity]) l.sort((a: J, b: J) => (a.pos ?? a[0]) - (b.pos ?? b[0]));
      const stops = stopsIn({ interpolation: { stops: g.stops.map((s: J) => [s.pos, { rgb: s.rgb }]), midpoints: mids(g.stops.map((s: J) => s.mid)), opacity_stops: g.opacity.map((o: J) => [o[0], o[1]]), opacity_midpoints: mids(g.opacity.map((o: J) => o[2])) } }, ctx());
      made.push({ id: newId('gr'), name: g.name || 'Verloop', folder: g.folder || f.name, stops, smooth: 1 });
    }
  if (made.length) await saveGradients([...ui().gradients, ...made]);
  if (files.length) toast(`${plural(made.length, 'verloop', 'verlopen')} geladen.${noise ? ` ${plural(noise, 'ruisverloop', 'ruisverlopen')} overgeslagen.` : ''}`, noise ? 'warning' : 'info');
  return made;
}
/** in het bestand hoort het middelpunt bij het punt erna; bij ons bij het punt ervoor */
const mids = (m: number[]) => m.slice(1);

export async function exportGradients(list: { name: string; stops: GradientStop[] }[], name: string) {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const gradients = list.map((g) => {
    const s = [...g.stops].sort((a, b) => a.pos - b.pos), cs = s.filter((x) => x.k !== 'o'), os = s.filter((x) => x.k !== 'c');
    return { name: g.name, stops: cs.map((x, i) => ({ pos: x.pos, mid: cs[i - 1]?.mid ?? 0.5, rgb: rgb(x.hex) })), opacity: os.map((x, i) => [x.pos, x.alpha, os[i - 1]?.mid ?? 0.5]) };
  });
  if (await window.yelu.saveDataFile('Verlopen bewaren', 'Photoshop-verlopen', name, 'grd', await write('grd', { gradients }))) toast(`${plural(list.length, 'verloop', 'verlopen')} bewaard.`);
}

export async function loadPatterns(): Promise<PatternRef[]> {
  const files = await window.yelu.openDataFiles('Patronen laden', 'Photoshop-patronen', ['pat']);
  const made: PatternRef[] = [];
  for (const f of files) {
    const { head, payload } = await read('pat', f.data);
    made.push(...[...patternsOf(head, payload).values()].map((p) => p.ref));
  }
  if (made.length) await savePatterns([...ui().patterns, ...made]);
  if (files.length) toast(`${plural(made.length, 'patroon', 'patronen')} geladen.`);
  return made;
}

/** Een curvebestand (.acv): per kanaal de punten, eerst RGB samen en dan rood, groen en blauw. */
export function parseAcv(data: ArrayBuffer): Partial<Record<Channel, Pt[]>> {
  const v = new DataView(data), out: Partial<Record<Channel, Pt[]>> = {};
  const bad = () => new Error('dit is geen leesbaar curvebestand (.acv)');
  if (data.byteLength < 4 || ![1, 4].includes(v.getUint16(0))) throw bad();
  const n = v.getUint16(2);
  let at = 4;
  for (let c = 0; c < n; c++) {
    if (at + 2 > data.byteLength) throw bad();
    const k = v.getUint16(at);
    at += 2;
    if (k < 1 || k > 19 || at + k * 4 > data.byteLength) throw bad();
    const pts: Pt[] = [];
    for (let i = 0; i < k; i++, at += 4) pts.push([Math.min(255, v.getUint16(at + 2)) / 255, Math.min(255, v.getUint16(at)) / 255]);
    const ch = (['rgb', 'r', 'g', 'b'] as Channel[])[c];
    if (ch && pts.length > 1) out[ch] = pts.sort((a, b) => a[0] - b[0]);
  }
  if (!Object.keys(out).length) throw bad();
  return out;
}
export function writeAcv(curves: Record<Channel, Pt[]>): ArrayBuffer {
  const list = (['rgb', 'r', 'g', 'b'] as Channel[]).map((c) => (curves[c].length > 1 ? [...curves[c]].sort((a, b) => a[0] - b[0]).slice(0, 19) : [[0, 0], [1, 1]]));
  const v = new DataView(new ArrayBuffer(4 + list.reduce((n, p) => n + 2 + p.length * 4, 0)));
  v.setUint16(0, 1);
  v.setUint16(2, list.length);
  let at = 4;
  for (const p of list) {
    v.setUint16(at, p.length);
    at += 2;
    for (const [x, y] of p) {
      v.setUint16(at, Math.round(y * 255));
      v.setUint16(at + 2, Math.round(x * 255));
      at += 4;
    }
  }
  return v.buffer as ArrayBuffer;
}
export async function loadCurves(): Promise<Partial<Record<Channel, Pt[]>> | null> {
  const [f] = await window.yelu.openDataFiles('Curve laden', 'Photoshop-curven', ['acv']);
  return f ? parseAcv(f.data) : null;
}
export const saveCurves = (curves: Record<Channel, Pt[]>) => window.yelu.saveDataFile('Curve bewaren', 'Photoshop-curven', 'Curve', 'acv', writeAcv(curves));
