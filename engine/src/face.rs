//! Gezichten: vinden, 478 punten per gezicht en uitdrukking (ogen dicht, glimlach).
//! Modellen: MediaPipe Face Landmarker van Google (Apache-2.0), omgezet naar ONNX en meegeleverd.
//! Gebruikt voor de selectiehulp, portretretouche en gezichtsbewust uitvloeien.
use crate::ai::{self, Input};
use anyhow::{Result, anyhow};
use rayon::prelude::*;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

pub type P = [f32; 2];

pub struct Face {
    /// 478 punten in beeldpixels
    pub pts: Vec<P>,
    /// zekerheid van het puntenmodel (0..1)
    pub score: f32,
    /// 52 uitdrukkingswaarden (0..1)
    pub blend: Vec<f32>,
}

/// Welke punten het uitdrukkingsmodel krijgt (uit face_blendshapes_graph.cc van MediaPipe).
const SUBSET: [usize; 146] = [
    0, 1, 4, 5, 6, 7, 8, 10, 13, 14, 17, 21, 33, 37, 39, 40, 46, 52, 53, 54, 55, 58, 61, 63, 65, 66, 67, 70, 78, 80, 81, 82, 84, 87,
    88, 91, 93, 95, 103, 105, 107, 109, 127, 132, 133, 136, 144, 145, 146, 148, 149, 150, 152, 153, 154, 155, 157, 158, 159, 160,
    161, 162, 163, 168, 172, 173, 176, 178, 181, 185, 191, 195, 197, 234, 246, 249, 251, 263, 267, 269, 270, 276, 282, 283, 284,
    285, 288, 291, 293, 295, 296, 297, 300, 308, 310, 311, 312, 314, 317, 318, 321, 323, 324, 332, 334, 336, 338, 356, 361, 362,
    365, 373, 374, 375, 377, 378, 379, 380, 381, 382, 384, 385, 386, 387, 388, 389, 390, 397, 398, 400, 402, 405, 409, 415, 454,
    466, 468, 469, 470, 471, 472, 473, 474, 475, 476, 477,
];
const BLINK: [usize; 2] = [9, 10];
const SMILE: [usize; 2] = [44, 45];

pub const OVAL: [usize; 36] = [
    10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58,
    132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];
/// Oog links in beeld (rechteroog van de persoon) en rechts in beeld, rondom.
pub const EYE_A: [usize; 16] = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
pub const EYE_B: [usize; 16] = [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398];
const BROW_A: [usize; 10] = [46, 53, 52, 65, 55, 107, 66, 105, 63, 70];
const BROW_B: [usize; 10] = [276, 283, 282, 295, 285, 336, 296, 334, 293, 300];
pub const LIPS_OUT: [usize; 20] = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
const LIPS_IN: [usize; 20] = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];

fn dist(a: P, b: P) -> f32 {
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt()
}
pub fn mean(p: &[P]) -> P {
    let n = p.len().max(1) as f32;
    [p.iter().map(|q| q[0]).sum::<f32>() / n, p.iter().map(|q| q[1]).sum::<f32>() / n]
}
fn bbox(p: &[P]) -> [f32; 4] {
    p.iter().fold([f32::MAX, f32::MAX, f32::MIN, f32::MIN], |b, q| [b[0].min(q[0]), b[1].min(q[1]), b[2].max(q[0]), b[3].max(q[1])])
}

impl Face {
    pub fn get(&self, idx: &[usize]) -> Vec<P> {
        idx.iter().map(|&i| self.pts[i]).collect()
    }
    /// Hoe dicht de ogen zijn (0 open, 1 dicht), het meest gesloten oog telt.
    pub fn blink(&self) -> f32 {
        let m = BLINK.map(|i| self.blend.get(i).copied().unwrap_or(0.0));
        // bij een gezicht van opzij is het verste oog onbetrouwbaar: neem dan het breedste oog
        let (a, b) = (dist(self.pts[33], self.pts[133]), dist(self.pts[362], self.pts[263]));
        // blendshape "links" is het linkeroog van de persoon (rechts in beeld, oog B)
        if a > b * 1.8 {
            m[1]
        } else if b > a * 1.8 {
            m[0]
        } else {
            m[0].max(m[1])
        }
    }
    pub fn smile(&self) -> f32 {
        SMILE.iter().map(|&i| self.blend.get(i).copied().unwrap_or(0.0)).sum::<f32>() / 2.0
    }
    pub fn bounds(&self) -> [f32; 4] {
        bbox(&self.get(&OVAL))
    }
}

