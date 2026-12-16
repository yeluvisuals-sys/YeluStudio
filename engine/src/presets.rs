//! Voorinstellingen van andere RAW-programma's overnemen: XMP-presets en -sidecars (`crs:`-velden)
//! en oudere `.lrtemplate`-bestanden (een Lua-tabel), los of in een zip.
//!
//! craft-develop-model zet de `crs:`-velden om naar een gedeeltelijk instellingenobject in zijn
//! eigen model; hier wordt dat vertaald naar de instellingen van ons RAW-venster, met een lijst
//! van wat niet (exact) overgenomen kon worden. Het resultaat benadert de look, het is geen
//! pixelgelijke kopie: de ontwikkelstappen zijn niet dezelfde.

use anyhow::{Result, anyhow};
use craft_develop_model::crs::{self, Props, Target};
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::Path;

#[derive(Debug, Serialize)]
pub struct Imported {
    pub name: String,
    pub group: String,
    /// Alleen de instellingen die de preset noemt, met de namen van ons RAW-venster.
    pub settings: Map<String, Value>,
    /// Wat niet overgenomen kon worden (in gewone woorden).
    pub skipped: Vec<String>,
    pub source: String,
}

/// Leest een bestand: `.xmp`, `.lrtemplate` of een `.zip` met zulke bestanden.
pub fn import_file(path: &Path) -> Result<Vec<Imported>> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("Voorinstelling").to_string();
    let bytes = std::fs::read(path)?;
    if bytes.len() > 64 << 20 {
        return Err(anyhow!("bestand is te groot voor een voorinstelling"));
    }
    let group = path.parent().and_then(|p| p.file_name()).and_then(|s| s.to_str()).unwrap_or("Geïmporteerd").to_string();
    match ext.as_str() {
        "zip" => import_zip(&bytes, &stem),
        _ => Ok(import_bytes(&bytes, &ext, &stem, &group)?.into_iter().collect()),
    }
}

fn import_bytes(bytes: &[u8], ext: &str, stem: &str, group: &str) -> Result<Option<Imported>> {
    let text = String::from_utf8_lossy(bytes);
    match ext {
        "xmp" => from_xmp(&text, stem, group),
        "lrtemplate" => from_lrtemplate(&text, stem, group),
        _ => Err(anyhow!("onbekend soort voorinstelling (alleen .xmp, .lrtemplate of .zip)")),
    }
}

fn import_zip(bytes: &[u8], stem: &str) -> Result<Vec<Imported>> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| anyhow!("zip niet te lezen: {e}"))?;
    let mut out = Vec::new();
    let mut total = 0u64;
    for i in 0..z.len().min(2000) {
        let mut f = z.by_index(i).map_err(|e| anyhow!("zip niet te lezen: {e}"))?;
        if !f.is_file() {
            continue;
        }
        let Ok(n) = f.name() else { continue };
        let name = n.replace('\\', "/");
        if name.split('/').any(|p| p.starts_with("__MACOSX") || p.starts_with("._")) {
            continue;
        }
        let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
        if ext != "xmp" && ext != "lrtemplate" {
            continue;
        }
        if f.size() > 8 << 20 {
            continue;
        }
        total += f.size();
        if total > 256 << 20 {
            break;
        }
        let mut buf = Vec::with_capacity(f.size() as usize);
        f.by_ref().take(8 << 20).read_to_end(&mut buf)?;
        let parts: Vec<&str> = name.split('/').collect();
        let file_stem = parts.last().and_then(|f| f.rsplit_once('.').map(|(s, _)| s)).unwrap_or(stem);
        let group = if parts.len() > 1 { parts[parts.len() - 2] } else { stem };
        if let Ok(Some(p)) = import_bytes(&buf, &ext, file_stem, group) {
            out.push(p);
        }
    }
    if out.is_empty() {
        return Err(anyhow!("geen voorinstellingen gevonden in de zip"));
    }
    Ok(out)
}

