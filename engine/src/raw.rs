//! RAW-bestanden (Sony .ARW en vele andere, ook DNG): inlezen en ontwikkelen.
//!
//! Het lezen, demozaïeken en de kleurmatrices komen uit storytold/craft-libs (MIT OR Apache-2.0):
//! craft-raw (bestandsformaten), craft-develop (sensor-pijplijn, toonkromme en de ontwikkelstappen)
//! en craft-color-transform (kleurtemperatuur). Deze module verbindt ze tot twee stappen:
//!
//! 1. [`load`]: het bestand één keer inlezen tot een lineair basisbeeld in Rec.2020 (scène-licht,
//!    witbalans zoals opgenomen). Dat blijft in het geheugen, zodat schuiven snel gaat.
//! 2. [`render`]: met de instellingen van de gebruiker het beeld maken in de werkruimte van het
//!    document. Het basisbeeld verandert nooit: ontwikkelen is altijd opnieuw te doen.

use crate::color::Space;
use anyhow::{Result, anyhow};
use craft_color_transform::cct::{temp_tint_to_xy, xy_to_temp_tint};
use craft_color_transform::{ADOBE_RGB, D50, D65, DISPLAY_P3, Mat3, PROPHOTO, REC2020, SRGB, Xy, bradford};
use craft_develop::camera_raw::{self, CameraRaw, DevelopInputs};
use craft_develop::sensor::{Method, RawDevelopExt, color as scolor, highlight, spectral};
use craft_develop::tone::ToneMap;
use craft_raw::{ColorData, Orientation};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::path::Path;
use crate::geom::{self, Geometry, LensInfo, Plan};
use std::sync::{Arc, Mutex};

/// Sensorwaarde waarboven een kanaal als overbelicht geldt (genormaliseerd).
const CLIP: f32 = 0.99;

/// Gegevens over de opname, voor het ontwikkelvenster.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RawInfo {
    pub width: usize,
    pub height: usize,
    pub make: String,
    pub model: String,
    /// Kleurtemperatuur (kelvin) en tint zoals opgenomen.
    pub as_shot_temperature: f64,
    pub as_shot_tint: f64,
    /// Er was geen kleurmatrix voor deze camera: kleuren zijn een benadering.
    pub generic_color: bool,
    /// Aantal pixels met een overbelicht kanaal dat is gereconstrueerd.
    pub reconstructed: usize,
    /// Het bestand bevat een lensprofiel (vervormingstabel) dat YeluStudio kan toepassen.
    pub lens_profile: bool,
    /// Brandpuntsafstand omgerekend naar kleinbeeld, als die bekend is.
    pub focal35: Option<f32>,
}

pub struct RawBase {
    pub info: RawInfo,
    w: usize,
    h: usize,
    /// Lineair Rec.2020 (D65), scène-licht, witbalans zoals opgenomen.
    px: Vec<[f32; 3]>,
    color: ColorData,
    as_shot: Xy,
    /// De laatst gemaakte verkleinde kopie (lange zijde, pixels, breedte, hoogte).
    proxy: Mutex<Option<Proxy>>,
    /// Wat de camera over de lens vastlegde.
    lens: LensInfo,
    /// Vaste kleine kopie voor de lijnzoeker, zodat voorvertoning en eindresultaat hetzelfde rechtzetten.
    detect: Mutex<Option<Proxy>>,
}

type Proxy = Arc<(usize, Vec<[f32; 3]>, usize, usize)>;

impl RawBase {
    fn proxy(&self, max_long: usize) -> Proxy {
        if let Ok(p) = self.proxy.lock()
            && let Some(p) = p.as_ref()
            && p.0 == max_long
        {
            return p.clone();
        }
        let (px, w, h) = downscale(&self.px, self.w, self.h, max_long);
        let p = Arc::new((max_long, px, w, h));
        if let Ok(mut slot) = self.proxy.lock() {
            *slot = Some(p.clone());
        }
        p
    }
}

