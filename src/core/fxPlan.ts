// Verdeelt het rekenwerk van een laagstijl in losse stukken die tegelijk berekend kunnen worden. Effecten
// kijken maar een beperkt aantal pixels ver, dus elk stuk heeft genoeg aan zijn tegels met een rand errond.
// Waar de laag over een heel stuk egaal is (het midden van een foto), is één tegel uitrekenen genoeg.
import { TILE as DOC_TILE, tileKey, type LayerStyle } from './document';
import { effectsOf, halfTable, scaleStyle, type FxInput, type FxSink } from './fxCompute';
import { fromHalf } from './half';

export interface FxPlan {
  jobs: FxInput[];
  /** egale tegels: krijgen dezelfde uitkomst als de voorbeeldtegel in die opdracht */
  copies: { job: number; from: string; to: string[] }[];
}

/** Hoe ver (in pixels) een effect hoogstens kijkt. */
export function fxHalo(s: LayerStyle): number {
  let p = 2, line = 0;
  for (const id of ['dropShadow', 'innerShadow', 'satin'] as const) for (const e of effectsOf(s, id)) p = Math.max(p, Math.max(1, e.distance) + e.size);
  for (const id of ['outerGlow', 'innerGlow'] as const) for (const e of effectsOf(s, id)) p = Math.max(p, e.size + 1);
  for (const e of effectsOf(s, 'stroke')) line = Math.max(line, e.size);
  for (const e of effectsOf(s, 'bevel')) p = Math.max(p, Math.max(1, e.size) * 1.25 + e.soften + (e.kind === 'stroke' ? line : 0));
  return Math.ceil(Math.max(p, line)) + 6;
}

/** Hangt de uitkomst af van de plaats in het document (verloop, patroon, korrel)? Dan zijn egale tegels niet gelijk. */
function placed(s: LayerStyle): boolean {
  if (effectsOf(s, 'patternOverlay').length || effectsOf(s, 'gradientOverlay').length) return true;
  for (const id of ['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow'] as const) for (const e of effectsOf(s, id) as { noise?: number; jitter?: number }[]) if (e.noise || e.jitter) return true;
  if (effectsOf(s, 'stroke').some((e) => (e.fill ?? 'color') !== 'color')) return true;
  return effectsOf(s, 'bevel').some((e) => !!e.texture?.on);
}

interface Rect { x: number; y: number; w: number; h: number }

