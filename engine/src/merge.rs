//! Meerdere opnamen samenvoegen: HDR (belichtingsreeks), belichtingsfusie, stapelen
//! (gemiddelde/mediaan/maximum/minimum) en de uitgelijnde opnamen als lagen met maskers.
//!
//! Werkwijze: de interface laadt de opnamen één voor één (`merge_add`, voortgang en annuleren per
//! foto), lijnt ze uit (`merge_align`), en vraagt daarna voorvertoningen en het eindresultaat op
//! (`merge_run`). De opnamen worden als half float bewaard om geheugen te sparen (33 MP = 264 MB).
//!
//! Uitlijnen: hoekpunten (Harris) en RANSAC van photocraft op gelijkgetrokken helderheid, zodat
//! opnamen met verschillende belichting toch vergelijkbaar zijn; lukt dat niet, dan Ward's
//! mediaandrempel-bitmaps (alleen verschuiving). Daarna bijsnijden tot het gebied dat in alle
//! opnamen aanwezig is.
//!
//! HDR: responscurve volgens Debevec & Malik (photocraft), radiantie als gewogen gemiddelde,
//! optioneel geesten verwijderen (bewegende delen uit één basisopname), daarna tonemapping van
//! photocraft. Belichtingsfusie: T. Mertens, J. Kautz, F. Van Reeth, *Exposure Fusion*, 2007 —
//! gewichten voor contrast, verzadiging en goede belichting, gemengd via Laplace-piramides.

use crate::color::Space;
use anyhow::{anyhow, Result};
use half::f16;
use photocraft_algo::{features, hdr, pyramid, stack, tone::HdrToning, transform::Homography};
use rayon::prelude::*;
use serde::Deserialize;
use serde_json::{json, Value};

pub type Px = [f32; 4];
pub type Hx = [f16; 4];

/// Pixels die als f32 gelezen kunnen worden (volle resolutie in f16, voorvertoning in f32).
pub trait AsPx: Sync {
    fn px(&self) -> Px;
}
impl AsPx for Px {
    #[inline]
    fn px(&self) -> Px {
        *self
    }
}
impl AsPx for Hx {
    #[inline]
    fn px(&self) -> Px {
        [self[0].to_f32(), self[1].to_f32(), self[2].to_f32(), self[3].to_f32()]
    }
}

pub fn to_half(px: &[Px]) -> Vec<Hx> {
    px.par_iter().map(|p| [f16::from_f32(p[0]), f16::from_f32(p[1]), f16::from_f32(p[2]), f16::from_f32(p[3])]).collect()
}

pub fn to_full<T: AsPx>(px: &[T]) -> Vec<Px> {
    px.par_iter().map(|p| p.px()).collect()
}

