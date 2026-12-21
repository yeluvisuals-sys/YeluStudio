//! Lokale AI: ONNX-modellen draaien op deze computer met ONNX Runtime (MIT), geladen als DLL.
//! Er gaat nooit een beeld naar buiten. De modellen zelf downloadt de app (met toestemming) naar
//! een map van de gebruiker; hier laden en draaien we ze alleen.
use anyhow::{Result, anyhow};
use ort::session::{Session, builder::GraphOptimizationLevel};
use ort::value::Tensor;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

static RUNTIME: OnceLock<std::result::Result<String, String>> = OnceLock::new();
static SESSIONS: OnceLock<Mutex<HashMap<PathBuf, Session>>> = OnceLock::new();

/// Waar de ONNX Runtime-bibliotheek staat: naast de beeldmotor, of via YELU_ORT_DYLIB (tests).
fn runtime_path() -> PathBuf {
    if let Ok(p) = std::env::var("YELU_ORT_DYLIB") {
        return PathBuf::from(p);
    }
    let name = if cfg!(windows) { "onnxruntime.dll" } else { "libonnxruntime.so" };
    std::env::current_exe().ok().and_then(|e| e.parent().map(|d| d.join(name))).unwrap_or_else(|| PathBuf::from(name))
}

/// Laadt ONNX Runtime één keer. Geeft de versie terug, of een begrijpelijke fout.
pub fn runtime() -> Result<String> {
    let r = RUNTIME.get_or_init(|| {
        let p = runtime_path();
        if !p.exists() {
            return Err(format!("De AI-rekenmotor ontbreekt ({}). Installeer YeluStudio opnieuw.", p.display()));
        }
        ort::init_from(p.to_string_lossy().to_string()).with_name("yelustudio").commit().map_err(|e| format!("AI-rekenmotor kon niet starten: {e}"))?;
        Ok(ort::info().to_string())
    });
    r.clone().map_err(|e| anyhow!(e))
}

fn threads() -> usize {
    std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4)
}

/// Opent (of hergebruikt) een model. Een model blijft geladen tot `unload`.
fn with_session<T>(model: &Path, f: impl FnOnce(&mut Session) -> Result<T>) -> Result<T> {
    runtime()?;
    if !model.exists() {
        return Err(anyhow!("AI-model niet gevonden: {}", model.display()));
    }
    let map = SESSIONS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut map = map.lock().map_err(|_| anyhow!("AI-modellen vergrendeld"))?;
    if !map.contains_key(model) {
        let s = Session::builder()?
            .with_optimization_level(GraphOptimizationLevel::Level3)?
            .with_intra_threads(threads())?
            .commit_from_file(model)
            .map_err(|e| anyhow!("AI-model kon niet geladen worden ({}): {e}", model.display()))?;
        map.insert(model.to_path_buf(), s);
    }
    f(map.get_mut(model).expect("net toegevoegd"))
}

/// Laat alle geladen modellen los (geheugen vrijmaken).
pub fn unload_all() {
    if let Some(m) = SESSIONS.get()
        && let Ok(mut m) = m.lock()
    {
        m.clear();
    }
}

/// Een tensor met kommagetallen of gehele getallen voor de invoer van een model.
pub enum Input {
    F32(Vec<i64>, Vec<f32>),
    I64(Vec<i64>, Vec<i64>),
}

/// Draait een model met benoemde invoer en geeft alle float-uitvoer terug (naam → vorm, waarden).
pub fn run(model: &Path, inputs: Vec<(&str, Input)>) -> Result<HashMap<String, (Vec<i64>, Vec<f32>)>> {
    with_session(model, |s| {
        let mut vals: Vec<(String, ort::session::SessionInputValue<'_>)> = Vec::new();
        for (name, inp) in inputs {
            let v: ort::session::SessionInputValue<'_> = match inp {
                Input::F32(shape, data) => Tensor::from_array((shape, data.into_boxed_slice()))?.into(),
                Input::I64(shape, data) => Tensor::from_array((shape, data.into_boxed_slice()))?.into(),
            };
            vals.push((name.to_string(), v));
        }
        let out = s.run(vals)?;
        let mut res = HashMap::new();
        for (name, v) in out.iter() {
            if let Ok((shape, data)) = v.try_extract_tensor::<f32>() {
                res.insert(name.to_string(), (shape.iter().copied().collect(), data.to_vec()));
            }
        }
        Ok(res)
    })
}

/// Namen en vormen van de in- en uitvoer van een model (voor controle en tests).
pub fn describe(model: &Path) -> Result<serde_json::Value> {
    with_session(model, |s| {
        let ins: Vec<_> = s.inputs.iter().map(|i| serde_json::json!({"name": i.name, "type": format!("{:?}", i.input_type)})).collect();
        let outs: Vec<_> = s.outputs.iter().map(|o| serde_json::json!({"name": o.name, "type": format!("{:?}", o.output_type)})).collect();
        Ok(serde_json::json!({"inputs": ins, "outputs": outs}))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Een klein testmodel (y = 2x + 1) gemaakt met scripts/ai_testmodel.py.
    /// `YELU_ORT_DYLIB=... YELU_AI_TESTMODEL=... cargo test --release ai_ -- --ignored`
    #[test]
    #[ignore]
    fn ai_klein_model() {
        let m = PathBuf::from(std::env::var("YELU_AI_TESTMODEL").expect("YELU_AI_TESTMODEL"));
        println!("runtime {}", runtime().expect("runtime"));
        println!("{}", describe(&m).expect("describe"));
        let out = run(&m, vec![("x", Input::F32(vec![1, 4], vec![0.0, 1.0, 2.0, 3.0]))]).expect("run");
        let (shape, y) = &out["y"];
        assert_eq!(shape, &vec![1, 4]);
        assert_eq!(y, &vec![1.0, 3.0, 5.0, 7.0]);
    }
}
