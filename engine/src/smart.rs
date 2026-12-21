//! Slimme selecties: magnetische lasso en snelle selectie.
//!
//! De algoritmen komen uit photocraft-algo (MIT OR Apache-2.0): `magnetic` (live wire,
//! Mortensen & Barrett) en `segment::quick` (snelle selectie). Het beeld wordt één keer
//! doorgestuurd en hier bewaard (één plaats), zodat elke muisbeweging alleen punten stuurt.

use std::sync::Mutex;

use anyhow::{anyhow, Result};
use photocraft_algo::magnetic::{Settings, Tracer};
use photocraft_algo::segment::{quick::quick_select, Sampler};
use photocraft_geom::Rect;
use serde_json::{json, Value};

struct Img {
    key: String,
    w: usize,
    h: usize,
    px: Vec<[u8; 4]>,
    tracer: Tracer,
}

static IMG: Mutex<Option<Img>> = Mutex::new(None);

struct U8Sampler<'a> {
    w: usize,
    h: usize,
    px: &'a [[u8; 4]],
}

impl Sampler for U8Sampler<'_> {
    fn rgba(&self, r: Rect) -> Vec<[f32; 4]> {
        let (rw, rh) = (r.width().max(0) as usize, r.height().max(0) as usize);
        let mut out = vec![[0f32; 4]; rw * rh];
        for (j, y) in (r.y0..r.y1).enumerate() {
            if y < 0 || y as usize >= self.h {
                continue;
            }
            for (i, x) in (r.x0..r.x1).enumerate() {
                if x < 0 || x as usize >= self.w {
                    continue;
                }
                let p = self.px[y as usize * self.w + x as usize];
                out[j * rw + i] = p.map(|c| c as f32 / 255.0);
            }
        }
        out
    }
}

fn settings(cmd: &Value) -> Settings {
    Settings::new(cmd["width"].as_f64().unwrap_or(10.0), cmd["contrast"].as_f64().unwrap_or(0.1) as f32)
}

fn pt(v: &Value) -> Option<[f64; 2]> {
    Some([v.get(0)?.as_f64()?, v.get(1)?.as_f64()?])
}

fn pts(v: &Value) -> Vec<[f64; 2]> {
    v.as_array().map(|a| a.iter().filter_map(pt).collect()).unwrap_or_default()
}

fn points_out(p: &[[f64; 2]]) -> Vec<u8> {
    let mut out = Vec::with_capacity(p.len() * 8);
    for q in p {
        out.extend_from_slice(&(q[0] as f32).to_le_bytes());
        out.extend_from_slice(&(q[1] as f32).to_le_bytes());
    }
    out
}

fn with_img<T>(cmd: &Value, f: impl FnOnce(&mut Img) -> T) -> Result<T> {
    let key = cmd["key"].as_str().unwrap_or_default();
    let mut g = IMG.lock().map_err(|_| anyhow!("beeldgeheugen geblokkeerd"))?;
    match g.as_mut() {
        Some(img) if img.key == key => Ok(f(img)),
        _ => Err(anyhow!("geen beeld")),
    }
}

