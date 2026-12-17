//! PSD-bestanden openen en opslaan met craft-psd (storytold/craft-libs, MIT OR Apache-2.0).
//!
//! Opslaan: 16 bit RGB met het ICC-profiel van de werkruimte, pixellagen met hun naam,
//! overvloeimodus, dekking, zichtbaarheid, uitknippen en laagmasker, en groepen.
//! Openen: dezelfde onderdelen terug, omgezet naar de werkruimte. Wat YeluStudio niet kan
//! overnemen (aanpassingslagen, laagstijlen) wordt geteld, zodat de gebruiker het hoort.

use anyhow::{anyhow, Context, Result};
use craft_psd::layer::{LayerMask, MaskData, Rect};
use craft_psd::tagged::SectionType;
use craft_psd::tree::LayerNode;
use craft_psd::{BlendMode, ColorMode, Compression, GroupSpec, LayerSpec, MaskSpec, PixelData, PsdBuilder, PsdFile, Version};
use serde_json::{json, Value};

use crate::color::{self, Space};

// ---------------------------------------------------------------- overvloeimodi

const MODES: [(&str, BlendMode); 28] = [
    ("passThrough", BlendMode::PassThrough),
    ("normal", BlendMode::Normal),
    ("dissolve", BlendMode::Dissolve),
    ("darken", BlendMode::Darken),
    ("multiply", BlendMode::Multiply),
    ("colorBurn", BlendMode::ColorBurn),
    ("linearBurn", BlendMode::LinearBurn),
    ("darkerColor", BlendMode::DarkerColor),
    ("lighten", BlendMode::Lighten),
    ("screen", BlendMode::Screen),
    ("colorDodge", BlendMode::ColorDodge),
    ("linearDodge", BlendMode::LinearDodge),
    ("lighterColor", BlendMode::LighterColor),
    ("overlay", BlendMode::Overlay),
    ("softLight", BlendMode::SoftLight),
    ("hardLight", BlendMode::HardLight),
    ("vividLight", BlendMode::VividLight),
    ("linearLight", BlendMode::LinearLight),
    ("pinLight", BlendMode::PinLight),
    ("hardMix", BlendMode::HardMix),
    ("difference", BlendMode::Difference),
    ("exclusion", BlendMode::Exclusion),
    ("subtract", BlendMode::Subtract),
    ("divide", BlendMode::Divide),
    ("hue", BlendMode::Hue),
    ("saturation", BlendMode::Saturation),
    ("color", BlendMode::Color),
    ("luminosity", BlendMode::Luminosity),
];

pub fn blend_from_id(id: &str) -> BlendMode {
    MODES.iter().find(|(k, _)| *k == id).map(|(_, m)| *m).unwrap_or(BlendMode::Normal)
}

pub fn blend_to_id(m: BlendMode) -> &'static str {
    MODES.iter().find(|(_, v)| *v == m).map(|(k, _)| *k).unwrap_or("normal")
}

fn opacity_u8(v: f64) -> u8 {
    (v.clamp(0.0, 1.0) * 255.0).round() as u8
}

fn q16(v: f32) -> u16 {
    (v.clamp(0.0, 1.0) * 65535.0 + 0.5) as u16
}

