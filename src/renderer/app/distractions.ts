// Storende dingen zoeken (kabels tegen de lucht, voorbijgangers) en ze samen laten verdwijnen.
// Zoeken en opvullen gebeurt op deze computer; het resultaat komt op een eigen laag.
import type { DocSession } from '../doc/session';
import { newPixelLayer } from '../../core/document';
import { agreement, blobs, type Blob } from '../../core/findObjects';
import { fromHalf, toHalf } from '../../core/half';
import { setSelection } from '../doc/selectionOps';
import { aiRemoveMask, cover } from '../doc/retouchOps';
import { scatterMask, wholeDoc, type Region } from '../doc/region';
import { areaWithShadow, shrinkRegion, type Small } from '../doc/sceneOps';
import { prepareImage } from '../doc/smartSelect';
import { ensureModel, withImage } from './ai';

export interface Finding {
  id: number;
  kind: 'person' | 'wire';
  name: string;
  /** staat aan bij het openen van het venster */
  on: boolean;
  box: [number, number, number, number];
  /** persoon: het masker in zijn vak */
  R?: Region;
  mask?: Uint16Array;
  /** kabel: punten en dikte in fotopixels */
  points?: [number, number][];
  width?: number;
}

const stop = (s: AbortSignal) => {
  if (s.aborted) throw new DOMException('Geannuleerd', 'AbortError');
};
const header = (res: ArrayBuffer) => {
  const [x, y, w, h] = new Uint32Array(res, 0, 4);
  return { R: { x, y, w, h }, m: new Uint16Array(res, 16, w * h) };
};

/** Zoekt; null = een nodig model is er niet. */
export async function findDistractions(d: DocSession, what: { people: boolean; wires: boolean }, progress: (f: number) => void, signal: AbortSignal): Promise<{ found: Finding[]; view: Small } | null> {
  const clip = what.people ? await ensureModel('clipseg') : null, sam = clip ? await ensureModel('sam2-small') : null;
  const sky = what.wires ? await ensureModel('skyseg') : null;
  if ((what.people && !clip) || (what.wires && !sky)) return null;
  const found: Finding[] = [];
  let id = 0;
  if (sky) {
    const key = await prepareImage(d, (f) => progress(f * 0.2), signal);
    const r = (await d.api.engineCall('ai_wires', { key, model: sky }, new ArrayBuffer(0))).head as unknown as { wires: { width: number; points: [number, number][] }[] };
    stop(signal);
    for (const [i, w] of r.wires.entries()) {
      const xs = w.points.map((p) => p[0]), ys = w.points.map((p) => p[1]), q = w.width;
      found.push({ id: ++id, kind: 'wire', name: `Kabel ${i + 1}`, on: true, points: w.points, width: w.width, box: [Math.min(...xs) - q, Math.min(...ys) - q, Math.max(...xs) + q, Math.max(...ys) + q] });
    }
  }
  progress(0.35);
  if (clip) {
    const rough = header(await withImage(d, 'ai_text', { model: clip, prompt: 'person', threshold: 0.35, min_px: 12 }, (f) => progress(0.35 + f * 0.2), signal));
    stop(signal);
    const todo = rough.R.w ? blobs(rough.m, rough.R.w, rough.R.h, rough.R.x, rough.R.y, 12, 0.01) : [];
    const least = d.state.width * d.state.height * 0.0002;
    for (let i = 0, n = 0; i < todo.length && i < 16; i++) {
      const b = todo[i];
      progress(0.55 + (0.4 * i) / todo.length);
      if (b.area < least) continue;
      const one = await person(d, sam, b, rough, signal);
      stop(signal);
      const h = b.box[3] - b.box[1];
      // iemand die groot in beeld staat, is waarschijnlijk het onderwerp van de foto
      found.push({ id: ++id, kind: 'person', name: `Persoon ${++n}`, on: h < 0.45 * d.state.height, box: one.box, R: one.R, mask: one.m });
      if (one.rest) todo.push(...one.rest);
    }
  }
  const px = new Uint16Array(await d.compositePixels(undefined, signal));
  progress(1);
  return { found, view: shrinkRegion(px, wholeDoc(d.state), 760) };
}

