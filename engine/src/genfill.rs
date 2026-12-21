//! Generatief vullen en uitbreiden met Stable Diffusion 1.5 Inpainting (CreativeML OpenRAIL-M),
//! lokaal via ONNX Runtime. Het werk is opgedeeld in stappen (`start`, `step`, `finish`), zodat de
//! interface tussendoor voortgang toont, kan annuleren en de beeldmotor niet minutenlang vastzit.
//!
//! De modellen (fp16) staan in één map: `unet/`, `text_encoder/`, `vae_encoder/`, `vae_decoder/`
//! (elk `model.onnx`), plus `vocab.json` en `merges.txt` voor de woordsplitser.
use crate::ai::{self, Input};
use crate::clip::Tokenizer;
use anyhow::{Result, anyhow};
use half::f16;
use image::{ImageBuffer, Rgba, imageops::FilterType};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Schaal van de latente ruimte van SD 1.5.
const LATENT_SCALE: f32 = 0.18215;
/// Lengte van de lange zijde waarop het model rekent (SD 1.5 is getraind op 512×512).
const MODEL_LONG: usize = 512;

pub struct Job {
    dir: PathBuf,
    /// grootte van het gebied in documentpixels
    w: usize,
    h: usize,
    /// grootte waarop het model rekent (veelvoud van 64)
    mw: usize,
    mh: usize,
    original: Vec<[f32; 4]>,
    mask: Vec<f32>,
    cond: Vec<f16>,
    lat_extra: Vec<f32>,
    z: Vec<f32>,
    timesteps: Vec<usize>,
    ratio: usize,
    i: usize,
    guidance: f32,
    alphas: Vec<f64>,
}

static JOB: Mutex<Option<Job>> = Mutex::new(None);

fn round64(v: f32) -> usize {
    (((v / 64.0).round() as usize) * 64).max(256)
}

/// Herschaalt rechte RGBA-pixels (kwalitatief: driehoek bij verkleinen, Catmull-Rom bij vergroten).
pub fn resize(px: &[[f32; 4]], w: usize, h: usize, nw: usize, nh: usize) -> Vec<[f32; 4]> {
    if (w, h) == (nw, nh) {
        return px.to_vec();
    }
    let flat: Vec<f32> = px.iter().flat_map(|p| *p).collect();
    let buf: ImageBuffer<Rgba<f32>, Vec<f32>> =
        ImageBuffer::from_raw(w as u32, h as u32, flat).expect("grootte klopt");
    let filter = if nw < w || nh < h {
        FilterType::Triangle
    } else {
        FilterType::CatmullRom
    };
    let out = image::imageops::resize(&buf, nw as u32, nh as u32, filter);
    out.into_raw()
        .chunks_exact(4)
        .map(|c| [c[0], c[1], c[2], c[3]])
        .collect()
}

fn resize_mono(m: &[f32], w: usize, h: usize, nw: usize, nh: usize) -> Vec<f32> {
    let px: Vec<[f32; 4]> = m.iter().map(|&v| [v, v, v, 1.0]).collect();
    resize(&px, w, h, nw, nh)
        .into_iter()
        .map(|p| p[0].clamp(0.0, 1.0))
        .collect()
}

/// Maximum- of gemiddeldefilter (vierkant, straal r), gescheiden in twee richtingen.
fn filter_mono(m: &[f32], w: usize, h: usize, r: usize, max: bool) -> Vec<f32> {
    if r == 0 {
        return m.to_vec();
    }
    let pass = |src: &[f32], horizontal: bool| -> Vec<f32> {
        let mut out = vec![0f32; w * h];
        let (len, lines) = if horizontal { (w, h) } else { (h, w) };
        let idx = |line: usize, i: usize| {
            if horizontal {
                line * w + i
            } else {
                i * w + line
            }
        };
        for line in 0..lines {
            if max {
                for i in 0..len {
                    let (a, b) = (i.saturating_sub(r), (i + r).min(len - 1));
                    out[idx(line, i)] = (a..=b).map(|j| src[idx(line, j)]).fold(0.0, f32::max);
                }
            } else {
                let mut acc = 0f32;
                let n = (2 * r + 1) as f32;
                let at = |j: isize| src[idx(line, j.clamp(0, len as isize - 1) as usize)];
                for j in -(r as isize)..=(r as isize) {
                    acc += at(j);
                }
                for i in 0..len {
                    out[idx(line, i)] = acc / n;
                    acc += at(i as isize + r as isize + 1) - at(i as isize - r as isize);
                }
            }
        }
        out
    };
    pass(&pass(m, true), false)
}

