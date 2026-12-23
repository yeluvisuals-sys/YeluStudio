//! Beeldbewerkingen op gebieden: selecties verfijnen (doezelen, uitbreiden, inkrimpen, rand,
//! rand verfijnen), toverstaf, kleurbereik en vervagen voor frequentiescheiding.
//! Alles werkt in 32-bit float; in- en uitvoer zijn half float (f16), zoals de tegels.

use rayon::prelude::*;

// ---------- vervagen ----------

/// Breedtes van drie boxfilters die samen een gaussische vervaging met deze sigma benaderen
/// (W. Jarosz, "Fast Image Convolutions"; P. Kovesi, "Fast almost-Gaussian filtering").
pub fn box_sizes(sigma: f32) -> [usize; 3] {
    let n = 3.0f32;
    let w_ideal = (12.0 * sigma * sigma / n + 1.0).sqrt();
    let mut wl = w_ideal.floor() as i64;
    if wl % 2 == 0 {
        wl -= 1;
    }
    let wl = wl.max(1);
    let wu = wl + 2;
    let m_ideal = (12.0 * sigma * sigma - n * (wl * wl) as f32 - 4.0 * n * wl as f32 - 3.0 * n) / (-4.0 * wl as f32 - 4.0);
    let m = m_ideal.round() as i64;
    let mut out = [0usize; 3];
    for (i, o) in out.iter_mut().enumerate() {
        *o = if (i as i64) < m { wl as usize } else { wu as usize };
    }
    out
}

/// Gemiddelde over een venster van 2r+1 langs een rij (randen: waarde aan de rand herhaald).
fn box_line(src: &[f32], dst: &mut [f32], r: usize) {
    let n = src.len();
    if n == 0 {
        return;
    }
    if r == 0 {
        dst.copy_from_slice(src);
        return;
    }
    let inv = 1.0 / (2 * r + 1) as f64;
    let at = |i: isize| -> f64 { src[i.clamp(0, n as isize - 1) as usize] as f64 };
    let mut acc = 0f64;
    for i in -(r as isize)..=(r as isize) {
        acc += at(i);
    }
    for i in 0..n {
        dst[i] = (acc * inv) as f32;
        acc += at(i as isize + r as isize + 1) - at(i as isize - r as isize);
    }
}

/// Eén kanaal, rij-voor-rij in een raster van w x h, met `stride` tussen kanalen (1 voor een masker).
fn box_h(data: &mut [f32], w: usize, h: usize, r: usize) {
    data.par_chunks_mut(w).take(h).for_each(|row| {
        let src = row.to_vec();
        box_line(&src, row, r);
    });
}

fn transpose(src: &[f32], w: usize, h: usize) -> Vec<f32> {
    let mut out = vec![0f32; w * h];
    const B: usize = 64;
    out.par_chunks_mut(h * B).enumerate().for_each(|(bx, chunk)| {
        let x0 = bx * B;
        let x1 = (x0 + B).min(w);
        for x in x0..x1 {
            let col = &mut chunk[(x - x0) * h..(x - x0 + 1) * h];
            for (y, c) in col.iter_mut().enumerate() {
                *c = src[y * w + x];
            }
        }
    });
    out
}

/// Gaussische vervaging van één kanaal (sigma in pixels).
pub fn gaussian(data: &mut Vec<f32>, w: usize, h: usize, sigma: f32) {
    if sigma <= 0.0 || w == 0 || h == 0 {
        return;
    }
    let sizes = box_sizes(sigma);
    for s in sizes {
        box_h(data, w, h, (s - 1) / 2);
    }
    let mut t = transpose(data, w, h);
    for s in sizes {
        box_h(&mut t, h, w, (s - 1) / 2);
    }
    *data = transpose(&t, h, w);
}

/// Gemiddelde over een vierkant venster van (2r+1)^2.
pub fn box_mean(data: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    let mut d = data.to_vec();
    box_h(&mut d, w, h, r);
    let mut t = transpose(&d, w, h);
    box_h(&mut t, h, w, r);
    transpose(&t, h, w)
}

// ---------- afstanden (uitbreiden / inkrimpen) ----------

/// Gekwadrateerde afstandstransformatie in 1D (P. Felzenszwalb, D. Huttenlocher,
/// "Distance Transforms of Sampled Functions", 2012).
fn dt1(f: &[f32], d: &mut [f32], v: &mut [usize], z: &mut [f32]) {
    let n = f.len();
    let mut k = 0usize;
    v[0] = 0;
    z[0] = f32::NEG_INFINITY;
    z[1] = f32::INFINITY;
    for q in 1..n {
        loop {
            let p = v[k];
            let s = ((f[q] + (q * q) as f32) - (f[p] + (p * p) as f32)) / (2.0 * q as f32 - 2.0 * p as f32);
            if s <= z[k] && k > 0 {
                k -= 1;
                continue;
            }
            if s <= z[k] {
                // k == 0: vervang
                v[0] = q;
                z[0] = f32::NEG_INFINITY;
                z[1] = f32::INFINITY;
                break;
            }
            k += 1;
            v[k] = q;
            z[k] = s;
            z[k + 1] = f32::INFINITY;
            break;
        }
    }
    k = 0;
    for q in 0..n {
        while z[k + 1] < q as f32 {
            k += 1;
        }
        let p = v[k];
        let dq = q as f32 - p as f32;
        d[q] = dq * dq + f[p];
    }
}

/// Euclidische afstand van elk pixel tot het dichtstbijzijnde pixel waar `seed` waar is.
pub fn distance(seed: &[bool], w: usize, h: usize) -> Vec<f32> {
    const INF: f32 = 1e20;
    let mut g: Vec<f32> = seed.iter().map(|&s| if s { 0.0 } else { INF }).collect();
    // rijen
    g.par_chunks_mut(w).for_each(|row| {
        let f = row.to_vec();
        let mut v = vec![0usize; w];
        let mut z = vec![0f32; w + 1];
        dt1(&f, row, &mut v, &mut z);
    });
    // kolommen
    let mut t = transpose(&g, w, h);
    t.par_chunks_mut(h).for_each(|col| {
        let f = col.to_vec();
        let mut v = vec![0usize; h];
        let mut z = vec![0f32; h + 1];
        dt1(&f, col, &mut v, &mut z);
    });
    let g = transpose(&t, h, w);
    g.into_par_iter().map(|d| d.min(INF).sqrt()).collect()
}

