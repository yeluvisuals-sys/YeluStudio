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

use half::f16;
use crate::color::Space;
use anyhow::{Result, anyhow};
use craft_color_transform::cct::{temp_tint_to_xy, xy_to_temp_tint};
use craft_color_transform::{ADOBE_RGB, D50, D65, DISPLAY_P3, Mat3, PROPHOTO, REC2020, SRGB, Xy, bradford};
use craft_develop::camera_raw::{self, CameraRaw, DevelopInputs};
use craft_develop::colorops::PointK;
use craft_color_transform::oklab::OkLab;
use craft_develop::sensor::{Method, RawDevelopExt, color as scolor, highlight, spectral};
use craft_develop::tone::ToneMap;
use craft_raw::{ColorData, Orientation};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::path::Path;
use crate::geom::{self, Geometry, LensInfo, Plan};
use std::sync::{Arc, Condvar, Mutex};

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
    /// Lineair Rec.2020 (D65), scène-licht, witbalans zoals opgenomen. Wordt op de achtergrond
    /// berekend (volledig demozaïeken duurt het langst); tot dan is er alleen `quick`.
    full: Mutex<Option<Result<Arc<Vec<[f32; 3]>>, String>>>,
    full_ready: Condvar,
    /// Het sensorbeeld dat nog volledig ontwikkeld moet worden (tot het op de achtergrond start).
    pending: Mutex<Option<(craft_raw::RawImage, Conv)>>,
    /// Snelle kopie op halve grootte (2×2 sensorblokken samengevoegd), voor de eerste voorvertoning.
    quick: Mutex<Option<Proxy>>,
    color: ColorData,
    as_shot: Xy,
    /// Verkleinde kopieën per maat (voorvertoning en tussenversie tijdens slepen), hooguit drie.
    proxy: Mutex<Vec<Proxy>>,
    /// Wat de camera over de lens vastlegde.
    lens: LensInfo,
    /// Vaste kleine kopie voor de lijnzoeker, zodat voorvertoning en eindresultaat hetzelfde rechtzetten.
    detect: Mutex<Option<Proxy>>,
    /// Vingerafdruk van het bestand, voor de bewaarde ruisvrije versie.
    key: u64,
    /// Door het ruismodel opgeschoond basisbeeld (volledige maat), en de verkleinde kopie ervan.
    clean: Mutex<Option<Arc<Vec<[f16; 3]>>>>,
    clean_small: Mutex<Option<Proxy>>,
    clean_job: Mutex<Option<(usize, Vec<[f16; 3]>)>>,
}

/// Tegelmaat en overlap voor het ruismodel (samen 256 × 256).
const AI_T: usize = 224;
const AI_P: usize = 16;

fn fingerprint(b: &[u8]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64 ^ b.len() as u64;
    let step = (b.len() / 64).max(1);
    for s in (0..b.len()).step_by(step) {
        for &v in &b[s..(s + 256).min(b.len())] {
            h = (h ^ u64::from(v)).wrapping_mul(0x0000_0100_0000_01b3);
        }
    }
    h
}

/// Bewaart f16-waarden compact: verschil met de buur, hoge en lage bytes apart, licht ingepakt.
fn pack(px: &[[f16; 3]], w: usize) -> Vec<u8> {
    let strips: Vec<Vec<u8>> = px
        .par_chunks(w * 64)
        .map(|s| {
            let n = s.len() * 3;
            let mut raw = vec![0u8; n * 2];
            for c in 0..3 {
                let mut prev = 0u16;
                for (i, p) in s.iter().enumerate() {
                    let v = p[c].to_bits();
                    let d = v.wrapping_sub(prev);
                    prev = v;
                    let z = (d << 1) ^ (((d as i16) >> 15) as u16);
                    raw[c * s.len() + i] = z as u8;
                    raw[n + c * s.len() + i] = (z >> 8) as u8;
                }
            }
            let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
            let _ = std::io::Write::write_all(&mut e, &raw);
            e.finish().unwrap_or_default()
        })
        .collect();
    let mut out = b"YCLN1".to_vec();
    out.extend((px.len() as u64).to_le_bytes());
    for s in &strips {
        out.extend((s.len() as u64).to_le_bytes());
    }
    strips.iter().for_each(|s| out.extend(s));
    out
}

fn unpack(b: &[u8], w: usize, h: usize) -> Option<Vec<[f16; 3]>> {
    let num = |o: usize| b.get(o..o + 8).map(|v| u64::from_le_bytes(v.try_into().unwrap_or([0; 8])) as usize);
    if b.get(..5)? != b"YCLN1" || num(5)? != w * h {
        return None;
    }
    let k = h.div_ceil(64);
    let mut at = 13 + 8 * k;
    let mut parts = Vec::with_capacity(k);
    for i in 0..k {
        let len = num(13 + 8 * i)?;
        parts.push(b.get(at..at.checked_add(len)?)?);
        at += len;
    }
    let strips: Option<Vec<Vec<[f16; 3]>>> = parts
        .par_iter()
        .enumerate()
        .map(|(i, s)| {
            let m = w * 64.min(h - i * 64);
            let mut raw = Vec::with_capacity(m * 6);
            std::io::Read::read_to_end(&mut std::io::Read::take(flate2::read::DeflateDecoder::new(*s), m as u64 * 6 + 1), &mut raw).ok()?;
            if raw.len() != m * 6 {
                return None;
            }
            let mut out = vec![[f16::ZERO; 3]; m];
            for c in 0..3 {
                let mut prev = 0u16;
                for (i, p) in out.iter_mut().enumerate() {
                    let z = u16::from(raw[c * m + i]) | (u16::from(raw[3 * m + c * m + i]) << 8);
                    prev = prev.wrapping_add((z >> 1) ^ (z & 1).wrapping_neg());
                    p[c] = f16::from_bits(prev);
                }
            }
            Some(out)
        })
        .collect();
    Some(strips?.concat())
}

type Proxy = Arc<(usize, Vec<[f32; 3]>, usize, usize)>;

/// Een bronbeeld: het volledige of de snelle halve kopie.
enum Src {
    Full(Arc<Vec<[f32; 3]>>, usize, usize),
    Quick(Proxy),
}

impl Src {
    fn parts(&self) -> (&[[f32; 3]], usize, usize) {
        match self {
            Src::Full(p, w, h) => (p, *w, *h),
            Src::Quick(q) => (&q.1, q.2, q.3),
        }
    }
}

