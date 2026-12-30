// De formules van de designstijlen (WGSL). Alles telt in pixels van het werkgebied; `un(x)` is x procent
// van de korte zijde van de inhoud, zodat een stijl er op elke grootte en bij elk zoomniveau hetzelfde uitziet.

const COMMON = /* wgsl */ `
struct Uni {
  org: vec2f,      // begin van deze strook in het werkgebied
  size: vec2f,     // maat van het werkgebied
  box: vec4f,      // inhoud: links, boven, breedte, hoogte
  crop: vec4f,     // waar het bronbeeld ligt
  clampTo: vec4f,  // 1 = de inhoud loopt aan deze kant door buiten het document (links, boven, rechts, onder)
  unit: f32, style: f32, seed: f32, flat_: f32,
  aa: f32, full: f32, top: vec2f,
  p: array<vec4f, 3>,
  c: array<vec4f, 4>,
  off: vec2f,      // begin van het werkgebied; de inhoud zelf begint op (0, 0), zodat korrel en scheuren meeverhuizen
  rest: vec2f,
};
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var sdfTex: texture_2d<f32>;
@group(0) @binding(4) var softTex: texture_2d<f32>;
@group(0) @binding(5) var lowTex: texture_2d<f32>;

fn P(i: u32) -> f32 { return U.p[i / 4u][i % 4u]; }
fn un(x: f32) -> f32 { return x * U.unit; }
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.3, 0.59, 0.11)); }
fn sat1(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }

fn pcg(v0: vec2u) -> vec2u {
  var v = v0 * 1664525u + 1013904223u;
  v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  v ^= v >> vec2u(16u);
  v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  return v ^ (v >> vec2u(16u));
}
fn h2(p: vec2f) -> vec2f { return vec2f(pcg(vec2u(vec2i(floor(p)) + vec2i(32768 + i32(U.seed) * 131, 32768)))) / 4294967295.0; }
fn h1(p: vec2f) -> f32 { return h2(p).x; }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let s = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(h1(i), h1(i + vec2f(1.0, 0.0)), s.x), mix(h1(i + vec2f(0.0, 1.0)), h1(i + vec2f(1.0, 1.0)), s.x), s.y);
}
fn fbm(p0: vec2f, n: i32) -> f32 {
  var p = p0; var a = 0.5; var s = 0.0; var t = 0.0;
  for (var i = 0; i < n; i++) { s += a * noise(p); t += a; a *= 0.5; p = mat2x2f(1.6, 1.2, -1.2, 1.6) * p + 17.3; }
  return s / t;
}
/** korrel van losse pixels, fijner naarmate het beeld groter is */
fn grain(q: vec2f) -> f32 {
  let s = max(1.0, un(0.22));
  return (h1(q / s) + h1(q / s + 91.0)) * 0.5;
}

/** inhoud, met alfa vermenigvuldigd */
fn load(p: vec2i) -> vec4f {
  var i = p - vec2i(U.crop.xy);
  let n = vec2i(U.crop.zw) - 1;
  if (i.x < 0) { if (U.clampTo.x < 0.5) { return vec4f(0.0); } i.x = 0; }
  if (i.y < 0) { if (U.clampTo.y < 0.5) { return vec4f(0.0); } i.y = 0; }
  if (i.x > n.x) { if (U.clampTo.z < 0.5) { return vec4f(0.0); } i.x = n.x; }
  if (i.y > n.y) { if (U.clampTo.w < 0.5) { return vec4f(0.0); } i.y = n.y; }
  let c = textureLoad(srcTex, i, 0);
  let a = sat1(c.a);
  return vec4f(c.rgb * a, a);
}
fn src(q0: vec2f) -> vec4f {
  var q = q0;
  if (U.full > 0.5) { // een foto over het hele beeld: buiten de rand gespiegeld
    let a = U.crop.xy; let s = U.crop.zw;
    let m = abs(q - a); q = a + s - abs(s - (m - 2.0 * s * floor(m / (2.0 * s))));
  }
  let g = q - 0.5; let i = floor(g); let f = g - i; let j = vec2i(i);
  return mix(mix(load(j), load(j + vec2i(1, 0)), f.x), mix(load(j + vec2i(0, 1)), load(j + vec2i(1, 1)), f.x), f.y);
}
/** afstand tot de rand van de inhoud: onder nul binnen */
fn sd(q: vec2f) -> f32 {
  let p = q - U.off; let c = clamp(p, vec2f(0.0), U.size);
  return textureSampleLevel(sdfTex, smp, c / U.size, 0.0).x + distance(p, c);
}
/** zachte alfa: x klein, y middel, z groot; w = bolling */
fn soft(q: vec2f) -> vec4f { return textureSampleLevel(softTex, smp, (q - U.off) / U.size, 0.0); }
/** kleur gemiddeld over ongeveer r pixels */
fn low(q0: vec2f, r: f32) -> vec4f {
  let n = vec2f(textureDimensions(lowTex));
  var q = q0;
  if (U.full > 0.5) { let a = U.crop.xy; let s = U.crop.zw; let m = abs(q - a); q = a + s - abs(s - (m - 2.0 * s * floor(m / (2.0 * s)))); }
  return textureSampleLevel(lowTex, smp, (q - U.off) / U.size, log2(max(1.0, r * n.x / U.size.x)));
}
fn un4(c: vec4f) -> vec3f { return c.rgb / max(c.a, 1e-4); }
fn over(a: vec4f, b: vec4f) -> vec4f { return a + b * (1.0 - a.a); } // vermenigvuldigde kleuren
fn ink(c: vec3f, a: f32) -> vec4f { return vec4f(c * a, a); }
fn edge(d: f32) -> f32 { return sat1(0.5 - d); }
fn dirOf(deg: f32) -> vec2f { let a = radians(deg); return vec2f(cos(a), -sin(a)); }
fn rot(p: vec2f, deg: f32) -> vec2f { let a = radians(deg); return vec2f(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a)); }

fn paint(q: vec2f) -> vec4f;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = paint(U.org + pos.xy);
  let a = sat1(c.a);
  return vec4f(clamp(c.rgb / max(a, 1e-4), vec3f(0.0), vec3f(1.0)), a);
}
`.replace('fn paint(q: vec2f) -> vec4f;\n', '');