#[inline]
pub(crate) fn luma(c: Px) -> f32 {
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

/// Eén opname.
pub struct Frame {
    pub name: String,
    pub px: Vec<Hx>,
    /// Belichting uit EXIF: sluitertijd × ISO/100 / diafragma².
    pub exif: Option<f64>,
}

/// De reeks die nu samengevoegd wordt.
pub struct Set {
    pub space: Space,
    pub w: usize,
    pub h: usize,
    pub frames: Vec<Frame>,
    pub aligned: bool,
    pub pw: usize,
    pub ph: usize,
    pub prev: Vec<Vec<Px>>,
    /// Relatieve lineaire belichting per opname (de donkerste = 1).
    pub exposures: Vec<f64>,
    pub exposure_source: &'static str,
    /// brandpuntsafstand (35 mm-equivalent) van de eerste opname, voor panorama's
    pub focal35: Option<f32>,
    /// plaatsing van het panorama (na `pano_prepare`)
    pub pano: Option<crate::pano::Plan>,
}

impl Set {
    pub fn new(space: Space) -> Set {
        Set { space, w: 0, h: 0, frames: Vec::new(), aligned: false, pw: 0, ph: 0, prev: Vec::new(), exposures: Vec::new(), exposure_source: "", focal35: None, pano: None }
    }

    pub fn add(&mut self, name: String, w: usize, h: usize, px: &[Px], exif: Option<f64>) -> Result<usize> {
        if self.frames.is_empty() {
            self.w = w;
            self.h = h;
        } else if (w, h) != (self.w, self.h) {
            return Err(anyhow!("{name} is {w} x {h} pixels, de eerste opname {} x {}: alle opnamen moeten even groot zijn", self.w, self.h));
        }
        if self.frames.len() >= 15 {
            return Err(anyhow!("maximaal 15 opnamen tegelijk"));
        }
        self.frames.push(Frame { name, px: to_half(px), exif });
        self.aligned = false;
        self.pano = None;
        Ok(self.frames.len() - 1)
    }
}

/// Belichtingsfactor uit de EXIF-gegevens van een bestand.
pub fn exif_exposure(bytes: &[u8]) -> Option<f64> {
    let m = craft_metadata::extract(bytes);
    let t = m.exposure_time.filter(|t| *t > 0.0)?;
    let iso = m.iso.map(|v| v as f64).filter(|v| *v > 0.0).unwrap_or(100.0);
    let n = m.f_number.filter(|n| *n > 0.0).unwrap_or(1.0);
    Some(t * iso / 100.0 / (n * n))
}

// ---------- uitlijnen ----------

/// Gemiddelde helderheid in blokken van `k` × `k`.
pub(crate) fn luma_small(px: &[Hx], w: usize, h: usize, k: usize) -> (Vec<f32>, usize, usize) {
    let (nw, nh) = ((w / k).max(1), (h / k).max(1));
    let mut out = vec![0f32; nw * nh];
    out.par_chunks_mut(nw).enumerate().for_each(|(y, row)| {
        for (x, o) in row.iter_mut().enumerate() {
            let mut s = 0f32;
            for dy in 0..k {
                let b = (y * k + dy).min(h - 1) * w + x * k;
                for q in &px[b..(b + k).min(px.len())] {
                    s += luma(q.px());
                }
            }
            *o = s / (k * k) as f32;
        }
    });
    (out, nw, nh)
}

/// Gelijkgetrokken helderheid (rang 0..1), zodat verschillende belichtingen vergelijkbaar zijn.
fn equalize(l: &[f32]) -> Vec<f32> {
    const B: usize = 2048;
    let mut hist = vec![0u32; B];
    for v in l {
        hist[((v.clamp(0.0, 1.0)) * (B - 1) as f32) as usize] += 1;
    }
    let mut cdf = vec![0f32; B];
    let mut acc = 0u64;
    let n = l.len().max(1) as f32;
    for b in 0..B {
        acc += hist[b] as u64;
        cdf[b] = acc as f32 / n;
    }
    l.iter().map(|v| cdf[((v.clamp(0.0, 1.0)) * (B - 1) as f32) as usize]).collect()
}

fn scale_h(m: &Homography, k: f64) -> Homography {
    // S · H · S⁻¹ met S = diag(k, k, 1)
    let a = m.0;
    Homography([a[0], a[1], a[2] * k, a[3], a[4], a[5] * k, a[6] / k, a[7] / k, a[8]])
}

fn translation(dx: f64, dy: f64) -> Homography {
    Homography([1.0, 0.0, dx, 0.0, 1.0, dy, 0.0, 0.0, 1.0])
}

/// Bilineair bemonsteren; `None` buiten het beeld.
#[inline]
pub(crate) fn sample(px: &[Hx], w: usize, h: usize, x: f64, y: f64) -> Option<Px> {
    if x < 0.0 || y < 0.0 || x > (w - 1) as f64 || y > (h - 1) as f64 {
        return None;
    }
    let (x0, y0) = (x.floor() as usize, y.floor() as usize);
    let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
    let (tx, ty) = ((x - x0 as f64) as f32, (y - y0 as f64) as f32);
    let (a, b, c, d) = (px[y0 * w + x0].px(), px[y0 * w + x1].px(), px[y1 * w + x0].px(), px[y1 * w + x1].px());
    let mut o = [0f32; 4];
    for i in 0..4 {
        let top = a[i] + (b[i] - a[i]) * tx;
        let bot = c[i] + (d[i] - c[i]) * tx;
        o[i] = top + (bot - top) * ty;
    }
    Some(o)
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum AlignMode {
    None,
    Shift,
    Auto,
    Perspective,
}

impl AlignMode {
    pub fn parse(s: &str) -> AlignMode {
        match s {
            "none" => AlignMode::None,
            "shift" => AlignMode::Shift,
            "perspective" => AlignMode::Perspective,
            _ => AlignMode::Auto,
        }
    }
}

/// Lijnt alle opnamen uit op de middelste (naar helderheid), snijdt bij tot het gemeenschappelijke
/// gebied en maakt de voorvertoningen. Geeft per opname de gevonden verschuiving.
/// Met `crop` = false blijft het formaat gelijk en wordt wat buiten een opname valt doorzichtig
/// (lagen uitlijnen in een document).
pub fn align(set: &mut Set, mode: AlignMode, preview_long: usize, crop: bool, reference: Option<usize>, stop: &dyn Fn() -> bool) -> Result<Value> {
    let n = set.frames.len();
    if n < 2 {
        return Err(anyhow!("kies minstens twee opnamen"));
    }
    let (w, h) = (set.w, set.h);
    let k = w.max(h).div_ceil(1600).max(1);
    let small: Vec<(Vec<f32>, usize, usize)> = set.frames.iter().map(|f| luma_small(&f.px, w, h, k)).collect();
    let means: Vec<f32> = small.iter().map(|(l, _, _)| l.iter().sum::<f32>() / l.len().max(1) as f32).collect();
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| means[a].total_cmp(&means[b]));
    let reference = reference.filter(|r| *r < n).unwrap_or(order[n / 2]);
    let (sw, sh) = (small[0].1, small[0].2);
    let eq: Vec<Vec<f32>> = small.iter().map(|(l, sw, sh)| crate::pano::normalize_local(&equalize(l), *sw, *sh)).collect();
    let mut hs: Vec<Homography> = vec![translation(0.0, 0.0); n];
    let mut report = Vec::new();
    let mut failed = Vec::new();
    for i in 0..n {
        if stop() {
            return Err(anyhow!("geannuleerd"));
        }
        if i == reference || mode == AlignMode::None {
            report.push(json!({"i": i, "dx": 0, "dy": 0, "method": if i == reference { "referentie" } else { "geen" }}));
            continue;
        }
        let model = match mode {
            AlignMode::Shift => features::Model::Translation,
            AlignMode::Perspective => features::Model::Homography,
            _ => features::Model::Similarity,
        };
        let found = features::register(sw, sh, &eq[reference], &eq[i], None, None, model).map(|(m, _)| m);
        // Een te wilde uitkomst (meer dan 15% verschuiving of schaal) vertrouwen we niet.
        let sane = |m: &Homography| {
            let (cx, cy) = (sw as f64 / 2.0, sh as f64 / 2.0);
            let (x, y) = m.apply(cx, cy);
            let s = m.local_scale(cx, cy);
            (x - cx).abs() < sw as f64 * 0.15 && (y - cy).abs() < sh as f64 * 0.15 && (0.85..1.18).contains(&s)
        };
        let (m, method) = match found.filter(sane) {
            Some(m) => (m, "kenmerken"),
            None => {
                let (dx, dy) = hdr::mtb_offset(sw, sh, &small[reference].0, &small[i].0, 5);
                if dx == 0 && dy == 0 {
                    failed.push(i);
                }
                (translation(dx as f64, dy as f64), "drempelbitmap")
            }
        };
        let full = scale_h(&m, k as f64);
        let (cx, cy) = (w as f64 / 2.0, h as f64 / 2.0);
        let (x, y) = full.apply(cx, cy);
        report.push(json!({"i": i, "dx": (x - cx).round(), "dy": (y - cy).round(), "method": method}));
        hs[i] = full;
    }
    // Gemeenschappelijk gebied: per opname de binnenrechthoek van haar hoeken in de referentie.
    let (mut l, mut t, mut r, mut b) = (0f64, 0f64, w as f64, h as f64);
    for m in &hs {
        let c = [m.apply(0.0, 0.0), m.apply(w as f64, 0.0), m.apply(0.0, h as f64), m.apply(w as f64, h as f64)];
        l = l.max(c[0].0).max(c[2].0);
        r = r.min(c[1].0).min(c[3].0);
        t = t.max(c[0].1).max(c[1].1);
        b = b.min(c[2].1).min(c[3].1);
    }
    let (mut cx0, mut cy0) = (l.ceil().max(0.0) as usize, t.ceil().max(0.0) as usize);
    let (mut cx1, mut cy1) = ((r.max(0.0).floor() as usize).min(w), (b.max(0.0).floor() as usize).min(h));
    if !crop {
        (cx0, cy0, cx1, cy1) = (0, 0, w, h);
    }
    if cx1 <= cx0 + 16 || cy1 <= cy0 + 16 {
        return Err(anyhow!("de opnamen overlappen te weinig om uit te lijnen"));
    }
    let (cw, ch) = (cx1 - cx0, cy1 - cy0);
    for i in 0..n {
        if stop() {
            return Err(anyhow!("geannuleerd"));
        }
        let ident = hs[i].0 == translation(0.0, 0.0).0;
        let src = &set.frames[i].px;
        let out: Vec<Hx> = if ident {
            let mut o = Vec::with_capacity(cw * ch);
            for y in cy0..cy1 {
                o.extend_from_slice(&src[y * w + cx0..y * w + cx1]);
            }
            o
        } else {
            let inv = hs[i].inverse().ok_or_else(|| anyhow!("uitlijning mislukt"))?;
            let mut o = vec![[f16::ZERO; 4]; cw * ch];
            o.par_chunks_mut(cw).enumerate().for_each(|(y, row)| {
                for (x, q) in row.iter_mut().enumerate() {
                    let (sx, sy) = inv.apply((x + cx0) as f64, (y + cy0) as f64);
                    let p = match sample(src, w, h, sx, sy) {
                        Some(p) => p,
                        None if !crop => [0.0; 4],
                        None => src[(sy.clamp(0.0, (h - 1) as f64) as usize) * w + sx.clamp(0.0, (w - 1) as f64) as usize].px(),
                    };
                    *q = [f16::from_f32(p[0]), f16::from_f32(p[1]), f16::from_f32(p[2]), f16::from_f32(p[3])];
                }
            });
            o
        };
        set.frames[i].px = out;
    }
    set.w = cw;
    set.h = ch;
    set.aligned = true;
    make_previews(set, preview_long);
    Ok(json!({"w": cw, "h": ch, "crop": [cx0, cy0, cw, ch], "reference": reference, "frames": report, "failed": failed}))
}

pub fn make_previews(set: &mut Set, long: usize) {
    let (w, h) = (set.w, set.h);
    let k = w.max(h).div_ceil(long.max(64)).max(1);
    let (nw, nh) = ((w / k).max(1), (h / k).max(1));
    set.prev = set
        .frames
        .iter()
        .map(|f| {
            let mut out = vec![[0f32; 4]; nw * nh];
            out.par_chunks_mut(nw).enumerate().for_each(|(y, row)| {
                for (x, o) in row.iter_mut().enumerate() {
                    let mut s = [0f32; 4];
                    for dy in 0..k {
                        let b = (y * k + dy) * w + x * k;
                        for q in &f.px[b..b + k] {
                            let p = q.px();
                            for c in 0..4 {
                                s[c] += p[c];
                            }
                        }
                    }
                    *o = s.map(|v| v / (k * k) as f32);
                }
            });
            out
        })
        .collect();
    set.pw = nw;
    set.ph = nh;
    // Belichtingen: uit EXIF als die verschillen, anders geschat uit de beelden.
    let ex: Vec<Option<f64>> = set.frames.iter().map(|f| f.exif).collect();
    let all: Option<Vec<f64>> = ex.iter().copied().collect();
    let spread = all.as_ref().map(|v| v.iter().cloned().fold(0.0, f64::max) / v.iter().cloned().fold(f64::MAX, f64::min)).unwrap_or(1.0);
    if let (Some(v), true) = (all, spread > 1.3) {
        let lo = v.iter().cloned().fold(f64::MAX, f64::min);
        set.exposures = v.iter().map(|e| e / lo).collect();
        set.exposure_source = "exif";
    } else {
        let refs: Vec<&[Px]> = set.prev.iter().map(|p| p.as_slice()).collect();
        set.exposures = hdr::estimate_exposures(&refs);
        set.exposure_source = "geschat";
    }
}

// ---------- overdrachtscurven ----------

fn srgb_to_linear(v: f32) -> f32 {
    if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
}
fn linear_to_srgb(v: f32) -> f32 {
    if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }
}

