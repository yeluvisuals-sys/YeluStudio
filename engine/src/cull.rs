//! Selectiehulp (culling) voor de bibliotheek: scherpte, belichting en een beeldvingerafdruk
//! om bijna-dubbele foto's (reeksen) te vinden. Werkt op de voorvertoning, dus snel; ook voor RAW.
use anyhow::Result;
use image::imageops::FilterType;
use serde_json::{Value, json};

/// Lange zijde waarop gemeten wordt.
const SIDE: u32 = 1024;
const TILE: usize = 32;

/// Scherpte: gemiddelde kwadratische Laplace-respons in de scherpste 5% van de tegels, zodat
/// een scherp onderwerp voor een vage achtergrond toch als scherp telt. Schaal ongeveer 0..100.
pub fn sharpness(g: &[f32], w: usize, h: usize) -> f32 {
    if w < 3 || h < 3 {
        return 0.0;
    }
    let (tw, th) = (w.div_ceil(TILE), h.div_ceil(TILE));
    let mut sum = vec![0f64; tw * th];
    let mut cnt = vec![0u32; tw * th];
    for y in 1..h - 1 {
        for x in 1..w - 1 {
            let i = y * w + x;
            let l = 4.0 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
            let t = (y / TILE) * tw + x / TILE;
            sum[t] += (l * l) as f64;
            cnt[t] += 1;
        }
    }
    let mut v: Vec<f64> = sum.iter().zip(&cnt).filter(|(_, c)| **c > 64).map(|(s, c)| s / *c as f64).collect();
    if v.is_empty() {
        return 0.0;
    }
    v.sort_by(|a, b| b.partial_cmp(a).unwrap());
    let n = (v.len() / 20).max(1);
    let m = v[..n].iter().sum::<f64>() / n as f64;
    (m.sqrt() * 400.0) as f32
}

/// Verschil-hash (64 bits) op 9 × 8 grijswaarden: bijna gelijke foto's verschillen weinig bits.
pub fn dhash(img: &image::DynamicImage) -> u64 {
    let s = img.resize_exact(9, 8, FilterType::Triangle).to_luma8();
    let mut h = 0u64;
    for y in 0..8 {
        for x in 0..8 {
            h = (h << 1) | (s.get_pixel(x, y)[0] < s.get_pixel(x + 1, y)[0]) as u64;
        }
    }
    h
}

/// Analyse van één bestand.
pub fn analyze(path: &str, faces: Option<&str>) -> Result<Value> {
    let (img, m) = crate::thumb::preview(path, SIDE)?;
    let img = if img.width().max(img.height()) > SIDE { img.resize(SIDE, SIDE, FilterType::Triangle) } else { img };
    let rgb = img.to_rgb8();
    let (w, h) = (rgb.width() as usize, rgb.height() as usize);
    // grijs in gamma (zoals de JPEG), 0..1
    let g: Vec<f32> = rgb.pixels().map(|p| (0.2126 * p[0] as f32 + 0.7152 * p[1] as f32 + 0.0722 * p[2] as f32) / 255.0).collect();
    let n = g.len().max(1) as f32;
    let mean = g.iter().sum::<f32>() / n;
    let hi = rgb.pixels().filter(|p| p.0.iter().any(|&c| c >= 250)).count() as f32 / n;
    let lo = g.iter().filter(|&&v| v <= 0.02).count() as f32 / n;
    let date = m.capture_time.map(|d| format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}", d.year, d.month, d.day, d.hour, d.minute, d.second));
    // gezichten: ogen dicht en glimlach (mislukt dat, dan werkt de rest gewoon)
    let faces = match faces {
        Some(dir) => {
            let px: Vec<[u8; 4]> = rgb.pixels().map(|p| [p[0], p[1], p[2], 255]).collect();
            crate::face::detect(std::path::Path::new(dir), &px, w, h).map(|f| crate::face::summary(&f, w)).unwrap_or(Value::Null)
        }
        None => Value::Null,
    };
    Ok(json!({
        "ok": true,
        "faces": faces,
        "sharp": sharpness(&g, w, h),
        "hash": format!("{:016x}", dhash(&img)),
        "mean": mean, "hi": hi, "lo": lo, "date": date,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pattern(w: usize, h: usize, blur: usize) -> Vec<f32> {
        let mut g: Vec<f32> = (0..w * h).map(|i| if ((i % w) / 8 + (i / w) / 8) % 2 == 0 { 0.2 } else { 0.8 }).collect();
        for _ in 0..blur {
            let s = g.clone();
            for y in 1..h - 1 {
                for x in 1..w - 1 {
                    let i = y * w + x;
                    g[i] = (s[i] * 4.0 + s[i - 1] + s[i + 1] + s[i - w] + s[i + w]) / 8.0;
                }
            }
        }
        g
    }

    #[test]
    fn vaag_scoort_lager_dan_scherp() {
        let (w, h) = (256, 256);
        let a = sharpness(&pattern(w, h, 0), w, h);
        let b = sharpness(&pattern(w, h, 6), w, h);
        assert!(a > b * 2.0, "scherp {a} vaag {b}");
    }

    #[test]
    fn scherp_onderwerp_voor_vage_achtergrond_telt() {
        let (w, h) = (256, 256);
        let mut g = pattern(w, h, 8);
        let s = pattern(w, h, 0);
        for y in 96..160 {
            for x in 96..160 {
                g[y * w + x] = s[y * w + x];
            }
        }
        let all_blur = sharpness(&pattern(w, h, 8), w, h);
        assert!(sharpness(&g, w, h) > all_blur * 2.0);
    }

    #[test]
    fn hash_bijna_gelijk() {
        let mk = |shift: u32| {
            image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(300, 200, |x, y| {
                let v = (((x + shift) as f32 / 40.0).sin() * 100.0 + (y as f32 / 30.0).cos() * 80.0 + 128.0) as u8;
                image::Rgb([v, v, v])
            }))
        };
        let a = dhash(&mk(0));
        let b = dhash(&mk(3));
        let c = dhash(&image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(300, 200, |x, y| { let v = ((x * y) % 255) as u8; image::Rgb([v, 255 - v, v]) })));
        assert!((a ^ b).count_ones() <= 8, "verschoven: {}", (a ^ b).count_ones());
        assert!((a ^ c).count_ones() > 16, "ander beeld: {}", (a ^ c).count_ones());
    }

    #[test]
    fn echte_foto() {
        // YELU_CULL_PATHS=pad1:pad2 om op eigen foto's te meten
        let list = std::env::var("YELU_CULL_PATHS").unwrap_or_else(|_| "/tmp/claude-0/foto/_DSC1244.jpg".into());
        for p in list.split(':').filter(|p| std::path::Path::new(p).exists()) {
            let t = std::time::Instant::now();
            let v = analyze(p, None).unwrap();
            eprintln!("{p}: {v} in {:?}", t.elapsed());
            assert!(v["sharp"].as_f64().unwrap() > 0.0);
        }
    }
}