const PAPER = /* wgsl */ `
/** hoogte van gekreukt papier: vlakke stukjes met scherpe vouwen */
fn facet(p0: vec2f) -> f32 {
  let p = vec2f(p0.x - p0.y * 0.57735, p0.y * 1.1547);
  let i = floor(p); let f = p - i;
  let a = h1(i); let c = h1(i + 1.0);
  if (f.x > f.y) { let b = h1(i + vec2f(1.0, 0.0)); return a + (b - a) * f.x + (c - b) * f.y; }
  let b = h1(i + vec2f(0.0, 1.0));
  return a + (b - a) * f.y + (c - b) * f.x;
}
fn folds(q: vec2f) -> f32 {
  let w = vec2f(noise(q / un(17.0)), noise(q / un(17.0) + 40.0)) * 0.8;
  return facet(q / un(26.0) + w) + 0.45 * facet(rot(q, 40.0) / un(11.0) + w) + 0.2 * facet(rot(q, 75.0) / un(4.5));
}
/** de vorm met rechte schaarknippen: de afstand op hoekpunten van driehoeken, daartussen recht */
fn cut(q: vec2f, L: f32) -> f32 {
  let g = rot(q, 17.0) / L;
  let p = vec2f(g.x - g.y * 0.57735, g.y * 1.1547);
  let i = floor(p); let f = p - i;
  let a = cutAt(i, L); let c = cutAt(i + 1.0, L);
  if (f.x > f.y) { let b = cutAt(i + vec2f(1.0, 0.0), L); return a + (b - a) * f.x + (c - b) * f.y; }
  let b = cutAt(i + vec2f(0.0, 1.0), L);
  return a + (b - a) * f.y + (c - b) * f.x;
}
fn cutAt(i: vec2f, L: f32) -> f32 {
  let y = i.y / 1.1547; let q = rot(vec2f(i.x + y * 0.57735, y) * L, -17.0);
  return hull(q) + (h1(i + 7.0) - 0.5) * L * 0.25;
}
fn rbox(p: vec2f, h: vec2f, r: f32) -> f32 { let d = abs(p) - h + r; return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0) - r; }

/** de vorm waarbij kleine gaten en inhammen dicht zijn, zoals iemand ze echt uitknipt */
fn hull(q: vec2f) -> f32 {
  let p = q - U.off; let c = clamp(p, vec2f(0.0), U.size);
  return textureSampleLevel(softTex, smp, c / U.size, 0.0).x + distance(p, c);
}
/** x = rand van het papier, y = rand van de afdruk (gescheurd: daartussen zit de witte vezel) */
fn sheet(q: vec2f) -> vec2f {
  let st = i32(U.style); let b = un(P(0u)); let r = P(1u) / 100.0;
  if (st == 0) { let d = hull(q) - b; return vec2f(d, d); }
  if (st == 5) {
    let c = U.box.xy + U.box.zw * 0.5; let h = U.box.zw * 0.5 + b;
    let foot = b * 2.4;
    let d = rbox(q - c - vec2f(0.0, foot * 0.5), h + vec2f(0.0, foot * 0.5), un(0.8));
    return vec2f(d, d);
  }
  if (st == 1 || st == 4) {
    let L = un(mix(5.0, 24.0, r));
    let d = min(cut(q, L) - b, hull(q) - b * 0.4);
    return vec2f(d, d);
  }
  let big = (fbm(q / un(16.0), 3) - 0.5) * un(16.0) * r;
  let mid = (fbm(q / un(3.5) + 9.0, 4) - 0.5) * un(4.2) * r;
  let hair = (fbm(q / un(0.55) + 31.0, 3) - 0.5) * un(1.3) * (0.3 + r);
  let d = hull(q) - b + big + mid;
  let rim = un(1.1 + 3.6 * smoothstep(0.35, 0.75, noise(q / un(13.0) + 77.0)) * (0.35 + r));
  return vec2f(min(d + hair, hull(q) - b * 0.12), d + rim + hair * 0.5 + (noise(q / un(1.4)) - 0.5) * un(0.8));
}

fn paint(q: vec2f) -> vec4f {
  let st = i32(U.style);
  let L = dirOf(P(6u));
  let s = sheet(q);
  let a = edge(s.x);
  // schaduw: een smalle vlak tegen het papier en een wijde die met de hoogte groeit
  let lift = un(1.0 + P(5u) * 0.09);
  let off = q + L * lift;
  let wide = sheetSoft(off, lift * 1.5);
  let near = sheetSoft(q + L * lift * 0.25, un(0.9));
  var out = ink(vec3f(0.05, 0.04, 0.06), (1.0 - (1.0 - 0.55 * wide) * (1.0 - 0.4 * near)) * P(4u) / 100.0);
  if (a > 0.0) {
    var paper = U.c[0].rgb;
    let fib = fbm(q / un(0.5), 3) - 0.5; let mott = fbm(q / un(6.0) + 5.0, 3) - 0.5;
    let t = P(2u) / 100.0;
    if (st == 4) { // karton: lange vezels en spikkels
      let g = fbm(vec2f(q.x / un(3.5), q.y / un(0.35)), 3) - 0.5;
      let sp = smoothstep(0.80, 0.86, noise(vec2f(q.x / un(0.9), q.y / un(0.45))));
      paper *= 1.0 + t * (g * 0.35 + mott * 0.2 - sp * 0.2);
    } else { paper *= 1.0 + t * (fib * 0.16 + mott * 0.10); }
    var c = src(q);
    if (st == 3) {
      // krantenfoto: zwart-wit met rasterpunten op grauw papier, en regels tekst ernaast
      let cell = un(0.8 + P(7u) * 0.035);
      let g = rot(q, 45.0) / cell; let id = floor(g) + 0.5;
      let lc = low(rot(id * cell, -45.0), cell);
      let tone = pow(sat1((lum(un4(lc)) - 0.04) * 1.12), 0.8);
      let rad = sqrt(1.0 - tone) * 0.78;
      let dot = sat1((rad - distance(g, id)) * cell / 1.2 + 0.5);
      let m = mix(dot, sat1((0.55 - lum(un4(c))) * 4.0 + 0.5), 0.25) * 0.93;
      let line = un(3.2); let row = floor(q.y / line); let ly = fract(q.y / line);
      let word = q.x / un(1.0) + h1(vec2f(row, 3.0)) * 50.0;
      let gap = step(0.18, fract(word / 5.0 + noise(vec2f(word * 0.35, row * 7.0)) * 0.9));
      let glyph = step(0.42, noise(vec2f(word * 2.6, row * 13.0 + floor(ly * 5.0) * 3.1)));
      let txt = step(0.3, ly) * step(ly, 0.72) * gap * glyph * 0.5;
      let hard = sat1(c.a);
      c = ink(mix(paper, U.c[1].rgb, m), hard);
      paper = mix(paper, U.c[1].rgb, txt);
    } else if (st == 4) { // op karton: gedrukt, dus de vezel schemert door
      let k = un4(c); c = ink(mix(k, k * paper * 1.5, 0.22), c.a);
    } else if (st == 5) {
      let d = max(max(U.box.x - q.x, q.x - U.box.x - U.box.z), max(U.box.y - q.y, q.y - U.box.y - U.box.w));
      paper = mix(paper, U.c[1].rgb * (1.0 + 0.10 * (q.y - U.box.y) / U.box.w), edge(d));
      paper *= 1.0 - 0.16 * exp(-abs(min(d, 0.0)) / un(0.9)) * step(d, 0.0); // binnenrand van het kader
    }
    var face = over(c, ink(paper, 1.0));
    if (st == 2 || st == 3) { // de scheur zelf: wit en vezelig, zonder druk
      let core = vec3f(0.97, 0.96, 0.93) * (1.0 + fib * 0.22);
      face = mix(ink(core * (0.93 + 0.09 * noise(q / un(0.8))), 1.0), face, edge(s.y / un(0.25)));
    }
    var col = face.rgb;
    let e = un(0.35);
    let k = P(3u) / 100.0;
    if (k > 0.0) {
      let h0 = folds(q); let g = vec2f(folds(q + vec2f(e, 0.0)) - h0, folds(q + vec2f(0.0, e)) - h0) / e * U.unit * 10.0;
      let sh = clamp(dot(g, -L), -1.6, 1.6);
      col *= 1.0 + sh * k * 0.32;
      col += max(sh - 0.35, 0.0) * k * 0.16;
    }
    if (st != 4 && t > 0.0) { let g = fbm((q + L * un(0.25)) / un(0.45), 2) - fbm(q / un(0.45), 2); col *= 1.0 - g * t * 0.16; }
    // dikte van het papier: licht langs de ene kant, schaduw langs de andere
    let n = vec2f(sheet(q + vec2f(e, 0.0)).x - s.x, sheet(q + vec2f(0.0, e)).x - s.x) / e;
    let rim = exp(-max(-s.x, 0.0) / un(select(0.45, 0.8, st == 0)));
    col *= 1.0 + dot(n, L) * rim * select(0.16, 0.12, st == 0);
    if (st == 0) { // glanzend vinyl
      let w = dot(q - U.box.xy, vec2f(0.8, 0.6)) / (U.box.z + U.box.w);
      col += 0.07 * smoothstep(0.16, 0.0, abs(w - 0.30)) + 0.04 * smoothstep(0.05, 0.0, abs(w - 0.52));
    }
    out = over(ink(clamp(col, vec3f(0.0), vec3f(1.0)), a), out);
  }
  if (P(8u) > 0.5) { // plakband boven aan de inhoud
    var at = U.top - vec2f(0.0, un(P(0u) * 0.8));
    if (st == 5) { at = vec2f(U.box.x + U.box.z * 0.5, U.box.y - un(P(0u))); }
    let w = clamp(un(30.0), un(12.0), max(un(12.0), U.box.z * 0.42)); let hgt = w * 0.27;
    let t = rot(q - at, 5.0);
    let tooth = abs(fract(t.y / (hgt * 0.22)) - 0.5) * hgt * 0.16;
    let d = max(abs(t.x) - w * 0.5 + tooth, abs(t.y) - hgt * 0.5);
    let ts = smoothstep(un(1.2), -un(1.2), max(abs(t.x + un(0.5)) - w * 0.5, abs(t.y - un(0.6)) - hgt * 0.5)) * 0.16;
    out = over(ink(vec3f(0.0), ts * (1.0 - edge(d))), out);
    let wr = noise(vec2f(t.x / un(1.2), t.y / un(9.0))) - 0.5;
    let col = vec3f(0.96, 0.91, 0.74) * (1.0 + wr * 0.13) + 0.10 * smoothstep(hgt * 0.08, 0.0, abs(t.y + hgt * 0.32));
    out = over(ink(clamp(col, vec3f(0.0), vec3f(1.0)), edge(d) * 0.74), out);
  }
  return out;
}
/** zachte versie van het papier, voor de schaduw */
fn sheetSoft(q: vec2f, r: f32) -> f32 { return smoothstep(r, -r, sheet(q).x); }
`;