/// Selectie uitbreiden met r pixels (ronde hoeken, vloeiende rand).
pub fn grow(m: &[f32], w: usize, h: usize, r: f32) -> Vec<f32> {
    let seed: Vec<bool> = m.iter().map(|&v| v >= 0.5).collect();
    let d = distance(&seed, w, h);
    m.par_iter().zip(d.par_iter()).map(|(&v, &d)| v.max((r + 0.5 - d).clamp(0.0, 1.0))).collect()
}

/// Selectie inkrimpen met r pixels.
pub fn shrink(m: &[f32], w: usize, h: usize, r: f32) -> Vec<f32> {
    let seed: Vec<bool> = m.iter().map(|&v| v < 0.5).collect();
    let d = distance(&seed, w, h);
    m.par_iter().zip(d.par_iter()).map(|(&v, &d)| v.min((d - r + 0.5).clamp(0.0, 1.0))).collect()
}

/// Rand: een band van breedte r rond de selectierand.
pub fn border(m: &[f32], w: usize, h: usize, r: f32) -> Vec<f32> {
    let g = grow(m, w, h, r / 2.0);
    let s = shrink(m, w, h, r / 2.0);
    g.par_iter().zip(s.par_iter()).map(|(&a, &b)| (a - b).clamp(0.0, 1.0)).collect()
}

/// Vloeiend maken: kleine gaten en uitsteeksels wegwerken (vervagen + drempel, met zachte rand).
pub fn smooth(m: &[f32], w: usize, h: usize, r: f32) -> Vec<f32> {
    let mut b = m.to_vec();
    gaussian(&mut b, w, h, r / 2.0);
    b.par_iter().map(|&v| ((v - 0.5) * 4.0 + 0.5).clamp(0.0, 1.0)).collect()
}

// ---------- rand verfijnen ----------

/// Kleurgeleid filter (K. He, J. Sun, X. Tang, "Guided Image Filtering", 2010/2013):
/// vlakt `p` af terwijl het de randen van de foto `I` volgt.
fn guided(p: &[f32], ir: &[f32], ig: &[f32], ib: &[f32], w: usize, h: usize, r: usize, eps: f32) -> Vec<f32> {
    let n = w * h;
    let mean = |v: &[f32]| box_mean(v, w, h, r);
    let mul = |a: &[f32], b: &[f32]| -> Vec<f32> { a.par_iter().zip(b.par_iter()).map(|(x, y)| x * y).collect() };
    let (mr, mg, mb, mp) = (mean(ir), mean(ig), mean(ib), mean(p));
    let (mrp, mgp, mbp) = (mean(&mul(ir, p)), mean(&mul(ig, p)), mean(&mul(ib, p)));
    let (vrr, vrg, vrb) = (mean(&mul(ir, ir)), mean(&mul(ir, ig)), mean(&mul(ir, ib)));
    let (vgg, vgb, vbb) = (mean(&mul(ig, ig)), mean(&mul(ig, ib)), mean(&mul(ib, ib)));
    // per pixel: a = (Sigma + eps I)^-1 cov(I, p), b = mean(p) - a . mean(I)
    let ab: Vec<[f32; 4]> = (0..n)
        .into_par_iter()
        .map(|i| {
            let cr = mrp[i] - mr[i] * mp[i];
            let cg = mgp[i] - mg[i] * mp[i];
            let cb = mbp[i] - mb[i] * mp[i];
            let s00 = vrr[i] - mr[i] * mr[i] + eps;
            let s01 = vrg[i] - mr[i] * mg[i];
            let s02 = vrb[i] - mr[i] * mb[i];
            let s11 = vgg[i] - mg[i] * mg[i] + eps;
            let s12 = vgb[i] - mg[i] * mb[i];
            let s22 = vbb[i] - mb[i] * mb[i] + eps;
            // inverse van de symmetrische 3x3-matrix
            let i00 = s11 * s22 - s12 * s12;
            let i01 = s02 * s12 - s01 * s22;
            let i02 = s01 * s12 - s02 * s11;
            let i11 = s00 * s22 - s02 * s02;
            let i12 = s01 * s02 - s00 * s12;
            let i22 = s00 * s11 - s01 * s01;
            let det = s00 * i00 + s01 * i01 + s02 * i02;
            let inv = if det.abs() < 1e-12 { 0.0 } else { 1.0 / det };
            let ar = (i00 * cr + i01 * cg + i02 * cb) * inv;
            let ag = (i01 * cr + i11 * cg + i12 * cb) * inv;
            let abb = (i02 * cr + i12 * cg + i22 * cb) * inv;
            let b = mp[i] - ar * mr[i] - ag * mg[i] - abb * mb[i];
            [ar, ag, abb, b]
        })
        .collect();
    let split = |k: usize| -> Vec<f32> { ab.par_iter().map(|v| v[k]).collect() };
    let (ar, ag, abb, bb) = (mean(&split(0)), mean(&split(1)), mean(&split(2)), mean(&split(3)));
    (0..n).into_par_iter().map(|i| ar[i] * ir[i] + ag[i] * ig[i] + abb[i] * ib[i] + bb[i]).collect()
}

