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
static SESSIONS: OnceLock<Mutex<HashMap<(PathBuf, bool), Session>>> = OnceLock::new();

/// Waar de ONNX Runtime-bibliotheek staat: naast de beeldmotor, of via YELU_ORT_DYLIB (tests).
fn runtime_path() -> PathBuf {
    if let Ok(p) = std::env::var("YELU_ORT_DYLIB") {
        return PathBuf::from(p);
    }
    let name = if cfg!(windows) {
        "onnxruntime.dll"
    } else {
        "libonnxruntime.so"
    };
    std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(|d| d.join(name)))
        .unwrap_or_else(|| PathBuf::from(name))
}

/// Laadt ONNX Runtime één keer. Geeft de versie terug, of een begrijpelijke fout.
pub fn runtime() -> Result<String> {
    let r = RUNTIME.get_or_init(|| {
        let p = runtime_path();
        if !p.exists() {
            return Err(format!(
                "De AI-rekenmotor ontbreekt ({}). Installeer YeluStudio opnieuw.",
                p.display()
            ));
        }
        ort::init_from(p.to_string_lossy().to_string())
            .with_name("yelustudio")
            .commit()
            .map_err(|e| format!("AI-rekenmotor kon niet starten: {e}"))?;
        Ok(ort::info().to_string())
    });
    r.clone().map_err(|e| anyhow!(e))
}

fn threads() -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
}

/// Opent (of hergebruikt) een model. Een model blijft geladen tot `unload`.
fn with_session<T>(model: &Path, dml: bool, f: impl FnOnce(&mut Session) -> Result<T>) -> Result<T> {
    runtime()?;
    if !model.exists() {
        return Err(anyhow!("AI-model niet gevonden: {}", model.display()));
    }
    let map = SESSIONS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut map = map.lock().map_err(|_| anyhow!("AI-modellen vergrendeld"))?;
    let id = (model.to_path_buf(), dml);
    if !map.contains_key(&id) {
        let s = Session::builder()?
            .with_optimization_level(GraphOptimizationLevel::Level3)?
            .with_intra_threads(threads())?
            // Geen geheugenarena en geen vooraf geplande buffers: anders houdt ONNX Runtime na een
            // grote berekening (onderwerp op 1024×1024) gigabytes vast en groeit dat bij elke run.
            .with_memory_pattern(false)?
            .with_execution_providers(providers(dml))?
            .commit_from_file(model)
            .map_err(|e| {
                anyhow!(
                    "AI-model kon niet geladen worden ({}): {e}",
                    model.display()
                )
            })?;
        map.insert(id.clone(), s);
    }
    f(map.get_mut(&id).expect("net toegevoegd"))
}

fn providers(dml: bool) -> Vec<ort::execution_providers::ExecutionProviderDispatch> {
    let cpu = ort::execution_providers::CPUExecutionProvider::default().with_arena_allocator(false).build();
    if dml {
        // valt vanzelf terug op de processor als DirectML niet beschikbaar is
        vec![ort::execution_providers::DirectMLExecutionProvider::default().build(), cpu]
    } else {
        vec![cpu]
    }
}

/// Laat alle geladen modellen los (geheugen vrijmaken).
pub fn unload_all() {
    if let Some(m) = SESSIONS.get()
        && let Ok(mut m) = m.lock()
    {
        m.clear();
    }
    crate::fast::unload();
}

/// Een tensor met kommagetallen of gehele getallen voor de invoer van een model.
#[derive(Clone)]
pub enum Input {
    F32(Vec<i64>, Vec<f32>),
    I64(Vec<i64>, Vec<i64>),
    I32(Vec<i64>, Vec<i32>),
    F16(Vec<i64>, Vec<half::f16>),
}

/// Draait een model met benoemde invoer en geeft alle float-uitvoer terug (naam → vorm, waarden).
pub fn run(
    model: &Path,
    inputs: Vec<(&str, Input)>,
) -> Result<HashMap<String, (Vec<i64>, Vec<f32>)>> {
    if let Some(out) = crate::fast::run(model, &inputs) {
        return Ok(out);
    }
    let (out, ms) = run_ort(model, &inputs, false)?;
    if let Some(k) = crate::fast::key_of(model, &inputs) {
        crate::fast::note(model, &crate::fast::describe_inputs(&inputs), &k, ms);
    }
    Ok(out)
}

/// Draait een model met ONNX Runtime (processor, of DirectML) en geeft ook de rekentijd in milliseconden.
pub fn run_ort(
    model: &Path,
    inputs: &[(&str, Input)],
    dml: bool,
) -> Result<(HashMap<String, (Vec<i64>, Vec<f32>)>, f64)> {
    with_session(model, dml, |s| {
        let mut vals: Vec<(String, ort::session::SessionInputValue<'_>)> = Vec::new();
        for (name, inp) in inputs.iter().cloned() {
            let v: ort::session::SessionInputValue<'_> = match inp {
                Input::F32(shape, data) if data.is_empty() => {
                    Tensor::<f32>::new(&ort::memory::Allocator::default(), shape)?.into()
                }
                Input::F32(shape, data) => {
                    Tensor::from_array((shape, data.into_boxed_slice()))?.into()
                }
                Input::I64(shape, data) => {
                    Tensor::from_array((shape, data.into_boxed_slice()))?.into()
                }
                Input::I32(shape, data) => {
                    Tensor::from_array((shape, data.into_boxed_slice()))?.into()
                }
                Input::F16(shape, data) => {
                    Tensor::from_array((shape, data.into_boxed_slice()))?.into()
                }
            };
            vals.push((name.to_string(), v));
        }
        let t = std::time::Instant::now();
        let out = s.run(vals)?;
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        let mut res = HashMap::new();
        for (name, v) in out.iter() {
            if let Ok((shape, data)) = v.try_extract_tensor::<f32>() {
                res.insert(
                    name.to_string(),
                    (shape.iter().copied().collect(), data.to_vec()),
                );
            } else if let Ok((shape, data)) = v.try_extract_tensor::<half::f16>() {
                res.insert(
                    name.to_string(),
                    (
                        shape.iter().copied().collect(),
                        data.iter().map(|v| v.to_f32()).collect(),
                    ),
                );
            }
        }
        Ok((res, ms))
    })
}

/// Naam en vorm van de eerste invoer (−1 = vrij), voor modellen die in meerdere vormen bestaan.
pub fn first_input(model: &Path) -> Result<(String, Vec<i64>)> {
    with_session(model, false, |s| {
        let i = s.inputs.first().ok_or_else(|| anyhow!("model zonder invoer"))?;
        let shape = match &i.input_type {
            ort::value::ValueType::Tensor { shape, .. } => shape.iter().copied().collect(),
            _ => vec![],
        };
        Ok((i.name.clone(), shape))
    })
}

