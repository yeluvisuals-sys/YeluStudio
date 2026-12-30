// Randbewuste helderheidskaart voor de aanpassingen die naar hun omgeving kijken (lokale helderheid,
// nevel, schaduwen/hooglichten). Op een kleine versie van het beeld wordt een "guided filter" berekend
// (He, Sun, Tang 2010; eigen uitwerking): per plek a en b, zodat a × helderheid + b de gladde basis geeft.
// De videokaart past die toe op de volle resolutie, waardoor randen scherp blijven zonder lichtkransen.
export interface SmallImage {
  w: number;
  h: number;
  /** RGBA, rechte alfa, waarden zoals in de werkruimte */
  data: Float32Array;
}

export interface Guide {
  w: number;
  h: number;
  /** a en b om en om */
  ab: Float32Array;
  /** kleur van de nevel (alleen bij nevel) */
  air: [number, number, number];
}

const lum = (d: Float32Array, i: number) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
const c01 = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0);

/** Som over een vierkant van (2r+1)², randen afgekapt; in twee richtingen met lopende sommen. */
export function boxSum(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let s = 0;
    const o = y * w;
    for (let x = 0; x < Math.min(r, w); x++) s += src[o + x];
    for (let x = 0; x < w; x++) {
      if (x + r < w) s += src[o + x + r];
      if (x - r - 1 >= 0) s -= src[o + x - r - 1];
      tmp[o + x] = s;
    }
  }
  const col = new Float64Array(w);
  for (let y = 0; y < Math.min(r, h); y++) for (let x = 0; x < w; x++) col[x] += tmp[y * w + x];
  for (let y = 0; y < h; y++) {
    if (y + r < h) for (let x = 0; x < w; x++) col[x] += tmp[(y + r) * w + x];
    if (y - r - 1 >= 0) for (let x = 0; x < w; x++) col[x] -= tmp[(y - r - 1) * w + x];
    out.set(col, y * w);
  }
  return out;
}

/** Laagste waarde in de omgeving. */
function minFilter(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = Infinity;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.min(m, src[y * w + k]);
      tmp[y * w + x] = m;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = Infinity;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = Math.min(m, tmp[k * w + x]);
      out[y * w + x] = m;
    }
  return out;
}

/** Guided filter van `p` met `I` als leidraad; `wt` = gewicht (dekking), zodat doorzichtige delen niet meetellen. */
export function guided(I: Float32Array, p: Float32Array, wt: Float32Array, w: number, h: number, r: number, eps: number): Float32Array {
  const n = w * h;
  const mul = (f: (i: number) => number) => {
    const t = new Float32Array(n);
    for (let i = 0; i < n; i++) t[i] = f(i);
    return boxSum(t, w, h, r);
  };
  const W = boxSum(wt, w, h, r);
  const sI = mul((i) => I[i] * wt[i]);
  const sp = p === I ? sI : mul((i) => p[i] * wt[i]);
  const sII = mul((i) => I[i] * I[i] * wt[i]);
  const sIp = p === I ? sII : mul((i) => I[i] * p[i] * wt[i]);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (W[i] < 1e-3) continue;
    const mI = sI[i] / W[i];
    const mp = sp[i] / W[i];
    const v = Math.max(0, sII[i] / W[i] - mI * mI);
    a[i] = (sIp[i] / W[i] - mI * mp) / (v + eps);
    b[i] = mp - a[i] * mI;
  }
  const A = mul((i) => a[i] * wt[i]);
  const B = mul((i) => b[i] * wt[i]);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    if (W[i] < 1e-3) continue;
    out[i * 2] = A[i] / W[i];
    out[i * 2 + 1] = B[i] / W[i];
  }
  return out;
}

/** `radius` als deel van de lange zijde. `kind` nevel: de kaart geeft de hoeveelheid nevel (0..1). */
export function buildGuide(img: SmallImage, kind: 'luma' | 'haze', radius: number, eps: number): Guide {
  const { w, h, data } = img;
  const n = w * h;
  const I = new Float32Array(n);
  const wt = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    I[i] = c01(lum(data, i * 4));
    wt[i] = c01(data[i * 4 + 3]);
  }
  const r = Math.max(1, Math.round(radius * Math.max(w, h)));
  if (kind === 'luma') return { w, h, ab: guided(I, I, wt, w, h, r, eps), air: [1, 1, 1] };

  const patch = Math.max(1, Math.round(0.006 * Math.max(w, h)));
  const dark = (air: number[]) => {
    const d = new Float32Array(n);
    for (let i = 0; i < n; i++) d[i] = wt[i] < 0.01 ? 1 : c01(Math.min(data[i * 4] / air[0], data[i * 4 + 1] / air[1], data[i * 4 + 2] / air[2]));
    return minFilter(d, w, h, patch);
  };
  // nevelkleur: gemiddelde van de 0,5% plekken waar ook het donkerste kanaal nog licht is
  const d0 = dark([1, 1, 1]);
  const hist = new Uint32Array(1025);
  let total = 0;
  for (let i = 0; i < n; i++) if (wt[i] >= 0.01) { hist[Math.round(d0[i] * 1024)]++; total++; }
  let t = 1024;
  for (let s = 0; t > 0 && (s += hist[t]) < total * 0.005; t--);
  const s = [0, 0, 0];
  let c = 0;
  for (let i = 0; i < n; i++) {
    if (wt[i] < 0.01 || Math.round(d0[i] * 1024) < t) continue;
    for (let k = 0; k < 3; k++) s[k] += c01(data[i * 4 + k]);
    c++;
  }
  const air = s.map((v) => Math.min(1, Math.max(0.35, c ? v / c : 1))) as [number, number, number];
  return { w, h, ab: guided(I, dark(air), wt, w, h, r, eps), air };
}