impl RawBase {
    /// Ruis verwijderen met het AI-model, op het lineaire basisbeeld vóór alle instellingen: daarna
    /// kun je belichting en kleur nog vrij bijsturen. Werkt in porties van een halve seconde; roep aan
    /// tot gedaan == totaal. Met `probe` wordt alleen een eerder bewaard resultaat opgehaald.
    pub fn ai_clean(&self, model: Option<&Path>, cache: Option<&Path>, probe: bool) -> Result<(usize, usize)> {
        let bad = || anyhow!("RAW-basisbeeld niet beschikbaar");
        let (nx, ny) = (self.w.div_ceil(AI_T), self.h.div_ceil(AI_T));
        let total = nx * ny;
        if self.clean.lock().map_err(|_| bad())?.is_some() {
            return Ok((total, total));
        }
        let file = cache.map(|d| d.join(format!("{:016x}.ycln", self.key)));
        let mut slot = self.clean_job.lock().map_err(|_| bad())?;
        if slot.is_none() {
            if let Some(px) = file.as_ref().and_then(|f| std::fs::read(f).ok()).and_then(|b| unpack(&b, self.w, self.h)) {
                *self.clean.lock().map_err(|_| bad())? = Some(Arc::new(px));
                return Ok((total, total));
            }
            if probe {
                return Ok((0, total));
            }
            *slot = Some((0, vec![[f16::ZERO; 3]; self.w * self.h]));
        }
        let Some((next, out)) = slot.as_mut() else { return Err(bad()) };
        if probe {
            return Ok((*next, total));
        }
        let model = model.ok_or_else(|| anyhow!("model ontbreekt"))?;
        let src = self.full(&|| false)?;
        let t0 = std::time::Instant::now();
        while *next < total {
            let (x0, y0) = ((*next % nx) * AI_T, (*next / nx) * AI_T);
            let (x1, y1) = ((x0 + AI_T).min(self.w), (y0 + AI_T).min(self.h));
            let (rx, ry) = (x0.saturating_sub(AI_P), y0.saturating_sub(AI_P));
            let (rw, rh) = ((x1 + AI_P).min(self.w) - rx, (y1 + AI_P).min(self.h) - ry);
            let mut tile = Vec::with_capacity(rw * rh);
            for y in ry..ry + rh {
                tile.extend(src[y * self.w + rx..y * self.w + rx + rw].iter().map(|p| [srgb_encode(p[0].clamp(0.0, 1.0)), srgb_encode(p[1].clamp(0.0, 1.0)), srgb_encode(p[2].clamp(0.0, 1.0)), 1.0]));
            }
            let res = crate::ai::denoise(model, &tile, rw, rh, 1.0)?;
            for y in y0..y1 {
                for x in x0..x1 {
                    let (i, r) = (y * self.w + x, res[(y - ry) * rw + x - rx]);
                    for c in 0..3 {
                        // wat buiten 0…1 lag (felle lichten, sterke kleuren) blijft behouden
                        out[i][c] = f16::from_f32(srgb_decode(r[c]) + src[i][c] - src[i][c].clamp(0.0, 1.0));
                    }
                }
            }
            *next += 1;
            if t0.elapsed().as_millis() > 500 {
                break;
            }
        }
        if *next < total {
            return Ok((*next, total));
        }
        let px = slot.take().map(|s| s.1).unwrap_or_default();
        if let Some(f) = &file {
            // bewaren voor een volgende keer; hooguit de acht laatste
            if let Some(d) = f.parent() {
                let _ = std::fs::create_dir_all(d);
                let mut old: Vec<_> = std::fs::read_dir(d).into_iter().flatten().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "ycln")).filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).collect();
                old.sort();
                for (_, p) in old.iter().rev().skip(7) {
                    let _ = std::fs::remove_file(p);
                }
            }
            let _ = std::fs::write(f, pack(&px, self.w));
        }
        *self.clean.lock().map_err(|_| bad())? = Some(Arc::new(px));
        Ok((total, total))
    }

    /// Het basisbeeld (volledig of verkleind tot w × h) gemengd met de ruisvrije versie.
    fn mix_clean(&self, src: &[[f32; 3]], w: usize, h: usize, k: f32) -> Option<Vec<[f32; 3]>> {
        let c = self.clean.lock().ok()?.clone()?;
        let mix = |s: &[f32; 3], c: [f32; 3]| [0, 1, 2].map(|i| s[i] + (c[i] - s[i]) * k);
        if (w, h) == (self.w, self.h) {
            return Some(src.par_iter().zip(c.par_iter()).map(|(s, c)| mix(s, c.map(f16::to_f32))).collect());
        }
        let have = self.clean_small.lock().ok()?.clone().filter(|p| (p.2, p.3) == (w, h));
        let small = match have {
            Some(p) => p,
            None => {
                let full: Vec<[f32; 3]> = c.par_iter().map(|p| p.map(f16::to_f32)).collect();
                let p: Proxy = Arc::new((w.max(h), resample_area(&full, self.w, self.h, w, h), w, h));
                *self.clean_small.lock().ok()? = Some(p.clone());
                p
            }
        };
        Some(src.par_iter().zip(small.1.par_iter()).map(|(s, c)| mix(s, *c)).collect())
    }

    /// Het volledige basisbeeld; wacht tot het op de achtergrond klaar is.
    fn full(&self, stop: &dyn Fn() -> bool) -> Result<Arc<Vec<[f32; 3]>>> {
        // nog niet begonnen: nu meteen, met alle rekenkernen
        if let Some(job) = self.pending.lock().ok().and_then(|mut p| p.take()) {
            self.develop_full(job);
        }
        let mut g = self.full.lock().map_err(|_| anyhow!("RAW-basisbeeld niet beschikbaar"))?;
        loop {
            if let Some(r) = g.as_ref() {
                return r.clone().map_err(|e| anyhow!(e));
            }
            if stop() {
                return Err(anyhow!("geannuleerd"));
            }
            g = self.full_ready.wait_timeout(g, std::time::Duration::from_millis(100)).map_err(|_| anyhow!("RAW-basisbeeld niet beschikbaar"))?.0;
        }
    }

    fn develop_full(&self, (raw, conv): (craft_raw::RawImage, Conv)) {
        let t0 = std::time::Instant::now();
        let r = raw
            .develop_balanced_masked(Method::Ahd, conv.wb, CLIP)
            .map_err(|e| anyhow!("RAW-bestand niet te ontwikkelen: {e}"))
            .map(|(img, mask)| finish(img, mask, &conv));
        drop(raw);
        let r = match r {
            Ok((px, w, h, _)) if (w, h) == (self.w, self.h) => Ok(Arc::new(px)),
            Ok((_, w, h, _)) => Err(format!("RAW-beeld heeft een onverwachte maat ({w}×{h} in plaats van {}×{})", self.w, self.h)),
            Err(e) => Err(e.to_string()),
        };
        timing("volledig", t0);
        if let Ok(mut g) = self.full.lock() {
            *g = Some(r);
        }
        self.full_ready.notify_all();
        if let Ok(mut q) = self.quick.lock() {
            *q = None;
        }
    }

    /// Begint het volledige beeld op de achtergrond, met de helft van de rekenkernen zodat de
    /// voorvertoning vlot blijft. Doet niets als het al loopt of klaar is.
    pub fn start_background(self: &Arc<Self>) {
        let Some(job) = self.pending.lock().ok().and_then(|mut p| p.take()) else { return };
        let b = self.clone();
        std::thread::spawn(move || {
            let n = (rayon::current_num_threads() / 2).max(1);
            match rayon::ThreadPoolBuilder::new().num_threads(n).build() {
                Ok(pool) => pool.install(|| b.develop_full(job)),
                Err(_) => b.develop_full(job),
            }
        });
    }

    /// Het volledige beeld als het al klaar is, anders niets.
    fn full_now(&self) -> Option<Arc<Vec<[f32; 3]>>> {
        self.full.lock().ok().and_then(|g| g.as_ref().and_then(|r| r.as_ref().ok().cloned()))
    }

    /// De bron voor een verkleinde kopie van hooguit `max_long`: het volledige beeld als dat klaar is,
    /// anders de snelle halve kopie als die groot genoeg is.
    fn small_source(&self, max_long: usize, stop: &dyn Fn() -> bool) -> Result<Src> {
        if let Some(f) = self.full_now() {
            return Ok(Src::Full(f, self.w, self.h));
        }
        if let Some(q) = self.quick.lock().ok().and_then(|q| q.clone())
            && q.2.max(q.3) >= max_long
        {
            return Ok(Src::Quick(q));
        }
        Ok(Src::Full(self.full(stop)?, self.w, self.h))
    }

    fn proxy(&self, max_long: usize, stop: &dyn Fn() -> bool) -> Result<Proxy> {
        if let Ok(list) = self.proxy.lock()
            && let Some(p) = list.iter().find(|p| p.0 == max_long)
        {
            return Ok(p.clone());
        }
        // Een kleinere maat maken we uit een al bestaande grotere kopie: veel sneller dan uit 33 MP.
        let bigger = self.proxy.lock().ok().and_then(|l| l.iter().filter(|p| p.0 > max_long).min_by_key(|p| p.0).cloned());
        let (px, w, h) = match &bigger {
            Some(b) => downscale(&b.1, b.2, b.3, max_long),
            None => match self.small_source(max_long, stop)? {
                Src::Full(px, sw, sh) => downscale(&px, sw, sh, max_long),
                // zelfde maat als uit het volledige beeld, zodat de voorvertoning niet verspringt
                q @ Src::Quick(_) => {
                    let k = self.w.max(self.h).div_ceil(max_long.max(1)).max(1);
                    let (px, sw, sh) = q.parts();
                    let (nw, nh) = ((self.w / k).max(1), (self.h / k).max(1));
                    (resample_area(px, sw, sh, nw, nh), nw, nh)
                }
            },
        };
        let p = Arc::new((max_long, px, w, h));
        if let Ok(mut list) = self.proxy.lock() {
            list.retain(|q| q.0 != max_long);
            if list.len() >= 3 {
                list.remove(0);
            }
            list.push(p.clone());
        }
        Ok(p)
    }
}

