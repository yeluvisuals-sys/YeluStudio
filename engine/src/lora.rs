//! Verwerkt een LoRA (een klein bestand met aanpassingen) in een bestaand ONNX-model. Zo hoeft voor een snellere versie
//! van een groot model alleen het kleine bestand gedownload te worden. Het model wordt gekopieerd en alleen de gewichten
//! die de LoRA verandert worden op hun plek in de kopie aangepast; de rest van het bestand blijft gelijk.
use anyhow::{Result, anyhow, bail};
use half::f16;
use rayon::prelude::*;
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom, Write};
use std::path::Path;

/// Waar een gewicht in het ONNX-bestand staat.
#[derive(Debug, Default, Clone)]
struct Weight {
    name: String,
    dims: Vec<usize>,
    kind: u64,
    at: u64,
    len: usize,
}
#[derive(Debug, Default)]
struct Node {
    name: String,
    op: String,
    inputs: Vec<String>,
}
struct Reader {
    f: BufReader<File>,
    pos: u64,
}
impl Reader {
    fn varint(&mut self) -> Result<u64> {
        let (mut v, mut b) = (0u64, [0u8]);
        for shift in (0..64).step_by(7) {
            self.f.read_exact(&mut b)?;
            self.pos += 1;
            v |= ((b[0] & 127) as u64) << shift;
            if b[0] < 128 {
                return Ok(v);
            }
        }
        bail!("beschadigd modelbestand")
    }
    fn skip(&mut self, n: u64) -> Result<()> {
        self.f.seek_relative(n as i64)?;
        self.pos += n;
        Ok(())
    }
    fn bytes(&mut self, n: u64) -> Result<Vec<u8>> {
        if n > 1 << 24 {
            bail!("beschadigd modelbestand");
        }
        let mut b = vec![0; n as usize];
        self.f.read_exact(&mut b)?;
        self.pos += n;
        Ok(b)
    }
    fn text(&mut self, n: u64) -> Result<String> {
        Ok(String::from_utf8_lossy(&self.bytes(n)?).into_owned())
    }
    /// Loopt de velden van een bericht af; `f` krijgt het nummer en de lengte (of de waarde, bij een getal).
    fn fields(&mut self, end: u64, f: &mut dyn FnMut(&mut Self, u64, bool, u64) -> Result<()>) -> Result<()> {
        while self.pos < end {
            let tag = self.varint()?;
            match tag & 7 {
                0 => {
                    let v = self.varint()?;
                    f(self, tag >> 3, false, v)?;
                }
                1 => self.skip(8)?,
                5 => self.skip(4)?,
                2 => {
                    let n = self.varint()?;
                    let stop = self.pos + n;
                    if stop > end {
                        bail!("beschadigd modelbestand");
                    }
                    f(self, tag >> 3, true, n)?;
                    self.skip(stop - self.pos)?;
                }
                _ => bail!("beschadigd modelbestand"),
            }
        }
        Ok(())
    }
}

/// Leest de knooppunten en de plaats van de gewichten; de gewichten zelf worden overgeslagen.
fn read_onnx(path: &Path) -> Result<(Vec<Node>, Vec<Weight>)> {
    let file = File::open(path)?;
    let size = file.metadata()?.len();
    let mut r = Reader { f: BufReader::new(file), pos: 0 };
    let (mut nodes, mut weights) = (vec![], vec![]);
    r.fields(size, &mut |r, field, block, n| {
        if field != 7 || !block {
            return Ok(());
        }
        let end = r.pos + n;
        r.fields(end, &mut |r, field, block, n| {
            let end = r.pos + if block { n } else { 0 };
            if field == 1 && block {
                let mut node = Node::default();
                r.fields(end, &mut |r, field, block, n| {
                    match (field, block) {
                        (1, true) => node.inputs.push(r.text(n)?),
                        (3, true) => node.name = r.text(n)?,
                        (4, true) => node.op = r.text(n)?,
                        _ => {}
                    }
                    Ok(())
                })?;
                nodes.push(node);
            } else if field == 5 && block {
                let mut w = Weight::default();
                r.fields(end, &mut |r, field, block, n| {
                    match (field, block) {
                        (1, false) => w.dims.push(n as usize),
                        (1, true) => {
                            let end = r.pos + n;
                            while r.pos < end {
                                w.dims.push(r.varint()? as usize);
                            }
                        }
                        (2, false) => w.kind = n,
                        (8, true) => w.name = r.text(n)?,
                        (9, true) => (w.at, w.len) = (r.pos, n as usize),
                        _ => {}
                    }
                    Ok(())
                })?;
                weights.push(w);
            }
            Ok(())
        })
    })?;
    Ok((nodes, weights))
}

