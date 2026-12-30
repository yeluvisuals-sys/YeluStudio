//! Snellere rekenmotoren voor AI: OpenVINO (Intel) op de videokaart of processor, en DirectML.
//!
//! De gewone motor (ONNX Runtime op de processor) blijft de basis. Een model dat daar merkbaar tijd kost, wordt
//! genoteerd (alleen de vorm van de invoer, nooit een foto). Op een rustig moment meet een apart proces met ruis welke
//! motor hier het snelst is én hetzelfde antwoord geeft. Pas dan gebruikt de app die. Het openen van een model op de
//! videokaart duurt de eerste keer lang; dat gebeurt in datzelfde aparte proces en wordt op schijf bewaard.
use crate::ai::{self, Input};
use anyhow::{Result, anyhow};
use openvino::{CompiledModel, Core, DeviceType, ElementType, InferRequest, PropertyKey, RwPropertyKey, Shape, Tensor};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

pub type Outputs = HashMap<String, (Vec<i64>, Vec<f32>)>;

/// Zo lang moet een model op de gewone motor duren voor een andere motor de moeite is.
const WORTH_MS: f64 = 300.0;
/// Zoveel sneller moet een andere motor zijn.
const MIN_GAIN: f64 = 1.3;
/// Zoveel mag het antwoord hoogstens afwijken (gemiddeld, tegenover de grootte van het antwoord).
const MAX_DIFF: f64 = 0.03;
/// Hoeveel verschillende invoermaten we per model bijhouden.
const MAX_SHAPES: usize = 4;

/// Map voor notities en geopende modellen; leeg = alleen de gewone motor.
static DIR: Mutex<Option<PathBuf>> = Mutex::new(None);
/// Gekozen motor per notitie, met de namen van de uitvoer (OpenVINO geeft soms een andere naam terug)
type Choice = (Engine, Vec<String>);
static CHOICES: OnceLock<Mutex<HashMap<String, Choice>>> = OnceLock::new();
static OV: OnceLock<std::result::Result<Mutex<Core>, String>> = OnceLock::new();
static OPEN: OnceLock<Mutex<HashMap<(String, Engine), (CompiledModel, InferRequest)>>> = OnceLock::new();

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Engine {
    Ort,
    Dml,
    OvCpu,
    OvGpu,
}
impl Engine {
    fn name(self) -> &'static str {
        match self {
            Engine::Ort => "ort",
            Engine::Dml => "dml",
            Engine::OvCpu => "ov-cpu",
            Engine::OvGpu => "ov-gpu",
        }
    }
    fn parse(s: &str) -> Engine {
        [Engine::Dml, Engine::OvCpu, Engine::OvGpu].into_iter().find(|e| e.name() == s).unwrap_or(Engine::Ort)
    }
}

/// Zet de map (of zet de snellere motoren uit) en leest de keuzes opnieuw.
pub fn configure(to: Option<PathBuf>) {
    dir(); // de omgeving telt alleen bij de start
    if let Ok(mut d) = DIR.lock() {
        *d = to;
    }
    if let Some(Ok(mut c)) = CHOICES.get().map(|c| c.lock()) {
        c.clear();
    }
    unload();
}

pub fn unload() {
    if let Some(Ok(mut m)) = OPEN.get().map(|m| m.lock()) {
        m.clear();
    }
}

/// De map: gezet met `configure`, anders uit de omgeving (zo blijft de keuze gelden als de motor herstart).
fn dir() -> Option<PathBuf> {
    static START: std::sync::Once = std::sync::Once::new();
    let mut d = DIR.lock().ok()?;
    START.call_once(|| {
        if d.is_none() {
            *d = std::env::var_os("YELU_AI_DIR").filter(|v| !v.is_empty()).map(PathBuf::from);
        }
    });
    d.clone()
}

fn shape_of(i: &Input) -> (&'static str, &[i64]) {
    match i {
        Input::F32(s, _) => ("f32", s),
        Input::I64(s, _) => ("i64", s),
        Input::I32(s, _) => ("i32", s),
        Input::F16(s, _) => ("f16", s),
    }
}

