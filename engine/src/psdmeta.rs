//! Bewerkbare onderdelen van een PSD: aanpassingslagen, vullagen, tekst, vormen, slimme objecten,
//! laagstijlen, vectormaskers en overvloeien op helderheid.
//!
//! De vertaling naar en van de blokken in het bestand komt van photocraft-io (MIT OR Apache-2.0).
//! Die krijgt een document zonder pixels: de pixels schrijft en leest `psd.rs` zelf, zodat een
//! groot bestand niet twee keer in het geheugen hoeft. De lagen heten intussen `#n`, met n het
//! nummer van de laag in het bestand; zo is altijd duidelijk welke instellingen bij welke laag horen.

use anyhow::{anyhow, Context, Result};
use craft_psd::tagged::TaggedBlock;
use craft_psd::PsdFile;
use photocraft_doc::effects::Effect;
use photocraft_doc::text::{ParagraphRun, TextRun};
use photocraft_doc::vector::{NamedPath, Path as VPath, ShapeLayer, VectorMask};
use photocraft_doc::{
    Affine, Artboard, BlendIf, Color, ColorMode, Document, Effects, Fill, GlobalLight, Group, Layer, LayerContent, Locks, Pattern, PixelFormat, Rect, SampleType, Size,
    SmartObject, SmartSource, Surface, TextLayer,
};
use serde_json::{json, Value};
use std::sync::Arc;

fn fmt8() -> PixelFormat {
    PixelFormat { mode: ColorMode::Rgb, sample: SampleType::U8, alpha: true }
}

fn get<T: serde::de::DeserializeOwned>(v: &Value, what: &str) -> Result<T> {
    serde_json::from_value(v.clone()).with_context(|| format!("PSD: {what} is onleesbaar"))
}

fn opt<T: serde::de::DeserializeOwned>(v: &Value, what: &str) -> Result<Option<T>> {
    if v.is_null() { Ok(None) } else { get(v, what).map(Some) }
}

// ---------------------------------------------------------------- opslaan

/// Een patroon (RGBA, 8 bit) dat lagen of stijlen gebruiken.
pub struct PatternIn {
    pub id: String,
    pub name: String,
    pub w: u32,
    pub h: u32,
    pub px: Vec<u8>,
}

fn content(v: &Value, smart: Option<Vec<u8>>) -> Result<LayerContent> {
    let c = &v["content"];
    let d = &c["v"];
    Ok(match c["type"].as_str() {
        Some("adjust") => LayerContent::Adjustment(get(d, "aanpassing")?),
        Some("fill") => LayerContent::Fill(get(d, "vulling")?),
        Some("text") => {
            let mut t = TextLayer {
                text: d["text"].as_str().unwrap_or("").to_string(),
                transform: Affine { m: get(&d["transform"], "plaats van de tekst")? },
                runs: get::<Vec<TextRun>>(&d["runs"], "tekstopmaak")?,
                paragraphs: get::<Vec<ParagraphRun>>(&d["paragraphs"], "alineaopmaak")?,
                shape: get(&d["shape"], "tekstvak")?,
                orientation: get(&d["orientation"], "tekstrichting")?,
                warp: opt(&d["warp"], "tekstvervorming")?,
                ..Default::default()
            };
            t.sync_summary();
            LayerContent::Text(t)
        }
        Some("shape") => {
            let mut s = ShapeLayer { path: get::<VPath>(&d["path"], "vorm")?, ..Default::default() };
            s.fill = opt::<Fill>(&d["fill"], "vulling")?;
            s.stroke = opt(&d["stroke"], "omlijning")?;
            s.live = opt(&d["live"], "vorm")?;
            LayerContent::Shape(s)
        }
        Some("smart") => {
            let bytes = smart.ok_or_else(|| anyhow!("PSD: inhoud van het slim object ontbreekt"))?;
            let mut s = SmartObject::new(
                SmartSource::Embedded { file_name: d["file"].as_str().unwrap_or("Slim object.png").to_string(), bytes: Arc::new(bytes) },
                Affine { m: get(&d["transform"], "plaats van het slim object")? },
                None,
            );
            s.perspective = opt(&d["perspective"], "perspectief")?;
            LayerContent::Smart(s)
        }
        Some("artboard") => LayerContent::Group(Group { children: Vec::new(), expanded: true, artboard: Some(get::<Artboard>(d, "tekengebied")?), frame_stroke: None }),
        _ => LayerContent::Raster(Surface::new(fmt8())),
    })
}

