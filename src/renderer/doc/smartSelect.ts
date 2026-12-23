// Slimme selecties: magnetische lasso en snelle selectie.
// Het beeld (alle zichtbare lagen) wordt één keer naar de beeldmotor gestuurd; daarna gaan
// alleen punten heen en weer. De algoritmen staan in engine/src/smart.rs (photocraft-algo).
import type { DocSession } from './session';
import type { Pt, SelectMode } from '../../core/selection';
import { TILE } from '../../core/document';
import { samplePixels, combine, setSelection, selectShape } from './selectionOps';
import { scatterMask } from './region';

const ids = new WeakMap<Uint16Array, string>();
let nextId = 1;
let sentKey = '';

function keyOf(src: Uint16Array) {
  let k = ids.get(src);
  if (!k) ids.set(src, (k = `img${nextId++}`));
  return k;
}

/** Zorgt dat de beeldmotor het huidige beeld van dit document heeft; geeft de sleutel. */
export async function prepareImage(d: DocSession, onProgress?: (f: number) => void, signal?: AbortSignal, force = false): Promise<string> {
  const src = await samplePixels(d, true, onProgress, signal);
  const key = keyOf(src);
  if (force || sentKey !== key) {
    const st = d.history.current;
    const buf = src.byteOffset === 0 && src.byteLength === src.buffer.byteLength ? (src.buffer as ArrayBuffer) : (src.slice().buffer as ArrayBuffer);
    await d.api.engineOp('img_cache', { key, w: st.width, h: st.height }, buf);
    sentKey = key;
  }
  return key;
}

async function call(d: DocSession, op: 'magnetic_snap' | 'magnetic_trace' | 'quick_select', params: Record<string, unknown>): Promise<ArrayBuffer> {
  const key = await prepareImage(d);
  try {
    return await d.api.engineOp(op, { ...params, key }, new ArrayBuffer(0));
  } catch (e) {
    // de beeldmotor kan herstart zijn of een ander document hebben: opnieuw sturen
    if (!String(e).includes('geen beeld')) throw e;
    const k = await prepareImage(d, undefined, undefined, true);
    return d.api.engineOp(op, { ...params, key: k }, new ArrayBuffer(0));
  }
}

const toPts = (b: ArrayBuffer): Pt[] => {
  const f = new Float32Array(b);
  const out: Pt[] = [];
  for (let i = 0; i + 1 < f.length; i += 2) out.push([f[i], f[i + 1]]);
  return out;
};

export interface MagneticSettings {
  width: number; // px
  contrast: number; // 1..100 %
  frequency: number; // 0..100
}