const SOLID = /* wgsl */ `
var<private> R0: mat3x3f;
fn rotation() -> mat3x3f {
  let a = radians(P(0u)); let b = radians(P(1u));
  let y = mat3x3f(vec3f(cos(a), 0.0, -sin(a)), vec3f(0.0, 1.0, 0.0), vec3f(sin(a), 0.0, cos(a)));
  let x = mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, cos(b), sin(b)), vec3f(0.0, -sin(b), cos(b)));
  return x * y;
}
fn mid() -> vec2f { return U.box.xy + U.box.zw * 0.5; }
fn halfDepth() -> f32 { return un(P(2u)) * 0.5; }
fn solid(p: vec3f) -> f32 {
  let q = mid() + p.xy;
  let d = sd(q);
  let puff = P(4u) / 100.0;
  let r = min(un(P(3u)), halfDepth());
  var hz = halfDepth();
  if (puff > 0.0) { hz += puff * 0.85 * U.unit * 100.0 * sqrt(max(soft(q).w, 0.0)) * smoothstep(0.0, -un(0.6), d); }
  let w = vec2f(d + r, abs(p.z) - hz + r);
  return min(max(w.x, w.y), 0.0) + length(max(w, vec2f(0.0))) - r;
}
fn normalAt(p: vec3f) -> vec3f {
  let e = max(un(select(0.35, 1.4, U.style > 4.5 && U.style < 5.5)), 1.6 * U.size.x / f32(textureDimensions(sdfTex).x));
  let k = vec2f(1.0, -1.0);
  return normalize(k.xyy * solid(p + k.xyy * e) + k.yyx * solid(p + k.yyx * e) + k.yxy * solid(p + k.yxy * e) + k.xxx * solid(p + k.xxx * e));
}
/** een studio om in te spiegelen: lichte lucht, donkere horizon, lampen */
fn studio(d: vec3f, sharp: f32) -> f32 {
  let up = -d.y; let w = mix(0.5, 0.05, sharp);
  let sky = mix(1.05, 0.26, smoothstep(0.0, 0.75, up));
  let ground = mix(0.06, 0.55, smoothstep(0.0, 0.95, -up));
  var v = mix(ground, sky, smoothstep(-w, w, up - 0.10 + 0.16 * d.x + 0.07 * sin(d.x * 7.0)));
  let l = dirOf(P(6u));
  let az = d.x * l.y - d.y * l.x; let al = dot(d.xy, l);
  v += 0.75 * smoothstep(0.26 + w, 0.26 - w, abs(az + 0.1)) * smoothstep(0.25, 0.25 + w * 2.0, al) * smoothstep(1.02, 0.7, al);
  v += 0.35 * smoothstep(0.10 + w, 0.10 - w, abs(d.x + 0.55)) * smoothstep(0.7, 0.2, abs(d.y));
  v -= 0.35 * smoothstep(0.08 + w, 0.08 - w, abs(d.x - 0.35)) * smoothstep(0.75, 0.3, abs(d.y));
  return max(v, 0.0);
}
fn metal(t: vec3f, v: f32) -> vec3f {
  let dark = t * t * 0.10; let body = t * 0.88;
  var c = mix(dark, body, smoothstep(0.0, 0.62, v));
  return mix(c, mix(t, vec3f(1.0), 0.86), smoothstep(0.62, 1.15, v));
}
fn shade(p: vec3f, n0: vec3f, rd: vec3f) -> vec4f {
  let st = i32(U.style); let shine = P(7u) / 100.0;
  let n = normalize(R0 * n0);
  let l2 = dirOf(P(6u)); let L = normalize(vec3f(l2 * 0.75, 0.75));
  let V = -rd; let refl = reflect(rd, n);
  let fr = pow(1.0 - sat1(dot(n, V)), 4.0);
  let q = mid() + p.xy;
  var tint = U.c[0].rgb;
  if (P(9u) > 0.5) {
    // op de zijkant de kleur vlak binnen de rand
    let d = sd(q); let e = un(0.6);
    let g = vec2f(sd(q + vec2f(e, 0.0)) - sd(q - vec2f(e, 0.0)), sd(q + vec2f(0.0, e)) - sd(q - vec2f(0.0, e)));
    tint = un4(src(q - normalize(g + 1e-5) * max(d + un(1.2), 0.0)));
  }
  if (st == 5) { // vlakke kleuren, zoals een letterproef uit de jaren zestig
    let side = mix(U.c[1].rgb, U.c[2].rgb, smoothstep(0.45, 0.65, abs(n0.y)));
    if (P(9u) > 0.5 && n0.z < 0.7) { return vec4f(tint * mix(0.62, 0.38, smoothstep(0.45, 0.65, abs(n0.y))), 1.0); }
    return vec4f(mix(side, tint, smoothstep(0.6, 0.75, n0.z)), 1.0);
  }
  if (st == 0 || st == 1) {
    let v = studio(refl, shine) + fr * 0.4;
    let occl = 0.72 + 0.28 * sat1(dot(n, L) * 0.5 + 0.6);
    return vec4f(metal(tint, v * occl), 1.0);
  }
  if (st == 2) {
    // glas: de straal breekt, loopt tot de achterkant en breekt nog eens
    var rf = refract(rd, n, 1.0 / 1.33); var dir = transpose(R0) * rf; var t = un(0.8); var m = 0.0;
    for (var i = 0; i < 40; i++) { let d = -solid(p + dir * t); if (d < 0.4) { break; } t += max(d * 0.9, 0.4); }
    let pb = p + dir * t; let nb = normalize(R0 * normalAt(pb));
    let v2 = studio(normalize(rf - nb * 0.55), 0.55);
    let thick = 1.0 - exp(-t / un(45.0));
    let spec = studio(refl, max(shine, 0.4));
    let body = mix(vec3f(1.0), tint, 0.35 + 0.6 * thick) * (0.35 + 0.75 * v2);
    let hi = smoothstep(0.85, 1.35, spec) * (0.35 + 0.65 * shine);
    let rim = pow(1.0 - sat1(dot(n, V)), 2.2);
    let back = pow(1.0 - abs(dot(nb, V)), 3.0);
    let a = sat1(0.20 + 0.34 * thick + 0.6 * rim + 0.30 * back + hi);
    return vec4f(clamp(body + hi + rim * 0.35, vec3f(0.0), vec3f(1.0)), a);
  }
  var base = tint;
  if (st == 3 && P(9u) < 0.5) { base = mix(U.c[1].rgb, tint, smoothstep(0.55, 0.85, n0.z)); }
  if (st == 3 && P(9u) > 0.5) { base = mix(tint * 0.72, tint, smoothstep(0.55, 0.85, n0.z)); }
  if (st == 6) { // geruite stof
    let g = q / un(5.2); let w = vec2f(step(0.5, fract(g.x)), step(0.5, fract(g.y))); base = mix(U.c[1].rgb, tint, (w.x + w.y) * 0.5);
    let t = q / max(1.4, un(0.42)); base *= 0.90 + 0.13 * sin(t.x * 3.14) * sin(t.y * 3.14) + 0.10 * (fbm(q / un(9.0), 3) - 0.5);
  }
  if (st == 7) { base = mix(tint, U.c[1].rgb, sat1((q.y - U.box.y) / U.box.w)); }
  let dif = sat1(dot(n, L) * 0.5 + 0.5); let deep = base * base;
  var c = mix(deep * 0.45, base, smoothstep(0.1, 0.85, dif));
  c = mix(c, vec3f(1.0), 0.10 * smoothstep(0.75, 1.0, dif));
  let H = normalize(L + V);
  let sp = pow(sat1(dot(n, H)), mix(8.0, 160.0, shine)) * shine;
  if (st == 7) { // gelknop: lichte onderkant, harde glans bovenaan
    c = mix(base * mix(0.62, 1.0, sat1(n.z * 1.3 - 0.2)), U.c[1].rgb, 0.65 * smoothstep(0.05, 0.75, n.y));
    let top = smoothstep(0.10, 0.22, -n.y) * smoothstep(0.98, 0.80, -n.y) * smoothstep(0.25, 0.5, n.z);
    c = mix(c, vec3f(1.0), sat1(top * mix(0.35, 0.85, sat1(-n.y * 1.3)) * (0.3 + 0.7 * shine) + sp * 0.8 + fr * 0.25));
  } else if (st == 4) {
    let v = studio(refl, shine);
    c = mix(c, vec3f(1.0), sat1(smoothstep(0.95, 1.5, v) * 0.75 * shine + fr * 0.35 + sp));
    c += base * 0.12 * smoothstep(0.3, -0.6, n.y) * 0.0 + base * 0.22 * pow(1.0 - sat1(dot(n, V)), 2.0); // licht dat van opzij doorschijnt
  } else { c = mix(c, vec3f(1.0), sat1(sp * 0.8 + fr * 0.10 * shine)); }
  return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), 1.0);
}
fn ray(q: vec2f) -> vec4f {
  let big = max(U.box.z, U.box.w);
  let F = big * mix(40.0, 1.35, sqrt(P(5u) / 100.0));
  let ro0 = vec3f(0.0, 0.0, F); let rd0 = normalize(vec3f(q - mid(), -F));
  let inv = transpose(R0); let ro = inv * ro0; let rd = inv * rd0;
  let hz = halfDepth() + P(4u) / 100.0 * un(60.0) + 1.0;
  let ext = vec3f(U.box.zw * 0.5 + 2.0, hz);
  let safe = select(sign(rd + 1e-9) * 1e-6, rd, abs(rd) > vec3f(1e-6));
  let t0 = (-ext - ro) / safe; let t1 = (ext - ro) / safe;
  let a = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z));
  let b = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));
  var out = vec4f(0.0);
  if (b > max(a, 0.0)) {
    var t = max(a, 0.0); var best = 1e9; var tb = t;
    let k = mix(0.98, 0.5, sat1(P(4u) / 40.0));
    for (var i = 0; i < 160; i++) {
      let d = solid(ro + rd * t);
      if (d < best) { best = d; tb = t; }
      if (d < 0.25 || t > b) { break; }
      t += max(d * k, 0.35);
    }
    let cov = sat1(1.25 - best);
    if (cov > 0.0) { let p = ro + rd * tb; let c = shade(p, normalAt(p), rd0); out = ink(c.rgb, c.a * cov); }
  }
  if (out.a < 0.999 && P(8u) > 0.0) { // zachte schaduw op de achtergrond
    let l = dirOf(P(6u)); let up = l * un(9.0);
    let qs = q + up; let rs = inv * normalize(vec3f(qs - mid(), -F));
    let tz = (-halfDepth() - ro.z) / rs.z; let h = ro + rs * tz;
    let s = un(11.0);
    out = over(out, ink(vec3f(0.02, 0.02, 0.05), smoothstep(s, -s, sd(mid() + h.xy)) * P(8u) / 100.0 * 0.8));
  }
  return out;
}
fn paint(q: vec2f) -> vec4f {
  R0 = rotation();
  let n = i32(U.aa); var s = vec4f(0.0);
  for (var j = 0; j < n; j++) { for (var i = 0; i < n; i++) { s += ray(q + (vec2f(f32(i), f32(j)) + 0.5) / f32(n) - 0.5); } }
  return s / f32(n * n);
}
`;