struct Tensor {
    shape: Vec<usize>,
    data: Vec<f32>,
}
fn read_safetensors(path: &Path) -> Result<HashMap<String, Tensor>> {
    let raw = std::fs::read(path)?;
    let bad = || anyhow!("beschadigd LoRA-bestand");
    let n = u64::from_le_bytes(raw.get(..8).ok_or_else(bad)?.try_into()?) as usize;
    let head: serde_json::Map<String, serde_json::Value> = serde_json::from_slice(raw.get(8..n.saturating_add(8)).ok_or_else(bad)?)?;
    let body = &raw[8 + n..];
    let mut out = HashMap::new();
    for (name, t) in head {
        let Some(kind) = t["dtype"].as_str() else { continue };
        let nums = |v: &serde_json::Value| -> Vec<usize> { v.as_array().into_iter().flatten().filter_map(|x| x.as_u64()).map(|x| x as usize).collect() };
        let (shape, at) = (nums(&t["shape"]), nums(&t["data_offsets"]));
        let b = at.first().zip(at.get(1)).and_then(|(&a, &b)| body.get(a..b)).ok_or_else(bad)?;
        let data: Vec<f32> = match kind {
            "F16" => b.chunks_exact(2).map(|c| f16::from_le_bytes([c[0], c[1]]).to_f32()).collect(),
            "BF16" => b.chunks_exact(2).map(|c| half::bf16::from_le_bytes([c[0], c[1]]).to_f32()).collect(),
            "F32" => b.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect(),
            _ => bail!("onbekend getaltype in de LoRA: {kind}"),
        };
        if data.len() != shape.iter().product::<usize>() {
            return Err(bad());
        }
        out.insert(name, Tensor { shape, data });
    }
    Ok(out)
}

/// `/down_blocks.0/attentions.0/to_q/MatMul` en `down_blocks.0.attentions.0.to_q.weight` worden allebei
/// `down_blocks_0_attentions_0_to_q`, zoals een LoRA zijn onderdelen noemt.
fn module(name: &str) -> String {
    let s = name.trim_start_matches('/').replace(['/', '.'], "_");
    for end in ["_MatMul", "_Gemm", "_Conv", "_weight"] {
        if let Some(s) = s.strip_suffix(end) {
            return s.into();
        }
    }
    s
}

/// up · down · schaal, met vorm [uit, in · kern].
fn delta(up: &Tensor, down: &Tensor, scale: f32) -> Vec<f32> {
    let (rank, out, cols) = (down.shape[0], up.shape[0], down.data.len() / down.shape[0]);
    let mut d = vec![0f32; out * cols];
    d.par_chunks_mut(cols).enumerate().for_each(|(o, row)| {
        for r in 0..rank {
            let k = up.data[o * rank + r] * scale;
            for (v, x) in row.iter_mut().zip(&down.data[r * cols..(r + 1) * cols]) {
                *v += k * x;
            }
        }
    });
    d
}