fn first(props: &Props, k: &str) -> Option<String> {
    props.get(k).and_then(|v| v.first()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

/// Een XMP-preset of de sidecar naast een RAW-bestand.
pub fn from_xmp(text: &str, stem: &str, group: &str) -> Result<Option<Imported>> {
    let d = craft_metadata::parse_xmp(text).map_err(|_| anyhow!("dit XMP-bestand is beschadigd of onvolledig"))?;
    let props = &d.properties;
    let (partial, skipped) = crs::to_partial_report(props, Some(&d.values), Target::Any, 1.5);
    let name = first(props, "crs:Name").unwrap_or_else(|| stem.to_string());
    let group = first(props, "crs:Group").unwrap_or_else(|| group.to_string());
    Ok(with_glow(convert(&partial, skipped, name, group, "xmp"), props))
}

/// Een oud `.lrtemplate`-bestand: `s = { title = "…", value = { settings = { Exposure2012 = 0.5, … } } }`.
pub fn from_lrtemplate(text: &str, stem: &str, group: &str) -> Result<Option<Imported>> {
    let v = lua::parse(text).ok_or_else(|| anyhow!("lrtemplate niet te lezen"))?;
    let settings = v.get("value").and_then(|x| x.get("settings")).ok_or_else(|| anyhow!("geen ontwikkelinstellingen in dit lrtemplate-bestand"))?;
    let mut props: Props = BTreeMap::new();
    if let Some(o) = settings.as_object() {
        for (k, val) in o {
            let key = format!("crs:{k}");
            let vals: Vec<String> = match val {
                Value::Number(n) => vec![n.to_string()],
                Value::String(s) => vec![s.clone()],
                Value::Bool(b) => vec![if *b { "True".into() } else { "False".into() }],
                // curven: {x1, y1, x2, y2, …} → "x, y"-paren zoals in XMP
                Value::Array(a) if a.iter().all(Value::is_number) => a.chunks(2).filter(|c| c.len() == 2).map(|c| format!("{}, {}", c[0], c[1])).collect(),
                _ => continue,
            };
            props.insert(key, vals);
        }
    }
    let (partial, skipped) = crs::to_partial_report(&props, None, Target::Any, 1.5);
    let title = v.get("title").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| stem.to_string());
    Ok(with_glow(convert(&partial, skipped, title, group.to_string(), "lrtemplate"), &props))
}

/// Doet een (nog) niet ondersteunde instelling iets? Uitgeschakelde of nul-waarden horen niet in de lijst.
fn active(path: &str, v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x.abs() > 1e-9),
        Value::String(t) => !t.is_empty() && !matches!(t.to_ascii_lowercase().as_str(), "off" | "false" | "none" | "0"),
        Value::Array(a) => a.iter().any(|x| active(path, x)),
        Value::Object(o) if path == "crop" => {
            let f = |k: &str, d: f64| o.get(k).and_then(Value::as_f64).is_some_and(|x| (x - d).abs() > 1e-6);
            f("top", 0.0) || f("left", 0.0) || f("bottom", 1.0) || f("right", 1.0) || f("angle", 0.0)
        }
        Value::Object(o) => o.iter().any(|(k, x)| k != "enabled" && k != "version" && active(path, x)) && o.get("enabled").and_then(Value::as_bool) != Some(false),
    }
}

/// Gloed (`crs:Glow`, 0..100) zit niet in het model van craft; onze gloedschuif heeft dezelfde schaal.
fn with_glow(imp: Option<Imported>, props: &Props) -> Option<Imported> {
    let g = first(props, "crs:Glow").and_then(|v| v.trim().trim_start_matches('+').parse::<f64>().ok());
    match (imp, g) {
        (Some(mut i), Some(g)) => {
            i.settings.insert("glow".into(), json!(g.clamp(0.0, 100.0)));
            Some(i)
        }
        (i, _) => i,
    }
}

const BANDS: [&str; 8] = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"];

/// Witbalans-voorinstellingen zoals in het RAW-venster (kelvin, tint).
fn wb_preset(mode: &str) -> Option<(f64, f64)> {
    Some(match mode {
        "daylight" => (5500.0, 10.0),
        "cloudy" => (6500.0, 10.0),
        "shade" => (7500.0, 10.0),
        "tungsten" => (2850.0, 0.0),
        "fluorescent" => (3800.0, 21.0),
        "flash" => (5500.0, 0.0),
        _ => return None,
    })
}

