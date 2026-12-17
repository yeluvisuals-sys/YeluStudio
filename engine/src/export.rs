//! Voorbereiding van een export: bijsnijden, verkleinen of vergroten (photocraft-algo resample,
//! MIT OR Apache-2.0) en verscherpen voor het medium (scherm of druk). Werkt op de samengevoegde
//! afbeelding in de werkruimte; het kleurprofiel wordt daarna bij het coderen omgezet.

use anyhow::{anyhow, Result};
use photocraft_algo::resample::{resize_surface_in_canvas, Resample};
use photocraft_algo::{apply_in, FilterParams};
use photocraft_color::PixelFormat;
use photocraft_geom::Rect;
use photocraft_raster::Surface;
use serde_json::Value;

fn surface(px: &[[f32; 4]], r: Rect) -> Surface {
    let flat: Vec<f32> = px.iter().flat_map(|p| p.iter().copied()).collect();
    let mut s = Surface::new(PixelFormat::RGBA32F);
    s.write_region(r, &flat);
    s
}

fn int(cmd: &Value, k: &str) -> Option<i64> {
    cmd[k].as_i64().or_else(|| cmd[k].as_f64().map(|v| v.round() as i64))
}

/// Verscherping voor het medium: `sharpen` = 0 (uit), 1 (laag), 2 (standaard), 3 (hoog);
/// `medium` = "screen" of "print". De straal groeit met de uitvoergrootte bij druk.
fn sharpen_params(level: u8, medium: &str, out_long: usize) -> Option<FilterParams> {
    if level == 0 {
        return None;
    }
    let l = level.min(3) as f32;
    let (amount, radius) = if medium == "print" {
        // druk: grotere straal (ongeveer 1/1500 van de lange zijde), want inkt vloeit uit
        let r = (out_long as f32 / 1500.0).clamp(0.8, 3.0);
        (60.0 + 40.0 * l, r)
    } else {
        (35.0 + 30.0 * l, 0.5 + 0.15 * l)
    };
    Some(FilterParams::UnsharpMask { amount, radius, threshold: 2.0 })
}

/// payload: pixels (w × h). Antwoord: pixels (outW × outH).
pub fn prepare(cmd: &Value, px: &[[f32; 4]], w: usize, h: usize) -> Result<(usize, usize, Vec<[f32; 4]>)> {
    let cx = int(cmd, "cropX").unwrap_or(0).clamp(0, w as i64 - 1) as usize;
    let cy = int(cmd, "cropY").unwrap_or(0).clamp(0, h as i64 - 1) as usize;
    let cw = int(cmd, "cropW").unwrap_or(w as i64).clamp(1, (w - cx) as i64) as usize;
    let ch = int(cmd, "cropH").unwrap_or(h as i64).clamp(1, (h - cy) as i64) as usize;
    let ow = int(cmd, "outW").unwrap_or(cw as i64);
    let oh = int(cmd, "outH").unwrap_or(ch as i64);
    if !(1..=60000).contains(&ow) || !(1..=60000).contains(&oh) {
        return Err(anyhow!("ongeldige uitvoergrootte"));
    }
    let (ow, oh) = (ow as usize, oh as usize);
    // bijgesneden stuk
    let mut cropped = Vec::with_capacity(cw * ch);
    for y in cy..cy + ch {
        cropped.extend_from_slice(&px[y * w + cx..y * w + cx + cw]);
    }
    let src_rect = Rect::new(0, 0, cw as i32, ch as i32);
    let out_rect = Rect::new(0, 0, ow as i32, oh as i32);
    let mut s = surface(&cropped, src_rect);
    drop(cropped);
    if ow != cw || oh != ch {
        let filter = if ow * oh < cw * ch { Resample::BicubicSharper } else { Resample::PreserveDetails };
        s = resize_surface_in_canvas(&s, ow as f64 / cw as f64, oh as f64 / ch as f64, filter, src_rect);
    }
    let level = cmd["sharpen"].as_u64().unwrap_or(0) as u8;
    let medium = cmd["medium"].as_str().unwrap_or("screen");
    if let Some(p) = sharpen_params(level, medium, ow.max(oh)) {
        s = apply_in(&s, &p, out_rect, out_rect, None, out_rect);
    }
    let data = s.read_region(out_rect);
    let out: Vec<[f32; 4]> = data.chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect();
    Ok((ow, oh, out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn verkleinen_en_bijsnijden() {
        let (w, h) = (400, 300);
        // links zwart, rechts wit
        let px: Vec<[f32; 4]> = (0..w * h).map(|i| if i % w < w / 2 { [0.0, 0.0, 0.0, 1.0] } else { [1.0, 1.0, 1.0, 1.0] }).collect();
        let (ow, oh, out) = prepare(&json!({"cropX": 100, "cropY": 0, "cropW": 200, "cropH": 300, "outW": 100, "outH": 150}), &px, w, h).unwrap();
        assert_eq!((ow, oh, out.len()), (100, 150, 100 * 150));
        assert!(out[75 * 100 + 5][0] < 0.05, "links van het midden zwart");
        assert!(out[75 * 100 + 95][0] > 0.95, "rechts wit");
        assert!((out[0][3] - 1.0).abs() < 1e-3, "dekkend tot aan de rand");
    }

    #[test]
    fn verscherpen_verhoogt_randcontrast() {
        let (w, h) = (200, 100);
        let px: Vec<[f32; 4]> = (0..w * h).map(|i| if i % w < w / 2 { [0.3, 0.3, 0.3, 1.0] } else { [0.7, 0.7, 0.7, 1.0] }).collect();
        let (_, _, plain) = prepare(&json!({}), &px, w, h).unwrap();
        let (_, _, sharp) = prepare(&json!({"sharpen": 3, "medium": "screen"}), &px, w, h).unwrap();
        let row = 50 * w;
        assert!((plain[row + 99][0] - 0.3).abs() < 1e-3);
        assert!(sharp[row + 99][0] < plain[row + 99][0] - 0.01, "donkere kant van de rand wordt donkerder");
        assert!(sharp[row + 100][0] > plain[row + 100][0] + 0.01, "lichte kant lichter");
        assert!((sharp[row + 20][0] - 0.3).abs() < 1e-3, "vlak blijft vlak");
    }
}
