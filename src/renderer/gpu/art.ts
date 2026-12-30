// Kleurverlopen met vorm: de formules voor de videokaart. Eén eigen programma, dat pas gemaakt wordt
// als het nodig is. De vorm geeft een getal 0..1 (donker..licht); de kleurentabel (aux) kleurt het in.
import { lookNumber, type ArtFill } from '../../core/art';
import { ADJUST_BEGIN, ADJUST_DECL } from './shaders';

/** Vult p0..p2 (12 getallen); het eerste getal van p2 (uitgeknipt) hoort bij de laag. */
export function artUniforms(a: ArtFill, w: number, h: number, f: Float32Array, at: number) {
  const r = (a.angle * Math.PI) / 180;
  // de korrel groeit mee met de foto, zodat ruis op elk formaat even goed te zien is
  const px = Math.max(1, (Math.max(w, h) / 1800) * a.grainSize);
  f.set([lookNumber(a.look), Math.cos(r), Math.sin(r), (Math.min(w, h) * Math.max(5, a.scale)) / 100, (w * a.x) / 100, (h * a.y) / 100, a.seed, a.warp / 50], at);
  f.set([a.soft / 50, a.noise ? (a.grain / 100) * 0.55 : 0, a.grainColor ? -px : px], at + 9);
}