/// Rand verfijnen. Binnen een band van `radius` rond de selectierand wordt de dekking
/// opnieuw geschat: per pixel worden de nabije zekere voorgrond- en achtergrondkleur
/// bepaald, de pixelkleur wordt daartussen geprojecteerd, en het resultaat wordt met
/// een klein kleurgeleid filter opgeschoond. Buiten de band blijft de selectie gelijk.
pub fn refine(m: &[f32], rgba: &[[f32; 4]], w: usize, h: usize, radius: usize, eps: f32, contrast: f32, shift: f32) -> Vec<f32> {
    let r = radius.max(1);
    let mut band = m.to_vec();
    gaussian(&mut band, w, h, r as f32 / 2.0);
    // alleen blokken waarin de band ligt worden berekend, elk met genoeg rand eromheen
    const B: usize = 256;
    let pad = 3 * r + 8;
    let (bx, by) = ((w + B - 1) / B, (h + B - 1) / B);
    let blocks: Vec<(usize, usize)> = (0..bx * by)
        .map(|k| (k % bx, k / bx))
        .filter(|&(x, y)| {
            let (x0, y0) = (x * B, y * B);
            let (x1, y1) = ((x0 + B).min(w), (y0 + B).min(h));
            (y0..y1).any(|yy| band[yy * w + x0..yy * w + x1].iter().any(|&t| t > 0.002 && t < 0.998))
        })
        .collect();
    let parts: Vec<((usize, usize, usize, usize), Vec<f32>, usize, usize, usize)> = blocks
        .par_iter()
        .map(|&(x, y)| {
            let (x0, y0) = (x * B, y * B);
            let (x1, y1) = ((x0 + B).min(w), (y0 + B).min(h));
            let (sx0, sy0) = (x0.saturating_sub(pad), y0.saturating_sub(pad));
            let (sx1, sy1) = ((x1 + pad).min(w), (y1 + pad).min(h));
            let (sw, sh) = (sx1 - sx0, sy1 - sy0);
            let mut sm = Vec::with_capacity(sw * sh);
            let mut sp = Vec::with_capacity(sw * sh);
            let mut sb = Vec::with_capacity(sw * sh);
            for yy in sy0..sy1 {
                sm.extend_from_slice(&m[yy * w + sx0..yy * w + sx1]);
                sp.extend_from_slice(&rgba[yy * w + sx0..yy * w + sx1]);
                sb.extend_from_slice(&band[yy * w + sx0..yy * w + sx1]);
            }
            let out = refine_local(&sm, &sp, sb, sw, sh, r, eps, contrast, shift);
            ((x0, y0, x1, y1), out, sx0, sy0, sw)
        })
        .collect();
    let mut res = m.to_vec();
    for ((x0, y0, x1, y1), out, sx0, sy0, sw) in parts {
        for yy in y0..y1 {
            let o = (yy - sy0) * sw + (x0 - sx0);
            res[yy * w + x0..yy * w + x1].copy_from_slice(&out[o..o + (x1 - x0)]);
        }
    }
    res
}

fn refine_local(m: &[f32], rgba: &[[f32; 4]], band: Vec<f32>, w: usize, h: usize, r: usize, eps: f32, contrast: f32, shift: f32) -> Vec<f32> {
    let n = w * h;
    let ch = |c: usize| -> Vec<f32> { rgba.iter().map(|p| p[c].clamp(0.0, 1.0)).collect() };
    let (ir, ig, ib) = (ch(0), ch(1), ch(2));
    let fg: Vec<f32> = band.par_iter().map(|&t| if t >= 0.98 { 1.0 } else { 0.0 }).collect();
    let bg: Vec<f32> = band.par_iter().map(|&t| if t <= 0.02 { 1.0 } else { 0.0 }).collect();
    let win = 2 * r;
    let wsum = |ind: &[f32], c: &[f32]| -> Vec<f32> {
        let v: Vec<f32> = ind.par_iter().zip(c.par_iter()).map(|(a, b)| a * b).collect();
        box_mean(&v, w, h, win)
    };
    let (fw, bw) = (box_mean(&fg, w, h, win), box_mean(&bg, w, h, win));
    let (fr, fgg, fb) = (wsum(&fg, &ir), wsum(&fg, &ig), wsum(&fg, &ib));
    let (br, bgg, bb) = (wsum(&bg, &ir), wsum(&bg, &ig), wsum(&bg, &ib));
    // ruwe schatting van de dekking
    let est: Vec<f32> = (0..n)
        .into_par_iter()
        .map(|i| {
            let t = band[i];
            if t >= 0.98 || t <= 0.02 || fw[i] < 1e-4 || bw[i] < 1e-4 {
                return m[i];
            }
            let f = [fr[i] / fw[i], fgg[i] / fw[i], fb[i] / fw[i]];
            let b = [br[i] / bw[i], bgg[i] / bw[i], bb[i] / bw[i]];
            let d = [f[0] - b[0], f[1] - b[1], f[2] - b[2]];
            let dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
            if dd < 0.003 {
                // voor- en achtergrond lijken te veel op elkaar: houd de oorspronkelijke rand
                return m[i];
            }
            let x = [ir[i] - b[0], ig[i] - b[1], ib[i] - b[2]];
            ((x[0] * d[0] + x[1] * d[1] + x[2] * d[2]) / dd).clamp(0.0, 1.0)
        })
        .collect();
    let q = guided(&est, &ir, &ig, &ib, w, h, (r / 4).clamp(1, 4), eps.max(1e-6));
    (0..n)
        .into_par_iter()
        .map(|i| {
            let t = band[i];
            if t <= 0.002 || t >= 0.998 {
                return m[i];
            }
            let mut v = q[i] + shift;
            if contrast > 0.0 {
                v = (v - 0.5) * (1.0 + contrast * 4.0) + 0.5;
            }
            let v = v.clamp(0.0, 1.0);
            // zacht overgaan naar het origineel aan de buitenkant van de band
            let wgt = ((t.min(1.0 - t)) * 20.0).clamp(0.0, 1.0);
            m[i] * (1.0 - wgt) + v * wgt
        })
        .collect()
}

// ---------- toverstaf en kleurbereik ----------

fn diff(a: &[f32; 4], b: &[f32; 4]) -> f32 {
    let mut d = 0f32;
    for c in 0..3 {
        d = d.max((a[c].clamp(0.0, 1.0) - b[c].clamp(0.0, 1.0)).abs());
    }
    // transparantie telt mee
    d.max((a[3] - b[3]).abs())
}

/// Toverstaf: pixels die op minder dan `tol` (0..1) van de kleur van het beginpunt liggen.
pub fn wand(px: &[[f32; 4]], w: usize, h: usize, sx: usize, sy: usize, tol: f32, contiguous: bool, anti_alias: bool) -> Vec<f32> {
    let n = w * h;
    let seed = px[sy * w + sx];
    let inside = |i: usize| diff(&px[i], &seed) <= tol + 1e-6;
    let mut m = vec![0f32; n];
    if contiguous {
        let mut stack = vec![sy * w + sx];
        m[sy * w + sx] = 1.0;
        while let Some(i) = stack.pop() {
            let (x, y) = (i % w, i / w);
            let mut push = |j: usize| {
                if m[j] == 0.0 && inside(j) {
                    m[j] = 1.0;
                    stack.push(j);
                }
            };
            if x > 0 { push(i - 1); }
            if x + 1 < w { push(i + 1); }
            if y > 0 { push(i - w); }
            if y + 1 < h { push(i + w); }
        }
    } else {
        m.par_iter_mut().enumerate().for_each(|(i, v)| *v = if inside(i) { 1.0 } else { 0.0 });
    }
    if anti_alias {
        antialias(&mut m, w, h);
    }
    m
}

