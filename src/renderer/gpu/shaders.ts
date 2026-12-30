// WGSL-shaders. De mengformules volgen exact src/core/blend.ts.

export const FULLSCREEN_VS = /* wgsl */ `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}
`;

export const BLEND_WGSL = /* wgsl */ `
fn lum3(c: vec3f) -> f32 { return dot(c, vec3f(0.3, 0.59, 0.11)); }
fn clipColor(c: vec3f) -> vec3f {
  let l = lum3(c);
  let n = min(c.r, min(c.g, c.b));
  let x = max(c.r, max(c.g, c.b));
  var r = c;
  if (n < 0.0) { r = l + (r - l) * l / max(l - n, 1e-6); }
  if (x > 1.0) { r = l + (r - l) * (1.0 - l) / max(x - l, 1e-6); }
  return r;
}
fn setLum(c: vec3f, l: f32) -> vec3f { return clipColor(c + (l - lum3(c))); }
fn sat3(c: vec3f) -> f32 { return max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)); }
fn setSat(c: vec3f, s: f32) -> vec3f {
  let mx = max(c.r, max(c.g, c.b));
  let mn = min(c.r, min(c.g, c.b));
  if (mx - mn < 1e-6) { return vec3f(0.0); }
  return (c - mn) * s / (mx - mn);
}
fn burn(b: f32, s: f32) -> f32 {
  if (b >= 1.0) { return 1.0; }
  if (s <= 0.0) { return 0.0; }
  return 1.0 - min(1.0, (1.0 - b) / s);
}
fn dodge(b: f32, s: f32) -> f32 {
  if (b <= 0.0) { return 0.0; }
  if (s >= 1.0) { return 1.0; }
  return min(1.0, b / (1.0 - s));
}
fn screen1(b: f32, s: f32) -> f32 { return b + s - b * s; }
fn hardLight1(b: f32, s: f32) -> f32 { if (s <= 0.5) { return b * 2.0 * s; } return screen1(b, 2.0 * s - 1.0); }
fn sep(m: u32, b: f32, s: f32) -> f32 {
  switch (m) {
    case 2u: { return min(b, s); }
    case 3u: { return b * s; }
    case 4u: { return burn(b, s); }
    case 5u: { return max(0.0, b + s - 1.0); }
    case 7u: { return max(b, s); }
    case 8u: { return screen1(b, s); }
    case 9u: { return dodge(b, s); }
    case 10u: { return min(1.0, b + s); }
    case 12u: { return hardLight1(s, b); }
    case 13u: {
      if (s <= 0.5) { return b - (1.0 - 2.0 * s) * b * (1.0 - b); }
      var d = sqrt(b);
      if (b <= 0.25) { d = ((16.0 * b - 12.0) * b + 4.0) * b; }
      return b + (2.0 * s - 1.0) * (d - b);
    }
    case 14u: { return hardLight1(b, s); }
    case 15u: { if (s <= 0.5) { return burn(b, 2.0 * s); } return dodge(b, 2.0 * s - 1.0); }
    case 16u: { return clamp(b + 2.0 * s - 1.0, 0.0, 1.0); }
    case 17u: { if (s <= 0.5) { return min(b, 2.0 * s); } return max(b, 2.0 * s - 1.0); }
    case 18u: { if (b + s >= 1.0) { return 1.0; } return 0.0; }
    case 19u: { return abs(b - s); }
    case 20u: { return b + s - 2.0 * b * s; }
    case 21u: { return max(0.0, b - s); }
    case 22u: { if (s <= 0.0) { if (b > 0.0) { return 1.0; } return 0.0; } return min(1.0, b / s); }
    default: { return s; }
  }
}
fn blendColor(m: u32, cb: vec3f, cs: vec3f) -> vec3f {
  if (m <= 1u) { return cs; }
  let b = clamp(cb, vec3f(0.0), vec3f(1.0));
  let s = clamp(cs, vec3f(0.0), vec3f(1.0));
  switch (m) {
    case 6u: { if (lum3(s) < lum3(b)) { return s; } return b; }
    case 11u: { if (lum3(s) > lum3(b)) { return s; } return b; }
    case 23u: { return setLum(setSat(s, sat3(b)), lum3(b)); }
    case 24u: { return setLum(setSat(b, sat3(s)), lum3(b)); }
    case 25u: { return setLum(s, lum3(b)); }
    case 26u: { return setLum(b, lum3(s)); }
    default: { return vec3f(sep(m, b.r, s.r), sep(m, b.g, s.g), sep(m, b.b, s.b)); }
  }
}
// Bron (cs, as) over achtergrond (cb, ab), niet-voorvermenigvuldigd.
fn compositeOver(m: u32, cb: vec3f, ab: f32, cs: vec3f, as_: f32) -> vec4f {
  let ao = as_ + ab * (1.0 - as_);
  if (ao <= 0.0) { return vec4f(0.0); }
  let bl = blendColor(m, cb, cs);
  let mixed = (1.0 - ab) * cs + ab * bl;
  return vec4f((as_ * mixed + ab * cb * (1.0 - as_)) / ao, ao);
}
fn hash2(p: vec2u) -> f32 {
  var h = p.x * 1664525u + p.y * 1013904223u;
  h = h ^ (h >> 16u); h = h * 2246822519u; h = h ^ (h >> 13u); h = h * 3266489917u; h = h ^ (h >> 16u);
  return f32(h & 0xffffffu) / 16777216.0;
}
`;