/// Namen van de uitvoer, in volgorde.
pub fn output_names(model: &Path) -> Result<Vec<String>> {
    with_session(model, false, |s| Ok(s.outputs.iter().map(|o| o.name.clone()).collect()))
}

/// Namen en vormen van de in- en uitvoer van een model (voor controle en tests).
pub fn describe(model: &Path) -> Result<serde_json::Value> {
    with_session(model, false, |s| {
        let ins: Vec<_> = s
            .inputs
            .iter()
            .map(|i| serde_json::json!({"name": i.name, "type": format!("{:?}", i.input_type)}))
            .collect();
        let outs: Vec<_> = s
            .outputs
            .iter()
            .map(|o| serde_json::json!({"name": o.name, "type": format!("{:?}", o.output_type)}))
            .collect();
        Ok(serde_json::json!({"inputs": ins, "outputs": outs}))
    })
}

// ---------------------------------------------------------------------------------------------
// Gemeenschappelijke beeldstappen

fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

/// Verkleint (of vergroot) een 8-bit RGBA-beeld naar `dw`×`dh` door blokken te middelen
/// (geen kartels bij sterk verkleinen) en normaliseert per kanaal: (v/255 − mean) / std.
pub(crate) fn to_tensor(
    px: &[[u8; 4]],
    w: usize,
    h: usize,
    dw: usize,
    dh: usize,
    mean: [f32; 3],
    std: [f32; 3],
) -> Vec<f32> {
    use rayon::prelude::*;
    let plane = dw * dh;
    let mut out = vec![0f32; 3 * plane];
    let (sx, sy) = (w as f32 / dw as f32, h as f32 / dh as f32);
    let rows: Vec<Vec<[f32; 3]>> = (0..dh)
        .into_par_iter()
        .map(|oy| {
            let y0 = (oy as f32 * sy) as usize;
            let y1 = (((oy + 1) as f32 * sy).ceil() as usize).clamp(y0 + 1, h);
            (0..dw)
                .map(|ox| {
                    let x0 = (ox as f32 * sx) as usize;
                    let x1 = (((ox + 1) as f32 * sx).ceil() as usize).clamp(x0 + 1, w);
                    let mut acc = [0f32; 3];
                    for y in y0..y1 {
                        for p in &px[y * w + x0..y * w + x1] {
                            for c in 0..3 {
                                acc[c] += p[c] as f32;
                            }
                        }
                    }
                    let n = ((y1 - y0) * (x1 - x0)) as f32 * 255.0;
                    [0, 1, 2].map(|c| (acc[c] / n - mean[c]) / std[c])
                })
                .collect()
        })
        .collect();
    for (oy, row) in rows.iter().enumerate() {
        for (ox, v) in row.iter().enumerate() {
            for c in 0..3 {
                out[c * plane + oy * dw + ox] = v[c];
            }
        }
    }
    out
}

/// Bilineair bemonsteren van een klein raster (sw×sh) dat het hele beeld (w×h) bedekt,
/// voor het gebied x0..x1, y0..y1 van het volle beeld.
fn upsample(src: &[f32], sw: usize, sh: usize, w: usize, h: usize, r: [usize; 4]) -> Vec<f32> {
    use rayon::prelude::*;
    let [x0, y0, x1, y1] = r;
    let (rw, rh) = (x1 - x0, y1 - y0);
    let mut out = vec![0f32; rw * rh];
    let (kx, ky) = (sw as f32 / w as f32, sh as f32 / h as f32);
    out.par_chunks_mut(rw).enumerate().for_each(|(j, row)| {
        let fy = ((y0 + j) as f32 + 0.5) * ky - 0.5;
        let yi = fy.floor().clamp(0.0, (sh - 1) as f32) as usize;
        let yj = (yi + 1).min(sh - 1);
        let ty = (fy - yi as f32).clamp(0.0, 1.0);
        for (i, o) in row.iter_mut().enumerate() {
            let fx = ((x0 + i) as f32 + 0.5) * kx - 0.5;
            let xi = fx.floor().clamp(0.0, (sw - 1) as f32) as usize;
            let xj = (xi + 1).min(sw - 1);
            let tx = (fx - xi as f32).clamp(0.0, 1.0);
            let a = src[yi * sw + xi] * (1.0 - tx) + src[yi * sw + xj] * tx;
            let b = src[yj * sw + xi] * (1.0 - tx) + src[yj * sw + xj] * tx;
            *o = a * (1.0 - ty) + b * ty;
        }
    });
    out
}

/// Gemiddelde over een vierkant van (2r+1)² pixels, met lopende sommen (snel bij grote r).
fn box_mean(v: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    use rayon::prelude::*;
    let mut tmp = vec![0f32; w * h];
    tmp.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        let src = &v[y * w..(y + 1) * w];
        let mut acc = 0f64;
        for x in 0..=r.min(w - 1) {
            acc += src[x] as f64;
        }
        for x in 0..w {
            let lo = x.saturating_sub(r);
            let hi = (x + r).min(w - 1);
            row[x] = (acc / (hi - lo + 1) as f64) as f32;
            if x + r + 1 < w {
                acc += src[x + r + 1] as f64;
            }
            if x >= r {
                acc -= src[x - r] as f64;
            }
        }
    });
    let mut out = vec![0f32; w * h];
    // verticaal, per kolomblok
    let cols: Vec<usize> = (0..w).step_by(64).collect();
    let parts: Vec<(usize, Vec<f32>)> = cols
        .par_iter()
        .map(|&c0| {
            let c1 = (c0 + 64).min(w);
            let cw = c1 - c0;
            let mut res = vec![0f32; cw * h];
            let mut acc = vec![0f64; cw];
            for y in 0..=r.min(h - 1) {
                for c in 0..cw {
                    acc[c] += tmp[y * w + c0 + c] as f64;
                }
            }
            for y in 0..h {
                let lo = y.saturating_sub(r);
                let hi = (y + r).min(h - 1);
                let n = (hi - lo + 1) as f64;
                for c in 0..cw {
                    res[y * cw + c] = (acc[c] / n) as f32;
                }
                if y + r + 1 < h {
                    for c in 0..cw {
                        acc[c] += tmp[(y + r + 1) * w + c0 + c] as f64;
                    }
                }
                if y >= r {
                    for c in 0..cw {
                        acc[c] -= tmp[(y - r) * w + c0 + c] as f64;
                    }
                }
            }
            (c0, res)
        })
        .collect();
    for (c0, res) in parts {
        let cw = res.len() / h;
        for y in 0..h {
            out[y * w + c0..y * w + c0 + cw].copy_from_slice(&res[y * cw..(y + 1) * cw]);
        }
    }
    out
}