/// De instellingen van het ontwikkelvenster. Schuifregelaars in de eenheden die fotografen kennen
/// (−100…100, belichting in stops, temperatuur in kelvin).
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Kelvin; 0 = zoals opgenomen.
    pub temperature: f32,
    /// Tint; alleen gebruikt als `temperature` gezet is.
    pub tint: f32,
    pub exposure: f32,
    pub contrast: f32,
    pub highlights: f32,
    pub shadows: f32,
    pub whites: f32,
    pub blacks: f32,
    pub texture: f32,
    pub clarity: f32,
    pub dehaze: f32,
    pub vibrance: f32,
    pub saturation: f32,
    pub sharpen_amount: f32,
    pub sharpen_radius: Option<f32>,
    pub sharpen_detail: Option<f32>,
    pub sharpen_masking: f32,
    pub noise_luminance: f32,
    pub noise_color: f32,
    /// Lens en perspectief.
    pub geometry: Geometry,
}

static CACHE: Mutex<Option<(String, Arc<RawBase>)>> = Mutex::new(None);

/// Het basisbeeld van `path`, uit het geheugen als het net al gelezen is.
pub fn load(path: &Path) -> Result<Arc<RawBase>> {
    let key = path.to_string_lossy().to_string();
    if let Ok(c) = CACHE.lock()
        && let Some((k, b)) = c.as_ref()
        && *k == key
    {
        return Ok(b.clone());
    }
    // Eerst het oude basisbeeld loslaten: twee 33 MP-beelden tegelijk kost onnodig 800 MB.
    if let Ok(mut c) = CACHE.lock() {
        *c = None;
    }
    let bytes = std::fs::read(path).map_err(|e| anyhow!("kan {} niet lezen: {e}", path.display()))?;
    let base = Arc::new(decode(&bytes)?);
    if let Ok(mut c) = CACHE.lock() {
        *c = Some((key, base.clone()));
    }
    Ok(base)
}


fn decode(bytes: &[u8]) -> Result<RawBase> {
    let mut raw = craft_raw::decode(bytes).map_err(|e| anyhow!("RAW-bestand niet leesbaar: {e}"))?;
    let make = raw.camera.make.clone().unwrap_or_default();
    let model = raw.camera.model.clone().unwrap_or_default();
    // Sony en andere merken schrijven geen kleurmatrix in het bestand: neem de gemeten matrix van de camera.
    if !scolor::has_matrix(&raw.color)
        && let Some(cam) = spectral::find(raw.camera.make.as_deref(), &model)
    {
        raw.color.illuminant = cam.illuminant;
        raw.color.color_matrix = [Some(cam.color_matrix[0].0), Some(cam.color_matrix[1].0)];
        raw.color.forward_matrix = [Some(cam.forward_matrix[0].0), Some(cam.forward_matrix[1].0)];
    }
    let as_shot = scolor::as_shot_white_xy(&raw);
    let t = scolor::camera_transform(&raw, as_shot);
    let (mut img, mask) = raw
        .develop_balanced_masked(Method::Ahd, t.wb, CLIP)
        .map_err(|e| anyhow!("RAW-bestand niet te ontwikkelen: {e}"))?;
    let reconstructed = match mask {
        Some(m) => highlight::reconstruct_masked(&mut img, t.wb, CLIP, [1.0; 3], &m),
        None => highlight::reconstruct(&mut img, t.wb, CLIP),
    };
    let gain = 2f64.powf(t.baseline_exposure);
    let m = t.matrix.0.map(|r| r.map(|v| (v * gain) as f32));
    let wb = t.wb;
    let (w, h) = (img.width, img.height);
    let mut px = img.data;
    px.par_iter_mut().for_each(|p| {
        let c = [p[0] * wb[0], p[1] * wb[1], p[2] * wb[2]];
        *p = mat(&m, c);
    });
    let (px, w, h) = orient(px, w, h, raw.orientation);
    let (temp, tint) = xy_to_temp_tint(as_shot);
    let lens = LensInfo { distortion: sony_distortion(&raw), focal35: focal35(bytes) };
    Ok(RawBase {
        info: RawInfo {
            width: w,
            height: h,
            make,
            model,
            as_shot_temperature: temp.round(),
            as_shot_tint: tint.round(),
            generic_color: t.matrix_is_fallback,
            reconstructed,
            lens_profile: lens.distortion.is_some(),
            focal35: lens.focal35,
        },
        w,
        h,
        px,
        color: raw.color.clone(),
        as_shot,
        proxy: Mutex::new(None),
        lens,
        detect: Mutex::new(None),
    })
}

