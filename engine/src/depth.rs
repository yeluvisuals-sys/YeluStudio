//! Dieptekaart (Depth Anything V2 Small, Apache-2.0) en lensvervaging op basis van diepte.
//! De dieptekaart is relatief: 1 = dichtbij, 0 = ver weg.

use anyhow::{anyhow, Result};
use rayon::prelude::*;
use std::path::PathBuf;

use crate::ai::{run, to_tensor, Input, IMAGENET_MEAN, IMAGENET_STD};

/// Lengte van de lange zijde van de modelinvoer (veelvoud van 14).
const LONG: usize = 518;

/// Dieptekaart van het gecachte beeld, op volle grootte, randen strak gelegd op het beeld.
/// Antwoord: [x, y, w, h] (u32) + halve waarden, zoals een masker.
pub fn depth_map(cmd: &serde_json::Value) -> Result<Vec<u8>> {
    let key = cmd["key"].as_str().unwrap_or_default();
    let dir = PathBuf::from(cmd["model"].as_str().ok_or_else(|| anyhow!("model ontbreekt"))?);
    let model = ["model_fp16.onnx", "model.onnx"].iter().map(|f| dir.join(f)).find(|p| p.exists()).unwrap_or_else(|| dir.join("model_fp16.onnx"));
    let (name, shape) = crate::ai::first_input(&model)?;
    let fixed = (shape.len() == 4 && shape[2] > 0 && shape[3] > 0).then(|| (shape[3] as usize, shape[2] as usize));
    let (w, h, input, dw, dh, guide) = crate::smart::with_image(key, |w, h, px| {
        let f = LONG as f32 / w.max(h) as f32;
        let r14 = |v: usize| (((v as f32 * f) / 14.0).round() as usize).max(1) * 14;
        let (dw, dh) = fixed.unwrap_or((r14(w), r14(h)));
        let guide: Vec<f32> = px
            .par_iter()
            .map(|p| (0.299 * p[0] as f32 + 0.587 * p[1] as f32 + 0.114 * p[2] as f32) / 255.0)
            .collect();
        (w, h, to_tensor(px, w, h, dw, dh, IMAGENET_MEAN, IMAGENET_STD), dw, dh, guide)
    })?;
    let out = run(
        &model,
        vec![(name.as_str(), Input::F32(vec![1, 3, dh as i64, dw as i64], input))],
    )?;
    let (_, raw) = out.values().next().ok_or_else(|| anyhow!("onverwachte uitvoer van het dieptemodel"))?;
    if raw.len() != dw * dh {
        return Err(anyhow!("onverwachte uitvoer van het dieptemodel"));
    }
    let small = normalize(raw);
    let full = upsample(&small, dw, dh, w, h);
    let r = (w.max(h) / 200).max(2);
    let d = guided(&guide, &full, w, h, r, 1e-3);
    let mut buf = Vec::with_capacity(16 + w * h * 2);
    for v in [0u32, 0, w as u32, h as u32] {
        buf.extend_from_slice(&v.to_le_bytes());
    }
    for v in d {
        buf.extend_from_slice(&half::f16::from_f32(v.clamp(0.0, 1.0)).to_le_bytes());
    }
    Ok(buf)
}

/// Naar 0..1 met het 1e en 99e percentiel als grenzen (uitschieters tellen niet mee).
fn normalize(v: &[f32]) -> Vec<f32> {
    let mut s: Vec<f32> = v.iter().copied().filter(|x| x.is_finite()).collect();
    if s.is_empty() {
        return vec![0.5; v.len()];
    }
    s.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let lo = s[s.len() / 100];
    let hi = s[(s.len() * 99) / 100];
    let k = if hi - lo > 1e-6 { 1.0 / (hi - lo) } else { 0.0 };
    v.iter().map(|&x| ((x - lo) * k).clamp(0.0, 1.0)).collect()
}

fn upsample(src: &[f32], sw: usize, sh: usize, w: usize, h: usize) -> Vec<f32> {
    let mut out = vec![0f32; w * h];
    out.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        let fy = ((y as f32 + 0.5) * sh as f32 / h as f32 - 0.5).clamp(0.0, (sh - 1) as f32);
        let y0 = fy as usize;
        let y1 = (y0 + 1).min(sh - 1);
        let ty = fy - y0 as f32;
        for (x, o) in row.iter_mut().enumerate() {
            let fx = ((x as f32 + 0.5) * sw as f32 / w as f32 - 0.5).clamp(0.0, (sw - 1) as f32);
            let x0 = fx as usize;
            let x1 = (x0 + 1).min(sw - 1);
            let tx = fx - x0 as f32;
            let a = src[y0 * sw + x0] * (1.0 - tx) + src[y0 * sw + x1] * tx;
            let b = src[y1 * sw + x0] * (1.0 - tx) + src[y1 * sw + x1] * tx;
            *o = a * (1.0 - ty) + b * ty;
        }
    });
    out
}