const PRINT = /* wgsl */ `
/** wat er te drukken is: xyz kleur, w dekking; tekst en vormen van één kleur krijgen een verloop zodat het raster te zien is */
fn art(q: vec2f, r: f32) -> vec4f {
  let c = low(q, r);
  if (U.flat_ > 0.5) {
    let t = (q.y - U.box.y) / U.box.w; let s = (q.x - U.box.x) / U.box.z;
    return vec4f(vec3f(sat1(0.12 + 0.62 * t + 0.10 * sin(s * 5.0 + t * 2.0))), c.a);
  }
  return vec4f(un4(c), c.a);
}
fn dens(c: vec3f) -> f32 { return sat1(pow(1.0 - lum(c), mix(2.2, 0.55, P(2u) / 100.0))); }
/** rasterpunten: 0..1, met gladde randen */
fn dots(q: vec2f, deg: f32, cell: f32, k: i32) -> f32 {
  let g = rot(q, deg) / cell; let id = floor(g) + 0.5;
  var m = 0.0;
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let c = id + vec2f(f32(i), f32(j));
    let a = art(rot(c * cell, -deg), cell);
    var v = dens(a.rgb);
    if (k == 1) { v = sat1(0.95 * sat1(1.25 - abs(lum(a.rgb) - 0.48) * 2.3)); }
    let r = sqrt(v) * 0.76;
    m = max(m, sat1((r - distance(g, c)) * cell / 1.3 + 0.5) * step(0.02, v));
  } }
  return m;
}
/** versleten inkt: 1 = blijft staan */
fn worn(q: vec2f, s: f32) -> f32 {
  let g = P(3u) / 100.0; let w = P(4u) / 100.0;
  let fine = fbm(q / un(0.55) + s * 13.0, 3);
  let blot = fbm(q / un(9.0) + s * 29.0, 4);
  var k = 1.0 - g * 0.85 * smoothstep(0.52, 0.74, fine);
  let lim = mix(0.95, 0.44, w);
  k *= 1.0 - smoothstep(lim, lim + 0.09, blot * 0.62 + fine * 0.38) * min(1.0, w * 4.0);
  return k;
}
fn scratches(q: vec2f) -> f32 {
  let w = P(4u) / 100.0; var s = 0.0;
  for (var i = 0; i < 3; i++) {
    let r = rot(q, 20.0 + f32(i) * 57.0) / un(1.0);
    let lane = floor(r.x / 9.0); let x = fract(r.x / 9.0) - h1(vec2f(lane, 5.0 + f32(i)));
    let on = step(1.0 - w * 0.55, h1(vec2f(lane, floor(r.y / 70.0) + 40.0 * f32(i))));
    s = max(s, on * smoothstep(0.028, 0.010, abs(x + (noise(vec2f(r.y / 9.0, lane)) - 0.5) * 0.18)) * smoothstep(0.35, 0.6, noise(vec2f(r.y / 5.0, lane + 9.0))));
  }
  return s;
}
fn creases(q: vec2f) -> f32 { // vouwen van een affiche
  let u = (q - U.box.xy) / U.box.zw; let j = (fbm(q / un(4.0), 3) - 0.5) * un(1.6);
  let d = min(min(abs(u.x - 0.5) * U.box.z, abs(u.y - 0.34) * U.box.w), abs(u.y - 0.67) * U.box.w) + j;
  return exp(-abs(d) / un(0.55)) * smoothstep(0.3, 0.62, noise(q / un(2.2) + 3.0));
}
fn mul(base: vec3f, inkc: vec3f, a: f32) -> vec3f { return base * mix(vec3f(1.0), inkc, a); }

fn paint(q0: vec2f) -> vec4f {
  let st = i32(U.style);
  let e = P(5u) / 100.0;
  // uitvloeiende rand: de vorm zelf een beetje hobbelig
  let q = q0 + (vec2f(fbm(q0 / un(1.1), 3), fbm(q0 / un(1.1) + 50.0, 3)) - 0.5) * un(2.6) * e;
  let sh = un(P(6u) * 0.045) * vec2f(0.9, -0.55);
  let cell = un(0.7 + P(0u) * 0.055) * select(1.0, 0.6, U.full > 0.5); let deg = P(1u);
  let base = src(q); var a = base.a;
  let pap = P(7u);
  let fib = 1.0 + (fbm(q0 / un(0.5), 3) - 0.5) * 0.10 + (fbm(q0 / un(7.0), 2) - 0.5) * 0.05;
  var paper = U.c[2].rgb; var cov = 0.0; var c = vec3f(1.0);
  let t = P(2u) / 100.0;
  if (st == 0) { // riso: twee inkten die net niet op elkaar passen
    paper = U.c[2].rgb;
    let q2 = q + sh; let a2 = src(q2).a;
    let d1 = dots(q, deg, cell, 0) * a * worn(q, 1.0);
    let ar = art(q2, un(0.4));
    let g2 = sat1((dots(q2, deg + 45.0, cell, 1) * 0.75 + 0.25 * step(grain(q0 + 400.0), dens(ar.rgb)))) * a2 * worn(q2, 2.0);
    c = mul(mul(vec3f(1.0), U.c[1].rgb, g2), U.c[0].rgb, d1);
    cov = 1.0 - (1.0 - d1) * (1.0 - g2); a = max(a, a2);
  } else if (st == 1) { // strip: vlakken, stippen en dikke zwarte lijnen
    paper = U.c[2].rgb;
    let q2 = q + sh; let a2 = src(q2).a;
    let ar = art(q, un(0.5)); let l = lum(ar.rgb);
    let g = rot(q2, deg) / cell; let id = floor(g) + 0.5;
    let mid = art(rot(id * cell, -deg), cell);
    let v = sat1((mix(1.05, 0.72, 1.0 - t) - lum(mid.rgb)) * 1.5);
    let dot = sat1((sqrt(v) * 0.62 - distance(g, id)) * cell / 1.3 + 0.5) * a2;
    let full = smoothstep(0.02, -0.02, l - 0.38 * (0.5 + t)) * a;
    let o = un(0.7);
    let gx = lum(art(q + vec2f(o, 0.0), o).rgb) - lum(art(q - vec2f(o, 0.0), o).rgb); let gy = lum(art(q + vec2f(0.0, o), o).rgb) - lum(art(q - vec2f(0.0, o), o).rgb);
    var line = smoothstep(0.16, 0.26, length(vec2f(gx, gy)));
    if (U.flat_ > 0.5) { line = 0.0; }
    let d = sd(q); let rim = edge(abs(d) - un(1.5)) * (1.0 - U.full);
    let bl = max(sat1(smoothstep(0.02, -0.02, l - 0.16 * (0.5 + t))) * (1.0 - U.flat_), line) * a;
    let kk = max(bl, rim) * worn(q, 1.0);
    let r2 = max(dot, full * 0.92) * worn(q2, 2.0);
    c = mix(mul(vec3f(1.0), U.c[1].rgb, r2), U.c[0].rgb, kk);
    // een beetje van de eigen kleur, zodat een foto herkenbaar blijft
    cov = max(r2, kk); a = max(max(a, a2 * 0.0), rim);
    if (pap > 0.5) { cov = 1.0; c = mix(U.c[2].rgb * c, U.c[0].rgb, kk); paper = vec3f(1.0); }
  } else if (st == 2) {
    paper = U.c[1].rgb; let d = dots(q, deg, cell, 0) * a * worn(q, 1.0); c = U.c[0].rgb; cov = d;
  } else if (st == 3) { // stempel: volle inkt, donkerder rand, gaatjes
    paper = U.c[1].rgb;
    let ar = art(q, un(0.3)); var on = 1.0;
    if (U.flat_ < 0.5) { let th = mix(0.25, 0.85, t); on = smoothstep(0.05, -0.05, lum(ar.rgb) - th - (fbm(q / un(1.5), 2) - 0.5) * 0.2); }
    let d = sd(q); let rim = exp(-abs(d + un(0.8)) / un(0.7));
    let press = 0.70 + 0.5 * fbm(q / un(22.0) + 3.0, 2);
    cov = a * on * worn(q, 1.0) * sat1(press + rim * 0.35);
    c = U.c[0].rgb * (1.0 - rim * 0.12);
  } else if (st == 4) { // zeefdruk: vier vlakke kleuren
    paper = U.c[3].rgb;
    let k = mix(-0.16, 0.16, t); let n = (fbm(q / un(1.2), 3) - 0.5) * 0.07;
    let l3 = lum(art(q + sh, un(0.5)).rgb) + n; let l2 = lum(art(q, un(0.5)).rgb) + n; let l1 = lum(art(q - sh * 0.6, un(0.4)).rgb) + n;
    let w = 0.012;
    let i3 = smoothstep(w, -w, l3 - 0.78 - k) * src(q + sh).a * worn(q, 1.0);
    let i2 = smoothstep(w, -w, l2 - 0.55 - k) * a * worn(q, 2.0);
    let i1 = smoothstep(w, -w, l1 - 0.30 - k) * src(q - sh * 0.6).a * worn(q, 3.0);
    c = mix(mix(U.c[2].rgb, U.c[1].rgb, i2), U.c[0].rgb, i1); cov = 1.0 - (1.0 - i3) * (1.0 - i2) * (1.0 - i1);
  } else if (st == 5) { // gravure: lijnen die dikker worden waar het donker is
    paper = U.c[1].rgb;
    let g0 = rot(q, deg); let bend = (lum(art(q, un(5.0)).rgb) - 0.5) * cell * 2.2;
    let y = (g0.y + bend) / cell; let ar = art(q, cell * 0.7); let v = dens(ar.rgb);
    let line = sat1((v * 0.52 - abs(fract(y) - 0.5)) * cell / 1.2 + 0.5) * step(0.03, v);
    let g1 = rot(q, deg + 60.0); let v2 = sat1((v - 0.62) * 2.4);
    let cross = sat1((v2 * 0.45 - abs(fract(g1.y / cell) - 0.5)) * cell / 1.2 + 0.5) * step(0.03, v2);
    cov = max(line, cross) * a * worn(q, 1.0); c = U.c[0].rgb;
  } else { // versleten affiche: eigen kleuren, verbleekt
    paper = U.c[0].rgb;
    let k = vec3f(src(q + sh * 0.7).r / max(src(q + sh * 0.7).a, 1e-3), un4(base).g, src(q - sh * 0.7).b / max(src(q - sh * 0.7).a, 1e-3));
    c = mix(k, vec3f(lum(k)), 0.18) * 0.90 + 0.07; c *= 1.0 - (0.5 - t) * -0.35 - max(t - 0.5, 0.0) * 0.5;
    let sc = max(scratches(q0), creases(q0) * min(1.0, P(4u) / 45.0));
    cov = a * worn(q, 1.0) * (1.0 - sc * 0.9);
  }
  if (pap < 0.5) { return ink(c, sat1(cov)); }
  let under = paper * fib * (1.0 - 0.10 * select(0.0, creases(q0), st == 6));
  var o = mix(under, select(c, c * under, st == 0), sat1(cov));
  if (st == 0) { o = under * c; }
  return ink(o, a);
}
`;