/** Precieze omtrek van één persoon; `rest` = wat er van de vlek overblijft (nog iemand ernaast). */
async function person(d: DocSession, sam: string | null, b: Blob, rough: { R: Region; m: Uint16Array }, signal: AbortSignal): Promise<{ R: Region; m: Uint16Array; box: Finding['box']; rest?: Blob[] }> {
  const box = b.box, R = { x: box[0], y: box[1], w: box[2] - box[0], h: box[3] - box[1] };
  const m = new Uint16Array(R.w * R.h);
  for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) m[y * R.w + x] = rough.m[(y + R.y - rough.R.y) * rough.R.w + x + R.x - rough.R.x];
  if (!sam) return { R, m, box };
  const pad = Math.round(Math.max(R.w, R.h) * 0.04);
  try {
    const s = header(await withImage(d, 'ai_select', { model: sam, points: [[...b.point, 1]], box: [Math.max(0, box[0] - pad), Math.max(0, box[1] - pad), Math.min(d.state.width, box[2] + pad), Math.min(d.state.height, box[3] + pad)] }, undefined, signal));
    const fine = s.R.w ? blobs(s.m, s.R.w, s.R.h, s.R.x, s.R.y) : [];
    if (!fine.length || agreement(b, fine[0].box) < 0.2) return { R, m, box };
    const at = (x: number, y: number) => (x < s.R.x || y < s.R.y || x >= s.R.x + s.R.w || y >= s.R.y + s.R.h ? 0 : fromHalf(s.m[(y - s.R.y) * s.R.w + x - s.R.x]));
    // staat er nog iemand in dezelfde vlek?
    const left = Uint16Array.from(m);
    let n = 0;
    for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) if (fromHalf(left[y * R.w + x]) > 0.5) {
      if (x + R.x >= fine[0].box[0] - pad && x + R.x < fine[0].box[2] + pad && at(x + R.x, y + R.y) > 0.3) left[y * R.w + x] = 0;
      else n++;
    }
    const rest = n > 0.35 * b.area ? blobs(left, R.w, R.h, R.x, R.y, 2, 0.5).filter((q) => q.area > 0.25 * b.area && q.area < 0.8 * b.area) : [];
    return { R: s.R, m: Uint16Array.from(s.m), box: fine[0].box, rest };
  } catch (e) {
    stop(signal);
    console.warn('objectmodel mislukt, grove omtrek gebruikt:', e);
    return { R, m, box };
  }
}