fn q8(v: f32) -> u8 {
    (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
}

// ---------------------------------------------------------------- opslaan

pub struct Writer {
    builder: PsdBuilder,
    w: usize,
    h: usize,
    /// geschatte ongecomprimeerde grootte, om te kiezen tussen PSD en PSB
    bytes: u64,
    pub layers: usize,
}

/// Het kleinste rechthoekje (x0, y0, x1, y1) met pixels die niet volledig doorzichtig zijn.
fn content_bounds(px: &[[f32; 4]], w: usize, h: usize) -> Option<(usize, usize, usize, usize)> {
    let (mut x0, mut y0, mut x1, mut y1) = (usize::MAX, usize::MAX, 0usize, 0usize);
    for y in 0..h {
        let row = &px[y * w..(y + 1) * w];
        let Some(first) = row.iter().position(|p| p[3] > 0.0) else { continue };
        let last = row.iter().rposition(|p| p[3] > 0.0).unwrap_or(first);
        x0 = x0.min(first);
        x1 = x1.max(last + 1);
        y0 = y0.min(y);
        y1 = y + 1;
    }
    (x0 != usize::MAX).then_some((x0, y0, x1, y1))
}

impl Writer {
    pub fn new(w: usize, h: usize, space: Space) -> Result<Writer> {
        if w == 0 || h == 0 || w > 300_000 || h > 300_000 {
            return Err(anyhow!("ongeldige afmetingen voor PSD"));
        }
        let builder = PsdBuilder::new(w as u32, h as u32)
            .color_mode(ColorMode::Rgb)
            .depth(16)
            .compression(Compression::ZipPrediction)
            .icc_profile(color::icc_bytes(space)?);
        Ok(Writer { builder, w, h, bytes: 0, layers: 0 })
    }

    /// Voegt een pixellaag toe. `px` beslaat het gebied (x, y, rw, rh) van het document;
    /// het masker (indien aanwezig) zijn eigen gebied, met `fill` als waarde erbuiten.
    #[allow(clippy::too_many_arguments)]
    pub fn layer(&mut self, cmd: &Value, x: i64, y: i64, rw: usize, rh: usize, px: &[[f32; 4]], mask: Option<(i64, i64, usize, usize, &[f32], f32)>) -> Result<()> {
        if px.len() != rw * rh {
            return Err(anyhow!("ongeldige laaggegevens"));
        }
        let name = cmd["name"].as_str().unwrap_or("Laag").to_string();
        // alleen het deel met inhoud bewaren (lege randen kosten anders veel ruimte)
        let (left, top, w, h, data) = match content_bounds(px, rw, rh) {
            Some((x0, y0, x1, y1)) => {
                let (w, h) = (x1 - x0, y1 - y0);
                let mut d = Vec::with_capacity(w * h * 4);
                for yy in y0..y1 {
                    for p in &px[yy * rw + x0..yy * rw + x1] {
                        d.extend_from_slice(&[q16(p[0]), q16(p[1]), q16(p[2]), q16(p[3])]);
                    }
                }
                (x + x0 as i64, y + y0 as i64, w, h, d)
            }
            None => (0, 0, 0, 0, Vec::new()),
        };
        self.bytes += data.len() as u64 * 2;
        let mut spec = LayerSpec::new(name, left as i32, top as i32, w as u32, h as u32, PixelData::Rgba16(data));
        spec.blend_mode = blend_from_id(cmd["blend"].as_str().unwrap_or("normal"));
        spec.opacity = opacity_u8(cmd["opacity"].as_f64().unwrap_or(1.0));
        spec.visible = cmd["visible"].as_bool().unwrap_or(true);
        spec.clipping = cmd["clipped"].as_bool().unwrap_or(false);
        if let Some((mx, my, mw, mh, m, fill)) = mask {
            if m.len() != mw * mh {
                return Err(anyhow!("ongeldige maskergegevens"));
            }
            let def = q8(fill);
            let data: Vec<u8> = m.iter().map(|&v| q8(v)).collect();
            self.bytes += data.len() as u64;
            spec.mask = Some(MaskSpec {
                rect: Rect::from_xywh(mx as i32, my as i32, mw as u32, mh as u32),
                data,
                default_color: if def >= 128 { 255 } else { 0 },
                disabled: !cmd["maskEnabled"].as_bool().unwrap_or(true),
            });
        }
        self.builder.push_layer(spec);
        self.layers += 1;
        Ok(())
    }

    pub fn begin_group(&mut self, cmd: &Value) {
        let mut g = GroupSpec::new(cmd["name"].as_str().unwrap_or("Groep"));
        g.blend_mode = blend_from_id(cmd["blend"].as_str().unwrap_or("passThrough"));
        g.opacity = opacity_u8(cmd["opacity"].as_f64().unwrap_or(1.0));
        g.visible = cmd["visible"].as_bool().unwrap_or(true);
        g.open = cmd["expanded"].as_bool().unwrap_or(true);
        self.builder.begin_group(g);
    }

    pub fn end_group(&mut self) -> Result<()> {
        self.builder.end_group().map_err(|e| anyhow!("PSD-groep: {e}"))?;
        Ok(())
    }

    /// Schrijft het bestand weg; `composite` is het samengevoegde beeld (hele document).
    pub fn finish(mut self, path: &str, composite: &[[f32; 4]]) -> Result<u64> {
        if composite.len() != self.w * self.h {
            return Err(anyhow!("ongeldig samengevoegd beeld"));
        }
        let mut c = Vec::with_capacity(composite.len() * 4);
        for p in composite {
            c.extend_from_slice(&[q16(p[0]), q16(p[1]), q16(p[2]), q16(p[3])]);
        }
        self.bytes += c.len() as u64 * 2;
        self.builder.composite(PixelData::Rgba16(c));
        // PSD kan tot 30.000 px en (in de praktijk) 2 GB aan; daarboven het grote formaat (PSB).
        let big = self.w > 30_000 || self.h > 30_000 || self.bytes > 1_800_000_000 || path.to_lowercase().ends_with(".psb");
        let builder = if big { self.builder.version(Version::Psb) } else { self.builder };
        let file = builder.build().map_err(|e| anyhow!("PSD opbouwen mislukt: {e}"))?;
        drop(builder);
        let tmp = format!("{path}.yelu-tmp");
        file.save(&tmp)
            .with_context(|| format!("kan {tmp} niet schrijven"))?;
        std::fs::rename(&tmp, path).with_context(|| format!("kan {path} niet vervangen"))?;
        Ok(std::fs::metadata(path).map(|m| m.len()).unwrap_or(0))
    }
}

// ---------------------------------------------------------------- openen

pub struct Reader {
    pub file: PsdFile,
    transform: Option<color::FloatTransform>,
}

fn node_json(f: &PsdFile, n: &LayerNode, counts: &mut [usize; 4]) -> Value {
    let i = n.index();
    let Some(l) = f.layers().get(i) else { return Value::Null };
    let base = json!({
        "index": i,
        "name": l.name(),
        "blend": blend_to_id(l.blend_mode),
        "opacity": l.opacity as f64 / 255.0,
        "visible": l.is_visible(),
        "clipped": l.clipping != 0,
    });
    let mut v = base;
    if let Some(m) = l.layer_mask() {
        v["hasMask"] = json!(l.channel(-2).is_some() || l.channel(-3).is_some() || !m.rect.is_empty() || m.default_color == 0);
        v["maskEnabled"] = json!(!m.disabled());
    }
    if l.effects().is_some() {
        counts[1] += 1;
        v["effects"] = json!(true);
    }
    match n {
        LayerNode::Group { children, .. } => {
            v["kind"] = json!("group");
            v["expanded"] = json!(l.section_type() != SectionType::ClosedFolder);
            // bovenste eerst, zoals in het lagenpaneel
            v["children"] = Value::Array(children.iter().rev().map(|c| node_json(f, c, counts)).filter(|c| !c.is_null()).collect());
        }
        LayerNode::Layer { .. } => {
            let has_pixels = !l.rect.is_empty() && l.channels.iter().any(|c| c.id >= 0);
            if l.adjustment().is_some() && !has_pixels {
                counts[0] += 1;
                v["kind"] = json!("adjust");
            } else {
                v["kind"] = json!("pixel");
                if l.smart_object().is_some() {
                    counts[2] += 1;
                    v["smart"] = json!(true);
                }
                if l.type_layer().is_some() {
                    counts[3] += 1;
                    v["text"] = json!(true);
                }
            }
            v["rect"] = json!([l.rect.left, l.rect.top, l.rect.width(), l.rect.height()]);
        }
    }
    v
}

impl Reader {
    /// Opent een PSD/PSB. `target`: "auto" (de ruimte van het ingesloten profiel als die
    /// overeenkomt, anders `fallback`) of een werkruimte.
    pub fn open(path: &str, target: &str, fallback: Space) -> Result<(Reader, Value)> {
        let bytes = std::fs::read(path).with_context(|| format!("kan {path} niet openen"))?;
        let file = PsdFile::from_bytes(&bytes).map_err(|e| anyhow!("geen leesbaar PSD-bestand: {e}"))?;
        drop(bytes);
        let hd = &file.header;
        let mode = match hd.color_mode {
            ColorMode::Rgb => "rgb",
            ColorMode::Grayscale => "gray",
            ColorMode::Cmyk => "cmyk",
            ColorMode::Lab => "lab",
            _ => return Err(anyhow!("deze PSD-kleurmodus wordt niet ondersteund (alleen RGB, grijswaarden, CMYK en Lab)")),
        };
        // ingesloten profiel: alleen bruikbaar bij RGB (CMYK en grijs zet craft-psd zelf naar sRGB om)
        let embedded = if hd.color_mode == ColorMode::Rgb {
            file.icc_profile().and_then(|b| lcms2::Profile::new_icc(b).ok()).filter(|p| p.color_space() == lcms2::ColorSpaceSignature::RgbData)
        } else {
            None
        };
        let source_space = match &embedded {
            None => Some(Space::Srgb),
            Some(p) => color::match_space(p),
        };
        let dest = if target == "auto" { source_space.unwrap_or(fallback) } else { Space::parse(target)? };
        let transform = if source_space == Some(dest) {
            None
        } else {
            let src = match &embedded {
                Some(p) => lcms2::Profile::new_icc(&p.icc()?)?,
                None => color::profile(Space::Srgb)?,
            };
            Some(color::transform(&src, &color::profile(dest)?)?)
        };
        let mut counts = [0usize; 4];
        let tree: Vec<Value> = file.layer_tree().iter().rev().map(|n| node_json(&file, n, &mut counts)).filter(|v| !v.is_null()).collect();
        let info = json!({
            "w": hd.width,
            "h": hd.height,
            "depth": hd.depth,
            "mode": mode,
            "space": dest.id(),
            "profile": embedded.as_ref().map(color::describe),
            "converted": transform.is_some(),
            "layers": tree,
            "adjustments": counts[0],
            "effects": counts[1],
            "smart": counts[2],
            "text": counts[3],
            "psb": file.header.version == Version::Psb,
        });
        Ok((Reader { file, transform }, info))
    }

    fn convert(&self, px: &mut [[f32; 4]]) {
        if let Some(t) = &self.transform {
            color::apply(t, px);
        }
    }

    /// De pixels van een laag zonder masker, bijgesneden tot het document: (x, y, w, h, pixels).
    pub fn layer_pixels(&mut self, index: usize) -> Result<(i64, i64, usize, usize, Vec<[f32; 4]>)> {
        let (dw, dh) = (self.file.header.width as i64, self.file.header.height as i64);
        let rec = self.file.layers().get(index).ok_or_else(|| anyhow!("laag {index} bestaat niet"))?;
        let rect = rec.rect;
        // het masker tijdelijk uitzetten: YeluStudio bewaart het als apart laagmasker
        let saved = match &mut self.file.layers_mut()[index].mask {
            MaskData::Mask(m) => {
                let f = m.flags;
                m.flags |= LayerMask::FLAG_DISABLED;
                Some(f)
            }
            _ => None,
        };
        let img = self.file.layer_f32(index, false);
        if let (Some(f), MaskData::Mask(m)) = (saved, &mut self.file.layers_mut()[index].mask) {
            m.flags = f;
        }
        let img = img.map_err(|e| anyhow!("laag {index} lezen mislukt: {e}"))?;
        let (iw, ih) = (img.width as i64, img.height as i64);
        // een vullaag zonder pixels beslaat het hele document
        let (ox, oy) = if rect.is_empty() || (iw == dw && ih == dh && (rect.width() != iw || rect.height() != ih)) { (0, 0) } else { (rect.left as i64, rect.top as i64) };
        let (x0, y0) = (ox.max(0), oy.max(0));
        let (x1, y1) = ((ox + iw).min(dw), (oy + ih).min(dh));
        if x1 <= x0 || y1 <= y0 || (iw == 1 && ih == 1 && rect.is_empty()) {
            return Ok((0, 0, 0, 0, Vec::new()));
        }
        let (w, h) = ((x1 - x0) as usize, (y1 - y0) as usize);
        let mut out = Vec::with_capacity(w * h);
        for y in y0..y1 {
            let row = ((y - oy) * iw + (x0 - ox)) as usize;
            out.extend_from_slice(&img.data[row..row + w]);
        }
        drop(img);
        self.convert(&mut out);
        Ok((x0, y0, w, h, out))
    }

    /// Het laagmasker over een gebied dat op het tegelraster (`tile`) ligt:
    /// (x, y, w, h, waarden, fill). `None` als de laag geen masker heeft.
    pub fn layer_mask(&self, index: usize, tile: usize) -> Result<Option<(usize, usize, usize, usize, Vec<f32>, f32)>> {
        let (dw, dh) = (self.file.header.width as usize, self.file.header.height as usize);
        let rec = self.file.layers().get(index).ok_or_else(|| anyhow!("laag {index} bestaat niet"))?;
        let Some(m) = rec.layer_mask() else { return Ok(None) };
        let invert = m.flags & LayerMask::FLAG_INVERT != 0;
        let layer = self.file.layer(index).ok_or_else(|| anyhow!("laag {index} bestaat niet"))?;
        let gray = match layer.user_mask() {
            Some(g) => Some(g.map_err(|e| anyhow!("masker lezen mislukt: {e}"))?),
            None => None,
        };
        let def = gray.as_ref().map_or(m.default_color, |g| g.default_value);
        let fix = |v: f32| if invert { 1.0 - v } else { v };
        let fill = fix(def as f32 / 255.0);
        let Some(g) = gray.filter(|g| g.width > 0 && g.height > 0) else {
            return Ok(Some((0, 0, 0, 0, Vec::new(), fill)));
        };
        let t = tile.max(1);
        let gx0 = (g.left.max(0) as usize).min(dw);
        let gy0 = (g.top.max(0) as usize).min(dh);
        let gx1 = ((g.left as i64 + g.width as i64).clamp(0, dw as i64)) as usize;
        let gy1 = ((g.top as i64 + g.height as i64).clamp(0, dh as i64)) as usize;
        if gx1 <= gx0 || gy1 <= gy0 {
            return Ok(Some((0, 0, 0, 0, Vec::new(), fill)));
        }
        let x0 = gx0 / t * t;
        let y0 = gy0 / t * t;
        let x1 = gx1.div_ceil(t).saturating_mul(t).min(dw);
        let y1 = gy1.div_ceil(t).saturating_mul(t).min(dh);
        let (w, h) = (x1 - x0, y1 - y0);
        let mut out = vec![fill; w * h];
        for y in gy0..gy1 {
            let sy = (y as i64 - g.top as i64) as usize;
            for x in gx0..gx1 {
                let sx = (x as i64 - g.left as i64) as usize;
                out[(y - y0) * w + (x - x0)] = fix(g.data[sy * g.width as usize + sx] as f32 / 255.0);
            }
        }
        Ok(Some((x0, y0, w, h, out, fill)))
    }

    /// Het samengevoegde beeld uit het bestand (hele document).
    pub fn composite(&self) -> Result<Vec<[f32; 4]>> {
        let img = self.file.composite_f32().map_err(|e| anyhow!("samengevoegd beeld lezen mislukt: {e}"))?;
        let mut px = img.data;
        self.convert(&mut px);
        Ok(px)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layer_cmd(name: &str, blend: &str, opacity: f64) -> Value {
        json!({"name": name, "blend": blend, "opacity": opacity, "visible": true, "clipped": false})
    }

    #[test]
    fn round_trip_layers_groups_masks() {
        let (w, h) = (64usize, 48usize);
        let dir = std::env::temp_dir().join(format!("yelu-psd-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("test.psd");
        let path = path.to_str().unwrap();

        let mut wr = Writer::new(w, h, Space::AdobeRgb).unwrap();
        // onderste laag: volledig rood-oranje verloop
        let bg: Vec<[f32; 4]> = (0..w * h).map(|i| [1.0, (i % w) as f32 / w as f32, 0.2, 1.0]).collect();
        wr.layer(&layer_cmd("Achtergrond", "normal", 1.0), 0, 0, w, h, &bg, None).unwrap();
        wr.begin_group(&json!({"name": "Groep A", "blend": "passThrough", "opacity": 0.5, "visible": true}));
        // laag met inhoud alleen in een blokje, en een masker dat de linkerhelft verbergt
        let mut sq = vec![[0.0f32; 4]; w * h];
        for y in 10..20 {
            for x in 30..50 {
                sq[y * w + x] = [0.1, 0.4, 0.9, 1.0];
            }
        }
        let mask: Vec<f32> = (0..w * h).map(|i| if i % w < 40 { 0.0 } else { 1.0 }).collect();
        wr.layer(&layer_cmd("Blauw blok", "multiply", 0.75), 0, 0, w, h, &sq, Some((0, 0, w, h, &mask, 1.0))).unwrap();
        wr.end_group().unwrap();
        let mut c = json!({"name": "Verborgen", "blend": "screen", "opacity": 1.0, "visible": false, "clipped": true});
        c["maskEnabled"] = json!(true);
        wr.layer(&c, 0, 0, w, h, &bg, None).unwrap();
        wr.finish(path, &bg).unwrap();

        let (mut rd, info) = Reader::open(path, "auto", Space::Srgb).unwrap();
        assert_eq!(info["w"], 64);
        assert_eq!(info["space"], "adobergb");
        assert_eq!(info["converted"], false);
        let top = info["layers"].as_array().unwrap();
        assert_eq!(top.len(), 3, "{info}");
        assert_eq!(top[0]["name"], "Verborgen");
        assert_eq!(top[0]["visible"], false);
        assert_eq!(top[0]["clipped"], true);
        assert_eq!(top[0]["blend"], "screen");
        assert_eq!(top[1]["kind"], "group");
        assert_eq!(top[1]["name"], "Groep A");
        assert!((top[1]["opacity"].as_f64().unwrap() - 0.5).abs() < 0.01);
        let blok = &top[1]["children"][0];
        assert_eq!(blok["name"], "Blauw blok");
        assert_eq!(blok["blend"], "multiply");
        assert_eq!(blok["hasMask"], true);
        assert_eq!(top[2]["name"], "Achtergrond");

        // pixels van het blok: alleen het blokje, zonder masker toegepast
        let bi = blok["index"].as_u64().unwrap() as usize;
        let (x, y, bw, bh, px) = rd.layer_pixels(bi).unwrap();
        assert_eq!((x, y, bw, bh), (30, 10, 20, 10));
        assert!((px[0][2] - 0.9).abs() < 0.002 && (px[0][3] - 1.0).abs() < 1e-3, "{:?}", px[0]);
        let (mx, my, mw, mh, m, fill) = rd.layer_mask(bi, 32).unwrap().unwrap();
        assert_eq!((mx, my), (0, 0));
        assert!(mw >= 41 && mh >= 1);
        assert_eq!(m[0], 0.0);
        assert_eq!(m[45], 1.0);
        assert!(fill == 0.0 || fill == 1.0);

        let comp = rd.composite().unwrap();
        assert_eq!(comp.len(), w * h);
        assert!((comp[5][1] - bg[5][1]).abs() < 0.002);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn blend_ids_round_trip() {
        for (id, m) in MODES {
            assert_eq!(blend_to_id(m), id);
            assert_eq!(blend_from_id(id), m);
        }
    }
}

#[cfg(test)]
mod bench {
    use super::*;

    /// Tijdmeting: drie lagen van 33 MP wegschrijven (cargo test --release psd_bench -- --ignored --nocapture).
    #[test]
    #[ignore]
    fn psd_bench() {
        let (w, h) = (7008usize, 4672usize);
        let px: Vec<[f32; 4]> = (0..w * h).map(|i| [((i % w) as f32 / w as f32), ((i / w) as f32 / h as f32), ((i * 7919 % 1000) as f32 / 1000.0), 1.0]).collect();
        let path = std::env::temp_dir().join("yelu-bench.psd");
        let t = std::time::Instant::now();
        let mut wr = Writer::new(w, h, Space::Srgb).unwrap();
        for i in 0..3 {
            wr.layer(&json!({"name": format!("L{i}")}), 0, 0, w, h, &px, None).unwrap();
        }
        let t1 = t.elapsed();
        let n = wr.finish(path.to_str().unwrap(), &px).unwrap();
        println!("lagen {:?}, wegschrijven {:?}, {} MB", t1, t.elapsed() - t1, n / 1048576);
        let t = std::time::Instant::now();
        let (mut rd, _) = Reader::open(path.to_str().unwrap(), "auto", Space::Srgb).unwrap();
        let _ = rd.layer_pixels(0).unwrap();
        println!("openen + 1 laag {:?}", t.elapsed());
        std::fs::remove_file(path).ok();
    }
}
