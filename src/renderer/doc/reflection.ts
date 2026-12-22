// Filter > Weerspiegeling in water: spiegelt wat boven een waterlijn staat naar beneden, als
// nieuwe laag met lichte rimpeling, vervaging, donkerder en een uitlopend masker.
import type { DocSession } from './session';
import { insertLayer, type PixelLayer } from '../../core/document';
import { compile } from '../gpu/compositor';
import { filteredLayer } from './filterOps';
import { scatterMask, type Region } from './region';
import { fromHalf, toHalf } from '../../core/half';

export interface ReflectParams {
  /** waterlijn als deel van de hoogte (0..1) */
  horizon: number;
  /** 0..1: hoeveel donkerder de weerspiegeling is */
  darken: number;
  /** vervaging in px */
  blur: number;
  /** golfjes: horizontale verschuiving in px */
  ripple: number;
}

export async function addReflection(d: DocSession, p: ReflectParams, progress: (f: number) => void, signal: AbortSignal) {
  const st = d.history.current;
  const W = st.width, H = st.height;
  const y0 = Math.max(1, Math.min(H - 1, Math.round(H * p.horizon)));
  const R: Region = { x: 0, y: 0, w: W, h: H };
  // wat je ziet (alle zichtbare lagen), zodat ook een nieuwe lucht meegespiegeld wordt
  const sub = { ...st, selection: null };
  await d.fx.ensure(sub.layers);
  const px = new Uint16Array(await d.compositor.readComposite(sub, compile(sub, { fx: d.fx }), undefined, signal));
  progress(0.3);
  const out = new Uint16Array(W * H * 4);
  const k = 1 - p.darken;
  const lut = new Uint16Array(65536);
  for (let i = 0; i < 65536; i++) lut[i] = toHalf(fromHalf(i) * k);
  for (let y = y0; y < H; y++) {
    const sy = 2 * y0 - y - 1;
    if (sy < 0) break;
    const dist = (y - y0) / Math.max(1, H - y0);
    const shift = Math.round(Math.sin(y * 0.35) * p.ripple * (0.3 + dist));
    for (let x = 0; x < W; x++) {
      const sx = Math.max(0, Math.min(W - 1, x + shift));
      const i = (sy * W + sx) * 4, o = (y * W + x) * 4;
      out[o] = lut[px[i]];
      out[o + 1] = lut[px[i + 1]];
      out[o + 2] = lut[px[i + 2]];
      out[o + 3] = px[i + 3];
    }
  }
  progress(0.5);
  let layer: PixelLayer = { ...d.pixelLayerFrom('Weerspiegeling', new Uint8Array(out.buffer), W, H, 0, 0), opacity: 0.85 };
  if (p.blur > 0.3) {
    const patch = await filteredLayer(d, layer, { filter: 'motionBlur', angle: 90, distance: p.blur } as never, 'Weerspiegeling', (f) => progress(0.5 + f * 0.35), signal);
    layer = { ...layer, ...patch };
  }
  // masker: vol aan de waterlijn, uitlopend naar onder
  const m = new Uint16Array(W * H);
  for (let y = y0; y < H; y++) {
    const v = toHalf(1 - 0.6 * ((y - y0) / Math.max(1, H - y0)));
    m.fill(v, y * W, (y + 1) * W);
  }
  layer = { ...layer, mask: { tiles: scatterMask(d, m, R), fill: 0, enabled: true } };
  const s2 = d.history.current;
  d.commit({ ...s2, layers: insertLayer(s2.layers, null, 0, layer), activeLayerId: layer.id, editMask: false }, 'Weerspiegeling');
  progress(1);
}
