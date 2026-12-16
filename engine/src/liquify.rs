//! Uitvloeien (Liquify): een verplaatsingsveld dat je met penseelstreken bewerkt, met een
//! verkleind voorbeeld dat bij elke muisbeweging alleen het gewijzigde stuk opnieuw tekent.
//! Het rekenwerk komt uit photocraft-algo (MIT OR Apache-2.0). Er is één sessie tegelijk: het
//! venster Uitvloeien is modaal.

use anyhow::{anyhow, Result};
use photocraft_algo::liquify::{apply_liquify, auto_cell, LiquifyField, LiquifyStroke, LiquifyTool, ProxyImage};
use photocraft_color::PixelFormat;
use photocraft_geom::Rect;
use photocraft_raster::Surface;
use serde_json::Value;
use std::sync::Mutex;

struct Session {
    proxy: ProxyImage,
    field: LiquifyField,
    cell: f64,
    strokes: Vec<LiquifyStroke>,
    cur: Option<LiquifyStroke>,
    last: [f64; 3],
    view: Vec<[u8; 4]>,
}

static SESSION: Mutex<Option<Session>> = Mutex::new(None);

fn tool(name: &str) -> Result<LiquifyTool> {
    Ok(match name {
        "forwardWarp" => LiquifyTool::ForwardWarp,
        "reconstruct" => LiquifyTool::Reconstruct,
        "smooth" => LiquifyTool::Smooth,
        "twirlCw" => LiquifyTool::TwirlCw,
        "twirlCcw" => LiquifyTool::TwirlCcw,
        "pucker" => LiquifyTool::Pucker,
        "bloat" => LiquifyTool::Bloat,
        "pushLeft" => LiquifyTool::PushLeft,
        "freeze" => LiquifyTool::Freeze,
        "thaw" => LiquifyTool::Thaw,
        "reconstructAll" => LiquifyTool::ReconstructAll,
        "freezeAll" => LiquifyTool::FreezeAll,
        "thawAll" => LiquifyTool::ThawAll,
        "invertFreeze" => LiquifyTool::InvertFreeze,
        _ => return Err(anyhow!("onbekend uitvloeigereedschap: {name}")),
    })
}

fn n(cmd: &Value, k: &str, d: f64) -> f64 {
    cmd[k].as_f64().unwrap_or(d)
}

fn surface(px: &[[f32; 4]], r: Rect) -> Surface {
    let flat: Vec<f32> = px.iter().flat_map(|p| p.iter().copied()).collect();
    let mut s = Surface::new(PixelFormat::RGBA32F);
    s.write_region(r, &flat);
    s
}

impl Session {
    /// Tekent proxygebied `r` opnieuw (met bevroren delen rood getint) en geeft kop + pixels terug.
    fn render(&mut self, r: [usize; 4]) -> Vec<u8> {
        let [x0, y0, x1, y1] = [r[0].min(self.proxy.w), r[1].min(self.proxy.h), r[2].min(self.proxy.w), r[3].min(self.proxy.h)];
        let mut out = Vec::new();
        for v in [x0, y0, x1.max(x0), y1.max(y0)] {
            out.extend_from_slice(&(v as u32).to_le_bytes());
        }
        if x1 <= x0 || y1 <= y0 {
            return out;
        }
        self.proxy.render(&self.field, [x0, y0, x1, y1], &mut self.view);
        let (b, s) = (self.proxy.bounds, self.proxy.scale);
        let fr = self.field.freeze.iter().any(|&f| f > 0.0);
        for y in y0..y1 {
            for x in x0..x1 {
                let mut p = self.view[y * self.proxy.w + x];
                if fr {
                    let f = self.field.freeze_at(f64::from(b.x0) + (x as f64 + 0.5) * s, f64::from(b.y0) + (y as f64 + 0.5) * s);
                    if f > 0.0 {
                        let k = 0.45 * f;
                        p[0] = (f32::from(p[0]) * (1.0 - k) + 230.0 * k) as u8;
                        p[1] = (f32::from(p[1]) * (1.0 - k) + 40.0 * k) as u8;
                        p[2] = (f32::from(p[2]) * (1.0 - k) + 40.0 * k) as u8;
                        p[3] = p[3].max((255.0 * k) as u8);
                    }
                }
                out.extend_from_slice(&p);
            }
        }
        out
    }