/// De instellingen van het ontwikkelvenster. Schuifregelaars in de eenheden die fotografen kennen
/// (−100…100, belichting in stops, temperatuur in kelvin).
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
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
    pub noise_luminance_detail: f32,
    pub noise_color_detail: f32,
    /// Ruis verwijderen in één schuifregelaar (0…100), sterker dan de handmatige ruisreductie.
    pub denoise: f32,
    /// Ruis verwijderen met AI op de RAW zelf (0…100 = menging); werkt zodra `ai_clean` klaar is.
    pub ai_denoise: f32,
    /// Lens en perspectief.
    pub geometry: Geometry,
    /// Tooncurve: vier gebieden (−100…100) met hun grenzen (0…100), en curven met punten (0…255).
    pub curve_highlights: f32,
    pub curve_lights: f32,
    pub curve_darks: f32,
    pub curve_shadows: f32,
    pub curve_splits: [f32; 3],
    pub point_curve: Vec<[f32; 2]>,
    pub point_curve_red: Vec<[f32; 2]>,
    pub point_curve_green: Vec<[f32; 2]>,
    pub point_curve_blue: Vec<[f32; 2]>,
    /// Kleurmixer: rood, oranje, geel, groen, aqua, blauw, paars, magenta (−100…100).
    pub hsl_hue: [f32; 8],
    pub hsl_sat: [f32; 8],
    pub hsl_lum: [f32; 8],
    /// Kleurgradatie.
    pub grade_shadows: Wheel,
    pub grade_midtones: Wheel,
    pub grade_highlights: Wheel,
    pub grade_global: Wheel,
    pub grade_blending: f32,
    pub grade_balance: f32,
    /// Puntkleur: tot 8 gekozen kleuren met hun verschuiving.
    pub point_colors: Vec<PointColorSetting>,
    /// Lokale aanpassingen (maskers met eigen schuifregelaars).
    pub local: Vec<crate::local::Local>,
    /// Effecten.
    pub vignette_amount: f32,
    pub vignette_midpoint: f32,
    pub vignette_roundness: f32,
    pub vignette_feather: f32,
    pub vignette_highlights: f32,
    pub grain_amount: f32,
    pub grain_size: f32,
    pub grain_roughness: f32,
    /// Gloed: lichte delen stralen zacht uit (0…100).
    pub glow: f32,
    /// Kalibratie (vooral voor overgenomen presets): schaduwtint en de drie primaire kleuren.
    pub shadow_tint: f32,
    pub calibration_hue: [f32; 3],
    pub calibration_sat: [f32; 3],
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(default)]
pub struct Wheel {
    /// graden 0…360
    pub hue: f32,
    /// 0…100
    pub sat: f32,
    /// −100…100
    pub lum: f32,
}

/// Eén puntkleur: de gekozen kleur in OkLCh (lichtheid 0…1, chroma, kleurtoon in graden) en wat
/// ermee gebeurt (−100…100), met de breedte van het bereik (0…100).
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PointColorSetting {
    pub lum: f32,
    pub chroma: f32,
    pub hue: f32,
    pub hue_shift: f32,
    pub sat_shift: f32,
    pub lum_shift: f32,
    pub variance: f32,
    pub range: f32,
    pub hue_range: f32,
    pub sat_range: f32,
    pub lum_range: f32,
}