const NEON = /* wgsl */ `
fn hot(c: vec3f) -> vec3f { return mix(c, vec3f(1.0), 0.88); }
/** neonbuis op afstand d van haar hart: witte kern, gekleurde rand, licht eromheen */
fn tube(d0: f32, r: f32, c: vec3f) -> vec4f {
  let d = abs(d0); let core = smoothstep(r * 0.62, r * 0.18, d); let body = edge(d - r);
  let g = P(1u) / 100.0; let far = un(1.0 + P(2u) * 0.16);
  // binnen de letters blijft het donkerder: zo leest de buis als een buis
  let halo = (0.62 * exp(-max(d - r, 0.0) / (far * 0.35)) + 0.38 * exp(-max(d - r, 0.0) / far)) * g * select(1.0, 0.55, d0 < 0.0);
  let col = mix(c * (0.86 + 0.14 * smoothstep(r, 0.0, d)), hot(c), core);
  return over(ink(col, body), ink(mix(c, vec3f(1.0), 0.12 * halo), sat1(halo)));
}
fn haze(q: vec2f, c: vec3f, k: f32) -> vec4f {
  let s = soft(q); let g = P(1u) / 100.0;
  return ink(c, sat1((s.y * 0.75 + s.z * 0.85) * g * k) * mix(0.35, 1.0, smoothstep(-un(6.0), un(2.0), sd(q))));
}
/** twee lichtbronnen bij elkaar */
fn add(a: vec4f, b: vec4f) -> vec4f {
  let al = 1.0 - (1.0 - a.a) * (1.0 - b.a);
  let c = a.rgb + b.rgb - a.rgb * b.rgb; return vec4f(min(c, vec3f(al)), al);
}
fn ramp3(t: f32, a: vec3f, b: vec3f, c: vec3f) -> vec3f { if (t < 0.5) { return mix(a, b, smoothstep(0.0, 1.0, t * 2.0)); } return mix(b, c, smoothstep(0.0, 1.0, t * 2.0 - 1.0)); }

fn paint(q: vec2f) -> vec4f {
  let st = i32(U.style); let d = sd(q); let r = un(0.5 + P(0u) * 0.045);
  let c0 = U.c[0].rgb; let c1 = U.c[1].rgb;
  let u = (q - U.box.xy) / U.box.zw;
  if (st == 0) {
    let t = tube(d + r * 0.2, r, c0);
    return add(t, haze(q, c0, 0.55));
  }
  if (st == 1) {
    let g = un(P(3u) * 0.13) + r * 2.0;
    let a = tube(d + r * 0.6, r, c0); let b = tube(d - g, r, c1);
    return add(add(a, b), add(haze(q, c1, 0.4), haze(q, c0, 0.15)));
  }
  if (st == 2) {
    let s = soft(q); let a = src(q).a;
    let inner = smoothstep(0.0, -un(5.0), d);
    let face = mix(mix(c0, vec3f(1.0), 0.55), vec3f(1.0), 0.35 + 0.65 * inner);
    let g = P(1u) / 100.0; let far = un(1.0 + P(2u) * 0.16);
    let hal = sat1((0.75 * exp(-max(d, 0.0) / (far * 0.35)) + 0.35 * s.y + 0.8 * s.z) * g * 1.15);
    return over(ink(face, a), ink(mix(c0, vec3f(1.0), 0.25 * exp(-max(d, 0.0) / un(1.5))), hal));
  }
  if (st == 3) {
    let g = un(P(3u) * 0.16) + r;
    let t = tube(d - g, r, c0); let own = src(q);
    // het licht valt ook op de inhoud zelf
    let lit = own.rgb + c0 * own.a * 0.35 * exp(-max(-d, 0.0) / un(5.0)) * P(1u) / 100.0;
    let glow = add(t, haze(q, c0, 0.7));
    let o = over(vec4f(min(lit, vec3f(own.a)), own.a), glow);
    return over(ink(t.rgb / max(t.a, 1e-3), t.a * edge(abs(d - g) - r)), o);
  }
  if (st == 4) { // chroom met een horizon
    let a = src(q).a; let h = 0.52 + 0.035 * sin(u.x * 9.0) + 0.02 * sin(u.x * 23.0 + 1.0);
    var f = vec3f(0.0);
    if (u.y < h) { let t = u.y / h; f = mix(U.c[0].rgb * mix(0.35, 1.0, smoothstep(0.0, 0.55, t)), c1, smoothstep(0.35, 1.0, t)); }
    else { let t = (u.y - h) / (1.0 - h); f = ramp3(t, U.c[2].rgb * vec3f(0.18, 0.08, 0.22), U.c[2].rgb, mix(U.c[2].rgb, vec3f(1.0, 0.85, 0.6), 0.75)); }
    f = mix(f, U.c[0].rgb * 0.25, 0.7 * exp(-abs(u.y - h) * U.box.w / un(0.8)) * step(h, u.y));
    let w = un(0.4 + P(0u) * 0.05);
    let e = un(0.4); let n = vec2f(sd(q + vec2f(e, 0.0)) - sd(q - vec2f(e, 0.0)), sd(q + vec2f(0.0, e)) - sd(q - vec2f(0.0, e))) / (2.0 * e);
    let shine = sat1(dot(n, normalize(vec2f(-0.6, -1.0))) * 0.5 + 0.5);
    let rim = mix(U.c[2].rgb * 0.45, U.c[3].rgb, shine);
    let ln = P(4u) / 100.0; if (ln > 0.0) { f *= 1.0 - ln * 0.55 * smoothstep(0.35, 0.65, abs(fract(q.y / un(2.4)) * 2.0 - 1.0)); }
    var o = over(ink(rim, edge(abs(d - w * 0.5) - w * 0.5)), ink(f, max(a, edge(d))));
    // ster op de bovenste hoek
    let sp = q - (U.top + vec2f(0.0, un(3.0))); let l = un(17.0);
    let star = max(exp(-abs(sp.y) / un(0.35)) * exp(-abs(sp.x) / (l * 0.32)), exp(-abs(sp.x) / un(0.35)) * exp(-abs(sp.y) / (l * 0.32))) + exp(-length(sp) / un(1.6));
    let g = P(1u) / 100.0; let far = un(1.0 + P(2u) * 0.16);
    let hal = sat1((0.8 * exp(-max(d - w, 0.0) / (far * 0.5)) + 0.6 * soft(q).z) * g);
    o = over(o, ink(U.c[2].rgb, hal));
    return over(ink(vec3f(1.0), sat1(star) * min(1.0, g * 2.0)), o);
  }
  if (st == 5) { // zon met strepen
    var a = src(q).a; let k = P(4u) / 100.0;
    let y = (u.y - 0.38) / 0.62;
    if (y > 0.0 && k > 0.0) { let n = 7.0; let s = fract(y * n); let w = k * mix(0.12, 0.78, y); a *= 1.0 - sat1((w * 0.5 - abs(s - 0.5)) * U.box.w * 0.62 / n + 0.5); }
    let g = P(1u) / 100.0; let s = soft(q);
    let col = ramp3(sat1(u.y), c0, c1, U.c[2].rgb);
    return over(ink(col, a), ink(mix(c1, U.c[2].rgb, 0.35), sat1((0.55 * s.y + 0.8 * s.z) * g)));
  }
  let own = src(q);
  if (st == 6) { // drie randen om elkaar
    let w = un(1.0 + P(0u) * 0.13);
    var o = ink(U.c[3].rgb, edge(d - w * 3.0)); o = over(ink(U.c[2].rgb, edge(d - w * 2.0)), o); o = over(ink(c1, edge(d - w)), o);
    return over(ink(c0, own.a), o);
  }
  // spoor van drie kleuren schuin achter de letters
  let v = dirOf(P(5u)); let len = un(P(6u)); var hit = -1.0; let n = 72;
  var o = vec4f(0.0);
  for (var i = 1; i <= n; i++) {
    let t = f32(i) / f32(n); let dd = sd(q - v * t * len);
    if (dd < 0.5) {
      let c = select(select(U.c[3].rgb, U.c[2].rgb, t < 0.667), c1, t < 0.334);
      let al = edge(dd); o = over(o, ink(c, al)); if (o.a > 0.995) { break; }
    }
  }
  return over(ink(c0, own.a), o);
}
`;