    fn full(&mut self) -> Vec<u8> {
        let (w, h) = (self.proxy.w, self.proxy.h);
        self.render([0, 0, w, h])
    }

    fn rebuild(&mut self) {
        self.field = LiquifyField::from_strokes(self.proxy.bounds, self.cell, &self.strokes);
    }
}

/// Begint een sessie met de pixels van de laag over (x, y, w, h). Antwoord: [pw, ph, schaal×1000]
/// en daarna het volledige voorbeeld (voorvermenigvuldigd RGBA8, met een kop zoals `render`).
pub fn begin(cmd: &Value, px: &[[f32; 4]], w: usize, h: usize) -> Result<Vec<u8>> {
    let (x, y) = (n(cmd, "x", 0.0) as i32, n(cmd, "y", 0.0) as i32);
    let r = Rect::new(x, y, x + w as i32, y + h as i32);
    let src = surface(px, r);
    let proxy = ProxyImage::new(&src, r, n(cmd, "maxSide", 1600.0).max(64.0) as usize);
    drop(src);
    let cell = auto_cell(r);
    let mut s = Session { field: LiquifyField::new(r, cell), cell, strokes: Vec::new(), cur: None, last: [0.0; 3], view: vec![[0; 4]; proxy.w * proxy.h], proxy };
    let mut out = Vec::new();
    for v in [s.proxy.w as u32, s.proxy.h as u32, (s.proxy.scale * 1000.0) as u32] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&s.full());
    *SESSION.lock().unwrap() = Some(s);
    Ok(out)
}

/// Een streek: `phase` begin / move / end, met gereedschap, penseel en punt (documentpixels).
pub fn stroke(cmd: &Value) -> Result<Vec<u8>> {
    let mut g = SESSION.lock().unwrap();
    let s = g.as_mut().ok_or_else(|| anyhow!("geen uitvloeisessie"))?;
    let p = [n(cmd, "x", 0.0), n(cmd, "y", 0.0), n(cmd, "pressure", 1.0).clamp(0.0, 1.0)];
    let dirty = match cmd["phase"].as_str().unwrap_or("move") {
        "begin" => {
            let mut st = LiquifyStroke::new(tool(cmd["tool"].as_str().unwrap_or("forwardWarp"))?, n(cmd, "size", 100.0).clamp(1.0, 15000.0));
            st.density = n(cmd, "density", 50.0).clamp(0.0, 100.0);
            st.pressure = n(cmd, "brushPressure", 100.0).clamp(0.0, 100.0);
            st.rate = n(cmd, "rate", 80.0).clamp(0.0, 100.0);
            st.points.push(vec![p[0], p[1], p[2]]);
            let d = s.field.stroke_begin(&st, p);
            s.cur = Some(st);
            s.last = p;
            d
        }
        "move" => {
            let Some(st) = s.cur.as_mut() else { return Ok(s.render([0, 0, 0, 0])) };
            let ms = n(cmd, "ms", 16.0).clamp(0.0, 250.0);
            st.points.push(vec![p[0], p[1], p[2], ms]);
            let st = st.clone();
            let d = s.field.stroke_segment_live(&st, s.last, p, ms);
            s.last = p;
            d
        }
        _ => {
            if let Some(st) = s.cur.take() {
                s.strokes.push(st);
            }
            return Ok(s.render([0, 0, 0, 0]));
        }
    };
    let r = s.proxy.proxy_rect(dirty);
    Ok(s.render(r))
}