impl Default for PointColorSetting {
    fn default() -> Self {
        PointColorSetting { lum: 0.5, chroma: 0.1, hue: 0.0, hue_shift: 0.0, sat_shift: 0.0, lum_shift: 0.0, variance: 0.0, range: 50.0, hue_range: 50.0, sat_range: 50.0, lum_range: 50.0 }
    }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            temperature: 0.0,
            tint: 0.0,
            exposure: 0.0,
            contrast: 0.0,
            highlights: 0.0,
            shadows: 0.0,
            whites: 0.0,
            blacks: 0.0,
            texture: 0.0,
            clarity: 0.0,
            dehaze: 0.0,
            vibrance: 0.0,
            saturation: 0.0,
            sharpen_amount: 0.0,
            sharpen_radius: None,
            sharpen_detail: None,
            sharpen_masking: 0.0,
            noise_luminance: 0.0,
            noise_color: 0.0,
            noise_luminance_detail: 50.0,
            noise_color_detail: 50.0,
            denoise: 0.0,
            ai_denoise: 0.0,
            geometry: Geometry::default(),
            curve_highlights: 0.0,
            curve_lights: 0.0,
            curve_darks: 0.0,
            curve_shadows: 0.0,
            curve_splits: [25.0, 50.0, 75.0],
            point_curve: Vec::new(),
            point_curve_red: Vec::new(),
            point_curve_green: Vec::new(),
            point_curve_blue: Vec::new(),
            hsl_hue: [0.0; 8],
            hsl_sat: [0.0; 8],
            hsl_lum: [0.0; 8],
            grade_shadows: Wheel::default(),
            grade_midtones: Wheel::default(),
            grade_highlights: Wheel::default(),
            grade_global: Wheel::default(),
            grade_blending: 50.0,
            grade_balance: 0.0,
            point_colors: Vec::new(),
            local: Vec::new(),
            vignette_amount: 0.0,
            vignette_midpoint: 50.0,
            vignette_roundness: 0.0,
            vignette_feather: 50.0,
            vignette_highlights: 0.0,
            grain_amount: 0.0,
            grain_size: 25.0,
            grain_roughness: 50.0,
            glow: 0.0,
            shadow_tint: 0.0,
            calibration_hue: [0.0; 3],
            calibration_sat: [0.0; 3],
        }
    }
}

static CACHE: Mutex<Option<(String, Arc<RawBase>)>> = Mutex::new(None);

/// Vooruit ingelezen bestand (batch): de draad die het volledig ontwikkelt.
type Ahead = (String, std::thread::JoinHandle<Result<Arc<RawBase>>>);
static AHEAD: Mutex<Option<Ahead>> = Mutex::new(None);

/// Batch: begint `path` alvast volledig te ontwikkelen terwijl de vorige foto geëxporteerd wordt.
/// Het vorige basisbeeld gaat eerst weg, zodat er nooit twee volle beelden bijkomen.
pub fn prefetch(path: &Path, quick: bool) {
    let key = path.to_string_lossy().to_string();
    let Ok(mut a) = AHEAD.lock() else { return };
    if a.as_ref().is_some_and(|(k, _)| *k == key) {
        return;
    }
    if let Ok(mut c) = CACHE.lock() {
        if c.as_ref().is_some_and(|(k, _)| *k == key) {
            return;
        }
        *c = None;
    }
    let p = path.to_path_buf();
    *a = Some((key, std::thread::spawn(move || load_full(&p, quick))));
}

fn load_full(path: &Path, quick: bool) -> Result<Arc<RawBase>> {
    let bytes = std::fs::read(path).map_err(|e| anyhow!("kan {} niet lezen: {e}", path.display()))?;
    let base = decode(&bytes, quick)?;
    if !quick {
        base.full(&|| false)?;
    }
    Ok(base)
}

/// Zoals `load`, voor de batch: meteen volledig, of (`quick`) alleen de snelle halve kopie.
pub fn load_direct(path: &Path, quick: bool) -> Result<Arc<RawBase>> {
    let key = path.to_string_lossy().to_string();
    if let Ok(c) = CACHE.lock()
        && let Some((k, b)) = c.as_ref()
        && *k == key
    {
        return Ok(b.clone());
    }
    let ahead = AHEAD.lock().ok().and_then(|mut a| a.take());
    let base = match ahead {
        Some((k, h)) if k == key => h.join().map_err(|_| anyhow!("RAW-bestand niet te ontwikkelen"))??,
        other => {
            // een ander bestand vooruit gelezen (overgeslagen of geannuleerd): laat het los
            drop(other);
            if let Ok(mut c) = CACHE.lock() {
                *c = None;
            }
            load_full(path, quick)?
        }
    };
    if let Ok(mut c) = CACHE.lock() {
        *c = Some((key, base.clone()));
    }
    Ok(base)
}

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
    let base = decode(&bytes, true)?;
    if let Ok(mut c) = CACHE.lock() {
        *c = Some((key, base.clone()));
    }
    Ok(base)
}


/// Witbalans en kleurmatrix van de camera naar lineair Rec.2020.
struct Conv {
    wb: [f32; 3],
    m: [[f32; 3]; 3],
    orientation: Orientation,
}

/// Overbelichte kanalen herstellen, naar Rec.2020 omrekenen en rechtop zetten.
fn finish(mut img: craft_develop::raster::Rgb32f, mask: Option<Vec<u8>>, c: &Conv) -> (Vec<[f32; 3]>, usize, usize, usize) {
    let reconstructed = match mask {
        Some(m) => highlight::reconstruct_masked(&mut img, c.wb, CLIP, [1.0; 3], &m),
        None => highlight::reconstruct(&mut img, c.wb, CLIP),
    };
    let (w, h) = (img.width, img.height);
    let mut px = img.data;
    let (wb, m) = (c.wb, c.m);
    px.par_iter_mut().for_each(|p| {
        let v = [p[0] * wb[0], p[1] * wb[1], p[2] * wb[2]];
        *p = mat(&m, v);
    });
    let (px, w, h) = orient(px, w, h, c.orientation);
    (px, w, h, reconstructed)
}

fn timing(what: &str, t0: std::time::Instant) {
    if std::env::var_os("YELU_TIMING").is_some() {
        eprintln!("raw_open {what}: {} ms", t0.elapsed().as_millis());
    }
}