/// Eenvoudige, herhaalbare ruisbron (PCG32 + Box-Muller).
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u32 {
        let old = self.0;
        self.0 = old
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        let x = (((old >> 18) ^ old) >> 27) as u32;
        x.rotate_right((old >> 59) as u32)
    }
    fn uniform(&mut self) -> f64 {
        (self.next() as f64 + 0.5) / 4294967296.0
    }
    fn normal(&mut self) -> f32 {
        let (a, b) = (self.uniform(), self.uniform());
        ((-2.0 * a.ln()).sqrt() * (2.0 * std::f64::consts::PI * b).cos()) as f32
    }
}

fn text_embeddings(dir: &Path, prompt: &str, negative: &str) -> Result<Vec<f16>> {
    let tok = Tokenizer::load(dir)?;
    let ids: Vec<i32> = tok
        .encode(negative)
        .into_iter()
        .chain(tok.encode(prompt))
        .map(|v| v as i32)
        .collect();
    let out = ai::run(
        &dir.join("text_encoder/model.onnx"),
        vec![("input_ids", Input::I32(vec![2, 77], ids))],
    )?;
    let (shape, data) = out
        .get("last_hidden_state")
        .ok_or_else(|| anyhow!("onverwachte uitvoer van de tekstcodering"))?;
    if shape.as_slice() != [2, 77, 768] {
        return Err(anyhow!("onverwachte vorm van de tekstcodering: {shape:?}"));
    }
    Ok(data.iter().map(|&v| f16::from_f32(v)).collect())
}

/// Begint een opdracht: tekst coderen, het gebied verkleinen en het zichtbare deel coderen.
/// Geeft het aantal stappen terug.
pub fn start(
    dir: &Path,
    px: Vec<[f32; 4]>,
    mask: Vec<f32>,
    w: usize,
    h: usize,
    prompt: &str,
    negative: &str,
    steps: usize,
    guidance: f32,
    seed: u64,
) -> Result<serde_json::Value> {
    if px.len() != w * h || mask.len() != w * h || w == 0 || h == 0 {
        return Err(anyhow!("ongeldig gebied voor generatief vullen"));
    }
    *JOB.lock().map_err(|_| anyhow!("generatief vullen bezet"))? = None;
    let f = MODEL_LONG as f32 / w.max(h) as f32;
    let (mw, mh) = (round64(w as f32 * f), round64(h as f32 * f));
    let (lw, lh) = (mw / 8, mh / 8);
    let small = resize(&px, w, h, mw, mh);
    let small_mask = resize_mono(&mask, w, h, mw, mh);
    // het te vullen deel wordt grijs (0 in -1..1), de rest is context
    let mut masked = vec![f16::ZERO; 3 * mw * mh];
    for (i, p) in small.iter().enumerate() {
        let keep = if small_mask[i] >= 0.5 { 0.0 } else { 1.0 };
        for c in 0..3 {
            masked[c * mw * mh + i] = f16::from_f32((p[c].clamp(0.0, 1.0) * 2.0 - 1.0) * keep);
        }
    }
    let cond = text_embeddings(dir, prompt, negative)?;
    let enc = ai::run(
        &dir.join("vae_encoder/model.onnx"),
        vec![(
            "sample",
            Input::F16(vec![1, 3, mh as i64, mw as i64], masked),
        )],
    )?;
    let (_, lat) = enc
        .get("latent_sample")
        .ok_or_else(|| anyhow!("onverwachte uitvoer van de beeldcodering"))?;
    if lat.len() != 4 * lw * lh {
        return Err(anyhow!("onverwachte grootte van de beeldcodering"));
    }
    // masker op latente grootte: een vak telt mee zodra er iets in te vullen valt
    let mut lat_extra = vec![0f32; 5 * lw * lh];
    for ly in 0..lh {
        for lx in 0..lw {
            let mut m = 0f32;
            for y in ly * 8..ly * 8 + 8 {
                for x in lx * 8..lx * 8 + 8 {
                    m = m.max(small_mask[y * mw + x]);
                }
            }
            lat_extra[ly * lw + lx] = if m >= 0.5 { 1.0 } else { 0.0 };
        }
    }
    for (i, v) in lat.iter().enumerate() {
        lat_extra[lw * lh + i] = v * LATENT_SCALE;
    }
    let mut rng = Rng(seed.wrapping_mul(0x9E3779B97F4A7C15) | 1);
    let z: Vec<f32> = (0..4 * lw * lh).map(|_| rng.normal()).collect();
    // planning zoals de PNDM/DDIM-planner van SD 1.5: "leading" met verschuiving 1
    let steps = steps.clamp(1, 100);
    let ratio = 1000 / steps;
    let timesteps: Vec<usize> = (0..steps).rev().map(|i| i * ratio + 1).collect();
    let (b0, b1) = (0.00085f64.sqrt(), 0.012f64.sqrt());
    let mut alphas = Vec::with_capacity(1000);
    let mut acc = 1.0f64;
    for i in 0..1000 {
        let b = b0 + (b1 - b0) * i as f64 / 999.0;
        acc *= 1.0 - b * b;
        alphas.push(acc);
    }
    *JOB.lock().map_err(|_| anyhow!("generatief vullen bezet"))? = Some(Job {
        dir: dir.to_path_buf(),
        w,
        h,
        mw,
        mh,
        original: px,
        mask,
        cond,
        lat_extra,
        z,
        timesteps,
        ratio,
        i: 0,
        guidance,
        alphas,
    });
    Ok(serde_json::json!({"steps": steps, "mw": mw, "mh": mh}))
}

