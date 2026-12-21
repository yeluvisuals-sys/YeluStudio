//! Transformeren van pixels: vrije transformatie (vierhoek → projectief) en verdraaien
//! (Bézier-raster), met de resampling van photocraft-algo (MIT OR Apache-2.0; Keys-bicubisch,
//! voorvermenigvuldigde alfa, voorgefilterd bij verkleinen).

use anyhow::{anyhow, Result};
use photocraft_algo::transform::{warp_surface_clipped, Homography, Interp};
use photocraft_algo::warp::warp_mesh_surface;
use photocraft_color::PixelFormat;
use photocraft_geom::warp::BezierMesh;
use photocraft_geom::Rect;
use photocraft_raster::Surface;
use serde_json::Value;

fn f64s(v: &Value) -> Vec<f64> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default()
}

fn pts(v: &Value) -> Vec<[f64; 2]> {
    v.as_array().map(|a| a.iter().filter_map(|p| Some([p.get(0)?.as_f64()?, p.get(1)?.as_f64()?])).collect()).unwrap_or_default()
}

/// Resultaat: tegeluitgelijnd gebied (x, y, w, h) en de pixels (rechte alfa, RGBA f32).
pub struct Out {
    pub rect: [i32; 4],
    pub px: Vec<[f32; 4]>,
}

/// `px`: de bronpixels over (sx, sy, w, h). `cmd.bounds`: het bronvak [x0, y0, x1, y1] dat
/// getransformeerd wordt. Met `quad` (4 hoeken, met de klok mee vanaf linksboven) projectief,
/// met `mesh` (4×4 Bézier-controlepunten in documentcoördinaten) verdraaid.
pub fn transform(cmd: &Value, px: &[[f32; 4]], sx: i32, sy: i32, w: usize, h: usize) -> Result<Out> {
    let b = f64s(&cmd["bounds"]);
    if b.len() != 4 || b[2] <= b[0] || b[3] <= b[1] {
        return Err(anyhow!("ongeldig bronvak"));
    }
    let doc_w = cmd["docW"].as_i64().unwrap_or(i64::MAX / 4) as i32;
    let doc_h = cmd["docH"].as_i64().unwrap_or(i64::MAX / 4) as i32;
    let tile = cmd["tile"].as_i64().unwrap_or(512).max(1) as i32;
    let interp = match cmd["interp"].as_str().unwrap_or("bicubic") {
        "nearest" => Interp::Nearest,
        "bilinear" => Interp::Bilinear,
        _ => Interp::Bicubic,
    };
    let src_area = Rect::new(sx, sy, sx + w as i32, sy + h as i32);
    let flat: Vec<f32> = px.iter().flat_map(|p| p.iter().copied()).collect();
    let mut src = Surface::new(PixelFormat::RGBA32F);
    src.write_region(src_area, &flat);
    let src_rect = Rect::new(b[0].floor() as i32, b[1].floor() as i32, b[2].ceil() as i32, b[3].ceil() as i32).intersect(&src_area);
    let canvas = Rect::new(0, 0, doc_w, doc_h);
    let out = if cmd["pins"].is_array() {
        let pins: Vec<[f64; 4]> = cmd["pins"].as_array().unwrap().iter().map(|v| {
            let a = f64s(v);
            [a.first().copied().unwrap_or(0.0), a.get(1).copied().unwrap_or(0.0), a.get(2).copied().unwrap_or(0.0), a.get(3).copied().unwrap_or(0.0)]
        }).collect();
        if pins.is_empty() {
            return Err(anyhow!("zet minstens één speld"));
        }
        let f = move |x: f64, y: f64| mls_rigid(&pins, x, y);
        warp_mesh_surface(&src, src_rect, &f, interp)
    } else if cmd["mesh"].is_array() {
        let p = pts(&cmd["mesh"]);
        if p.len() != 16 {
            return Err(anyhow!("het raster heeft 16 punten nodig"));
        }
        let mesh = BezierMesh { us: vec![0.0, 1.0], vs: vec![0.0, 1.0], points: p };
        let (x0, y0, bw, bh) = (b[0], b[1], b[2] - b[0], b[3] - b[1]);
        let f = move |x: f64, y: f64| {
            let q = mesh.eval((x - x0) / bw, (y - y0) / bh);
            (q[0], q[1])
        };
        warp_mesh_surface(&src, src_rect, &f, interp)
    } else {
        let q = pts(&cmd["quad"]);
        if q.len() != 4 {
            return Err(anyhow!("de vierhoek heeft 4 hoeken nodig"));
        }
        let hm = Homography::rect_to_quad([b[0], b[1], b[2], b[3]], [q[0], q[1], q[2], q[3]]).ok_or_else(|| anyhow!("deze vorm kan niet (de hoeken liggen op één lijn)"))?;
        warp_surface_clipped(&src, src_rect, &hm, interp, canvas).map_err(|_| anyhow!("te weinig geheugen voor deze transformatie"))?
    };
    let c = out.content_bounds().intersect(&canvas);
    if c.is_empty() {
        return Ok(Out { rect: [0, 0, 0, 0], px: Vec::new() });
    }
    let x0 = c.x0.div_euclid(tile) * tile;
    let y0 = c.y0.div_euclid(tile) * tile;
    let x1 = ((c.x1 + tile - 1).div_euclid(tile) * tile).min(doc_w);
    let y1 = ((c.y1 + tile - 1).div_euclid(tile) * tile).min(doc_h);
    let r = Rect::new(x0, y0, x1, y1);
    let data = out.read_region(r);
    let px = data.chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect();
    Ok(Out { rect: [x0, y0, x1 - x0, y1 - y0], px })
}