fn get<'a>(v: &'a Value, path: &str) -> Option<&'a Value> {
    path.split('.').try_fold(v, |v, k| v.get(k))
}

/// Gedeeltelijk craft-model → onze instellingen. `None` als er niets bruikbaars in staat.
fn convert(p: &Value, skipped_raw: Vec<String>, name: String, group: String, source: &str) -> Option<Imported> {
    let mut s = Map::new();
    let mut skipped: Vec<String> = Vec::new();
    let num = |path: &str| get(p, path).and_then(Value::as_f64);
    let mut set = |k: &str, v: Value| {
        s.insert(k.to_string(), v);
    };
    for (path, key) in [
        ("light.exposure", "exposure"),
        ("light.contrast", "contrast"),
        ("light.highlights", "highlights"),
        ("light.shadows", "shadows"),
        ("light.whites", "whites"),
        ("light.blacks", "blacks"),
        ("effects.texture", "texture"),
        ("effects.clarity", "clarity"),
        ("effects.dehaze", "dehaze"),
        ("color.vibrance", "vibrance"),
        ("color.saturation", "saturation"),
        ("curve.highlights", "curveHighlights"),
        ("curve.lights", "curveLights"),
        ("curve.darks", "curveDarks"),
        ("curve.shadows", "curveShadows"),
        ("grading.blending", "gradeBlending"),
        ("grading.balance", "gradeBalance"),
        ("detail.sharpen_amount", "sharpenAmount"),
        ("detail.sharpen_radius", "sharpenRadius"),
        ("detail.sharpen_detail", "sharpenDetail"),
        ("detail.sharpen_masking", "sharpenMasking"),
        ("detail.nr_luminance", "noiseLuminance"),
        ("detail.nr_detail", "noiseLuminanceDetail"),
        ("detail.nr_color", "noiseColor"),
        ("detail.nr_color_detail", "noiseColorDetail"),
        ("vignette.amount", "vignetteAmount"),
        ("vignette.midpoint", "vignetteMidpoint"),
        ("vignette.roundness", "vignetteRoundness"),
        ("vignette.feather", "vignetteFeather"),
        ("vignette.highlights", "vignetteHighlights"),
        ("grain.amount", "grainAmount"),
        ("grain.size", "grainSize"),
        ("grain.roughness", "grainRoughness"),
        ("calibration.shadows_tint", "shadowTint"),
    ] {
        if let Some(v) = num(path) {
            set(key, json!(v));
        }
    }
    // witbalans
    match get(p, "wb.mode").and_then(Value::as_str) {
        Some("asShot") => {
            set("temperature", json!(0));
            set("tint", json!(0));
        }
        Some("auto") => skipped.push("Automatische witbalans (de witbalans blijft zoals opgenomen)".into()),
        Some(m) if wb_preset(m).is_some() => {
            let (t, tint) = wb_preset(m).unwrap_or_default();
            set("temperature", json!(t));
            set("tint", json!(tint));
        }
        Some(_) => match (num("wb.temp"), get(p, "wb.scale").and_then(Value::as_str)) {
            (Some(t), Some("kelvin")) if t > 0.0 => {
                set("temperature", json!(t.clamp(2000.0, 50000.0)));
                set("tint", json!(num("wb.tint").unwrap_or(0.0)));
            }
            _ => skipped.push("Witbalans als verschuiving (blijft zoals opgenomen)".into()),
        },
        None => {}
    }
    // kleurmixer: alle acht kleuren samen (niet genoemde kleuren = 0)
    for (field, key) in [("hue", "hslHue"), ("sat", "hslSat"), ("lum", "hslLum")] {
        let vals: Vec<Option<f64>> = BANDS.iter().map(|b| num(&format!("mixer.{b}.{field}"))).collect();
        if vals.iter().any(Option::is_some) {
            set(key, json!(vals.iter().map(|v| v.unwrap_or(0.0)).collect::<Vec<_>>()));
        }
    }
    match get(p, "treatment").and_then(Value::as_str) {
        Some("bw") => {
            set("saturation", json!(-100));
            skipped.push("Zwart-wit: benaderd met verzadiging −100 (de grijsmix per kleur wordt niet overgenomen)".into());
        }
        Some("color") | None => {}
        Some(_) => {}
    }
    // tooncurve
    let splits = ["curve.split_shadows", "curve.split_mid", "curve.split_highlights"].map(num);
    if splits.iter().any(Option::is_some) {
        let d = [25.0, 50.0, 75.0];
        set("curveSplits", json!([0, 1, 2].map(|i| splits[i].unwrap_or(d[i]))));
    }
    for (path, key) in [("curve.master", "pointCurve"), ("curve.red", "pointCurveRed"), ("curve.green", "pointCurveGreen"), ("curve.blue", "pointCurveBlue")] {
        if let Some(a) = get(p, path).and_then(Value::as_array) {
            let mut pts: Vec<[f64; 2]> = a
                .iter()
                .filter_map(|q| Some([q.get("x")?.as_f64()? * 255.0, q.get("y")?.as_f64()? * 255.0]))
                .map(|[x, y]| [(x * 10.0).round() / 10.0, (y * 10.0).round() / 10.0])
                .collect();
            pts.sort_by(|a, b| a[0].total_cmp(&b[0]));
            pts.dedup_by(|b, a| b[0] - a[0] < 1.0);
            if pts.len() > 16 {
                skipped.push(format!("Tooncurve met {} punten: ingekort tot 16", pts.len()));
                pts.truncate(16);
            }
            set(key, json!(pts));
        }
    }
    if num("curve.refine_saturation").is_some_and(|v| v != 100.0) {
        skipped.push("Verzadiging verfijnen van de tooncurve".into());
    }
    // kleurgradatie
    for (w, key) in [("shadows", "gradeShadows"), ("midtones", "gradeMidtones"), ("highlights", "gradeHighlights"), ("global", "gradeGlobal")] {
        let (h, sa, l) = (num(&format!("grading.{w}.hue")), num(&format!("grading.{w}.sat")), num(&format!("grading.{w}.lum")));
        if h.is_some() || sa.is_some() || l.is_some() {
            set(key, json!({"hue": h.unwrap_or(0.0), "sat": sa.unwrap_or(0.0), "lum": l.unwrap_or(0.0)}));
        }
    }
    if let Some(st) = get(p, "vignette.style").and_then(Value::as_str)
        && st != "highlightPriority"
        && num("vignette.amount").is_some_and(|v| v != 0.0)
    {
        skipped.push("Stijl van het vignet (altijd 'hooglichten eerst')".into());
    }
    // kalibratie
    let cal = |c: &str| ["red", "green", "blue"].map(|k| num(&format!("calibration.{k}_{c}")));
    for (c, key) in [("hue", "calibrationHue"), ("sat", "calibrationSat")] {
        let v = cal(c);
        if v.iter().any(Option::is_some) {
            set(key, json!(v.map(|x| x.unwrap_or(0.0))));
        }
    }
    // lens en perspectief
    let mut geo = Map::new();
    if get(p, "optics.lens_profile").and_then(Value::as_bool) == Some(true) {
        geo.insert("lensProfile".into(), json!(true));
    }
    for (path, key) in [
        ("optics.distortion", "distortion"),
        ("optics.vignetting", "vignette"),
        ("geometry.vertical", "vertical"),
        ("geometry.horizontal", "horizontal"),
        ("geometry.rotate", "rotate"),
        ("geometry.aspect", "aspect"),
        ("geometry.scale", "scale"),
    ] {
        if let Some(v) = num(path) {
            geo.insert(key.into(), json!(v));
        }
    }
    if let Some(u) = get(p, "geometry.upright").and_then(Value::as_str) {
        let m = match u {
            "level" => "auto",
            "guided" => {
                skipped.push("Rechtzetten met hulplijnen (de lijnen zelf horen bij één foto)".into());
                "off"
            }
            other => other,
        };
        geo.insert("upright".into(), json!(m));
    }
    if !geo.is_empty() {
        set("geometry", Value::Object(geo));
    }
    // wat het craft-model wel kent maar wij (nog) niet
    for (path, what) in [
        ("crop", "Bijsnijden (doe je in de foto zelf)"),
        ("hdr", "HDR-modus"),
        ("optics.remove_ca", "Kleurschifting verwijderen"),
        ("optics.defringe_purple_amount", "Paarse randen verwijderen"),
        ("optics.defringe_green_amount", "Groene randen verwijderen"),
        ("detail.nr_contrast", "Contrast van de ruisreductie"),
        ("detail.nr_color_smoothness", "Gladheid van de kleurruisreductie"),
        ("geometry.offset_x", "Perspectief verschuiven X/Y"),
        ("masks", "Lokale aanpassingen en maskers"),
        ("spots", "Vlekken verwijderen"),
        ("bw_mix", "Grijsmix per kleur"),
    ] {
        if get(p, path).is_some_and(|v| active(path, v)) && !skipped.iter().any(|s| s.starts_with(what)) {
            skipped.push(what.to_string());
        }
    }
    for r in skipped_raw {
        let nl = match r.split([' ', ':', '(']).next().unwrap_or("") {
            "CameraProfile" => "Cameraprofiel (YeluStudio gebruikt zijn eigen kleurprofiel)".to_string(),
            "Look" => "Creatief profiel ('Look')".to_string(),
            "MaskGroupBasedCorrections" | "Mask" => "Lokale aanpassingen en maskers".to_string(),
            "RetouchAreas" => "Vlekken verwijderen".to_string(),
            "LensBlur" => "Lensvervaging".to_string(),
            "Temperature," | "Temperature" => "Witbalans (blijft zoals opgenomen)".to_string(),
            // interne velden van Lightroom zonder zichtbare instelling
            "AllowFilters" | "FilterList" | "GrainSeed" | "ColorVariance" | "ReshapeAmount" | "Glow" => continue,
            k if k.starts_with("Table_") => continue,
            k if k.starts_with("Glow") => "Gloed: richting, spreiding en warmte (alleen de hoeveelheid wordt overgenomen)".to_string(),
            _ => format!("Ook niet overgenomen: {r}"),
        };
        if !skipped.contains(&nl) {
            skipped.push(nl);
        }
    }
    if s.is_empty() {
        return None;
    }
    Some(Imported { name, group, settings: s, skipped, source: source.to_string() })
}