/// De vervormingstabel van een Sony-bestand (16 punten, volledig 3:2-beeld), ook als de camera
/// de correctie zelf uit had staan: de tabel beschrijft de lens, niet de instelling.
fn sony_distortion(raw: &craft_raw::RawImage) -> Option<[i16; 16]> {
    let s = raw.lens_metadata.sony.as_ref()?;
    if !s.geometry.native_3_2 || s.geometry.linear_ycbcr {
        return None;
    }
    let t = s.distortion.table.value?;
    (t.iter().any(|v| *v != 0) && t.iter().all(|v| (-4096..=4096).contains(v))).then_some(t)
}

/// Kleinbeeld-brandpuntsafstand uit de EXIF-gegevens.
pub fn focal35(bytes: &[u8]) -> Option<f32> {
    let m = craft_metadata::extract(bytes);
    m.focal_length_35mm.or(m.focal_length.map(|f| f * 1.5)).filter(|f| *f > 1.0).map(|f| f as f32)
}

/// Het lensplan voor deze instellingen; de lijnzoeker kijkt altijd naar dezelfde kleine kopie.
fn geometry_plan(base: &RawBase, g: &Geometry) -> Plan {
    let detect = |pl: &Plan| {
        let d = {
            let mut slot = base.detect.lock().ok();
            match slot.as_mut().and_then(|s| s.clone()) {
                Some(d) => d,
                None => {
                    let (px, w, h) = downscale(&base.px, base.w, base.h, 1800);
                    let d = Arc::new((1800, px, w, h));
                    if let Some(s) = slot.as_mut() {
                        **s = Some(d.clone());
                    }
                    d
                }
            }
        };
        let luma = |p: &[f32; 3]| (0.2627 * p[0] + 0.678 * p[1] + 0.0593 * p[2]).max(0.0).powf(1.0 / 2.4).min(1.0);
        let (l, dw, dh) = geom::detection_image(pl, &d.1, d.2, d.3, &luma);
        geom::detect_segments(&l, dw, dh)
    };
    geom::plan(g, &base.lens, base.w, base.h, &detect)
}

fn mat(m: &[[f32; 3]; 3], c: [f32; 3]) -> [f32; 3] {
    [
        m[0][0] * c[0] + m[0][1] * c[1] + m[0][2] * c[2],
        m[1][0] * c[0] + m[1][1] * c[1] + m[1][2] * c[2],
        m[2][0] * c[0] + m[2][1] * c[1] + m[2][2] * c[2],
    ]
}

fn to_f32(m: &Mat3) -> [[f32; 3]; 3] {
    m.0.map(|r| r.map(|v| v as f32))
}

/// Draait en spiegelt het beeld zoals de camera het vastlegde (EXIF-oriëntatie).
fn orient(px: Vec<[f32; 3]>, w: usize, h: usize, o: Orientation) -> (Vec<[f32; 3]>, usize, usize) {
    if o == Orientation::Normal {
        return (px, w, h);
    }
    let swap = matches!(o, Orientation::Transpose | Orientation::Rotate90 | Orientation::Transverse | Orientation::Rotate270);
    let (nw, nh) = if swap { (h, w) } else { (w, h) };
    let mut out = vec![[0f32; 3]; nw * nh];
    out.par_chunks_mut(nw).enumerate().for_each(|(y, row)| {
        for (x, p) in row.iter_mut().enumerate() {
            // (x, y) in het resultaat → (sx, sy) in de bron
            let (sx, sy) = match o {
                Orientation::Normal => (x, y),
                Orientation::FlipH => (w - 1 - x, y),
                Orientation::Rotate180 => (w - 1 - x, h - 1 - y),
                Orientation::FlipV => (x, h - 1 - y),
                Orientation::Transpose => (y, x),
                Orientation::Rotate90 => (y, h - 1 - x),
                Orientation::Transverse => (w - 1 - y, h - 1 - x),
                Orientation::Rotate270 => (w - 1 - y, x),
            };
            *p = px[sy * w + sx];
        }
    });
    (out, nw, nh)
}