export function planFx(o: FxInput, threads: number): FxPlan {
  const whole: FxPlan = { jobs: [o], copies: [] };
  const { R } = o, TS = DOC_TILE >> o.lod, area = R.w * R.h;
  if (area < 1.5e6) return whole;
  const k = 1 / 2 ** o.lod, style = scaleStyle(o.style, k), pad = fxHalo(style);
  const HT = halfTable(), { alpha, cov } = o;

  // laagste en hoogste dekking per blokje, en meteen het kader van de inhoud
  const B = Math.max(8, TS >> 3), bw = Math.ceil(R.w / B), bh = Math.ceil(R.h / B);
  const lo = new Float32Array(bw * bh).fill(2), hi = new Float32Array(bw * bh).fill(-1);
  let x0 = R.w, y0 = R.h, x1 = -1, y1 = -1;
  for (let y = 0; y < R.h; y++) {
    const row = ((y / B) | 0) * bw;
    for (let bx = 0; bx < bw; bx++) {
      const s = y * R.w + bx * B, e = Math.min(s + B, (y + 1) * R.w), b = row + bx, one = alpha[s];
      // meestal is een heel stukje rij gelijk: dan telt één waarde
      let i = s;
      if (!cov) while (i < e && alpha[i] === one) i++;
      const stop = i === e ? s + 1 : e, last = i === e ? e - 1 : -1;
      for (i = s; i < stop; i++) {
        let v = HT[alpha[i]];
        v = v < 0 ? 0 : v > 1 ? 1 : v;
        if (cov) v *= cov[i];
        if (v < lo[b]) lo[b] = v;
        if (v > hi[b]) hi[b] = v;
        if (v > 0.01) {
          const x = i - y * R.w, x2 = last < 0 ? x : last - y * R.w;
          if (x < x0) x0 = x;
          if (x2 > x1) x1 = x2;
          if (y < y0) y0 = y;
          y1 = y;
        }
      }
    }
  }
  if (x1 < 0) return { jobs: [], copies: [] };
  const box: [number, number, number, number] = [x0 + R.x, y0 + R.y, x1 + 1 + R.x, y1 + 1 + R.y];

  const nx = Math.ceil(R.w / TS), ny = Math.ceil(R.h / TS), key = (tx: number, ty: number) => tileKey(R.x / TS + tx, R.y / TS + ty);
  /** de dekking als die over de tegel met rand overal precies 0 of 1 is, anders -1 */
  const flat = (tx: number, ty: number) => {
    const l = tx * TS - pad, t = ty * TS - pad, r = (tx + 1) * TS + pad, d = (ty + 1) * TS + pad;
    if (l < 0 || t < 0 || r > R.w || d > R.h) return -1;
    const v = lo[((t / B) | 0) * bw + ((l / B) | 0)];
    if (v !== 0 && v !== 1) return -1;
    for (let y = (t / B) | 0; y <= ((d - 1) / B | 0); y++) for (let x = (l / B) | 0; x <= ((r - 1) / B | 0); x++) if (lo[y * bw + x] !== v || hi[y * bw + x] !== v) return -1;
    return v;
  };
  const keys = new Set(o.keys);
  const busy = new Uint8Array(nx * ny).fill(1);
  // egaal en wel of niet in de laag (dat laatste telt voor een kleurbedekking): elk één voorbeeldtegel
  const same = new Map<string, string[]>(), first = new Map<string, Rect>();
  if (!placed(style))
    for (let ty = 0; ty < ny; ty++)
      for (let tx = 0; tx < nx; tx++) {
        const v = flat(tx, ty);
        if (v < 0) continue;
        busy[ty * nx + tx] = 0;
        const id = `${v}|${keys.has(key(tx, ty))}`;
        if (first.has(id)) same.get(id)!.push(key(tx, ty));
        else {
          first.set(id, { x: tx, y: ty, w: 1, h: 1 });
          same.set(id, []);
        }
      }

  // de andere tegels samennemen tot rechthoeken: stroken naast elkaar, en gelijke stroken onder elkaar
  const rects: Rect[] = [];
  let open: Rect[] = [];
  for (let ty = 0; ty < ny; ty++) {
    const next: Rect[] = [];
    for (let tx = 0; tx < nx; tx++) {
      if (!busy[ty * nx + tx]) continue;
      const s = tx;
      while (tx < nx && busy[ty * nx + tx]) tx++;
      const up = open.find((r) => r.x === s && r.w === tx - s);
      if (up) {
        up.h++;
        next.push(up);
      } else {
        const r = { x: s, y: ty, w: tx - s, h: 1 };
        rects.push(r);
        next.push(r);
      }
    }
    open = next;
  }
  const cost = (r: Rect) => (r.w * TS + 2 * pad) * (r.h * TS + 2 * pad);
  // te grote stukken in twee, tot de draden ongeveer evenveel werk hebben
  for (;;) {
    const total = rects.reduce((s, r) => s + cost(r), 0);
    const i = rects.reduce((b, r, n) => (b < 0 || cost(r) > cost(rects[b]) ? n : b), -1);
    if (i < 0 || threads < 2 || rects.length >= threads * 4 || cost(rects[i]) <= (total / threads) * 0.55) break;
    const r = rects[i];
    if (r.w * r.h < 2) break;
    const down = r.h > 1 && r.h * 2 >= r.w;
    const n = (down ? r.h : r.w) >> 1;
    const [a, b] = down ? [{ ...r, h: n }, { ...r, y: r.y + n, h: r.h - n }] : [{ ...r, w: n }, { ...r, x: r.x + n, w: r.w - n }];
    if (cost(a) + cost(b) > cost(r) * 1.5) break;
    rects.splice(i, 1, a, b);
  }
  const list = [...rects, ...first.values()];
  // kijken de effecten zo ver dat de randen meer werk geven dan de verdeling uitspaart: alles in één keer
  if (list.reduce((s, r) => s + cost(r), 0) / Math.max(1, threads) > area * 0.9) return whole;

  const jobs = list
    .map((r): FxInput => {
      const ax = Math.max(0, r.x * TS - pad), ay = Math.max(0, r.y * TS - pad);
      const w = Math.min(R.w, (r.x + r.w) * TS + pad) - ax, h = Math.min(R.h, (r.y + r.h) * TS + pad) - ay;
      const a = new Uint16Array(w * h), c = cov ? new Float32Array(w * h) : null;
      for (let y = 0; y < h; y++) {
        const s = (ay + y) * R.w + ax;
        a.set(alpha.subarray(s, s + w), y * w);
        c?.set(cov!.subarray(s, s + w), y * w);
      }
      const only: string[] = [];
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) only.push(key(x, y));
      return { ...o, alpha: a, cov: c, R: { x: R.x + ax, y: R.y + ay, w, h }, box, only, keys: only.filter((q) => keys.has(q)) };
    });
  const copies = [...same].map(([id, to], i) => ({ job: rects.length + i, from: key(first.get(id)!.x, first.get(id)!.y), to }));
  return { jobs, copies };
}

/** Voegt de uitkomsten van de stukken samen: elk stuk geeft dezelfde onderdelen in dezelfde volgorde. */
export function fxCollector(plan: FxPlan, sink: { part(n: number, ...a: Parameters<FxSink['part']>): void; tile(n: number, key: string, t: Parameters<FxSink['tile']>[1]): void }) {
  const seen = new Set<number>();
  return (job: number): FxSink => {
    let n = -1;
    const copy = plan.copies.find((c) => c.job === job);
    return {
      part: (...a) => {
        n++;
        if (!seen.has(n)) {
          seen.add(n);
          sink.part(n, ...a);
        }
      },
      tile: (key, t) => {
        // een egale tegel is overal hetzelfde: dan volstaat één kleur
        const one = copy ? (t instanceof Uint16Array ? { solid: [fromHalf(t[0]), fromHalf(t[1]), fromHalf(t[2]), fromHalf(t[3])] as [number, number, number, number] } : t) : t;
        sink.tile(n, key, one);
        for (const to of copy?.to ?? []) sink.tile(n, to, one);
      },
    };
  };
}