/// Lineair → codering van de werkruimte.
fn encode(space: Space, v: f32) -> f32 {
    let v = v.max(0.0);
    match space {
        Space::Srgb | Space::DisplayP3 => linear_to_srgb(v),
        Space::AdobeRgb => v.powf(1.0 / 2.199_218_8),
        Space::ProPhoto => {
            if v < 1.0 / 512.0 { v * 16.0 } else { v.powf(1.0 / 1.8) }
        }
    }
}

// ---------- HDR ----------

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct HdrParams {
    /// "local" (lokale aanpassing), "highlight" (hoge lichten comprimeren), "exposure"
    /// (belichting en gamma), "equalize" (histogram egaliseren).
    pub tone: String,
    pub ghosts: bool,
    /// Basisopname voor geesten; `None` = automatisch.
    pub ghost_base: Option<usize>,
    pub radius: f32,
    pub strength: f32,
    pub gamma: f32,
    pub exposure: f32,
    pub detail: f32,
    pub vibrance: f32,
    pub saturation: f32,
}

impl Default for HdrParams {
    fn default() -> Self {
        let t = HdrToning::default();
        HdrParams {
            tone: "local".into(),
            ghosts: false,
            ghost_base: None,
            radius: t.radius,
            strength: t.strength,
            gamma: t.gamma,
            exposure: t.exposure,
            detail: t.detail,
            vibrance: t.vibrance,
            saturation: t.saturation,
        }
    }
}

