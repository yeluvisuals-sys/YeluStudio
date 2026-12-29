//! Openen en exporteren van JPEG, PNG, TIFF en WebP, altijd via 32-bit float.

use crate::color::{self, Space};
use anyhow::{anyhow, bail, Context, Result};
use image::{DynamicImage, ImageDecoder, ImageEncoder, ImageReader};
use lcms2::Profile;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DecodeInfo {
    pub width: u32,
    pub height: u32,
    pub format: String,
    pub source_bit_depth: u32,
    pub source_float: bool,
    pub has_alpha: bool,
    pub embedded_profile: Option<String>,
    pub matched_space: Option<&'static str>,
    pub space: &'static str,
    pub converted: bool,
}

pub struct Decoded {
    pub info: DecodeInfo,
    pub pixels: Vec<[f32; 4]>,
}

/// `target`: "auto" (ingesloten werkruimte behouden indien herkend, anders omzetten naar `fallback`)
/// of een vaste werkruimte waarnaar altijd wordt omgezet.
pub fn decode(path: &Path, target: &str, fallback: Space) -> Result<Decoded> {
    let (info, px) = decode_inner(path, target, fallback, false)?;
    match px {
        Px::F32(pixels) => Ok(Decoded { info, pixels }),
        Px::F16(_) => unreachable!(),
    }
}

/// Zoals `decode`, maar meteen als half floats (RGBA, little-endian) voor de interface. Een 8-bit
/// foto zonder kleuromzetting (de gewone JPG) gaat rechtstreeks van 8 bit naar half float, zonder
/// tussenbuffers van 32 bit: dat scheelt bij 33 MP ongeveer een gigabyte aan kopieën.
pub fn decode_f16(path: &Path, target: &str, fallback: Space) -> Result<(DecodeInfo, Vec<u8>)> {
    let (info, px) = decode_inner(path, target, fallback, true)?;
    Ok(match px {
        Px::F16(b) => (info, b),
        Px::F32(p) => (info, f32_to_f16_bytes(&p)),
    })
}

enum Px {
    F32(Vec<[f32; 4]>),
    F16(Vec<u8>),
}

/// RGBA f32 naar half-float-bytes, verdeeld over alle kernen.
pub fn f32_to_f16_bytes(px: &[[f32; 4]]) -> Vec<u8> {
    use rayon::prelude::*;
    let mut out = vec![0u8; px.len() * 8];
    out.par_chunks_mut(8 * 4096).zip(px.par_chunks(4096)).for_each(|(o, p)| {
        for (dst, src) in o.chunks_exact_mut(8).zip(p) {
            for c in 0..4 {
                dst[c * 2..c * 2 + 2].copy_from_slice(&half::f16::from_f32(src[c]).to_le_bytes());
            }
        }
    });
    out
}