/// Uitsnede: midden, grootte (zijde in beeldpixels) en draaihoek.
#[derive(Clone, Copy)]
struct Roi {
    c: P,
    size: f32,
    a: f32,
}
impl Roi {
    fn at(&self, u: f32, v: f32) -> P {
        let (x, y) = ((u - 0.5) * self.size, (v - 0.5) * self.size);
        let (s, c) = self.a.sin_cos();
        [self.c[0] + x * c - y * s, self.c[1] + x * s + y * c]
    }
}

/// Bemonstert de uitsnede op n×n (NHWC), met middelen bij sterk verkleinen; buiten beeld is zwart.
fn sample(px: &[[u8; 4]], w: usize, h: usize, r: Roi, n: usize, lo: f32, hi: f32) -> Vec<f32> {
    let step = r.size / n as f32;
    let ss = (step.ceil() as usize).clamp(1, 6);
    let mut out = vec![0f32; n * n * 3];
    out.par_chunks_mut(n * 3).enumerate().for_each(|(j, row)| {
        for i in 0..n {
            let mut acc = [0f32; 3];
            for sy in 0..ss {
                for sx in 0..ss {
                    let p = r.at((i as f32 + (sx as f32 + 0.5) / ss as f32) / n as f32, (j as f32 + (sy as f32 + 0.5) / ss as f32) / n as f32);
                    let (fx, fy) = (p[0] - 0.5, p[1] - 0.5);
                    let (x0, y0) = (fx.floor(), fy.floor());
                    let (tx, ty) = (fx - x0, fy - y0);
                    for (dx, dy, k) in [(0, 0, (1.0 - tx) * (1.0 - ty)), (1, 0, tx * (1.0 - ty)), (0, 1, (1.0 - tx) * ty), (1, 1, tx * ty)] {
                        let (x, y) = (x0 as i64 + dx, y0 as i64 + dy);
                        if x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h {
                            let q = px[y as usize * w + x as usize];
                            for c in 0..3 {
                                acc[c] += q[c] as f32 * k;
                            }
                        }
                    }
                }
            }
            for c in 0..3 {
                row[i * 3 + c] = lo + acc[c] / (255.0 * (ss * ss) as f32) * (hi - lo);
            }
        }
    });
    out
}

struct Det {
    b: [f32; 4],
    eyes: [P; 2],
    score: f32,
}

/// Het zoekmodel op één vierkant van het beeld.
fn detect_in(dir: &Path, px: &[[u8; 4]], w: usize, h: usize, r: Roi, out: &mut Vec<Det>) -> Result<()> {
    const N: usize = 128;
    let res = ai::run(&dir.join("face_detector.onnx"), vec![("input", Input::F32(vec![1, N as i64, N as i64, 3], sample(px, w, h, r, N, -1.0, 1.0)))])?;
    let (reg, cls) = (res.get("regressors").ok_or_else(|| anyhow!("onverwachte uitvoer van het gezichtsmodel"))?, res.get("classificators").ok_or_else(|| anyhow!("onverwachte uitvoer van het gezichtsmodel"))?);
    let mut k = 0;
    for (grid, per) in [(16usize, 2usize), (8, 6)] {
        for gy in 0..grid {
            for gx in 0..grid {
                for _ in 0..per {
                    let s = 1.0 / (1.0 + (-cls.1[k].clamp(-100.0, 100.0)).exp());
                    if s > 0.5 {
                        let v = &reg.1[k * 16..k * 16 + 16];
                        let (ax, ay) = ((gx as f32 + 0.5) / grid as f32, (gy as f32 + 0.5) / grid as f32);
                        let n = N as f32;
                        let (cx, cy, bw, bh) = (v[0] / n + ax, v[1] / n + ay, v[2] / n, v[3] / n);
                        let (p, q) = (r.at(cx - bw / 2.0, cy - bh / 2.0), r.at(cx + bw / 2.0, cy + bh / 2.0));
                        out.push(Det { b: [p[0], p[1], q[0], q[1]], eyes: [r.at(v[4] / n + ax, v[5] / n + ay), r.at(v[6] / n + ax, v[7] / n + ay)], score: s });
                    }
                    k += 1;
                }
            }
        }
    }
    Ok(())
}

