//! Kabels en draden tegen de lucht vinden: dunne donkere lijnen met aan beide kanten dezelfde kleur,
//! gevolgd van punt tot punt (ook over kleine onderbrekingen), en alleen als er genoeg lucht achter zit.

use anyhow::{anyhow, Result};
use rayon::prelude::*;
use serde_json::{json, Value};

struct Plane {
    w: usize,
    h: usize,
    v: Vec<f32>,
}

impl Plane {
    fn at(&self, x: f32, y: f32) -> f32 {
        let fx = x.clamp(0.0, (self.w - 1) as f32);
        let fy = y.clamp(0.0, (self.h - 1) as f32);
        let (x0, y0) = (fx as usize, fy as usize);
        let (x1, y1) = ((x0 + 1).min(self.w - 1), (y0 + 1).min(self.h - 1));
        let (tx, ty) = (fx - x0 as f32, fy - y0 as f32);
        let g = |x: usize, y: usize| self.v[y * self.w + x];
        (g(x0, y0) * (1.0 - tx) + g(x1, y0) * tx) * (1.0 - ty) + (g(x0, y1) * (1.0 - tx) + g(x1, y1) * tx) * ty
    }
    fn blur(&self, s: f32) -> Plane {
        let r = (s * 3.0).ceil() as i64;
        let k: Vec<f32> = (-r..=r).map(|i| (-(i * i) as f32 / (2.0 * s * s)).exp()).collect();
        let sum: f32 = k.iter().sum();
        let (w, h) = (self.w, self.h);
        let mut a = vec![0f32; w * h];
        a.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
            for (x, o) in row.iter_mut().enumerate() {
                *o = k.iter().enumerate().map(|(i, k)| k * self.v[y * w + (x as i64 + i as i64 - r).clamp(0, w as i64 - 1) as usize]).sum::<f32>() / sum;
            }
        });
        let mut b = vec![0f32; w * h];
        b.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
            for (i, k) in k.iter().enumerate() {
                let yy = (y as i64 + i as i64 - r).clamp(0, h as i64 - 1) as usize;
                for (o, v) in row.iter_mut().zip(&a[yy * w..(yy + 1) * w]) {
                    *o += k * v / sum;
                }
            }
        });
        Plane { w, h, v: b }
    }
}

fn lab(p: [f32; 3]) -> [f32; 3] {
    let l = p.map(|v| if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) });
    let f = |t: f32| if t > 0.008856 { t.cbrt() } else { 7.787 * t + 16.0 / 116.0 };
    let x = f((0.4125 * l[0] + 0.3576 * l[1] + 0.1804 * l[2]) / 0.9505);
    let y = f(0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]);
    let z = f((0.0193 * l[0] + 0.1192 * l[1] + 0.9503 * l[2]) / 1.089);
    [116.0 * y - 16.0, 500.0 * (x - y), 200.0 * (y - z)]
}

/// Eén draad: punten in beeldpixels en de dikte.
#[derive(Debug)]
pub struct Wire {
    pub points: Vec<[f32; 2]>,
    pub width: f32,
}