/// Naam van de notitie: map en bestand van het model, grootte en de vorm van de invoer.
fn key(model: &Path, inputs: &[(&str, Input)]) -> String {
    let part = |p: Option<&std::ffi::OsStr>| p.map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let up = part(model.parent().and_then(|p| p.file_name()));
    let upup = part(model.parent().and_then(|p| p.parent()).and_then(|p| p.file_name()));
    let bytes = std::fs::metadata(model).map(|m| m.len()).unwrap_or(0);
    let shapes: Vec<String> = inputs
        .iter()
        .map(|(_, i)| shape_of(i).1.iter().map(|v| v.to_string()).collect::<Vec<_>>().join("x"))
        .collect();
    format!("{upup}-{up}-{}-{bytes}-{}", part(model.file_stem()), shapes.join("_"))
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect()
}

fn names(v: &Value) -> Vec<String> {
    v["outputs"].as_array().into_iter().flatten().filter_map(|n| n.as_str().map(String::from)).collect()
}

fn choice(k: &str) -> Choice {
    let ort = || (Engine::Ort, vec![]);
    let Some(d) = dir() else { return ort() };
    let Ok(mut c) = CHOICES.get_or_init(Default::default).lock() else { return ort() };
    c.entry(k.to_string()).or_insert_with(|| {
        // de vorige keer liep het hierop vast: niet meer proberen
        if d.join(format!("{k}.bezig")).exists() {
            return ort();
        }
        let v = std::fs::read(d.join(format!("{k}.json"))).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
        v.map_or_else(ort, |v| (Engine::parse(v["engine"].as_str().unwrap_or("")), names(&v)))
    })
    .clone()
}

/// Draait het model op de snellere motor die voor deze invoer gekozen is. None = de gewone motor gebruiken.
pub fn run(model: &Path, inputs: &[(&str, Input)]) -> Option<Outputs> {
    let d = dir()?;
    let k = key(model, inputs);
    let (e, names) = choice(&k);
    if e == Engine::Ort {
        return None;
    }
    let first = !OPEN.get_or_init(Default::default).lock().ok()?.contains_key(&(k.clone(), e));
    let mark = d.join(format!("{k}.bezig"));
    if first {
        std::fs::write(&mark, b"").ok();
    }
    let r = run_on(e, model, inputs, &k, Some(&d), &names);
    if first {
        std::fs::remove_file(&mark).ok();
    }
    r.map_err(|err| {
        eprintln!("{} lukte niet voor {k}: {err:#}", e.name());
        if let Ok(mut c) = CHOICES.get_or_init(Default::default).lock() {
            c.insert(k, (Engine::Ort, vec![]));
        }
    })
    .ok()
}

/// Onthoudt dat dit model hier tijd kost, zodat het op een rustig moment gemeten wordt.
pub fn note(model: &Path, inputs: &[(String, &'static str, Vec<i64>)], k: &str, ms: f64) {
    let Some(d) = dir() else { return };
    // tekst als invoer heeft elke keer een andere lengte: daar valt niets voor te bereiden
    if ms < WORTH_MS || inputs.iter().any(|i| i.1 == "i64") {
        return;
    }
    let p = d.join(format!("{k}.json"));
    if p.exists() || d.join(format!("{k}.bezig")).exists() {
        return;
    }
    std::fs::create_dir_all(&d).ok();
    let m = model.to_string_lossy();
    if notes(&d).iter().filter(|(_, v)| v["model"].as_str() == Some(&m)).count() >= MAX_SHAPES {
        return;
    }
    let ins: Vec<Value> = inputs.iter().map(|(n, t, s)| json!({"name": n, "type": t, "shape": s})).collect();
    std::fs::write(p, json!({"model": m, "inputs": ins}).to_string()).ok();
}

pub fn describe_inputs(inputs: &[(&str, Input)]) -> Vec<(String, &'static str, Vec<i64>)> {
    inputs
        .iter()
        .map(|(n, i)| {
            let (t, s) = shape_of(i);
            (n.to_string(), t, s.to_vec())
        })
        .collect()
}
pub fn key_of(model: &Path, inputs: &[(&str, Input)]) -> Option<String> {
    dir().map(|_| key(model, inputs))
}

fn notes(d: &Path) -> Vec<(PathBuf, Value)> {
    let mut v: Vec<_> = std::fs::read_dir(d)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "json"))
        .filter_map(|p| Some((p.clone(), serde_json::from_slice(&std::fs::read(&p).ok()?).ok()?)))
        .collect();
    v.sort_by(|a, b| a.0.cmp(&b.0));
    v
}