/** Dichtheid van de maskers, vectormasker en overvloeien op helderheid; na de bindingen en `u` te gebruiken. */
const EXTRA_WGSL = /* wgsl */ `
fn maskOf(m: f32, p: vec2i) -> f32 {
  var v = u.ex.y;
  if (v < 0.0) { v = textureLoad(vmsk, p, i32(u.maskLevel)).r; }
  return clamp(1.0 - u.ex.x * (1.0 - m), 0.0, 1.0) * clamp(1.0 - u.ex.z * (1.0 - v), 0.0, 1.0);
}
fn range4(r: vec4f, v0: f32) -> f32 {
  let v = clamp(v0, 0.0, 1.0);
  if (v < r.x || v > r.w) { return 0.0; }
  var lo = 1.0;
  if (v < r.y) { lo = (v - r.x) / (r.y - r.x); }
  var hi = 1.0;
  if (v > r.z) { hi = (r.w - v) / (r.w - r.z); }
  return min(lo, hi);
}
fn blendIf(s: vec3f, b: vec3f) -> f32 {
  if (u.ex.w < 0.5) { return 1.0; }
  let a = range4(u.bi[0], lum3(s)) * range4(u.bi[2], s.r) * range4(u.bi[4], s.g) * range4(u.bi[6], s.b);
  return a * range4(u.bi[1], lum3(b)) * range4(u.bi[3], b.r) * range4(u.bi[5], b.g) * range4(u.bi[7], b.b);
}
`;

// Eén compositiestap voor één tegel. op: 0 = laag, 1 = geknipte laag, 2 = groep samenvoegen,
// 3 = doorlaat-groep mengen, 4 = masker als grijswaarden tonen.
export const COMPOSITE_WGSL = /* wgsl */ `
struct U {
  op: u32, mode: u32, srcLevel: u32, maskLevel: u32,
  hasSrc: u32, hasMask: u32, tileX: u32, tileY: u32,
  srcSolid: vec4f,
  opacity: f32, maskSolid: f32, lodScale: f32, _p: f32,
  ex: vec4f, // dichtheid masker, effen vectormasker (of -1 = textuur), dichtheid vectormasker, overvloeien op helderheid
  bi: array<vec4f, 8>,
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var acc: texture_2d<f32>;
@group(0) @binding(2) var src: texture_2d<f32>;
@group(0) @binding(3) var msk: texture_2d<f32>;
@group(0) @binding(4) var below: texture_2d<f32>;
@group(0) @binding(5) var vmsk: texture_2d<f32>;
${BLEND_WGSL}${EXTRA_WGSL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  let b = textureLoad(acc, p, 0);
  var s = u.srcSolid;
  if (u.hasSrc == 1u && u.srcLevel < 256u) { s = textureLoad(src, p, i32(u.srcLevel)); }
  else if (u.hasSrc == 1u) {
    // een verkleinde voorbeeldtegel terwijl er verder ingezoomd is: vloeiend vergroten
    let n = vec2i(textureDimensions(src, 0)) - 1;
    let q = (vec2f(p) + 0.5) / f32(1u << (u.srcLevel - 256u)) - 0.5;
    let i = vec2i(floor(q)); let f = fract(q);
    s = mix(mix(textureLoad(src, clamp(i, vec2i(0), n), 0), textureLoad(src, clamp(i + vec2i(1, 0), vec2i(0), n), 0), f.x),
            mix(textureLoad(src, clamp(i + vec2i(0, 1), vec2i(0), n), 0), textureLoad(src, clamp(i + vec2i(1, 1), vec2i(0), n), 0), f.x), f.y);
  }
  var m = u.maskSolid;
  if (u.hasMask == 1u) { m = textureLoad(msk, p, i32(u.maskLevel)).r; }
  let k = clamp(u.opacity * maskOf(m, p), 0.0, 1.0);
  if (u.op == 4u) { return vec4f(vec3f(m), 1.0); }
  if (u.op == 3u) {
    // doorlaat-groep: mengen tussen de achtergrond van voor de groep en het resultaat erna
    let lo = textureLoad(below, p, 0);
    let pa = mix(lo.a, b.a, k);
    if (pa <= 0.0) { return vec4f(0.0); }
    return vec4f(mix(lo.rgb * lo.a, b.rgb * b.a, k) / pa, pa);
  }
  if (u.op == 2u) {
    // groep samenvoegen: acc = achtergrond, src = groepsresultaat
    let base = textureLoad(below, p, 0);
    return compositeOver(u.mode, base.rgb, base.a, b.rgb, b.a * k * blendIf(b.rgb, base.rgb));
  }
  var as_ = s.a * k * blendIf(s.rgb, b.rgb);
  if (u.mode == 1u) {
    let g = vec2u(u.tileX * 512u + u32(f32(p.x) * u.lodScale), u.tileY * 512u + u32(f32(p.y) * u.lodScale));
    if (hash2(g) < as_) { as_ = 1.0; } else { as_ = 0.0; }
  }
  if (u.op == 1u) {
    // geknipte laag: alfa van de basis blijft behouden
    if (b.a <= 0.0) { return b; }
    let bl = blendColor(u.mode, b.rgb, s.rgb);
    return vec4f(mix(b.rgb, bl, as_), b.a);
  }
  return compositeOver(u.mode, b.rgb, b.a, s.rgb, as_);
}
`;