/// Een laag zonder pixels met alles wat bewerkbaar moet blijven.
pub fn layer(index: usize, v: &Value, smart: Option<Vec<u8>>) -> Result<Layer> {
    let mut l = Layer::new(format!("#{index}"), content(v, smart)?);
    if let Some(items) = opt::<Vec<Effect>>(&v["effects"], "laagstijl")? {
        l.effects = Effects { enabled: true, items, ..Default::default() };
    }
    if let Some(f) = v["fillOpacity"].as_f64() {
        l.fill_opacity = f as f32;
    }
    if let Some(b) = opt::<BlendIf>(&v["blendIf"], "overvloeien op helderheid")? {
        l.blend_if = b;
    }
    if let Some(k) = opt::<Locks>(&v["locks"], "vergrendeling")? {
        l.locks = k;
    }
    l.vector_mask = opt::<VectorMask>(&v["vectorMask"], "vectormasker")?;
    Ok(l)
}

/// Zet de instellingen van `layers` in het bestand. Geeft de namen terug van wat niet lukte.
pub fn apply(file: &mut PsdFile, layers: Vec<Layer>, patterns: &[PatternIn], doc_meta: &Value) -> Result<Vec<String>> {
    let (w, h) = (file.header.width, file.header.height);
    let mut doc = Document::new("psd", Size { width: w, height: h }, ColorMode::Rgb, SampleType::U8);
    doc.resolution_dpi = doc_meta["ppi"].as_f64().unwrap_or(300.0) as f32;
    if let Some(v) = opt::<Vec<f64>>(&doc_meta["guides"]["h"], "hulplijnen")? {
        doc.guides.horizontal = v;
    }
    if let Some(v) = opt::<Vec<f64>>(&doc_meta["guides"]["v"], "hulplijnen")? {
        doc.guides.vertical = v;
    }
    if let Some(ps) = doc_meta["paths"].as_array() {
        for p in ps {
            doc.paths.push(NamedPath { name: p["name"].as_str().unwrap_or("Pad").to_string(), path: get(&p["path"], "pad")?, ..Default::default() });
        }
    }
    doc.global_light = GlobalLight {
        angle: doc_meta["light"]["angle"].as_f64().unwrap_or(120.0) as f32,
        altitude: doc_meta["light"]["altitude"].as_f64().unwrap_or(30.0) as f32,
    };
    for p in patterns {
        doc.patterns.push(pattern(&p.id, &p.name, p.w, p.h, &p.px)?);
    }
    for l in layers {
        doc.layers.push(l);
    }
    let opts = photocraft_io::PsdExportOptions { maximize_compatibility: false, read_linked_files: false, ..Default::default() };
    let (meta, warnings) = photocraft_io::document_to_psd_with(&doc, &opts).map_err(|e| anyhow!("PSD-instellingen: {e}"))?;
    let mut from: std::collections::HashMap<usize, usize> = std::collections::HashMap::new();
    for (i, r) in meta.layers().iter().enumerate() {
        if let Some(n) = r.name().strip_prefix('#').and_then(|n| n.parse().ok()) {
            from.insert(n, i);
        }
    }
    for (n, rec) in file.layers_mut().iter_mut().enumerate() {
        let Some(src) = from.get(&n).map(|i| &meta.layers()[*i]) else { continue };
        for b in &src.blocks {
            if matches!(&b.key, b"luni" | b"lyid" | b"lsct" | b"lsdk" | b"lnsr") {
                continue;
            }
            match rec.blocks.iter_mut().find(|x| x.key == b.key) {
                Some(x) => *x = b.clone(),
                None => rec.blocks.push(b.clone()),
            }
        }
        rec.blending_ranges = src.blending_ranges.clone();
    }
    let extra: Vec<TaggedBlock> = meta.global_blocks.iter().filter(|b| !file.global_blocks.iter().any(|x| x.key == b.key)).cloned().collect();
    file.global_blocks.extend(extra);
    for r in &meta.resources {
        // hulplijnen, algemene lichtrichting en paden
        if matches!(r.id, 1032 | 1037 | 1049 | 2000..=2998) && file.resource(r.id).is_none() {
            file.resources.push(r.clone());
        }
    }
    file.resources.sort_by_key(|r| r.id);
    Ok(warnings)
}