/// Lineair Rec.2020 → lineaire werkruimte, en de toonkromme van die ruimte.
fn target(space: Space) -> ([[f32; 3]; 3], fn(f32) -> f32, f32) {
    let (rgb, white) = match space {
        Space::Srgb => (SRGB, D65),
        Space::AdobeRgb => (ADOBE_RGB, D65),
        Space::DisplayP3 => (DISPLAY_P3, D65),
        Space::ProPhoto => (PROPHOTO, D50),
    };
    let m = rgb.from_xyz().mul(&bradford(D65, white)).mul(&REC2020.to_xyz());
    let (enc, gamma): (fn(f32) -> f32, f32) = match space {
        Space::Srgb | Space::DisplayP3 => (srgb_encode, 0.0),
        Space::AdobeRgb => (adobe_encode, 563.0 / 256.0),
        Space::ProPhoto => (romm_encode, 1.8),
    };
    (to_f32(&m), enc, gamma)
}

fn srgb_encode(v: f32) -> f32 {
    if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }
}
fn adobe_encode(v: f32) -> f32 {
    v.max(0.0).powf(256.0 / 563.0)
}
fn romm_encode(v: f32) -> f32 {
    if v < 1.0 / 512.0 { v * 16.0 } else { v.powf(1.0 / 1.8) }
}

/// Houdt een kleur binnen 0…1 door hem naar zijn eigen grijswaarde te trekken (helderheid blijft).
fn into_gamut(c: [f32; 3], y: f32) -> [f32; 3] {
    let y = y.clamp(0.0, 1.0);
    let mut t = 1.0f32;
    for v in c {
        if v > 1.0 && v - y > 1e-6 {
            t = t.min((1.0 - y) / (v - y));
        } else if v < 0.0 && y - v > 1e-6 {
            t = t.min(y / (y - v));
        }
    }
    let t = t.clamp(0.0, 1.0);
    c.map(|v| (y + (v - y) * t).clamp(0.0, 1.0))
}

/// Een verkleinde kopie (gemiddelde van blokken) voor een snelle voorvertoning.
pub fn downscale<const C: usize>(px: &[[f32; C]], w: usize, h: usize, max_long: usize) -> (Vec<[f32; C]>, usize, usize) {
    let k = w.max(h).div_ceil(max_long.max(1)).max(1);
    if k == 1 {
        return (px.to_vec(), w, h);
    }
    let (nw, nh) = (w / k, h / k);
    let mut out = vec![[0f32; C]; nw * nh];
    out.par_chunks_mut(nw).enumerate().for_each(|(y, row)| {
        for (x, p) in row.iter_mut().enumerate() {
            let mut s = [0f32; C];
            for dy in 0..k {
                let base = (y * k + dy) * w + x * k;
                for q in &px[base..base + k] {
                    for c in 0..C {
                        s[c] += q[c];
                    }
                }
            }
            let n = (k * k) as f32;
            *p = s.map(|v| v / n);
        }
    });
    (out, nw, nh)
}