/// Bewerking op het hele veld (alles herstellen, masker alles/geen/omkeren), daarna het volledige
/// voorbeeld.
pub fn global(cmd: &Value) -> Result<Vec<u8>> {
    let mut g = SESSION.lock().unwrap();
    let s = g.as_mut().ok_or_else(|| anyhow!("geen uitvloeisessie"))?;
    let mut st = LiquifyStroke::new(tool(cmd["tool"].as_str().unwrap_or(""))?, 100.0);
    if let Some(a) = cmd["amount"].as_f64() {
        st.amount = Some(a.clamp(0.0, 100.0));
    }
    s.field.apply_stroke(&st);
    s.strokes.push(st);
    Ok(s.full())
}

/// Laatste streek ongedaan maken (het veld wordt opnieuw opgebouwd uit de overige streken).
pub fn undo() -> Result<(usize, Vec<u8>)> {
    let mut g = SESSION.lock().unwrap();
    let s = g.as_mut().ok_or_else(|| anyhow!("geen uitvloeisessie"))?;
    s.strokes.pop();
    s.rebuild();
    Ok((s.strokes.len(), s.full()))
}

/// Past het veld toe op de volle pixels over (x, y, w, h) en sluit de sessie.
pub fn apply(cmd: &Value, px: &[[f32; 4]], w: usize, h: usize) -> Result<Vec<[f32; 4]>> {
    let s = SESSION.lock().unwrap().take().ok_or_else(|| anyhow!("geen uitvloeisessie"))?;
    let (x, y) = (n(cmd, "x", 0.0) as i32, n(cmd, "y", 0.0) as i32);
    let r = Rect::new(x, y, x + w as i32, y + h as i32);
    if r != s.field.bounds {
        return Err(anyhow!("de laag is veranderd tijdens het uitvloeien"));
    }
    if s.field.is_identity() {
        return Ok(px.to_vec());
    }
    let out = apply_liquify(&surface(px, r), &s.field);
    let data = out.read_region(r);
    Ok(data.chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect())
}

pub fn end() {
    *SESSION.lock().unwrap() = None;
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// 64×64: verticale strepen, zwart/wit om de 8 px.
    fn img() -> Vec<[f32; 4]> {
        (0..64 * 64).map(|i| if (i % 64) / 8 % 2 == 0 { [0.0, 0.0, 0.0, 1.0] } else { [1.0, 1.0, 1.0, 1.0] }).collect()
    }

    #[test]
    fn duwen_verschuift_en_herstellen_zet_terug() {
        let px = img();
        let b = begin(&json!({"x": 0, "y": 0, "maxSide": 64}), &px, 64, 64).unwrap();
        assert_eq!(u32::from_le_bytes(b[0..4].try_into().unwrap()), 64);
        stroke(&json!({"phase": "begin", "tool": "forwardWarp", "size": 40, "x": 20, "y": 32})).unwrap();
        for k in 1..=10 {
            stroke(&json!({"phase": "move", "x": 20 + k, "y": 32, "ms": 16})).unwrap();
        }
        stroke(&json!({"phase": "end"})).unwrap();
        let (left, _) = undo().unwrap();
        assert_eq!(left, 0);
        // opnieuw, nu toepassen
        stroke(&json!({"phase": "begin", "tool": "forwardWarp", "size": 40, "x": 20, "y": 32})).unwrap();
        for k in 1..=10 {
            stroke(&json!({"phase": "move", "x": 20 + k, "y": 32, "ms": 16})).unwrap();
        }
        stroke(&json!({"phase": "end"})).unwrap();
        let out = apply(&json!({"x": 0, "y": 0}), &px, 64, 64).unwrap();
        let changed = out.iter().zip(&px).filter(|(a, b)| (a[0] - b[0]).abs() > 0.2).count();
        assert!(changed > 50, "er is iets verschoven ({changed} pixels)");
        // hoeken liggen buiten het penseel en blijven gelijk
        assert!((out[0][0] - px[0][0]).abs() < 1e-3 && (out[64 * 64 - 1][0] - px[64 * 64 - 1][0]).abs() < 1e-3);
        assert!(SESSION.lock().unwrap().is_none());
    }
}