/// Marionet: starre "moving least squares" (Schaefer e.a. 2006). Elke speld is [px, py, qx, qy]:
/// het bronpunt p gaat naar q, de rest vervormt zo star mogelijk mee.
pub fn mls_rigid(pins: &[[f64; 4]], x: f64, y: f64) -> (f64, f64) {
    let (mut sw, mut px, mut py, mut qx, mut qy) = (0.0, 0.0, 0.0, 0.0, 0.0);
    let mut ws = Vec::with_capacity(pins.len());
    for p in pins {
        let d2 = (p[0] - x).powi(2) + (p[1] - y).powi(2);
        if d2 < 1e-9 {
            return (p[2], p[3]);
        }
        let w = 1.0 / d2;
        ws.push(w);
        sw += w;
        px += w * p[0];
        py += w * p[1];
        qx += w * p[2];
        qy += w * p[3];
    }
    let (px, py, qx, qy) = (px / sw, py / sw, qx / sw, qy / sw);
    // draaiing r = Σ w q̂ · conj(p̂) (complexe getallen)
    let (mut rr, mut ri) = (0.0, 0.0);
    for (p, w) in pins.iter().zip(&ws) {
        let (ax, ay) = (p[0] - px, p[1] - py);
        let (bx, by) = (p[2] - qx, p[3] - qy);
        rr += w * (bx * ax + by * ay);
        ri += w * (by * ax - bx * ay);
    }
    let n = (rr * rr + ri * ri).sqrt();
    let (c, s) = if n > 1e-12 { (rr / n, ri / n) } else { (1.0, 0.0) };
    let (dx, dy) = (x - px, y - py);
    (qx + c * dx - s * dy, qy + s * dx + c * dy)
}

#[cfg(test)]
mod tests {
    #[test]
    fn marionet_star() {
        // twee spelden 90° gedraaid rond (0,0): een derde punt draait mee
        let pins = [[10.0, 0.0, 0.0, 10.0], [-10.0, 0.0, 0.0, -10.0]];
        let (x, y) = super::mls_rigid(&pins, 0.0, 5.0);
        assert!((x + 5.0).abs() < 1e-6 && y.abs() < 1e-6, "{x} {y}");
        let (x, y) = super::mls_rigid(&[[3.0, 4.0, 13.0, 4.0]], 50.0, 50.0);
        assert!((x - 60.0).abs() < 1e-9 && (y - 50.0).abs() < 1e-9);
    }

    use super::*;
    use serde_json::json;

    fn img() -> Vec<[f32; 4]> {
        // 40×20: links rood, rechts blauw
        (0..800).map(|i| if i % 40 < 20 { [1.0, 0.0, 0.0, 1.0] } else { [0.0, 0.0, 1.0, 1.0] }).collect()
    }

    #[test]
    fn verplaatsen_is_exact() {
        let o = transform(&json!({"bounds": [10, 10, 50, 30], "quad": [[110, 20], [150, 20], [150, 40], [110, 40]], "docW": 300, "docH": 300, "tile": 16}), &img(), 10, 10, 40, 20).unwrap();
        let at = |x: i32, y: i32| o.px[((y - o.rect[1]) * o.rect[2] + (x - o.rect[0])) as usize];
        assert_eq!(at(115, 25), [1.0, 0.0, 0.0, 1.0]);
        assert_eq!(at(145, 25), [0.0, 0.0, 1.0, 1.0]);
        assert_eq!(at(109, 25)[3], 0.0);
    }

    #[test]
    fn spiegelen_en_verdraaien() {
        // horizontaal spiegelen: de hoeken omgewisseld
        let o = transform(&json!({"bounds": [0, 0, 40, 20], "quad": [[40, 0], [0, 0], [0, 20], [40, 20]], "docW": 40, "docH": 20, "tile": 16}), &img(), 0, 0, 40, 20).unwrap();
        let at = |o: &Out, x: i32, y: i32| o.px[((y - o.rect[1]) * o.rect[2] + (x - o.rect[0])) as usize];
        assert!(at(&o, 5, 10)[2] > 0.99 && at(&o, 35, 10)[0] > 0.99);
        // raster dat alles 10 px naar rechts schuift
        let mesh: Vec<[f64; 2]> = (0..16).map(|k| [10.0 + (k % 4) as f64 * 40.0 / 3.0, (k / 4) as f64 * 20.0 / 3.0]).collect();
        let m = transform(&json!({"bounds": [0, 0, 40, 20], "mesh": mesh, "docW": 100, "docH": 20, "tile": 16}), &img(), 0, 0, 40, 20).unwrap();
        assert!(at(&m, 15, 10)[0] > 0.99 && at(&m, 45, 10)[2] > 0.99 && at(&m, 5, 10)[3] < 0.01);
    }
}
