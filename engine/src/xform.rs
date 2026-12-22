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
    let out = if cmd["planes"].is_array() {
        let planes: Vec<([[f64; 2]; 4], [[f64; 2]; 4])> = cmd["planes"].as_array().unwrap().iter().filter_map(|v| {
            let (p, q) = (pts(&v["p"]), pts(&v["q"]));
            Some((p.try_into().ok()?, q.try_into().ok()?))
        }).collect();
        let m = PlaneMap::new(&planes).ok_or_else(|| anyhow!("teken eerst een vlak (de hoeken mogen niet op één lijn liggen)"))?;
        warp_mesh_surface(&src, src_rect, &move |x, y| m.at(x, y), interp)
    } else if cmd["pins"].is_array() {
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

type M3 = [f64; 9];

fn square_to_quad(q: &[[f64; 2]; 4]) -> Option<M3> {
    let [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = *q;
    let (dx1, dx2, dx3) = (x1 - x2, x3 - x2, x0 - x1 + x2 - x3);
    let (dy1, dy2, dy3) = (y1 - y2, y3 - y2, y0 - y1 + y2 - y3);
    let den = dx1 * dy2 - dx2 * dy1;
    if den.abs() < 1e-12 {
        return None;
    }
    let (g, h) = ((dx3 * dy2 - dx2 * dy3) / den, (dx1 * dy3 - dx3 * dy1) / den);
    Some([x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1.0])
}

fn apply(m: &M3, p: [f64; 2]) -> [f64; 2] {
    let w = m[6] * p[0] + m[7] * p[1] + m[8];
    [(m[0] * p[0] + m[1] * p[1] + m[2]) / w, (m[3] * p[0] + m[4] * p[1] + m[5]) / w]
}

fn invert(m: &M3) -> M3 {
    let [a, b, c, d, e, f, g, h, i] = *m;
    [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d]
}

fn mul(a: &M3, b: &M3) -> M3 {
    let mut o = [0.0; 9];
    for r in 0..3 {
        for c in 0..3 {
            o[r * 3 + c] = (0..3).map(|k| a[r * 3 + k] * b[k * 3 + c]).sum();
        }
    }
    o
}

struct Plane {
    p: [[f64; 2]; 4],
    from_unit: M3,
    to_unit: M3,
    map: M3,
    /// het vlak aan de andere kant van elke rand
    share: [Option<usize>; 4],
}

/// Vervormen in perspectief: elk vlak volgt zijn eigen perspectief, gedeelde randen sluiten aan en
/// buiten de vlakken gaat de foto mee met de dichtstbijzijnde. Gelijk aan `planesMap` in src/core/warps.ts.
pub struct PlaneMap(Vec<Plane>);

impl PlaneMap {
    pub fn new(v: &[([[f64; 2]; 4], [[f64; 2]; 4])]) -> Option<Self> {
        let same = |a: [f64; 2], b: [f64; 2]| (a[0] - b[0]).abs() < 1e-6 && (a[1] - b[1]).abs() < 1e-6;
        let mut out = Vec::new();
        for (i, (p, q)) in v.iter().enumerate() {
            let from_unit = square_to_quad(p)?;
            let to_unit = invert(&from_unit);
            let map = mul(&square_to_quad(q)?, &to_unit);
            let share = std::array::from_fn(|k| {
                let (a, b) = (p[k], p[(k + 1) % 4]);
                v.iter().enumerate().position(|(j, (o, _))| {
                    j != i && (0..4).any(|m| {
                        let (c, d) = (o[m], o[(m + 1) % 4]);
                        (same(c, a) && same(d, b)) || (same(c, b) && same(d, a))
                    })
                })
            });
            out.push(Plane { p: *p, from_unit, to_unit, map, share });
        }
        if out.is_empty() { None } else { Some(Self(out)) }
    }

    fn within(&self, i: usize, x: [f64; 2]) -> [f64; 2] {
        let pl = &self.0[i];
        let mut o = apply(&pl.map, x);
        let [u, v] = apply(&pl.to_unit, x);
        let edge = [([u, 0.0], 1.0 - v), ([1.0, v], u), ([u, 1.0], v), ([0.0, v], 1.0 - u)];
        for (k, (e, w)) in edge.iter().enumerate() {
            let Some(j) = pl.share[k] else { continue };
            let c = apply(&pl.from_unit, *e);
            let (mine, theirs) = (apply(&pl.map, c), apply(&self.0[j].map, c));
            o[0] += (theirs[0] - mine[0]) / 2.0 * w;
            o[1] += (theirs[1] - mine[1]) / 2.0 * w;
        }
        o
    }

    pub fn at(&self, x: f64, y: f64) -> (f64, f64) {
        let e = 1e-9;
        for (i, pl) in self.0.iter().enumerate() {
            let [u, v] = apply(&pl.to_unit, [x, y]);
            if u >= -e && u <= 1.0 + e && v >= -e && v <= 1.0 + e && in_poly(&pl.p, [x, y]) {
                let o = self.within(i, [x, y]);
                return (o[0], o[1]);
            }
        }
        let (mut sx, mut sy, mut sw) = (0.0, 0.0, 0.0);
        for (i, pl) in self.0.iter().enumerate() {
            let c = nearest(&pl.p, [x, y]);
            let (dx, dy) = (x - c[0], y - c[1]);
            let base = self.within(i, c);
            // recht doortrekken vanaf de rand
            let h = 0.5;
            let (m, mx, my) = (apply(&pl.map, c), apply(&pl.map, [c[0] + h, c[1]]), apply(&pl.map, [c[0], c[1] + h]));
            let w = 1.0 / (dx * dx + dy * dy).max(1e-9);
            sx += (base[0] + ((mx[0] - m[0]) * dx + (my[0] - m[0]) * dy) / h) * w;
            sy += (base[1] + ((mx[1] - m[1]) * dx + (my[1] - m[1]) * dy) / h) * w;
            sw += w;
        }
        (sx / sw, sy / sw)
    }
}

fn in_poly(q: &[[f64; 2]; 4], p: [f64; 2]) -> bool {
    let mut c = false;
    for i in 0..4 {
        let (a, b) = (q[i], q[(i + 3) % 4]);
        if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0] {
            c = !c;
        }
    }
    c
}

fn nearest(q: &[[f64; 2]; 4], p: [f64; 2]) -> [f64; 2] {
    let (mut best, mut out) = (f64::INFINITY, q[0]);
    for k in 0..4 {
        let (a, b) = (q[k], q[(k + 1) % 4]);
        let (vx, vy) = (b[0] - a[0], b[1] - a[1]);
        let l = vx * vx + vy * vy;
        let t = if l > 0.0 { (((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l).clamp(0.0, 1.0) } else { 0.0 };
        let c = [a[0] + vx * t, a[1] + vy * t];
        let d = (p[0] - c[0]).hypot(p[1] - c[1]);
        if d < best {
            best = d;
            out = c;
        }
    }
    out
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
    fn vlakken_sluiten_aan() {
        let l = [[100.0, 120.0], [300.0, 100.0], [300.0, 400.0], [100.0, 350.0]];
        let r = [[300.0, 100.0], [500.0, 130.0], [500.0, 380.0], [300.0, 400.0]];
        let (lq, rq) = ([[100.0, 100.0], [300.0, 100.0], [300.0, 400.0], [100.0, 400.0]], [[300.0, 100.0], [480.0, 60.0], [480.0, 430.0], [300.0, 400.0]]);
        let m = super::PlaneMap::new(&[(l, lq), (r, rq)]).unwrap();
        for k in 0..4 {
            let (x, y) = m.at(r[k][0], r[k][1]);
            assert!((x - rq[k][0]).abs() < 1e-3 && (y - rq[k][1]).abs() < 1e-3, "{x} {y}");
        }
        for y in (20..480).step_by(20) {
            let (a, b) = (m.at(299.999, y as f64), m.at(300.001, y as f64));
            assert!((a.0 - b.0).hypot(a.1 - b.1) < 0.05);
        }
    }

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