/// Vloeiende rand: randpixels krijgen het gemiddelde van hun 3x3-omgeving.
fn antialias(m: &mut [f32], w: usize, h: usize) {
    let src = m.to_vec();
    m.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        for x in 0..w {
            let v = src[y * w + x];
            let mut s = 0f32;
            let mut c = 0f32;
            let mut edge = false;
            for dy in -1i32..=1 {
                for dx in -1i32..=1 {
                    let (xx, yy) = (x as i32 + dx, y as i32 + dy);
                    if xx < 0 || yy < 0 || xx >= w as i32 || yy >= h as i32 {
                        continue;
                    }
                    let u = src[yy as usize * w + xx as usize];
                    if u != v {
                        edge = true;
                    }
                    s += u;
                    c += 1.0;
                }
            }
            if edge {
                row[x] = s / c;
            }
        }
    });
}

/// Kleurbereik: zachte selectie op basis van afstand tot een of meer gekozen kleuren.
/// `fuzz` (0..1) is de afstand waarbij de selectie wegvalt.
pub fn color_range(px: &[[f32; 4]], colors: &[[f32; 3]], fuzz: f32) -> Vec<f32> {
    let f = fuzz.max(1e-4);
    px.par_iter()
        .map(|p| {
            let mut best = 0f32;
            for c in colors {
                let mut d = 0f32;
                for k in 0..3 {
                    d = d.max((p[k].clamp(0.0, 1.0) - c[k].clamp(0.0, 1.0)).abs());
                }
                // volledig binnen de helft, daarna lineair aflopend tot fuzz
                let v = if d <= f * 0.5 { 1.0 } else { (1.0 - (d - f * 0.5) / (f * 0.5)).clamp(0.0, 1.0) };
                best = best.max(v);
            }
            best * p[3].clamp(0.0, 1.0)
        })
        .collect()
}

// ---------- retoucheren (membraan / naadloos klonen) ----------

/// Glad "membraan" D over de onbekende pixels: harmonisch (Laplace = 0) en gelijk aan de
/// gegeven waarden op de bekende pixels. Opgelost met SOR, met een beginschatting uit een
/// grovere schaal (cascadisch). Zelfde idee als "Coordinates for Instant Image Cloning"
/// (Farbman e.a. 2009) en Poisson-beeldbewerking (Pérez e.a. 2003).
pub fn membrane(known: &[bool], val: &[[f32; 4]], w: usize, h: usize) -> Vec<[f32; 4]> {
    let n = w * h;
    let mut d: Vec<[f32; 4]> = (0..n).map(|i| if known[i] { val[i] } else { [0.0; 4] }).collect();
    let unknown: Vec<usize> = (0..n).filter(|&i| !known[i]).collect();
    if unknown.is_empty() {
        return d;
    }
    if unknown.len() == n {
        return d; // niets bekend: geen correctie
    }
    let iters;
    if w > 24 && h > 24 {
        // grovere schaal: bekend als een van de vier kinderen bekend is (gemiddelde daarvan)
        let (cw, chh) = ((w + 1) / 2, (h + 1) / 2);
        let mut ck = vec![false; cw * chh];
        let mut cv = vec![[0f32; 4]; cw * chh];
        for cy in 0..chh {
            for cx in 0..cw {
                let mut s = [0f32; 4];
                let mut c = 0f32;
                for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                    let (x, y) = (cx * 2 + dx, cy * 2 + dy);
                    if x < w && y < h && known[y * w + x] {
                        let v = val[y * w + x];
                        for k in 0..4 {
                            s[k] += v[k];
                        }
                        c += 1.0;
                    }
                }
                if c > 0.0 {
                    ck[cy * cw + cx] = true;
                    cv[cy * cw + cx] = [s[0] / c, s[1] / c, s[2] / c, s[3] / c];
                }
            }
        }
        let cd = membrane(&ck, &cv, cw, chh);
        for &i in &unknown {
            let (x, y) = (i % w, i / w);
            d[i] = cd[(y / 2).min(chh - 1) * cw + (x / 2).min(cw - 1)];
        }
        iters = 40;
    } else {
        // klein: begin met het gemiddelde van de bekende waarden
        let mut s = [0f32; 4];
        let mut c = 0f32;
        for i in 0..n {
            if known[i] {
                for k in 0..4 {
                    s[k] += val[i][k];
                }
                c += 1.0;
            }
        }
        for &i in &unknown {
            d[i] = [s[0] / c, s[1] / c, s[2] / c, s[3] / c];
        }
        iters = 300;
    }
    let omega = 1.85f32;
    for _ in 0..iters {
        for &i in &unknown {
            let (x, y) = (i % w, i / w);
            let mut s = [0f32; 4];
            let mut c = 0f32;
            let mut add = |j: usize| {
                let v = d[j];
                for k in 0..4 {
                    s[k] += v[k];
                }
                c += 1.0;
            };
            if x > 0 { add(i - 1); }
            if x + 1 < w { add(i + 1); }
            if y > 0 { add(i - w); }
            if y + 1 < h { add(i + w); }
            if c > 0.0 {
                let cur = &mut d[i];
                for k in 0..4 {
                    cur[k] += omega * (s[k] / c - cur[k]);
                }
            }
        }
    }
    d
}

/// Retoucheren: neemt de structuur van `src` maar past kleur en helderheid aan de omgeving
/// in `dest` aan. Binnen het masker (> 0) komt src + membraan(dest - src).
pub fn heal(mask: &[f32], dest: &[[f32; 4]], src: &[[f32; 4]], w: usize, h: usize) -> Vec<[f32; 4]> {
    let n = w * h;
    let known: Vec<bool> = mask.iter().map(|&m| m <= 1e-3).collect();
    let diff: Vec<[f32; 4]> = (0..n)
        .map(|i| {
            let (a, b) = (dest[i], src[i]);
            [a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3]]
        })
        .collect();
    let d = membrane(&known, &diff, w, h);
    (0..n)
        .map(|i| {
            if known[i] {
                dest[i]
            } else {
                let (s, c) = (src[i], d[i]);
                [s[0] + c[0], s[1] + c[1], s[2] + c[2], (s[3] + c[3]).clamp(0.0, 1.0)]
            }
        })
        .collect()
}