/// Randgevolgd filter (guided filter, He e.a. 2010): legt de randen van een grof masker `p`
/// op de randen van het beeld `g` (grijswaarden 0..1).
fn guided(g: &[f32], p: &[f32], w: usize, h: usize, r: usize, eps: f32) -> Vec<f32> {
    let gp: Vec<f32> = g.iter().zip(p).map(|(a, b)| a * b).collect();
    let gg: Vec<f32> = g.iter().map(|a| a * a).collect();
    let (mg, mp, mgp, mgg) = (
        box_mean(g, w, h, r),
        box_mean(p, w, h, r),
        box_mean(&gp, w, h, r),
        box_mean(&gg, w, h, r),
    );
    let mut a = vec![0f32; w * h];
    let mut b = vec![0f32; w * h];
    for i in 0..w * h {
        let var = mgg[i] - mg[i] * mg[i];
        let cov = mgp[i] - mg[i] * mp[i];
        a[i] = cov / (var + eps);
        b[i] = mp[i] - a[i] * mg[i];
    }
    let (ma, mb) = (box_mean(&a, w, h, r), box_mean(&b, w, h, r));
    (0..w * h).map(|i| ma[i] * g[i] + mb[i]).collect()
}

/// Snelle variant (He & Sun 2015): de verhoudingen a en b op een verkleind raster uitrekenen en
/// vergroot toepassen op de volle gids. Even scherp aan de randen, vele keren sneller bij grote r.
fn guided_fast(g: &[f32], p: &[f32], w: usize, h: usize, r: usize, eps: f32) -> Vec<f32> {
    let s = (r / 4).clamp(1, 8);
    if s == 1 {
        return guided(g, p, w, h, r, eps);
    }
    let (sw, sh) = (w.div_ceil(s), h.div_ceil(s));
    use rayon::prelude::*;
    let down = |v: &[f32]| -> Vec<f32> {
        let mut o = vec![0f32; sw * sh];
        o.par_chunks_mut(sw).enumerate().for_each(|(y, row)| {
            for (x, ov) in row.iter_mut().enumerate() {
                let (mut a, mut n) = (0f32, 0f32);
                for yy in y * s..((y + 1) * s).min(h) {
                    for xx in x * s..((x + 1) * s).min(w) {
                        a += v[yy * w + xx];
                        n += 1.0;
                    }
                }
                *ov = a / n;
            }
        });
        o
    };
    let (gs, ps) = (down(g), down(p));
    let rs = (r / s).max(1);
    let gp: Vec<f32> = gs.iter().zip(&ps).map(|(a, b)| a * b).collect();
    let gg: Vec<f32> = gs.iter().map(|a| a * a).collect();
    let (mg, mp, mgp, mgg) = (
        box_mean(&gs, sw, sh, rs),
        box_mean(&ps, sw, sh, rs),
        box_mean(&gp, sw, sh, rs),
        box_mean(&gg, sw, sh, rs),
    );
    let mut a = vec![0f32; sw * sh];
    let mut b = vec![0f32; sw * sh];
    for i in 0..sw * sh {
        let var = mgg[i] - mg[i] * mg[i];
        let cov = mgp[i] - mg[i] * mp[i];
        a[i] = cov / (var + eps);
        b[i] = mp[i] - a[i] * mg[i];
    }
    let (ma, mb) = (box_mean(&a, sw, sh, rs), box_mean(&b, sw, sh, rs));
    // a en b over het volle gebied: het kleine raster dekt (sw*s)×(sh*s), dus over die maat bemonsteren
    let (fw, fh) = (sw * s, sh * s);
    let ua = upsample(&ma, sw, sh, fw, fh, [0, 0, w, h]);
    let ub = upsample(&mb, sw, sh, fw, fh, [0, 0, w, h]);
    (0..w * h)
        .into_par_iter()
        .map(|i| ua[i] * g[i] + ub[i])
        .collect()
}

/// Maakt van een grof waarschijnlijkheidsraster (sw×sh, over het hele beeld) een scherp masker op
/// volle grootte, alleen in het gebied waar iets geselecteerd is. Antwoord zoals `quick_select`:
/// 4 × u32 (x, y, breedte, hoogte, uitgelijnd op `tile`) en dan half-maskerwaarden.
fn refine_to_region(
    prob: &[f32],
    sw: usize,
    sh: usize,
    w: usize,
    h: usize,
    px: &[[u8; 4]],
    tile: usize,
    radius: usize,
) -> Vec<u8> {
    // omvattend vak in het grove raster
    let (mut gx0, mut gy0, mut gx1, mut gy1) = (sw, sh, 0usize, 0usize);
    for y in 0..sh {
        for x in 0..sw {
            if prob[y * sw + x] > 0.25 {
                gx0 = gx0.min(x);
                gy0 = gy0.min(y);
                gx1 = gx1.max(x + 1);
                gy1 = gy1.max(y + 1);
            }
        }
    }
    if gx1 <= gx0 || gy1 <= gy0 {
        return vec![0u8; 16];
    }
    let to = |g: usize, s: usize, full: usize| ((g as f32 / s as f32) * full as f32) as usize;
    let m = 2 * radius + 4;
    let x0 = (to(gx0, sw, w).saturating_sub(m) / tile) * tile;
    let y0 = (to(gy0, sh, h).saturating_sub(m) / tile) * tile;
    let x1 = (to(gx1, sw, w) + m)
        .div_ceil(tile)
        .saturating_mul(tile)
        .min(w);
    let y1 = (to(gy1, sh, h) + m)
        .div_ceil(tile)
        .saturating_mul(tile)
        .min(h);
    let (rw, rh) = (x1 - x0, y1 - y0);
    let coarse = upsample(prob, sw, sh, w, h, [x0, y0, x1, y1]);
    use rayon::prelude::*;
    let mut gray = vec![0f32; rw * rh];
    gray.par_chunks_mut(rw).enumerate().for_each(|(y, row)| {
        for (x, g) in row.iter_mut().enumerate() {
            let p = px[(y0 + y) * w + x0 + x];
            *g = (0.299 * p[0] as f32 + 0.587 * p[1] as f32 + 0.114 * p[2] as f32) / 255.0;
        }
    });
    let fine = guided_fast(&gray, &coarse, rw, rh, radius.max(1), 1e-4);
    let mut out = Vec::with_capacity(16 + rw * rh * 2);
    for v in [x0 as u32, y0 as u32, rw as u32, rh as u32] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    // iets meer contrast zodat de rand scherp blijft maar zacht genoeg voor haar en bladeren
    let bytes: Vec<[u8; 2]> = fine
        .par_iter()
        .map(|&v| half::f16::from_f32(((v - 0.5) * 1.6 + 0.5).clamp(0.0, 1.0)).to_le_bytes())
        .collect();
    out.extend(bytes.iter().flatten());
    out
}

pub(crate) const IMAGENET_MEAN: [f32; 3] = [0.485, 0.456, 0.406];
pub(crate) const IMAGENET_STD: [f32; 3] = [0.229, 0.224, 0.225];