/// Ontwikkelt het basisbeeld met `s` naar `space`. `max_long` maakt een kleinere voorvertoning.
/// Geeft breedte, hoogte en RGBA-pixels (gecodeerd in de werkruimte, zoals de rest van de app).
pub fn render(base: &RawBase, s: &Settings, space: Space, max_long: Option<usize>, stop: &dyn Fn() -> bool) -> Result<(usize, usize, Vec<[f32; 4]>, Plan)> {
    let proxy = match max_long {
        Some(m) if base.w.max(base.h) > m => Some(base.proxy(m)),
        _ => None,
    };
    let (src, w, h): (&[[f32; 3]], usize, usize) = match &proxy {
        Some(p) => (&p.1, p.2, p.3),
        None => (&base.px, base.w, base.h),
    };
    let pixel_scale = w as f32 / base.w as f32;
    // 0. Lens en perspectief, in lineair licht en vóór het verscherpen.
    let plan = geometry_plan(base, &s.geometry);
    let warped = if plan.is_identity() { None } else { Some(geom::apply(&plan, src, w, h, stop).ok_or_else(|| anyhow!("geannuleerd"))?) };
    let src: &[[f32; 3]] = warped.as_ref().map_or(src, |w| &w.0);

    // 1. Witbalans: het hele kleurmodel van de camera opnieuw uitrekenen voor het nieuwe wit.
    let wbm = if s.temperature > 0.0 {
        let to = temp_tint_to_xy(f64::from(s.temperature), f64::from(s.tint));
        scolor::rebalance(&base.color, base.as_shot, to)
            .unwrap_or_else(|| craft_color_transform::cct::wb_matrix(&REC2020, to))
    } else {
        Mat3::IDENTITY
    };
    // 2. Belichting in stops, in lineair licht.
    let gain = 2f32.powf(s.exposure.clamp(-5.0, 5.0));
    let wbm = to_f32(&wbm).map(|r| r.map(|v| v * gain));
    // 3. De basistoonkromme (scène → beeldscherm) die van lineaire sensordata een foto maakt.
    let tone = ToneMap::rolloff_hdr(0.0, 0.0, 0.0, 1.0);
    let (tm, enc, gamma) = target(space);
    let yrow = {
        let m = REC2020.to_xyz();
        [m.0[1][0] as f32, m.0[1][1] as f32, m.0[1][2] as f32]
    };
    let mut out: Vec<[f32; 4]> = src
        .par_iter()
        .map(|&p| {
            let c = mat(&wbm, p);
            let y = (yrow[0] * c[0] + yrow[1] * c[1] + yrow[2] * c[2]).max(0.0);
            let o = tone.apply(y);
            let k = if y > 1e-9 { o / y } else { 0.0 };
            let lin = mat(&tm, [c[0] * k, c[1] * k, c[2] * k]);
            let g = into_gamut(lin, o);
            [enc(g[0]), enc(g[1]), enc(g[2]), 1.0]
        })
        .collect();
    if stop() {
        return Err(anyhow!("geannuleerd"));
    }
    // 4. Toon, presence, detail en ruis met de ontwikkelstappen van craft-develop.
    let mut p = CameraRaw::default();
    p.contrast = s.contrast;
    p.highlights = s.highlights;
    p.shadows = s.shadows;
    p.whites = s.whites;
    p.blacks = s.blacks;
    p.texture = s.texture;
    p.clarity = s.clarity;
    p.dehaze = s.dehaze;
    p.vibrance = s.vibrance;
    p.saturation = s.saturation;
    p.sharpen_amount = s.sharpen_amount;
    if let Some(r) = s.sharpen_radius {
        p.sharpen_radius = r;
    }
    if let Some(d) = s.sharpen_detail {
        p.sharpen_detail = d;
    }
    p.sharpen_masking = s.sharpen_masking;
    p.noise_luminance = s.noise_luminance;
    p.noise_color = s.noise_color;
    let inputs = DevelopInputs { seed: 0, pixel_scale, encoding_gamma: gamma };
    if !camera_raw::develop_until(&mut out, w, h, &p, &inputs, false, stop) {
        return Err(anyhow!("geannuleerd"));
    }
    if let Some((_, alpha)) = &warped {
        out.par_iter_mut().zip(alpha.par_iter()).for_each(|(p, a)| p[3] = *a);
    }
    Ok((w, h, out, plan))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use craft_raw::{BlackLevel, Cfa, DngWriteOptions, OpcodeLists, RawData, RawFormat, RawImage, Rect};

    /// Maakt een Bayer-RAW (RGGB, 14 bit) van een lineair sRGB-beeld, met een warme opnamewitbalans,
    /// zoals een camera die zou vastleggen. Alleen voor tests: een echte camera kennen we niet.
    pub fn synthetic_dng(w: usize, h: usize, scene: impl Fn(usize, usize) -> [f32; 3]) -> Vec<u8> {
        let cfa = Cfa::bayer("RGGB").expect("cfa");
        let neutral = [0.5f64, 1.0, 0.7]; // camerareactie op wit
        let (black, white) = (512.0f32, 16383.0f32);
        let mut data = Vec::with_capacity(w * h);
        for y in 0..h {
            for x in 0..w {
                let c = cfa.color_at(x, y) as usize;
                let v = (scene(x, y)[c] * neutral[c] as f32).clamp(0.0, 1.0);
                data.push((black + v * (white - black)).round() as u16);
            }
        }
        // XYZ → camera: lineair sRGB, met de camerareactie op wit erin.
        let xyz_to_srgb = SRGB.from_xyz().0;
        let cm = std::array::from_fn(|r| std::array::from_fn(|c| xyz_to_srgb[r][c] * neutral[r]));
        let color = ColorData {
            illuminant: [21, 21],
            color_matrix: [Some(cm), None],
            as_shot_neutral: Some(neutral),
            ..Default::default()
        };
        let raw = RawImage {
            format: RawFormat::Dng,
            width: w,
            height: h,
            cpp: 1,
            data: RawData::U16(data),
            cfa: Some(cfa),
            bits: 14,
            black: BlackLevel::uniform(black),
            white: vec![white],
            active_area: Rect::new(0, 0, w, h),
            crop: Rect::new(0, 0, w, h),
            orientation: Orientation::Normal,
            color,
            wb_multipliers: None,
            linearized: true,
            pixel_aspect: 1.0,
            lens_metadata: Default::default(),
            opcodes: OpcodeLists::default(),
            linearization_table: None,
            camera: craft_raw::Camera { make: Some("YeluStudio".into()), model: Some("Testcamera".into()), ..Default::default() },
            cinema: Default::default(),
            level_sources: Default::default(),
            notices: Default::default(),
        };
        craft_raw::write_dng(&raw, &DngWriteOptions { software: "YeluStudio-test".into(), ..Default::default() }).expect("dng")
    }

    fn gray_scene(x: usize, _y: usize) -> [f32; 3] {
        let v = 0.02 + 0.5 * x as f32 / 64.0;
        [v, v, v]
    }

    #[test]
    fn grijs_blijft_grijs_bij_opnamewitbalans() {
        let dng = synthetic_dng(64, 48, gray_scene);
        let base = decode(&dng).expect("decode");
        let (w, h, px, _) = render(&base, &Settings::default(), Space::Srgb, None, &|| false).expect("render");
        assert_eq!((w, h), (64, 48));
        let p = px[24 * w + 32];
        assert!((p[0] - p[1]).abs() < 0.02 && (p[2] - p[1]).abs() < 0.02, "{p:?}");
        // de opname was warm (weinig rood/blauw); de witbalans uit het bestand maakt het weer neutraal
        assert!(base.info.as_shot_temperature > 2000.0);
    }

    #[test]
    fn belichting_en_temperatuur_doen_wat_ze_zeggen() {
        let dng = synthetic_dng(64, 48, gray_scene);
        let base = decode(&dng).expect("decode");
        let at = |s: &Settings| {
            let (w, _, px, _) = render(&base, s, Space::Srgb, None, &|| false).expect("render");
            px[24 * w + 20]
        };
        let normal = at(&Settings::default());
        let brighter = at(&Settings { exposure: 1.0, ..Default::default() });
        assert!(brighter[1] > normal[1] + 0.05, "{normal:?} {brighter:?}");
        // lagere kelvin dan de opname = koeler beeld (meer blauw)
        let t = base.info.as_shot_temperature as f32;
        let cooler = at(&Settings { temperature: t - 1500.0, tint: base.info.as_shot_tint as f32, ..Default::default() });
        assert!(cooler[2] - cooler[0] > normal[2] - normal[0] + 0.02, "{normal:?} {cooler:?}");
    }

    #[test]
    fn voorvertoning_is_kleiner_en_lijkt_op_het_geheel() {
        let dng = synthetic_dng(256, 128, gray_scene);
        let base = decode(&dng).expect("decode");
        let (w, h, small, _) = render(&base, &Settings::default(), Space::Srgb, Some(64), &|| false).expect("render");
        assert_eq!((w, h), (64, 32));
        let (fw, _, full, _) = render(&base, &Settings::default(), Space::Srgb, None, &|| false).expect("render");
        let a = small[16 * w + 32][1];
        let b = full[64 * fw + 128][1];
        assert!((a - b).abs() < 0.03, "{a} {b}");
    }
}