/** Masker van een stuk kabel (van punt i tot j) in gebied R. */
function wireMask(f: Finding, from: number, to: number, R: Region): Float32Array {
  const m = new Float32Array(R.w * R.h), r = f.width! / 2 + 1, p = f.points!;
  for (let i = from; i < to; i++) {
    const [ax, ay] = p[i], [bx, by] = p[i + 1], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    const x0 = Math.max(R.x, Math.floor(Math.min(ax, bx) - r - 1)), x1 = Math.min(R.x + R.w, Math.ceil(Math.max(ax, bx) + r + 1));
    const y0 = Math.max(R.y, Math.floor(Math.min(ay, by) - r - 1)), y1 = Math.min(R.y + R.h, Math.ceil(Math.max(ay, by) + r + 1));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const t = Math.min(1, Math.max(0, ((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / l2)), q = Math.hypot(x + 0.5 - ax - t * dx, y + 0.5 - ay - t * dy);
      const i = (y - R.y) * R.w + x - R.x;
      m[i] = Math.max(m[i], Math.min(1, Math.max(0, r + 0.5 - q)));
    }
  }
  return m;
}

const inside = (f: Finding, R: Region) => {
  const m = new Uint16Array(R.w * R.h), s = f.R!;
  for (let y = Math.max(R.y, s.y); y < Math.min(R.y + R.h, s.y + s.h); y++) for (let x = Math.max(R.x, s.x); x < Math.min(R.x + R.w, s.x + s.w); x++) m[(y - R.y) * R.w + x - R.x] = f.mask![(y - s.y) * s.w + x - s.x];
  return m;
};

/** Laat de gekozen dingen verdwijnen, elk apart (zo blijft de rest scherp), op één nieuwe laag. */
export async function removeFindings(d: DocSession, list: Finding[], shadows: boolean, progress: (f: number) => void, signal: AbortSignal): Promise<boolean> {
  const lama = await ensureModel('lama');
  if (!lama) return false;
  await d.atomic('Storende dingen verwijderen', async () => {
    const st = d.history.current;
    const layer = newPixelLayer(d.nextName('Opgeruimd'));
    d.commit({ ...st, layers: [layer, ...st.layers], activeLayerId: layer.id, selectedIds: undefined, selection: null, editMask: false }, 'Storende dingen verwijderen');
    const jobs: (() => Promise<void>)[] = [];
    for (const f of [...list].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'person' ? -1 : 1))) {
      if (f.kind === 'person') {
        jobs.push(async () => {
          const b = { x: f.box[0], y: f.box[1], w: f.box[2] - f.box[0], h: f.box[3] - f.box[1] };
          if (shadows) {
            const a = await areaWithShadow(d, b, async (R) => inside(f, R), signal);
            return aiRemoveMask(d, lama, a.m, a.R, 'all', undefined, signal);
          }
          const g = Math.max(4, Math.round(Math.max(d.state.width, d.state.height) / 300)), R = cover(st, { x: b.x - 2 * g, y: b.y - 2 * g, w: b.w + 4 * g, h: b.h + 4 * g })!;
          const m = await d.api.engineOp('mask_grow', { w: R.w, h: R.h, radius: g }, inside(f, R).buffer as ArrayBuffer);
          return aiRemoveMask(d, lama, Float32Array.from(new Uint16Array(m), fromHalf), R, 'all', undefined, signal);
        });
      } else {
        // een lange kabel in stukken, zodat het model op (bijna) echte grootte kan kijken
        const p = f.points!, max = Math.max(420, st.width / 7);
        for (let i = 0; i < p.length - 1; ) {
          let j = i, len = 0;
          while (j < p.length - 1 && len < max) len += Math.hypot(p[j + 1][0] - p[j][0], p[j + 1][1] - p[j++][1]);
          const from = i, to = j;
          jobs.push(async () => {
            const xs = p.slice(from, to + 1).map((q) => q[0]), ys = p.slice(from, to + 1).map((q) => q[1]), w = f.width! + 4;
            const x = Math.min(...xs) - w, y = Math.min(...ys) - w;
            const R = cover(st, { x, y, w: Math.max(...xs) + w - x, h: Math.max(...ys) + w - y });
            if (R) await aiRemoveMask(d, lama, wireMask(f, from, to, R), R, 'all', undefined, signal);
          });
          i = j;
        }
      }
    }
    for (const [i, job] of jobs.entries()) {
      stop(signal);
      progress(i / jobs.length);
      await job();
    }
  });
  return true;
}

/** Maakt er een selectie van, om zelf verder te werken. */
export function selectFindings(d: DocSession, list: Finding[]) {
  const R = wholeDoc(d.state), all = new Float32Array(R.w * R.h);
  for (const f of list) {
    if (f.kind === 'wire') {
      const m = wireMask(f, 0, f.points!.length - 1, R);
      for (let i = 0; i < all.length; i++) if (m[i] > all[i]) all[i] = m[i];
    } else {
      const s = f.R!;
      for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
        const i = (y + s.y) * R.w + x + s.x;
        all[i] = Math.max(all[i], fromHalf(f.mask![y * s.w + x]));
      }
    }
  }
  const tiles = scatterMask(d, Uint16Array.from(all, toHalf), R);
  setSelection(d, { tiles: Object.fromEntries(Object.entries(tiles).filter(([, r]) => !(typeof r === 'object' && r.solid <= 0))) }, 'Storende dingen selecteren');
}