export const COPY_WGSL = /* wgsl */ `
@group(0) @binding(0) var t: texture_2d<f32>;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return textureLoad(t, vec2i(pos.xy), 0);
}
`;

// Mipmaps: gemiddelde van 2x2, voor kleur met voorvermenigvuldigde alfa (geen donkere randen).
export const MIP_WGSL = /* wgsl */ `
struct M { premul: u32, _a: u32, _b: u32, _c: u32 };
@group(0) @binding(0) var t: texture_2d<f32>;
@group(0) @binding(1) var<uniform> m: M;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy) * 2;
  var a = textureLoad(t, p, 0); var b = textureLoad(t, p + vec2i(1, 0), 0);
  var c = textureLoad(t, p + vec2i(0, 1), 0); var d = textureLoad(t, p + vec2i(1, 1), 0);
  if (m.premul == 1u) {
    let s = vec4f(a.rgb * a.a + b.rgb * b.a + c.rgb * c.a + d.rgb * d.a, a.a + b.a + c.a + d.a) * 0.25;
    if (s.a <= 0.0) { return vec4f(0.0); }
    return vec4f(s.rgb / s.a, s.a);
  }
  return (a + b + c + d) * 0.25;
}
`;

// Weergave: tegels tekenen met de weergavetransformatie en kleuromzetting naar het scherm.
export const DISPLAY_WGSL = /* wgsl */ `
struct V {
  m0: vec4f, m1: vec4f,          // documentpixels -> clipruimte (2x3 affiene matrix)
  conv0: vec4f, conv1: vec4f, conv2: vec4f, // lineaire werkruimte -> lineaire uitvoerruimte
  inTrc: vec4f,                  // x = soort (0 sRGB, 1 gamma, 2 ROMM), y = gamma, z = 1: clipping tonen
  outTrc: vec4f,
  checker: vec4f,                // x = grootte in schermpixels, y = licht, z = donker, w = 1 = geen dambord
};
struct T { rect: vec4f };        // x, y, breedte, hoogte in documentpixels (afgekapt tot de documentrand)
@group(0) @binding(0) var<uniform> v: V;
@group(0) @binding(1) var samp: sampler;
@group(1) @binding(0) var<uniform> t: T;
@group(1) @binding(1) var tex: texture_2d<f32>;
struct O { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> O {
  let c = array<vec2f, 6>(vec2f(0,0), vec2f(1,0), vec2f(0,1), vec2f(0,1), vec2f(1,0), vec2f(1,1));
  let q = c[i];
  let d = t.rect.xy + q * t.rect.zw;
  var o: O;
  o.pos = vec4f(v.m0.x * d.x + v.m0.y * d.y + v.m0.z, v.m1.x * d.x + v.m1.y * d.y + v.m1.z, 0.0, 1.0);
  o.uv = q * t.rect.zw / 512.0;
  return o;
}
fn decodeTrc(k: vec4f, x: f32) -> f32 {
  let a = abs(x); let s = sign(x);
  if (k.x < 0.5) { if (a <= 0.04045) { return s * a / 12.92; } return s * pow((a + 0.055) / 1.055, 2.4); }
  if (k.x < 1.5) { return s * pow(a, k.y); }
  if (a < 1.0 / 32.0) { return s * a / 16.0; }
  return s * pow(a, 1.8);
}
fn encodeTrc(k: vec4f, x: f32) -> f32 {
  let a = max(x, 0.0);
  if (k.x < 0.5) { if (a <= 0.0031308) { return a * 12.92; } return 1.055 * pow(a, 1.0 / 2.4) - 0.055; }
  if (k.x < 1.5) { return pow(a, 1.0 / k.y); }
  if (a < 1.0 / 512.0) { return a * 16.0; }
  return pow(a, 1.0 / 1.8);
}
@fragment fn fs(i: O) -> @location(0) vec4f {
  let c = textureSample(tex, samp, i.uv);
  let lin = vec3f(decodeTrc(v.inTrc, c.r), decodeTrc(v.inTrc, c.g), decodeTrc(v.inTrc, c.b));
  let o = vec3f(dot(v.conv0.xyz, lin), dot(v.conv1.xyz, lin), dot(v.conv2.xyz, lin));
  var enc = clamp(vec3f(encodeTrc(v.outTrc, o.r), encodeTrc(v.outTrc, o.g), encodeTrc(v.outTrc, o.b)), vec3f(0.0), vec3f(1.0));
  if (v.inTrc.w > 0.5) {
    // één kanaal bekijken, als grijs (zoals de waarden in het document staan)
    var g = c.r;
    if (v.inTrc.w > 2.5) { g = c.b; } else if (v.inTrc.w > 1.5) { g = c.g; }
    enc = vec3f(clamp(g, 0.0, 1.0));
  }
  if (v.inTrc.z > 0.5 && c.a > 0.5) {
    // clippingwaarschuwing: uitgebeten hooglichten rood, dichtgelopen schaduwen blauw
    if (max(c.r, max(c.g, c.b)) >= 0.998) { enc = vec3f(1.0, 0.12, 0.12); }
    else if (min(c.r, min(c.g, c.b)) <= 0.002) { enc = vec3f(0.15, 0.4, 1.0); }
  }
  var bg = v.checker.y;
  if (v.checker.w < 0.5) {
    let cell = vec2i(floor(i.pos.xy / v.checker.x));
    if (((cell.x + cell.y) & 1) == 1) { bg = v.checker.z; }
  } else { bg = 1.0; }
  let a = clamp(c.a, 0.0, 1.0);
  return vec4f(mix(vec3f(bg), enc, a), 1.0);
}
`;