/// Een kleine lezer voor de Lua-tabellen van `.lrtemplate`-bestanden (alleen wat daarin voorkomt:
/// tabellen, getallen, teksten, true/false). Tabellen met sleutels worden objecten, lijsten arrays.
mod lua {
    use serde_json::{Map, Value};

    pub fn parse(src: &str) -> Option<Value> {
        let mut p = P { s: src.as_bytes(), i: 0, depth: 0 };
        // `s = { … }` (soms met `return` ervoor)
        p.ws();
        if p.s[p.i..].starts_with(b"return") {
            p.i += 6;
        }
        p.ws();
        let start = p.i;
        let _ = p.ident();
        p.ws();
        if p.peek() == Some(b'=') {
            p.i += 1;
        } else {
            p.i = start;
        }
        p.ws();
        p.value()
    }

    struct P<'a> {
        s: &'a [u8],
        i: usize,
        depth: usize,
    }

    impl P<'_> {
        fn peek(&self) -> Option<u8> {
            self.s.get(self.i).copied()
        }
        fn ws(&mut self) {
            loop {
                while self.peek().is_some_and(|c| c.is_ascii_whitespace()) {
                    self.i += 1;
                }
                if self.s[self.i.min(self.s.len())..].starts_with(b"--") {
                    if self.s[self.i..].starts_with(b"--[[") {
                        match find(&self.s[self.i..], b"]]") {
                            Some(k) => self.i += k + 2,
                            None => self.i = self.s.len(),
                        }
                    } else {
                        while self.peek().is_some_and(|c| c != b'\n') {
                            self.i += 1;
                        }
                    }
                } else {
                    return;
                }
            }
        }
        fn ident(&mut self) -> Option<String> {
            let st = self.i;
            while self.peek().is_some_and(|c| c.is_ascii_alphanumeric() || c == b'_') {
                self.i += 1;
            }
            (self.i > st).then(|| String::from_utf8_lossy(&self.s[st..self.i]).into_owned())
        }
        fn string(&mut self) -> Option<String> {
            let q = self.peek()?;
            if q == b'[' && self.s[self.i..].starts_with(b"[[") {
                let k = find(&self.s[self.i + 2..], b"]]")?;
                let out = String::from_utf8_lossy(&self.s[self.i + 2..self.i + 2 + k]).into_owned();
                self.i += k + 4;
                return Some(out);
            }
            self.i += 1;
            let mut out = Vec::new();
            while let Some(c) = self.peek() {
                self.i += 1;
                if c == q {
                    return Some(String::from_utf8_lossy(&out).into_owned());
                }
                if c == b'\\' {
                    let e = self.peek()?;
                    self.i += 1;
                    out.push(match e {
                        b'n' => b'\n',
                        b't' => b'\t',
                        other => other,
                    });
                } else {
                    out.push(c);
                }
            }
            None
        }
        fn number(&mut self) -> Option<Value> {
            let st = self.i;
            while self.peek().is_some_and(|c| c.is_ascii_digit() || matches!(c, b'-' | b'+' | b'.' | b'e' | b'E' | b'x' | b'X')) {
                self.i += 1;
            }
            let t = std::str::from_utf8(&self.s[st..self.i]).ok()?;
            let v: f64 = t.parse().ok()?;
            serde_json::Number::from_f64(v).map(Value::Number)
        }
        fn value(&mut self) -> Option<Value> {
            self.ws();
            match self.peek()? {
                b'{' => self.table(),
                b'"' | b'\'' => self.string().map(Value::String),
                b'[' if self.s[self.i..].starts_with(b"[[") => self.string().map(Value::String),
                c if c == b'-' || c == b'.' || c.is_ascii_digit() => self.number(),
                _ => match self.ident()?.as_str() {
                    "true" => Some(Value::Bool(true)),
                    "false" => Some(Value::Bool(false)),
                    "nil" => Some(Value::Null),
                    // LOC "$$$/…=Tekst" en dergelijke functieaanroepen: de tekst erin
                    _ => {
                        self.ws();
                        if self.peek() == Some(b'(') {
                            self.i += 1;
                            let v = self.value();
                            self.ws();
                            if self.peek() == Some(b')') {
                                self.i += 1;
                            }
                            v.map(|v| match v {
                                Value::String(s) => Value::String(s.rsplit_once('=').map_or(s.clone(), |(_, t)| t.to_string())),
                                o => o,
                            })
                        } else {
                            Some(Value::Null)
                        }
                    }
                },
            }
        }
        fn table(&mut self) -> Option<Value> {
            self.depth += 1;
            if self.depth > 64 {
                return None;
            }
            self.i += 1; // {
            let mut obj = Map::new();
            let mut arr = Vec::new();
            loop {
                self.ws();
                match self.peek()? {
                    b'}' => {
                        self.i += 1;
                        break;
                    }
                    b',' | b';' => {
                        self.i += 1;
                        continue;
                    }
                    _ => {}
                }
                // sleutel = waarde, ["sleutel"] = waarde, of alleen een waarde
                let save = self.i;
                let key = if self.peek() == Some(b'[') && !self.s[self.i..].starts_with(b"[[") {
                    self.i += 1;
                    self.ws();
                    let k = match self.peek()? {
                        b'"' | b'\'' => self.string()?,
                        _ => self.number()?.to_string(),
                    };
                    self.ws();
                    if self.peek() != Some(b']') {
                        return None;
                    }
                    self.i += 1;
                    Some(k)
                } else {
                    self.ident()
                };
                self.ws();
                if let Some(k) = key.filter(|_| self.peek() == Some(b'=') && self.s.get(self.i + 1) != Some(&b'=')) {
                    self.i += 1;
                    let v = self.value()?;
                    obj.insert(k, v);
                } else {
                    self.i = save;
                    arr.push(self.value()?);
                }
            }
            self.depth -= 1;
            Some(if obj.is_empty() { Value::Array(arr) } else { Value::Object(obj) })
        }
    }

    fn find(h: &[u8], n: &[u8]) -> Option<usize> {
        h.windows(n.len()).position(|w| w == n)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const XMP: &str = r#"<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
 crs:Exposure2012="+0.50" crs:Contrast2012="+20" crs:Texture="10" crs:SaturationAdjustmentBlue="-30"
 crs:ColorGradeMidtoneHue="40" crs:ColorGradeMidtoneSat="15" crs:PostCropVignetteAmount="-12" crs:GrainAmount="8"
 crs:WhiteBalance="Daylight" crs:CameraProfile="Camera Standard">
 <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Zacht warm</rdf:li></rdf:Alt></crs:Name>
 <crs:ToneCurvePV2012><rdf:Seq><rdf:li>0, 0</rdf:li><rdf:li>128, 140</rdf:li><rdf:li>255, 255</rdf:li></rdf:Seq></crs:ToneCurvePV2012>
</rdf:Description></rdf:RDF></x:xmpmeta>"#;

    #[test]
    fn xmp_preset_wordt_onze_instellingen() {
        let p = from_xmp(XMP, "bestand", "Groep").expect("xmp").expect("preset");
        assert_eq!(p.name, "Zacht warm");
        let s = &p.settings;
        assert_eq!(s["exposure"], json!(0.5));
        assert_eq!(s["contrast"], json!(20.0));
        assert_eq!(s["hslSat"][5], json!(-30.0));
        assert_eq!(s["gradeMidtones"]["hue"], json!(40.0));
        assert_eq!(s["temperature"], json!(5500.0));
        assert_eq!(s["pointCurve"].as_array().map(Vec::len), Some(3));
        assert!(!s.contains_key("shadows"), "alleen wat de preset noemt");
        assert!(p.skipped.iter().any(|x| x.starts_with("Cameraprofiel")), "{:?}", p.skipped);
    }

    #[test]
    fn lrtemplate_wordt_gelezen() {
        let src = r#"s = {
	id = "6F2D3A",
	internalName = "Oud warm",
	title = "Oud warm",
	type = "Develop",
	value = {
		settings = {
			Exposure2012 = -0.3,
			Highlights2012 = -40,
			Vibrance = 15,
			ToneCurvePV2012 = { 0, 0, 64, 56, 192, 200, 255, 255, },
			ConvertToGrayscale = false,
			ProcessVersion = "10.0",
		},
		uuid = "ABC",
	},
	version = 0,
}"#;
        let p = from_lrtemplate(src, "x", "Groep").expect("lua").expect("preset");
        assert_eq!(p.name, "Oud warm");
        assert_eq!(p.settings["exposure"], json!(-0.3));
        assert_eq!(p.settings["highlights"], json!(-40.0));
        assert_eq!(p.settings["vibrance"], json!(15.0));
        assert_eq!(p.settings["pointCurve"].as_array().map(Vec::len), Some(4));
    }

    #[test]
    fn kapotte_bestanden_geven_een_fout_en_geen_paniek() {
        for bad in ["", "s = {", "s = { value = { settings = { A = \"x } } }", "{{{{{{{{", "\u{0}\u{1}"] {
            let _ = from_lrtemplate(bad, "x", "g");
            let _ = from_xmp(bad, "x", "g");
        }
        let deep = "s = ".to_string() + &"{".repeat(10_000);
        assert!(from_lrtemplate(&deep, "x", "g").is_err());
    }
}

#[cfg(test)]
mod echte_sidecars {
    /// `YELU_XMP_DIR=<map> cargo test --release echte_xmp -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn echte_xmp() {
        let dir = std::env::var("YELU_XMP_DIR").expect("YELU_XMP_DIR");
        for e in std::fs::read_dir(dir).unwrap() {
            let p = e.unwrap().path();
            if p.extension().and_then(|x| x.to_str()).map(|x| x.eq_ignore_ascii_case("xmp")) != Some(true) {
                continue;
            }
            let r = super::import_file(&p).unwrap();
            for i in r {
                println!("{}: {} instellingen, overgeslagen: {:?}", p.display(), i.settings.len(), i.skipped);
                println!("  {}", serde_json::to_string(&i.settings).unwrap());
            }
        }
    }
}