/// Overlap als deel van het kleinste vak (vangt ook een half gezicht aan een tegelrand).
fn overlap(a: &[f32; 4], b: &[f32; 4]) -> f32 {
    let iw = (a[2].min(b[2]) - a[0].max(b[0])).max(0.0);
    let ih = (a[3].min(b[3]) - a[1].max(b[1])).max(0.0);
    let ar = |r: &[f32; 4]| ((r[2] - r[0]) * (r[3] - r[1])).max(1e-6);
    iw * ih / ar(a).min(ar(b))
}

fn landmarks(dir: &Path, px: &[[u8; 4]], w: usize, h: usize, r: Roi) -> Result<(Vec<P>, f32)> {
    let res = ai::run(&dir.join("face_landmarks_detector.onnx"), vec![("input_12", Input::F32(vec![1, 256, 256, 3], sample(px, w, h, r, 256, 0.0, 1.0)))])?;
    let bad = || anyhow!("onverwachte uitvoer van het gezichtsmodel");
    let v = &res.get("Identity").ok_or_else(bad)?.1;
    let s = res.get("Identity_1").and_then(|x| x.1.first().copied()).ok_or_else(bad)?;
    if v.len() < 478 * 3 {
        return Err(bad());
    }
    Ok(((0..478).map(|i| r.at(v[i * 3] / 256.0, v[i * 3 + 1] / 256.0)).collect(), s))
}