// Penseel: zachte ronde stempels in een streekbuffer (r16float), opgeteld als "over".
export const DAB_WGSL = /* wgsl */ `
struct S { size: vec2f, tip: vec2f }; // tip: afmetingen van de penseelpunt (0 = rond)
@group(0) @binding(0) var<uniform> s: S;
@group(0) @binding(1) var tipTex: texture_2d<f32>;
@group(0) @binding(2) var tipSmp: sampler;
// shape: hoek, rondheid, spiegeling (1 = horizontaal, 2 = verticaal, 3 = allebei)
struct I { @location(0) center: vec2f, @location(1) radius: f32, @location(2) hardness: f32, @location(3) flow: f32, @location(4) shape: vec3f };
struct O { @builtin(position) pos: vec4f, @location(0) local: vec2f, @location(1) hf: vec2f, @location(2) @interpolate(flat) lod: f32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, d: I) -> O {
  let c = array<vec2f, 6>(vec2f(-1,-1), vec2f(1,-1), vec2f(-1,1), vec2f(-1,1), vec2f(1,-1), vec2f(1,1));
  var half = vec2f(max(d.radius, 0.5));
  if (s.tip.x > 0.0) { half = half * s.tip / max(s.tip.x, s.tip.y); }
  half.y = max(half.y * d.shape.y, 0.35);
  let q = c[vi] * (vec2f(d.radius, half.y * d.radius / max(d.radius, 0.5)) + 1.0);
  let q2 = c[vi] * (half + 1.0);
  var off = select(q2, q, s.tip.x == 0.0);
  var o: O;
  o.local = off / half;
  let ca = cos(d.shape.x); let sa = sin(d.shape.x);
  off = vec2f(off.x * ca - off.y * sa, off.x * sa + off.y * ca);
  let p = d.center + off;
  o.pos = vec4f(p.x / s.size.x * 2.0 - 1.0, 1.0 - p.y / s.size.y * 2.0, 0.0, 1.0);
  let f = u32(d.shape.z);
  if ((f & 1u) != 0u) { o.local.x = -o.local.x; }
  if ((f & 2u) != 0u) { o.local.y = -o.local.y; }
  o.hf = vec2f(d.hardness, d.flow);
  o.lod = max(0.0, log2(max(s.tip.x, s.tip.y) / max(2.0 * d.radius, 1.0)));
  return o;
}
@fragment fn fs(i: O) -> @location(0) vec4f {
  if (s.tip.x > 0.0) {
    if (abs(i.local.x) > 1.0 || abs(i.local.y) > 1.0) { return vec4f(0.0, 0.0, 0.0, 1.0); }
    var t = textureSampleLevel(tipTex, tipSmp, i.local * 0.5 + 0.5, i.lod).r;
    if (i.hf.x > 1.5) { t = step(0.5, t); }
    return vec4f(t * i.hf.y, 0.0, 0.0, 1.0);
  }
  let dist = length(i.local);
  if (i.hf.x > 1.5) {
    // potlood: harde rand zonder vloeiende overgang (pixel in of uit)
    if (dist > 1.0) { return vec4f(0.0, 0.0, 0.0, 1.0); }
    return vec4f(i.hf.y, 0.0, 0.0, 1.0);
  }
  let h = clamp(i.hf.x, 0.0, 0.999);
  // harde kern tot h, daarna een zachte (smoothstep) afloop tot de rand
  var a = 1.0 - smoothstep(h, 1.0, dist);
  if (dist > 1.0) { a = 0.0; }
  return vec4f(a * i.hf.y, 0.0, 0.0, 1.0);
}
`;