/// `sky`: kans op lucht op een raster van `s` × `s` (0..1). Lange zijde van `px` hoogstens ~1600.
pub fn find(px: &[[f32; 3]], w: usize, h: usize, sky: &[f32], s: usize) -> Vec<Wire> {
    let labs: Vec<[f32; 3]> = px.par_iter().map(|p| lab(*p)).collect();
    let planes: Vec<Plane> = (0..3).map(|c| Plane { w, h, v: labs.iter().map(|l| l[c]).collect() }).collect();
    let n = w * h;
    // ribbelsterkte met richting, op drie diktes
    let mut ridge = vec![[0f32; 4]; n]; // sterkte, tx, ty, sigma
    for sg in [0.8f32, 1.4, 2.2] {
        let g = planes[0].blur(sg);
        ridge.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
            let (u, d) = (y.saturating_sub(1) * w, (y + 1).min(h - 1) * w);
            let m = y * w;
            for (x, o) in row.iter_mut().enumerate() {
                let (l, r) = (x.saturating_sub(1), (x + 1).min(w - 1));
                let v = &g.v;
                let xx = v[m + l] + v[m + r] - 2.0 * v[m + x];
                let yy = v[u + x] + v[d + x] - 2.0 * v[m + x];
                let xy = (v[u + l] + v[d + r] - v[u + r] - v[d + l]) / 4.0;
                let t = (((xx - yy) / 2.0).powi(2) + xy * xy).sqrt();
                let (l1, l2) = ((xx + yy) / 2.0 + t, (xx + yy) / 2.0 - t);
                if l1 > 0.0 && l1 > 2.5 * l2.abs() {
                    let k = l1 * sg * sg;
                    if k > o[0] {
                        let a = 0.5 * (2.0 * xy).atan2(xx - yy);
                        *o = [k, -a.sin(), a.cos(), sg];
                    }
                }
            }
        });
    }
    let strength = Plane { w, h, v: ridge.iter().map(|r| r[0]).collect() };
    let soft: Vec<Plane> = planes.iter().map(|p| p.blur(1.2)).collect();
    // 2 = begin van een draad, 1 = mag een draad voortzetten
    let kind: Vec<u8> = (0..n)
        .into_par_iter()
        .map(|i| {
            let [r, tx, ty, _] = ridge[i];
            if r < 0.25 {
                return 0;
            }
            let (x, y) = ((i % w) as f32, (i / w) as f32);
            let (nx, ny) = (-ty, tx);
            let side = |q: f32| [0, 1, 2].map(|c| soft[c].at(x + q * nx, y + q * ny));
            let (a, b) = (side(6.0), side(-6.0));
            let diff = ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt();
            let dark = a[0].min(b[0]) - planes[0].v[i];
            let peak = r >= strength.at(x + nx, y + ny) && r >= strength.at(x - nx, y - ny);
            if peak && r > 0.8 && diff < 7.0 && dark > 2.0 {
                2
            } else if diff < 12.0 && dark > 0.6 {
                1
            } else {
                0
            }
        })
        .collect();
    let in_sky = |x: f32, y: f32| {
        // naast de draad kijken: de draad zelf wordt vaak niet als lucht herkend
        let (sx, sy) = (x / w as f32 * s as f32, y / h as f32 * s as f32);
        (-1..=1).any(|j: i32| {
            let (xx, yy) = (sx.clamp(0.0, s as f32 - 1.0) as usize, (sy + 1.5 * j as f32).clamp(0.0, s as f32 - 1.0) as usize);
            sky[yy * s + xx] > 0.5
        })
    };
    let mut seeds: Vec<usize> = (0..n).filter(|&i| kind[i] == 2 && in_sky((i % w) as f32, (i / w) as f32)).collect();
    seeds.sort_by(|a, b| ridge[*b][0].total_cmp(&ridge[*a][0]));
    let mut used = vec![false; n];
    let diag = ((w * w + h * h) as f32).sqrt();
    let mut out: Vec<Wire> = Vec::new();
    for i in seeds {
        if used[i] {
            continue;
        }
        let start = [(i % w) as f32, (i / w) as f32];
        let mut path: Vec<[f32; 2]> = vec![start];
        let (mut hits, mut total, mut sum) = (1usize, 1usize, ridge[i][3]);
        for sign in [1f32, -1.0] {
            let [mut x, mut y] = start;
            let (mut tx, mut ty) = (ridge[i][1] * sign, ridge[i][2] * sign);
            let mut seg: Vec<([f32; 2], bool)> = Vec::new();
            let mut gap = 0;
            while seg.len() < 4000 {
                let (px, py) = (x + 2.0 * tx, y + 2.0 * ty);
                let mut best: Option<(f32, usize, f32, f32)> = None;
                for j in -2..=2i32 {
                    let q = j as f32 * 0.8;
                    let (ix, iy) = ((px - ty * q).round(), (py + tx * q).round());
                    if ix < 0.0 || iy < 0.0 || ix >= w as f32 || iy >= h as f32 {
                        continue;
                    }
                    let k = iy as usize * w + ix as usize;
                    let c = (ridge[k][1] * tx + ridge[k][2] * ty).abs();
                    if kind[k] > 0 && c > 0.94 {
                        let v = ridge[k][0] * c / (1.0 + 0.3 * j.abs() as f32);
                        if best.is_none_or(|b| v > b.0) {
                            best = Some((v, k, ix, iy));
                        }
                    }
                }
                if let Some((_, k, ix, iy)) = best {
                    let f = if ridge[k][1] * tx + ridge[k][2] * ty < 0.0 { -1.0 } else { 1.0 };
                    tx = 0.85 * tx + 0.15 * f * ridge[k][1];
                    ty = 0.85 * ty + 0.15 * f * ridge[k][2];
                    let l = tx.hypot(ty);
                    tx /= l;
                    ty /= l;
                    x = ix * 0.7 + px * 0.3;
                    y = iy * 0.7 + py * 0.3;
                    gap = 0;
                    hits += 1;
                    sum += ridge[k][3];
                    seg.push(([x, y], true));
                } else {
                    x = px;
                    y = py;
                    gap += 1;
                    seg.push(([x, y], false));
                    if gap > 14 || x < 0.0 || y < 0.0 || x >= w as f32 || y >= h as f32 {
                        break;
                    }
                }
            }
            while seg.last().is_some_and(|p| !p.1) {
                seg.pop();
            }
            total += seg.len();
            if sign > 0.0 {
                path.extend(seg.iter().map(|p| p.0));
            } else {
                path.splice(0..0, seg.iter().rev().map(|p| p.0));
            }
        }
        for p in &path {
            let (cx, cy) = (p[0] as i64, p[1] as i64);
            for y in (cy - 3).max(0)..=(cy + 3).min(h as i64 - 1) {
                for x in (cx - 3).max(0)..=(cx + 3).min(w as i64 - 1) {
                    used[y as usize * w + x as usize] = true;
                }
            }
        }
        let (a, b) = (path[0], path[path.len() - 1]);
        let len = (b[0] - a[0]).hypot(b[1] - a[1]);
        let against = path.iter().filter(|p| in_sky(p[0], p[1])).count() as f32 / path.len() as f32;
        if len < 0.1 * diag || (hits as f32) < 0.6 * total as f32 || against < 0.35 || bend(&path) > 0.004 * diag {
            continue;
        }
        out.push(Wire { width: 2.0 + 2.6 * sum / hits as f32, points: path });
        if out.len() >= 40 {
            break;
        }
    }
    out
}