/// Eén ontruisstap (DDIM, zonder extra ruis). Geeft het aantal gedane stappen terug.
pub fn step() -> Result<usize> {
    let mut slot = JOB.lock().map_err(|_| anyhow!("generatief vullen bezet"))?;
    let j = slot
        .as_mut()
        .ok_or_else(|| anyhow!("geen generatieve opdracht gestart"))?;
    if j.i >= j.timesteps.len() {
        return Ok(j.i);
    }
    let (lw, lh) = (j.mw / 8, j.mh / 8);
    let n = lw * lh;
    let t = j.timesteps[j.i];
    let mut sample = Vec::with_capacity(2 * 9 * n);
    for _ in 0..2 {
        sample.extend(
            j.z.iter()
                .chain(j.lat_extra.iter())
                .map(|&v| f16::from_f32(v)),
        );
    }
    let out = ai::run(
        &j.dir.join("unet/model.onnx"),
        vec![
            (
                "sample",
                Input::F16(vec![2, 9, lh as i64, lw as i64], sample),
            ),
            (
                "timestep",
                Input::F16(vec![2], vec![f16::from_f32(t as f32); 2]),
            ),
            (
                "encoder_hidden_states",
                Input::F16(vec![2, 77, 768], j.cond.clone()),
            ),
        ],
    )?;
    let (_, e) = out
        .get("out_sample")
        .ok_or_else(|| anyhow!("onverwachte uitvoer van het beeldmodel"))?;
    if e.len() != 8 * n {
        return Err(anyhow!(
            "onverwachte grootte van de uitvoer van het beeldmodel"
        ));
    }
    let a = j.alphas[t];
    let prev = t as isize - j.ratio as isize;
    let ap = if prev >= 0 {
        j.alphas[prev as usize]
    } else {
        j.alphas[0]
    };
    let (sa, s1a, sap, s1ap) = (a.sqrt(), (1.0 - a).sqrt(), ap.sqrt(), (1.0 - ap).sqrt());
    for k in 0..4 * n {
        let eps = (e[k] + j.guidance * (e[4 * n + k] - e[k])) as f64;
        let x0 = (j.z[k] as f64 - s1a * eps) / sa;
        j.z[k] = (sap * x0 + s1ap * eps) as f32;
    }
    j.i += 1;
    Ok(j.i)
}

