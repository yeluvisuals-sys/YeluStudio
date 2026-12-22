//! Lokale aanpassingen in het RAW-venster: maskers (lineair verloop, radiaal, penseel, AI-onderwerp/lucht)
//! met elk hun eigen schuifregelaars, toegepast na de ontwikkeling op het (gamma-gecodeerde) beeld.
//! Alle coördinaten zijn genormaliseerd (0..1 van breedte en hoogte), zodat voorvertoning en volle grootte gelijk zijn.
use base64::Engine as _;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Stroke {
    /// punten (x, y) genormaliseerd
    pub pts: Vec<[f32; 2]>,
    /// straal als deel van de lange zijde
    pub radius: f32,
    /// zachte rand 0..1
    pub feather: f32,
    /// dekking per streek 0..1
    pub flow: f32,
    pub erase: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Local {
    pub id: String,
    pub name: String,
    /// linear | radial | brush | subject | sky
    pub kind: String,
    pub enabled: bool,
    pub invert: bool,
    /// lineair: [x0, y0, x1, y1]; radiaal: [cx, cy, rx, ry]
    pub geom: [f32; 4],
    /// radiaal: zachte rand 0..1
    pub feather: f32,
    pub strokes: Vec<Stroke>,
    /// AI-masker: grijswaarden (base64), `mask_w` × `mask_h`
    pub mask: String,
    pub mask_w: usize,
    pub mask_h: usize,
    /// hoe de foto rechtgezet en bijgesneden was toen dit masker gemaakt werd (geometrie-verslag);
    /// daardoor schuift het masker mee als dat later verandert
    pub frame: serde_json::Value,
    /// extra maskers die erbij of eraf gaan, in volgorde
    pub parts: Vec<Local>,
    /// alleen bij `parts`: add | subtract | intersect
    pub mode: String,
    // schuifregelaars (−100..100, belichting in stops)
    pub exposure: f32,
    pub contrast: f32,
    pub highlights: f32,
    pub shadows: f32,
    pub temperature: f32,
    pub tint: f32,
    pub saturation: f32,
    pub clarity: f32,
}

fn smooth(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Rekent een enkel masker om naar de huidige plaatsing van de foto.
pub type Remap<'a> = &'a dyn Fn(&Local, Vec<f32>) -> Vec<f32>;

/// Het samengestelde masker (0..1): het basismasker met alles wat erbij of eraf gaat.
pub fn mask(l: &Local, w: usize, h: usize, remap: Remap) -> Vec<f32> {
    let mut m = remap(l, single(l, w, h));
    for p in l.parts.iter().filter(|p| p.enabled) {
        let q = remap(p, single(p, w, h));
        m.par_iter_mut().zip(&q).for_each(|(a, &b)| {
            *a = match p.mode.as_str() {
                "subtract" => *a * (1.0 - b),
                "intersect" => *a * b,
                _ => a.max(b),
            }
        });
    }
    m
}

/// Eén masker, in de plaatsing waarin het getekend is.
fn single(l: &Local, w: usize, h: usize) -> Vec<f32> {
    let (fw, fh) = (w as f32, h as f32);
    let mut m = match l.kind.as_str() {
        "linear" => {
            let [x0, y0, x1, y1] = l.geom;
            let (dx, dy) = ((x1 - x0) * fw, (y1 - y0) * fh);
            let len2 = (dx * dx + dy * dy).max(1e-6);
            (0..w * h)
                .into_par_iter()
                .map(|i| {
                    let (x, y) = ((i % w) as f32 + 0.5 - x0 * fw, (i / w) as f32 + 0.5 - y0 * fh);
                    1.0 - smooth((x * dx + y * dy) / len2)
                })
                .collect()
        }
        "radial" => {
            let [cx, cy, rx, ry] = l.geom;
            let (rx, ry) = ((rx * fw).max(1.0), (ry * fh).max(1.0));
            let f = l.feather.clamp(0.0, 1.0);
            (0..w * h)
                .into_par_iter()
                .map(|i| {
                    let x = ((i % w) as f32 + 0.5 - cx * fw) / rx;
                    let y = ((i / w) as f32 + 0.5 - cy * fh) / ry;
                    let r = (x * x + y * y).sqrt();
                    if f <= 0.0 { if r <= 1.0 { 1.0 } else { 0.0 } } else { 1.0 - smooth((r - (1.0 - f)) / f) }
                })
                .collect()
        }
        "brush" => brush(&l.strokes, w, h),
        "subject" | "sky" => sample(l, w, h),
        _ => vec![0.0; w * h],
    };
    if l.invert {
        m.par_iter_mut().for_each(|v| *v = 1.0 - *v);
    }
    m
}

fn brush(strokes: &[Stroke], w: usize, h: usize) -> Vec<f32> {
    let mut m = vec![0f32; w * h];
    let long = w.max(h) as f32;
    for s in strokes {
        let r = (s.radius * long).max(0.5);
        let hard = r * (1.0 - s.feather.clamp(0.0, 1.0));
        let flow = s.flow.clamp(0.0, 1.0);
        // per streek eerst de dekking opbouwen (max), dan in één keer verrekenen
        let mut st = vec![0f32; 0];
        let (mut bx0, mut by0, mut bx1, mut by1) = (usize::MAX, usize::MAX, 0usize, 0usize);
        let mut pts: Vec<[f32; 2]> = Vec::new();
        for (i, p) in s.pts.iter().enumerate() {
            let q = [p[0] * w as f32, p[1] * h as f32];
            if let Some(prev) = pts.last().copied().filter(|_| i > 0) {
                let d = ((q[0] - prev[0]).powi(2) + (q[1] - prev[1]).powi(2)).sqrt();
                let n = (d / (r * 0.25).max(0.5)).ceil() as usize;
                for k in 1..n {
                    let t = k as f32 / n as f32;
                    pts.push([prev[0] + (q[0] - prev[0]) * t, prev[1] + (q[1] - prev[1]) * t]);
                }
            }
            pts.push(q);
        }
        for p in &pts {
            bx0 = bx0.min((p[0] - r).floor().max(0.0) as usize);
            by0 = by0.min((p[1] - r).floor().max(0.0) as usize);
            bx1 = bx1.max(((p[0] + r).ceil() as usize).min(w));
            by1 = by1.max(((p[1] + r).ceil() as usize).min(h));
        }
        if pts.is_empty() || bx1 <= bx0 || by1 <= by0 {
            continue;
        }
        let bw = bx1 - bx0;
        st.resize(bw * (by1 - by0), 0.0);
        for p in &pts {
            let (x0, x1) = ((p[0] - r).floor().max(bx0 as f32) as usize, ((p[0] + r).ceil() as usize).min(bx1));
            let (y0, y1) = ((p[1] - r).floor().max(by0 as f32) as usize, ((p[1] + r).ceil() as usize).min(by1));
            for y in y0..y1 {
                for x in x0..x1 {
                    let d = ((x as f32 + 0.5 - p[0]).powi(2) + (y as f32 + 0.5 - p[1]).powi(2)).sqrt();
                    let a = if d <= hard { 1.0 } else if d >= r { 0.0 } else { 1.0 - smooth((d - hard) / (r - hard)) };
                    let o = &mut st[(y - by0) * bw + x - bx0];
                    *o = o.max(a * flow);
                }
            }
        }
        for y in by0..by1 {
            for x in bx0..bx1 {
                let a = st[(y - by0) * bw + x - bx0];
                let v = &mut m[y * w + x];
                *v = if s.erase { *v * (1.0 - a) } else { *v + (1.0 - *v) * a };
            }
        }
    }
    m
}

fn sample(l: &Local, w: usize, h: usize) -> Vec<f32> {
    let data = base64::engine::general_purpose::STANDARD.decode(&l.mask).unwrap_or_default();
    let (mw, mh) = (l.mask_w, l.mask_h);
    if mw == 0 || mh == 0 || data.len() != mw * mh {
        return vec![0.0; w * h];
    }
    (0..w * h)
        .into_par_iter()
        .map(|i| {
            let fx = (((i % w) as f32 + 0.5) / w as f32 * mw as f32 - 0.5).clamp(0.0, (mw - 1) as f32);
            let fy = (((i / w) as f32 + 0.5) / h as f32 * mh as f32 - 0.5).clamp(0.0, (mh - 1) as f32);
            let (x0, y0) = (fx as usize, fy as usize);
            let (x1, y1) = ((x0 + 1).min(mw - 1), (y0 + 1).min(mh - 1));
            let (tx, ty) = (fx - x0 as f32, fy - y0 as f32);
            let g = |x: usize, y: usize| data[y * mw + x] as f32 / 255.0;
            (g(x0, y0) * (1.0 - tx) + g(x1, y0) * tx) * (1.0 - ty) + (g(x0, y1) * (1.0 - tx) + g(x1, y1) * tx) * ty
        })
        .collect()
}

/// Kastvervaging (horizontaal + verticaal) voor helderheid; radius in pixels.
fn box_blur(src: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    let pass = |s: &[f32], w: usize, h: usize| -> Vec<f32> {
        let mut o = vec![0f32; w * h];
        o.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
            let line = &s[y * w..(y + 1) * w];
            let mut acc = 0f32;
            let n = (2 * r + 1) as f32;
            for x in 0..=r.min(w - 1) {
                acc += line[x];
            }
            acc += line[0] * r as f32;
            for x in 0..w {
                row[x] = acc / n;
                let add = line[(x + r + 1).min(w - 1)];
                let sub = line[x.saturating_sub(r)];
                acc += add - sub;
            }
        });
        o
    };
    let a = pass(src, w, h);
    // transponeren, nog eens, terug
    let mut t = vec![0f32; w * h];
    for y in 0..h {
        for x in 0..w {
            t[x * h + y] = a[y * w + x];
        }
    }
    let b = pass(&t, h, w);
    let mut o = vec![0f32; w * h];
    for y in 0..h {
        for x in 0..w {
            o[y * w + x] = b[x * h + y];
        }
    }
    o
}