// ---------------------------------------------------------------------------------------------
// Selecteren met een klik: Segment Anything 2.1 (Apache-2.0)

struct SamCache {
    key: String,
    model: PathBuf,
    emb: Vec<(Vec<i64>, Vec<f32>)>,
}
static SAM: Mutex<Option<SamCache>> = Mutex::new(None);

/// Rekent de beeldkenmerken één keer per beeld uit (de traagste stap, ~2 s); daarna is elke klik snel.
fn sam_embeddings(dir: &Path, key: &str) -> Result<Vec<(Vec<i64>, Vec<f32>)>> {
    if let Ok(g) = SAM.lock()
        && let Some(c) = g.as_ref()
        && c.key == key
        && c.model == dir
    {
        return Ok(c.emb.clone());
    }
    let input = crate::smart::with_image(key, |w, h, px| {
        to_tensor(px, w, h, 1024, 1024, IMAGENET_MEAN, IMAGENET_STD)
    })?;
    let out = run(
        &dir.join("vision_encoder.onnx"),
        vec![("pixel_values", Input::F32(vec![1, 3, 1024, 1024], input))],
    )?;
    let mut emb = Vec::new();
    for i in 0..3 {
        emb.push(
            out.get(&format!("image_embeddings.{i}"))
                .cloned()
                .ok_or_else(|| anyhow!("onverwachte uitvoer van het selectiemodel"))?,
        );
    }
    if let Ok(mut g) = SAM.lock() {
        *g = Some(SamCache {
            key: key.to_string(),
            model: dir.to_path_buf(),
            emb: emb.clone(),
        });
    }
    Ok(emb)
}

/// Is het beeld van dit document al voorbereid voor klikselectie?
pub fn sam_ready(key: &str) -> bool {
    SAM.lock()
        .ok()
        .and_then(|g| g.as_ref().map(|c| c.key == key))
        .unwrap_or(false)
}

/// `cmd`: key, model (map), points [[x, y, 1|0], …] in documentpixels, box? [x0, y0, x1, y1], tile.
pub fn sam_select(cmd: &serde_json::Value) -> Result<Vec<u8>> {
    let key = cmd["key"].as_str().unwrap_or_default();
    let dir = PathBuf::from(
        cmd["model"]
            .as_str()
            .ok_or_else(|| anyhow!("model ontbreekt"))?,
    );
    let tile = cmd["tile"].as_u64().unwrap_or(512).max(1) as usize;
    let emb = sam_embeddings(&dir, key)?;
    let (w, h) = crate::smart::with_image(key, |w, h, _| (w, h))?;
    let (kx, ky) = (1024.0 / w as f32, 1024.0 / h as f32);
    let mut pts = Vec::new();
    let mut labels = Vec::new();
    for p in cmd["points"].as_array().into_iter().flatten() {
        let (x, y, l) = (
            p[0].as_f64().unwrap_or(0.0) as f32,
            p[1].as_f64().unwrap_or(0.0) as f32,
            p[2].as_i64().unwrap_or(1),
        );
        pts.extend_from_slice(&[x * kx, y * ky]);
        labels.push(if l > 0 { 1i64 } else { 0 });
    }
    let boxes: Vec<f32> = cmd["box"]
        .as_array()
        .map(|b| {
            b.iter()
                .enumerate()
                .map(|(i, v)| v.as_f64().unwrap_or(0.0) as f32 * if i % 2 == 0 { kx } else { ky })
                .collect()
        })
        .unwrap_or_default();
    if pts.is_empty() && boxes.len() != 4 {
        return Err(anyhow!("klik eerst op wat je wilt selecteren"));
    }
    if pts.is_empty() {
        // alleen een kader: het model wil toch punten, een 'niets'-punt (label −1) volstaat
        pts.extend_from_slice(&[0.0, 0.0]);
        labels.push(-1);
    }
    let n = labels.len() as i64;
    let mut inputs = vec![
        ("input_points", Input::F32(vec![1, 1, n, 2], pts)),
        ("input_labels", Input::I64(vec![1, 1, n], labels)),
        (
            "input_boxes",
            Input::F32(vec![1, if boxes.len() == 4 { 1 } else { 0 }, 4], boxes),
        ),
    ];
    let names = [
        "image_embeddings.0",
        "image_embeddings.1",
        "image_embeddings.2",
    ];
    for (i, (shape, data)) in emb.into_iter().enumerate() {
        inputs.push((names[i], Input::F32(shape, data)));
    }
    let out = run(&dir.join("prompt_encoder_mask_decoder.onnx"), inputs)?;
    let (_, iou) = out
        .get("iou_scores")
        .ok_or_else(|| anyhow!("onverwachte uitvoer"))?;
    let (mshape, masks) = out
        .get("pred_masks")
        .ok_or_else(|| anyhow!("onverwachte uitvoer"))?;
    let (mh, mw) = (mshape[3] as usize, mshape[4] as usize);
    let best = iou
        .iter()
        .enumerate()
        .max_by(|a, b| a.1.total_cmp(b.1))
        .map(|(i, _)| i)
        .unwrap_or(0);
    let prob: Vec<f32> = masks[best * mh * mw..(best + 1) * mh * mw]
        .iter()
        .map(|&v| sigmoid(v))
        .collect();
    let radius = ((w.max(h) as f32 / mw as f32) * 0.75).round() as usize;
    crate::smart::with_image(key, |w, h, px| {
        refine_to_region(&prob, mw, mh, w, h, px, tile, radius)
    })
}

// ---------------------------------------------------------------------------------------------
// Onderwerp / achtergrond: BiRefNet (MIT)

/// `cmd`: key, model (map), tile. Antwoord zoals `sam_select`.
static SUBJECT: Mutex<Option<(String, PathBuf, Vec<f32>)>> = Mutex::new(None);

