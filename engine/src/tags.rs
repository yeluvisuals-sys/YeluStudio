//! Trefwoorden voorstellen: SigLIP 2 vergelijkt de foto met een vaste Nederlandse woordenlijst waarvan de
//! tekstvectoren vooraf berekend zijn (scripts/trefwoorden). Zo is alleen het beeldmodel nodig.
use crate::ai::{Input, run};
use anyhow::{Result, anyhow};
use image::imageops::FilterType;
use rayon::prelude::*;
use serde_json::{Value, json};
use std::path::Path;

const DIM: usize = 768;
const SIDE: u32 = 256;

/// De woorden met de hoogste overeenkomst, beste eerst: [[woord, groep, score], …].
pub fn suggest(path: &str, dir: &Path, max: usize) -> Result<Value> {
    let words: Vec<(String, String)> = serde_json::from_slice(&std::fs::read(dir.join("woorden.json"))?)?;
    let vecs = std::fs::read(dir.join("woorden.bin"))?;
    if vecs.len() != words.len() * DIM * 2 {
        return Err(anyhow!("woordenlijst past niet bij de vectoren"));
    }
    let (img, _) = crate::thumb::preview(path, 512)?;
    let rgb = img.resize_exact(SIDE, SIDE, FilterType::Triangle).to_rgb8();
    let n = (SIDE * SIDE) as usize;
    let mut x = vec![0f32; n * 3];
    for (i, p) in rgb.pixels().enumerate() {
        for c in 0..3 {
            x[c * n + i] = f32::from(p[c]) / 127.5 - 1.0;
        }
    }
    let out = run(&dir.join("vision.onnx"), vec![("image", Input::F32(vec![1, 3, i64::from(SIDE), i64::from(SIDE)], x))])?;
    let (_, v) = out.into_values().next().ok_or_else(|| anyhow!("geen uitvoer"))?;
    if v.len() != DIM {
        return Err(anyhow!("onverwachte uitvoer van het model"));
    }
    let mut s: Vec<(usize, f32)> = vecs
        .par_chunks_exact(DIM * 2)
        .enumerate()
        .map(|(i, w)| (i, w.chunks_exact(2).zip(&v).map(|(b, a)| half::f16::from_le_bytes([b[0], b[1]]).to_f32() * a).sum()))
        .collect();
    s.sort_by(|a, b| b.1.total_cmp(&a.1));
    Ok(s.iter().take(max).map(|(i, k)| json!([words[*i].0, words[*i].1, k])).collect())
}