#[inline]
fn hat(z: f64) -> f64 {
    if z <= 127.5 { z } else { 255.0 - z }.max(0.0)
}

#[inline]
fn g_at(g: &[f64], v: f32) -> f64 {
    let x = (v.clamp(0.0, 1.0) as f64) * 255.0;
    let i = (x.floor() as usize).min(254);
    let t = x - i as f64;
    g[i] * (1.0 - t) + g[i + 1] * t
}

/// Box-vervaging (3 keer = bijna Gaussisch) van een vlak.
pub fn blur_plane(p: &mut [f32], w: usize, h: usize, r: usize) {
    if r == 0 {
        return;
    }
    for _ in 0..3 {
        // horizontaal
        p.par_chunks_mut(w).for_each(|row| {
            let src = row.to_vec();
            let mut acc = 0f32;
            let n = (2 * r + 1) as f32;
            for x in 0..=r.min(w - 1) {
                acc += src[x];
            }
            acc += src[0] * r as f32;
            for x in 0..w {
                row[x] = acc / n;
                let add = src[(x + r + 1).min(w - 1)];
                let sub = src[x.saturating_sub(r)];
                acc += add - sub;
            }
        });
        // verticaal, in kolomblokken
        let cols: Vec<usize> = (0..w).step_by(64).collect();
        let ptr = p.as_mut_ptr() as usize;
        cols.par_iter().for_each(|&x0| {
            let x1 = (x0 + 64).min(w);
            let base = ptr as *mut f32;
            let mut col = vec![0f32; h];
            for x in x0..x1 {
                // SAFETY: elk blok bewerkt alleen zijn eigen kolommen.
                unsafe {
                    for y in 0..h {
                        col[y] = *base.add(y * w + x);
                    }
                    let n = (2 * r + 1) as f32;
                    let mut acc = col[0] * r as f32;
                    for y in 0..=r.min(h - 1) {
                        acc += col[y];
                    }
                    for y in 0..h {
                        *base.add(y * w + x) = acc / n;
                        acc += col[(y + r + 1).min(h - 1)] - col[y.saturating_sub(r)];
                    }
                }
            }
        });
    }
}

/// HDR samenvoegen en tonemappen. `frames`: uitgelijnde opnamen (`w` × `h`), `prev`: hun
/// voorvertoningen (voor de responscurve). Geeft gecodeerde pixels in de werkruimte.
pub fn run_hdr<T: AsPx>(frames: &[&[T]], w: usize, h: usize, prev: &[&[Px]], pw: usize, ph: usize, exposures: &[f64], space: Space, p: &HdrParams) -> Vec<Px> {
    let n = frames.len();
    let log_dt: Vec<f64> = exposures.iter().map(|e| e.max(1e-12).ln()).collect();
    // Responscurve uit de middelste opname.
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| exposures[a].total_cmp(&exposures[b]));
    let mid = order[n / 2];
    let samples = hdr::sample_pixels(pw, ph, prev[mid], 160);
    let distinct = exposures.iter().any(|e| (e / exposures[0] - 1.0).abs() > 0.05);
    let resp: [Vec<f64>; 3] = std::array::from_fn(|c| {
        if !distinct || samples.len() < 20 {
            // Zonder belichtingsverschil valt er geen curve te leren: neem de sRGB-curve.
            return (0..256).map(|k| (srgb_to_linear(k as f32 / 255.0).max(1e-5) as f64).ln()).collect();
        }
        let z: Vec<Vec<u8>> = prev.iter().map(|im| samples.iter().map(|&i| (im[i][c].clamp(0.0, 1.0) * 255.0).round() as u8).collect()).collect();
        hdr::response_curve(&z, &log_dt, 40.0)
    });
    // Basisopname: die met de meeste goed belichte pixels.
    let well = |im: &[Px]| im.iter().filter(|q| (0.1..0.9).contains(&luma(**q))).count();
    let base = p.ghost_base.filter(|b| *b < n).unwrap_or_else(|| (0..n).max_by_key(|&j| well(prev[j])).unwrap_or(0));
    let mut out = vec![[0f32; 4]; w * h];
    let mut score = if p.ghosts { vec![0f32; w * h] } else { Vec::new() };
    {
        let resp = &resp;
        let log_dt = &log_dt;
        let rows = out.par_chunks_mut(w).enumerate();
        if p.ghosts {
            rows.zip(score.par_chunks_mut(w)).for_each(|((y, row), srow)| {
                for x in 0..w {
                    let i = y * w + x;
                    row[x] = merge_px(frames, i, resp, log_dt);
                    srow[x] = ghost_score(frames, i, resp, log_dt, base);
                }
            });
        } else {
            rows.for_each(|(y, row)| {
                for x in 0..w {
                    row[x] = merge_px(frames, y * w + x, resp, log_dt);
                }
            });
        }
    }
    if p.ghosts {
        for s in score.iter_mut() {
            *s = if *s > 0.35 { 1.0 } else { 0.0 };
        }
        let r = (w.max(h) / 200).max(2);
        blur_plane(&mut score, w, h, r);
        let ld = log_dt[base];
        out.par_iter_mut().enumerate().for_each(|(i, q)| {
            let g = (score[i] * 3.0).min(1.0);
            if g > 0.0 {
                let b = frames[base][i].px();
                for c in 0..3 {
                    let e = (g_at(&resp[c], b[c]) - ld).exp() as f32;
                    q[c] = q[c] * (1.0 - g) + e * g;
                }
            }
        });
    }
    // Eén versterking zodat de basisopname haar lineaire waarden ongeveer houdt.
    let mut ratios: Vec<f64> = (0..w * h)
        .step_by(37)
        .flat_map(|i| (0..3).map(move |c| (i, c)))
        .filter_map(|(i, c)| {
            let v = frames[base][i].px()[c];
            ((0.15..0.85).contains(&v) && out[i][c] > 0.0).then(|| srgb_to_linear(v) as f64 / (out[i][c] as f64 * exposures[base]))
        })
        .collect();
    ratios.sort_by(f64::total_cmp);
    let k = (if ratios.is_empty() { 1.0 } else { ratios[ratios.len() / 2] } * exposures[base]) as f32;
    out.par_iter_mut().for_each(|q| {
        for c in 0..3 {
            q[c] *= k;
        }
    });
    let method = match p.tone.as_str() {
        "exposure" => hdr::ToneMethod::ExposureGamma { exposure: p.exposure, gamma: p.gamma },
        "highlight" => hdr::ToneMethod::HighlightCompression,
        "equalize" => hdr::ToneMethod::EqualizeHistogram,
        _ => hdr::ToneMethod::LocalAdaptation(HdrToning {
            radius: p.radius.clamp(1.0, 500.0),
            strength: p.strength.clamp(0.1, 4.0),
            gamma: p.gamma.clamp(0.1, 9.99),
            exposure: p.exposure.clamp(-5.0, 5.0),
            detail: p.detail.clamp(-100.0, 300.0),
            vibrance: p.vibrance.clamp(-100.0, 100.0),
            saturation: p.saturation.clamp(-100.0, 100.0),
            ..HdrToning::default()
        }),
    };
    hdr::tone_map(&mut out, w, h, &method);
    // De tonemapping levert sRGB-gecodeerde waarden in de primaire kleuren van de werkruimte.
    if !matches!(space, Space::Srgb | Space::DisplayP3) {
        out.par_iter_mut().for_each(|q| {
            for c in 0..3 {
                q[c] = encode(space, srgb_to_linear(q[c]));
            }
        });
    }
    out
}