/// Snel retoucheren zonder bron: zoekt rond de plek een stuk beeld waarvan de rand het best
/// overeenkomt met de rand van de plek, en retoucheert daarmee. Lukt dat niet (te weinig ruimte),
/// dan wordt de plek glad opgevuld vanuit de rand.
pub fn spot_heal(mask: &[f32], dest: &[[f32; 4]], w: usize, h: usize) -> Vec<[f32; 4]> {
    let n = w * h;
    let inside: Vec<bool> = mask.iter().map(|&m| m > 1e-3).collect();
    let (mut x0, mut y0, mut x1, mut y1) = (usize::MAX, usize::MAX, 0usize, 0usize);
    for i in 0..n {
        if inside[i] {
            let (x, y) = (i % w, i / w);
            x0 = x0.min(x);
            y0 = y0.min(y);
            x1 = x1.max(x);
            y1 = y1.max(y);
        }
    }
    if x0 == usize::MAX {
        return dest.to_vec();
    }
    // ring van bekende pixels rond de plek (tot 4 px), om kandidaten te vergelijken
    let seed: Vec<bool> = inside.clone();
    let dist = distance(&seed, w, h);
    let ring: Vec<usize> = (y0.saturating_sub(4)..(y1 + 5).min(h))
        .flat_map(|y| (x0.saturating_sub(4)..(x1 + 5).min(w)).map(move |x| y * w + x))
        .filter(|&i| !inside[i] && dist[i] <= 4.0)
        .collect();
    let (bw, bh) = ((x1 - x0 + 1) as f32, (y1 - y0 + 1) as f32);
    let mut best: Option<(f32, isize, isize)> = None;
    for &scale in &[1.15f32, 1.6, 2.2] {
        let r = bw.max(bh) * scale + 6.0;
        for k in 0..24 {
            let a = k as f32 / 24.0 * std::f32::consts::TAU;
            let (dx, dy) = ((a.cos() * r).round() as isize, (a.sin() * r).round() as isize);
            // het verschoven gebied (plek + ring) moet binnen het beeld liggen en buiten de plek
            let (sx0, sy0) = (x0 as isize - 4 + dx, y0 as isize - 4 + dy);
            let (sx1, sy1) = (x1 as isize + 4 + dx, y1 as isize + 4 + dy);
            if sx0 < 0 || sy0 < 0 || sx1 >= w as isize || sy1 >= h as isize {
                continue;
            }
            let mut overlap = false;
            let mut ssd = 0f32;
            for &i in &ring {
                let (x, y) = ((i % w) as isize + dx, (i / w) as isize + dy);
                let j = y as usize * w + x as usize;
                if inside[j] {
                    overlap = true;
                    break;
                }
                let (p, q) = (dest[i], dest[j]);
                ssd += (p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2);
            }
            if overlap {
                continue;
            }
            // de plek zelf mag ook niet over de plek vallen
            let mut hits = false;
            'outer: for y in y0..=y1 {
                for x in x0..=x1 {
                    if inside[y * w + x] {
                        let (xx, yy) = (x as isize + dx, y as isize + dy);
                        if inside[yy as usize * w + xx as usize] {
                            hits = true;
                            break 'outer;
                        }
                    }
                }
            }
            if hits {
                continue;
            }
            // kleine voorkeur voor dichtbij
            let score = ssd / ring.len().max(1) as f32 * (1.0 + 0.05 * scale);
            if best.map_or(true, |b| score < b.0) {
                best = Some((score, dx, dy));
            }
        }
        if best.is_some() {
            break;
        }
    }
    match best {
        Some((_, dx, dy)) => {
            let src: Vec<[f32; 4]> = (0..n)
                .map(|i| {
                    let (x, y) = ((i % w) as isize + dx, (i / w) as isize + dy);
                    if x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h { dest[y as usize * w + x as usize] } else { dest[i] }
                })
                .collect();
            heal(mask, dest, &src, w, h)
        }
        None => {
            let known: Vec<bool> = inside.iter().map(|&b| !b).collect();
            membrane(&known, dest, w, h)
        }
    }
}

// ---------- kleurranden wegwerken ----------

/// Vult gaten in `val` (waar `known` onwaar is) met een vloeiend gemiddelde van wat er het dichtst
/// bij ligt: telkens halveren met alleen de bekende pixels, en van grof naar fijn terugvullen.
fn pull_push(known: &[bool], val: &[[f32; 3]], w: usize, h: usize) -> Vec<[f32; 3]> {
    if w <= 1 && h <= 1 || known.iter().all(|&k| k) {
        return val.to_vec();
    }
    let (cw, ch) = (w.div_ceil(2), h.div_ceil(2));
    let coarse: Vec<([f32; 3], bool)> = (0..cw * ch).into_par_iter().map(|i| {
        let (cx, cy) = (i % cw, i / cw);
        let (mut s, mut n) = ([0f32; 3], 0f32);
        for y in cy * 2..(cy * 2 + 2).min(h) {
            for x in cx * 2..(cx * 2 + 2).min(w) {
                let k = y * w + x;
                if known[k] {
                    for c in 0..3 { s[c] += val[k][c]; }
                    n += 1.0;
                }
            }
        }
        if n > 0.0 { (s.map(|v| v / n), true) } else { ([0.0; 3], false) }
    }).collect();
    let ck: Vec<bool> = coarse.iter().map(|c| c.1).collect();
    let cv: Vec<[f32; 3]> = coarse.iter().map(|c| c.0).collect();
    drop(coarse);
    let full = pull_push(&ck, &cv, cw, ch);
    (0..w * h).into_par_iter().map(|i| {
        if known[i] {
            return val[i];
        }
        let (x, y) = (((i % w) as f32 - 0.5) / 2.0, ((i / w) as f32 - 0.5) / 2.0);
        let (x0, y0) = (x.floor(), y.floor());
        let (fx, fy) = (x - x0, y - y0);
        let at = |xx: f32, yy: f32| full[(yy.clamp(0.0, ch as f32 - 1.0) as usize) * cw + xx.clamp(0.0, cw as f32 - 1.0) as usize];
        let (a, b, c, d) = (at(x0, y0), at(x0 + 1.0, y0), at(x0, y0 + 1.0), at(x0 + 1.0, y0 + 1.0));
        std::array::from_fn(|k| (a[k] * (1.0 - fx) + b[k] * fx) * (1.0 - fy) + (c[k] * (1.0 - fx) + d[k] * fx) * fy)
    }).collect()
}