/// Modellen met een vaste invoer: die kunnen gemeten worden voor je ze de eerste keer gebruikt.
fn seed(models: &[PathBuf]) {
    let img = |n: &str, s: i64| (n.to_string(), "f32", vec![1, 3, s, s]);
    let known: [(&str, Vec<(String, &'static str, Vec<i64>)>); 9] = [
        ("sam2-small/vision_encoder.onnx", vec![img("pixel_values", 1024)]),
        ("birefnet-lite/model.onnx", vec![img("input_image", 1024)]),
        ("lama/lama_fp32.onnx", vec![img("image", 512), ("mask".into(), "f32", vec![1, 1, 512, 512])]),
        ("scunet/scunet_color_real_psnr.onnx", vec![img("input", 256)]),
        ("realesr-general/realesr-general-x4v3.onnx", vec![img("input", 256)]),
        ("sd15-inpaint/vae_encoder/model.onnx", vec![("sample".into(), "f16", vec![1, 3, 512, 512])]),
        ("sd15-inpaint/vae_decoder/model.onnx", vec![("latent_sample".into(), "f16", vec![1, 4, 64, 64])]),
        (
            "sd15-inpaint/unet-snel/model.onnx",
            vec![
                ("sample".into(), "f16", vec![1, 9, 64, 64]),
                ("timestep".into(), "f16", vec![1]),
                ("encoder_hidden_states".into(), "f16", vec![1, 77, 768]),
            ],
        ),
        (
            "sd15-inpaint/unet/model.onnx",
            vec![
                ("sample".into(), "f16", vec![2, 9, 64, 64]),
                ("timestep".into(), "f16", vec![2]),
                ("encoder_hidden_states".into(), "f16", vec![2, 77, 768]),
            ],
        ),
    ];
    for root in models {
        for (file, ins) in &known {
            let p = file.split('/').fold(root.clone(), |p, s| p.join(s));
            if p.exists() {
                let fake: Vec<(&str, Input)> = ins.iter().map(|(n, t, s)| (n.as_str(), empty(t, s))).collect();
                note(&p, ins, &key(&p, &fake), f64::INFINITY);
            }
        }
    }
}
fn empty(t: &str, s: &[i64]) -> Input {
    if t == "f16" { Input::F16(s.to_vec(), vec![]) } else { Input::F32(s.to_vec(), vec![]) }
}

/// Ruis met de juiste vorm (een tijdstap krijgt een gewone waarde).
fn noise(name: &str, t: &str, shape: &[i64]) -> Option<Input> {
    let n = shape.iter().product::<i64>().max(0) as usize;
    let mut x = 0x2545_F491_4F6C_DD1Du64;
    let mut next = || {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        (x >> 40) as f32 / (1u64 << 24) as f32
    };
    let v: Vec<f32> = if name == "timestep" {
        vec![500.0; n]
    } else if name == "mask" {
        (0..n).map(|i| if (i / 97) % 3 == 0 { 1.0 } else { 0.0 }).collect()
    } else {
        (0..n).map(|_| next()).collect()
    };
    match t {
        "f32" => Some(Input::F32(shape.to_vec(), v)),
        "f16" => Some(Input::F16(shape.to_vec(), v.into_iter().map(half::f16::from_f32).collect())),
        "i32" => Some(Input::I32(shape.to_vec(), vec![1; n])),
        _ => None,
    }
}

/// Gemiddeld verschil tussen twee antwoorden, tegenover de grootte van het eerste; het slechtste onderdeel telt.
fn difference(a: &Outputs, b: &Outputs) -> f64 {
    if a.len() != b.len() {
        return f64::INFINITY;
    }
    a.iter()
        .map(|(n, (s, x))| match b.get(n) {
            Some((s2, y)) if s == s2 && x.len() == y.len() => {
                let d: f64 = x.iter().zip(y).map(|(p, q)| (*p as f64 - *q as f64).abs()).sum();
                let m: f64 = x.iter().map(|p| (*p as f64).abs()).sum();
                let r = d / (m + 1e-9 * x.len() as f64);
                if r.is_finite() { r } else { f64::INFINITY }
            }
            _ => f64::INFINITY,
        })
        .fold(0.0, f64::max)
}

/// De snelste motor met hetzelfde antwoord, als die duidelijk wint.
fn pick(ort_ms: f64, tried: &[(Engine, f64, f64)]) -> Engine {
    tried
        .iter()
        .filter(|(_, ms, diff)| *diff <= MAX_DIFF && ort_ms / ms >= MIN_GAIN)
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .map_or(Engine::Ort, |t| t.0)
}

/// Meet het eerstvolgende model dat nog geen keuze heeft (apart proces). Geeft terug hoeveel er nog overblijven.
pub fn prepare(d: &Path, models: &[PathBuf], version: &str) -> Result<Value> {
    configure(Some(d.to_path_buf()));
    std::fs::create_dir_all(d)?;
    seed(models);
    let todo: Vec<_> = notes(d).into_iter().filter(|(_, v)| v["version"].as_str() != Some(version)).collect();
    let Some((file, mut v)) = todo.first().cloned() else {
        return Ok(json!({"ok": true, "left": 0}));
    };
    let model = PathBuf::from(v["model"].as_str().unwrap_or_default());
    if !model.exists() {
        std::fs::remove_file(&file).ok();
        return Ok(json!({"ok": true, "left": todo.len() - 1}));
    }
    // eerst opschrijven: loopt de computer hierop vast, dan proberen we het niet opnieuw
    v["version"] = json!(version);
    v["engine"] = json!("ort");
    std::fs::write(&file, v.to_string())?;
    let k = file.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    std::fs::remove_file(d.join(format!("{k}.bezig"))).ok();
    let outputs = ai::output_names(&model)?;
    v["outputs"] = json!(outputs);
    let make = || -> Option<Vec<(String, Input)>> {
        v["inputs"]
            .as_array()?
            .iter()
            .map(|i| {
                let n = i["name"].as_str()?;
                let s: Vec<i64> = i["shape"].as_array()?.iter().filter_map(|x| x.as_i64()).collect();
                Some((n.to_string(), noise(n, i["type"].as_str()?, &s)?))
            })
            .collect()
    };
    let time = |e: Engine| -> Result<(f64, f64, Outputs)> {
        let ins = make().ok_or_else(|| anyhow!("ongeldige notitie"))?;
        let ins: Vec<(&str, Input)> = ins.iter().map(|(n, i)| (n.as_str(), i.clone())).collect();
        let t = Instant::now();
        let mut out = run_on(e, &model, &ins, &k, Some(d), &outputs)?;
        let opened = t.elapsed().as_secs_f64() * 1000.0;
        let mut ms = f64::INFINITY;
        for _ in 0..2 {
            let t = Instant::now();
            out = run_on(e, &model, &ins, &k, Some(d), &outputs)?;
            ms = ms.min(t.elapsed().as_secs_f64() * 1000.0);
        }
        Ok((ms, opened, out))
    };
    let (ort_ms, _, want) = time(Engine::Ort)?;
    ai::unload_all();
    let mut tried = Vec::new();
    let mut log = json!({"ort": {"ms": ort_ms.round()}});
    for e in [Engine::OvGpu, Engine::Dml, Engine::OvCpu] {
        match time(e) {
            Ok((ms, opened, out)) => {
                let diff = difference(&want, &out);
                log[e.name()] = json!({"ms": ms.round(), "open": opened.round(), "diff": if diff.is_finite() { diff } else { 9.0 }});
                tried.push((e, ms, diff));
            }
            Err(err) => log[e.name()] = json!({"error": format!("{err:#}").chars().take(300).collect::<String>()}),
        }
        unload();
        ai::unload_all();
        // wint OpenVINO op de videokaart, dan hoeft de rest niet meer: die was op de laptop nergens sneller
        if e == Engine::OvGpu && pick(ort_ms, &tried) == e {
            break;
        }
    }
    let e = pick(ort_ms, &tried);
    v["engine"] = json!(e.name());
    v["tried"] = log;
    std::fs::write(&file, v.to_string())?;
    Ok(json!({"ok": true, "left": todo.len() - 1, "model": k, "engine": e.name()}))
}

/// Overzicht voor Voorkeuren: per notitie de motor en de tijden.
pub fn overview(d: &Path) -> Value {
    Value::Array(notes(d).into_iter().map(|(_, v)| json!({"model": v["model"], "engine": v["engine"], "tried": v["tried"], "version": v["version"]})).collect())
}

fn run_on(e: Engine, model: &Path, inputs: &[(&str, Input)], k: &str, d: Option<&Path>, names: &[String]) -> Result<Outputs> {
    match e {
        Engine::Ort => ai::run_ort(model, inputs, false).map(|r| r.0),
        Engine::Dml => ai::run_ort(model, inputs, true).map(|r| r.0),
        _ => run_ov(e, model, inputs, k, d, names),
    }
}

/// Waar openvino_c staat: naast de beeldmotor, of via YELU_OPENVINO (tests).
fn library() -> PathBuf {
    if let Ok(p) = std::env::var("YELU_OPENVINO") {
        return PathBuf::from(p);
    }
    let name = if cfg!(windows) { "openvino_c.dll" } else { "libopenvino_c.so" };
    std::env::current_exe().ok().and_then(|e| e.parent().map(|d| d.join(name))).unwrap_or_else(|| PathBuf::from(name))
}

fn core() -> Result<&'static Mutex<Core>> {
    OV.get_or_init(|| {
        let p = library();
        if !p.exists() {
            return Err("OpenVINO staat niet bij deze installatie".to_string());
        }
        openvino_sys::library::load_from(p)?;
        Core::new().map(Mutex::new).map_err(|e| e.to_string())
    })
    .as_ref()
    .map_err(|e| anyhow!(e.clone()))
}

fn bytes_of<T>(v: &[T]) -> &[u8] {
    // SAFETY: alleen gebruikt voor f32, i64, i32 en f16, zonder opvulling
    unsafe { std::slice::from_raw_parts(v.as_ptr().cast(), std::mem::size_of_val(v)) }
}

fn run_ov(e: Engine, model: &Path, inputs: &[(&str, Input)], k: &str, d: Option<&Path>, names: &[String]) -> Result<Outputs> {
    let mut open = OPEN.get_or_init(Default::default).lock().map_err(|_| anyhow!("AI-modellen vergrendeld"))?;
    let id = (k.to_string(), e);
    if !open.contains_key(&id) {
        let mut core = core()?.lock().map_err(|_| anyhow!("OpenVINO vergrendeld"))?;
        let gpu = e == Engine::OvGpu;
        let device = if gpu { DeviceType::GPU } else { DeviceType::CPU };
        if gpu && core.get_property(&DeviceType::GPU, &PropertyKey::DeviceFullName).is_err() {
            return Err(anyhow!("geen geschikte videokaart"));
        }
        core.set_property(&device, &RwPropertyKey::HintPerformanceMode, "LATENCY")?;
        if gpu {
            if let Some(d) = d {
                core.set_property(&device, &RwPropertyKey::CacheDir, &d.join("openvino").to_string_lossy())?;
            }
        } else {
            // volle precisie: processors met bf16 rekenen anders ongemerkt grover
            core.set_property(&device, &RwPropertyKey::HintInferencePrecision, "f32")?;
        }
        let mut m = core.read_model_from_file(&model.to_string_lossy(), "")?;
        let shapes = inputs.iter().map(|(n, i)| Ok((*n, openvino::PartialShape::new_static(shape_of(i).1.len() as i64, shape_of(i).1)?))).collect::<Result<Vec<_>>>()?;
        m.reshape(&shapes.iter().map(|(n, s)| (*n, s)).collect::<Vec<_>>())?;
        let c = core.compile_model(&m, device)?;
        let r = c.create_infer_request()?;
        open.insert(id.clone(), (c, r));
    }
    let (c, r) = open.get_mut(&id).expect("net toegevoegd");
    for (n, i) in inputs {
        let (t, data) = match i {
            Input::F32(_, v) => (ElementType::F32, bytes_of(v)),
            Input::I64(_, v) => (ElementType::I64, bytes_of(v)),
            Input::I32(_, v) => (ElementType::I32, bytes_of(v)),
            Input::F16(_, v) => (ElementType::F16, bytes_of(v)),
        };
        let mut x = Tensor::new(t, &Shape::new(shape_of(i).1)?)?;
        let raw = x.get_raw_data_mut()?;
        if raw.len() != data.len() {
            return Err(anyhow!("invoer {n} heeft een onverwachte grootte"));
        }
        raw.copy_from_slice(data);
        r.set_tensor(n, &x)?;
    }
    r.infer()?;
    if c.get_output_size()? != names.len() {
        return Err(anyhow!("onverwacht aantal uitvoeren"));
    }
    let mut res = HashMap::new();
    for (i, name) in names.iter().enumerate() {
        let t = r.get_output_tensor_by_index(i)?;
        let shape = t.get_shape()?.get_dimensions().to_vec();
        let raw = t.get_raw_data()?;
        let v: Vec<f32> = match t.get_element_type()? {
            ElementType::F32 => raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect(),
            ElementType::F16 => raw.chunks_exact(2).map(|b| half::f16::from_le_bytes([b[0], b[1]]).to_f32()).collect(),
            _ => continue,
        };
        res.insert(name.clone(), (shape, v));
    }
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kiest_alleen_een_motor_die_wint_en_hetzelfde_geeft() {
        let t = [(Engine::OvGpu, 900.0, 2.7), (Engine::OvCpu, 1589.0, 0.00003)];
        assert_eq!(pick(2147.0, &t), Engine::OvCpu, "lama: videokaart geeft een fout beeld");
        assert_eq!(pick(1459.0, &[(Engine::OvGpu, 505.0, 0.004), (Engine::OvCpu, 992.0, 0.0)]), Engine::OvGpu);
        assert_eq!(pick(325.0, &[(Engine::OvCpu, 330.0, 0.0)]), Engine::Ort);
    }

    #[test]
    fn verschil_ziet_een_ander_antwoord() {
        let o = |v: Vec<f32>| HashMap::from([("y".to_string(), (vec![2], v))]);
        assert_eq!(difference(&o(vec![1.0, 2.0]), &o(vec![1.0, 2.0])), 0.0);
        assert!(difference(&o(vec![1.0, 2.0]), &o(vec![1.0, f32::NAN])) > MAX_DIFF);
        assert!(difference(&o(vec![1.0, 2.0]), &HashMap::new()) > MAX_DIFF);
    }

    /// Met de echte OpenVINO: YELU_OPENVINO=…/libopenvino_c.so YELU_ORT_DYLIB=… cargo test openvino_ -- --ignored
    #[test]
    #[ignore]
    fn openvino_voorbereiden_en_gebruiken() {
        let d = std::env::temp_dir().join(format!("yelu-fast-{}", std::process::id()));
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../models");
        let mut left = 9;
        while left > 0 {
            let r = prepare(&d, std::slice::from_ref(&root), "t").unwrap();
            println!("{r}");
            left = r["left"].as_u64().unwrap();
        }
        println!("{:#}", overview(&d));
        let model = root.join("scunet/scunet_color_real_psnr.onnx");
        let ins = || vec![("input", noise("input", "f32", &[1, 3, 256, 256]).unwrap())];
        let want = ai::run_ort(&model, &ins(), false).unwrap().0;
        let k = key(&model, &ins());
        let got = run_ov(Engine::OvCpu, &model, &ins(), &k, None, &ai::output_names(&model).unwrap()).unwrap();
        assert!(difference(&want, &got) < 0.001);
        assert!(got.contains_key("output"));
        assert_eq!(choice(&k).0, Engine::OvCpu, "de meting koos OpenVINO");
        assert!(run(&model, &ins()).is_some());
        std::fs::remove_dir_all(&d).ok();
    }
}
