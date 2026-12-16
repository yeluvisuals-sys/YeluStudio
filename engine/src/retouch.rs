//! Retoucheren met photocraft-algo (MIT OR Apache-2.0): rode ogen en inhoudbewust vullen.

use anyhow::{anyhow, Result};
use photocraft_algo::content_aware::{color_level, fill, FillOptions};
use photocraft_algo::redeye;
use serde_json::Value;

fn ints(v: &Value) -> Option<(i32, i32)> {
    Some((v.get(0)?.as_f64()? as i32, v.get(1)?.as_f64()? as i32))
}

/// Rode ogen: `px` is het venster (oorsprong `origin`) rond de klik; geeft het aantal aangepaste pixels.
pub fn red_eye(cmd: &Value, px: &mut [[f32; 4]], w: usize, h: usize) -> Result<u32> {
    let click = ints(&cmd["click"]).ok_or_else(|| anyhow!("klikpunt ontbreekt"))?;
    let origin = ints(&cmd["origin"]).unwrap_or((0, 0));
    let dw = cmd["docW"].as_u64().unwrap_or(w as u64) as u32;
    let dh = cmd["docH"].as_u64().unwrap_or(h as u64) as u32;
    let radius = redeye::search_radius(dw, dh);
    let pupil = cmd["pupil"].as_f64().unwrap_or(50.0) as f32;
    let darken = cmd["darken"].as_f64().unwrap_or(50.0) as f32;
    Ok(redeye::apply_in_window(px, (w, h), click, origin, radius, pupil, darken))
}

/// Inhoudbewust vullen: `mask` (0..1) is het gat, `px` het beeld (rechte alfa).
/// Zachte randen van het masker mengen het resultaat met het origineel.
pub fn content_fill(cmd: &Value, mask: &[f32], px: &[[f32; 4]], w: usize, h: usize) -> Vec<[f32; 4]> {
    let n = w * h;
    let hole: Vec<bool> = mask.iter().map(|&m| m > 0.004).collect();
    let source: Vec<bool> = (0..n).map(|i| !hole[i] && px[i][3] > 0.5).collect();
    let flat: Vec<f32> = px.iter().flat_map(|p| p.iter().copied()).collect();
    let opts = FillOptions {
        color_adaptation: color_level(cmd["color"].as_str().unwrap_or("default")),
        alpha_channel: Some(3),
        seed: cmd["seed"].as_u64().unwrap_or(1),
        ..FillOptions::default()
    };
    let out = fill(w, h, 4, &flat, &hole, &source, &opts);
    (0..n)
        .map(|i| {
            let m = mask[i].clamp(0.0, 1.0);
            let o = px[i];
            if m <= 0.004 {
                return o;
            }
            let f = [out[i * 4], out[i * 4 + 1], out[i * 4 + 2], out[i * 4 + 3]];
            [0, 1, 2, 3].map(|c| o[c] + (f[c] - o[c]) * m)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rood_oog_wordt_donker() {
        let (w, h) = (80usize, 80usize);
        let mut px = vec![[0.85f32, 0.7, 0.6, 1.0]; w * h];
        // wit oog met rode pupil
        for y in 0..h {
            for x in 0..w {
                let d = ((x as f32 - 40.0).powi(2) + (y as f32 - 40.0).powi(2)).sqrt();
                if d < 14.0 {
                    px[y * w + x] = [0.95, 0.95, 0.95, 1.0];
                }
                if d < 6.0 {
                    px[y * w + x] = [0.85, 0.1, 0.12, 1.0];
                }
            }
        }
        let n = red_eye(&json!({"click": [40, 40], "origin": [0, 0], "docW": 1000, "docH": 1000}), &mut px, w, h).unwrap();
        assert!(n > 20);
        let p = px[40 * w + 40];
        assert!(p[0] < 0.4 && (p[0] - p[1]).abs() < 0.15, "pupil {:?}", p);
        let white = px[40 * w + 51];
        assert!(white[0] > 0.9 && white[1] > 0.9, "oogwit blijft {:?}", white);
    }

    #[test]
    fn gat_vullen_met_omgeving() {
        let (w, h) = (96usize, 96usize);
        // horizontale strepen; in het midden een zwart vierkant als "voorwerp"
        let mut px: Vec<[f32; 4]> = (0..w * h).map(|i| if (i / w) % 8 < 4 { [0.8, 0.8, 0.8, 1.0] } else { [0.3, 0.4, 0.5, 1.0] }).collect();
        let mut mask = vec![0f32; w * h];
        for y in 40..56 {
            for x in 40..56 {
                px[y * w + x] = [0.0, 0.0, 0.0, 1.0];
                mask[y * w + x] = 1.0;
            }
        }
        let out = content_fill(&json!({}), &mask, &px, w, h);
        let dark = out.iter().enumerate().filter(|(i, p)| mask[*i] > 0.0 && p[0] < 0.1).count();
        assert_eq!(dark, 0, "het zwarte vierkant is weg");
        // buiten het gat verandert niets
        assert_eq!(out[10], px[10]);
    }
}

#[cfg(test)]
mod echte_foto {
    use super::*;
    use serde_json::json;

    /// YELU_FOTO=pad cargo test --release echte_vulling -- --ignored: schrijft voor/na naar YELU_UIT.
    #[test]
    #[ignore]
    fn echte_vulling() {
        let pad = std::env::var("YELU_FOTO").unwrap();
        let uit = std::env::var("YELU_UIT").unwrap_or("/tmp".into());
        let img = image::open(&pad).unwrap().to_rgba8();
        let (x0, y0, w, h) = (2300usize, 1500usize, 900usize, 600usize);
        let mut px = Vec::with_capacity(w * h);
        for y in 0..h {
            for x in 0..w {
                let p = img.get_pixel((x0 + x) as u32, (y0 + y) as u32).0;
                px.push([p[0] as f32 / 255.0, p[1] as f32 / 255.0, p[2] as f32 / 255.0, 1.0]);
            }
        }
        let mut mask = vec![0f32; w * h];
        for y in 250..350 {
            for x in 400..520 {
                mask[y * w + x] = 1.0;
            }
        }
        let t = std::time::Instant::now();
        let out = content_fill(&json!({}), &mask, &px, w, h);
        eprintln!("vullen {:?}", t.elapsed());
        let save = |v: &[[f32; 4]], n: &str| {
            let mut im = image::RgbaImage::new(w as u32, h as u32);
            for (i, p) in v.iter().enumerate() {
                im.put_pixel((i % w) as u32, (i / w) as u32, image::Rgba(p.map(|c| (c.clamp(0.0, 1.0) * 255.0) as u8)));
            }
            im.save(format!("{uit}/{n}.png")).unwrap();
        };
        save(&px, "vulling-voor");
        save(&out, "vulling-na");
    }
}
