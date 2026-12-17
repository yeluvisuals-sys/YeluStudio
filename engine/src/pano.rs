//! Panorama: opnamen herkennen, plaatsen en naadloos samenvoegen.
//!
//! Registratie en plaatsing (kenmerken, paren, bundelaanpassing, vlak/cilinder/bol) komen uit
//! photocraft (`panorama`, naar Brown & Lowe 2007). Hier: elke opname terugrekenen naar het
//! panorama, helderheidsverschillen gelijktrekken (photocraft `photometric`), naden langs de
//! goedkoopste weg door de overlap (photocraft `seam_labels`, op lage resolutie) en mengen met
//! Laplace-piramides (photocraft `multiband`). Optioneel bijsnijden tot de grootste rechthoek
//! zonder lege hoeken.

use crate::merge::{self, Hx, Px, Set};
use anyhow::{anyhow, Result};
use photocraft_algo::panorama::{self, AlignOptions, Layout, Placement, RoiImage};
use rayon::prelude::*;
use serde::Deserialize;
use serde_json::{json, Value};

/// Plaatsing van de reeks (eenmaal berekend, daarna alleen nog renderen).
pub struct Plan {
    /// per opname, op volle resolutie; `None` = niet verbonden
    pub placements: Vec<Option<Placement>>,
    /// panoramagrenzen op volle resolutie
    pub bounds: [f64; 4],
}

/// Lokaal genormaliseerde helderheid voor het zoeken naar hoekpunten: één fel contrast (een raam,
/// een reflectie) drukt anders alle zwakkere details weg, want de detector houdt alleen punten
/// boven 1% van het sterkste.
pub(crate) fn normalize_local(l: &[f32], w: usize, h: usize) -> Vec<f32> {
    let r = (w.max(h) / 120).max(4);
    let mut mean = l.to_vec();
    merge::blur_plane(&mut mean, w, h, r);
    let mut var: Vec<f32> = l.iter().zip(&mean).map(|(v, m)| (v - m) * (v - m)).collect();
    merge::blur_plane(&mut var, w, h, r);
    l.iter().zip(mean.iter().zip(&var)).map(|(v, (m, s2))| (0.5 + (v - m) / (s2.sqrt() + 0.02) / 6.0).clamp(0.0, 1.0)).collect()
}