const LIQUID = /* wgsl */ `
fn wave1(x: f32, k: f32) -> f32 { return sin(x + h1(vec2f(k, 3.0)) * 6.28) * 0.6 + sin(x * 1.73 + h1(vec2f(k, 4.0)) * 6.28) * 0.28 + sin(x * 0.61 + h1(vec2f(k, 5.0)) * 6.28) * 0.35; }
fn flow(q: vec2f, s: f32) -> vec2f {
  let e = 0.05; let o = U.seed * 3.7;
  let a = noise(q / s + o); return vec2f(noise(q / s + o + vec2f(0.0, e)) - a, -(noise(q / s + o + vec2f(e, 0.0)) - a)) / e;
}
/** een rij druipers naast elkaar, elk met een ronde punt en een eigen lengte */
fn drip(x: f32, k: f32) -> f32 {
  let i = floor(x); let r = h2(vec2f(i, k)); let c = 0.5 + (r.x - 0.5) * 0.3; let u = (x - i - c) / mix(0.26, 0.35, r.y);
  let len = h2(vec2f(i, k + 21.0)).x; return sqrt(sat1(1.0 - u * u)) * len * (0.35 + 0.65 * len);
}
/** waar het beeld op dit punt vandaan komt */
fn back(q: vec2f) -> vec2f {
  let st = i32(U.style); let k = P(0u) / 100.0; let s = P(1u) / 100.0;
  let c = U.box.xy + U.box.zw * 0.5; let u = (q - U.box.xy) / U.box.zw;
  let ref_ = U.unit * 100.0;
  if (st == 0) {
    let v = dirOf(P(4u)); let n = vec2f(-v.y, v.x); let L = ref_ * mix(0.2, 1.8, s) / 6.28;
    return q - n * wave1(dot(q - c, v) / L, 1.0) * k * ref_ * 0.32 - v * wave1(dot(q - c, n) / (L * 0.8), 2.0) * k * ref_ * 0.09;
  }
  if (st == 1) { // druipers: per strook trekt de verf verder naar onder
    let y0 = U.box.y + U.box.w * P(3u) / 100.0; let w = ref_ * mix(0.05, 0.3, s);
    if (q.y <= y0) { return q; }
    let n = noise(vec2f(q.x / w, 1.0));
    let g = (0.10 * n + max(drip(q.x / w, 1.0), 0.6 * drip(q.x / (w * 0.55) + 0.5, 8.0))) * k * 1.9;
    let t = q.y - y0; let sway = sin(t / (w * 3.0) + n * 9.0) * w * 0.10 * sat1(t / ref_);
    return vec2f(q.x + sway, y0 + t / (1.0 + g * smoothstep(0.0, ref_ * 0.35, t)));
  }
  if (st == 2) { // één strook wordt lang uitgetrokken, in een vloeiende bocht
    let v = dirOf(P(4u) - 90.0); let n = vec2f(-v.y, v.x);
    let half_ = 0.5 * (abs(v.x) * U.box.z + abs(v.y) * U.box.w); let t = dot(q - c, v); let o = dot(q - c, n);
    let at = (P(3u) / 100.0 * 2.0 - 1.0) * half_; let len = k * 2.0 * half_; let L0 = at - len * 0.5; 
    // het blok boven de strook schuift omhoog, dat eronder omlaag
    var s0 = t; var f = 0.0;
    if (t < L0) { s0 = t + len * 0.5; } else if (t > at + len * 0.5) { s0 = t - len * 0.5; f = 1.0; } else { s0 = at; f = (t - L0) / max(len, 1e-3); }
    let side = (smoothstep(0.0, 1.0, f) - 0.5) * s * ref_ * 0.9;
    return c + v * s0 + n * (o - side);
  }
  if (st == 3) {
    var w = q; let L = ref_ * mix(0.15, 1.2, s);
    for (var i = 0; i < 4; i++) { w -= flow(w, L / (1.0 + f32(i) * 0.7)) * k * ref_ * 0.055 / (1.0 + f32(i) * 0.5); }
    return w;
  }
  if (st == 4) {
    let L = ref_ * mix(0.08, 0.7, s); return q - (vec2f(noise(q / L), noise(q / L + 60.0)) - 0.5) * k * ref_ * 0.5;
  }
  let R = 0.5 * length(U.box.zw) * mix(0.35, 1.15, s); let r = (q - c); let l = length(r) / R;
  if (st == 5) { let f = 1.0 - smoothstep(0.0, 1.0, l); return c + rot(r, f * f * k * 420.0); }
  if (l >= 1.0) { return q; }
  let z = mix(1.0, pow(max(l, 1e-4), k * 1.3), 1.0 - smoothstep(0.75, 1.0, l)); return c + r * z;
}
fn field(q: vec2f) -> f32 {
  let w = back(q); let g = P(2u) / 100.0; let s = soft(w).x;
  let c = 0.5 - sd(w) / un(8.0);
  return mix(c, s, smoothstep(0.0, 0.25, g));
}
fn paint(q: vec2f) -> vec4f {
  let w = back(q); var o = vec4f(0.0);
  if (U.full > 0.5) { o = src(w); }
  else {
    let f = field(q); let fx = field(q + vec2f(1.0, 0.0)) - f; let fy = field(q + vec2f(0.0, 1.0)) - f;
    let a = sat1((f - 0.5) / max(length(vec2f(fx, fy)), 1e-4) + 0.5);
    if (a <= 0.0) { return o; }
    // kleur van binnen de vorm, ook waar druppels aan elkaar groeien
    var p = w; let e = un(0.5);
    for (var i = 0; i < 2; i++) {
      let d = sd(p) + un(0.35); if (d <= 0.0) { break; }
      p -= normalize(vec2f(sd(p + vec2f(e, 0.0)) - sd(p - vec2f(e, 0.0)), sd(p + vec2f(0.0, e)) - sd(p - vec2f(0.0, e))) + 1e-6) * d;
    }
    var c = src(p); if (c.a < 0.05) { c = low(p, un(3.0)); }
    // een uitgeknipte foto met zachte randen (haar) houdt die, zolang er niets versmelt
    o = ink(un4(c), a);
  }
  let g = P(5u) / 100.0;
  if (g > 0.0) {
    let e = un(1.4);
    let hx = lift(q + vec2f(e, 0.0)) - lift(q - vec2f(e, 0.0)); let hy = lift(q + vec2f(0.0, e)) - lift(q - vec2f(0.0, e));
    let n = normalize(vec3f(-hx / (2.0 * e), -hy / (2.0 * e), 0.8)); let H = normalize(vec3f(-0.45, -0.75, 0.75));
    let sp = pow(sat1(dot(n, H)), 46.0) + 0.35 * pow(sat1(dot(n, normalize(vec3f(0.5, 0.7, 0.45)))), 14.0);
    let sh = sat1(dot(n, normalize(vec3f(-0.3, -0.6, 0.9))));
    var c = un4(o); c = mix(c, c * c * 0.6, g * 0.75 * (1.0 - smoothstep(0.35, 0.95, sh)));
    c = mix(c, vec3f(1.0), sat1(sp * g)); o = ink(c, o.a);
  }
  return o;
}
fn lift(q: vec2f) -> f32 {
  let w = back(q);
  if (U.full > 0.5) { return lum(low(w, un(3.0)).rgb) * un(16.0); }
  // hoogte uit het vervaagde beeld: rond waar druppels aan elkaar groeien
  let s = soft(w); return un(16.0) * sqrt(sat1((s.x - 0.42) * 1.72)) ;
}
`;

const OPTIC = /* wgsl */ `
fn axis() -> vec2f { return dirOf(P(5u)); }
fn heart() -> vec2f { return U.box.xy + U.box.zw * vec2f(P(6u), P(7u)) / 100.0; }
fn tone(c: vec4f, k: f32) -> vec4f { // k onder nul donkerder, erboven lichter
  let d = c.rgb * (1.0 + min(k, 0.0)); return vec4f(mix(d, vec3f(c.a), max(k, 0.0)), c.a);
}
fn inBox(q: vec2f) -> f32 { let m = U.box.xy + U.box.zw * 0.5; let g = select(un(6.0), 0.0, U.full > 0.5); let d = abs(q - m) - U.box.zw * 0.5 - g; return edge(max(d.x, d.y)); }
fn dark(q: vec2f) -> f32 { if (U.flat_ > 0.5) { return smoothstep(un(0.9), -un(0.9), sd(q)); } let c = low(q, un(0.9)); return (1.0 - lum(un4(c))) * c.a; }
fn paint(q: vec2f) -> vec4f {
  let st = i32(U.style); let k = P(0u) / 100.0; let s = P(1u) / 100.0; let sh = P(3u) / 100.0;
  let d = axis(); let e = vec2f(-d.y, d.x); let m = U.box.xy + U.box.zw * 0.5;
  if (st == 0) { // ribbelglas: elke rib is een lens
    let S = un(mix(1.0, 24.0, s * s)); let K = k * mix(16.0, 4.0, s); var c = vec4f(0.0);
    for (var j = 0; j < 8; j++) {
      let u = dot(q - m, d) + (f32(j) + 0.5) / 8.0 - 0.5; let f = fract(u / S) - 0.5;
      let p = q + d * f * S * K; let t = src(p);
      let g = f * 2.0; c += tone(t, sh * (0.45 * smoothstep(0.1, -0.95, g) - 0.75 * smoothstep(0.05, 1.0, g)));
    }
    return c / 8.0;
  }
  if (st == 1) { // ribben in een waaier rond een punt
    let o = heart(); let v = q - o; let r = length(v) + 1e-3; let N = mix(90.0, 10.0, s); let R = un(100.0); var c = vec4f(0.0);
    let bend = P(4u) / 100.0 * 2.4;
    for (var j = 0; j < 8; j++) {
      let jj = (f32(j) + 0.5) / 8.0 - 0.5;
      let a = atan2(v.y, v.x) + jj / r + bend * log(r / R + 0.08); let f = fract(a / 6.28318 * N) - 0.5;
      let t = f * k * 1.6; let g = f * 2.0; let rr = r * (1.0 + f * k * 0.7);
      let b = atan2(v.y, v.x) + t; let p = o + vec2f(cos(b), sin(b)) * rr;
      c += tone(src(p), sh * (0.5 * smoothstep(0.0, -0.95, g) - 0.8 * smoothstep(0.0, 1.0, g)));
    }
    return c / 8.0;
  }
  if (st == 2) { // lamellen: stroken om en om verschoven
    let S = un(mix(1.0, 30.0, s * s)); let u = dot(q - m, d) / S; let i = floor(u); let r = h1(vec2f(i, 3.0));
    let way = select(-1.0, 1.0, fract(i * 0.5) > 0.25);
    let c = src(q - e * way * k * un(34.0) * mix(1.0, 0.35 + r, P(4u) / 100.0));
    let f = fract(u); return tone(c, -sh * 0.6 * smoothstep(0.75, 1.0, f) + sh * 0.25 * smoothstep(0.2, 0.0, f));
  }
  if (st == 3) { // echo van omtrekken
    let n = i32(mix(4.0, 40.0, s)); let L = k * un(110.0) / f32(n); let w = max(0.6, un(mix(0.08, 1.4, P(8u) / 100.0))); var a = 0.0;
    for (var i = 0; i < n; i++) { let o = q - d * L * f32(i); let x = sd(o); let ring = edge(abs(x) - w * 0.5); let f = 1.0 - sh * f32(i) / f32(n); a = max(a * (1.0 - edge(x) * P(9u)), ring * f); }
    return ink(U.c[0].rgb, a);
  }
  if (st == 4) { // lijnen die in de vorm verspringen of dikker worden
    let S = un(mix(0.9, 9.0, s)); let h = dark(q); var u = dot(q, d) / S; var th = 0.5;
    if (U.flat_ > 0.5) { u += h * k; } else { u += (h - 0.5) * k * 1.5; th = mix(0.12, 0.92, sat1(h * 1.15)); }
    let t = abs(fract(u) - 0.5) * 2.0; let on = sat1((th - (1.0 - t)) * S * 0.5 + 0.5);
    let cov = inBox(q) * select(1.0, src(q).a, U.flat_ < 0.5);
    return over(ink(U.c[0].rgb, on * cov), ink(U.c[1].rgb, cov * P(9u)));
  }
  if (st == 5) { // twee lijnenvelden door elkaar
    let S = un(mix(0.8, 6.0, s)); let h = dark(q); let turn = mix(6.0, 90.0, k); let d2 = dirOf(P(5u) + turn);
    let w1 = 0.5 + 0.5 * sin(q.x / S * 0.0 + dot(q, e) / S * 1.2) * 0.35; let w2 = 0.5 + 0.5 * sin(dot(q, vec2f(-d2.y, d2.x)) / S * 1.2) * 0.35;
    let a = sat1((w1 - abs(fract(dot(q, d) / S) - 0.5) * 2.0) * S * 0.5 + 0.5); let b = sat1((w2 - abs(fract(dot(q, d2) / S) - 0.5) * 2.0) * S * 0.5 + 0.5);
    let cov = inBox(q); let c = mix(ink(U.c[1].rgb, a * 0.85), ink(U.c[0].rgb, b), h);
    return over(c * cov, ink(U.c[2].rgb, cov * P(9u)));
  }
  if (st == 6) { // stippen die over een bolle vorm lopen
    let g = un(1.2); let hz = soft(q).z; let gr = vec2f(soft(q + vec2f(g, 0.0)).z - soft(q - vec2f(g, 0.0)).z, soft(q + vec2f(0.0, g)).z - soft(q - vec2f(0.0, g)).z) / (2.0 * g) * un(100.0);
    let S = un(mix(1.0, 9.0, s)); let p = q + gr * k * un(5.0); var a = rot(p, P(5u)) / S;
    let row = floor(a.y); a.x += fract(row * 0.5); let f = fract(a) - 0.5;
    let light = sat1(0.55 + dot(gr, vec2f(0.5, 0.75)) * 0.55); let r = mix(0.10, 0.56, light) * mix(1.0, 0.55 + hz * 0.7, 0.6);
    let on = sat1((r - length(f * vec2f(1.0, 0.92))) * S + 0.5); var c = mix(U.c[1].rgb, U.c[0].rgb, on);
    if (U.flat_ < 0.5) { let l = lum(un4(low(q, S))); c = mix(U.c[1].rgb, U.c[0].rgb, sat1((sqrt(l) * 0.62 - length(f)) * S + 0.5)); }
    return ink(c, src(q).a);
  }
  // splinters: scherven rond een punt, elk een eigen kant op
  let o = heart(); let n = mix(28.0, 5.0, s); var best = vec4f(0.0); let v = q - o; let a = atan2(v.y, v.x) / 6.28318 * n;
  for (var i = -1; i <= 1; i++) {
    let w = floor(a) + f32(i); let id = w - n * floor(w / n); let r = h2(vec2f(id, 7.0)); let mid_ = (w + 0.5) / n * 6.28318; let t = vec2f(cos(mid_), sin(mid_));
    let p = q - t * (0.25 + r.x) * k * un(26.0) - vec2f(-t.y, t.x) * (r.y - 0.5) * k * un(12.0);
    let b = p - o; let ang = atan2(b.y, b.x) / 6.28318 * n; let x = ang - w - n * round((ang - w - 0.5) / n);
    let inn = min(x, 1.0 - x) / n * 6.28318 * length(b); let c = src(p) * sat1(inn - sh * un(1.6) + 0.5);
    best = over(best, c);
  }
  return best;
}
`;