/// Rondt af: decoderen, terug naar de echte grootte, kleur laten aansluiten en een zachte rand.
/// Geeft rechte RGBA terug waarvan alfa zegt waar het nieuwe beeld komt.
pub fn finish(upscaler: Option<&Path>) -> Result<(Vec<[f32; 4]>, usize, usize)> {
    let j = JOB
        .lock()
        .map_err(|_| anyhow!("generatief vullen bezet"))?
        .take()
        .ok_or_else(|| anyhow!("geen generatieve opdracht gestart"))?;
    let (mw, mh, w, h) = (j.mw, j.mh, j.w, j.h);
    let lat: Vec<f16> =
        j.z.iter()
            .map(|&v| f16::from_f32(v / LATENT_SCALE))
            .collect();
    let out = ai::run(
        &j.dir.join("vae_decoder/model.onnx"),
        vec![(
            "latent_sample",
            Input::F16(vec![1, 4, (mh / 8) as i64, (mw / 8) as i64], lat),
        )],
    )?;
    let (_, img) = out
        .get("sample")
        .ok_or_else(|| anyhow!("onverwachte uitvoer van de beelddecodering"))?;
    let n = mw * mh;
    if img.len() != 3 * n {
        return Err(anyhow!("onverwachte grootte van de beelddecodering"));
    }
    let small: Vec<[f32; 4]> = (0..n)
        .map(|i| {
            [0, 1, 2]
                .map(|c| ((img[c * n + i] + 1.0) * 0.5).clamp(0.0, 1.0))
                .into_iter()
                .chain([1.0])
                .collect::<Vec<_>>()
                .try_into()
                .unwrap_or([0.0; 4])
        })
        .collect();
    // flink vergroten met het opschaalmodel geeft meer detail dan alleen interpoleren
    let mut out_px = match upscaler {
        Some(m) if w.max(h) as f32 >= 1.5 * mw.max(mh) as f32 && m.exists() => {
            let (up, uw, uh) = ai::upscale(m, &small, mw, mh, 0.25)?;
            resize(&up, uw, uh, w, h)
        }
        _ => resize(&small, mw, mh, w, h),
    };
    // zachte rand: iets ruimer dan de selectie (het model vult ook daar) en dan vervagen
    let scale = w.max(h) as f32 / mw.max(mh) as f32;
    let r = ((3.0 * scale).round() as usize).max(2);
    let alpha = filter_mono(&filter_mono(&j.mask, w, h, r, true), w, h, r, false);
    // kleur laten aansluiten: gemiddeld verschil in de rand net buiten de selectie
    let ring = filter_mono(&j.mask, w, h, 4 * r, true);
    let (mut diff, mut cnt) = ([0f64; 3], 0usize);
    for i in 0..w * h {
        if ring[i] > 0.5 && alpha[i] < 0.02 {
            for c in 0..3 {
                diff[c] += (j.original[i][c] - out_px[i][c]) as f64;
            }
            cnt += 1;
        }
    }
    if cnt > 16 {
        let d = diff.map(|v| (v / cnt as f64) as f32);
        for p in out_px.iter_mut() {
            for c in 0..3 {
                p[c] = (p[c] + d[c]).clamp(0.0, 1.0);
            }
        }
    }
    for (i, p) in out_px.iter_mut().enumerate() {
        p[3] = alpha[i].clamp(0.0, 1.0);
    }
    Ok((out_px, w, h))
}

pub fn cancel() {
    if let Ok(mut s) = JOB.lock() {
        *s = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_en_ruis() {
        let (w, h) = (9, 7);
        let mut m = vec![0f32; w * h];
        m[3 * w + 4] = 1.0;
        let d = filter_mono(&m, w, h, 1, true);
        assert_eq!(d.iter().filter(|&&v| v == 1.0).count(), 9);
        let b = filter_mono(&d, w, h, 1, false);
        assert!((b.iter().sum::<f32>() - 9.0).abs() < 1e-3);
        let mut r = Rng(7);
        let v: Vec<f32> = (0..20000).map(|_| r.normal()).collect();
        let mean = v.iter().sum::<f32>() / v.len() as f32;
        let var = v.iter().map(|x| (x - mean) * (x - mean)).sum::<f32>() / v.len() as f32;
        assert!(
            mean.abs() < 0.03 && (var - 1.0).abs() < 0.05,
            "{mean} {var}"
        );
        assert_eq!(round64(512.0 * 0.66), 320);
    }

    /// Volledige run met het echte model (traag): YELU_SD_DIR=... YELU_ORT_DYLIB=... cargo test --release gen_echt -- --ignored --nocapture
    #[test]
    #[ignore]
    fn gen_echt() {
        let dir = PathBuf::from(std::env::var("YELU_SD_DIR").expect("YELU_SD_DIR"));
        let (w, h) = (640, 480);
        let px: Vec<[f32; 4]> = (0..w * h)
            .map(|i| {
                let y = (i / w) as f32 / h as f32;
                if y < 0.5 {
                    [0.45, 0.65, 0.95, 1.0]
                } else {
                    [0.3, 0.55, 0.25, 1.0]
                }
            })
            .collect();
        let mask: Vec<f32> = (0..w * h)
            .map(|i| {
                let (x, y) = (i % w, i / w);
                if (200..440).contains(&x) && (150..380).contains(&y) {
                    1.0
                } else {
                    0.0
                }
            })
            .collect();
        let t = std::time::Instant::now();
        let info = start(&dir, px, mask, w, h, "a red barn", "", 4, 7.5, 1).expect("start");
        eprintln!("start {:?} {info}", t.elapsed());
        for _ in 0..4 {
            step().expect("stap");
        }
        eprintln!("stappen {:?}", t.elapsed());
        let (o, ow, oh) = finish(None).expect("klaar");
        assert_eq!((ow, oh), (w, h));
        // buiten de selectie (ver van de rand) is alfa 0, middenin 1
        assert_eq!(o[10 * w + 10][3], 0.0);
        assert!(o[265 * w + 320][3] > 0.99);
        eprintln!("klaar {:?}", t.elapsed());
    }
}