/// Maakt `out`: `model` met de LoRA erin verwerkt. Elk onderdeel van de LoRA moet een plek vinden, anders is het een fout.
pub fn merge(model: &Path, lora: &Path, out: &Path) -> Result<usize> {
    const PRE: &str = "lora_unet_";
    let l = read_safetensors(lora)?;
    let (nodes, weights) = read_onnx(model)?;
    let by_name: HashMap<&str, &Weight> = weights.iter().map(|w| (w.name.as_str(), w)).collect();
    // onderdeel → gewicht, en of het gewicht gekanteld is ([in, uit], zoals bij MatMul)
    let mut places: HashMap<String, (&Weight, bool)> = HashMap::new();
    for n in nodes.iter().filter(|n| matches!(n.op.as_str(), "MatMul" | "Gemm" | "Conv")) {
        let Some(w) = n.inputs.get(1).and_then(|i| by_name.get(i.as_str())) else { continue };
        places.insert(module(&n.name), (w, n.op == "MatMul"));
        if w.name.ends_with(".weight") {
            places.insert(module(&w.name), (w, n.op == "MatMul"));
        }
    }
    let mut jobs = vec![];
    for (key, down) in l.iter().filter(|(k, _)| k.ends_with(".lora_down.weight")) {
        let base = key.trim_end_matches(".lora_down.weight");
        let up = l.get(&format!("{base}.lora_up.weight")).ok_or_else(|| anyhow!("LoRA onvolledig: {base}"))?;
        let (w, flip) = base.strip_prefix(PRE).and_then(|m| places.get(m)).ok_or_else(|| anyhow!("de LoRA past niet op dit model: {base}"))?;
        let rank = *down.shape.first().filter(|r| **r > 0).ok_or_else(|| anyhow!("LoRA onvolledig: {base}"))?;
        let alpha = l.get(&format!("{base}.alpha")).and_then(|t| t.data.first().copied()).unwrap_or(rank as f32);
        let n: usize = w.dims.iter().product();
        let size = match w.kind { 1 => 4, 10 => 2, k => bail!("onverwacht getaltype {k} in het model") };
        let same = if *flip { w.dims == [down.data.len() / rank, up.shape[0]] } else { w.dims.first() == Some(&up.shape[0]) && up.shape[0] * down.data.len() / rank == n };
        if !same || up.data.len() != up.shape[0] * rank || w.len != n * size {
            bail!("de LoRA past niet op dit model: {base} {:?}", w.dims);
        }
        jobs.push((*w, *flip, up, down, alpha / rank as f32));
    }
    if jobs.is_empty() {
        bail!("de LoRA is leeg");
    }
    if let Some(p) = out.parent() {
        std::fs::create_dir_all(p)?;
    }
    let tmp = out.with_extension("deel");
    let work = || -> Result<()> {
        std::fs::copy(model, &tmp)?;
        let mut f = std::fs::OpenOptions::new().read(true).write(true).open(&tmp)?;
        for (w, flip, up, down, scale) in &jobs {
            let d = delta(up, down, *scale);
            let mut raw = vec![0u8; w.len];
            f.seek(SeekFrom::Start(w.at))?;
            f.read_exact(&mut raw)?;
            let (rows, cols) = (up.shape[0], d.len() / up.shape[0]);
            let at = |i: usize| if *flip { d[(i % rows) * cols + i / rows] } else { d[i] };
            if w.kind == 10 {
                raw.par_chunks_exact_mut(2).enumerate().for_each(|(i, c)| {
                    let v = f16::from_le_bytes([c[0], c[1]]).to_f32() + at(i);
                    c.copy_from_slice(&f16::from_f32(v).to_le_bytes());
                });
            } else {
                raw.par_chunks_exact_mut(4).enumerate().for_each(|(i, c)| {
                    let v = f32::from_le_bytes([c[0], c[1], c[2], c[3]]) + at(i);
                    c.copy_from_slice(&v.to_le_bytes());
                });
            }
            f.seek(SeekFrom::Start(w.at))?;
            f.write_all(&raw)?;
        }
        f.sync_all()?;
        drop(f);
        Ok(std::fs::rename(&tmp, out)?)
    };
    work().inspect_err(|_| _ = std::fs::remove_file(&tmp))?;
    Ok(jobs.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn var(mut v: usize) -> Vec<u8> {
        let mut o = vec![];
        while v > 127 {
            o.push((v & 127) as u8 | 128);
            v >>= 7;
        }
        o.push(v as u8);
        o
    }
    fn block(field: usize, b: &[u8]) -> Vec<u8> {
        [var(field << 3 | 2), var(b.len()), b.to_vec()].concat()
    }
    fn weight(name: &str, dims: &[usize], v: &[f32]) -> Vec<u8> {
        let raw: Vec<u8> = v.iter().flat_map(|x| f16::from_f32(*x).to_le_bytes()).collect();
        let d: Vec<u8> = dims.iter().flat_map(|d| [var(1 << 3), var(*d)].concat()).collect();
        block(5, &[d, var(2 << 3), var(10), block(8, name.as_bytes()), block(9, &raw)].concat())
    }
    fn node(op: &str, name: &str, input: &str) -> Vec<u8> {
        block(1, &[block(1, b"x"), block(1, input.as_bytes()), block(2, b"y"), block(3, name.as_bytes()), block(4, op.as_bytes())].concat())
    }
    fn safetensors(ts: &[(&str, &[usize], &[f32])]) -> Vec<u8> {
        let (mut head, mut body) = (serde_json::Map::new(), vec![]);
        for (n, s, v) in ts {
            let a = body.len();
            body.extend(v.iter().flat_map(|x| x.to_le_bytes()));
            head.insert(n.to_string(), serde_json::json!({"dtype": "F32", "shape": s, "data_offsets": [a, body.len()]}));
        }
        let h = serde_json::to_vec(&head).unwrap();
        [(h.len() as u64).to_le_bytes().to_vec(), h, body].concat()
    }
    #[test]
    fn verwerkt_lora_op_de_juiste_plek() {
        let d = std::env::temp_dir().join(format!("yelu-lora-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let graph = [
            node("MatMul", "/mid.0/to_q/MatMul", "onnx::MatMul_7"),
            node("Conv", "/conv_in/Conv", "conv_in.weight"),
            weight("onnx::MatMul_7", &[3, 2], &[0.0; 6]),
            weight("conv_in.weight", &[1, 2, 1, 1], &[1.0, 1.0]),
            weight("rest", &[2], &[5.0, 6.0]),
        ]
        .concat();
        let model = [var(1 << 3), var(8), block(7, &graph)].concat();
        std::fs::write(d.join("m.onnx"), &model).unwrap();
        let lora = [
            ("lora_unet_mid_0_to_q.lora_down.weight", &[1usize, 3][..], &[1.0f32, 2.0, 3.0][..]),
            ("lora_unet_mid_0_to_q.lora_up.weight", &[2, 1], &[1.0, 10.0]),
            ("lora_unet_mid_0_to_q.alpha", &[], &[0.5]),
            ("lora_unet_conv_in.lora_down.weight", &[1, 2, 1, 1], &[1.0, 2.0]),
            ("lora_unet_conv_in.lora_up.weight", &[1, 1, 1, 1], &[2.0]),
        ];
        std::fs::write(d.join("l"), safetensors(&lora)).unwrap();
        assert_eq!(merge(&d.join("m.onnx"), &d.join("l"), &d.join("uit/m.onnx")).unwrap(), 2);
        let get = |n: &str| {
            let p = d.join("uit/m.onnx");
            let w = read_onnx(&p).unwrap().1.into_iter().find(|w| w.name == n).unwrap();
            let raw = std::fs::read(p).unwrap();
            raw[w.at as usize..w.at as usize + w.len].chunks_exact(2).map(|c| f16::from_le_bytes([c[0], c[1]]).to_f32()).collect::<Vec<_>>()
        };
        assert_eq!(get("onnx::MatMul_7"), [0.5, 5.0, 1.0, 10.0, 1.5, 15.0]);
        assert_eq!(get("conv_in.weight"), [3.0, 5.0]);
        assert_eq!(get("rest"), [5.0, 6.0]);
        // een onderdeel zonder plek is een fout, en er blijft geen half bestand achter
        std::fs::write(d.join("l"), safetensors(&[("lora_unet_weg.lora_down.weight", &[1, 1], &[1.0]), ("lora_unet_weg.lora_up.weight", &[1, 1], &[1.0])])).unwrap();
        assert!(merge(&d.join("m.onnx"), &d.join("l"), &d.join("uit/n.onnx")).is_err());
        assert!(!d.join("uit/n.onnx").exists() && !d.join("uit/n.deel").exists());
        std::fs::remove_dir_all(d).unwrap();
    }
}