const GLITCH = /* wgsl */ `
fn premulShift(q: vec2f, o: vec2f) -> vec4f {
  let k = P(2u) / 100.0; let m = src(q);
  if (k <= 0.0) { return m; }
  let a = src(q - o); let b = src(q + o);
  if (U.flat_ > 0.5) { // tekst: twee gekleurde kopieën achter de letters, waar ze elkaar raken mengen ze
    let s = 1.0 - (1.0 - a.a) * (1.0 - b.a);
    let c = min(U.c[0].rgb * a.a + U.c[1].rgb * b.a, vec3f(1.0));
    return over(m, vec4f(min(c, vec3f(s)), s));
  }
  // foto: de kanalen zelf schuiven, licht bijgekleurd met de twee gekozen kleuren
  let al = max(m.a, max(a.a, b.a));
  let A = U.c[0].rgb; let B = U.c[1].rgb; let sum = max(A + B, vec3f(0.35));
  let wa = A / sum; let wb = B / sum;
  let c = a.rgb * wa + b.rgb * wb;
  return vec4f(mix(c, m.rgb, vec3f(0.12)), al);
}
fn rowSplit(q: vec2f) -> vec2f { return dirOf(P(5u)) * un(P(2u) * select(0.10, 0.032, U.full > 0.5)); }
fn finish(q: vec2f, c0: vec4f) -> vec4f {
  var c = c0; let sc = P(3u) / 100.0; let n = P(4u) / 100.0;
  if (sc > 0.0) { let L = max(3.0, un(1.5)); c = vec4f(c.rgb * (1.0 - sc * 0.6 * smoothstep(0.25, 0.6, abs(fract(q.y / L) * 2.0 - 1.0))), c.a); }
  if (n > 0.0) { let g = (grain(q) - 0.5) * n * 0.55; c = vec4f(clamp(c.rgb + g * c.a, vec3f(0.0), vec3f(c.a)), c.a); }
  return c;
}
fn paint(q: vec2f) -> vec4f {
  let st = i32(U.style); let k = P(0u) / 100.0; let s = P(1u) / 100.0; let wide = max(U.box.z, U.unit * 100.0);
  let sp = rowSplit(q);
  if (st == 0) { return finish(q, premulShift(q, sp)); }
  if (st == 1) { // stroken die opzij springen
    let L = un(mix(1.5, 16.0, s)); var y = q.y / L; let row = floor(y + noise(vec2f(floor(y), 2.0)) * 0.9);
    let r = h2(vec2f(row, 11.0)); let on = step(1.0 - 0.25 - k * 0.45, r.y);
    let j = (r.x - 0.5) * 2.0; let x = j * abs(j) * on * k * wide * 0.28;
    return finish(q, premulShift(q - vec2f(x, 0.0), sp * (1.0 + on * 1.6)));
  }
  if (st == 2) { // videoband
    let L = un(1.0); let y = q.y / L;
    var x = (noise(vec2f(y * 0.35, 1.0)) - 0.5) * k * un(5.0) + (noise(vec2f(y * 2.2, 5.0)) - 0.5) * k * un(1.8);
    let band = smoothstep(0.80, 0.95, noise(vec2f(y * 0.045 * mix(3.0, 0.6, s), 19.0))) ;
    x += band * (noise(vec2f(y * 1.1, 7.0)) - 0.3) * k * un(38.0);
    let p = q - vec2f(x, 0.0); var c = premulShift(p, sp * (1.0 + band));
    // kleur loopt uit naar rechts
    let ch = low(p - vec2f(un(3.0), 0.0), un(3.5)); let l = lum(c.rgb);
    let soft_ = vec4f(clamp(vec3f(l) + (ch.rgb - lum(ch.rgb)) * 1.35, vec3f(0.0), vec3f(max(c.a, 1e-4))), c.a);
    c = mix(c, soft_, 0.55 * (1.0 - U.flat_));
    let snow = step(0.985 - 0.05 * band, noise(vec2f(q.x / un(5.0), floor(q.y / max(1.0, un(0.45))) * 3.7))) * P(4u) / 100.0;
    c = vec4f(mix(c.rgb, vec3f(c.a), snow * c.a), c.a);
    return finish(q, c);
  }
  if (st == 3) { // blokken op een raster, met klodders kleur
    let B = un(mix(4.0, 34.0, s)); var o = vec2f(0.0); var f = 0.0; var tint = 0.0;
    for (var i = 0; i < 3; i++) {
      let g = q / vec2f(B * (1.6 - f32(i) * 0.45), B * (0.55 - f32(i) * 0.14)); let r = h2(floor(g) + f32(i) * 57.0); let r2 = h2(floor(g) + 200.0 + f32(i) * 31.0);
      if (r.x < k * 0.42) { o += (r2 - 0.5) * vec2f(wide * 0.22, un(16.0)) * k; f = 1.0; if (r.y < 0.16) { tint = 1.0 + step(0.08, r.y); } }
    }
    var c = premulShift(q - o, sp * (1.0 + f * 1.5));
    if (tint > 0.5) { let t = select(U.c[1].rgb, U.c[0].rgb, tint < 1.5); c = vec4f(mix(c.rgb, t * c.a, 0.8), c.a); }
    return finish(q, c);
  }
  if (st == 4) { // lange sluiter
    let v = dirOf(P(5u)); let L = k * wide * 0.30; var c = vec4f(0.0); var w = 0.0; let j = grain(q) - 0.5;
    for (var i = 0; i < 48; i++) {
      let t = (f32(i) + 0.5 + j) / 48.0; let g = exp(-t * 2.2) ; let p = q - v * L * t;
      let b = low(p, L / 48.0 + 1.0); let hue = mix(vec3f(1.0), mix(U.c[0].rgb, U.c[1].rgb, t) * 1.5, P(2u) / 100.0 * t);
      c += vec4f(min(b.rgb * hue, vec3f(b.a)), b.a) * g; w += g;
    }
    c /= w; let m = premulShift(q, sp * 0.4);
    return finish(q, over(m * 0.42, c * 0.95) );
  }
  if (st == 5) { // de scanner liep vast: rijen beeld blijven hangen
    let v = q.y / un(100.0); let zone = smoothstep(0.42, 0.60, noise(vec2f(v * mix(9.0, 1.6, s), 3.0)));
    let H = un(mix(6.0, 45.0, s)) * k * 2.0; let row = floor(q.y / max(H, 1.0)); let y0 = (row + 0.35) * max(H, 1.0);
    var p = q; p.y = mix(q.y, y0, zone * sat1(k * 1.6));
    p.x += (noise(vec2f(q.y / un(6.0), 9.0)) - 0.5) * zone * k * wide * 0.32 + zone * sin(q.y / un(9.0)) * k * un(9.0);
    return finish(q, premulShift(p, sp * (1.0 + zone * 2.0)));
  }
  // 1-bit pixels met Bayer-patroon
  let px = max(1.0, floor(un(0.45 + P(1u) * 0.035) * select(1.0, 0.42, U.full > 0.5) + 0.5)); let i = floor(q / px); let c = low((i + 0.5) * px, px);
  var l = lum(un4(c)); if (U.flat_ > 0.5) { l = sat1(0.95 * (i.y * px - U.box.y) / U.box.w + 0.03); }
  var b = 0.0; var x = vec2u(vec2i(i) + 4096);
  for (var j = 0u; j < 3u; j++) { let m = (x >> vec2u(2u - j)) & vec2u(1u); b += f32((m.x ^ m.y) * 2u + m.y) * pow(4.0, f32(j)) ; }
  let on = step((b + 0.5) / 64.0, sat1((l - 0.5) * 1.15 + 0.5 + (0.5 - k) * -0.8));
  return ink(mix(U.c[0].rgb, U.c[1].rgb, on), step(0.5, c.a));
}
`;