/// Leest het bestand. Waar het kan komt eerst een snelle kopie op halve grootte; het volledig
/// demozaïeken loopt dan op de achtergrond verder.
fn decode(bytes: &[u8], want_quick: bool) -> Result<Arc<RawBase>> {
    let t0 = std::time::Instant::now();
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
    timing("inlezen", t0);
    let as_shot = scolor::as_shot_white_xy(&raw);
    let t = scolor::camera_transform(&raw, as_shot);
    let gain = 2f64.powf(t.baseline_exposure);
    let conv = Conv { wb: t.wb, m: t.matrix.0.map(|r| r.map(|v| (v * gain) as f32)), orientation: raw.orientation };
    let (temp, tint) = xy_to_temp_tint(as_shot);
    let lens = LensInfo { distortion: sony_distortion(&raw), shading: sony_shading(&raw), ca: None, focal35: focal35(bytes) };
    // De snelle halve kopie, als de sensor zich laat samenvoegen en het volledige beeld groot is.
    let (dw, dh) = raw.info().developed_size();
    let quick = if want_quick && dw.max(dh) >= 2400 && raw.opcodes.list3.is_empty() && raw.can_bin(2) {
        raw.develop_binned_masked(2, CLIP).ok().flatten()
    } else {
        None
    };
    let swap = matches!(raw.orientation, Orientation::Transpose | Orientation::Rotate90 | Orientation::Transverse | Orientation::Rotate270);
    let (full_w, full_h) = if swap { (dh, dw) } else { (dw, dh) };
    let mut info = RawInfo {
        width: full_w,
        height: full_h,
        make,
        model,
        as_shot_temperature: temp.round(),
        as_shot_tint: tint.round(),
        generic_color: t.matrix_is_fallback,
        reconstructed: 0,
        lens_profile: lens.distortion.is_some() || lens.shading.is_some(),
        focal35: lens.focal35,
    };
    let mk = |info: RawInfo, w: usize, h: usize, full: Option<Arc<Vec<[f32; 3]>>>, quick: Option<Proxy>, color: ColorData| RawBase {
        info,
        w,
        h,
        full: Mutex::new(full.map(Ok)),
        full_ready: Condvar::new(),
        pending: Mutex::new(None),
        quick: Mutex::new(quick),
        color,
        as_shot,
        proxy: Mutex::new(Vec::new()),
        lens: lens.clone(),
        detect: Mutex::new(None),
        key: fingerprint(bytes),
        clean: Mutex::new(None),
        clean_small: Mutex::new(None),
        clean_job: Mutex::new(None),
    };
    match quick {
        Some((img, mask)) => {
            let (px, qw, qh, rec) = finish(img, Some(mask), &conv);
            timing("snelle kopie", t0);
            info.reconstructed = rec * 4;
            let q: Proxy = Arc::new((qw.max(qh), px, qw, qh));
            let base = Arc::new(mk(info, full_w, full_h, None, Some(q), raw.color.clone()));
            if let Ok(mut p) = base.pending.lock() {
                *p = Some((raw, conv));
            }
            Ok(base)
        }
        None => {
            let (img, mask) = raw.develop_balanced_masked(Method::Ahd, conv.wb, CLIP).map_err(|e| anyhow!("RAW-bestand niet te ontwikkelen: {e}"))?;
            let (px, w, h, rec) = finish(img, mask, &conv);
            timing("volledig", t0);
            info.reconstructed = rec;
            info.width = w;
            info.height = h;
            Ok(Arc::new(mk(info, w, h, Some(Arc::new(px)), None, raw.color.clone())))
        }
    }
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

/// Sony-vignetteringstabel (alleen bij een volledig 3:2-beeld, waarden binnen een redelijk bereik).
fn sony_shading(raw: &craft_raw::RawImage) -> Option<[i16; 16]> {
    let s = raw.lens_metadata.sony.as_ref()?;
    if !s.geometry.native_3_2 || s.geometry.linear_ycbcr {
        return None;
    }
    let t = s.shading.table.value?;
    (t.iter().any(|v| *v != 0) && t.iter().all(|v| (0..=16384).contains(v))).then_some(t)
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
                    // de voorvertoningskopie als die er is (zelfde lijnen, veel sneller); vast bewaard
                    let d = base.proxy(1800, &|| false).unwrap_or_else(|_| Arc::new((1800, Vec::new(), 0, 0)));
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

/// Tabel voor de gammacodering: geïndexeerd op de wortel van de waarde, zodat ook de steile
/// start bij zwart nauwkeurig blijft (fout ruim onder 1/65535). Alleen voor waarden in 0…1.
struct EncLut(Vec<f32>);

impl EncLut {
    const N: usize = 4096;
    fn new(enc: fn(f32) -> f32) -> EncLut {
        EncLut((0..=Self::N).map(|i| {
            let u = i as f64 / Self::N as f64;
            enc((u * u) as f32)
        }).collect())
    }
    #[inline]
    fn get(&self, v: f32) -> f32 {
        let u = v.clamp(0.0, 1.0).sqrt() * Self::N as f32;
        let i = (u as usize).min(Self::N - 1);
        let t = u - i as f32;
        self.0[i] + (self.0[i + 1] - self.0[i]) * t
    }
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

fn srgb_decode(v: f32) -> f32 {
    if v <= 0.040_45 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
}
fn adobe_decode(v: f32) -> f32 {
    v.max(0.0).powf(563.0 / 256.0)
}
fn romm_decode(v: f32) -> f32 {
    if v < 16.0 / 512.0 { v / 16.0 } else { v.powf(1.8) }
}

/// Het lineaire RGB van `space`, met de omzetting naar en van de gecodeerde waarden.
fn linear_of(space: Space) -> (&'static craft_color_transform::RgbSpace, fn(f32) -> f32, fn(f32) -> f32) {
    match space {
        Space::Srgb => (&SRGB, srgb_decode, srgb_encode),
        Space::DisplayP3 => (&DISPLAY_P3, srgb_decode, srgb_encode),
        Space::AdobeRgb => (&ADOBE_RGB, adobe_decode, adobe_encode),
        Space::ProPhoto => (&PROPHOTO, romm_decode, romm_encode),
    }
}

/// Een gecodeerde kleur in `space` als OkLCh (lichtheid, chroma, kleurtoon in graden).
pub fn oklch(space: Space, c: [f32; 3]) -> [f32; 3] {
    let (rgb, dec, _) = linear_of(space);
    let lab = OkLab::for_space(rgb).from_rgb(c.map(dec));
    [lab[0], (lab[1] * lab[1] + lab[2] * lab[2]).sqrt(), lab[2].atan2(lab[1]).to_degrees().rem_euclid(360.0)]
}

/// Puntkleur: elke gekozen kleur (in OkLCh) verschuift alleen de kleuren die erop lijken.
fn point_colors(px: &mut [[f32; 4]], pts: &[PointColorSetting], space: Space) {
    let ks: Vec<PointK> = pts
        .iter()
        .take(8)
        .filter(|p| p.hue_shift != 0.0 || p.sat_shift != 0.0 || p.lum_shift != 0.0 || p.variance != 0.0)
        .map(|p| {
            let mut c = craft_develop_model::settings::PointColor::default();
            c.lum = f64::from(p.lum);
            c.chroma = f64::from(p.chroma);
            c.hue = f64::from(p.hue);
            c.hue_shift = f64::from(p.hue_shift);
            c.sat_shift = f64::from(p.sat_shift);
            c.lum_shift = f64::from(p.lum_shift);
            c.variance = f64::from(p.variance);
            c.range = f64::from(p.range);
            c.hue_range = f64::from(p.hue_range);
            c.sat_range = f64::from(p.sat_range);
            c.lum_range = f64::from(p.lum_range);
            PointK::new(&c)
        })
        .collect();
    if ks.is_empty() {
        return;
    }
    let (rgb, dec, enc) = linear_of(space);
    let ok = OkLab::for_space(rgb);
    px.par_iter_mut().for_each(|q| {
        let lin = [dec(q[0]), dec(q[1]), dec(q[2])];
        let lab = ok.from_rgb(lin);
        let mut lch = [lab[0], (lab[1] * lab[1] + lab[2] * lab[2]).sqrt(), lab[2].atan2(lab[1])];
        for k in &ks {
            lch = k.apply(lch);
        }
        let (sn, cs) = lch[2].sin_cos();
        let out = ok.to_rgb([lch[0], lch[1] * cs, lch[1] * sn]);
        let y = 0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2];
        let g = into_gamut(out, y);
        q[0] = enc(g[0]);
        q[1] = enc(g[1]);
        q[2] = enc(g[2]);
    });
}

/// Gloed: de lichtste delen, zacht vervaagd, worden er lineair bij opgeteld (zoals licht dat in de
/// lens straalt). De straal schaalt met de beeldgrootte, zodat voorvertoning en eindresultaat gelijk zijn.
fn glow(px: &mut [[f32; 4]], w: usize, h: usize, amount: f32, space: Space) {
    let (_, dec, enc) = linear_of(space);
    let amt = (amount.clamp(0.0, 100.0) / 100.0) * 0.6;
    // 1. lichte delen boven een drempel, in lineair licht, op een verkleind raster (snel)
    let k = (w.max(h) / 400).max(1);
    let (sw, sh) = (w.div_ceil(k), h.div_ceil(k));
    let mut small = vec![[0f32; 3]; sw * sh];
    small.par_chunks_mut(sw).enumerate().for_each(|(y, row)| {
        for (x, o) in row.iter_mut().enumerate() {
            let mut acc = [0f32; 3];
            let mut n = 0.0f32;
            for yy in y * k..((y + 1) * k).min(h) {
                for xx in x * k..((x + 1) * k).min(w) {
                    let q = px[yy * w + xx];
                    for c in 0..3 {
                        acc[c] += dec(q[c]);
                    }
                    n += 1.0;
                }
            }
            let c = acc.map(|v| v / n.max(1.0));
            let l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
            let t = ((l - 0.35) / 0.65).clamp(0.0, 1.0);
            *o = c.map(|v| v * t * t);
        }
    });
    // 2. drie keer een kastvervaging ≈ gauss, straal ~2 % van de lange zijde
    let r = ((sw.max(sh) as f32) * 0.02).round().max(1.0) as usize;
    for _ in 0..3 {
        box_blur(&mut small, sw, sh, r);
    }
    // 3. optellen (bilineair terug naar volle grootte)
    px.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        let fy = ((y as f32 + 0.5) / k as f32 - 0.5).clamp(0.0, (sh - 1) as f32);
        let (y0, ty) = (fy.floor() as usize, fy.fract());
        let y1 = (y0 + 1).min(sh - 1);
        for (x, q) in row.iter_mut().enumerate() {
            let fx = ((x as f32 + 0.5) / k as f32 - 0.5).clamp(0.0, (sw - 1) as f32);
            let (x0, tx) = (fx.floor() as usize, fx.fract());
            let x1 = (x0 + 1).min(sw - 1);
            for c in 0..3 {
                let a = small[y0 * sw + x0][c] * (1.0 - tx) + small[y0 * sw + x1][c] * tx;
                let b = small[y1 * sw + x0][c] * (1.0 - tx) + small[y1 * sw + x1][c] * tx;
                let v = dec(q[c]) + amt * (a * (1.0 - ty) + b * ty);
                q[c] = enc(v.min(1.0));
            }
        }
    });
}