#[cfg(test)]
mod tools {
    use super::tests::synthetic_dng;
    use super::*;

    fn srgb_to_linear(v: f32) -> f32 {
        if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
    }

    /// Maakt een test-RAW (DNG) van een gewone foto: `YELU_DNG_SRC=foto.jpg YELU_DNG_OUT=uit.dng
    /// cargo test --release maak_test_dng -- --ignored`. Voor de e2e-tests van het ontwikkelvenster.
    #[test]
    #[ignore]
    fn maak_test_dng() {
        let src = std::env::var("YELU_DNG_SRC").expect("YELU_DNG_SRC");
        let out = std::env::var("YELU_DNG_OUT").expect("YELU_DNG_OUT");
        let img = image::open(src).expect("foto").into_rgb32f();
        let (w, h) = (img.width() as usize & !1, img.height() as usize & !1);
        let dng = synthetic_dng(w, h, |x, y| {
            let p = img.get_pixel(x as u32, y as u32);
            // iets donkerder dan de JPEG, zodat de lichtste delen niet al overbelicht zijn
            [0.6 * srgb_to_linear(p[0]), 0.6 * srgb_to_linear(p[1]), 0.6 * srgb_to_linear(p[2])]
        });
        std::fs::write(out, dng).expect("schrijven");
    }

