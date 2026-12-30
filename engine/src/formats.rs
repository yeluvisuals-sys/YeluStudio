//! Bestandssoorten naast de gewone JPEG, PNG, TIFF en WebP: AVIF, HEIC, GIF, BMP, PDF, SVG en meer
//! openen, TIFF met meerdere pagina's, en opslaan in CMYK, grijswaarden of Lab voor de drukker.
//! De codecs komen uit craft-libs en photocraft (MIT OR Apache-2.0); kleur gaat altijd via lcms2.

use crate::codecs::{DecodeInfo, EncodeInfo};
use crate::color::{self, Space};
use anyhow::{anyhow, bail, Context, Result};
use craft_image_codecs as ic;
use ic::{ChannelLayout, Format, Image, SampleType};
use lcms2::{CIExyY, DisallowCache, GlobalContext, ColorSpaceSignature, Flags, Intent, PixelFormat, Profile, ToneCurve, Transform};
use rayon::prelude::*;
use serde_json::{json, Value};
use std::path::Path;

type Px = Vec<[f32; 4]>;
type Tf<I, O> = Transform<I, O, GlobalContext, DisallowCache>;

pub struct Raster {
    pub w: usize,
    pub h: usize,
    pub px: Px,
    pub info: DecodeInfo,
}

/// Welke pagina of welk beeldje, en hoe groot een vectorbestand getekend wordt.
#[derive(Clone, Copy, Default)]
pub struct Pick {
    pub page: Option<usize>,
    /// PDF: punten per inch
    pub dpi: f32,
    /// SVG: vergroting tegenover de maten in het bestand
    pub scale: f32,
}

fn is_pdf(b: &[u8]) -> bool {
    b.len() > 5 && b[..b.len().min(1024)].windows(5).any(|w| w == b"%PDF-")
}
fn is_svg(b: &[u8]) -> bool {
    let head = String::from_utf8_lossy(&b[..b.len().min(4096)]).to_ascii_lowercase();
    head.trim_start_matches('\u{feff}').trim_start().starts_with('<') && head.contains("<svg")
}