/// Gemiddelde over een vierkant van (2r+1)² met een sommentabel (rand: alleen wat er is).
fn box_mean(v: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    // horizontaal
    let mut t = vec![0f32; w * h];
    t.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        let src = &v[y * w..(y + 1) * w];
        let mut acc = vec![0f64; w + 1];
        for x in 0..w {
            acc[x + 1] = acc[x] + src[x] as f64;
        }
        for x in 0..w {
            let a = x.saturating_sub(r);
            let b = (x + r + 1).min(w);
            row[x] = ((acc[b] - acc[a]) / (b - a) as f64) as f32;
        }
    });
    // verticaal, per kolomblok
    let mut out = vec![0f32; w * h];
    let cols: Vec<(usize, Vec<f32>)> = (0..w)
        .into_par_iter()
        .map(|x| {
            let mut acc = vec![0f64; h + 1];
            for y in 0..h {
                acc[y + 1] = acc[y] + t[y * w + x] as f64;
            }
            let col = (0..h)
                .map(|y| {
                    let a = y.saturating_sub(r);
                    let b = (y + r + 1).min(h);
                    ((acc[b] - acc[a]) / (b - a) as f64) as f32
                })
                .collect();
            (x, col)
        })
        .collect();
    for (x, col) in cols {
        for (y, v) in col.into_iter().enumerate() {
            out[y * w + x] = v;
        }
    }
    out
}

/// Geleid filter (He e.a.): legt de randen van `p` op die van de grijswaarden `g`.
fn guided(g: &[f32], p: &[f32], w: usize, h: usize, r: usize, eps: f32) -> Vec<f32> {
    let gp: Vec<f32> = g.par_iter().zip(p).map(|(a, b)| a * b).collect();
    let gg: Vec<f32> = g.par_iter().map(|a| a * a).collect();
    let mg = box_mean(g, w, h, r);
    let mp = box_mean(p, w, h, r);
    let mgp = box_mean(&gp, w, h, r);
    let mgg = box_mean(&gg, w, h, r);
    let a: Vec<f32> = (0..w * h)
        .into_par_iter()
        .map(|i| (mgp[i] - mg[i] * mp[i]) / (mgg[i] - mg[i] * mg[i] + eps))
        .collect();
    let b: Vec<f32> = (0..w * h).into_par_iter().map(|i| mp[i] - a[i] * mg[i]).collect();
    let ma = box_mean(&a, w, h, r);
    let mb = box_mean(&b, w, h, r);
    (0..w * h).into_par_iter().map(|i| ma[i] * g[i] + mb[i]).collect()
}

/// Hoeveel vervaging (0..1) een pixel krijgt bij scherpstelling op `focus` met scherptediepte `range`.
#[inline]
fn amount_at(d: f32, focus: f32, range: f32) -> f32 {
    let off = (d - focus).abs() - range * 0.5;
    (off / (1.0 - range * 0.5).max(0.05)).clamp(0.0, 1.0).powf(0.8)
}

fn downscale(px: &[[f32; 4]], w: usize, h: usize, k: usize) -> (Vec<[f32; 4]>, usize, usize) {
    if k <= 1 {
        return (px.to_vec(), w, h);
    }
    let (sw, sh) = (w.div_ceil(k), h.div_ceil(k));
    let mut out = vec![[0f32; 4]; sw * sh];
    out.par_chunks_mut(sw).enumerate().for_each(|(oy, row)| {
        for (ox, o) in row.iter_mut().enumerate() {
            let mut acc = [0f32; 4];
            let mut n = 0.0;
            for y in oy * k..((oy + 1) * k).min(h) {
                for x in ox * k..((ox + 1) * k).min(w) {
                    let p = px[y * w + x];
                    // premultiplied met het gewicht in alfa
                    for c in 0..3 {
                        acc[c] += p[c] * p[3];
                    }
                    acc[3] += p[3];
                    n += 1.0;
                }
            }
            *o = if acc[3] > 1e-6 { [acc[0] / acc[3], acc[1] / acc[3], acc[2] / acc[3], acc[3] / n] } else { [0.0; 4] };
        }
    });
    (out, sw, sh)
}