fn box_blur(img: &mut [[f32; 3]], w: usize, h: usize, r: usize) {
    let pass = |src: &[[f32; 3]], len: usize, stride: usize, count: usize, step: usize| -> Vec<[f32; 3]> {
        let mut out = vec![[0f32; 3]; src.len()];
        for line in 0..count {
            let base = line * step;
            let mut acc = [0f32; 3];
            let at = |i: isize| src[base + (i.clamp(0, len as isize - 1) as usize) * stride];
            for i in -(r as isize)..=(r as isize) {
                let v = at(i);
                for c in 0..3 {
                    acc[c] += v[c];
                }
            }
            let n = (2 * r + 1) as f32;
            for i in 0..len {
                out[base + i * stride] = acc.map(|v| v / n);
                let (add, sub) = (at(i as isize + r as isize + 1), at(i as isize - r as isize));
                for c in 0..3 {
                    acc[c] += add[c] - sub[c];
                }
            }
        }
        out
    };
    let horiz = pass(img, w, 1, h, w);
    let vert = pass(&horiz, h, w, w, 1);
    img.copy_from_slice(&vert);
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
/// Verkleint naar precies `nw` × `nh` door over het bedekte gebied te middelen (ook bij een
/// gebroken factor, zoals 2,5).
fn resample_area(px: &[[f32; 3]], w: usize, h: usize, nw: usize, nh: usize) -> Vec<[f32; 3]> {
    // gewichten per uitvoerpositie: (eerste bronindex, gewichten)
    let taps = |n: usize, nn: usize| -> Vec<(usize, Vec<f32>)> {
        let r = n as f64 / nn as f64;
        (0..nn)
            .map(|i| {
                let (a, b) = (i as f64 * r, ((i + 1) as f64 * r).min(n as f64));
                let first = a.floor() as usize;
                let last = (b.ceil() as usize).min(n).max(first + 1);
                let ws: Vec<f32> = (first..last).map(|j| ((b.min(j as f64 + 1.0) - a.max(j as f64)).max(0.0) / (b - a)) as f32).collect();
                (first, ws)
            })
            .collect()
    };
    let (tx, ty) = (taps(w, nw), taps(h, nh));
    // eerst horizontaal (per bronrij), dan verticaal
    let mut mid = vec![[0f32; 3]; nw * h];
    mid.par_chunks_mut(nw).enumerate().for_each(|(y, row)| {
        let src = &px[y * w..y * w + w];
        for (o, (first, ws)) in row.iter_mut().zip(&tx) {
            let mut s = [0f32; 3];
            for (k, wt) in ws.iter().enumerate() {
                let q = src[first + k];
                s = [s[0] + q[0] * wt, s[1] + q[1] * wt, s[2] + q[2] * wt];
            }
            *o = s;
        }
    });
    let mut out = vec![[0f32; 3]; nw * nh];
    out.par_chunks_mut(nw).zip(ty.par_iter()).for_each(|(row, (first, ws))| {
        for (k, wt) in ws.iter().enumerate() {
            let src = &mid[(first + k) * nw..(first + k + 1) * nw];
            for (o, q) in row.iter_mut().zip(src) {
                for c in 0..3 {
                    o[c] += q[c] * wt;
                }
            }
        }
    });
    out
}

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
        Some(m) if base.w.max(base.h) > m => Some(base.proxy(m, stop)?),
        _ => None,
    };
    let full = if proxy.is_none() { Some(base.full(stop)?) } else { None };
    let (src, w, h): (&[[f32; 3]], usize, usize) = match &proxy {
        Some(p) => (&p.1, p.2, p.3),
        None => (full.as_deref().map_or(&[][..], |v| &v[..]), base.w, base.h),
    };
    let cleaned = if s.ai_denoise > 0.0 { base.mix_clean(src, w, h, (s.ai_denoise / 100.0).min(1.0)) } else { None };
    let src: &[[f32; 3]] = cleaned.as_deref().unwrap_or(src);
    let pixel_scale = w as f32 / base.w as f32;
    let tm0 = std::time::Instant::now();
    let tlog = |what: &str| {
        if std::env::var_os("YELU_TIMING").is_some() {
            eprintln!("raw_render {what}: {} ms", tm0.elapsed().as_millis());
        }
    };
    // 0. Lens en perspectief, in lineair licht en vóór het verscherpen.
    let plan = geometry_plan(base, &s.geometry);
    let warped = if plan.is_identity() { None } else { Some(geom::apply(&plan, src, w, h, stop).ok_or_else(|| anyhow!("geannuleerd"))?) };
    let src: &[[f32; 3]] = warped.as_ref().map_or(src, |w| &w.0);
    tlog("lens");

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
    let lut = EncLut::new(enc);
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
            [lut.get(g[0]), lut.get(g[1]), lut.get(g[2]), 1.0]
        })
        .collect();
    tlog("kleur");
    if stop() {
        return Err(anyhow!("geannuleerd"));
    }
    // 3b. Ruis verwijderen (één schuifregelaar), vóór het verscherpen.
    if s.denoise > 0.0 {
        crate::denoise::denoise(&mut out, w, h, s.denoise, stop);
        if stop() {
            return Err(anyhow!("geannuleerd"));
        }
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
    p.noise_luminance_detail = s.noise_luminance_detail;
    p.noise_color_detail = s.noise_color_detail;
    p.curve_highlights = s.curve_highlights;
    p.curve_lights = s.curve_lights;
    p.curve_darks = s.curve_darks;
    p.curve_shadows = s.curve_shadows;
    p.curve_splits = s.curve_splits;
    let curve = |c: &Vec<[f32; 2]>| if camera_raw::validate_curve(c).is_ok() { c.clone() } else { Vec::new() };
    p.point_curve = curve(&s.point_curve);
    p.point_curve_red = curve(&s.point_curve_red);
    p.point_curve_green = curve(&s.point_curve_green);
    p.point_curve_blue = curve(&s.point_curve_blue);
    p.hsl_hue = s.hsl_hue;
    p.hsl_sat = s.hsl_sat;
    p.hsl_lum = s.hsl_lum;
    let wheel = |w: &Wheel| camera_raw::Wheel { hue: w.hue, sat: w.sat, lum: w.lum };
    p.grade_shadows = wheel(&s.grade_shadows);
    p.grade_midtones = wheel(&s.grade_midtones);
    p.grade_highlights = wheel(&s.grade_highlights);
    p.grade_global = wheel(&s.grade_global);
    p.grade_blending = s.grade_blending;
    p.grade_balance = s.grade_balance;
    p.vignette_amount = s.vignette_amount;
    p.vignette_midpoint = s.vignette_midpoint;
    p.vignette_roundness = s.vignette_roundness;
    p.vignette_feather = s.vignette_feather;
    p.vignette_highlights = s.vignette_highlights;
    p.grain_amount = s.grain_amount;
    p.grain_size = s.grain_size;
    p.grain_roughness = s.grain_roughness;
    p.shadow_tint = s.shadow_tint;
    p.calibration_hue = s.calibration_hue;
    p.calibration_sat = s.calibration_sat;
    let inputs = DevelopInputs { seed: 0, pixel_scale, encoding_gamma: gamma };
    if !camera_raw::develop_until(&mut out, w, h, &p, &inputs, false, stop) {
        return Err(anyhow!("geannuleerd"));
    }
    tlog("ontwikkelen");
    // 5. Puntkleur en gloed: eigen stappen na de ontwikkeling.
    point_colors(&mut out, &s.point_colors, space);
    if s.glow > 0.0 {
        glow(&mut out, w, h, s.glow, space);
    }
    if !s.local.is_empty() {
        let remap = |l: &crate::local::Local, m: Vec<f32>| match plan.from_frame(&l.frame, base.lens.distortion) {
            Some(old) if !old.same_frame(&plan) => plan.remap_mask(&old, &m, w, h),
            _ => m,
        };
        crate::local::apply(&mut out, w, h, &s.local, &remap);
        tlog("lokaal");
    }
    if stop() {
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

    fn color_scene(x: usize, _y: usize) -> [f32; 3] {
        if x < 32 { [0.35, 0.06, 0.04] } else { [0.04, 0.08, 0.35] }
    }

    #[test]
    fn kleurmixer_en_puntkleur_raken_alleen_hun_eigen_kleur() {
        let dng = synthetic_dng(64, 48, color_scene);
        let base = decode(&dng, true).expect("decode");
        let at = |s: &Settings| {
            let (w, _, px, _) = render(&base, s, Space::Srgb, None, &|| false).expect("render");
            (px[24 * w + 10], px[24 * w + 54])
        };
        let (red0, blue0) = at(&Settings::default());
        let sat = |p: [f32; 4]| p[0].max(p[1]).max(p[2]) - p[0].min(p[1]).min(p[2]);
        // kleurmixer: rood ontzadigen laat blauw met rust
        let mut s = Settings::default();
        s.hsl_sat[0] = -100.0;
        let (red1, blue1) = at(&s);
        assert!(sat(red1) < sat(red0) * 0.6, "{red0:?} {red1:?}");
        assert!((sat(blue1) - sat(blue0)).abs() < 0.03, "{blue0:?} {blue1:?}");
        // puntkleur op het rood (uit de weergave gemeten), donkerder maken
        let ok = OkLab::for_space(&SRGB);
        let lab = ok.from_rgb([srgb_decode(red0[0]), srgb_decode(red0[1]), srgb_decode(red0[2])]);
        let pc = PointColorSetting { lum: lab[0], chroma: (lab[1] * lab[1] + lab[2] * lab[2]).sqrt(), hue: lab[2].atan2(lab[1]).to_degrees(), lum_shift: -100.0, ..Default::default() };
        let (red2, blue2) = at(&Settings { point_colors: vec![pc], ..Default::default() });
        let lum = |p: [f32; 4]| 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
        assert!(lum(red2) < lum(red0) - 0.02, "{red0:?} {red2:?}");
        assert!((lum(blue2) - lum(blue0)).abs() < 0.01, "{blue0:?} {blue2:?}");
    }

    #[test]
    fn ruisvrije_versie_bewaren_en_mengen() {
        let dng = synthetic_dng(64, 48, gray_scene);
        let base = decode(&dng, true).expect("decode");
        let (w, h) = (base.w, base.h);
        let px: Vec<[f16; 3]> = (0..w * h).map(|i| [f16::from_f32(i as f32 * 1e-4), f16::from_f32(-0.01), f16::from_f32(1.5)]).collect();
        let b = pack(&px, w);
        assert!(unpack(&b, w, h).expect("uitpakken") == px);
        assert!(unpack(&b, w, h + 1).is_none() && unpack(&b[..b.len() - 9], w, h).is_none());
        // nog niets berekend: de schuif doet niets; daarna mengt hij
        let s = Settings { ai_denoise: 100.0, ..Default::default() };
        let go = |s: &Settings, m| render(&base, s, Space::Srgb, m, &|| false).expect("render").2;
        assert!(go(&s, None) == go(&Settings::default(), None));
        *base.clean.lock().unwrap() = Some(Arc::new(vec![[f16::from_f32(0.18); 3]; w * h]));
        let o = go(&s, None);
        assert!(o.iter().all(|p| (p[1] - o[0][1]).abs() < 0.01));
        let half = go(&Settings { ai_denoise: 50.0, ..s.clone() }, None);
        assert!((half[0][1] - o[0][1]).abs() > 0.02);
        assert!(go(&s, Some(32)).iter().all(|p| (p[1] - o[0][1]).abs() < 0.02));
    }

    #[test]
    fn tooncurve_en_gloed_maken_lichter() {
        let dng = synthetic_dng(64, 48, gray_scene);
        let base = decode(&dng, true).expect("decode");
        let mean = |s: &Settings| {
            let (_, _, px, _) = render(&base, s, Space::Srgb, None, &|| false).expect("render");
            px.iter().map(|p| p[1]).sum::<f32>() / px.len() as f32
        };
        let m0 = mean(&Settings::default());
        let curve = Settings { point_curve: vec![[0.0, 0.0], [128.0, 170.0], [255.0, 255.0]], ..Default::default() };
        assert!(mean(&curve) > m0 + 0.03);
        // gloed: naast een lichte vlek wordt het donker iets lichter
        let spot = synthetic_dng(96, 96, |x, y| if (40..56).contains(&x) && (40..56).contains(&y) { [0.95; 3] } else { [0.03; 3] });
        let base = decode(&spot, true).expect("decode");
        let near = |s: &Settings| {
            let (w, _, px, _) = render(&base, s, Space::Srgb, None, &|| false).expect("render");
            px[48 * w + 60][1]
        };
        assert!(near(&Settings { glow: 100.0, ..Default::default() }) > near(&Settings::default()) + 0.01);
    }

    #[test]
    fn grijs_blijft_grijs_bij_opnamewitbalans() {
        let dng = synthetic_dng(64, 48, gray_scene);
        let base = decode(&dng, true).expect("decode");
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
        let base = decode(&dng, true).expect("decode");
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
        let base = decode(&dng, true).expect("decode");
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
        let base = decode(&dng, true).expect("decode");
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

    /// Voorvertoningstijd per maat en instelling op een echte RAW:
    /// `YELU_RAW=... cargo test --release voorvertoning_echt -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn voorvertoning_echt() {
        let base = load(Path::new(&std::env::var("YELU_RAW").expect("YELU_RAW"))).expect("laden");
        let g = Wheel { hue: 40.0, sat: 30.0, lum: 0.0 };
        let cases = [
            ("neutraal", Settings::default()),
            ("ruis verwijderen", Settings { denoise: 60.0, ..Default::default() }),
            ("korrel", Settings { grain_amount: 50.0, ..Default::default() }),
            ("kleurgradatie", Settings { grade_midtones: g.clone(), grade_shadows: g.clone(), ..Default::default() }),
            ("helderheid", Settings { clarity: 30.0, ..Default::default() }),
        ];
        for m in [1600usize, 800] {
            render(&base, &Settings::default(), Space::Srgb, Some(m), &|| false).expect("render");
            for (name, s) in &cases {
                let t = std::time::Instant::now();
                for _ in 0..3 {
                    render(&base, s, Space::Srgb, Some(m), &|| false).expect("render");
                }
                println!("{m} px {name}: {:?}", t.elapsed() / 3);
            }
        }
    }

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

#[cfg(test)]
mod enc_tests {
    use super::*;
    #[test]
    fn gammatabel_is_nauwkeurig() {
        for enc in [srgb_encode as fn(f32) -> f32, adobe_encode, romm_encode] {
            let lut = EncLut::new(enc);
            let mut worst = 0f32;
            for i in 0..=200_000 {
                let v = i as f32 / 200_000.0;
                worst = worst.max((lut.get(v) - enc(v)).abs());
            }
            assert!(worst < 1.0 / 65535.0, "fout {worst}");
        }
    }
}
