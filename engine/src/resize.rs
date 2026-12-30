//! Beeldgrootte: een laag of masker van een document naar een andere documentmaat herberekenen.
//! Scheidbaar (eerst breedte, dan hoogte), met voorvermenigvuldigde alfa en herhaalde documentrand,
//! zodat dekkende lagen dekkend blijven tot aan de rand. De bron is een stuk van het document.

use anyhow::{anyhow, Result};
use half::f16;
use rayon::prelude::*;
use serde_json::Value;

fn sinc(x: f64) -> f64 {
    if x.abs() < 1e-9 {
        return 1.0;
    }
    let p = std::f64::consts::PI * x;
    p.sin() / p
}

/// Kern en halve breedte per methode.
fn kernel(name: &str, x: f64) -> f64 {
    let a = x.abs();
    match name {
        "bilinear" => (1.0 - a).max(0.0),
        "bicubic" => {
            if a < 1.0 {
                (1.5 * a - 2.5) * a * a + 1.0
            } else if a < 2.0 {
                ((-0.5 * a + 2.5) * a - 4.0) * a + 2.0
            } else {
                0.0
            }
        }
        _ => {
            if a < 3.0 {
                sinc(x) * sinc(x / 3.0)
            } else {
                0.0
            }
        }
    }
}

struct Taps {
    /// (index in de bron, gewicht); index < 0 = buiten het aangeleverde stuk
    t: Vec<(i32, f32)>,
}

/// Gewichten voor uitvoerpixels [o0, o1) langs één as.
fn taps(name: &str, doc: usize, out: usize, start: i64, len: usize, o0: usize, o1: usize) -> Vec<Taps> {
    let r = doc as f64 / out as f64;
    let scale = r.max(1.0);
    let sup = match name {
        "bilinear" => 1.0,
        "bicubic" => 2.0,
        _ => 3.0,
    } * scale;
    let local = |j: i64| -> i32 {
        let k = j.clamp(0, doc as i64 - 1) - start;
        if k < 0 || k >= len as i64 { -1 } else { k as i32 }
    };
    (o0..o1)
        .map(|i| {
            let c = (i as f64 + 0.5) * r - 0.5;
            if name == "nearest" {
                return Taps { t: vec![(local((c + 0.5).floor() as i64), 1.0)] };
            }
            let mut v: Vec<(i32, f64)> = Vec::new();
            for j in (c - sup).ceil() as i64..=(c + sup).floor() as i64 {
                let w = kernel(name, (j as f64 - c) / scale);
                if w == 0.0 {
                    continue;
                }
                let k = local(j);
                match v.iter_mut().find(|e| e.0 == k) {
                    Some(e) => e.1 += w,
                    None => v.push((k, w)),
                }
            }
            let sum: f64 = v.iter().map(|e| e.1).sum();
            Taps { t: v.into_iter().map(|(k, w)| (k, (w / sum) as f32)).collect() }
        })
        .collect()
}

/// Het tegeluitgelijnde uitvoerbereik dat door de bron [start, start + len) geraakt wordt.
fn span(doc: usize, out: usize, start: i64, len: usize, tile: usize) -> (usize, usize) {
    let k = out as f64 / doc as f64;
    let m = 3.0 * k.max(1.0) + 1.0;
    let a = ((start as f64 * k - m).floor().max(0.0) as usize).min(out - 1) / tile * tile;
    let b = (((start as f64 + len as f64) * k + m).ceil() as usize).div_ceil(tile) * tile;
    (a, b.min(out).max(a + 1))
}