#[inline]
fn merge_px<T: AsPx>(frames: &[&[T]], i: usize, resp: &[Vec<f64>; 3], log_dt: &[f64]) -> Px {
    let mut o = [0f32; 4];
    let px: Vec<Px> = frames.iter().map(|f| f[i].px()).collect();
    for c in 0..3 {
        let (mut num, mut den) = (0f64, 0f64);
        for (j, q) in px.iter().enumerate() {
            let v = q[c];
            let wt = hat(v.clamp(0.0, 1.0) as f64 * 255.0);
            num += wt * (g_at(&resp[c], v) - log_dt[j]);
            den += wt;
        }
        let le = if den > 1e-6 {
            num / den
        } else {
            // Overal uitgebrand of zwart: de donkerste opname voor licht, de lichtste voor donker.
            let bright = px.iter().map(|q| q[c]).sum::<f32>() / px.len() as f32 > 0.5;
            let j = (0..px.len()).min_by(|&a, &b| if bright { log_dt[a].total_cmp(&log_dt[b]) } else { log_dt[b].total_cmp(&log_dt[a]) }).unwrap_or(0);
            g_at(&resp[c], px[j][c]) - log_dt[j]
        };
        o[c] = le.exp() as f32;
    }
    o[3] = px.iter().map(|q| q[3]).fold(0.0, f32::max);
    o
}

#[inline]
fn ghost_score<T: AsPx>(frames: &[&[T]], i: usize, resp: &[Vec<f64>; 3], log_dt: &[f64], base: usize) -> f32 {
    let (mut s, mut s2, mut sw) = (0f64, 0f64, 0f64);
    let mut clash = false;
    let b = frames[base][i].px();
    for (j, f) in frames.iter().enumerate() {
        let q = f[i].px();
        let l = luma(q);
        let wt = hat(l as f64 * 255.0);
        if j != base {
            // Een opname die niet met de basis kan kloppen (ook bij uitgebrande waarden).
            for c in 0..3 {
                let bound = |v: f32, ld: f64| -> (f64, f64) {
                    let v = v.clamp(0.0, 1.0);
                    let l = g_at(&resp[c], v) - ld;
                    if v >= 0.98 {
                        (l, f64::INFINITY)
                    } else if v <= 0.02 {
                        (f64::NEG_INFINITY, l)
                    } else {
                        (l, l)
                    }
                };
                let (blo, bhi) = bound(b[c], log_dt[base]);
                let (lo, hi) = bound(q[c], log_dt[j]);
                if lo - bhi > std::f64::consts::LN_2 || blo - hi > std::f64::consts::LN_2 {
                    clash = true;
                }
            }
        }
        if wt < 20.0 {
            continue;
        }
        let lr = (0..3).map(|c| 0.33 * (g_at(&resp[c], q[c]) - log_dt[j])).sum::<f64>();
        s += wt * lr;
        s2 += wt * lr * lr;
        sw += wt;
    }
    if clash {
        return 1.0;
    }
    if sw <= 0.0 {
        return 0.0;
    }
    let m = s / sw;
    ((s2 / sw - m * m).max(0.0)).sqrt() as f32
}

// ---------- belichtingsfusie ----------

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct FusionParams {
    /// Gewicht van contrast, verzadiging en goede belichting (exponenten, 0..2).
    pub contrast: f32,
    pub saturation: f32,
    pub exposedness: f32,
    /// Breedte van "goed belicht" rond 0,5 (Mertens: 0,2).
    pub sigma: f32,
}