/// Past alle lokale aanpassingen toe op `px` (gamma-gecodeerd, 0..1).
pub fn apply(px: &mut [[f32; 4]], w: usize, h: usize, locals: &[Local], remap: Remap) {
    for l in locals.iter().filter(|l| l.enabled) {
        let m = mask(l, w, h, remap);
        let ev = 2f32.powf(l.exposure.clamp(-4.0, 4.0) / 2.2);
        let con = 1.0 + l.contrast / 100.0;
        let (hi, sh) = (l.highlights / 100.0, l.shadows / 100.0);
        let sat = 1.0 + l.saturation / 100.0;
        // temperatuur/tint als versterking van rood/blauw en groen
        let t = l.temperature / 100.0 * 0.25;
        let g = l.tint / 100.0 * 0.15;
        let gain = [1.0 + t, 1.0 - g, 1.0 - t];
        let detail = if l.clarity != 0.0 {
            let luma: Vec<f32> = px.par_iter().map(|p| 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]).collect();
            let r = ((w.max(h) as f32) * 0.01).round().max(2.0) as usize;
            let b = box_blur(&luma, w, h, r);
            Some(luma.iter().zip(b).map(|(a, b)| a - b).collect::<Vec<f32>>())
        } else {
            None
        };
        let k = l.clarity / 100.0 * 1.5;
        px.par_iter_mut().enumerate().for_each(|(i, p)| {
            let a = m[i];
            if a <= 0.0 {
                return;
            }
            let mut c = [p[0] * ev * gain[0], p[1] * ev * gain[1], p[2] * ev * gain[2]];
            let y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
            // hooglichten en schaduwen: alleen het lichte resp. donkere deel verschuiven
            let dy = hi * 0.35 * smooth((y - 0.5) * 2.0) + sh * 0.35 * smooth((0.5 - y) * 2.0);
            let mut ny = (y - 0.5) * con + 0.5 + dy;
            if let Some(d) = &detail {
                ny += k * d[i] * (1.0 - (2.0 * y - 1.0).abs()).max(0.0);
            }
            let s = if y > 1e-6 { ny.max(0.0) / y } else { 1.0 };
            for ch in c.iter_mut() {
                *ch *= s;
            }
            let y2 = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
            for (j, ch) in c.iter().enumerate() {
                let v = y2 + (ch - y2) * sat;
                p[j] += (v - p[j]) * a;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lineair_en_belichting() {
        let (w, h) = (100, 10);
        let mut px = vec![[0.5f32, 0.5, 0.5, 1.0]; w * h];
        let l = Local { kind: "linear".into(), enabled: true, geom: [0.0, 0.5, 1.0, 0.5], exposure: 1.0, ..Default::default() };
        apply(&mut px, w, h, &[l], &|_, m| m);
        assert!(px[5 * w + 1][0] > 0.6, "begin lichter: {}", px[5 * w + 1][0]);
        assert!((px[5 * w + 98][0] - 0.5).abs() < 0.01, "eind onveranderd: {}", px[5 * w + 98][0]);
    }
    #[test]
    fn penseel_en_gum() {
        let s = |erase| Stroke { pts: vec![[0.2, 0.5], [0.8, 0.5]], radius: 0.05, feather: 0.0, flow: 1.0, erase };
        let m = brush(&[s(false)], 100, 100);
        assert!(m[50 * 100 + 50] > 0.99 && m[10 * 100 + 50] == 0.0);
        let m = brush(&[s(false), Stroke { pts: vec![[0.5, 0.5]], radius: 0.03, ..s(true) }], 100, 100);
        assert!(m[50 * 100 + 50] < 0.01 && m[50 * 100 + 30] > 0.99);
    }

    #[test]
    fn optellen_en_aftrekken() {
        let leaf = |x0: f32, x1: f32, mode: &str| Local { kind: "radial".into(), enabled: true, geom: [(x0 + x1) / 2.0, 0.5, (x1 - x0) / 2.0, 0.5], mode: mode.into(), ..Default::default() };
        let mut l = leaf(0.1, 0.5, "");
        l.parts = vec![leaf(0.6, 0.9, "add"), leaf(0.1, 0.3, "subtract")];
        let m = mask(&l, 100, 100, &|_, m| m);
        let at = |x: usize| m[50 * 100 + x];
        assert!(at(20) < 0.01 && at(40) > 0.99 && at(55) < 0.01 && at(75) > 0.99);
    }
}