export const ART_WGSL = /* wgsl */ `${ADJUST_DECL}
const TAU = 6.2831853;
// vloeiende ruis (ongeveer -1..1) met richtingen op een rooster
fn gdot(i: vec2f, f: vec2f, s: f32) -> f32 {
  let a = TAU * hash2(vec2u(vec2i(i) + vec2i(32768)) + vec2u(u32(s) * 7919u, u32(s) * 104729u));
  return dot(vec2f(cos(a), sin(a)), f);
}
fn gn(p: vec2f, s: f32) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = mix(gdot(i, f, s), gdot(i + vec2f(1.0, 0.0), f - vec2f(1.0, 0.0), s), w.x);
  let b = mix(gdot(i + vec2f(0.0, 1.0), f - vec2f(0.0, 1.0), s), gdot(i + vec2f(1.0, 1.0), f - vec2f(1.0, 1.0), s), w.x);
  return mix(a, b, w.y) * 1.5;
}
fn sn(x: f32) -> f32 { return 0.5 + 0.5 * sin(x); }
// golf waarin alle kleuren even veel plaats krijgen (een sinus blijft lang op de uitersten hangen)
fn even(x: f32) -> f32 { return 0.5 + asin(0.97 * sin(x)) / 2.652; }
fn ramp(t: f32) -> vec3f {
  let n = f32(textureDimensions(aux).x);
  return textureSampleLevel(aux, smp, vec2f((clamp(t, 0.0, 1.0) * (n - 1.0) + 0.5) / n, 0.5), 0.0).rgb;
}
// zachtheid: k = 1 laat de vorm zoals ze is, minder = hardere overgangen, meer = vlakker
fn soften(h: f32, k: f32) -> f32 {
  let x = clamp(h, 0.0, 1.0);
  if (k < 1.0) { return mix(x, smoothstep(0.0, 1.0, smoothstep(0.12, 0.88, x)), 1.0 - k); }
  return mix(x, 0.5 + (x - 0.5) * 0.35, k - 1.0);
}
// vloeibaar: de plaats telkens opnieuw verschuiven, zoals duwen met Uitvloeien
fn flow(p0: vec2f, w: f32, s: f32) -> vec2f {
  var p = p0;
  for (var i = 1.0; i < 4.5; i += 1.0) {
    let d = vec2f(gn(p.yx * 0.75 + vec2f(i * 3.7, 1.3), s + i), gn(p.yx * 0.75 + vec2f(8.1, i * 5.3), s + i + 9.0));
    p += w * d * (0.95 / sqrt(i));
  }
  return p;
}
fn meltAt(p: vec2f, w: f32, s: f32) -> f32 {
  let q = flow(p * 1.5, w, s);
  return even(q.x * 2.3 + q.y * 1.5 + 2.2 * gn(q * 0.7, s + 31.0));
}
fn field(p: vec2f, w: f32, s: f32) -> f32 {
  switch (u32(u.p0.x)) {
    case 0u: { // zijde: lange plooien met een scherpe en een zachte kant
      let b = p.x + 0.38 * p.y * p.y + w * 0.55 * gn(vec2f(p.x * 0.9, p.y * 0.55), s);
      let f = b * 2.3 + w * 0.7 * gn(vec2f(b * 1.7, p.y * 0.35 + 4.0), s + 3.0);
      let x = fract(f);
      // steil omhoog, traag omlaag
      let fold = smoothstep(0.0, 0.3, x) * pow(1.0 - smoothstep(0.22, 1.0, x), 1.25);
      let light = 0.35 + 0.65 * clamp(0.6 + 0.9 * gn(vec2f(b * 0.9 + 7.0, p.y * 0.8), s + 5.0), 0.0, 1.0);
      return fold * light * 1.12;
    }
    case 1u: { // golven: gestapelde vormen, onderaan zacht en bovenaan een rand
      let d = p.y * 2.4 + w * (0.42 * sin(p.x * 2.6 + s) + 0.75 * gn(vec2f(p.x * 0.9, p.y * 0.5), s)) + 2.5;
      let i = floor(d);
      let f = d - i;
      let e = smoothstep(0.0, 0.16, f) * pow(1.0 - f, 1.1);
      return clamp(0.10 + 0.17 * (5.0 - i) * 0.6 + 0.62 * e, 0.0, 1.0);
    }
    case 2u: { return meltAt(p, w, s); }
    case 3u: { // gloed: licht hart, vervormd naar buiten
      let q = p + w * 0.42 * vec2f(gn(p * 1.25, s), gn(p * 1.25 + vec2f(5.2, 1.3), s + 1.0));
      let r = length(q * vec2f(1.0, 0.82));
      return pow(clamp(1.0 - r * 1.15, 0.0, 1.0), 1.15);
    }
    case 4u: { // lagen: hoogtelijnen
      let q = p + w * 0.35 * vec2f(gn(p * 1.1, s), gn(p * 1.1 + vec2f(3.1, 7.7), s + 2.0));
      let v = 0.8 * gn(q * 0.85, s + 4.0) + 0.45 * q.y;
      let x = fract(v * 3.2 + 10.0);
      return mix(sn(v * 5.0), smoothstep(0.0, 0.12, x) * (1.0 - x * 0.9), 0.62);
    }
    case 5u: { // zacht: recht verloop met een lichte golf
      let v = p.y + w * 0.45 * gn(p * 0.8, s);
      return clamp(0.5 - v * 0.85, 0.0, 1.0);
    }
    case 6u: { // draai: rond een punt, zonder naad
      let q = p + w * 0.25 * vec2f(gn(p, s), gn(p + vec2f(4.0, 9.0), s + 1.0));
      let r = length(q);
      return mix(0.5, even(atan2(q.y, q.x) + w * 2.2 * r + s), smoothstep(0.0, 0.25, r));
    }
    default: { // ribbelglas: het vloeibare beeld door staande ribbels
      let n = 9.0;
      let x = p.x * n;
      let f = fract(x) - 0.5;
      let q = vec2f((floor(x) + 0.5 + f * 2.6 * abs(f) * 2.0) / n + f * 0.32, p.y);
      return clamp(meltAt(q * 0.8, w * 0.8, s) * (0.86 + 0.28 * (0.5 - f)), 0.0, 1.0);
    }
  }
}
// kleurvlekken: zachte vlekken met elk een eigen plaats in het palet; de overgang loopt altijd door het palet
fn mesh(p0: vec2f, w: f32, s: f32) -> f32 {
  let p = p0 + w * 0.34 * vec2f(gn(p0 * 1.1, s), gn(p0 * 1.1 + vec2f(6.0, 2.0), s + 1.0));
  var h = 0.0;
  var t = 0.0;
  for (var i = 0u; i < 16u; i++) {
    let g = vec2f(f32(i % 4u), f32(i / 4u)) - 1.5;
    let j = vec2f(hash2(vec2u(i + 3u, u32(s))), hash2(vec2u(u32(s) + 77u, i + 11u))) - 0.5;
    let d = p - (g * 0.5 + j * 0.42);
    let b = exp(-dot(d, d) * 15.0);
    h += b * fract(f32(i) * 0.618034 + hash2(vec2u(u32(s), 5u)));
    t += b;
  }
  return clamp(0.5 + (h / max(t, 1e-6) - 0.5) * 1.15, 0.0, 1.0);
}
// één korrel: som van twee trekkingen, gemiddeld 0; groter dan een pixel = vloeiend zoals film
fn speck(q: vec2f, size: f32, s: u32) -> f32 {
  let g = q / size;
  let a = floor(g - 0.5);
  let f = g - 0.5 - a;
  var v = 0.0;
  for (var i = 0u; i < 4u; i++) {
    let o = vec2f(f32(i & 1u), f32(i >> 1u));
    let c = vec2u(vec2i(a + o) + vec2i(4096)) + vec2u(s * 7919u, s * 104729u);
    let k = mix(1.0 - f, f, o);
    v += (hash2(c) + hash2(c + vec2u(51749u, 9973u)) - 1.0) * k.x * k.y;
  }
  return v;
}
fn grain(q: vec2f) -> vec3f {
  let size = abs(u.p2.w);
  let far = min(1.0, size / u.lodScale); // uitgezoomd middelt ruis uit, zoals bij verkleinen
  if (u.p2.w < 0.0) { return far * vec3f(speck(q, size, 11u), speck(q, size, 23u), speck(q, size, 37u)); }
  return vec3f(far * speck(q, size, 5u));
}
${ADJUST_BEGIN}
  let q = u.origin.xy + pos.xy * u.lodScale;
  let r = (q - u.p1.xy) / max(u.p0.w, 1.0);
  let v = vec2f(r.x * u.p0.y + r.y * u.p0.z, -r.x * u.p0.z + r.y * u.p0.y);
  var h = 0.0;
  if (u32(u.p0.x) == 7u) { h = mesh(v, u.p1.w, u.p1.z); } else { h = field(v, u.p1.w, u.p1.z); }
  var f = ramp(soften(h, u.p2.y));
  // altijd een onzichtbare trilling tegen strepen in 8 bit; daarbovenop de ruis als die aanstaat
  f += (hash2(vec2u(q) + vec2u(17u, 5u)) - 0.5) / 255.0;
  if (u.p2.z > 0.0) { f += u.p2.z * grain(q); }
  f = clamp(f, vec3f(0.0), vec3f(1.0));
  let a = k * blendIf(f, b.rgb);
  if (u.p2.x > 0.5) { return vec4f(mix(b.rgb, blendColor(mode, b.rgb, f), a), b.a); } // uitgeknipt
  return compositeOver(mode, b.rgb, b.a, f, a);
}
`;