// ---------------------------------------------------------------- openen

pub struct Imported {
    /// per laagnummer: de instellingen
    pub layers: std::collections::HashMap<usize, Value>,
    /// ingesloten bestanden van slimme objecten: naam en inhoud
    pub smart: std::collections::HashMap<usize, (String, Arc<Vec<u8>>)>,
    pub patterns: Vec<Pattern>,
    pub doc: Value,
}

/// Vervangt elke kleur door `{rgb: [r, g, b], alpha}`; `conv` zet die om naar de werkruimte.
pub fn plain_colors(v: &mut Value, conv: &dyn Fn([f32; 3]) -> [f32; 3]) {
    match v {
        Value::Object(o) => {
            if o.len() == 3 && o.contains_key("mode") && o.contains_key("c") && o.contains_key("alpha") {
                if let Ok(c) = serde_json::from_value::<Color>(Value::Object(o.clone())) {
                    *v = json!({"rgb": conv(c.to_rgb()), "alpha": c.alpha});
                    return;
                }
            }
            for x in o.values_mut() {
                plain_colors(x, conv);
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|x| plain_colors(x, conv)),
        _ => {}
    }
}

fn layer_json(l: &Layer, file: &PsdFile) -> Result<(Value, Option<(String, Arc<Vec<u8>>)>)> {
    let mut smart = None;
    let content = match &l.content {
        LayerContent::Adjustment(a) => json!({"type": "adjust", "v": serde_json::to_value(a)?}),
        LayerContent::Fill(f) => json!({"type": "fill", "v": serde_json::to_value(f)?}),
        LayerContent::Text(t) => json!({"type": "text", "v": {
            "text": t.text,
            "transform": t.transform.m,
            "runs": serde_json::to_value(t.char_runs())?,
            "paragraphs": serde_json::to_value(t.paragraph_runs())?,
            "shape": serde_json::to_value(&t.shape)?,
            "orientation": serde_json::to_value(t.orientation)?,
            "warp": serde_json::to_value(&t.warp)?,
        }}),
        LayerContent::Shape(s) => json!({"type": "shape", "v": {
            "path": serde_json::to_value(&s.path)?,
            "fill": serde_json::to_value(&s.fill)?,
            "stroke": serde_json::to_value(&s.stroke)?,
            "live": serde_json::to_value(&s.live)?,
        }}),
        LayerContent::Smart(s) => {
            let file = match &s.source {
                SmartSource::Embedded { file_name, bytes } => {
                    smart = Some((file_name.clone(), bytes.clone()));
                    file_name.clone()
                }
                // ingesloten bestanden staan achteraan in de PSD, op hun kenmerk
                SmartSource::Linked { path } => match photocraft_io::linked::find_in_blocks(file.global_blocks.iter().map(|b| (&b.key, b.data.as_slice())), path) {
                    Some(f) => {
                        smart = Some((f.file_name.clone(), Arc::new(f.bytes)));
                        f.file_name
                    }
                    None => path.clone(),
                },
            };
            json!({"type": "smart", "v": {
                "file": file,
                "embedded": smart.is_some(),
                "transform": s.transform.m,
                "perspective": s.perspective,
                "warp": s.warp.is_some(),
                "filters": if s.filters_enabled { s.smart_filters.iter().filter(|f| f.visible).count() } else { 0 },
                "stack": s.stack_mode.is_some(),
            }})
        }
        LayerContent::Group(g) => match &g.artboard {
            Some(a) => json!({"type": "artboard", "v": serde_json::to_value(a)?}),
            None => Value::Null,
        },
        LayerContent::Raster(_) => Value::Null,
    };
    let effects: Vec<&Effect> = if l.effects.enabled { l.effects.items.iter().filter(|e| e.enabled()).collect() } else { Vec::new() };
    Ok((
        json!({
            "content": content,
            "effects": serde_json::to_value(effects)?,
            "fillOpacity": l.fill_opacity,
            "blendIf": if l.blend_if.is_default() { Value::Null } else { serde_json::to_value(&l.blend_if)? },
            "locks": serde_json::to_value(l.locks)?,
            "vectorMask": serde_json::to_value(&l.vector_mask)?,
        }),
        smart,
    ))
}

/// Leest alle instellingen. De pixels gaan intussen opzij en komen ongewijzigd terug.
pub fn read(file: &mut PsdFile, conv: &dyn Fn([f32; 3]) -> [f32; 3]) -> Result<Imported> {
    struct Saved {
        name: Vec<u8>,
        blocks: Vec<TaggedBlock>,
        channels: Vec<craft_psd::layer::ChannelData>,
    }
    let mut saved = Vec::new();
    for (i, r) in file.layers_mut().iter_mut().enumerate() {
        let blocks = r.blocks.clone();
        r.blocks.retain(|b| &b.key != b"luni");
        saved.push(Saved { name: std::mem::replace(&mut r.name, format!("#{i}").into_bytes()), blocks, channels: std::mem::take(&mut r.channels) });
    }
    let result = photocraft_io::psd_to_document(file);
    for (r, s) in file.layers_mut().iter_mut().zip(saved) {
        r.name = s.name;
        r.blocks = s.blocks;
        r.channels = s.channels;
    }
    let (doc, _) = result;
    let mut out = Imported { layers: Default::default(), smart: Default::default(), patterns: doc.patterns.clone(), doc: Value::Null };
    let mut stack: Vec<&Layer> = doc.layers.iter().collect();
    while let Some(l) = stack.pop() {
        if let Some(c) = l.children() {
            stack.extend(c.iter());
        }
        let Some(n) = l.name.strip_prefix('#').and_then(|n| n.parse::<usize>().ok()) else { continue };
        let (mut v, smart) = layer_json(l, file)?;
        plain_colors(&mut v, conv);
        out.layers.insert(n, v);
        if let Some(s) = smart {
            out.smart.insert(n, s);
        }
    }
    out.doc = json!({
        "ppi": doc.resolution_dpi,
        "light": {"angle": doc.global_light.angle, "altitude": doc.global_light.altitude},
        "guides": {"h": doc.guides.horizontal, "v": doc.guides.vertical},
        "paths": doc.paths.iter().map(|p| Ok(json!({"name": p.name, "path": serde_json::to_value(&p.path)?}))).collect::<Result<Vec<_>>>()?,
    });
    Ok(out)
}

/// Een patroon uit RGBA-pixels, 8 bit.
pub fn pattern(id: &str, name: &str, w: u32, h: u32, px: &[u8]) -> Result<Pattern> {
    let mut s = Surface::new(fmt8());
    let px: Vec<f32> = px.iter().map(|&b| b as f32 / 255.0).collect();
    s.try_write_region(Rect::new(0, 0, w as i32, h as i32), &px).map_err(|e| anyhow!("patroon: {e}"))?;
    let mut q = Pattern::new(name.to_string(), s, w, h);
    q.id = id.to_string();
    Ok(q)
}

/// Een patroon als RGBA, 8 bit.
pub fn pattern_rgba(p: &Pattern) -> Result<Vec<u8>> {
    let s = p.surface.convert(fmt8());
    let px = s.try_read_region(Rect::new(0, 0, p.width as i32, p.height as i32)).map_err(|e| anyhow!("patroon: {e}"))?;
    Ok(px.iter().map(|v| (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8).collect())
}