pub fn subject(cmd: &serde_json::Value) -> Result<Vec<u8>> {
    let key = cmd["key"].as_str().unwrap_or_default();
    let dir = PathBuf::from(
        cmd["model"]
            .as_str()
            .ok_or_else(|| anyhow!("model ontbreekt"))?,
    );
    let tile = cmd["tile"].as_u64().unwrap_or(512).max(1) as usize;
    const S: usize = 1024;
    // Het onderwerpmodel is zwaar (~10 s, enkele GB tijdelijk geheugen): de uitkomst per beeld bewaren,
    // zodat bv. eerst Onderwerp selecteren en daarna Achtergrond verwijderen maar één keer rekent.
    let cached = SUBJECT.lock().ok().and_then(|g| {
        g.as_ref()
            .filter(|c| c.0 == key && c.1 == dir)
            .map(|c| c.2.clone())
    });
    let prob = match cached {
        Some(p) => p,
        None => {
            let input = crate::smart::with_image(key, |w, h, px| {
                to_tensor(px, w, h, S, S, IMAGENET_MEAN, IMAGENET_STD)
            })?;
            let out = run(
                &dir.join("model.onnx"),
                vec![(
                    "input_image",
                    Input::F32(vec![1, 3, S as i64, S as i64], input),
                )],
            )?;
            let (_, logits) = out
                .values()
                .next()
                .ok_or_else(|| anyhow!("onverwachte uitvoer van het onderwerpmodel"))?;
            let prob: Vec<f32> = logits.iter().map(|&v| sigmoid(v)).collect();
            if let Ok(mut g) = SUBJECT.lock() {
                *g = Some((key.to_string(), dir.clone(), prob.clone()));
            }
            prob
        }
    };
    crate::smart::with_image(key, |w, h, px| {
        let radius = ((w.max(h) as f32 / S as f32) * 1.5).round() as usize;
        refine_to_region(&prob, S, S, w, h, px, tile, radius)
    })
}

// ---------------------------------------------------------------------------------------------
// Lucht: U²-Net getraind op lucht (skyseg, MIT), vaste invoer van 320×320

/// Houdt alleen lucht over die met de bovenrand verbonden is (een glanzende vloer of een raam
/// onderaan het beeld is geen lucht). `prob` wordt in place aangepast.
fn sky_from_top(prob: &mut [f32], s: usize) {
    let mut keep = vec![false; s * s];
    let mut stack: Vec<usize> = (0..s).filter(|&x| prob[x] > 0.3).collect();
    for &i in &stack {
        keep[i] = true;
    }
    while let Some(i) = stack.pop() {
        let (x, y) = ((i % s) as i64, (i / s) as i64);
        for dy in -1..=1i64 {
            for dx in -1..=1i64 {
                let (nx, ny) = (x + dx, y + dy);
                if nx < 0 || ny < 0 || nx >= s as i64 || ny >= s as i64 {
                    continue;
                }
                let j = ny as usize * s + nx as usize;
                if !keep[j] && prob[j] > 0.3 {
                    keep[j] = true;
                    stack.push(j);
                }
            }
        }
    }
    // zachte rand behouden: een pixel naast behouden lucht mag zijn waarde houden
    let near = |i: usize| {
        let (x, y) = (i % s, i / s);
        (y.saturating_sub(1)..(y + 2).min(s))
            .any(|yy| (x.saturating_sub(1)..(x + 2).min(s)).any(|xx| keep[yy * s + xx]))
    };
    let out: Vec<f32> = (0..s * s)
        .map(|i| if keep[i] || near(i) { prob[i] } else { 0.0 })
        .collect();
    prob.copy_from_slice(&out);
}