// Streekbuffer toepassen op een tegel: verven, gummen of maskerwaarde zetten.
export const APPLY_WGSL = /* wgsl */ `
struct A { color: vec4f, mode: u32, hasOrig: u32, opacity: f32, hasSel: u32, solid: vec4f, selSolid: f32, exposure: f32, range: f32, tol: f32, sample: vec4f, protect: vec4f, lockAlpha: f32, wet: f32, texK: f32, texDepth: f32, texOrg: vec2f, texMode: f32, texLod: f32 };
${BLEND_WGSL}
// hoe sterk een pixel op de bemonsterde kleur lijkt (1 = gelijk, 0 = buiten de tolerantie)
fn likeness(c: vec3f, smp: vec3f, tol: f32) -> f32 {
  let d = max(abs(c.r - smp.r), max(abs(c.g - smp.g), abs(c.b - smp.b)));
  return 1.0 - smoothstep(tol * 0.7, tol + 1e-4, d);
}
@group(0) @binding(0) var<uniform> a: A;
@group(0) @binding(1) var orig: texture_2d<f32>;
@group(0) @binding(2) var stroke: texture_2d<f32>;
@group(0) @binding(3) var sel: texture_2d<f32>;
@group(0) @binding(4) var src: texture_2d<f32>; // kloonbron, al verschoven naar deze tegel
@group(0) @binding(5) var grain: texture_2d<f32>; // textuur van het penseel
@group(0) @binding(6) var rep: sampler;
// streek met de textuur van het penseel en de aquarelrand erin verwerkt
fn strokeAt(p: vec2i) -> f32 {
  var k = clamp(textureLoad(stroke, p, 0).r, 0.0, 1.0);
  if (a.wet > 0.5) { k = min(k * 1.6, 1.0) * (1.0 - 0.55 * smoothstep(0.55, 1.0, k)); }
  if (a.texMode > 0.5) {
    let uv = (vec2f(p) + 0.5 + a.texOrg) * a.texK / vec2f(textureDimensions(grain, 0));
    var t = textureSampleLevel(grain, rep, uv, a.texLod).r;
    if (a.texMode > 2.5) { t = 1.0 - t; }
    let m = i32(a.texMode + 0.5) % 2;
    if (m == 1) { k = k * mix(1.0, t, a.texDepth); } else { k = max(0.0, k - (1.0 - t) * a.texDepth); }
  }
  return k;
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  var o = a.solid;
  if (a.hasOrig == 1u) { o = textureLoad(orig, p, 0); }
  var sv = a.selSolid;
  if (a.hasSel == 1u) { sv = textureLoad(sel, p, 0).r; }
  var k = strokeAt(p) * a.opacity * clamp(sv, 0.0, 1.0);
  let bm = u32(a.range + 0.5); // overvloeimodus, alleen bij verven en klonen
  let lockA = a.lockAlpha > 0.5;
  if (a.mode == 0u && bm > 0u) {
    if (bm == 1u) { k = select(0.0, 1.0, hash2(vec2u(p)) < k); }
    if (lockA) { return vec4f(mix(o.rgb, blendColor(bm, o.rgb, a.color.rgb), k), o.a); }
    return compositeOver(bm, o.rgb, o.a, a.color.rgb, k);
  }
  if (a.mode == 0u) { // verven
    if (lockA) { return vec4f(mix(o.rgb, a.color.rgb, k), o.a); }
    let ao = k + o.a * (1.0 - k);
    if (ao <= 0.0) { return vec4f(0.0); }
    return vec4f((a.color.rgb * k + o.rgb * o.a * (1.0 - k)) / ao, ao);
  }
  if (a.mode == 1u) { // gummen
    return vec4f(o.rgb, o.a * (1.0 - k));
  }
  if (a.mode == 3u) { // masker omkeren
    return vec4f(1.0 - o.r, 0.0, 0.0, 1.0);
  }
  if (a.mode == 4u) { // klonen: bronpixel "normaal" erover
    let s = textureLoad(src, p, 0);
    var ks = k * s.a;
    if (bm == 1u) { ks = select(0.0, 1.0, hash2(vec2u(p)) < ks); }
    if (bm > 0u) {
      if (lockA) { return vec4f(mix(o.rgb, blendColor(bm, o.rgb, s.rgb), ks), o.a); }
      return compositeOver(bm, o.rgb, o.a, s.rgb, ks);
    }
    if (lockA) { return vec4f(mix(o.rgb, s.rgb, ks), o.a); }
    let ao = ks + o.a * (1.0 - ks);
    if (ao <= 0.0) { return vec4f(0.0); }
    return vec4f((s.rgb * ks + o.rgb * o.a * (1.0 - ks)) / ao, ao);
  }
  if (a.mode == 5u || a.mode == 6u) { // tegenhouden (lichter) / doordrukken (donkerder)
    let l = clamp(dot(o.rgb, vec3f(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    var w = 1.0 - abs(2.0 * l - 1.0);                 // middentonen
    if (a.range < 0.5) { w = (1.0 - l) * (1.0 - l); }  // schaduwen
    if (a.range > 1.5) { w = l * l; }                  // hooglichten
    var f = exp2(k * a.exposure * w);
    if (a.mode == 6u) { f = 1.0 / f; }
    // alle kanalen even sterk: kleurtoon blijft gelijk
    return vec4f(o.rgb * f, o.a);
  }
  if (a.mode == 7u) { // spons: verzadiging erbij (range 1) of eraf (range 0)
    let c = clamp(o.rgb, vec3f(0.0), vec3f(1.0));
    let l = lum3(c);
    var f = 1.0 - k * a.exposure;
    if (a.range > 0.5) { f = 1.0 + k * a.exposure * 1.5; }
    return vec4f(clipColor(l + (c - l) * f), o.a);
  }
  if (a.mode == 8u) { // kleur vervangen: kleur(toon) van de voorgrondkleur, licht van het origineel
    let c = clamp(o.rgb, vec3f(0.0), vec3f(1.0));
    let w = k * likeness(c, a.sample.rgb, a.tol);
    var r = setLum(a.color.rgb, lum3(c));                                   // kleur
    if (a.range > 0.5 && a.range < 1.5) { r = setLum(setSat(a.color.rgb, sat3(c)), lum3(c)); } // kleurtoon
    if (a.range > 1.5 && a.range < 2.5) { r = setLum(setSat(c, sat3(a.color.rgb)), lum3(c)); } // verzadiging
    if (a.range > 2.5) { r = setLum(c, lum3(a.color.rgb)); }                // lichtsterkte
    return vec4f(mix(o.rgb, r, w), o.a);
  }
  if (a.mode == 9u) { // achtergrondgum: alleen pixels die op de bemonsterde kleur lijken
    let c = clamp(o.rgb, vec3f(0.0), vec3f(1.0));
    var w = k * likeness(c, a.sample.rgb, a.tol);
    if (a.protect.a > 0.5) { w = w * (1.0 - likeness(c, a.protect.rgb, 0.06)); }
    return vec4f(o.rgb, o.a * (1.0 - w));
  }
  // masker: grijswaarde
  return vec4f(mix(o.r, a.color.r, k), 0.0, 0.0, 1.0);
}
`;