fn sample(img: &[[f32; 4]], sw: usize, sh: usize, k: f32, x: usize, y: usize) -> [f32; 4] {
    let fx = ((x as f32 + 0.5) / k - 0.5).clamp(0.0, (sw - 1) as f32);
    let fy = ((y as f32 + 0.5) / k - 0.5).clamp(0.0, (sh - 1) as f32);
    let (x0, y0) = (fx as usize, fy as usize);
    let (x1, y1) = ((x0 + 1).min(sw - 1), (y0 + 1).min(sh - 1));
    let (tx, ty) = (fx - x0 as f32, fy - y0 as f32);
    let mut o = [0f32; 4];
    for c in 0..4 {
        let a = img[y0 * sw + x0][c] * (1.0 - tx) + img[y0 * sw + x1][c] * tx;
        let b = img[y1 * sw + x0][c] * (1.0 - tx) + img[y1 * sw + x1][c] * tx;
        o[c] = a * (1.0 - ty) + b * ty;
    }
    o
}

/// Lensvervaging: elke pixel vervaagt naar gelang zijn afstand tot het scherpstelvlak, tot `radius` px.
/// Scherpe pixels tellen nauwelijks mee in de vervaging, zodat er geen halo rond het onderwerp komt.
pub fn depth_blur(px: &[[f32; 4]], depth: &[f32], w: usize, h: usize, focus: f32, range: f32, radius: f32) -> Vec<[f32; 4]> {
    let t: Vec<f32> = depth.par_iter().map(|&d| amount_at(d, focus, range)).collect();
    if radius < 0.5 {
        return px.to_vec();
    }
    // gewicht in alfa: scherpe delen (t≈0) lekken niet in de achtergrond
    let weighted: Vec<[f32; 4]> = px.par_iter().zip(&t).map(|(p, &a)| [p[0], p[1], p[2], p[3] * (0.03 + a)]).collect();
    const LEVELS: [f32; 4] = [0.25, 0.5, 0.75, 1.0];
    let levels: Vec<(Vec<[f32; 4]>, usize, usize, f32)> = LEVELS
        .iter()
        .map(|&f| {
            let sigma = (radius * f / 2.0).max(0.5);
            let k = ((sigma / 3.0).floor() as usize).max(1);
            let (mut img, sw, sh) = downscale(&weighted, w, h, k);
            crate::ops::blur_rgba(&mut img, sw, sh, sigma / k as f32);
            (img, sw, sh, k as f32)
        })
        .collect();
    let mut out = vec![[0f32; 4]; w * h];
    out.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        for (x, o) in row.iter_mut().enumerate() {
            let i = y * w + x;
            let a = t[i] * LEVELS.len() as f32;
            let p = px[i];
            if a <= 0.0 {
                *o = p;
                continue;
            }
            let lo = (a.floor() as usize).min(LEVELS.len());
            let fr = a - lo as f32;
            let get = |l: usize| -> [f32; 4] {
                if l == 0 {
                    p
                } else {
                    let (img, sw, sh, k) = &levels[l - 1];
                    sample(img, *sw, *sh, *k, x, y)
                }
            };
            let c0 = get(lo);
            let c1 = if lo < LEVELS.len() { get(lo + 1) } else { c0 };
            for c in 0..3 {
                o[c] = c0[c] * (1.0 - fr) + c1[c] * fr;
            }
            o[3] = p[3];
        }
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scherp_blijft_scherp_achtergrond_vervaagt() {
        // links dichtbij (scherp), rechts ver weg met een schaakbord
        let (w, h) = (128, 64);
        let mut px = vec![[0f32; 4]; w * h];
        let mut d = vec![0f32; w * h];
        for y in 0..h {
            for x in 0..w {
                let v = if ((x / 4) + (y / 4)) % 2 == 0 { 1.0 } else { 0.0 };
                px[y * w + x] = [v, v, v, 1.0];
                d[y * w + x] = if x < w / 2 { 1.0 } else { 0.0 };
            }
        }
        let out = depth_blur(&px, &d, w, h, 1.0, 0.1, 12.0);
        // voorgrond onveranderd
        assert_eq!(out[10 * w + 10], px[10 * w + 10]);
        // achtergrond bijna egaal grijs
        let v: Vec<f32> = (100..120).map(|x| out[32 * w + x][0]).collect();
        let (mn, mx) = v.iter().fold((1f32, 0f32), |(a, b), &c| (a.min(c), b.max(c)));
        assert!(mx - mn < 0.2, "achtergrond niet vervaagd: {mn}..{mx}");
    }

    #[test]
    fn geleid_filter_volgt_rand() {
        let (w, h) = (64, 16);
        let g: Vec<f32> = (0..w * h).map(|i| if i % w < 32 { 0.0 } else { 1.0 }).collect();
        // vage diepte rond de rand
        let p: Vec<f32> = (0..w * h).map(|i| ((i % w) as f32 / w as f32)).collect();
        let q = guided(&g, &p, w, h, 4, 1e-4);
        assert!((q[8 * w + 30] - q[8 * w + 33]).abs() > (p[8 * w + 30] - p[8 * w + 33]).abs());
    }
}