/// Selecteert de lucht. Antwoord zoals `quick_select`; leeg (breedte 0) als er geen lucht is.
/// Kansenkaart (0..255, S × S) voor onderwerp of lucht op een klein beeld, voor lokale RAW-maskers.
pub fn prob_map(cmd: &serde_json::Value, px: &[[f32; 4]], w: usize, h: usize) -> Result<(usize, Vec<u8>)> {
    let dir = PathBuf::from(cmd["model"].as_str().ok_or_else(|| anyhow!("model ontbreekt"))?);
    let px8: Vec<[u8; 4]> = px
        .iter()
        .map(|p| [0, 1, 2, 3].map(|i| (p[i].clamp(0.0, 1.0) * 255.0 + 0.5) as u8))
        .collect();
    let prob = if cmd["kind"].as_str() == Some("sky") {
        const S: usize = 320;
        let input = to_tensor(&px8, w, h, S, S, IMAGENET_MEAN, IMAGENET_STD);
        let out = run(&dir.join("skyseg.onnx"), vec![("input.1", Input::F32(vec![1, 3, S as i64, S as i64], input))])?;
        let first = out.keys().min_by_key(|k| k.parse::<u64>().unwrap_or(u64::MAX)).cloned().ok_or_else(|| anyhow!("onverwachte uitvoer van het luchtmodel"))?;
        let mut p = out[&first].1.clone();
        if p.len() != S * S {
            return Err(anyhow!("onverwachte uitvoer van het luchtmodel"));
        }
        sky_from_top(&mut p, S);
        (S, p)
    } else {
        const S: usize = 1024;
        let input = to_tensor(&px8, w, h, S, S, IMAGENET_MEAN, IMAGENET_STD);
        let out = run(&dir.join("model.onnx"), vec![("input_image", Input::F32(vec![1, 3, S as i64, S as i64], input))])?;
        let (_, logits) = out.values().next().ok_or_else(|| anyhow!("onverwachte uitvoer van het onderwerpmodel"))?;
        (S, logits.iter().map(|&v| sigmoid(v)).collect())
    };
    Ok((prob.0, prob.1.iter().map(|v| (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8).collect()))
}

pub fn sky(cmd: &serde_json::Value) -> Result<Vec<u8>> {
    let key = cmd["key"].as_str().unwrap_or_default();
    let dir = PathBuf::from(
        cmd["model"]
            .as_str()
            .ok_or_else(|| anyhow!("model ontbreekt"))?,
    );
    let tile = cmd["tile"].as_u64().unwrap_or(512).max(1) as usize;
    const S: usize = 320;
    let input = crate::smart::with_image(key, |w, h, px| {
        to_tensor(px, w, h, S, S, IMAGENET_MEAN, IMAGENET_STD)
    })?;
    let out = run(
        &dir.join("skyseg.onnx"),
        vec![("input.1", Input::F32(vec![1, 3, S as i64, S as i64], input))],
    )?;
    // het model geeft 7 kaarten; de eerste (laagste naam) is de samengevoegde, beste kaart
    let first = out
        .keys()
        .min_by_key(|k| k.parse::<u64>().unwrap_or(u64::MAX))
        .cloned()
        .ok_or_else(|| anyhow!("onverwachte uitvoer van het luchtmodel"))?;
    let mut prob = out[&first].1.clone();
    if prob.len() != S * S {
        return Err(anyhow!("onverwachte uitvoer van het luchtmodel"));
    }
    sky_from_top(&mut prob, S);
    // te weinig lucht (minder dan 0,5 % van het beeld): niets teruggeven
    if prob.iter().filter(|&&v| v > 0.5).count() < S * S / 200 {
        return Ok(vec![0u8; 16]);
    }
    crate::smart::with_image(key, |w, h, px| {
        let radius = ((w.max(h) as f32 / S as f32) * 0.75).round() as usize;
        refine_to_region(&prob, S, S, w, h, px, tile, radius)
    })
}

// ---------------------------------------------------------------------------------------------
// Selecteren met tekst: CLIPSeg (CIDAS/clipseg-rd64-refined, Apache-2.0), invoer 352×352

pub fn text_select(cmd: &serde_json::Value) -> Result<Vec<u8>> {
    let key = cmd["key"].as_str().unwrap_or_default();
    let dir = PathBuf::from(cmd["model"].as_str().ok_or_else(|| anyhow!("model ontbreekt"))?);
    let prompt = cmd["prompt"].as_str().unwrap_or("").trim().to_string();
    if prompt.is_empty() {
        return Err(anyhow!("typ wat je wilt selecteren"));
    }
    let tile = cmd["tile"].as_u64().unwrap_or(512).max(1) as usize;
    let thr = cmd["threshold"].as_f64().unwrap_or(0.4) as f32;
    const S: usize = 352;
    let tok = crate::cliptok::ClipTok::load(&dir.join("tokenizer.json"))?;
    let ids = tok.encode(&prompt);
    let n = ids.len() as i64;
    // optioneel alleen een uitsnede (bv. het gezicht), voor kleine dingen zoals ogen en tanden
    let crop: Option<[usize; 4]> = cmd["crop"].as_array().and_then(|a| {
        let v: Vec<usize> = a.iter().filter_map(|x| x.as_u64().map(|x| x as usize)).collect();
        (v.len() == 4 && v[2] > 0 && v[3] > 0).then(|| [v[0], v[1], v[2], v[3]])
    });
    let cut = |w: usize, h: usize, px: &[[u8; 4]]| -> (usize, usize, usize, usize, Vec<[u8; 4]>) {
        let [cx, cy, cw, ch] = crop.unwrap_or([0, 0, w, h]);
        let (cx, cy) = (cx.min(w - 1), cy.min(h - 1));
        let (cw, ch) = (cw.min(w - cx), ch.min(h - cy));
        let mut v = Vec::with_capacity(cw * ch);
        for y in cy..cy + ch {
            v.extend_from_slice(&px[y * w + cx..y * w + cx + cw]);
        }
        (cx, cy, cw, ch, v)
    };
    let input = crate::smart::with_image(key, |w, h, px| {
        let (_, _, cw, ch, v) = cut(w, h, px);
        to_tensor(&v, cw, ch, S, S, IMAGENET_MEAN, IMAGENET_STD)
    })?;
    let out = run(
        &dir.join("model_fp16.onnx"),
        vec![
            ("input_ids", Input::I64(vec![1, n], ids)),
            ("pixel_values", Input::F32(vec![1, 3, S as i64, S as i64], input)),
            ("attention_mask", Input::I64(vec![1, n], vec![1; n as usize])),
        ],
    )?;
    let (_, logits) = out.values().next().ok_or_else(|| anyhow!("onverwachte uitvoer van het tekstmodel"))?;
    if logits.len() != S * S {
        return Err(anyhow!("onverwachte uitvoer van het tekstmodel"));
    }
    // kans → zachte overgang rond de drempel
    // relatief: drempel op 50 % van de hoogste kans (voor kleine delen waar het model onzeker is)
    let top = logits.iter().map(|&v| sigmoid(v)).fold(0f32, f32::max);
    let (thr, soft) = if cmd["relative"].as_bool().unwrap_or(false) && top >= 0.1 { (top * 0.5, top * 0.2) } else { (thr, 0.15) };
    let prob: Vec<f32> = logits.iter().map(|&v| ((sigmoid(v) - thr) / soft + 0.5).clamp(0.0, 1.0)).collect();
    let min = cmd["min_px"].as_u64().map(|v| v as usize).unwrap_or(S * S / 2000);
    if prob.iter().filter(|&&v| v > 0.5).count() < min {
        return Ok(vec![0u8; 16]);
    }
    crate::smart::with_image(key, |w, h, px| {
        let (cx, cy, cw, ch, v) = cut(w, h, px);
        let radius = ((cw.max(ch) as f32 / S as f32) * 0.75).round() as usize;
        let mut out = refine_to_region(&prob, S, S, cw, ch, &v, tile, radius);
        if out.len() > 16 && (cx > 0 || cy > 0) {
            let x = u32::from_le_bytes(out[0..4].try_into().unwrap()) + cx as u32;
            let y = u32::from_le_bytes(out[4..8].try_into().unwrap()) + cy as u32;
            out[0..4].copy_from_slice(&x.to_le_bytes());
            out[4..8].copy_from_slice(&y.to_le_bytes());
        }
        out
    })
}

// ---------------------------------------------------------------------------------------------
// Object verwijderen: LaMa (Apache-2.0), vaste invoer van 512×512

/// Vult het gemaskeerde deel van een gebied (`px`, rechte RGBA 0..1, `mask` 0..1) opnieuw in.
pub fn inpaint(
    model: &Path,
    px: &[[f32; 4]],
    mask: &[f32],
    w: usize,
    h: usize,
) -> Result<Vec<[f32; 4]>> {
    const S: usize = 512;
    let f = (S as f32 / w.max(h) as f32).min(1.0);
    let (sw, sh) = (
        ((w as f32 * f).round() as usize).clamp(1, S),
        ((h as f32 * f).round() as usize).clamp(1, S),
    );
    // verkleinen (blokgemiddelde) en aanvullen tot 512×512 door de rand te herhalen
    let mut img = vec![0f32; 3 * S * S];
    let mut msk = vec![0f32; S * S];
    let (kx, ky) = (w as f32 / sw as f32, h as f32 / sh as f32);
    let mut small = vec![[0f32; 4]; sw * sh];
    for oy in 0..sh {
        let y0 = (oy as f32 * ky) as usize;
        let y1 = (((oy + 1) as f32 * ky).ceil() as usize).clamp(y0 + 1, h);
        for ox in 0..sw {
            let x0 = (ox as f32 * kx) as usize;
            let x1 = (((ox + 1) as f32 * kx).ceil() as usize).clamp(x0 + 1, w);
            let mut acc = [0f32; 4];
            for y in y0..y1 {
                for x in x0..x1 {
                    let p = px[y * w + x];
                    for c in 0..3 {
                        acc[c] += p[c];
                    }
                    acc[3] = acc[3].max(mask[y * w + x]);
                }
            }
            let n = ((y1 - y0) * (x1 - x0)) as f32;
            small[oy * sw + ox] = [acc[0] / n, acc[1] / n, acc[2] / n, acc[3]];
        }
    }
    for y in 0..S {
        for x in 0..S {
            let p = small[y.min(sh - 1) * sw + x.min(sw - 1)];
            for c in 0..3 {
                img[c * S * S + y * S + x] = p[c].clamp(0.0, 1.0);
            }
            msk[y * S + x] = if x < sw && y < sh && p[3] > 0.01 {
                1.0
            } else {
                0.0
            };
        }
    }
    let out = run(
        model,
        vec![
            ("image", Input::F32(vec![1, 3, S as i64, S as i64], img)),
            ("mask", Input::F32(vec![1, 1, S as i64, S as i64], msk)),
        ],
    )?;
    let (_, res) = out
        .values()
        .next()
        .ok_or_else(|| anyhow!("onverwachte uitvoer van het retoucheermodel"))?;
    // terug naar de echte grootte en alleen binnen het masker gebruiken
    let mut planes = Vec::new();
    for c in 0..3 {
        let mut p = vec![0f32; sw * sh];
        for y in 0..sh {
            for x in 0..sw {
                p[y * sw + x] = res[c * S * S + y * S + x] / 255.0;
            }
        }
        planes.push(upsample(&p, sw, sh, w, h, [0, 0, w, h]));
    }
    Ok((0..w * h)
        .map(|i| {
            let m = mask[i].clamp(0.0, 1.0);
            let o = px[i];
            [0, 1, 2]
                .map(|c| o[c] * (1.0 - m) + planes[c][i] * m)
                .into_iter()
                .chain([o[3]])
                .collect::<Vec<_>>()
                .try_into()
                .unwrap_or(o)
        })
        .collect())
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
        let out = run(
            &m,
            vec![("x", Input::F32(vec![1, 4], vec![0.0, 1.0, 2.0, 3.0]))],
        )
        .expect("run");
        let (shape, y) = &out["y"];
        assert_eq!(shape, &vec![1, 4]);
        assert_eq!(y, &vec![1.0, 3.0, 5.0, 7.0]);
    }

    /// Echte modellen op een echte foto: `YELU_ORT_DYLIB=… YELU_MODELS_DIR=… YELU_AI_FOTO=… cargo test --release ai_echt -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn ai_lucht() {
        // YELU_AI_LUCHT = foto's gescheiden door ';', bv. een landschap en een binnenfoto
        let models = PathBuf::from(std::env::var("YELU_MODELS_DIR").expect("YELU_MODELS_DIR"));
        for (i, f) in std::env::var("YELU_AI_LUCHT")
            .expect("YELU_AI_LUCHT")
            .split(';')
            .enumerate()
        {
            let im = image::open(f).expect("foto").to_rgba8();
            let (w, h) = (im.width() as usize, im.height() as usize);
            let mut payload = Vec::with_capacity(w * h * 8);
            for p in im.pixels() {
                for c in 0..4 {
                    payload
                        .extend_from_slice(&half::f16::from_f32(p[c] as f32 / 255.0).to_le_bytes());
                }
            }
            let key = format!("l{i}");
            crate::smart::cache(&serde_json::json!({"key": key}), w, h, &payload).expect("cache");
            let t = std::time::Instant::now();
            let r =
                sky(&serde_json::json!({"key": key, "model": models.join("skyseg"), "tile": 512}))
                    .expect("lucht");
            let hd: Vec<u32> = r[..16]
                .chunks_exact(4)
                .map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]]))
                .collect();
            println!("{f}: {:?} vak {:?}", t.elapsed(), hd);
            if hd[2] > 0 {
                let v: Vec<u8> = r[16..]
                    .chunks_exact(2)
                    .map(|c| (half::f16::from_le_bytes([c[0], c[1]]).to_f32() * 255.0) as u8)
                    .collect();
                image::GrayImage::from_raw(hd[2], hd[3], v)
                    .expect("img")
                    .save(std::env::temp_dir().join(format!("ai_lucht{i}.png")))
                    .expect("save");
            }
        }
    }

    #[test]
    #[ignore]
    fn ai_echt() {
        let rss = || {
            let st = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
            st.lines()
                .filter(|l| l.starts_with("VmRSS") || l.starts_with("VmHWM"))
                .collect::<Vec<_>>()
                .join(" ")
        };
        let models = PathBuf::from(std::env::var("YELU_MODELS_DIR").expect("YELU_MODELS_DIR"));
        let foto = std::env::var("YELU_AI_FOTO").expect("YELU_AI_FOTO");
        let im = image::open(&foto).expect("foto").to_rgba8();
        let (w, h) = (im.width() as usize, im.height() as usize);
        let mut payload = Vec::with_capacity(w * h * 8);
        for p in im.pixels() {
            for c in 0..4 {
                payload.extend_from_slice(&half::f16::from_f32(p[c] as f32 / 255.0).to_le_bytes());
            }
        }
        crate::smart::cache(&serde_json::json!({"key": "t"}), w, h, &payload).expect("cache");
        let head = |b: &[u8]| -> Vec<u32> {
            b[..16]
                .chunks_exact(4)
                .map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]]))
                .collect()
        };
        let save = |b: &[u8], name: &str| {
            let hd = head(b);
            let (rw, rh) = (hd[2], hd[3]);
            let v: Vec<u8> = b[16..]
                .chunks_exact(2)
                .map(|c| (half::f16::from_le_bytes([c[0], c[1]]).to_f32() * 255.0) as u8)
                .collect();
            if rw > 0 {
                image::GrayImage::from_raw(rw, rh, v)
                    .expect("img")
                    .save(std::env::temp_dir().join(name))
                    .expect("save");
            }
            hd
        };
        let sam = models.join("sam2-small").to_string_lossy().to_string();
        let t = std::time::Instant::now();
        let r = sam_select(&serde_json::json!({"key": "t", "model": sam, "points": [[w as f64 * 0.5, h as f64 * 0.75, 1]], "tile": 512})).expect("sam");
        println!(
            "klik (met voorbereiden): {:?} vak {:?}",
            t.elapsed(),
            save(&r, "ai_sam.png")
        );
        let t = std::time::Instant::now();
        let r = sam_select(&serde_json::json!({"key": "t", "model": sam, "points": [[w as f64 * 0.5, h as f64 * 0.75, 1], [w as f64 * 0.6, h as f64 * 0.45, 1]], "tile": 512})).expect("sam2");
        println!(
            "tweede klik: {:?} vak {:?} {}",
            t.elapsed(),
            head(&r),
            rss()
        );
        let t = std::time::Instant::now();
        let r = subject(&serde_json::json!({"key": "t", "model": models.join("birefnet-lite").to_string_lossy(), "tile": 512})).expect("subject");
        println!(
            "onderwerp: {:?} vak {:?} {}",
            t.elapsed(),
            save(&r, "ai_subject.png"),
            rss()
        );
        let t = std::time::Instant::now();
        let _ = subject(&serde_json::json!({"key": "t", "model": models.join("birefnet-lite").to_string_lossy(), "tile": 512})).expect("subject");
        println!("onderwerp opnieuw: {:?} {}", t.elapsed(), rss());
        // object verwijderen: een vak van 600×600 midden in een gebied van 1200×1200
        let (x0, y0, s) = (w / 2 - 600, h / 2 - 600, 1200usize);
        let mut px = Vec::with_capacity(s * s);
        let mut mask = vec![0f32; s * s];
        for y in 0..s {
            for x in 0..s {
                let p = im.get_pixel((x0 + x) as u32, (y0 + y) as u32);
                px.push([
                    p[0] as f32 / 255.0,
                    p[1] as f32 / 255.0,
                    p[2] as f32 / 255.0,
                    1.0,
                ]);
                if (300..900).contains(&x) && (300..900).contains(&y) {
                    mask[y * s + x] = 1.0;
                }
            }
        }
        let t = std::time::Instant::now();
        let out = inpaint(
            &models.join("lama").join("lama_fp32.onnx"),
            &px,
            &mask,
            s,
            s,
        )
        .expect("lama");
        println!("object verwijderen 1200 px: {:?} {}", t.elapsed(), rss());
        let buf: Vec<u8> = out
            .iter()
            .flat_map(|p| [0, 1, 2].map(|c| (p[c].clamp(0.0, 1.0) * 255.0) as u8))
            .collect();
        image::RgbImage::from_raw(s as u32, s as u32, buf)
            .expect("rgb")
            .save(std::env::temp_dir().join("ai_lama.png"))
            .expect("save");
    }
}