export const DESIGN_WGSL: Record<string, string> = { paper: COMMON + PAPER, solid: COMMON + SOLID, print: COMMON + PRINT, neon: COMMON + NEON, liquid: COMMON + LIQUID, glitch: COMMON + GLITCH, optic: COMMON + OPTIC };

// ---------- voorbereiding: verkleinen, afstanden, vervagen, bolling ----------

/** Kleur (vermenigvuldigd) verkleind naar het doel; gemiddelde van n × n punten. */
export const LOW_WGSL = COMMON + /* wgsl */ `
fn paint(q: vec2f) -> vec4f { return vec4f(0.0); }
@fragment fn small(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let k = U.p[0].x; let n = i32(clamp(ceil(k), 1.0, 8.0)); var s = vec4f(0.0);
  for (var j = 0; j < n; j++) { for (var i = 0; i < n; i++) {
    s += src((floor(pos.xy) + (vec2f(f32(i), f32(j)) + 0.5) / f32(n)) * k + U.off);
  } }
  return s / f32(n * n);
}
`;

const STEP = /* wgsl */ `
struct S { a: vec4f, b: vec4f };
@group(0) @binding(0) var<uniform> s: S;
@group(0) @binding(1) var t: texture_2d<f32>;
@group(0) @binding(2) var m: texture_2d<f32>;
fn at(p: vec2i) -> vec4f { return textureLoad(t, clamp(p, vec2i(0), vec2i(textureDimensions(t)) - 1), 0); }
`;
/** Beginpunten op de rand (halve alfa), met de plaats binnen de pixel uit de helling. */
export const SEED_WGSL = STEP + /* wgsl */ `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy); let c = at(p).a; let x = at(p + vec2i(1, 0)).a; let X = at(p - vec2i(1, 0)).a; let y = at(p + vec2i(0, 1)).a; let Y = at(p - vec2i(0, 1)).a;
  let i = c >= 0.5;
  if ((x >= 0.5) == i && (X >= 0.5) == i && (y >= 0.5) == i && (Y >= 0.5) == i) { return vec4f(-1e6, -1e6, 0.0, 0.0); }
  let g = vec2f(x - X, y - Y) + 0.25 * (vec2f(at(p + vec2i(1, 1)).a - at(p + vec2i(-1, 1)).a + at(p + vec2i(1, -1)).a - at(p + vec2i(-1, -1)).a, at(p + vec2i(1, 1)).a - at(p + vec2i(1, -1)).a + at(p + vec2i(-1, 1)).a - at(p + vec2i(-1, -1)).a));
  let l = max(length(g), 1e-4); let o = clamp((0.5 - c) / max(l * 0.33, 0.25), -0.7, 0.7);
  return vec4f(pos.xy + g / l * o, 0.0, 0.0);
}`;
/** Eén ronde van het springende zoeken naar het dichtste randpunt. */
export const JUMP_WGSL = STEP + /* wgsl */ `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy); let k = i32(s.a.x); var best = vec2f(-1e6); var bd = 1e20; let n = vec2i(textureDimensions(t));
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let q = p + vec2i(i, j) * k; if (any(q < vec2i(0)) || any(q >= n)) { continue; }
    let v = textureLoad(t, q, 0).xy; if (v.x < -1e5) { continue; }
    let d = distance(v, pos.xy); if (d < bd) { bd = d; best = v; }
  } }
  return vec4f(best, 0.0, 0.0);
}`;
/** Afstand in pixels van het werkgebied, met teken. */
export const DIST_WGSL = STEP + /* wgsl */ `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let v = textureLoad(t, vec2i(pos.xy), 0).xy; let i = textureLoad(m, vec2i(pos.xy), 0).a >= 0.5;
  var d = 30000.0; if (v.x > -1e5) { d = min(distance(v, pos.xy) * s.a.x, 30000.0); }
  return vec4f(select(d, -d, i) + s.a.y, 0.0, 0.0, 1.0);
}`;
/** De vorm a.y pixels dikker, als alfa: het begin van een tweede ronde afstanden. */
export const THICK_WGSL = STEP + /* wgsl */ `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f { return vec4f(clamp(0.5 - (textureLoad(t, vec2i(pos.xy), 0).x - s.a.y) / s.a.x, 0.0, 1.0)); }`;
/** Klein beetje gladstrijken tegen trapjes in de spiegelingen. */
export const SMOOTH_WGSL = STEP + /* wgsl */ `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy); var v = 0.0; var w = 0.0;
  for (var j = -2; j <= 2; j++) { for (var i = -2; i <= 2; i++) { let k = exp(-f32(i * i + j * j) * 0.45); v += k * at(p + vec2i(i, j)).x; w += k; } }
  return vec4f(v / w, 0.0, 0.0, 1.0);
}`;
/** Drie vervagingen tegelijk, in één richting: a = richting, b = de drie stralen. */
export const BLUR_WGSL = STEP + /* wgsl */ `
@group(0) @binding(3) var smp: sampler;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let n = vec2f(textureDimensions(t)); var o = vec3f(0.0);
  for (var c = 0; c < 3; c++) {
    let sg = max(s.b[c], 0.3); let st = max(1.0, sg / 6.0); let r = i32(ceil(3.0 * sg / st)); var v = 0.0; var w = 0.0;
    for (var i = -r; i <= r; i++) {
      let x = f32(i) * st; let k = exp(-x * x / (2.0 * sg * sg)); let g = textureSampleLevel(t, smp, (pos.xy + s.a.xy * x) / n, 0.0);
      v += k * select(g[c], g.a, s.a.z > 0.5); w += k;
    }
    o[c] = v / w;
  }
  return vec4f(o, 0.0);
}`;
/** Bolling: een zeepvlies over de vorm (Poisson). m = afstand; a.x = stap in pixels, a.y = schaal van het vorige raster. */
export const PUFF_WGSL = STEP + /* wgsl */ `
@group(0) @binding(3) var smp: sampler;
@fragment fn grow(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let q = pos.xy / s.b.xy; if (textureSampleLevel(m, smp, q, 0.0).x >= 0.0) { return vec4f(0.0); }
  let n = vec2f(textureDimensions(t)); let g = q * n - 0.5; let i = floor(g); let f = g - i; let j = vec2i(i);
  return vec4f(mix(mix(at(j).x, at(j + vec2i(1, 0)).x, f.x), mix(at(j + vec2i(0, 1)).x, at(j + vec2i(1, 1)).x, f.x), f.y), 0.0, 0.0, 0.0);
}
@fragment fn relax(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  if (textureSampleLevel(m, smp, pos.xy / s.b.xy, 0.0).x >= 0.0) { return vec4f(0.0); }
  let p = vec2i(pos.xy);
  return vec4f((at(p + vec2i(1, 0)).x + at(p - vec2i(1, 0)).x + at(p + vec2i(0, 1)).x + at(p - vec2i(0, 1)).x) * 0.25 + s.a.x * s.a.x, 0.0, 0.0, 0.0);
}`;
/** Vervaging en bolling samen in één textuur. */
export const PACK_WGSL = STEP + /* wgsl */ `
@group(0) @binding(3) var smp: sampler;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let b = textureLoad(t, vec2i(pos.xy), 0).rgb; let n = vec2f(textureDimensions(m)); let g = pos.xy / vec2f(textureDimensions(t)) * n - 0.5;
  let i = floor(g); let f = g - i; let j = vec2i(i); let e = vec2i(n) - 1;
  let u = mix(mix(textureLoad(m, clamp(j, vec2i(0), e), 0).x, textureLoad(m, clamp(j + vec2i(1, 0), vec2i(0), e), 0).x, f.x), mix(textureLoad(m, clamp(j + vec2i(0, 1), vec2i(0), e), 0).x, textureLoad(m, clamp(j + vec2i(1, 1), vec2i(0), e), 0).x, f.x), f.y);
  return vec4f(b, u * s.a.x);
}`;
/** Halveren, voor de reeks verkleinde kleuren. */
export const HALF_WGSL = STEP + /* wgsl */ `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy) * 2; return (at(p) + at(p + vec2i(1, 0)) + at(p + vec2i(0, 1)) + at(p + vec2i(1, 1))) * 0.25;
}`;