/// Hoe ver een pad van een flauwe boog (parabool) afwijkt: 90e percentiel, in pixels.
fn bend(p: &[[f32; 2]]) -> f32 {
    let (a, b) = (p[0], p[p.len() - 1]);
    let l = (b[0] - a[0]).hypot(b[1] - a[1]).max(1.0);
    let (ux, uy) = ((b[0] - a[0]) / l, (b[1] - a[1]) / l);
    let q: Vec<(f64, f64)> = p.iter().map(|p| ((((p[0] - a[0]) * ux + (p[1] - a[1]) * uy) / l) as f64, (-(p[0] - a[0]) * uy + (p[1] - a[1]) * ux) as f64)).collect();
    // y = c0 + c1 t + c2 t²
    let mut m = [[0f64; 4]; 3];
    for (t, y) in &q {
        let f = [1.0, *t, t * t];
        for i in 0..3 {
            for j in 0..3 {
                m[i][j] += f[i] * f[j];
            }
            m[i][3] += f[i] * y;
        }
    }
    for i in 0..3 {
        m[i][i] += 1e-9;
        for j in 0..3 {
            if i != j {
                let k = m[j][i] / m[i][i];
                for c in 0..4 {
                    m[j][c] -= k * m[i][c];
                }
            }
        }
    }
    let c = [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
    let mut e: Vec<f32> = q.iter().map(|(t, y)| (y - c[0] - c[1] * t - c[2] * t * t).abs() as f32).collect();
    e.sort_by(f32::total_cmp);
    e[(e.len() * 9) / 10]
}

/// Zoekt draden in het gecachte beeld. Antwoord: `{wires: [{width, points: [[x, y], …]}]}` in fotopixels.
pub fn wires(cmd: &Value) -> Result<Value> {
    let key = cmd["key"].as_str().unwrap_or_default();
    let (w, h, k, small) = crate::smart::with_image(key, |w, h, px| {
        let k = w.max(h).div_ceil(1700).max(1);
        let (sw, sh) = (w / k, h / k);
        let small: Vec<[f32; 3]> = (0..sw * sh)
            .into_par_iter()
            .map(|i| {
                let (x, y) = (i % sw * k, i / sw * k);
                let mut s = [0u32; 3];
                for yy in y..y + k {
                    for xx in x..x + k {
                        let p = px[yy * w + xx];
                        for c in 0..3 {
                            s[c] += p[c] as u32;
                        }
                    }
                }
                s.map(|v| v as f32 / (255 * k * k) as f32)
            })
            .collect();
        (sw, sh, k as f32, small)
    })?;
    if w < 64 || h < 64 {
        return Err(anyhow!("de foto is te klein om kabels in te zoeken"));
    }
    let px: Vec<[f32; 4]> = small.iter().map(|p| [p[0], p[1], p[2], 1.0]).collect();
    let (s, prob) = crate::ai::prob_map(&json!({"model": cmd["model"], "kind": "sky"}), &px, w, h)?;
    let sky: Vec<f32> = prob.iter().map(|&v| v as f32 / 255.0).collect();
    let list: Vec<Value> = find(&small, w, h, &sky, s)
        .iter()
        .map(|w| {
            let last = w.points.len() - 1;
            let pts: Vec<[f32; 2]> = w.points.iter().enumerate().filter(|(i, _)| i % 8 == 0 || *i == last).map(|(_, p)| [(p[0] + 0.5) * k, (p[1] + 0.5) * k]).collect();
            json!({"width": w.width * k, "points": pts})
        })
        .collect();
    Ok(json!({"ok": true, "wires": list}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scene(wire: bool) -> Vec<[f32; 3]> {
        let (w, h) = (400usize, 300usize);
        (0..w * h)
            .map(|i| {
                let (x, y) = ((i % w) as f32, (i / w) as f32);
                // lucht boven, donkere heuvel onder; de rand is geen draad
                let mut v = if y < 200.0 { 0.8 - y * 0.0005 } else { 0.25 };
                let d = (y - (60.0 + 0.0006 * (x - 200.0).powi(2))).abs();
                if wire {
                    v -= 0.4 * (1.3 - d).clamp(0.0, 1.0);
                }
                [v, v, v * 1.02]
            })
            .collect()
    }

    #[test]
    fn draad_tegen_de_lucht() {
        let sky: Vec<f32> = (0..64 * 64).map(|i| if i / 64 < 42 { 1.0 } else { 0.0 }).collect();
        let r = find(&scene(true), 400, 300, &sky, 64);
        assert_eq!(r.len(), 1, "{r:?}");
        let p = &r[0].points;
        assert!((p[0][0] - p[p.len() - 1][0]).abs() > 370.0);
        for q in p {
            assert!((q[1] - (60.0 + 0.0006 * (q[0] - 200.0).powi(2))).abs() < 2.0, "{q:?}");
        }
        assert!(find(&scene(false), 400, 300, &sky, 64).is_empty());
        // dezelfde lijn zonder lucht erachter (een gevel) telt niet mee
        assert!(find(&scene(true), 400, 300, &vec![0.0; 64 * 64], 64).is_empty());
    }
}