// ---------------------------------------------------------------------------------------------
// Opschalen: Real-ESRGAN (BSD-3-Clause), eigen ONNX-export met vrije invoermaat

/// Schaalt een tegel (rechte RGBA 0..1, gecodeerde waarden) op met het model. Geeft de pixels en
/// de nieuwe maat; de dekking wordt bilineair meegeschaald.
/// `keep` (0..1) mengt de oorspronkelijke textuur (zacht vergroot) terug in, zodat korrel en fijne
/// structuur niet glad gepoetst worden.
pub fn upscale(
    model: &Path,
    px: &[[f32; 4]],
    w: usize,
    h: usize,
    keep: f32,
) -> Result<(Vec<[f32; 4]>, usize, usize)> {
    if px.len() != w * h || w == 0 || h == 0 {
        return Err(anyhow!("ongeldige tegel voor opschalen"));
    }
    // aanvullen tot een veelvoud van 256 (de rand herhalen): zo komen er maar enkele maten voor, die
    // op de videokaart vooraf klaargezet kunnen worden
    let (pw, ph) = (w.next_multiple_of(256), h.next_multiple_of(256));
    let n = pw * ph;
    let mut img = vec![0f32; 3 * n];
    for y in 0..ph {
        for x in 0..pw {
            let p = px[y.min(h - 1) * w + x.min(w - 1)];
            for c in 0..3 {
                img[c * n + y * pw + x] = p[c].clamp(0.0, 1.0);
            }
        }
    }
    let out = run(
        model,
        vec![("input", Input::F32(vec![1, 3, ph as i64, pw as i64], img))],
    )?;
    let (shape, res) = out
        .values()
        .next()
        .ok_or_else(|| anyhow!("onverwachte uitvoer van het opschaalmodel"))?;
    if shape.len() != 4 || shape[1] != 3 {
        return Err(anyhow!("onverwachte vorm van het opschaalmodel: {shape:?}"));
    }
    let (rh, rw) = (shape[2] as usize, shape[3] as usize);
    let (oh, ow) = (h * rh / ph, w * rw / pw);
    let (on, rn) = (ow * oh, rw * rh);
    let (sx, sy) = (w as f32 / ow as f32, h as f32 / oh as f32);
    // bilineair uit de bron (dekking, en de terug te mengen textuur)
    let soft = |x: usize, y: usize| -> [f32; 4] {
        let fx = ((x as f32 + 0.5) * sx - 0.5).clamp(0.0, (w - 1) as f32);
        let fy = ((y as f32 + 0.5) * sy - 0.5).clamp(0.0, (h - 1) as f32);
        let (x0, y0) = (fx as usize, fy as usize);
        let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
        let (tx, ty) = (fx - x0 as f32, fy - y0 as f32);
        let a = |x: usize, y: usize, c: usize| px[y * w + x][c];
        [0, 1, 2, 3].map(|c| {
            (a(x0, y0, c) * (1.0 - tx) + a(x1, y0, c) * tx) * (1.0 - ty)
                + (a(x0, y1, c) * (1.0 - tx) + a(x1, y1, c) * tx) * ty
        })
    };
    let keep = keep.clamp(0.0, 1.0);
    let o: Vec<[f32; 4]> = (0..on)
        .map(|i| {
            let (x, y) = (i % ow, i / ow);
            let s = soft(x, y);
            let m = |c: usize, v: f32| {
                (v.clamp(0.0, 1.0) * (1.0 - keep) + s[c].clamp(0.0, 1.0) * keep).clamp(0.0, 1.0)
            };
            let k = y * rw + x;
            [m(0, res[k]), m(1, res[rn + k]), m(2, res[2 * rn + k]), s[3]]
        })
        .collect();
    Ok((o, ow, oh))
}