    /// Snelheid op 33 MP (het formaat van de A7C II): `cargo test --release snelheid_33mp -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn snelheid_33mp() {
        let (w, h) = (7008, 4672);
        let dng = synthetic_dng(w, h, |x, y| {
            let v = 0.05 + 0.4 * (((x / 64) + (y / 64)) % 7) as f32 / 7.0;
            [v, v * 0.8, v * 0.6]
        });
        let t = std::time::Instant::now();
        let base = decode(&dng).expect("decode");
        println!("inlezen + demozaïeken: {:?}", t.elapsed());
        let s = Settings { exposure: 0.3, shadows: 30.0, highlights: -40.0, clarity: 10.0, ..Default::default() };
        for (name, s) in [("neutraal", Settings::default()), ("belichting", Settings { exposure: 0.3, ..Default::default() }), ("schaduwen", Settings { shadows: 30.0, ..Default::default() }), ("helderheid", Settings { clarity: 10.0, ..Default::default() }), ("alles", s.clone())] {
            let t = std::time::Instant::now();
            render(&base, &s, Space::Srgb, Some(1600), &|| false).expect("render");
            println!("voorvertoning 1600 px {name}: {:?}", t.elapsed());
        }
        let t = std::time::Instant::now();
        render(&base, &s, Space::Srgb, None, &|| false).expect("render");
        println!("volledig: {:?}", t.elapsed());
    }
}

#[cfg(test)]
mod echte_bestanden {
    use super::*;

    /// Ontwikkelt elke RAW in `YELU_RAW_DIR` met standaardinstellingen tot een JPEG in `YELU_RAW_OUT`.
    #[test]
    #[ignore]
    fn ontwikkel_map() {
        let dir = std::env::var("YELU_RAW_DIR").expect("YELU_RAW_DIR");
        let out = std::env::var("YELU_RAW_OUT").expect("YELU_RAW_OUT");
        let max: usize = std::env::var("YELU_RAW_MAX").ok().and_then(|v| v.parse().ok()).unwrap_or(1600);
        std::fs::create_dir_all(&out).expect("map");
        let mut names: Vec<_> = std::fs::read_dir(&dir).expect("lezen").flatten().map(|e| e.path()).collect();
        names.sort();
        for p in names {
            let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            if !["arw", "dng", "nef", "cr2", "cr3"].contains(&ext.as_str()) {
                continue;
            }
            let t = std::time::Instant::now();
            let base = match load(&p) {
                Ok(b) => b,
                Err(e) => {
                    println!("{}: FOUT {e}", p.display());
                    continue;
                }
            };
            let read = t.elapsed();
            let settings: Settings = std::env::var("YELU_RAW_SETTINGS").ok().and_then(|j| serde_json::from_str(&j).ok()).unwrap_or_default();
            let (w, h, px, plan) = render(&base, &settings, Space::Srgb, Some(max), &|| false).expect("render");
            // hoe recht staan de verticale lijnen? (gewogen gemiddelde afwijking van lange lijnen)
            let lum: Vec<f32> = px.iter().map(|q| 0.2126 * q[0] + 0.7152 * q[1] + 0.0722 * q[2]).collect();
            let segs = crate::geom::detect_segments(&lum, w, h);
            let (mut sw, mut sd) = (0.0, 0.0);
            for sg in segs.iter().filter(|sg| sg.len > 0.08) {
                let dev = (sg.b[0] - sg.a[0]).abs().atan2((sg.b[1] - sg.a[1]).abs()).to_degrees();
                if dev < 20.0 {
                    sw += sg.len;
                    sd += sg.len * dev;
                }
            }
            println!("  verticalen: gemiddeld {:.2}° afwijking ({:.1} lijnlengte); {}", sd / sw.max(1e-9), sw, plan.report.message);
            let bytes: Vec<u8> = px.iter().flat_map(|q| [q[0], q[1], q[2]].map(|v| (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8)).collect();
            let name = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            image::save_buffer(format!("{out}/{name}.jpg"), &bytes, w as u32, h as u32, image::ColorType::Rgb8).expect("jpeg");
            println!("{name}: {:?} inlezen {read:?}", base.info);
        }
    }
}