/// Kleurranden van de oude achtergrond wegwerken: de kleur langs de rand komt van verder binnenin.
/// `mask`: het laagmasker (telt mee voor wat de rand is). `width`: hoe ver de waas naar binnen komt.
/// `matte`: eerst een zwarte (0) of witte (1) achtergrond uit de halfdoorzichtige pixels rekenen.
pub fn defringe(mask: &[f32], px: &[[f32; 4]], w: usize, h: usize, width: f32, amount: f32, matte: Option<f32>) -> Vec<[f32; 4]> {
    let mut out = px.to_vec();
    let a: Vec<f32> = px.par_iter().zip(mask).map(|(p, m)| p[3] * m).collect();
    if let Some(bg) = matte {
        out.par_iter_mut().zip(&a).for_each(|(p, &a)| {
            if a > 0.004 && a < 0.999 {
                for v in &mut p[..3] {
                    *v += (((*v - (1.0 - a) * bg) / a).max(0.0) - *v) * amount;
                }
            }
        });
        return out;
    }
    let solid: Vec<bool> = a.par_iter().map(|&v| v >= 0.98).collect();
    let open: Vec<bool> = solid.par_iter().map(|&v| !v).collect();
    if !open.iter().any(|&v| v) {
        return out;
    }
    let inner = distance(&open, w, h); // afstand tot de rand, binnen het ondoorzichtige deel
    let seen: Vec<bool> = a.par_iter().map(|&v| v > 0.0).collect();
    let outer = distance(&seen, w, h);
    let mut known: Vec<bool> = inner.par_iter().map(|&d| d > width).collect();
    if !known.iter().any(|&v| v) {
        known = solid; // alles is dunner dan de rand: dan maar van de dekkende pixels
        if !known.iter().any(|&v| v) {
            return out;
        }
    }
    let rgb: Vec<[f32; 3]> = px.par_iter().map(|p| [p[0], p[1], p[2]]).collect();
    let fill = pull_push(&known, &rgb, w, h);
    out.par_iter_mut().enumerate().for_each(|(i, p)| {
        // tot net buiten de rand, zodat vervagen of verschalen later geen oude kleur binnenhaalt
        if known[i] || outer[i] > 3.0 {
            return;
        }
        let t = if inner[i] <= 0.0 { 1.0 } else { 1.0 - (inner[i] - 1.0).max(0.0) / width.max(1.0) };
        let t = (t * t * (3.0 - 2.0 * t)).clamp(0.0, 1.0) * amount;
        for c in 0..3 {
            p[c] += (fill[i][c] - p[c]) * t;
        }
    });
    out
}

// ---------- kleur vervagen (frequentiescheiding) ----------

/// Gaussische vervaging van RGBA met voorvermenigvuldigde alfa (geen donkere randen).
pub fn blur_rgba(px: &mut [[f32; 4]], w: usize, h: usize, sigma: f32) {
    let n = w * h;
    let mut chans: Vec<Vec<f32>> = (0..4)
        .map(|c| (0..n).map(|i| if c == 3 { px[i][3] } else { px[i][c] * px[i][3] }).collect())
        .collect();
    chans.par_iter_mut().for_each(|ch| gaussian(ch, w, h, sigma));
    px.par_iter_mut().enumerate().for_each(|(i, p)| {
        let a = chans[3][i];
        if a > 1e-6 {
            *p = [chans[0][i] / a, chans[1][i] / a, chans[2][i] / a, a];
        } else {
            *p = [0.0, 0.0, 0.0, 0.0];
        }
    });
}