impl Default for FusionParams {
    fn default() -> Self {
        FusionParams { contrast: 1.0, saturation: 1.0, exposedness: 1.0, sigma: 0.2 }
    }
}

/// Mertens-gewichten van één opname.
fn fusion_weight(px: &[Px], w: usize, h: usize, p: &FusionParams) -> Vec<f32> {
    let gray: Vec<f32> = px.par_iter().map(|q| luma(*q)).collect();
    let s2 = 2.0 * p.sigma.max(0.02).powi(2);
    let mut out = vec![0f32; w * h];
    out.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        let (ym, yp) = (y.saturating_sub(1), (y + 1).min(h - 1));
        for x in 0..w {
            let (xm, xp) = (x.saturating_sub(1), (x + 1).min(w - 1));
            let lap = gray[ym * w + x] + gray[yp * w + x] + gray[y * w + xm] + gray[y * w + xp] - 4.0 * gray[y * w + x];
            let q = px[y * w + x];
            let m = (q[0] + q[1] + q[2]) / 3.0;
            let sat = (((q[0] - m).powi(2) + (q[1] - m).powi(2) + (q[2] - m).powi(2)) / 3.0).sqrt();
            let mut ex = 1.0f32;
            for c in 0..3 {
                ex *= (-(q[c].clamp(0.0, 1.0) - 0.5).powi(2) / s2).exp();
            }
            let wt = lap.abs().powf(p.contrast) * sat.powf(p.saturation) * ex.powf(p.exposedness);
            row[x] = (wt + 1e-12) * q[3].clamp(0.0, 1.0).max(1e-6);
        }
    });
    out
}

/// Belichtingsfusie: geen radiantie, rechtstreeks een natuurlijk ogend beeld (geen tonemapping).
pub fn run_fusion<T: AsPx>(frames: &[&[T]], w: usize, h: usize, p: &FusionParams, stop: &dyn Fn() -> bool) -> Result<Vec<Px>> {
    pyramid_blend(frames, w, h, &|px| fusion_weight(px, w, h, p), stop)
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct FocusParams {
    /// straal (in ‰ van de lange zijde) waarover scherpte gemeten wordt
    pub radius: f32,
    /// hoe streng de scherpste opname gekozen wordt (exponent)
    pub sharpness: f32,
}

impl Default for FocusParams {
    fn default() -> Self {
        FocusParams { radius: 1.5, sharpness: 4.0 }
    }
}

/// Scherptegewicht: lokale Laplace-energie, uitgesmeerd, tot een macht (zachte keuze van de
/// scherpste opname per plek; de piramides voorkomen naden).
fn focus_weight(px: &[Px], w: usize, h: usize, p: &FocusParams) -> Vec<f32> {
    let gray: Vec<f32> = px.par_iter().map(|q| luma(*q)).collect();
    let mut e = vec![0f32; w * h];
    e.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        let (ym, yp) = (y.saturating_sub(1), (y + 1).min(h - 1));
        for x in 0..w {
            let (xm, xp) = (x.saturating_sub(1), (x + 1).min(w - 1));
            let lap = gray[ym * w + x] + gray[yp * w + x] + gray[y * w + xm] + gray[y * w + xp] - 4.0 * gray[y * w + x];
            row[x] = lap * lap;
        }
    });
    let r = ((w.max(h) as f32) * p.radius.clamp(0.2, 20.0) / 1000.0).round().max(1.0) as usize;
    blur_plane(&mut e, w, h, r);
    let k = p.sharpness.clamp(1.0, 12.0);
    // vaste schaal (gelijk voor alle opnamen): typische randcontrast ~0,05 wordt 1
    e.par_iter_mut().zip(px.par_iter()).for_each(|(v, q)| *v = ((v.sqrt() * 20.0).powf(k).min(1e30) + 1e-25) * q[3].clamp(0.0, 1.0).max(1e-6));
    e
}

/// Focus stacking als lagen: per pixel welke opname (index in `use`) het scherpst is.
pub fn focus_index(set: &Set, use_: &[usize], p: &FocusParams, stop: &dyn Fn() -> bool) -> Result<Vec<u8>> {
    let (w, h) = (set.w, set.h);
    let mut best = vec![f32::MIN; w * h];
    let mut idx = vec![0u8; w * h];
    for (k, &i) in use_.iter().enumerate().take(255) {
        if stop() {
            return Err(anyhow!("geannuleerd"));
        }
        let f = set.frames.get(i).ok_or_else(|| anyhow!("opname {i} bestaat niet"))?;
        let full = to_full(&f.px[..]);
        let wt = focus_weight(&full, w, h, &FocusParams { sharpness: 1.0, ..p.clone() });
        best.par_iter_mut().zip(idx.par_iter_mut()).zip(wt.par_iter()).for_each(|((b, ix), &v)| {
            if v > *b {
                *b = v;
                *ix = k as u8;
            }
        });
    }
    Ok(idx)
}

/// Zacht masker (0..1) voor opname `k` uit de index van [`focus_index`].
pub fn focus_mask(idx: &[u8], w: usize, h: usize, k: u8, soft: usize) -> Vec<f32> {
    let mut m: Vec<f32> = idx.par_iter().map(|&v| if v == k { 1.0 } else { 0.0 }).collect();
    if soft > 0 {
        blur_plane(&mut m, w, h, soft);
    }
    m
}

/// Focus stacking: per plek de scherpste opname, naadloos gemengd.
pub fn run_focus<T: AsPx>(frames: &[&[T]], w: usize, h: usize, p: &FocusParams, stop: &dyn Fn() -> bool) -> Result<Vec<Px>> {
    pyramid_blend(frames, w, h, &|px| focus_weight(px, w, h, p), stop)
}