/// Herkent en plaatst de opnamen. `focal35`: brandpuntsafstand (35 mm-equivalent) uit EXIF.
pub fn prepare(set: &Set, layout: &str, focal35: Option<f32>) -> Result<(Plan, Value)> {
    let n = set.frames.len();
    if n < 2 {
        return Err(anyhow!("kies minstens twee opnamen"));
    }
    let (w, h) = (set.w, set.h);
    // registratie op ongeveer 1,2 megapixel (ook smalle, staande opnamen houden genoeg detail)
    let k = ((w * h) as f64 / 1.2e6).sqrt().ceil().max(1.0) as usize;
    let prepared: Vec<panorama::PreparedImage> = set
        .frames
        .iter()
        .map(|f| {
            let (l, sw, sh) = merge::luma_small(&f.px, w, h, k);
            (sw, sh, normalize_local(&l, sw, sh), None)
        })
        .collect();
    let (sw, sh) = (prepared[0].0, prepared[0].1);
    let feats = panorama::detect_many(&prepared, 900);
    let matches = panorama::match_pairs(&feats);
    let layout = Layout::parse(layout).unwrap_or(Layout::Auto);
    let focal = focal35.filter(|f| *f > 5.0).map(|f| f as f64 / 36.0 * sw.max(sh) as f64);
    let al = panorama::align(&feats, &matches, &AlignOptions { layout, focal, reference: None, geometric: false })
        .ok_or_else(|| anyhow!("de opnamen hebben te weinig gemeenschappelijke details om een panorama te maken (minstens 20 à 30% overlap nodig)"))?;
    let kx = w as f64 / sw as f64;
    let placements: Vec<Option<Placement>> = al.placements.iter().map(|p| p.as_ref().map(|p| p.scaled(kx))).collect();
    let mut b = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
    for p in placements.iter().flatten() {
        let q = p.bounds(w as f64, h as f64);
        b = [b[0].min(q[0]), b[1].min(q[1]), b[2].max(q[2]), b[3].max(q[3])];
    }
    if !(b[2] > b[0] && b[3] > b[1]) {
        return Err(anyhow!("panorama heeft geen geldige afmetingen"));
    }
    let failed: Vec<usize> = (0..n).filter(|&i| placements[i].is_none()).collect();
    let info = json!({
        "layout": al.layout.name(),
        "placed": n - failed.len(),
        "failed": failed,
        "pairs": al.pairs.len(),
        "rms": al.rms,
        "fullW": (b[2] - b[0]).round(),
        "fullH": (b[3] - b[1]).round(),
    });
    Ok((Plan { placements, bounds: b }, info))
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct RenderParams {
    /// helderheid en kleur tussen opnamen gelijktrekken
    pub tones: bool,
    /// naden langs de goedkoopste weg en mengen met piramides (anders: harde overgangen)
    pub blend: bool,
    /// bijsnijden tot de grootste rechthoek zonder lege randen
    pub crop: bool,
    /// grootste uitvoer in megapixels
    pub max_mp: f64,
}

impl Default for RenderParams {
    fn default() -> Self {
        RenderParams { tones: true, blend: true, crop: true, max_mp: 60.0 }
    }
}

/// Verkleinde kopie (blokgemiddelde, factor `k`) van een f16-beeld.
fn shrink(px: &[Hx], w: usize, h: usize, k: usize) -> (Vec<Hx>, usize, usize) {
    if k <= 1 {
        return (px.to_vec(), w, h);
    }
    let (nw, nh) = ((w / k).max(1), (h / k).max(1));
    let mut out = vec![[half::f16::ZERO; 4]; nw * nh];
    out.par_chunks_mut(nw).enumerate().for_each(|(y, row)| {
        for (x, o) in row.iter_mut().enumerate() {
            let mut s = [0f32; 4];
            for dy in 0..k {
                let b = (y * k + dy) * w + x * k;
                for q in &px[b..b + k] {
                    let p = merge::AsPx::px(q);
                    for c in 0..4 {
                        s[c] += p[c];
                    }
                }
            }
            let n = (k * k) as f32;
            *o = s.map(|v| half::f16::from_f32(v / n));
        }
    });
    (out, nw, nh)
}

/// Grootste rechthoek van enen in een binair raster (histogrammethode). Geeft (x, y, b, h).
fn largest_rect(mask: &[bool], w: usize, h: usize) -> (usize, usize, usize, usize) {
    let mut heights = vec![0usize; w];
    let mut best = (0, 0, 0, 0, 0usize);
    for y in 0..h {
        for x in 0..w {
            heights[x] = if mask[y * w + x] { heights[x] + 1 } else { 0 };
        }
        let mut stack: Vec<usize> = Vec::new();
        for x in 0..=w {
            let cur = if x < w { heights[x] } else { 0 };
            while let Some(&top) = stack.last() {
                if heights[top] <= cur {
                    break;
                }
                stack.pop();
                let hh = heights[top];
                let left = stack.last().map_or(0, |l| l + 1);
                let area = hh * (x - left);
                if area > best.4 {
                    best = (left, y + 1 - hh, x - left, hh, area);
                }
            }
            stack.push(x);
        }
    }
    (best.0, best.1, best.2, best.3)
}

/// Rendert het panorama. Met `long` een voorvertoning met die langste zijde.
pub fn render(set: &Set, plan: &Plan, p: &RenderParams, long: Option<usize>, stop: &dyn Fn() -> bool) -> Result<(usize, usize, Vec<Px>, Value)> {
    let (w, h) = (set.w, set.h);
    let [bx0, by0, bx1, by1] = plan.bounds;
    let (fw, fh) = (bx1 - bx0, by1 - by0);
    let mut s = match long {
        Some(l) => (l as f64 / fw.max(fh)).min(1.0),
        None => 1.0,
    };
    let max_px = p.max_mp.clamp(1.0, 400.0) * 1e6;
    if fw * fh * s * s > max_px {
        s = (max_px / (fw * fh)).sqrt();
    }
    let (cw, ch) = (((fw * s).ceil() as usize).max(1), ((fh * s).ceil() as usize).max(1));
    // bronnen verkleinen als het panorama veel kleiner wordt dan de opnamen (geen aliasing)
    let k = ((1.0 / s).floor() as usize).max(1);
    let scale_to = |pl: &Placement| -> Placement {
        let t = pl.translated(-bx0, -by0);
        let hs = photocraft_algo::transform::Homography([s, 0.0, 0.0, 0.0, s, 0.0, 0.0, 0.0, 1.0]);
        Placement { h: hs.mul(&t.h), ..t }
    };
    let mut rois: Vec<RoiImage> = Vec::new();
    let mut idx: Vec<usize> = Vec::new();
    for (i, f) in set.frames.iter().enumerate() {
        if stop() {
            return Err(anyhow!("geannuleerd"));
        }
        let Some(pl) = plan.placements[i].as_ref() else { continue };
        let pl = scale_to(pl);
        let b = pl.bounds(w as f64, h as f64);
        let x0 = (b[0].floor().max(0.0) as i32).min(cw as i32 - 1);
        let y0 = (b[1].floor().max(0.0) as i32).min(ch as i32 - 1);
        let x1 = (b[2].ceil() as i32).clamp(x0 + 1, cw as i32);
        let y1 = (b[3].ceil() as i32).clamp(y0 + 1, ch as i32);
        let (rw, rh) = ((x1 - x0) as usize, (y1 - y0) as usize);
        let (src, sw, sh) = shrink(&f.px, w, h, k);
        let kk = w as f64 / sw as f64;
        let mut px = vec![0f32; rw * rh * 3];
        let mut alpha = vec![0f32; rw * rh];
        px.par_chunks_mut(rw * 3).zip(alpha.par_chunks_mut(rw)).enumerate().for_each(|(ry, (row, arow))| {
            for rx in 0..rw {
                let (u, v) = ((rx as i32 + x0) as f64 + 0.5, (ry as i32 + y0) as f64 + 0.5);
                let Some((ix, iy)) = pl.inverse(u, v) else { continue };
                // beeldcoördinaat → verkleinde bron
                let (sx, sy) = ((ix - 0.5) / kk, (iy - 0.5) / kk);
                if let Some(q) = merge::sample(&src, sw, sh, sx, sy) {
                    // zachte rand van 1,5 px tegen randartefacten
                    let edge = sx.min(sy).min((sw - 1) as f64 - sx).min((sh - 1) as f64 - sy);
                    let a = (edge / 1.5).clamp(0.0, 1.0) as f32 * q[3];
                    if a > 0.0 {
                        row[rx * 3..rx * 3 + 3].copy_from_slice(&q[..3]);
                        arow[rx] = a;
                    }
                }
            }
        });
        rois.push(RoiImage { x0, y0, w: rw, h: rh, ch: 3, px, alpha });
        idx.push(i);
    }
    if rois.is_empty() {
        return Err(anyhow!("geen opnamen geplaatst"));
    }
    // helderheid gelijktrekken
    if p.tones && rois.len() > 1 {
        let ph = panorama::photometric(&rois, None, true, false);
        for (r, roi) in rois.iter_mut().enumerate() {
            let g: Vec<f32> = (0..3).map(|c| ph.factor(r, c, 0.0)).collect();
            roi.px.par_chunks_mut(3).for_each(|q| {
                for c in 0..3 {
                    q[c] *= g[c];
                }
            });
        }
    }
    if stop() {
        return Err(anyhow!("geannuleerd"));
    }
    // naden op een klein raster
    let q = (cw.max(ch) as f64 / 1400.0).max(1.0);
    let (lw, lh) = (((cw as f64 / q).ceil() as usize).max(1), ((ch as f64 / q).ceil() as usize).max(1));
    let mut lumas = Vec::new();
    let mut covers = Vec::new();
    for roi in &rois {
        let mut l = vec![0f32; lw * lh];
        let mut c = vec![false; lw * lh];
        for gy in 0..lh {
            for gx in 0..lw {
                let (x, y) = (((gx as f64 + 0.5) * q) as i32 - roi.x0, ((gy as f64 + 0.5) * q) as i32 - roi.y0);
                if x >= 0 && y >= 0 && (x as usize) < roi.w && (y as usize) < roi.h {
                    let i = y as usize * roi.w + x as usize;
                    if roi.alpha[i] > 0.5 {
                        c[gy * lw + gx] = true;
                        l[gy * lw + gx] = 0.2126 * roi.px[i * 3] + 0.7152 * roi.px[i * 3 + 1] + 0.0722 * roi.px[i * 3 + 2];
                    }
                }
            }
        }
        lumas.push(l);
        covers.push(c);
    }
    let order: Vec<usize> = (0..rois.len()).collect();
    let labels = panorama::seam_labels(lw, lh, &lumas, &covers, &order);
    let weights: Vec<Vec<f32>> = rois
        .iter()
        .enumerate()
        .map(|(r, roi)| {
            let mut wt = vec![0f32; roi.w * roi.h];
            wt.par_chunks_mut(roi.w).enumerate().for_each(|(y, row)| {
                for x in 0..roi.w {
                    let (gx, gy) = ((((x as i32 + roi.x0) as f64 + 0.5) / q) as usize, (((y as i32 + roi.y0) as f64 + 0.5) / q) as usize);
                    let lab = labels[gy.min(lh - 1) * lw + gx.min(lw - 1)];
                    let a = roi.alpha[y * roi.w + x];
                    // waar het raster geen label heeft (rand), telt de dekking
                    row[x] = if lab == r as i32 || (lab < 0 && a > 0.0) { a.max(1e-4) } else { 0.0 };
                }
            });
            wt
        })
        .collect();
    let (rgb, cover) = if p.blend {
        let levels = panorama::blend_levels(cw, ch);
        panorama::try_multiband_batched(cw, ch, &rois, &weights, levels, 1 << 30, None).map_err(|e| anyhow!("niet genoeg geheugen voor het panorama: {e:?}"))?
    } else {
        // harde naden: elke pixel uit de opname van zijn label
        let mut rgb = vec![0f32; cw * ch * 3];
        let mut cover = vec![0f32; cw * ch];
        for (roi, wt) in rois.iter().zip(&weights) {
            for y in 0..roi.h {
                for x in 0..roi.w {
                    let i = y * roi.w + x;
                    if wt[i] > 0.0 {
                        let o = (y + roi.y0 as usize) * cw + x + roi.x0 as usize;
                        rgb[o * 3..o * 3 + 3].copy_from_slice(&roi.px[i * 3..i * 3 + 3]);
                        cover[o] = roi.alpha[i];
                    }
                }
            }
        }
        (rgb, cover)
    };
    drop(rois);
    let mut out: Vec<Px> = (0..cw * ch).into_par_iter().map(|i| [rgb[i * 3].clamp(0.0, 1.0), rgb[i * 3 + 1].clamp(0.0, 1.0), rgb[i * 3 + 2].clamp(0.0, 1.0), cover[i].clamp(0.0, 1.0)]).collect();
    let (mut ow, mut oh) = (cw, ch);
    let mut crop = json!(null);
    if p.crop {
        // grootste rechthoek met volle dekking, op een klein raster en dan een tikje naar binnen
        let mask: Vec<bool> = (0..lw * lh)
            .map(|g| {
                let (gx, gy) = (g % lw, g / lw);
                let (x0, y0) = ((gx as f64 * q) as usize, (gy as f64 * q) as usize);
                let (x1, y1) = ((((gx + 1) as f64 * q).ceil() as usize).min(cw), (((gy + 1) as f64 * q).ceil() as usize).min(ch));
                (y0..y1).all(|y| (x0..x1).all(|x| out[y * cw + x][3] > 0.99))
            })
            .collect();
        let (rx, ry, rw, rh) = largest_rect(&mask, lw, lh);
        if rw > 0 && rh > 0 {
            let x0 = (rx as f64 * q).ceil() as usize;
            let y0 = (ry as f64 * q).ceil() as usize;
            let x1 = (((rx + rw) as f64 * q).floor() as usize).min(cw);
            let y1 = (((ry + rh) as f64 * q).floor() as usize).min(ch);
            if x1 > x0 + 8 && y1 > y0 + 8 {
                let mut c = Vec::with_capacity((x1 - x0) * (y1 - y0));
                for y in y0..y1 {
                    c.extend_from_slice(&out[y * cw + x0..y * cw + x1]);
                }
                out = c;
                ow = x1 - x0;
                oh = y1 - y0;
                crop = json!([x0, y0, ow, oh]);
            }
        }
    }
    Ok((ow, oh, out, json!({"scale": s, "canvas": [cw, ch], "crop": crop, "used": idx})))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::color::Space;

    /// Een "scène" breder dan één opname, met veel structuur.
    fn scene(w: usize, h: usize) -> Vec<Px> {
        (0..w * h)
            .map(|i| {
                let (x, y) = ((i % w) as f32, (i / w) as f32);
                let v = 0.5 + 0.2 * ((x * 0.05).sin() * (y * 0.07).cos()) + 0.2 * (((x * 0.013 + y * 0.021).sin() * 7.0).sin());
                let blob = if ((x as usize / 37) + (y as usize / 29)) % 5 == 0 { 0.25 } else { 0.0 };
                let v = (v + blob).clamp(0.0, 1.0);
                [v, v * 0.8 + 0.1, 1.0 - v * 0.7, 1.0]
            })
            .collect()
    }

    #[test]
    fn panorama_uit_drie_overlappende_opnamen() {
        let (sw, sh) = (900, 300);
        let full = scene(sw, sh);
        let (w, h) = (400, 300);
        let mut set = Set::new(Space::Srgb);
        for (k, x0) in [0usize, 250, 500].iter().enumerate() {
            let gain = [1.0, 1.08, 0.94][k];
            let px: Vec<Px> = (0..w * h).map(|i| {
                let q = full[(i / w) * sw + x0 + i % w];
                [q[0] * gain, q[1] * gain, q[2] * gain, 1.0]
            }).collect();
            set.add(format!("{k}"), w, h, &px, None).unwrap();
        }
        let (plan, info) = prepare(&set, "reposition", None).unwrap();
        assert_eq!(info["placed"], 3, "{info}");
        let fw = info["fullW"].as_f64().unwrap();
        assert!((fw - 900.0).abs() < 12.0, "{info}");
        let (ow, oh, px, _) = render(&set, &plan, &RenderParams::default(), None, &|| false).unwrap();
        assert!(ow > 860 && ow <= 905 && oh >= 290, "{ow} x {oh}");
        assert!(px.iter().all(|q| q[3] > 0.98), "bijgesneden: geen lege randen");
        // het midden lijkt op de scène (plaatsing kan een paar pixels verschuiven)
        let lum = |q: Px| 0.2126 * q[0] + 0.7152 * q[1] + 0.0722 * q[2];
        let mean = px.iter().map(|q| lum(*q)).sum::<f32>() / px.len() as f32;
        let ref_mean = full.iter().map(|q| lum(*q)).sum::<f32>() / full.len() as f32;
        assert!((mean - ref_mean).abs() < 0.06, "{mean} vs {ref_mean}");
        // voorvertoning is kleiner
        let (pw, _, _, _) = render(&set, &plan, &RenderParams::default(), Some(300), &|| false).unwrap();
        assert!(pw <= 300);
    }

    #[test]
    fn grootste_rechthoek() {
        let (w, h) = (6, 4);
        let m: Vec<bool> = "011110\
                            111111\
                            111110\
                            011100"
            .chars()
            .map(|c| c == '1')
            .collect();
        let (x, y, rw, rh) = largest_rect(&m, w, h);
        assert_eq!(rw * rh, 12, "{x} {y} {rw} {rh}");
    }
}