/// Frequentiescheiding: lage frequentie = vervaagde laag, hoge frequentie = 0.5·(origineel − laag) + 0.5,
/// bedoeld voor overvloeimodus "lineair licht" (laag + 2·hoog − 1 = origineel). Alfa van hoog = alfa van het origineel.
pub fn freq_sep(px: &[[f32; 4]], w: usize, h: usize, sigma: f32) -> (Vec<[f32; 4]>, Vec<[f32; 4]>) {
    let mut low = px.to_vec();
    blur_rgba(&mut low, w, h, sigma);
    let high: Vec<[f32; 4]> = px
        .par_iter()
        .zip(low.par_iter())
        .map(|(o, l)| {
            if o[3] <= 1e-6 {
                return [0.5, 0.5, 0.5, 0.0];
            }
            // waar de vervaagde laag (bijna) doorzichtig is, de originele kleur als basis nemen
            let base = |c: usize| if l[3] > 1e-6 { l[c] } else { o[c] };
            let f = |c: usize| (0.5 * (o[c] - base(c)) + 0.5).clamp(0.0, 1.0);
            [f(0), f(1), f(2), o[3]]
        })
        .collect();
    (low, high)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gaussian_houdt_som_en_vlak() {
        let (w, h) = (64, 48);
        let mut v = vec![0.5f32; w * h];
        gaussian(&mut v, w, h, 5.0);
        assert!(v.iter().all(|x| (x - 0.5).abs() < 1e-5));
        let mut d = vec![0f32; w * h];
        d[24 * w + 32] = 1.0;
        gaussian(&mut d, w, h, 3.0);
        let s: f32 = d.iter().sum();
        assert!((s - 1.0).abs() < 1e-3, "som {s}");
        // spreiding ongeveer sigma^2 in x
        let var: f32 = (0..w * h).map(|i| d[i] * ((i % w) as f32 - 32.0).powi(2)).sum();
        assert!((var - 9.0).abs() < 1.5, "variantie {var}");
    }

    #[test]
    fn afstand_klopt() {
        let (w, h) = (50, 40);
        let mut seed = vec![false; w * h];
        seed[20 * w + 25] = true;
        let d = distance(&seed, w, h);
        assert_eq!(d[20 * w + 25], 0.0);
        assert!((d[20 * w + 28] - 3.0).abs() < 1e-5);
        assert!((d[24 * w + 28] - 5.0).abs() < 1e-4);
    }

    #[test]
    fn uitbreiden_en_inkrimpen() {
        let (w, h) = (100, 100);
        let mut m = vec![0f32; w * h];
        for y in 40..60 {
            for x in 40..60 {
                m[y * w + x] = 1.0;
            }
        }
        let g = grow(&m, w, h, 10.0);
        assert_eq!(g[50 * w + 31], 1.0);
        assert_eq!(g[50 * w + 28], 0.0);
        // hoek is rond: (40-7, 40-7) ligt op afstand ~9.9 van de hoek -> half
        assert!(g[33 * w + 33] > 0.0 && g[33 * w + 33] < 1.0);
        let s = shrink(&m, w, h, 5.0);
        assert_eq!(s[50 * w + 45], 1.0);
        assert_eq!(s[50 * w + 43], 0.0);
        let b = border(&m, w, h, 6.0);
        assert!(b[50 * w + 40] > 0.9 && b[50 * w + 50] == 0.0 && b[50 * w + 30] == 0.0);
    }

    #[test]
    fn toverstaf_aaneengesloten() {
        let (w, h) = (20, 10);
        let mut px = vec![[0.2f32, 0.2, 0.2, 1.0]; w * h];
        for y in 0..h {
            px[y * w + 10] = [0.9, 0.9, 0.9, 1.0]; // muur
        }
        let a = wand(&px, w, h, 2, 2, 0.05, true, false);
        assert_eq!(a[5 * w + 5], 1.0);
        assert_eq!(a[5 * w + 15], 0.0);
        let b = wand(&px, w, h, 2, 2, 0.05, false, false);
        assert_eq!(b[5 * w + 15], 1.0);
        assert_eq!(b[5 * w + 10], 0.0);
    }

    #[test]
    fn rand_verfijnen_volgt_de_foto() {
        // links donker, rechts licht; de selectie heeft een grove rand 6 px te ver naar rechts
        let (w, h) = (80, 40);
        let px: Vec<[f32; 4]> = (0..w * h).map(|i| if i % w < 40 { [0.1, 0.1, 0.1, 1.0] } else { [0.9, 0.9, 0.9, 1.0] }).collect();
        let m: Vec<f32> = (0..w * h).map(|i| if i % w < 46 { 1.0 } else { 0.0 }).collect();
        let r = refine(&m, &px, w, h, 10, 1e-4, 0.0, 0.0);
        assert!(r[20 * w + 35] > 0.9, "binnen {}", r[20 * w + 35]);
        assert!(r[20 * w + 43] < 0.3, "na verfijnen buiten de rand {}", r[20 * w + 43]);
    }

    #[test]
    fn vervagen_rgba_geen_donkere_randen() {
        let (w, h) = (40, 20);
        let mut px: Vec<[f32; 4]> = (0..w * h).map(|i| if i % w < 20 { [1.0, 0.0, 0.0, 1.0] } else { [0.0, 0.0, 0.0, 0.0] }).collect();
        blur_rgba(&mut px, w, h, 3.0);
        let p = px[10 * w + 21];
        assert!(p[3] > 0.1 && p[3] < 0.9 && (p[0] - 1.0).abs() < 1e-4);
    }

    #[test]
    fn kleurrand_weg() {
        // rood vlak dat uit een groene achtergrond geknipt is: 4 px zachte rand, gemengd met groen
        let (w, h) = (80, 40);
        let px: Vec<[f32; 4]> = (0..w * h).map(|i| {
            let a = ((50.0 - (i % w) as f32) / 4.0).clamp(0.0, 1.0);
            [0.8 * a + 0.1 * (1.0 - a), 0.1 * a + 0.9 * (1.0 - a), 0.1, a]
        }).collect();
        let ones = vec![1.0; w * h];
        let o = defringe(&ones, &px, w, h, 2.0, 1.0, None);
        for x in 0..50 {
            let p = o[20 * w + x];
            assert!((p[0] - 0.8).abs() < 0.02 && (p[1] - 0.1).abs() < 0.02, "{x} {p:?}");
            assert_eq!(p[3], px[20 * w + x][3]);
        }
        assert_eq!(o[20 * w + 10], px[20 * w + 10]);
        assert_eq!(o[20 * w + 70], px[20 * w + 70]);
        // witte waas eruit rekenen
        let white: Vec<[f32; 4]> = px.iter().map(|p| [0.2 * p[3] + 1.0 - p[3], 0.3 * p[3] + 1.0 - p[3], 0.4 * p[3] + 1.0 - p[3], p[3]]).collect();
        let o = defringe(&ones, &white, w, h, 2.0, 1.0, Some(1.0));
        assert!((o[20 * w + 48][0] - 0.2).abs() < 1e-3);
    }

    #[test]
    fn retoucheren_past_kleur_aan_omgeving() {
        // bestemming: verloop van 0.2 naar 0.6; bron: vlak 0.9 met een donker stipje in het midden
        let (w, h) = (60, 40);
        let dest: Vec<[f32; 4]> = (0..w * h).map(|i| { let v = 0.2 + 0.4 * (i % w) as f32 / w as f32; [v, v, v, 1.0] }).collect();
        let src: Vec<[f32; 4]> = (0..w * h).map(|i| { let (x, y) = (i % w, i / w); if x == 30 && y == 20 { [0.5, 0.5, 0.5, 1.0] } else { [0.9, 0.9, 0.9, 1.0] } }).collect();
        let mask: Vec<f32> = (0..w * h).map(|i| { let (x, y) = ((i % w) as f32 - 30.0, (i / w) as f32 - 20.0); if x * x + y * y < 100.0 { 1.0 } else { 0.0 } }).collect();
        let out = heal(&mask, &dest, &src, w, h);
        // rond het stipje sluit het resultaat aan op het verloop
        let at = |x: usize, y: usize| out[y * w + x][0];
        let want = |x: usize| 0.2 + 0.4 * x as f32 / w as f32;
        assert!((at(25, 20) - want(25)).abs() < 0.02, "links {} {}", at(25, 20), want(25));
        assert!((at(35, 20) - want(35)).abs() < 0.02, "rechts {} {}", at(35, 20), want(35));
        // de structuur (het stipje) blijft: 0.4 donkerder dan de omgeving
        assert!((at(31, 20) - at(30, 20) - 0.4).abs() < 0.03, "stip {} {}", at(30, 20), at(31, 20));
        // buiten het masker ongewijzigd
        assert_eq!(out[0], dest[0]);
    }

    #[test]
    fn snel_retoucheren_haalt_vlek_weg() {
        // ruis-achtige textuur met een zwarte vlek in het midden
        let (w, h) = (120, 100);
        let dest: Vec<[f32; 4]> = (0..w * h)
            .map(|i| {
                let (x, y) = ((i % w) as f32, (i / w) as f32);
                let v = 0.5 + 0.1 * ((x * 0.7).sin() * (y * 0.9).cos());
                if (x - 60.0).powi(2) + (y - 50.0).powi(2) < 25.0 { [0.0, 0.0, 0.0, 1.0] } else { [v, v, v, 1.0] }
            })
            .collect();
        let mask: Vec<f32> = (0..w * h).map(|i| { let (x, y) = ((i % w) as f32 - 60.0, (i / w) as f32 - 50.0); if x * x + y * y < 64.0 { 1.0 } else { 0.0 } }).collect();
        let out = spot_heal(&mask, &dest, w, h);
        let c = out[50 * w + 60][0];
        assert!(c > 0.35 && c < 0.65, "vlek niet weg: {c}");
        assert_eq!(out[0], dest[0]);
    }

    #[test]
    #[ignore]
    fn snelheid_33mp() {
        let (w, h) = (7008, 4672);
        let m: Vec<f32> = (0..w * h).map(|i| if (i % w) > 1000 && (i / w) > 800 && (i % w) < 6000 && (i / w) < 4000 { 1.0 } else { 0.0 }).collect();
        let px: Vec<[f32; 4]> = (0..w * h).map(|i| { let v = (i % w) as f32 / w as f32; [v, 0.5, 1.0 - v, 1.0] }).collect();
        let t = std::time::Instant::now();
        let mut g = m.clone();
        gaussian(&mut g, w, h, 20.0);
        eprintln!("doezelen 20: {:?}", t.elapsed());
        let t = std::time::Instant::now();
        let _ = grow(&m, w, h, 30.0);
        eprintln!("uitbreiden 30: {:?}", t.elapsed());
        let t = std::time::Instant::now();
        let _ = refine(&m, &px, w, h, 10, 1e-3, 0.0, 0.0);
        eprintln!("verfijnen 10: {:?}", t.elapsed());
        let t = std::time::Instant::now();
        let _ = wand(&px, w, h, 10, 10, 0.1, true, true);
        eprintln!("toverstaf: {:?}", t.elapsed());
    }

    #[test]
    fn frequentiescheiding_reconstrueert_origineel() {
        let (w, h) = (96, 80);
        let px: Vec<[f32; 4]> = (0..w * h)
            .map(|i| {
                let (x, y) = ((i % w) as f32, (i / w) as f32);
                let t = ((x * 0.7).sin() * 0.2 + (y * 0.05).cos() * 0.3 + 0.5).clamp(0.0, 1.0);
                [t, 1.0 - t, (t * 0.5 + 0.2), 1.0]
            })
            .collect();
        let (low, high) = freq_sep(&px, w, h, 4.0);
        let mut max_err = 0f32;
        for i in 0..w * h {
            for c in 0..3 {
                let r = (low[i][c] + 2.0 * high[i][c] - 1.0).clamp(0.0, 1.0);
                max_err = max_err.max((r - px[i][c]).abs());
            }
        }
        assert!(max_err < 1e-4, "fout {max_err}");
        // de lage frequentie is gladder dan het origineel
        let rough = |v: &[[f32; 4]]| (1..w).map(|x| (v[40 * w + x][0] - v[40 * w + x - 1][0]).abs()).sum::<f32>();
        assert!(rough(&low) < rough(&px) * 0.3);
    }
}