/// `cmd`: w, h, sx, sy (het stuk), docW, docH, outW, outH, tile, interp, ch (4 = kleur, 1 = masker),
/// fill (waarde van een masker buiten het stuk). Antwoord: x, y, w, h (i32) en dan f16-pixels.
pub fn run(cmd: &Value, src: &[u8]) -> Result<Vec<u8>> {
    let n = |k: &str| cmd[k].as_f64().map(|v| v.round() as i64).ok_or_else(|| anyhow!("{k} ontbreekt"));
    let (w, h, dw, dh, ow, oh) = (n("w")?, n("h")?, n("docW")?, n("docH")?, n("outW")?, n("outH")?);
    if w < 1 || h < 1 || dw < 1 || dh < 1 || !(1..=60000).contains(&ow) || !(1..=60000).contains(&oh) {
        return Err(anyhow!("ongeldige afmetingen"));
    }
    let (w, h, dw, dh, ow, oh) = (w as usize, h as usize, dw as usize, dh as usize, ow as usize, oh as usize);
    let (sx, sy) = (n("sx")?, n("sy")?);
    let tile = n("tile").unwrap_or(512).max(1) as usize;
    let ch = if n("ch").unwrap_or(4) == 1 { 1 } else { 4 };
    if src.len() != w * h * ch * 2 {
        return Err(anyhow!("ongeldige pixelgegevens"));
    }
    let interp = match cmd["interp"].as_str().unwrap_or("auto") {
        "auto" => if ow * oh < dw * dh { "lanczos" } else { "bicubic" },
        x => x,
    };
    let fill = cmd["fill"].as_f64().unwrap_or(0.0) as f32;
    let (x0, x1) = span(dw, ow, sx, w, tile);
    let (y0, y1) = span(dh, oh, sy, h, tile);
    let (rw, rh) = (x1 - x0, y1 - y0);
    let tx = taps(interp, dw, ow, sx, w, x0, x1);
    let ty = taps(interp, dh, oh, sy, h, y0, y1);
    let at = |i: usize| f16::from_le_bytes([src[i * 2], src[i * 2 + 1]]).to_f32();

    let mut mid = vec![0f32; rw * h * ch];
    mid.par_chunks_mut(rw * ch).enumerate().for_each(|(y, out)| {
        let mut row = vec![0f32; w * ch];
        for x in 0..w {
            let o = (y * w + x) * ch;
            if ch == 1 {
                row[x] = at(o);
            } else {
                let a = at(o + 3);
                for c in 0..3 {
                    row[x * 4 + c] = at(o + c) * a;
                }
                row[x * 4 + 3] = a;
            }
        }
        for (x, t) in tx.iter().enumerate() {
            for &(k, g) in &t.t {
                for c in 0..ch {
                    out[x * ch + c] += g * if k < 0 { fill } else { row[k as usize * ch + c] };
                }
            }
        }
    });

    let mut res = vec![0u8; 16 + rw * rh * ch * 2];
    for (i, v) in [x0, y0, rw, rh].iter().enumerate() {
        res[i * 4..i * 4 + 4].copy_from_slice(&(*v as i32).to_le_bytes());
    }
    res[16..].par_chunks_mut(rw * ch * 2).enumerate().for_each(|(y, out)| {
        let mut acc = vec![0f32; rw * ch];
        for &(k, g) in &ty[y].t {
            if k < 0 {
                acc.iter_mut().for_each(|a| *a += g * fill);
            } else {
                let r = &mid[k as usize * rw * ch..(k as usize + 1) * rw * ch];
                acc.iter_mut().zip(r).for_each(|(a, v)| *a += g * v);
            }
        }
        if ch == 1 {
            acc.iter_mut().for_each(|v| *v = v.clamp(0.0, 1.0));
        } else {
            for p in acc.chunks_exact_mut(4) {
                let a = p[3];
                if a < 1e-4 {
                    p.fill(0.0);
                    continue;
                }
                for c in 0..3 {
                    p[c] = (p[c] / a).max(0.0);
                    // aan zachte randen kan de scherpe kern doorschieten
                    if a < 0.999 {
                        p[c] = p[c].min(1.0);
                    }
                }
                p[3] = if a > 0.9995 { 1.0 } else { a };
            }
        }
        for (o, v) in out.chunks_exact_mut(2).zip(&acc) {
            o.copy_from_slice(&f16::from_f32(*v).to_le_bytes());
        }
    });
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn bytes(v: &[f32]) -> Vec<u8> {
        v.iter().flat_map(|x| f16::from_f32(*x).to_le_bytes()).collect()
    }
    fn parse(b: &[u8]) -> ([i32; 4], Vec<f32>) {
        let h: Vec<i32> = b[..16].chunks(4).map(|c| i32::from_le_bytes(c.try_into().unwrap())).collect();
        (h.try_into().unwrap(), b[16..].chunks(2).map(|c| f16::from_le_bytes([c[0], c[1]]).to_f32()).collect())
    }

    #[test]
    fn dekkend_tot_aan_de_rand() {
        let px: Vec<f32> = (0..40 * 30).flat_map(|i| if i % 40 < 20 { [0.2, 0.2, 0.2, 1.0] } else { [0.8, 0.8, 0.8, 1.0] }).collect();
        for (ow, oh) in [(80, 60), (20, 15), (55, 13)] {
            for m in ["auto", "nearest", "bilinear", "bicubic", "lanczos"] {
                let r = run(&json!({"w": 40, "h": 30, "sx": 0, "sy": 0, "docW": 40, "docH": 30, "outW": ow, "outH": oh, "tile": 512, "interp": m}), &bytes(&px)).unwrap();
                let (rect, o) = parse(&r);
                assert_eq!(rect, [0, 0, ow, oh]);
                assert!(o.chunks(4).all(|p| p[3] == 1.0), "{m} dekkend");
                assert!((o[0] - 0.2).abs() < 2e-3 && (o[(ow as usize - 1) * 4] - 0.8).abs() < 2e-3, "{m} randen");
            }
        }
    }

    #[test]
    fn stuk_van_het_document_geeft_hetzelfde_als_het_geheel() {
        let (w, h) = (64usize, 48usize);
        let mut whole = vec![0f32; w * h * 4];
        let mut part = vec![0f32; 16 * 16 * 4];
        for y in 0..16 {
            for x in 0..16 {
                let v = [(x as f32) / 16.0, (y as f32) / 16.0, 0.5, 1.0];
                whole[((y + 16) * w + x + 32) * 4..][..4].copy_from_slice(&v);
                part[(y * 16 + x) * 4..][..4].copy_from_slice(&v);
            }
        }
        let base = json!({"docW": 64, "docH": 48, "outW": 100, "outH": 75, "tile": 8, "interp": "bicubic"});
        let go = |w: usize, h: usize, sx: i32, sy: i32, d: &[f32]| {
            let mut c = base.clone();
            for (k, v) in [("w", w as i32), ("h", h as i32), ("sx", sx), ("sy", sy)] {
                c[k] = json!(v);
            }
            parse(&run(&c, &bytes(d)).unwrap())
        };
        let (_, a) = go(w, h, 0, 0, &whole);
        let (r, b) = go(16, 16, 32, 16, &part);
        assert!(r[0] > 0 && r[2] < 100);
        for y in 0..75i32 {
            for x in 0..100i32 {
                let inside = x >= r[0] && y >= r[1] && x < r[0] + r[2] && y < r[1] + r[3];
                for c in 0..4 {
                    let q = if inside { b[(((y - r[1]) * r[2] + x - r[0]) * 4 + c) as usize] } else { 0.0 };
                    assert!((a[((y * 100 + x) * 4 + c) as usize] - q).abs() < 1e-3);
                }
            }
        }
    }

    #[test]
    fn wit_masker_blijft_wit_buiten_het_stuk() {
        let r = run(&json!({"w": 8, "h": 8, "sx": 8, "sy": 8, "docW": 24, "docH": 24, "outW": 48, "outH": 48, "tile": 512, "interp": "bilinear", "ch": 1, "fill": 1.0}), &bytes(&[0.0; 64])).unwrap();
        let (_, o) = parse(&r);
        assert_eq!(o[0], 1.0);
        assert_eq!(o[24 * 48 + 24], 0.0);
    }
}