fn decode_inner(path: &Path, target: &str, fallback: Space, want_f16: bool) -> Result<(DecodeInfo, Px)> {
    let reader = ImageReader::open(path)
        .with_context(|| format!("kan {} niet openen", path.display()))?
        .with_guessed_format()?;
    let format = reader
        .format()
        .map(|f| format!("{f:?}").to_lowercase())
        .ok_or_else(|| anyhow!("onbekend bestandsformaat"))?;
    let mut decoder = reader.into_decoder()?;
    let mut icc = decoder.icc_profile().ok().flatten();
    if icc.is_none() && format == "tiff" {
        // De image-bibliotheek geeft bij sommige 16-bit TIFF's het profiel niet door: rechtstreeks lezen.
        icc = tiff_icc(path);
    }
    let color_type = decoder.color_type();
    // telefoons bewaren een staande foto liggend, met de draairichting erbij: meteen rechtop zetten
    let orientation = decoder.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut img = DynamicImage::from_decoder(decoder)?;
    img.apply_orientation(orientation);
    let (width, height) = (img.width(), img.height());
    let source_bit_depth = (color_type.bits_per_pixel() / color_type.channel_count() as u16) as u32;
    let source_float = matches!(color_type, image::ColorType::Rgb32F | image::ColorType::Rgba32F);
    let has_alpha = color_type.has_alpha();

    let embedded = icc.as_deref().and_then(|b| Profile::new_icc(b).ok());
    // Grijswaarden- of CMYK-profielen horen niet bij RGB-pixels: dan negeren we ze.
    let embedded = embedded.filter(|p| p.color_space() == lcms2::ColorSpaceSignature::RgbData);
    let embedded_name = embedded.as_ref().map(color::describe);
    let matched = embedded.as_ref().and_then(color::match_space);
    let source_profile = match &embedded {
        Some(p) => Profile::new_icc(&p.icc()?)?,
        None => color::profile(Space::Srgb)?, // geen profiel: sRGB aannemen
    };
    let source_space = match (&embedded, matched) {
        (None, _) => Some(Space::Srgb),
        (Some(_), m) => m,
    };
    let dest = if target == "auto" {
        source_space.unwrap_or(fallback)
    } else {
        Space::parse(target)?
    };
    let converted = source_space != Some(dest);
    let eight = matches!(color_type, image::ColorType::Rgb8 | image::ColorType::Rgba8 | image::ColorType::L8 | image::ColorType::La8);
    let px = if want_f16 && !converted && eight {
        use rayon::prelude::*;
        let lut: Vec<[u8; 2]> = (0..256).map(|v| half::f16::from_f32(v as f32 / 255.0).to_le_bytes()).collect();
        let rgba = img.into_rgba8().into_raw();
        let mut out = vec![0u8; rgba.len() * 2];
        out.par_chunks_mut(2 * 65536).zip(rgba.par_chunks(65536)).for_each(|(o, i)| {
            for (d, &v) in o.chunks_exact_mut(2).zip(i) {
                d.copy_from_slice(&lut[v as usize]);
            }
        });
        Px::F16(out)
    } else {
        let rgba = img.into_rgba32f();
        let mut pixels: Vec<[f32; 4]> = rgba.into_raw().chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect();
        if converted {
            let t = color::transform(&source_profile, &color::profile(dest)?)?;
            color::apply(&t, &mut pixels);
        }
        Px::F32(pixels)
    };
    Ok((
        DecodeInfo {
            width,
            height,
            format,
            source_bit_depth,
            source_float,
            has_alpha,
            embedded_profile: embedded_name,
            matched_space: matched.map(|s| s.id()),
            space: dest.id(),
            converted,
        },
        px,
    ))
}