/// Schittering of weerspiegeling verminderen: het lage-frequentiedeel (glans, vlek, weerspiegeling)
/// binnen het masker wordt vervangen door wat de omgeving doet vermoeden (membraan vanaf de rand);
/// de fijne structuur (lak, glas, textuur) blijft staan.
pub fn deglare(mask: &[f32], px: &[[f32; 4]], w: usize, h: usize, sigma: f32, amount: f32) -> Vec<[f32; 4]> {
    let mut low = px.to_vec();
    blur_rgba(&mut low, w, h, sigma);
    let known: Vec<bool> = mask.iter().map(|&m| m < 0.02).collect();
    if known.iter().all(|&k| k) || !known.iter().any(|&k| k) {
        return px.to_vec();
    }
    let target = membrane(&known, &low, w, h);
    px.iter()
        .enumerate()
        .map(|(i, p)| {
            let k = mask[i].clamp(0.0, 1.0) * amount;
            [0, 1, 2].map(|c| p[c] + (target[i][c] - low[i][c]) * k).into_iter().chain([p[3]]).collect::<Vec<f32>>().try_into().unwrap()
        })
        .collect()
}

#[cfg(test)]
mod deglare_tests {
    #[test]
    fn vlek_weg_structuur_blijft() {
        let (w, h) = (80, 80);
        // grijs met fijne strepen; in het midden een heldere vlek
        let px: Vec<[f32; 4]> = (0..w * h)
            .map(|i| {
                let (x, y) = (i % w, i / w);
                let s = if x % 2 == 0 { 0.05 } else { -0.05 };
                let d2 = ((x as f32 - 40.0).powi(2) + (y as f32 - 40.0).powi(2)) / 100.0;
                let v = 0.4 + s + 0.4 * (-d2).exp();
                [v, v, v, 1.0]
            })
            .collect();
        let mask: Vec<f32> = (0..w * h).map(|i| if ((i % w) as f32 - 40.0).hypot((i / w) as f32 - 40.0) < 20.0 { 1.0 } else { 0.0 }).collect();
        let o = super::deglare(&mask, &px, w, h, 2.0, 1.0);
        let c = 40 * w + 40;
        assert!(o[c][0] < 0.55, "vlek nog te licht: {}", o[c][0]);
        // de strepen blijven: buren verschillen nog
        assert!((o[c][0] - o[c + 1][0]).abs() > 0.05);
    }
}