// ---------------------------------------------------------------------------------------------
// Ruisonderdrukking: SCUNet (Apache-2.0), vaste invoer van 256×256

/// Ontruist een tegel (rechte RGBA 0..1, hoogstens 256×256). Kleiner wordt aangevuld door te
/// spiegelen. `strength` 0..1 mengt met het origineel (1 = volledig het model). Alfa blijft.
pub fn denoise(model: &Path, px: &[[f32; 4]], w: usize, h: usize, strength: f32) -> Result<Vec<[f32; 4]>> {
    const S: usize = 256;
    if px.len() != w * h || w == 0 || h == 0 || w > S || h > S {
        return Err(anyhow!("ongeldige tegel voor ruisonderdrukking"));
    }
    let mirror = |i: usize, n: usize| -> usize {
        if n == 1 {
            return 0;
        }
        let p = 2 * (n - 1);
        let m = i % p;
        if m < n { m } else { p - m }
    };
    let mut img = vec![0f32; 3 * S * S];
    for y in 0..S {
        let sy = mirror(y, h);
        for x in 0..S {
            let p = px[sy * w + mirror(x, w)];
            for c in 0..3 {
                img[c * S * S + y * S + x] = p[c].clamp(0.0, 1.0);
            }
        }
    }
    let out = run(model, vec![("input", Input::F32(vec![1, 3, S as i64, S as i64], img))])?;
    let (_, res) = out.get("output").ok_or_else(|| anyhow!("onverwachte uitvoer van het ruismodel"))?;
    if res.len() != 3 * S * S {
        return Err(anyhow!("onverwachte grootte van de uitvoer van het ruismodel"));
    }
    let k = strength.clamp(0.0, 1.0);
    Ok((0..w * h)
        .map(|i| {
            let (x, y) = (i % w, i / w);
            let o = px[i];
            let mut p = o;
            for c in 0..3 {
                p[c] = o[c] + (res[c * S * S + y * S + x].clamp(0.0, 1.0) - o[c]) * k;
            }
            p
        })
        .collect())
}