/// Of dit bestand langs hier moet: een soort die de gewone weg niet kent, of kleuren die geen RGB zijn.
pub fn wants(path: &Path) -> bool {
    use std::io::Read;
    let mut head = vec![0u8; 256 * 1024];
    let Ok(n) = std::fs::File::open(path).and_then(|mut f| f.read(&mut head)) else { return false };
    let b = &head[..n];
    if b.starts_with(&[0xFF, 0xD8]) {
        // een drukprofiel van een paar megabyte staat vóór de beeldgegevens: dan verder lezen
        let mut all = Vec::new();
        let long = n == head.len() && std::fs::File::open(path).and_then(|f| f.take(32 << 20).read_to_end(&mut all)).is_ok();
        let b = if long { &all[..] } else { b };
        return ic::jpeg_info(b).is_some_and(|i| i.layout.is_cmyk() || i.layout.is_gray());
    }
    if b.starts_with(b"II*\0") || b.starts_with(b"MM\0*") || b.starts_with(b"II+\0") || b.starts_with(b"MM\0+") {
        return std::fs::read(path).ok().is_some_and(|b| tiff_not_rgb(&b));
    }
    !(b.starts_with(b"\x89PNG") || (b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP")) || b.starts_with(b"8BPS"))
}

/// CMYK, Lab of grijs (met een eigen profiel) in een TIFF.
fn tiff_not_rgb(b: &[u8]) -> bool {
    let Ok(mut d) = tiff::decoder::Decoder::new(std::io::Cursor::new(b)) else { return false };
    let p = d.get_tag_u32(tiff::tags::Tag::PhotometricInterpretation).unwrap_or(2);
    matches!(p, 5 | 8) || (p <= 1 && d.get_tag_u8_vec(tiff::tags::Tag::IccProfile).is_ok())
}

/// Hoeveel pagina's of beeldjes er in het bestand zitten, met hun maten.
pub fn pages(path: &Path) -> Result<Value> {
    let b = std::fs::read(path).with_context(|| format!("kan {} niet openen", path.display()))?;
    if is_pdf(&b) {
        let pdf = craft_pdf::open_slice_with_options(&b, None, &craft_pdf::OpenOptions::default()).map_err(|e| anyhow!("deze PDF is niet te lezen (misschien staat er een wachtwoord op): {e}"))?;
        // maten in punten (1/72 inch)
        let list: Vec<Value> = pdf.pages().iter().map(|p| p.render_dimensions()).map(|(w, h)| json!([w, h])).collect();
        return Ok(json!({"kind": "pdf", "pages": list}));
    }
    if is_svg(&b) {
        let r = photocraft_io::svg::bounded_canvas_bounds(&b, 1 << 30).map_err(|e| anyhow!("deze SVG is niet te lezen: {e}"))?;
        return Ok(json!({"kind": "svg", "pages": [[r.x1 - r.x0, r.y1 - r.y0]]}));
    }
    if b.starts_with(b"GIF8") {
        let f = ic::decode_gif_frames(&b, &Default::default()).map_err(|e| anyhow!("{e}"))?;
        return Ok(json!({"kind": "gif", "pages": f.iter().map(|x| json!([x.image.width(), x.image.height()])).collect::<Vec<_>>()}));
    }
    if b.starts_with(b"II") || b.starts_with(b"MM") {
        if let Ok(mut d) = tiff::decoder::Decoder::new(std::io::Cursor::new(&b[..])) {
            let mut list = Vec::new();
            loop {
                // verkleinde kopieën (voorbeeldbeeld, piramide) zijn geen pagina's
                let small = d.get_tag_u32(tiff::tags::Tag::NewSubfileType).unwrap_or(0) & 1 == 1;
                if !small {
                    let (w, h) = d.dimensions()?;
                    list.push(json!([w, h]));
                }
                if !d.more_images() || d.next_image().is_err() {
                    break;
                }
            }
            return Ok(json!({"kind": "tiff", "pages": list}));
        }
    }
    Ok(json!({"kind": "image", "pages": [[0, 0]]}))
}

/// Volgnummer van de n-de echte pagina in een TIFF (verkleinde kopieën overgeslagen).
fn tiff_index(b: &[u8], page: usize) -> usize {
    let Ok(mut d) = tiff::decoder::Decoder::new(std::io::Cursor::new(b)) else { return page };
    let (mut i, mut seen) = (0, 0);
    loop {
        if d.get_tag_u32(tiff::tags::Tag::NewSubfileType).unwrap_or(0) & 1 == 0 {
            if seen == page {
                return i;
            }
            seen += 1;
        }
        if !d.more_images() || d.next_image().is_err() {
            return page;
        }
        i += 1;
    }
}

fn gray_profile() -> Result<Profile> {
    // dezelfde helderheidskromme als sRGB, wit van D50
    let c = ToneCurve::new_parametric(4, &[2.4, 1.0 / 1.055, 0.055 / 1.055, 1.0 / 12.92, 0.04045])?;
    Ok(Profile::new_gray(&CIExyY { x: 0.3457, y: 0.3585, Y: 1.0 }, &c)?)
}

/// Zet een gelezen beeld om naar de werkruimte.
fn to_working(img: Image, target: &str, fallback: Space, name: &str) -> Result<Raster> {
    let (w, h) = (img.width() as usize, img.height() as usize);
    let layout = img.layout();
    let n = layout.channels();
    let icc = img.icc.as_deref().and_then(|b| Profile::new_icc(b).ok());
    let (bits, float) = match img.sample_type() {
        SampleType::U8 => (8, false),
        SampleType::U16 => (16, false),
        SampleType::F16 => (16, true),
        SampleType::F32 => (32, true),
    };
    let vals = img.to_normalized();
    let alpha = layout.has_alpha();
    let a_of = |p: &[f32]| if alpha { p[n - 1] } else { 1.0 };
    let want = |auto: Space| -> Result<Space> { if target == "auto" { Ok(auto) } else { Space::parse(target) } };
    let (mut src_name, mut matched) = (None, None);
    let mut converted = false;
    let dest;
    let px: Px = if layout.is_rgb() {
        let prof = icc.filter(|p| p.color_space() == ColorSpaceSignature::RgbData);
        let own = match &prof {
            Some(p) => {
                src_name = Some(color::describe(p));
                color::match_space(p)
            }
            None => Some(Space::Srgb),
        };
        matched = if prof.is_some() { own } else { None };
        dest = want(own.unwrap_or(fallback))?;
        let mut px: Px = vals.par_chunks_exact(n).map(|p| [p[0], p[1], p[2], a_of(p)]).collect();
        if own != Some(dest) {
            converted = true;
            let from = match prof {
                Some(p) => p,
                None => color::profile(Space::Srgb)?,
            };
            color::apply(&color::transform(&from, &color::profile(dest)?)?, &mut px);
        }
        px
    } else {
        // grijs, CMYK of Lab: altijd via het profiel (of het gebruikelijke als er geen in zit)
        dest = want(if layout.is_gray() { Space::Srgb } else { fallback })?;
        converted = !layout.is_gray();
        let model = if layout.is_gray() { ColorSpaceSignature::GrayData } else if layout.is_cmyk() { ColorSpaceSignature::CmykData } else { ColorSpaceSignature::LabData };
        let prof = icc.filter(|p| p.color_space() == model);
        src_name = prof.as_ref().map(color::describe);
        let out = color::profile(dest)?;
        let mut px = vec![[0f32; 4]; w * h];
        let flags = Flags::BLACKPOINT_COMPENSATION | Flags::NO_CACHE;
        const ROW: usize = 65536;
        if layout.is_cmyk() {
            let from = match prof {
                Some(p) => p,
                None => Profile::new_icc(crate::proof::BUILTIN_CMYK)?,
            };
            let t: Tf<[u16; 4], [f32; 3]> = Transform::new_flags_context(GlobalContext::new(), &from, PixelFormat::CMYK_16, &out, PixelFormat::RGB_FLT, Intent::RelativeColorimetric, flags)?;
            px.par_chunks_mut(ROW).zip(vals.par_chunks(ROW * n)).for_each(|(o, v)| {
                let s: Vec<[u16; 4]> = v.chunks_exact(n).map(|p| [p[0], p[1], p[2], p[3]].map(|x| (x.clamp(0.0, 1.0) * 65535.0 + 0.5) as u16)).collect();
                let mut d = vec![[0f32; 3]; s.len()];
                t.transform_pixels(&s, &mut d);
                for ((o, d), p) in o.iter_mut().zip(&d).zip(v.chunks_exact(n)) {
                    *o = [d[0], d[1], d[2], a_of(p)];
                }
            });
        } else if layout.is_gray() {
            let from = match prof {
                Some(p) => p,
                None => gray_profile()?,
            };
            let t: Tf<f32, [f32; 3]> = Transform::new_flags_context(GlobalContext::new(), &from, PixelFormat::GRAY_FLT, &out, PixelFormat::RGB_FLT, Intent::RelativeColorimetric, flags)?;
            px.par_chunks_mut(ROW).zip(vals.par_chunks(ROW * n)).for_each(|(o, v)| {
                let s: Vec<f32> = v.chunks_exact(n).map(|p| p[0]).collect();
                let mut d = vec![[0f32; 3]; s.len()];
                t.transform_pixels(&s, &mut d);
                for ((o, d), p) in o.iter_mut().zip(&d).zip(v.chunks_exact(n)) {
                    *o = [d[0], d[1], d[2], a_of(p)];
                }
            });
        } else {
            let lab = Profile::new_lab4_context(GlobalContext::new(), &d50())?;
            let t: Tf<[f32; 3], [f32; 3]> = Transform::new_flags_context(GlobalContext::new(), &lab, PixelFormat::Lab_FLT, &out, PixelFormat::RGB_FLT, Intent::RelativeColorimetric, Flags::NO_CACHE)?;
            px.par_chunks_mut(ROW).zip(vals.par_chunks(ROW * n)).for_each(|(o, v)| {
                let s: Vec<[f32; 3]> = v.chunks_exact(n).map(|p| [p[0] * 100.0, p[1] * 255.0 - 128.0, p[2] * 255.0 - 128.0]).collect();
                let mut d = vec![[0f32; 3]; s.len()];
                t.transform_pixels(&s, &mut d);
                for ((o, d), p) in o.iter_mut().zip(&d).zip(v.chunks_exact(n)) {
                    *o = [d[0], d[1], d[2], a_of(p)];
                }
            });
        }
        px
    };
    let info = DecodeInfo {
        width: w as u32,
        height: h as u32,
        format: name.to_string(),
        source_bit_depth: bits,
        source_float: float,
        has_alpha: alpha,
        embedded_profile: src_name,
        matched_space: matched.map(|s| s.id()),
        space: dest.id(),
        converted,
    };
    Ok(Raster { w, h, px, info })
}

fn d50() -> CIExyY {
    CIExyY { x: 0.3457, y: 0.3585, Y: 1.0 }
}

/// Leest een bestand (of één pagina ervan) naar de werkruimte.
pub fn decode(path: &Path, target: &str, fallback: Space, pick: Pick) -> Result<Raster> {
    let b = std::fs::read(path).with_context(|| format!("kan {} niet openen", path.display()))?;
    let page = pick.page.unwrap_or(0);
    let opts = ic::DecodeOptions::default();
    if is_pdf(&b) {
        let n = page as u32 + 1;
        let o = photocraft_io::ImportOptions { pdf_dpi: if pick.dpi >= 1.0 { pick.dpi } else { 300.0 }, pdf_pages: Some((n, n)), ..Default::default() };
        let r = photocraft_io::import_with_options("bestand.pdf", &b, &o).map_err(|e| anyhow!("deze PDF is niet te lezen: {e}"))?;
        let mut notes = Vec::new();
        let img = photocraft_io::document_to_image(&r.document, &mut notes).map_err(|e| anyhow!("PDF tekenen mislukt: {e}"))?;
        return to_working(img, target, fallback, "pdf");
    }
    if is_svg(&b) {
        let buf = photocraft_io::svg::rasterize_bounded(&b, if pick.scale > 0.0 { pick.scale } else { 1.0 }, 400_000_000).map_err(|e| anyhow!("deze SVG is niet te tekenen: {e}"))?;
        let (w, h) = ((buf.rect.x1 - buf.rect.x0) as usize, (buf.rect.y1 - buf.rect.y0) as usize);
        let flat: Vec<f32> = buf.px.iter().flatten().copied().collect();
        let img = Image::from_f32(w as u32, h as u32, ChannelLayout::Rgba, &flat).map_err(|e| anyhow!("{e}"))?;
        return to_working(img, target, fallback, "svg");
    }
    if b.starts_with(b"GIF8") && page > 0 {
        let f = ic::decode_gif_frames(&b, &opts).map_err(|e| anyhow!("{e}"))?;
        let f = f.into_iter().nth(page).ok_or_else(|| anyhow!("dit beeldje bestaat niet"))?;
        return to_working(f.image, target, fallback, "gif");
    }
    let format = ic::detect(&b);
    if format == Some(Format::Tiff) && page > 0 {
        let img = ic::decode_tiff_page(&b, tiff_index(&b, page), &opts).map_err(|e| anyhow!("{e}"))?;
        return to_working(img, target, fallback, "tiff");
    }
    let img = ic::decode_with(&b, &opts).map_err(|e| anyhow!("dit bestand is niet te lezen: {e}"))?;
    let name = format.map(|f| f.name().to_lowercase()).unwrap_or_else(|| "onbekend".into());
    to_working(img, target, fallback, &name)
}

/// Beeld voor een miniatuur (sRGB, 8 bit); al rechtop gezet.
pub fn thumb_image(path: &Path) -> Result<image::DynamicImage> {
    let r = decode(path, "srgb", Space::Srgb, Pick::default())?;
    let v: Vec<u8> = r.px.par_iter().flat_map_iter(|p| [p[0], p[1], p[2], p[3]].map(|c| (c.clamp(0.0, 1.0) * 255.0 + 0.5) as u8)).collect();
    Ok(image::DynamicImage::ImageRgba8(image::RgbaImage::from_raw(r.w as u32, r.h as u32, v).ok_or_else(|| anyhow!("miniatuur mislukt"))?))
}

// ---------------------------------------------------------------- opslaan

fn num(v: &Value, k: &str, d: f64) -> f64 {
    v[k].as_f64().unwrap_or(d)
}

/// Inkten, grijs of Lab van een beeld. `px` hoort al ondoorzichtig te zijn.
fn separate(px: &[[f32; 4]], from: Space, model: &str, icc: Option<&[u8]>, perceptual: bool, bpc: bool) -> Result<Vec<f32>> {
    let src = color::profile(from)?;
    let intent = if perceptual { Intent::Perceptual } else { Intent::RelativeColorimetric };
    let flags = if bpc { Flags::BLACKPOINT_COMPENSATION | Flags::NO_CACHE } else { Flags::NO_CACHE };
    const ROW: usize = 65536;
    let rgb = |p: &[[f32; 4]]| p.iter().map(|c| [c[0], c[1], c[2]]).collect::<Vec<[f32; 3]>>();
    match model {
        "cmyk" => {
            let to = Profile::new_icc(icc.unwrap_or(crate::proof::BUILTIN_CMYK))?;
            if to.color_space() != ColorSpaceSignature::CmykData {
                bail!("dit is geen CMYK-profiel");
            }
            let t: Tf<[f32; 3], [u16; 4]> = Transform::new_flags_context(GlobalContext::new(), &src, PixelFormat::RGB_FLT, &to, PixelFormat::CMYK_16, intent, flags).map_err(|_| anyhow!("omzetten met dit profiel lukt niet"))?;
            let mut out = vec![0f32; px.len() * 4];
            out.par_chunks_mut(ROW * 4).zip(px.par_chunks(ROW)).for_each(|(o, p)| {
                let mut d = vec![[0u16; 4]; p.len()];
                t.transform_pixels(&rgb(p), &mut d);
                for (o, d) in o.chunks_exact_mut(4).zip(&d) {
                    for i in 0..4 {
                        o[i] = d[i] as f32 / 65535.0;
                    }
                }
            });
            Ok(out)
        }
        "gray" => {
            let t: Tf<[f32; 3], f32> = Transform::new_flags_context(GlobalContext::new(), &src, PixelFormat::RGB_FLT, &gray_profile()?, PixelFormat::GRAY_FLT, intent, flags)?;
            let mut out = vec![0f32; px.len()];
            out.par_chunks_mut(ROW).zip(px.par_chunks(ROW)).for_each(|(o, p)| t.transform_pixels(&rgb(p), o));
            Ok(out)
        }
        "lab" => {
            let lab = Profile::new_lab4_context(GlobalContext::new(), &d50())?;
            let t: Tf<[f32; 3], [f32; 3]> = Transform::new_flags_context(GlobalContext::new(), &src, PixelFormat::RGB_FLT, &lab, PixelFormat::Lab_FLT, intent, Flags::NO_CACHE)?;
            let mut out = vec![0f32; px.len() * 3];
            out.par_chunks_mut(ROW * 3).zip(px.par_chunks(ROW)).for_each(|(o, p)| {
                let mut d = vec![[0f32; 3]; p.len()];
                t.transform_pixels(&rgb(p), &mut d);
                for (o, d) in o.chunks_exact_mut(3).zip(&d) {
                    o[0] = d[0] / 100.0;
                    o[1] = (d[1] + 128.0) / 255.0;
                    o[2] = (d[2] + 128.0) / 255.0;
                }
            });
            Ok(out)
        }
        _ => bail!("onbekende kleurmodus {model}"),
    }
}

/// Hoogste en gemiddelde inktdekking in procent.
fn ink(v: &[f32]) -> (f64, f64) {
    let (m, s) = v
        .par_chunks(4 * 65536)
        .map(|c| c.chunks_exact(4).fold((0f32, 0f64), |(m, s), p| { let t: f32 = p.iter().sum(); (m.max(t), s + t as f64) }))
        .reduce(|| (0.0, 0.0), |a, b| (a.0.max(b.0), a.1 + b.1));
    (m as f64 * 100.0, s * 400.0 / v.len().max(1) as f64)
}

/// Of `encode` hieronder dit moet doen (anders de gewone export).
pub fn wants_encode(o: &Value) -> bool {
    matches!(o["format"].as_str(), Some("avif" | "gif" | "pdf")) || matches!(o["colorMode"].as_str(), Some("cmyk" | "gray" | "lab")) || o["paged"].as_bool() == Some(true)
}

struct Page {
    w: usize,
    h: usize,
    img: Image,
}

fn prepare(o: &Value, w: usize, h: usize, mut px: Px, warnings: &mut Vec<String>) -> Result<(Page, Option<(f64, f64)>)> {
    let fmt = o["format"].as_str().unwrap_or("");
    let model = o["colorMode"].as_str().unwrap_or("rgb");
    let src = Space::parse(o["sourceSpace"].as_str().unwrap_or("srgb"))?;
    let keep_alpha = model == "rgb" && fmt != "pdf" && px.iter().any(|p| p[3] < 0.9999);
    if !keep_alpha {
        if px.iter().any(|p| p[3] < 0.9999) {
            warnings.push("Transparante delen zijn op wit gezet.".into());
        }
        // wit in de werkruimte is altijd 1, 1, 1
        px.par_iter_mut().for_each(|p| {
            let a = p[3].clamp(0.0, 1.0);
            for c in &mut p[..3] {
                *c = *c * a + (1.0 - a);
            }
            p[3] = 1.0;
        });
    }
    let deep = o["bitDepth"].as_u64().unwrap_or(8) >= 16 && matches!(fmt, "tiff" | "png" | "avif");
    let sample = if deep { SampleType::U16 } else { SampleType::U8 };
    let (layout, vals, icc) = if model == "rgb" {
        // AVIF en GIF: altijd sRGB, dat tonen alle programma's goed
        let dst = if matches!(fmt, "pdf" | "tiff") { Space::parse(o["targetSpace"].as_str().unwrap_or("srgb"))? } else { Space::Srgb };
        if src != dst {
            color::apply(&color::transform(&color::profile(src)?, &color::profile(dst)?)?, &mut px);
        }
        let n = if keep_alpha { 4 } else { 3 };
        let v: Vec<f32> = px.iter().flat_map(|p| p[..n].to_vec()).collect();
        (if keep_alpha { ChannelLayout::Rgba } else { ChannelLayout::Rgb }, v, Some(color::icc_bytes(dst)?))
    } else {
        let prof = crate::proof::load(o["cmykProfile"].as_str())?;
        let v = separate(&px, src, model, Some(&prof), o["perceptual"].as_bool().unwrap_or(false), o["bpc"].as_bool().unwrap_or(true))?;
        match model {
            "cmyk" => (ChannelLayout::Cmyk, v, Some(prof)),
            "gray" => (ChannelLayout::Gray, v, Some(gray_profile()?.icc()?)),
            _ => (ChannelLayout::Lab, v, None),
        }
    };
    drop(px);
    let inks = (model == "cmyk").then(|| ink(&vals));
    let mut img = Image::from_normalized(w as u32, h as u32, layout, sample, &vals).map_err(|e| anyhow!("{e}"))?;
    if o["embedIcc"].as_bool().unwrap_or(true) {
        img.icc = icc;
    }
    let ppi = num(o, "ppi", 0.0) as f32;
    if ppi >= 1.0 {
        img.meta.dpi = Some((ppi, ppi));
    }
    if let Some(p) = o["exifFrom"].as_str() {
        img.meta.exif = crate::exifcopy::tiff_block(p, o["keepGps"].as_bool().unwrap_or(false));
    }
    Ok((Page { w, h, img }, inks))
}

/// Een PDF met per bladzijde één beeld, met snij- en afloopkader en eventueel snijtekens.
fn pdf_file(o: &Value, list: Vec<Page>, q: u8) -> Result<Vec<u8>> {
    let mut out = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n".to_vec();
    let mut offs: Vec<usize> = Vec::new();
    let put = |out: &mut Vec<u8>, offs: &mut Vec<usize>, n: usize, head: &str, stream: Option<&[u8]>| {
        if offs.len() < n {
            offs.resize(n, 0);
        }
        offs[n - 1] = out.len();
        out.extend_from_slice(format!("{n} 0 obj\n{head}").as_bytes());
        if let Some(b) = stream {
            out.extend_from_slice(b"\nstream\n");
            out.extend_from_slice(b);
            out.extend_from_slice(b"\nendstream");
        }
        out.extend_from_slice(b"\nendobj\n");
    };
    let zip = |b: &[u8]| -> Result<Vec<u8>> {
        use std::io::Write;
        let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::new(6));
        e.write_all(b)?;
        Ok(e.finish()?)
    };
    let ppi = num(o, "ppi", 300.0).max(1.0);
    let marks = o["cropMarks"].as_bool().unwrap_or(false);
    let bleed = num(o, "bleedMm", 0.0).max(0.0) * 72.0 / 25.4;
    let m = if marks { 27.0 } else { 0.0 };
    let n = list.len();
    let kids: Vec<String> = (0..n).map(|i| format!("{} 0 R", 3 + i * 4)).collect();
    put(&mut out, &mut offs, 1, "<< /Type /Catalog /Pages 2 0 R >>", None);
    put(&mut out, &mut offs, 2, &format!("<< /Type /Pages /Kids [{}] /Count {n} >>", kids.join(" ")), None);
    for (i, p) in list.into_iter().enumerate() {
        let at = 3 + i * 4;
        let (w, h) = (p.w as f64 * 72.0 / ppi, p.h as f64 * 72.0 / ppi);
        let (pw, ph) = (w + 2.0 * m, h + 2.0 * m);
        // het beeld loopt tot de rand van de afloop; gesneden wordt daarbinnen
        let b = bleed.min(w / 4.0).min(h / 4.0);
        let (x0, y0, x1, y1) = (m + b, m + b, m + w - b, m + h - b);
        put(&mut out, &mut offs, at, &format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {pw:.3} {ph:.3}] /BleedBox [{m:.3} {m:.3} {:.3} {:.3}] /TrimBox [{x0:.3} {y0:.3} {x1:.3} {y1:.3}] /Resources << /XObject << /Im0 {} 0 R >> >> /Contents {} 0 R >>", m + w, m + h, at + 2, at + 1), None);
        let ch = p.img.layout().channels();
        let mut c = format!("q {w:.3} 0 0 {h:.3} {m:.3} {m:.3} cm /Im0 Do Q\n");
        if marks {
            c += &format!("q 0.25 w {}\n", if ch == 4 { "1 1 1 1 K" } else { "0 G" });
            for x in [x0, x1] {
                c += &format!("{x:.3} {:.3} m {x:.3} 3 l S {x:.3} {:.3} m {x:.3} {:.3} l S\n", m - 4.0, m + h + 4.0, ph - 3.0);
            }
            for y in [y0, y1] {
                c += &format!("{:.3} {y:.3} m 3 {y:.3} l S {:.3} {y:.3} m {:.3} {y:.3} l S\n", m - 4.0, m + w + 4.0, pw - 3.0);
            }
            c += "Q\n";
        }
        let z = zip(c.as_bytes())?;
        put(&mut out, &mut offs, at + 1, &format!("<< /Length {} /Filter /FlateDecode >>", z.len()), Some(&z));
        // kwaliteit 100 = zonder verlies, anders JPEG in de PDF
        let (data, filter) = if q >= 100 {
            (zip(p.img.data())?, "/FlateDecode".to_string())
        } else {
            let e = ic::EncodeOptions { jpeg_quality: q, jpeg_chroma_subsampling: false, embed_icc: false, embed_metadata: false, ..Default::default() };
            let j = ic::encode(&p.img, Format::Jpeg, &e).map_err(|e| anyhow!("PDF: {e}"))?;
            // CMYK in een JPEG staat volgens Adobe omgekeerd
            (j, format!("/DCTDecode{}", if ch == 4 { " /Decode [1 0 1 0 1 0 1 0]" } else { "" }))
        };
        let dev = ["/DeviceGray", "/DeviceGray", "/DeviceRGB", "/DeviceRGB", "/DeviceCMYK"][ch];
        let cs = if p.img.icc.is_some() { format!("[/ICCBased {} 0 R]", at + 3) } else { dev.to_string() };
        put(&mut out, &mut offs, at + 2, &format!("<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace {cs} /BitsPerComponent 8 /Filter {filter} /Length {} >>", p.w, p.h, data.len()), Some(&data));
        let icc = zip(p.img.icc.as_deref().unwrap_or(b""))?;
        put(&mut out, &mut offs, at + 3, &format!("<< /N {ch} /Alternate {dev} /Filter /FlateDecode /Length {} >>", icc.len()), Some(&icc));
    }
    let xref = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", offs.len() + 1).as_bytes());
    for o in &offs {
        out.extend_from_slice(format!("{o:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", offs.len() + 1).as_bytes());
    Ok(out)
}

/// Bladzijden die nog aan een PDF of TIFF toegevoegd worden.
static PAGES: std::sync::Mutex<Vec<Page>> = std::sync::Mutex::new(Vec::new());

/// Schrijft het bestand. Met `more: true` wacht de pagina op de volgende (PDF of TIFF met meer pagina's).
pub fn encode(o: &Value, px: Px) -> Result<(EncodeInfo, Value)> {
    let path = o["path"].as_str().ok_or_else(|| anyhow!("pad ontbreekt"))?.to_string();
    let (w, h) = (o["width"].as_u64().unwrap_or(0) as usize, o["height"].as_u64().unwrap_or(0) as usize);
    if w == 0 || h == 0 || px.len() != w * h {
        bail!("pixelaantal klopt niet");
    }
    let fmt = o["format"].as_str().unwrap_or("");
    let model = o["colorMode"].as_str().unwrap_or("rgb");
    if (model == "cmyk" || model == "lab") && matches!(fmt, "png" | "webp" | "avif" | "gif") || model == "lab" && fmt != "tiff" || model == "gray" && fmt == "webp" {
        bail!("{} kan geen {} bewaren. Kies {}.", fmt.to_uppercase(), if model == "gray" { "grijswaarden".to_string() } else { model.to_uppercase() }, if model == "lab" { "TIFF" } else { "TIFF, JPEG of PDF" });
    }
    let mut warnings = Vec::new();
    let (page, inks) = prepare(o, w, h, px, &mut warnings)?;
    let depth = if page.img.sample_type() == SampleType::U16 { 16 } else { 8 };
    let extra = json!({"inkMax": inks.map(|i| i.0), "inkMean": inks.map(|i| i.1)});
    // Een los bestand blijft van de wachtende bladzijden af, anders verliest een lopende reeks haar pagina's.
    let list = if o["paged"].as_bool() == Some(true) {
        let mut slot = PAGES.lock().map_err(|_| anyhow!("exporteren bezet"))?;
        if o["first"].as_bool() == Some(true) {
            slot.clear();
        }
        slot.push(page);
        if o["more"].as_bool() == Some(true) {
            return Ok((EncodeInfo { path, bytes: 0, bit_depth: depth, warnings }, extra));
        }
        std::mem::take(&mut *slot)
    } else {
        vec![page]
    };
    let q = o["quality"].as_u64().unwrap_or(92).clamp(1, 100) as u8;
    let bytes = match fmt {
        "pdf" => {
            pdf_file(o, list, q)?
        }
        "tiff" if list.len() > 1 => tiff_pages(list)?,
        "avif" => ic::encode_avif_with_speed(&list[0].img, q, 7).map_err(|e| anyhow!("AVIF: {e}"))?,
        _ => {
            let f = match fmt {
                "jpeg" => Format::Jpeg,
                "png" => Format::Png,
                "tiff" => Format::Tiff,
                "gif" => Format::Gif,
                _ => bail!("onbekend exportformaat {fmt}"),
            };
            let e = ic::EncodeOptions { jpeg_quality: q, jpeg_chroma_subsampling: q < 90, tiff_compression: ic::TiffCompression::Lzw, ..Default::default() };
            ic::encode(&list[0].img, f, &e).map_err(|e| anyhow!("{}: {e}", fmt.to_uppercase()))?
        }
    };
    let tmp = format!("{path}.yelu-tmp");
    std::fs::write(&tmp, &bytes).with_context(|| format!("kan niet schrijven naar {path}"))?;
    std::fs::rename(&tmp, &path).with_context(|| format!("kan {path} niet vervangen"))?;
    Ok((EncodeInfo { path, bytes: bytes.len() as u64, bit_depth: depth, warnings }, extra))
}

/// Een TIFF met meerdere pagina's (LZW, elk met zijn profiel).
fn tiff_pages(list: Vec<Page>) -> Result<Vec<u8>> {
    use tiff::encoder::{colortype as ct, Compression, TiffEncoder};
    let mut out = std::io::Cursor::new(Vec::new());
    let mut enc = TiffEncoder::new(&mut out)?.with_compression(Compression::Lzw);
    for p in &list {
        let (w, h) = (p.w as u32, p.h as u32);
        let icc = p.img.icc.as_deref();
        let dpi = p.img.meta.dpi.map(|d| d.0);
        macro_rules! page {
            ($t:ty, $d:expr) => {{
                let mut im = enc.new_image::<$t>(w, h)?;
                if let Some(b) = icc {
                    im.encoder().write_tag(tiff::tags::Tag::IccProfile, b)?;
                }
                if let Some(d) = dpi {
                    im.resolution(tiff::tags::ResolutionUnit::Inch, tiff::encoder::Rational { n: (d * 100.0) as u32, d: 100 });
                }
                im.write_data($d)?;
            }};
        }
        match (p.img.layout(), p.img.to_u16_samples()) {
            (ChannelLayout::Cmyk, Some(v)) => page!(ct::CMYK16, &v),
            (ChannelLayout::Cmyk, None) => page!(ct::CMYK8, p.img.data()),
            (ChannelLayout::Gray, Some(v)) => page!(ct::Gray16, &v),
            (ChannelLayout::Gray, None) => page!(ct::Gray8, p.img.data()),
            (ChannelLayout::Rgba, Some(v)) => page!(ct::RGBA16, &v),
            (ChannelLayout::Rgba, None) => page!(ct::RGBA8, p.img.data()),
            (ChannelLayout::Rgb, Some(v)) => page!(ct::RGB16, &v),
            (ChannelLayout::Rgb, None) => page!(ct::RGB8, p.img.data()),
            _ => bail!("deze kleurmodus kan niet in een TIFF met meerdere pagina's"),
        }
    }
    drop(enc);
    Ok(out.into_inner())
}

/// Tabellen om in de app per inkt te werken: RGB van de werkruimte → CMYK (n³ × 4) en terug (m⁴ × 3).
pub fn cmyk_tables(space: Space, icc: &[u8], n: usize, m: usize) -> Result<Vec<f32>> {
    let to = Profile::new_icc(icc)?;
    if to.color_space() != ColorSpaceSignature::CmykData {
        bail!("dit is geen CMYK-profiel");
    }
    let q = |i: usize, n: usize| i as f32 / (n - 1) as f32;
    let mut px = Vec::with_capacity(n * n * n);
    for b in 0..n {
        for g in 0..n {
            for r in 0..n {
                px.push([q(r, n), q(g, n), q(b, n), 1.0]);
            }
        }
    }
    let mut out = separate(&px, space, "cmyk", Some(icc), false, true)?;
    let t: Tf<[u16; 4], [f32; 3]> = Transform::new_flags_context(GlobalContext::new(), &to, PixelFormat::CMYK_16, &color::profile(space)?, PixelFormat::RGB_FLT, Intent::RelativeColorimetric, Flags::BLACKPOINT_COMPENSATION | Flags::NO_CACHE)?;
    let u = |i: usize| (q(i, m) * 65535.0 + 0.5) as u16;
    let mut inks = Vec::with_capacity(m * m * m * m);
    for k in 0..m {
        for y in 0..m {
            for mg in 0..m {
                for c in 0..m {
                    inks.push([u(c), u(mg), u(y), u(k)]);
                }
            }
        }
    }
    let mut rgb = vec![[0f32; 3]; inks.len()];
    t.transform_pixels(&inks, &mut rgb);
    out.extend(rgb.iter().flatten());
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir() -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("yelu-formats-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    fn beeld(w: usize, h: usize) -> Px {
        (0..w * h).map(|i| if (i % w) < w / 2 { [0.8, 0.2, 0.1, 1.0] } else { [0.5, 0.5, 0.5, 1.0] }).collect()
    }
    fn rond(format: &str, mode: &str, depth: u32, eps: f32) -> Raster {
        let p = dir().join(format!("{format}-{mode}-{depth}.bin"));
        let (w, h) = (64, 32);
        let o = json!({"path": p.to_str().unwrap(), "format": format, "colorMode": mode, "width": w, "height": h, "bitDepth": depth, "quality": 100, "sourceSpace": "adobergb", "targetSpace": "adobergb", "ppi": 300, "first": true});
        let (info, extra) = encode(&o, beeld(w, h)).unwrap_or_else(|e| panic!("{format} {mode}: {e}"));
        assert!(info.bytes > 50);
        if mode == "cmyk" {
            let m = extra["inkMax"].as_f64().unwrap();
            assert!(m > 80.0 && m < 400.0, "{m}");
        }
        let r = decode(&p, "adobergb", Space::AdobeRgb, Pick { dpi: 300.0, ..Default::default() }).unwrap_or_else(|e| panic!("{format} {mode} lezen: {e}"));
        assert_eq!((r.w, r.h), (w, h), "{format} {mode}");
        let g = r.px[16 * w + 48];
        for c in &g[..3] {
            assert!((c - 0.5).abs() < eps, "{format} {mode}: grijs werd {g:?}");
        }
        if mode != "gray" {
            let c = r.px[16 * w + 10];
            assert!((c[0] - 0.8).abs() < eps && (c[1] - 0.2).abs() < eps * 2.0, "{format} {mode}: rood werd {c:?}");
        }
        r
    }

    #[test]
    fn cmyk_grijs_en_lab_komen_terug() {
        for f in ["tiff", "jpeg"] {
            assert!(rond(f, "cmyk", 8, 0.04).info.embedded_profile.is_some());
            rond(f, "gray", 8, 0.02);
        }
        rond("tiff", "cmyk", 16, 0.03);
        rond("tiff", "gray", 16, 0.005);
        rond("png", "gray", 16, 0.005);
        rond("tiff", "lab", 16, 0.01);
    }

    /// Een drukke foto op gewone kwaliteit, niet alleen vlakken op 100.
    #[test]
    fn cmyk_jpeg_van_een_foto() {
        let (w, h) = (200usize, 120usize);
        let px: Vec<[f32; 4]> = (0..w * h).map(|i| { let (x, y) = (i % w, i / w); let v = if x < 100 { 0.15 } else { 0.6 }; let t = ((x * 7 + y * 13) % 11) as f32 / 110.0; [v + t, v, v - t * 0.5, 1.0] }).collect();
        for q in [60, 85, 95, 100] {
            let p = dir().join(format!("foto{q}.jpg"));
            let o = json!({"path": p.to_str().unwrap(), "format": "jpeg", "colorMode": "cmyk", "width": w, "height": h, "bitDepth": 8, "quality": q, "sourceSpace": "adobergb", "targetSpace": "srgb", "ppi": 300, "first": true});
            encode(&o, px.clone()).unwrap();
            assert!(wants(&p));
            let r = decode(&p, "adobergb", Space::AdobeRgb, Pick::default()).unwrap();
            for x in [50usize, 150] {
                let gem = |a: &[[f32; 4]]| (0..11).map(|k| a[60 * w + x + k][1]).sum::<f32>() / 11.0;
                assert!((gem(&r.px) - gem(&px)).abs() < 0.05, "kwaliteit {q}: {} werd {}", gem(&px), gem(&r.px));
            }
        }
    }

    #[test]
    fn avif_gif_en_pdf() {
        rond("avif", "rgb", 16, 0.03);
        rond("gif", "rgb", 8, 0.04);
        rond("pdf", "rgb", 8, 0.03);
        rond("pdf", "cmyk", 8, 0.06);
        rond("pdf", "gray", 8, 0.03);
    }

    #[test]
    fn meer_paginas() {
        for f in ["tiff", "pdf"] {
            let p = dir().join(format!("meer.{f}"));
            let base = json!({"path": p.to_str().unwrap(), "format": f, "bitDepth": 8, "sourceSpace": "srgb", "targetSpace": "srgb", "ppi": 72, "paged": true});
            for (i, (w, h)) in [(40, 30), (20, 50), (33, 33)].into_iter().enumerate() {
                let mut o = base.clone();
                o["width"] = json!(w);
                o["height"] = json!(h);
                o["first"] = json!(i == 0);
                o["more"] = json!(i < 2);
                encode(&o, beeld(w, h)).unwrap();
                // een los bestand tussendoor mag de reeks niet storen
                let los = json!({"path": dir().join("los.png").to_str().unwrap(), "format": "png", "width": 8, "height": 8, "bitDepth": 8, "sourceSpace": "srgb", "targetSpace": "srgb"});
                encode(&los, beeld(8, 8)).unwrap();
            }
            let v = pages(&p).unwrap();
            assert_eq!(v["pages"].as_array().unwrap().len(), 3, "{v}");
            let r = decode(&p, "auto", Space::Srgb, Pick { page: Some(1), dpi: 72.0, scale: 0.0 }).unwrap();
            assert_eq!((r.w, r.h), (20, 50), "{f}");
        }
    }

    #[test]
    fn svg_op_maat() {
        let p = dir().join("a.svg");
        std::fs::write(&p, r##"<svg xmlns="http://www.w3.org/2000/svg" width="50" height="40"><rect width="25" height="40" fill="#ff0000"/></svg>"##).unwrap();
        assert!(wants(&p));
        assert_eq!(pages(&p).unwrap()["pages"][0], json!([50, 40]));
        let r = decode(&p, "auto", Space::Srgb, Pick { scale: 3.0, ..Default::default() }).unwrap();
        assert_eq!((r.w, r.h), (150, 120));
        assert!(r.px[60 * 150 + 20][0] > 0.99 && r.px[60 * 150 + 20][1] < 0.01, "{:?}", r.px[60 * 150 + 20]);
        assert_eq!(r.px[60 * 150 + 120][3], 0.0);
    }

    #[test]
    fn inkttabellen_heen_en_terug() {
        let (n, m) = (9, 9);
        let t = cmyk_tables(Space::Srgb, crate::proof::BUILTIN_CMYK, n, m).unwrap();
        assert_eq!(t.len(), n * n * n * 4 + m * m * m * m * 3);
        // wit heeft geen inkt, en geen inkt is wit
        assert!(t[(n * n * n - 1) * 4..n * n * n * 4].iter().all(|v| *v < 0.01));
        assert!(t[n * n * n * 4..n * n * n * 4 + 3].iter().all(|v| *v > 0.98));
    }
}