// Aanpassingslaag: de kleur eronder door een 3D-opzoektabel of een eigen formule, gemengd met
// dekking × masker en de overvloeimodus van de laag. De doorzichtigheid eronder blijft gelijk,
// behalve bij vullagen: die dekken ook doorzichtige delen. De nummers van `kind` staan in ADJUST_KIND.
export const ADJUST_DECL = /* wgsl */ `
struct U {
  mode: u32, hasMask: u32, maskLevel: u32, kind: u32,
  opacity: f32, maskSolid: f32, lutN: f32, lodScale: f32,
  origin: vec4f, // tegeloorsprong en documentmaat
  p0: vec4f, p1: vec4f, p2: vec4f,
  ex: vec4f, bi: array<vec4f, 8>,
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var acc: texture_2d<f32>;
@group(0) @binding(2) var msk: texture_2d<f32>;
@group(0) @binding(3) var lut: texture_3d<f32>;
@group(0) @binding(4) var smp: sampler;
@group(0) @binding(5) var aux: texture_2d<f32>;
@group(0) @binding(6) var vmsk: texture_2d<f32>;
${BLEND_WGSL}${EXTRA_WGSL}
`;
export const ADJUST_BEGIN = /* wgsl */ `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  let b = textureLoad(acc, p, 0);
  var m = u.maskSolid;
  if (u.hasMask == 1u) { m = textureLoad(msk, p, i32(u.maskLevel)).r; }
  let k = clamp(u.opacity * maskOf(m, p), 0.0, 1.0);
  let c = clamp(b.rgb, vec3f(0.0), vec3f(1.0));
  var mode = u.mode;
  if (mode == 1u) { mode = 0u; }
`;

/** Alleen de opzoektabel: de meeste aanpassingen, dus zo kort mogelijk. */
export const ADJUST_LUT_WGSL = /* wgsl */ `${ADJUST_DECL}${ADJUST_BEGIN}
  let adj = textureSampleLevel(lut, smp, c * ((u.lutN - 1.0) / u.lutN) + vec3f(0.5 / u.lutN), 0.0).rgb;
  return vec4f(mix(b.rgb, blendColor(mode, b.rgb, adj), k * blendIf(adj, b.rgb)), b.a);
}
`;