/// Mengt opnamen met gewichten via Laplace-piramides, één opname tegelijk (weinig geheugen).
fn pyramid_blend<T: AsPx>(frames: &[&[T]], w: usize, h: usize, weight: &dyn Fn(&[Px]) -> Vec<f32>, stop: &dyn Fn() -> bool) -> Result<Vec<Px>> {
    let levels = pyramid::auto_levels(w, h).min(9);
    let mut acc: Option<Vec<pyramid::Level>> = None;
    let mut wsum: Option<Vec<pyramid::Level>> = None;
    let mut alpha = vec![0f32; w * h];
    for f in frames {
        if stop() {
            return Err(anyhow!("geannuleerd"));
        }
        let full = to_full(f);
        let wt = weight(&full);
        let rgb: Vec<f32> = full.iter().flat_map(|q| [q[0], q[1], q[2]]).collect();
        for (a, q) in alpha.iter_mut().zip(&full) {
            *a = a.max(q[3]);
        }
        drop(full);
        let lp = pyramid::laplacian(w, h, 3, &rgb, levels);
        drop(rgb);
        let gp = pyramid::gaussian(w, h, 1, &wt, levels);
        drop(wt);
        let a = acc.get_or_insert_with(|| lp.iter().map(|l| pyramid::Level { w: l.w, h: l.h, px: vec![0.0; l.px.len()] }).collect());
        let s = wsum.get_or_insert_with(|| gp.iter().map(|l| pyramid::Level { w: l.w, h: l.h, px: vec![0.0; l.px.len()] }).collect());
        for (li, (l, g)) in lp.iter().zip(&gp).enumerate() {
            let (al, sl) = (&mut a[li].px, &mut s[li].px);
            al.par_chunks_mut(3).zip(sl.par_iter_mut()).enumerate().for_each(|(i, (ac, sc))| {
                let k = g.px[i];
                *sc += k;
                for c in 0..3 {
                    ac[c] += k * l.px[i * 3 + c];
                }
            });
        }
    }
    let (Some(mut a), Some(s)) = (acc, wsum) else { return Err(anyhow!("geen opnamen")) };
    for (l, sl) in a.iter_mut().zip(&s) {
        l.px.par_chunks_mut(3).zip(sl.px.par_iter()).for_each(|(px, k)| {
            for v in px.iter_mut() {
                *v = if *k > 1e-12 { *v / k } else { 0.0 };
            }
        });
    }
    drop(s);
    let rgb = pyramid::collapse(&a, 3);
    drop(a);
    Ok((0..w * h).into_par_iter().map(|i| [rgb[i * 3].clamp(0.0, 1.0), rgb[i * 3 + 1].clamp(0.0, 1.0), rgb[i * 3 + 2].clamp(0.0, 1.0), alpha[i]]).collect())
}

// ---------- stapelen ----------

pub fn parse_stat(s: &str) -> Result<stack::Stat> {
    Ok(match s {
        "mean" => stack::Stat::Mean,
        "median" => stack::Stat::Median,
        "max" => stack::Stat::Maximum,
        "min" => stack::Stat::Minimum,
        "sum" => stack::Stat::Summation,
        "range" => stack::Stat::Range,
        _ => return Err(anyhow!("onbekende stapelmodus {s}")),
    })
}

/// Stapelt per pixel, in stroken zodat het geheugen beperkt blijft.
pub fn run_stack<T: AsPx>(frames: &[&[T]], w: usize, h: usize, stat: stack::Stat, stop: &dyn Fn() -> bool) -> Result<Vec<Px>> {
    let strip = (4_000_000 / w.max(1)).max(1);
    let mut out = Vec::with_capacity(w * h);
    let mut y = 0;
    while y < h {
        if stop() {
            return Err(anyhow!("geannuleerd"));
        }
        let y1 = (y + strip).min(h);
        let layers: Vec<Vec<Px>> = frames.iter().map(|f| to_full(&f[y * w..y1 * w])).collect();
        out.extend(stack::combine(&layers, stat, stack::Depth::Float));
        y = y1;
    }
    for q in out.iter_mut() {
        for c in 0..3 {
            q[c] = q[c].clamp(0.0, 1.0);
        }
        q[3] = q[3].clamp(0.0, 1.0);
    }
    Ok(out)
}

// ---------- lagen met maskers ----------