/** Een magnetische lasso in wording. */
export class MagneticLasso {
  /** Vastgezette punten, met de lengte van `path` op dat punt. */
  anchors: { p: Pt; len: number }[] = [];
  /** Rand tot het laatste vaste punt. */
  path: Pt[] = [];
  /** Rand van het laatste vaste punt tot de muis. */
  live: Pt[] = [];
  /** Muispad sinds het laatste vaste punt. */
  guide: Pt[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private latest: Pt | null = null;
  private tracing = false;
  private zoom = 1;
  closed = false;
  /** Waar een vastzetten dat nog bezig is eindigt (de muis telt vanaf daar). */
  private pendingEnd: Pt | null = null;

  constructor(readonly d: DocSession, readonly mode: SelectMode, readonly s: MagneticSettings, readonly onChange: () => void) {}

  private get params() {
    return { width: this.s.width, contrast: this.s.contrast / 100 };
  }

  private run<T>(f: () => Promise<T>): Promise<T> {
    const p = this.queue.then(f);
    this.queue = p.catch(() => undefined);
    return p;
  }

  async start(p: Pt) {
    const q = await this.snap(p);
    this.anchors = [{ p: q, len: 1 }];
    this.path = [q];
    this.live = [];
    this.onChange();
    // wat de muis al deed terwijl de foto werd klaargezet, alsnog volgen
    const early = this.guide;
    this.guide = [];
    for (const g of early) this.move(g, this.zoom);
  }

  private async snap(p: Pt): Promise<Pt> {
    const r = toPts(await call(this.d, 'magnetic_snap', { p, ...this.params }));
    return r[0] ?? p;
  }

  private last(): Pt {
    return this.anchors[this.anchors.length - 1].p;
  }

  private async traceTo(to: Pt, guide = this.guide): Promise<Pt[]> {
    return toPts(await call(this.d, 'magnetic_trace', { from: this.last(), to, guide, ...this.params }));
  }

  /** Muis bewogen: live spoor bijwerken (hoogstens één verzoek tegelijk), eventueel automatisch vastzetten. */
  move(p: Pt, zoom: number) {
    if (this.closed) return;
    this.zoom = zoom;
    if (!this.anchors.length) return void this.guide.push(p);
    const g = this.guide;
    const prev = g[g.length - 1] ?? this.pendingEnd ?? this.last();
    if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) * zoom < 1) return;
    g.push(p);
    // automatisch vastzetten na een afstand die afhangt van de frequentie (op het scherm gemeten)
    const step = Math.max(10, 220 * (1 - this.s.frequency / 100));
    let len = 0;
    let a = this.pendingEnd ?? this.last();
    for (const q of g) {
      len += Math.hypot(q[0] - a[0], q[1] - a[1]);
      a = q;
    }
    if (this.s.frequency > 0 && len * zoom >= step) {
      void this.fasten(p, true);
      return;
    }
    this.latest = p;
    if (!this.tracing) void this.pump();
  }

  private async pump() {
    this.tracing = true;
    try {
      while (this.latest && !this.closed) {
        const to = this.latest;
        this.latest = null;
        const live = await this.run(() => this.traceTo(to));
        if (!this.closed && this.anchors.length) {
          this.live = live;
          this.onChange();
        }
      }
    } finally {
      this.tracing = false;
    }
  }

  /** Zet een punt vast bij `p` (klik of automatisch). */
  fasten(p: Pt, snapIt = true) {
    this.latest = null;
    // het muispad tot hier hoort bij dit stuk; wat daarna komt bij het volgende
    const guide = this.guide;
    this.guide = [];
    this.pendingEnd = p;
    return this.run(async () => {
      if (this.closed || !this.anchors.length) return;
      const q = snapIt ? await this.snap(p) : p;
      const seg = await this.traceTo(q, guide);
      this.path.push(...seg.slice(1));
      this.anchors.push({ p: q, len: this.path.length });
      if (this.pendingEnd === p) this.pendingEnd = null;
      this.live = [];
      this.onChange();
      if (this.guide.length) this.latest = this.guide[this.guide.length - 1];
      if (this.latest && !this.tracing) void this.pump();
    });
  }

  /** Laatste vaste punt weg (Backspace). Geeft false als er niets meer over is. */
  undoPoint(): boolean {
    if (this.anchors.length <= 1) return false;
    this.anchors.pop();
    this.path.length = this.anchors[this.anchors.length - 1].len;
    this.guide = [];
    this.live = [];
    this.onChange();
    return true;
  }

  /** De gesloten vorm: magnetisch terug naar het beginpunt. */
  async close(): Promise<Pt[] | null> {
    const first = this.anchors[0]?.p;
    if (!first) return null;
    await this.fasten(first, false);
    this.closed = true;
    return this.path.length >= 3 ? this.path : null;
  }

  shape(mouse: Pt | null): Pt[] {
    const out = [...this.path, ...this.live.slice(1)];
    if (mouse && !this.live.length) out.push(mouse);
    return out;
  }
}

export async function finishMagnetic(d: DocSession, poly: Pt[], mode: SelectMode, antiAlias: boolean) {
  await selectShape(d, [poly], mode, 'Magnetische lasso', antiAlias);
}

/** Snelle selectie: laat een gebied groeien vanuit een penseelstreek en voegt het toe of trekt het af. */
export async function quickSelect(d: DocSession, points: Pt[], size: number, mode: SelectMode, onProgress?: (f: number) => void, signal?: AbortSignal) {
  await prepareImage(d, onProgress, signal);
  const res = await call(d, 'quick_select', { points, size, tile: TILE });
  if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
  const head = new Uint32Array(res, 0, 4);
  const [x, y, w, h] = head;
  if (!w || !h) return false;
  const data = new Uint16Array(res, 16, w * h);
  const all = scatterMask(d, data, { x, y, w, h });
  const tiles = Object.fromEntries(Object.entries(all).filter(([, r]) => !(typeof r === 'object' && r.solid <= 0)));
  const shape = Object.keys(tiles).length ? { tiles } : null;
  const next = await combine(d, d.history.current.selection ?? null, shape, mode);
  setSelection(d, next, 'Snelle selectie');
  return true;
}