/** De aanpassingen met een eigen formule en de vullagen. */
export const ADJUST_WGSL = /* wgsl */ `${ADJUST_DECL}
fn lumY(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
// kleur naar helderheid l, binnen 0..1 zonder de tint te verliezen
fn toLum(c: vec3f, l: f32) -> vec3f {
  var r = c + (l - lumY(c));
  let n = min(r.r, min(r.g, r.b));
  let x = max(r.r, max(r.g, r.b));
  if (n < 0.0) { r = l + (r - l) * l / max(l - n, 1e-6); }
  if (x > 1.0) { r = l + (r - l) * (1.0 - l) / max(x - l, 1e-6); }
  return r;
}
fn ramp(t: f32) -> vec4f {
  let n = f32(textureDimensions(aux).x);
  return textureSampleLevel(aux, smp, vec2f((clamp(t, 0.0, 1.0) * (n - 1.0) + 0.5) / n, 0.5), 0.0);
}
fn dither(q: vec2f) -> f32 { return (hash2(vec2u(q) + vec2u(17u, 5u)) - 0.5) / 255.0; }
// herhaalbare ruis op documentpunten, gemiddeld 0
fn vnoise(q: vec2f, seed: u32) -> f32 {
  let i = floor(q);
  let f = q - i;
  let s = f * f * (3.0 - 2.0 * f);
  let c = vec2u(vec2i(i) + vec2i(4096)) + vec2u(seed * 7919u, seed * 104729u);
  let a = mix(hash2(c), hash2(c + vec2u(1u, 0u)), s.x);
  let b = mix(hash2(c + vec2u(0u, 1u)), hash2(c + vec2u(1u, 1u)), s.x);
  return mix(a, b, s.y) - 0.5;
}
fn grainAt(q: vec2f, size: f32, rough: f32, seed: u32) -> f32 {
  // ver uitgezoomd middelt korrel uit, net als bij verkleinen
  let fine = vnoise(q / (size * 0.5), seed + 1u) * min(1.0, size * 0.5 / u.lodScale);
  let base = vnoise(q / size, seed) * min(1.0, size / u.lodScale);
  let coarse = vnoise(q / (size * 2.3), seed + 2u) * min(1.0, size * 2.3 / u.lodScale);
  return base * 0.9 + mix(fine * 0.45, fine * 0.7 + coarse * 0.9, rough);
}
fn fillGrad(q: vec2f) -> vec4f {
  // p0: soort, richting x/y, lengte; p1: midden x/y, ruis
  let r = q - u.p1.xy;
  let d = u.p0.yz;
  let len = max(u.p0.w, 1e-3);
  var t = 0.0;
  switch (u32(u.p0.x)) {
    case 0u: { t = dot(r, d) / len + 0.5; }
    case 1u: { t = length(r) / (len * 0.5); }
    case 2u: { t = fract((atan2(r.y, r.x) - atan2(d.y, d.x)) / 6.2831853 + 2.0); }
    case 3u: { t = abs(dot(r, d)) / (len * 0.5); }
    default: { t = (abs(dot(r, d)) + abs(dot(r, vec2f(-d.y, d.x)))) / (len * 0.5); }
  }
  var c = ramp(t);
  if (u.p1.z > 0.5) { c = vec4f(c.rgb + dither(q), c.a); }
  return c;
}
${ADJUST_BEGIN}
  let q = u.origin.xy + pos.xy * u.lodScale; // plaats in het document
  if (u.kind >= 10u) { // vullagen
    var f = u.p0;
    if (u.kind == 11u) { f = fillGrad(q); }
    if (u.kind == 12u) { // patroon: p0 = cos/sin gedeeld door de schaal, mipniveau
      let r = q - u.origin.zw * 0.5;
      let uv = vec2f(r.x * u.p0.x + r.y * u.p0.y, -r.x * u.p0.y + r.y * u.p0.x) / vec2f(textureDimensions(aux));
      f = textureSampleLevel(aux, smp, uv, u.p0.z);
      if (f.a > 0.0) { f = vec4f(f.rgb / f.a, f.a); }
    }
    let a = clamp(f.a, 0.0, 1.0) * k * blendIf(f.rgb, b.rgb);
    if (u.p2.x > 0.5) { return vec4f(mix(b.rgb, blendColor(mode, b.rgb, f.rgb), a), b.a); } // uitgeknipt
    return compositeOver(mode, b.rgb, b.a, f.rgb, a);
  }

  var adj = c;
  var w = 1.0;
  let y = lumY(c);
  switch (u.kind) {
    case 1u: { // posteriseren
      adj = clamp(floor(c * u.p0.x) / (u.p0.x - 1.0), vec3f(0.0), vec3f(1.0));
    }
    case 2u: { adj = vec3f(step(u.p0.x, y)); } // drempel
    case 3u: { // verlooptoewijzing
      let g = ramp(y);
      adj = g.rgb;
      w = g.a;
      if (u.p0.x > 0.5) { adj += dither(q); }
    }
    case 7u: { // korrel: p0 = sterkte, grootte, ruwheid, kleur
      let s = u.p0.x * (0.35 + 0.65 * (1.0 - pow(abs(2.0 * y - 1.0), 2.5)));
      let g = grainAt(q, u.p0.y, u.p0.z, 1u);
      if (u.p0.w > 0.5) {
        adj = clamp(c + s * (vec3f(g) * 0.5 + 0.8 * vec3f(grainAt(q, u.p0.y, u.p0.z, 11u), grainAt(q, u.p0.y, u.p0.z, 23u), grainAt(q, u.p0.y, u.p0.z, 37u))), vec3f(0.0), vec3f(1.0));
      } else { adj = toLum(c, clamp(y + s * g, 0.0, 1.0)); }
    }
    default: {
      // omgevingskaart: gladde basis (of hoeveelheid nevel) op deze plek
      let ab = textureSampleLevel(aux, smp, q / u.p2.xy, 0.0).rg;
      let base = clamp(ab.r * y + ab.g, 0.0, 1.0);
      if (u.kind == 4u) { // lokale helderheid
        let mid = 1.0 - pow(abs(2.0 * base - 1.0), 3.0);
        adj = toLum(c, clamp(y + (y - base) * u.p0.x * mix(0.35, 1.0, mid), 0.0, 1.0));
      }
      if (u.kind == 5u) { // nevel: p1 = kleur van de nevel
        if (u.p0.x >= 0.0) {
          let t = max(1.0 - 0.95 * u.p0.x * base, 0.12);
          adj = clamp((c - u.p1.rgb) / t + u.p1.rgb, vec3f(0.0), vec3f(1.0));
        } else { adj = mix(c, u.p1.rgb, -u.p0.x * (0.25 + 0.6 * base)); }
      }
      if (u.kind == 6u) { // schaduwen/hooglichten: p0 = schaduwen, bereik, hooglichten, bereik; p1 = kleur, middentonen
        let ws = 1.0 - smoothstep(0.0, max(u.p0.y, 1e-3), base);
        let wh = smoothstep(min(1.0 - u.p0.w, 0.999), 1.0, base);
        var t = pow(max(base, 1e-4), 1.0 / (1.0 + 1.6 * u.p0.x * ws));
        t = 1.0 - pow(max(1.0 - t, 1e-4), 1.0 / (1.0 + 1.6 * u.p0.z * wh));
        // de structuur verhuist mee met de basis
        var l = t + (y - base) * mix(1.0, clamp(t / max(base, 0.02), 0.5, 2.5), ws);
        let mz = l - 0.5;
        l = l + mz * u.p1.y * (1.0 - smoothstep(0.0, 0.5, abs(mz)));
        let ly = clamp(l, 0.0, 1.0);
        // verhouding houdt de kleur levendig waar het lichter wordt
        let ratio = clamp(ly / max(y, 1e-3), 0.0, 6.0);
        let sat = 1.0 + u.p1.x * clamp(abs(ly - y) * 3.0, 0.0, 1.0);
        let col = mix(c + (ly - y), c * ratio, 0.6);
        adj = toLum(lumY(col) + (col - lumY(col)) * sat, ly);
      }
    }
  }
  let bl = blendColor(mode, b.rgb, adj);
  return vec4f(mix(b.rgb, bl, k * w * blendIf(adj, b.rgb)), b.a);
}
`;
/** Nummer van elke formule in ADJUST_WGSL (0 = opzoektabel). */
export const ADJUST_KIND: Record<string, number> = { posterize: 1, threshold: 2, gradientMap: 3, clarity: 4, dehaze: 5, shadowsHighlights: 6, grain: 7, fillColor: 10, fillGradient: 11, fillPattern: 12, fillArt: 13 };