fn tiff_icc(path: &Path) -> Option<Vec<u8>> {
    let r = std::io::BufReader::new(File::open(path).ok()?);
    let mut d = tiff::decoder::Decoder::new(r).ok()?;
    d.get_tag_u8_vec(tiff::tags::Tag::IccProfile).ok()
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EncodeOptions {
    pub path: String,
    pub format: String, // jpeg | png | tiff | webp
    pub width: u32,
    pub height: u32,
    #[serde(default = "default_depth")]
    pub bit_depth: u32, // 8 | 16 | 32
    #[serde(default = "default_quality")]
    pub quality: u32, // 1..100
    pub source_space: String,
    pub target_space: String,
    #[serde(default = "yes")]
    pub embed_icc: bool,
    #[serde(default)]
    pub lossless: bool,
    /// Bronbestand waarvan de EXIF-gegevens (camera, lens, belichting, datum) meegaan.
    #[serde(default)]
    pub exif_from: Option<String>,
    /// GPS-locatie meenemen (standaard niet, voor privacy).
    #[serde(default)]
    pub keep_gps: bool,
    /// Resolutie voor afdrukken (pixels per inch); 0 = niet in het bestand zetten.
    #[serde(default)]
    pub ppi: f32,
    /// Achtergrond voor formaten zonder transparantie (JPEG), in de doelruimte.
    #[serde(default = "white")]
    pub matte: [f32; 3],
}
fn default_depth() -> u32 {
    8
}
fn default_quality() -> u32 {
    92
}
fn yes() -> bool {
    true
}
fn white() -> [f32; 3] {
    [1.0, 1.0, 1.0]
}

/// PNG met 16 bit en het profiel van de werkruimte, in het geheugen.
pub fn png16(space: Space, w: usize, h: usize, px: &[[f32; 4]]) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let mut enc = image::codecs::png::PngEncoder::new(&mut out);
    let _ = enc.set_icc_profile(color::icc_bytes(space)?);
    enc.write_image(&to_u16_bytes(px, true), w as u32, h as u32, image::ExtendedColorType::Rgba16)?;
    Ok(out)
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EncodeInfo {
    pub path: String,
    pub bytes: u64,
    pub bit_depth: u32,
    pub warnings: Vec<String>,
}

pub fn encode(opts: &EncodeOptions, mut pixels: Vec<[f32; 4]>) -> Result<EncodeInfo> {
    let (w, h) = (opts.width, opts.height);
    if pixels.len() != (w as usize) * (h as usize) {
        bail!("pixelaantal klopt niet");
    }
    let mut warnings = Vec::new();
    let src = Space::parse(&opts.source_space)?;
    let dst = Space::parse(&opts.target_space)?;
    if src != dst {
        let t = color::transform(&color::profile(src)?, &color::profile(dst)?)?;
        color::apply(&t, &mut pixels);
    }
    let icc = color::icc_bytes(dst)?;
    let fmt = opts.format.as_str();
    let depth = match fmt {
        "jpeg" | "webp" => 8,
        "png" => opts.bit_depth.min(16).max(8),
        "tiff" => match opts.bit_depth {
            32 => 32,
            16 => 16,
            _ => 8,
        },
        _ => bail!("onbekend exportformaat {fmt}"),
    };
    if depth < opts.bit_depth {
        warnings.push(format!(
            "{} ondersteunt maximaal {depth}-bit; het bestand is als {depth}-bit opgeslagen.",
            fmt.to_uppercase()
        ));
    }
    if depth != 32 {
        let over = pixels.iter().any(|p| p[0] > 1.0 || p[1] > 1.0 || p[2] > 1.0 || p[0] < 0.0 || p[1] < 0.0 || p[2] < 0.0);
        if over {
            warnings.push("Sommige kleuren lagen buiten het bereik van het doelformaat en zijn afgekapt.".into());
        }
    }
    let opaque = pixels.iter().all(|p| p[3] >= 0.9999);
    if fmt == "jpeg" {
        if !opaque {
            warnings.push("JPEG kent geen transparantie: transparante delen zijn op wit gezet.".into());
        }
        for p in pixels.iter_mut() {
            let a = p[3].clamp(0.0, 1.0);
            for i in 0..3 {
                p[i] = p[i] * a + opts.matte[i] * (1.0 - a);
            }
            p[3] = 1.0;
        }
    }
    let keep_alpha = !opaque && fmt != "jpeg";

    let exif = opts.exif_from.as_deref().and_then(|p| crate::exifcopy::tiff_block(p, opts.keep_gps));
    let tmp = format!("{}.yelu-tmp", opts.path);
    {
        let file = File::create(&tmp).with_context(|| format!("kan niet schrijven naar {}", opts.path))?;
        let mut out = BufWriter::new(file);
        match (fmt, depth) {
            ("jpeg", _) => {
                if w > 65535 || h > 65535 {
                    bail!("JPEG ondersteunt maximaal 65535 pixels per zijde");
                }
                let rgb = to_u8(&pixels, false);
                let mut enc = jpeg_encoder::Encoder::new(&mut out, opts.quality.clamp(1, 100) as u8);
                if opts.ppi >= 1.0 {
                    let v = opts.ppi.round().min(65535.0) as u16;
                    enc.set_density(jpeg_encoder::PixelDensity { density: (v, v), unit: jpeg_encoder::PixelDensityUnit::Inches });
                }
                if let Some(x) = &exif {
                    let mut seg = b"Exif\0\0".to_vec();
                    seg.extend_from_slice(x);
                    enc.add_app_segment(1, seg).map_err(|e| anyhow!("{e}"))?;
                }
                if opts.embed_icc {
                    enc.add_icc_profile(&icc).map_err(|e| anyhow!("{e}"))?;
                }
                enc.encode(&rgb, w as u16, h as u16, jpeg_encoder::ColorType::Rgb)
                    .map_err(|e| anyhow!("JPEG: {e}"))?;
            }
            ("webp", _) => {
                if w > 16383 || h > 16383 {
                    bail!("WebP ondersteunt maximaal 16383 pixels per zijde");
                }
                let data = to_u8(&pixels, keep_alpha);
                let enc = if keep_alpha {
                    webp::Encoder::from_rgba(&data, w, h)
                } else {
                    webp::Encoder::from_rgb(&data, w, h)
                };
                let mem = if opts.lossless { enc.encode_lossless() } else { enc.encode(opts.quality.clamp(1, 100) as f32) };
                let bytes = if opts.embed_icc || exif.is_some() { webp_with_icc(&mem, if opts.embed_icc { &icc } else { &[] }, exif.as_deref(), w, h, keep_alpha)? } else { mem.to_vec() };
                out.write_all(&bytes)?;
            }
            ("png", 8) => {
                let mut enc = image::codecs::png::PngEncoder::new(&mut out);
                if opts.embed_icc {
                    let _ = enc.set_icc_profile(icc.clone());
                }
                if let Some(x) = &exif {
                    let _ = enc.set_exif_metadata(x.clone());
                }
                let data = to_u8(&pixels, keep_alpha);
                let ct = if keep_alpha { image::ExtendedColorType::Rgba8 } else { image::ExtendedColorType::Rgb8 };
                enc.write_image(&data, w, h, ct)?;
            }
            ("png", _) => {
                let mut enc = image::codecs::png::PngEncoder::new(&mut out);
                if opts.embed_icc {
                    let _ = enc.set_icc_profile(icc.clone());
                }
                if let Some(x) = &exif {
                    let _ = enc.set_exif_metadata(x.clone());
                }
                let data = to_u16_bytes(&pixels, keep_alpha);
                let ct = if keep_alpha { image::ExtendedColorType::Rgba16 } else { image::ExtendedColorType::Rgb16 };
                enc.write_image(&data, w, h, ct)?;
            }
            ("tiff", d) => {
                let mut enc = image::codecs::tiff::TiffEncoder::new(&mut out);
                if opts.embed_icc {
                    let _ = enc.set_icc_profile(icc.clone());
                }
                match d {
                    8 => {
                        let data = to_u8(&pixels, keep_alpha);
                        let ct = if keep_alpha { image::ExtendedColorType::Rgba8 } else { image::ExtendedColorType::Rgb8 };
                        enc.write_image(&data, w, h, ct)?;
                    }
                    16 => {
                        let data = to_u16_bytes(&pixels, keep_alpha);
                        let ct = if keep_alpha { image::ExtendedColorType::Rgba16 } else { image::ExtendedColorType::Rgb16 };
                        enc.write_image(&data, w, h, ct)?;
                    }
                    _ => {
                        let ch = if keep_alpha { 4 } else { 3 };
                        let mut data = Vec::with_capacity(pixels.len() * ch * 4);
                        for p in &pixels {
                            for v in &p[..ch] {
                                data.extend_from_slice(&v.to_ne_bytes());
                            }
                        }
                        let ct = if keep_alpha { image::ExtendedColorType::Rgba32F } else { image::ExtendedColorType::Rgb32F };
                        enc.write_image(&data, w, h, ct)?;
                    }
                }
            }
            _ => unreachable!(),
        }
        out.flush()?;
    }
    if opts.ppi >= 1.0 {
        write_ppi(&tmp, fmt, opts.ppi)?;
    }
    std::fs::rename(&tmp, &opts.path).with_context(|| format!("kan {} niet vervangen", opts.path))?;
    let bytes = std::fs::metadata(&opts.path)?.len();
    Ok(EncodeInfo { path: opts.path.clone(), bytes, bit_depth: depth, warnings })
}

/// Zet de resolutie in een pas geschreven PNG (pHYs-blok) of TIFF (X/YResolution).
fn write_ppi(path: &str, fmt: &str, ppi: f32) -> Result<()> {
    if fmt != "png" && fmt != "tiff" {
        return Ok(());
    }
    let mut b = std::fs::read(path)?;
    if fmt == "png" {
        // meteen na de kop: 8 bytes handtekening + IHDR (25 bytes)
        if b.len() < 33 || &b[12..16] != b"IHDR" {
            return Ok(());
        }
        let ppm = (ppi / 0.0254).round() as u32;
        let mut body = b"pHYs".to_vec();
        body.extend_from_slice(&ppm.to_be_bytes());
        body.extend_from_slice(&ppm.to_be_bytes());
        body.push(1);
        let mut crc = flate2::Crc::new();
        crc.update(&body);
        let mut chunk = 9u32.to_be_bytes().to_vec();
        chunk.extend_from_slice(&body);
        chunk.extend_from_slice(&crc.sum().to_be_bytes());
        b.splice(33..33, chunk);
    } else {
        // klassieke TIFF in de volgorde van deze computer (little-endian)
        if b.len() < 8 || &b[..4] != b"II*\0" {
            return Ok(());
        }
        let u32at = |b: &[u8], o: usize| u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as usize;
        let ifd = u32at(&b, 4);
        if ifd + 2 > b.len() {
            return Ok(());
        }
        let n = u16::from_le_bytes([b[ifd], b[ifd + 1]]) as usize;
        for i in 0..n {
            let e = ifd + 2 + i * 12;
            if e + 12 > b.len() {
                break;
            }
            match u16::from_le_bytes([b[e], b[e + 1]]) {
                282 | 283 => {
                    let o = u32at(&b, e + 8);
                    if o + 8 <= b.len() {
                        b[o..o + 4].copy_from_slice(&((ppi * 100.0).round() as u32).to_le_bytes());
                        b[o + 4..o + 8].copy_from_slice(&100u32.to_le_bytes());
                    }
                }
                296 => b[e + 8..e + 10].copy_from_slice(&2u16.to_le_bytes()),
                _ => {}
            }
        }
    }
    std::fs::write(path, b)?;
    Ok(())
}

fn q8(v: f32) -> u8 {
    (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
}
fn q16(v: f32) -> u16 {
    (v.clamp(0.0, 1.0) * 65535.0 + 0.5) as u16
}

fn to_u8(px: &[[f32; 4]], alpha: bool) -> Vec<u8> {
    let ch = if alpha { 4 } else { 3 };
    let mut out = Vec::with_capacity(px.len() * ch);
    for p in px {
        for v in &p[..ch] {
            out.push(q8(*v));
        }
    }
    out
}

/// De encoders verwachten 16-bit waarden in de native byte-volgorde.
fn to_u16_bytes(px: &[[f32; 4]], alpha: bool) -> Vec<u8> {
    let ch = if alpha { 4 } else { 3 };
    let mut out = Vec::with_capacity(px.len() * ch * 2);
    for p in px {
        for v in &p[..ch] {
            let q = q16(*v);
            out.extend_from_slice(&q.to_ne_bytes());
        }
    }
    out
}

/// Zet een eenvoudig WebP-bestand om naar het uitgebreide formaat (VP8X) met een ICCP-blok.
fn webp_with_icc(simple: &[u8], icc: &[u8], exif: Option<&[u8]>, w: u32, h: u32, alpha: bool) -> Result<Vec<u8>> {
    if simple.len() < 12 || &simple[0..4] != b"RIFF" || &simple[8..12] != b"WEBP" {
        bail!("ongeldige WebP-uitvoer");
    }
    let body = &simple[12..];
    if body.starts_with(b"VP8X") {
        return Ok(simple.to_vec()); // al uitgebreid; profiel niet toegevoegd
    }
    let mut chunks = Vec::new();
    // VP8X
    let mut flags: u8 = if icc.is_empty() { 0 } else { 0x20 }; // ICC
    if exif.is_some() {
        flags |= 0x08;
    }
    if alpha {
        flags |= 0x10;
    }
    chunks.extend_from_slice(b"VP8X");
    chunks.extend_from_slice(&10u32.to_le_bytes());
    chunks.extend_from_slice(&[flags, 0, 0, 0]);
    chunks.extend_from_slice(&(w - 1).to_le_bytes()[..3]);
    chunks.extend_from_slice(&(h - 1).to_le_bytes()[..3]);
    // ICCP
    if !icc.is_empty() {
        chunks.extend_from_slice(b"ICCP");
        chunks.extend_from_slice(&(icc.len() as u32).to_le_bytes());
        chunks.extend_from_slice(icc);
        if icc.len() % 2 == 1 {
            chunks.push(0);
        }
    }
    chunks.extend_from_slice(body);
    if let Some(x) = exif {
        chunks.extend_from_slice(b"EXIF");
        chunks.extend_from_slice(&(x.len() as u32).to_le_bytes());
        chunks.extend_from_slice(x);
        if x.len() % 2 == 1 {
            chunks.push(0);
        }
    }
    let mut out = Vec::with_capacity(chunks.len() + 12);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&((chunks.len() + 4) as u32).to_le_bytes());
    out.extend_from_slice(b"WEBP");
    out.extend_from_slice(&chunks);
    Ok(out)
}


#[cfg(test)]
mod tests {
    use super::*;

    fn gradient(w: u32, h: u32) -> Vec<[f32; 4]> {
        (0..h)
            .flat_map(|y| (0..w).map(move |x| [x as f32 / (w - 1) as f32, y as f32 / (h - 1) as f32, 0.25, 1.0]))
            .collect()
    }

    fn opts(path: &str, format: &str, depth: u32, space: &str) -> EncodeOptions {
        EncodeOptions {
            path: path.into(),
            format: format.into(),
            width: 64,
            height: 32,
            bit_depth: depth,
            quality: 95,
            source_space: "adobergb".into(),
            target_space: space.into(),
            embed_icc: true,
            lossless: false,
            exif_from: None,
            keep_gps: false,
            ppi: 0.0,
            matte: [1.0; 3],
        }
    }

    #[test]
    fn roundtrip_all_formats_keep_profile_and_values() {
        let dir = std::env::temp_dir().join(format!("yelu-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let cases = [
            ("tiff", 32, 1e-6),
            ("tiff", 16, 2e-5),
            ("png", 16, 2e-5),
            ("tiff", 8, 0.003),
            ("png", 8, 0.003),
            ("jpeg", 8, 0.03),
            ("webp", 8, 0.06),
        ];
        for (fmt, depth, tol) in cases {
            let p = dir.join(format!("t{depth}.{fmt}"));
            let px = gradient(64, 32);
            let info = encode(&opts(p.to_str().unwrap(), fmt, depth, "adobergb"), px.clone()).unwrap();
            assert_eq!(info.bit_depth, depth);
            let d = decode(&p, "auto", Space::Srgb).unwrap();
            assert_eq!(d.info.space, "adobergb", "{fmt}{depth} profiel herkend");
            assert!(!d.info.converted);
            assert_eq!((d.info.width, d.info.height), (64, 32));
            let err = px
                .iter()
                .zip(&d.pixels)
                .flat_map(|(a, b)| (0..3).map(move |i| (a[i] - b[i]).abs()))
                .fold(0f32, f32::max);
            assert!(err <= tol, "{fmt}{depth}: fout {err}");
        }
    }

    #[test]
    fn resolutie_komt_in_het_bestand() {
        let dir = std::env::temp_dir().join(format!("yelu-test-ppi-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for fmt in ["jpeg", "png", "tiff"] {
            let p = dir.join(format!("r.{fmt}"));
            let mut o = opts(p.to_str().unwrap(), fmt, 8, "srgb");
            o.ppi = 254.0;
            encode(&o, gradient(64, 32)).unwrap();
            assert_eq!(decode(&p, "auto", Space::Srgb).unwrap().info.width, 64);
            let b = std::fs::read(&p).unwrap();
            let has = |n: &[u8]| b.windows(n.len()).any(|w| w == n);
            match fmt {
                "jpeg" => assert!(has(b"JFIF\0\x01\x02\x01\x00\xfe\x00\xfe")),
                "png" => assert!(has(b"pHYs\x00\x00\x27\x10\x00\x00\x27\x10\x01")),
                _ => {
                    let mut v = 25400u32.to_le_bytes().to_vec();
                    v.extend_from_slice(&100u32.to_le_bytes());
                    assert!(has(&v));
                }
            }
        }
    }

    #[test]
    fn export_converts_profile() {
        let dir = std::env::temp_dir().join(format!("yelu-test2-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("c.tiff");
        let px = vec![[1.0, 0.0, 0.0, 1.0]; 64 * 32];
        encode(&opts(p.to_str().unwrap(), "tiff", 32, "prophoto"), px).unwrap();
        let d = decode(&p, "auto", Space::Srgb).unwrap();
        assert_eq!(d.info.space, "prophoto");
        let back = decode(&p, "adobergb", Space::Srgb).unwrap();
        assert!(back.info.converted);
        // vlak bij nul geeft een zuivere gammakromme kleine afrondingsresten (zie color::match_space)
        assert!((back.pixels[0][0] - 1.0).abs() < 2e-3 && back.pixels[0][1] < 0.01 && back.pixels[0][2] < 0.01, "{:?}", back.pixels[0]);
    }

    #[test]
    fn jpeg_flattens_alpha_on_white_and_warns() {
        let dir = std::env::temp_dir().join(format!("yelu-test3-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("a.jpg");
        let mut o = opts(p.to_str().unwrap(), "jpeg", 8, "adobergb");
        o.source_space = "adobergb".into();
        let info = encode(&o, vec![[0.0, 0.0, 0.0, 0.0]; 64 * 32]).unwrap();
        assert!(!info.warnings.is_empty());
        let d = decode(&p, "auto", Space::Srgb).unwrap();
        assert!(d.pixels[0][0] > 0.98);
    }

    #[test]
    fn staande_telefoonfoto_opent_rechtop() {
        // links rood, rechts blauw; draairichting 6 = een kwartslag met de klok mee
        let img = image::RgbImage::from_fn(64, 32, |x, _| if x < 32 { image::Rgb([255, 0, 0]) } else { image::Rgb([0, 0, 255]) });
        let mut jpg = Vec::new();
        let exif = b"Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
        let mut e = jpeg_encoder::Encoder::new(&mut jpg, 95);
        e.add_app_segment(1, exif.to_vec()).unwrap();
        e.encode(img.as_raw(), 64, 32, jpeg_encoder::ColorType::Rgb).unwrap();
        let p = std::env::temp_dir().join(format!("yelu-staand-{}.jpg", std::process::id()));
        std::fs::write(&p, &jpg).unwrap();
        let d = decode(&p, "auto", Space::Srgb).unwrap();
        std::fs::remove_file(&p).ok();
        assert_eq!((d.info.width, d.info.height), (32, 64));
        assert!(d.pixels[5 * 32 + 16][0] > 0.9 && d.pixels[60 * 32 + 16][2] > 0.9, "rood hoort boven, blauw onder");
    }
}