fn roi_of(b: [f32; 4], e0: P, e1: P) -> Roi {
    Roi { c: [(b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0], size: (b[2] - b[0]).max(b[3] - b[1]) * 1.5, a: (e1[1] - e0[1]).atan2(e1[0] - e0[0]) }
}

/// Vindt alle gezichten: eerst het hele beeld, daarna overlappende stukken voor kleinere gezichten.
pub fn detect(dir: &Path, px: &[[u8; 4]], w: usize, h: usize) -> Result<Vec<Face>> {
    let mut det = Vec::new();
    let (fw, fh) = (w as f32, h as f32);
    let full = Roi { c: [fw / 2.0, fh / 2.0], size: fw.max(fh), a: 0.0 };
    detect_in(dir, px, w, h, full, &mut det)?;
    for div in [2.0f32, 4.0] {
        let side = fw.max(fh) / div;
        if side < 96.0 {
            break;
        }
        let steps = |l: f32| if l <= side { 1 } else { ((l - side) / (side * 0.65)).ceil() as usize + 1 };
        let (nx, ny) = (steps(fw), steps(fh));
        let pos = |i: usize, n: usize, l: f32| if n == 1 { l / 2.0 } else { side / 2.0 + (l - side) * i as f32 / (n - 1) as f32 };
        for y in 0..ny {
            for x in 0..nx {
                detect_in(dir, px, w, h, Roi { c: [pos(x, nx, fw), pos(y, ny, fh)], size: side, a: 0.0 }, &mut det)?;
            }
        }
    }
    det.sort_by(|a, b| b.score.total_cmp(&a.score));
    let mut keep: Vec<Det> = Vec::new();
    for d in det {
        if !keep.iter().any(|k| overlap(&k.b, &d.b) > 0.4) {
            keep.push(d);
        }
    }
    let mut faces: Vec<Face> = Vec::new();
    for d in keep.into_iter().take(60) {
        let (_, s) = landmarks(dir, px, w, h, roi_of(d.b, d.eyes[0], d.eyes[1])).and_then(|(p, s)| {
            // tweede keer, nu recht en strak op de gevonden punten: duidelijk nauwkeuriger
            let r = roi_of(bbox(&p), p[33], p[263]);
            if s < 0.4 {
                return Ok((p, 0.0));
            }
            landmarks(dir, px, w, h, r).map(|(p, s)| {
                if s >= 0.5 {
                    faces.push(Face { pts: p.clone(), score: s, blend: vec![] });
                }
                (p, s)
            })
        })?;
        if s < 0.5 {
            continue;
        }
        // dubbele vondst (twee vakken, hetzelfde gezicht)
        let n = faces.len() - 1;
        let b = faces[n].bounds();
        if faces[..n].iter().any(|f| overlap(&f.bounds(), &b) > 0.5) {
            faces.pop();
            continue;
        }
        let inp: Vec<f32> = SUBSET.iter().flat_map(|&i| faces[n].pts[i]).collect();
        let res = ai::run(&dir.join("face_blendshapes.onnx"), vec![("serving_default_input_points:0", Input::F32(vec![1, 146, 2], inp))])?;
        faces[n].blend = res.into_values().next().map(|v| v.1).unwrap_or_default();
    }
    // grootste gezicht eerst
    faces.sort_by(|a, b| {
        let s = |f: &Face| f.bounds()[2] - f.bounds()[0];
        s(b).total_cmp(&s(a))
    });
    Ok(faces)
}

/// Samenvatting voor de selectiehulp; maten als deel van de beeldbreedte.
pub fn summary(faces: &[Face], w: usize) -> Value {
    json!(faces.iter().map(|f| {
        let b = f.bounds();
        json!({"size": (b[2] - b[0]) / w as f32, "blink": f.blink(), "smile": f.smile()})
    }).collect::<Vec<_>>())
}

fn model_dir(cmd: &Value) -> Result<PathBuf> {
    Ok(PathBuf::from(cmd["model"].as_str().ok_or_else(|| anyhow!("model ontbreekt"))?))
}

/// Gezichten in het klaargezette beeld van het document (sleutel `key`), als JSON.
pub fn faces_json(cmd: &Value) -> Result<Vec<u8>> {
    let dir = model_dir(cmd)?;
    let key = cmd["key"].as_str().unwrap_or_default();
    let faces = crate::smart::with_image(key, |w, h, px| detect(&dir, px, w, h))??;
    let v: Vec<Value> = faces.iter().map(|f| json!({"box": f.bounds(), "blink": f.blink(), "smile": f.smile(), "score": f.score, "pts": f.pts})).collect();
    Ok(serde_json::to_vec(&v)?)
}

/// Dekking (0..1) van een veelhoek over het vak, met 4×4 deelpunten.
fn fill(poly: &[P], r: [usize; 4], out: &mut [f32], sign: f32) {
    let [x0, y0, x1, _] = r;
    let rw = x1 - x0;
    out.par_chunks_mut(rw).enumerate().for_each(|(j, row)| {
        for s in 0..4 {
            let y = (y0 + j) as f32 + (s as f32 + 0.5) / 4.0;
            let mut xs: Vec<f32> = Vec::new();
            for i in 0..poly.len() {
                let (a, b) = (poly[i], poly[(i + 1) % poly.len()]);
                if (a[1] <= y) != (b[1] <= y) {
                    xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
                }
            }
            xs.sort_by(f32::total_cmp);
            for c in xs.chunks_exact(2) {
                let (a, b) = (c[0].max(x0 as f32), c[1].min(x1 as f32));
                if b <= a {
                    continue;
                }
                let i0 = a as usize - x0;
                for (i, o) in row.iter_mut().enumerate().skip(i0) {
                    let l = (x0 + i) as f32;
                    if l >= b {
                        break;
                    }
                    *o += sign * 0.25 * (b.min(l + 1.0) - a.max(l)).max(0.0);
                }
            }
        }
    });
    out.iter_mut().for_each(|v| *v = v.clamp(0.0, 1.0));
}

/// Veelhoek vergroten (k > 1) rond zijn midden.
fn grow(p: &[P], k: f32) -> Vec<P> {
    let c = mean(p);
    p.iter().map(|q| [c[0] + (q[0] - c[0]) * k, c[1] + (q[1] - c[1]) * k]).collect()
}

/// Masker van een deel van alle gezichten: `skin`, `eyes` of `teeth`.
/// Antwoord zoals `quick_select`: 4 × u32 (x, y, b, h op tegels) en half-waarden; breedte 0 = niets.
pub fn mask(cmd: &Value) -> Result<Vec<u8>> {
    let dir = model_dir(cmd)?;
    let key = cmd["key"].as_str().unwrap_or_default();
    let part = cmd["part"].as_str().unwrap_or("skin").to_string();
    let tile = cmd["tile"].as_u64().unwrap_or(512).max(1) as usize;
    crate::smart::with_image(key, |w, h, px| -> Result<Vec<u8>> {
        let faces = detect(&dir, px, w, h)?;
        Ok(mask_of(&faces, &part, px, w, h, tile))
    })?
}

fn mask_of(faces: &[Face], part: &str, px: &[[u8; 4]], w: usize, h: usize, tile: usize) -> Vec<u8> {
    let mut all = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
    for f in faces {
        let b = f.bounds();
        let m = (b[2] - b[0]) * 0.3;
        all = [all[0].min(b[0] - m), all[1].min(b[1] - m), all[2].max(b[2] + m), all[3].max(b[3] + m)];
    }
    if faces.is_empty() {
        return vec![0; 16];
    }
    let lo = |v: f32| (v.max(0.0) as usize / tile) * tile;
    let hi = |v: f32, l: usize| (v.max(0.0).ceil() as usize).div_ceil(tile).saturating_mul(tile).min(l);
    let r = [lo(all[0]), lo(all[1]), hi(all[2], w), hi(all[3], h)];
    if r[2] <= r[0] || r[3] <= r[1] {
        return vec![0; 16];
    }
    let (rw, rh) = (r[2] - r[0], r[3] - r[1]);
    let mut total = vec![0f32; rw * rh];
    for f in faces {
        let fb = f.bounds();
        let size = fb[2] - fb[0];
        let mg = size * 0.3;
        // klein vak rond dit gezicht: snel, ook bij groepsfoto's
        let q = [(fb[0] - mg).max(r[0] as f32) as usize, (fb[1] - mg).max(r[1] as f32) as usize, ((fb[2] + mg) as usize + 1).min(r[2]), ((fb[3] + mg) as usize + 1).min(r[3])];
        if q[2] <= q[0] || q[3] <= q[1] {
            continue;
        }
        let (qw, qh) = (q[2] - q[0], q[3] - q[1]);
        let mut m = vec![0f32; qw * qh];
        let at = |i: usize| px[(q[1] + i / qw) * w + q[0] + i % qw].map(|c| c as f32 / 255.0);
        match part {
            "eyes" => {
                for e in [&EYE_A, &EYE_B] {
                    // een dicht oog heeft niets om op te helderen
                    let p = f.get(e);
                    let b = bbox(&p);
                    if (b[3] - b[1]) > (b[2] - b[0]) * 0.12 {
                        fill(&p, q, &mut m, 1.0);
                    }
                }
                crate::ops::gaussian(&mut m, qw, qh, size * 0.004);
            }
            "teeth" => {
                let p = f.get(&LIPS_IN);
                // mond dicht: geen tanden
                if dist(f.pts[13], f.pts[14]) < size * 0.02 {
                    continue;
                }
                fill(&grow(&p, 1.02), q, &mut m, 1.0);
                // binnen de lippen: tanden zijn licht en weinig rood; tong, tandvlees en mondholte niet
                let lum = |c: [f32; 4]| 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
                let mut ls: Vec<f32> = (0..m.len()).filter(|&i| m[i] > 0.5).map(|i| lum(at(i))).collect();
                if ls.len() < 12 {
                    m.fill(0.0);
                    continue;
                }
                ls.sort_by(f32::total_cmp);
                let top = ls[ls.len() * 9 / 10];
                m.par_iter_mut().enumerate().for_each(|(i, v)| {
                    if *v > 0.0 {
                        let c = at(i);
                        let red = (c[0] - c[1]) / c[0].max(0.05);
                        let light = ((lum(c) / top.max(0.05) - 0.45) / 0.2).clamp(0.0, 1.0);
                        *v *= light * (1.0 - ((red - 0.22) / 0.12).clamp(0.0, 1.0));
                    }
                });
                crate::ops::gaussian(&mut m, qw, qh, size * 0.004);
            }
            _ => {
                fill(&f.get(&OVAL), q, &mut m, 1.0);
                // voorhoofd: het ovaal stopt onder de haarlijn, dat is precies goed voor de huid
                let mut cut = vec![0f32; m.len()];
                for (p, k) in [(&EYE_A[..], 1.35), (&EYE_B[..], 1.35), (&BROW_A[..], 1.1), (&BROW_B[..], 1.1), (&LIPS_OUT[..], 1.06)] {
                    fill(&grow(&f.get(p), k), q, &mut cut, 1.0);
                }
                crate::ops::gaussian(&mut m, qw, qh, size * 0.02);
                crate::ops::gaussian(&mut cut, qw, qh, size * 0.008);
                m.iter_mut().zip(&cut).for_each(|(a, b)| *a *= 1.0 - b);
            }
        }
        for y in 0..qh {
            for x in 0..qw {
                let o = &mut total[(q[1] - r[1] + y) * rw + q[0] - r[0] + x];
                *o = o.max(m[y * qw + x]);
            }
        }
    }
    if !total.iter().any(|&v| v > 0.3) {
        return vec![0; 16];
    }
    let mut out = Vec::with_capacity(16 + total.len() * 2);
    for v in [r[0], r[1], rw, rh] {
        out.extend_from_slice(&(v as u32).to_le_bytes());
    }
    for v in total {
        out.extend_from_slice(&half::f16::from_f32(v.clamp(0.0, 1.0)).to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn load(p: &str) -> Option<(Vec<[u8; 4]>, usize, usize)> {
        let i = image::open(p).ok()?.to_rgba8();
        let (w, h) = (i.width() as usize, i.height() as usize);
        Some((i.pixels().map(|p| p.0).collect(), w, h))
    }

    #[test]
    fn veelhoek_dekt_juiste_oppervlakte() {
        let mut m = vec![0f32; 100];
        fill(&[[2.0, 2.0], [7.5, 2.0], [7.5, 6.0], [2.0, 6.0]], [0, 0, 10, 10], &mut m, 1.0);
        assert!((m.iter().sum::<f32>() - 22.0).abs() < 0.01);
    }

    /// YELU_FACE_PATHS=a.jpg:b.png met ONNX Runtime via YELU_ORT_DYLIB.
    #[test]
    fn echte_gezichten() {
        let dir = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../models/face-landmarker"));
        let list = std::env::var("YELU_FACE_PATHS").unwrap_or_default();
        for p in list.split(':').filter(|p| !p.is_empty()) {
            let (px, w, h) = load(p).expect("foto");
            let t = std::time::Instant::now();
            let f = detect(dir, &px, w, h).unwrap();
            eprintln!("{p} {w}x{h}: {} gezichten in {:?}: {}", f.len(), t.elapsed(), summary(&f, w));
            for part in ["skin", "eyes", "teeth"] {
                let m = mask_of(&f, part, &px, w, h, 512);
                let n: f32 = m[16..].chunks_exact(2).map(|c| half::f16::from_le_bytes([c[0], c[1]]).to_f32()).sum();
                eprintln!("  {part}: {n:.0} px");
                if let (Ok(out), true) = (std::env::var("YELU_FACE_OUT"), m.len() > 16) {
                    let u = |i: usize| u32::from_le_bytes(m[i * 4..i * 4 + 4].try_into().unwrap());
                    let img = image::RgbaImage::from_fn(u(2), u(3), |x, y| {
                        let o = 16 + ((y * u(2) + x) * 2) as usize;
                        let k = half::f16::from_le_bytes([m[o], m[o + 1]]).to_f32();
                        let c = px[(u(1) + y) as usize * w + (u(0) + x) as usize];
                        image::Rgba([(c[0] as f32 * (1.0 - k * 0.6) + 255.0 * k * 0.6) as u8, (c[1] as f32 * (1.0 - k * 0.6)) as u8, (c[2] as f32 * (1.0 - k * 0.6) + 255.0 * k * 0.6) as u8, 255])
                    });
                    let name = Path::new(p).file_stem().unwrap().to_string_lossy().into_owned();
                    img.save(format!("{out}/{name}-{part}.png")).unwrap();
                }
            }
        }
    }
}