// Vervagen / verscherpen voor de penselen: leest een tegel met rand (apron) en schrijft de
// gefilterde tegel. Buiten het document wordt de rand herhaald (geen zwarte of doorzichtige rand).
export const FILTER_WGSL = /* wgsl */ `
struct F { apron: f32, kind: f32, amount: f32, _p: f32, valid: vec4f };
@group(0) @binding(0) var win: texture_2d<f32>;
@group(0) @binding(1) var<uniform> f: F;
fn px(q: vec2f) -> vec4f {
  let c = clamp(q, f.valid.xy, f.valid.zw - vec2f(1.0));
  let v = textureLoad(win, vec2i(c), 0);
  return vec4f(v.rgb * v.a, v.a); // voorvermenigvuldigd
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let q = floor(pos.xy) + vec2f(f.apron);
  var sigma = 2.0;
  if (f.kind > 0.5) { sigma = 1.0; }
  let r = i32(ceil(sigma * 3.0));
  var acc = vec4f(0.0); var wsum = 0.0;
  for (var y = -r; y <= r; y++) {
    for (var x = -r; x <= r; x++) {
      let w = exp(-f32(x * x + y * y) / (2.0 * sigma * sigma));
      acc += px(q + vec2f(f32(x), f32(y))) * w;
      wsum += w;
    }
  }
  let blur = acc / wsum;
  var o = blur;
  if (f.kind > 0.5) { // onscherp masker
    let c = px(q);
    o = clamp(c + (c - blur) * f.amount, vec4f(0.0), vec4f(max(c.a, 0.0), max(c.a, 0.0), max(c.a, 0.0), 1.0));
    o.a = c.a;
  }
  if (o.a <= 1e-5) { return vec4f(0.0); }
  return vec4f(o.rgb / o.a, o.a);
}
`;

// Kloonbron met schaal, draaiing of perspectief: bicubisch uit een samengesteld stuk van de bron.
export const WARP_WGSL = /* wgsl */ `
struct U { r0: vec4f, r1: vec4f, r2: vec4f, org: vec2f, k: f32, _p: f32, size: vec2f, doc: vec2f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var tex: texture_2d<f32>;
fn at(p: vec2i, m: vec2i) -> vec4f {
  let c = textureLoad(tex, clamp(p, vec2i(0), m), 0);
  return vec4f(c.rgb * c.a, c.a);
}
fn w4(t: f32) -> vec4f {
  let a = t + 1.0; let b = t; let c = 1.0 - t; let d = 2.0 - t;
  return vec4f(((-0.5 * a + 2.5) * a - 4.0) * a + 2.0, (1.5 * b - 2.5) * b * b + 1.0, (1.5 * c - 2.5) * c * c + 1.0, ((-0.5 * d + 2.5) * d - 4.0) * d + 2.0);
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec3f(pos.xy, 1.0);
  let w = dot(u.r2.xyz, p);
  if (w * u.r2.w <= 0.0) { return vec4f(0.0); }
  let s = vec2f(dot(u.r0.xyz, p), dot(u.r1.xyz, p)) / w;
  if (s.x < 0.0 || s.y < 0.0 || s.x > u.doc.x || s.y > u.doc.y) { return vec4f(0.0); }
  let q = (s - u.org) * u.k - 0.5;
  let i = vec2i(floor(q)); let f = fract(q);
  // niet voorbij de rand van het document lezen
  let m = min(vec2i(u.size), vec2i(ceil((u.doc - u.org) * u.k))) - 1;
  let lo = max(vec2i(0), vec2i(floor(-u.org * u.k)));
  let wx = w4(f.x); let wy = w4(f.y);
  var o = vec4f(0.0);
  for (var y = 0; y < 4; y++) {
    for (var x = 0; x < 4; x++) { o += at(max(i + vec2i(x - 1, y - 1), lo), m) * wx[x] * wy[y]; }
  }
  o.a = clamp(o.a, 0.0, 1.0);
  if (o.a <= 0.0005) { return vec4f(0.0); }
  return vec4f(max(o.rgb, vec3f(0.0)) / o.a, o.a);
}`;