/// Helderheidsmasker voor opname `i` bij handmatig mengen: donkere opnamen tonen zich in de hoge
/// lichten van de referentie, lichte opnamen in de schaduwen. Zacht gemaakt tegen randen.
pub fn blend_mask<T: AsPx>(reference: &[T], w: usize, h: usize, darker: bool, softness: f32) -> Vec<f32> {
    let ss = |a: f32, b: f32, x: f32| {
        let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
        t * t * (3.0 - 2.0 * t)
    };
    let mut m: Vec<f32> = reference
        .par_iter()
        .map(|q| {
            let l = luma(q.px());
            if darker { ss(0.55, 0.95, l) } else { 1.0 - ss(0.04, 0.35, l) }
        })
        .collect();
    let r = ((w.max(h) as f32) * softness.clamp(0.0, 0.05)) as usize;
    blur_plane(&mut m, w, h, r);
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Een scène met hoog dynamisch bereik (lineair, 0..16) met structuur.
    fn scene(w: usize, h: usize) -> Vec<f32> {
        (0..w * h)
            .map(|i| {
                let (x, y) = ((i % w) as f32, (i / w) as f32);
                let base = 0.02 + 15.0 * ((x / w as f32).powi(3));
                base * (1.0 + 0.3 * ((x * 0.37).sin() * (y * 0.23).cos()))
            })
            .collect()
    }

    fn shot(lin: &[f32], ev: f32, dx: isize, w: usize, h: usize) -> Vec<Px> {
        let k = 2f32.powf(ev);
        (0..w * h)
            .map(|i| {
                let (x, y) = ((i % w) as isize, i / w);
                let sx = (x - dx).clamp(0, w as isize - 1) as usize;
                let v = linear_to_srgb((lin[y * w + sx] * k * 0.1).clamp(0.0, 1.0));
                [v, v * 0.9, v * 0.8, 1.0]
            })
            .collect()
    }

    #[test]
    fn hdr_en_fusie_houden_hoge_lichten_en_schaduwen() {
        let (w, h) = (240, 160);
        let lin = scene(w, h);
        let mut set = Set::new(Space::Srgb);
        for (ev, e) in [(-2.0f32, 0.25), (0.0, 1.0), (2.0, 4.0)] {
            set.add(format!("ev{ev}"), w, h, &shot(&lin, ev, 0, w, h), Some(e)).unwrap();
        }
        align(&mut set, AlignMode::None, 200, true, None, &|| false).unwrap();
        assert_eq!(set.exposure_source, "exif");
        assert!((set.exposures[2] / set.exposures[0] - 16.0).abs() < 0.1);
        let f: Vec<&[Hx]> = set.frames.iter().map(|f| f.px.as_slice()).collect();
        let pv: Vec<&[Px]> = set.prev.iter().map(|p| p.as_slice()).collect();
        let out = run_hdr(&f, set.w, set.h, &pv, set.pw, set.ph, &set.exposures, Space::Srgb, &HdrParams::default());
        // Rechts (fel) niet uitgebrand en links (donker) niet zwart.
        let right = luma(out[80 * w + w - 3]);
        let left = luma(out[80 * w + 2]);
        assert!(right < 0.99 && right > 0.5, "rechts {right}");
        assert!(left > 0.02 && left < 0.5, "links {left}");
        let fu = run_fusion(&f, set.w, set.h, &FusionParams::default(), &|| false).unwrap();
        let (r2, l2) = (luma(fu[80 * w + w - 3]), luma(fu[80 * w + 2]));
        assert!(r2 < 0.99 && l2 > 0.02, "fusie {l2} {r2}");
        // Van links naar rechts blijft het oplopen (geen omgekeerde tonen).
        assert!(luma(fu[80 * w + w / 2]) > l2 && r2 > luma(fu[80 * w + w / 2]));
    }

    #[test]
    fn uitlijnen_vindt_verschuiving() {
        let (w, h) = (320, 240);
        let lin: Vec<f32> = (0..w * h)
            .map(|i| {
                let (x, y) = ((i % w) as f32, (i / w) as f32);
                0.5 + 0.45 * ((x * 0.11).sin() * (y * 0.07).cos() + ((x + y) * 0.031).sin()) / 2.0
            })
            .collect();
        let mut set = Set::new(Space::Srgb);
        set.add("a".into(), w, h, &shot(&lin, 0.0, 0, w, h), None).unwrap();
        set.add("b".into(), w, h, &shot(&lin, 1.0, 6, w, h), None).unwrap();
        set.add("c".into(), w, h, &shot(&lin, -1.0, -4, w, h), None).unwrap();
        let r = align(&mut set, AlignMode::Shift, 200, true, None, &|| false).unwrap();
        // Het gemeenschappelijke gebied is ongeveer 10 pixels smaller.
        let cw = r["w"].as_u64().unwrap() as i64;
        assert!((cw - (w as i64 - 10)).abs() <= 2, "{r}");
        assert_eq!(set.exposure_source, "geschat");
    }

    #[test]
    fn focus_stacking_neemt_het_scherpe_deel() {
        let (w, h) = (200, 120);
        let sharp = |x: usize, y: usize| if (x / 4 + y / 4) % 2 == 0 { 0.8 } else { 0.2 };
        let soft = 0.5f32;
        // opname a: links scherp, opname b: rechts scherp
        let a: Vec<Px> = (0..w * h).map(|i| { let (x, y) = (i % w, i / w); let v = if x < w / 2 { sharp(x, y) } else { soft }; [v, v, v, 1.0] }).collect();
        let b: Vec<Px> = (0..w * h).map(|i| { let (x, y) = (i % w, i / w); let v = if x >= w / 2 { sharp(x, y) } else { soft }; [v, v, v, 1.0] }).collect();
        let (ha, hb) = (to_half(&a), to_half(&b));
        let out = run_focus(&[&ha[..], &hb[..]], w, h, &FocusParams::default(), &|| false).unwrap();
        // contrast links en rechts (weg van het midden) bijna zoals het scherpe patroon
        let contrast = |x0: usize, x1: usize| {
            let v: Vec<f32> = (40..80).flat_map(|y| (x0..x1).map(move |x| (x, y))).map(|(x, y)| out[y * w + x][0]).collect();
            v.iter().cloned().fold(0f32, f32::max) - v.iter().cloned().fold(1f32, f32::min)
        };
        assert!(contrast(20, 70) > 0.5, "links {}", contrast(20, 70));
        assert!(contrast(130, 180) > 0.5, "rechts {}", contrast(130, 180));
    }

    #[test]
    fn stapelen_mediaan_en_maximum() {
        let (w, h) = (64, 48);
        let mut set = Set::new(Space::Srgb);
        for k in 0..5 {
            let px: Vec<Px> = (0..w * h).map(|i| if k == 2 && i % w < 10 { [1.0, 1.0, 1.0, 1.0] } else { [0.3, 0.3, 0.3, 1.0] }).collect();
            set.add(format!("{k}"), w, h, &px, None).unwrap();
        }
        let f: Vec<&[Hx]> = set.frames.iter().map(|f| f.px.as_slice()).collect();
        let med = run_stack(&f, w, h, stack::Stat::Median, &|| false).unwrap();
        assert!((med[5][0] - 0.3).abs() < 0.01);
        let max = run_stack(&f, w, h, stack::Stat::Maximum, &|| false).unwrap();
        assert!((max[5][0] - 1.0).abs() < 0.01 && (max[30][0] - 0.3).abs() < 0.01);
    }
}