/// `payload`: half RGBA (rechte alfa) van het hele document.
pub fn cache(cmd: &Value, w: usize, h: usize, payload: &[u8]) -> Result<Value> {
    if payload.len() != w * h * 8 {
        return Err(anyhow!("ongeldige pixelgegevens"));
    }
    let to8 = |c: &[u8]| (half::f16::from_le_bytes([c[0], c[1]]).to_f32().clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
    let px: Vec<[u8; 4]> = payload.chunks_exact(8).map(|p| [to8(&p[0..2]), to8(&p[2..4]), to8(&p[4..6]), to8(&p[6..8])]).collect();
    let key = cmd["key"].as_str().unwrap_or_default().to_string();
    let tracer = Tracer::new(Rect::new(0, 0, w as i32, h as i32));
    *IMG.lock().map_err(|_| anyhow!("beeldgeheugen geblokkeerd"))? = Some(Img { key, w, h, px, tracer });
    Ok(json!({"ok": true}))
}

/// Geeft het bewaarde beeld (8-bit RGBA) van het document met deze sleutel door aan `f`.
pub fn with_image<T>(key: &str, f: impl FnOnce(usize, usize, &[[u8; 4]]) -> T) -> Result<T> {
    let g = IMG.lock().map_err(|_| anyhow!("beeldgeheugen geblokkeerd"))?;
    match g.as_ref() {
        Some(img) if img.key == key => Ok(f(img.w, img.h, &img.px)),
        _ => Err(anyhow!("geen beeld")),
    }
}

pub fn has(cmd: &Value) -> bool {
    with_img(cmd, |_| ()).is_ok()
}

pub fn snap(cmd: &Value) -> Result<Vec<u8>> {
    let p = pt(&cmd["p"]).ok_or_else(|| anyhow!("punt ontbreekt"))?;
    let s = settings(cmd);
    with_img(cmd, |img| {
        let (w, h, px) = (img.w, img.h, &img.px);
        let mut fetch = |r: Rect| sub(px, w, h, r);
        img.tracer.snap(&mut fetch, p, s).map(|q| points_out(&[q])).unwrap_or_default()
    })
}

fn sub(px: &[[u8; 4]], w: usize, h: usize, r: Rect) -> Vec<[u8; 4]> {
    let r = r.intersect(&Rect::new(0, 0, w as i32, h as i32));
    let mut out = Vec::with_capacity((r.width().max(0) * r.height().max(0)) as usize);
    for y in r.y0..r.y1 {
        let row = y as usize * w;
        out.extend_from_slice(&px[row + r.x0 as usize..row + r.x1 as usize]);
    }
    out
}

pub fn trace(cmd: &Value) -> Result<Vec<u8>> {
    let from = pt(&cmd["from"]).ok_or_else(|| anyhow!("beginpunt ontbreekt"))?;
    let to = pt(&cmd["to"]).ok_or_else(|| anyhow!("eindpunt ontbreekt"))?;
    let guide = pts(&cmd["guide"]);
    let s = settings(cmd);
    with_img(cmd, |img| {
        let (w, h) = (img.w, img.h);
        let px = &img.px;
        let mut fetch = |r: Rect| sub(px, w, h, r);
        points_out(&img.tracer.trace(&mut fetch, from, to, &guide, s))
    })
}

/// Antwoord: 4 x u32 (x, y, w, h van een tegeluitgelijnd vak, `tile` breed), dan half-maskerwaarden.
pub fn quick(cmd: &Value) -> Result<Vec<u8>> {
    let points: Vec<(f32, f32)> = pts(&cmd["points"]).iter().map(|p| (p[0] as f32, p[1] as f32)).collect();
    let size = cmd["size"].as_f64().unwrap_or(20.0).max(1.0) as f32;
    let tile = cmd["tile"].as_u64().unwrap_or(512).max(1) as i32;
    with_img(cmd, |img| {
        let sampler = U8Sampler { w: img.w, h: img.h, px: &img.px };
        let canvas = Rect::new(0, 0, img.w as i32, img.h as i32);
        let Some(reg) = quick_select(&sampler, canvas, &points, size) else { return vec![0u8; 16] };
        let b = reg.bbox.intersect(&canvas);
        let x0 = b.x0.div_euclid(tile) * tile;
        let y0 = b.y0.div_euclid(tile) * tile;
        let x1 = ((b.x1 + tile - 1).div_euclid(tile) * tile).min(img.w as i32);
        let y1 = ((b.y1 + tile - 1).div_euclid(tile) * tile).min(img.h as i32);
        let (rw, rh) = ((x1 - x0).max(0) as usize, (y1 - y0).max(0) as usize);
        let mut out = Vec::with_capacity(16 + rw * rh * 2);
        for v in [x0 as u32, y0 as u32, rw as u32, rh as u32] {
            out.extend_from_slice(&v.to_le_bytes());
        }
        for y in y0..y1 {
            for x in x0..x1 {
                out.extend_from_slice(&half::f16::from_f32(reg.at(x, y)).to_le_bytes());
            }
        }
        out
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make(w: usize, h: usize) {
        // Donker vierkant (20..60) op lichte achtergrond.
        let mut payload = Vec::with_capacity(w * h * 8);
        for y in 0..h {
            for x in 0..w {
                let inside = (20..60).contains(&x) && (20..60).contains(&y);
                let v = if inside { 0.1f32 } else { 0.9 };
                for c in [v, v, v, 1.0] {
                    payload.extend_from_slice(&half::f16::from_f32(c).to_le_bytes());
                }
            }
        }
        cache(&json!({"key": "t"}), w, h, &payload).unwrap();
    }

    fn floats(b: &[u8]) -> Vec<f32> {
        b.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
    }

    #[test]
    fn magnetisch_en_snel() {
        make(80, 80);
        // Vastzetten bij de rand x=20 vanaf x=24.
        let s = floats(&snap(&json!({"key": "t", "p": [24.0, 40.0], "width": 10})).unwrap());
        assert!((s[0] - 20.0).abs() < 1.5, "snap {:?}", s);
        // Spoor langs de bovenrand.
        let t = floats(&trace(&json!({"key": "t", "from": [20.0, 23.0], "to": [60.0, 23.0], "guide": [[40.0, 25.0]], "width": 10})).unwrap());
        // Begin en einde liggen precies op from/to; daartussen volgt het de rand.
        let n = t.len() / 2;
        for p in t.chunks_exact(2).skip(2).take(n.saturating_sub(4)) {
            assert!((p[1] - 20.0).abs() < 1.0, "spoor {:?}", t);
        }
        // Snelle selectie in het vierkant.
        let q = quick(&json!({"key": "t", "points": [[30.0, 30.0], [50.0, 50.0]], "size": 6, "tile": 16})).unwrap();
        let hd: Vec<u32> = q[..16].chunks_exact(4).map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
        let (x0, y0, w) = (hd[0] as usize, hd[1] as usize, hd[2] as usize);
        let at = |x: usize, y: usize| {
            let i = 16 + ((y - y0) * w + (x - x0)) * 2;
            half::f16::from_le_bytes([q[i], q[i + 1]]).to_f32()
        };
        assert!(at(40, 40) > 0.9 && at(22, 22) > 0.5);
        assert!(x0 <= 20 && y0 <= 20);
        let outside = if x0 + w > 70 { at(70, 40) } else { 0.0 };
        assert!(outside < 0.1);
        assert!(!has(&json!({"key": "ander"})));
    }
}
