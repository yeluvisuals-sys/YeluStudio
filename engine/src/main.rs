//! YeluStudio-beeldmotor. Draait als apart proces naast de interface.
//!
//! Protocol over stdin/stdout, per bericht:
//!   u32 LE lengte + JSON-kop, daarna u64 LE lengte + binaire gegevens (mag 0 zijn).
//! Pixels worden uitgewisseld als RGBA half float (f16), little-endian, niet-voorvermenigvuldigd.

mod codecs;
mod color;

use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::Path;

fn read_msg(r: &mut impl Read) -> io::Result<Option<(Value, Vec<u8>)>> {
    let mut len4 = [0u8; 4];
    match r.read_exact(&mut len4) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }
    let mut head = vec![0u8; u32::from_le_bytes(len4) as usize];
    r.read_exact(&mut head)?;
    let mut len8 = [0u8; 8];
    r.read_exact(&mut len8)?;
    let mut payload = vec![0u8; u64::from_le_bytes(len8) as usize];
    r.read_exact(&mut payload)?;
    let v = serde_json::from_slice(&head).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    Ok(Some((v, payload)))
}

fn write_msg(w: &mut impl Write, head: &Value, payload: &[u8]) -> io::Result<()> {
    let h = serde_json::to_vec(head)?;
    w.write_all(&(h.len() as u32).to_le_bytes())?;
    w.write_all(&h)?;
    w.write_all(&(payload.len() as u64).to_le_bytes())?;
    w.write_all(payload)?;
    w.flush()
}

fn f16_to_pixels(b: &[u8]) -> Result<Vec<[f32; 4]>> {
    if b.len() % 8 != 0 {
        return Err(anyhow!("ongeldige pixelgegevens"));
    }
    let halves: Vec<half::f16> = b.chunks_exact(2).map(|c| half::f16::from_le_bytes([c[0], c[1]])).collect();
    let mut f = vec![0f32; halves.len()];
    half::slice::HalfFloatSliceExt::convert_to_f32_slice(&halves[..], &mut f);
    Ok(f.chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect())
}

fn pixels_to_f16(px: &[[f32; 4]]) -> Vec<u8> {
    let flat: &[f32] = unsafe { std::slice::from_raw_parts(px.as_ptr() as *const f32, px.len() * 4) };
    let mut h = vec![half::f16::ZERO; flat.len()];
    half::slice::HalfFloatSliceExt::convert_from_f32_slice(&mut h[..], flat);
    let mut out = Vec::with_capacity(h.len() * 2);
    for v in h {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

fn handle(cmd: &Value, payload: Vec<u8>) -> Result<(Value, Vec<u8>)> {
    let op = cmd["op"].as_str().unwrap_or("");
    match op {
        "ping" => Ok((json!({"ok": true, "version": env!("CARGO_PKG_VERSION")}), vec![])),
        "decode" => {
            let path = cmd["path"].as_str().ok_or_else(|| anyhow!("pad ontbreekt"))?;
            let target = cmd["target"].as_str().unwrap_or("auto");
            let fallback = color::Space::parse(cmd["fallback"].as_str().unwrap_or("srgb"))?;
            let d = codecs::decode(Path::new(path), target, fallback)?;
            Ok((json!({"ok": true, "info": d.info}), pixels_to_f16(&d.pixels)))
        }
        "encode" => {
            let opts: codecs::EncodeOptions = serde_json::from_value(cmd["options"].clone())?;
            let px = f16_to_pixels(&payload)?;
            let info = codecs::encode(&opts, px)?;
            Ok((json!({"ok": true, "info": info}), vec![]))
        }
        "convert" => {
            let src = color::Space::parse(cmd["from"].as_str().unwrap_or(""))?;
            let dst = color::Space::parse(cmd["to"].as_str().unwrap_or(""))?;
            let mut px = f16_to_pixels(&payload)?;
            if src != dst {
                let t = color::transform(&color::profile(src)?, &color::profile(dst)?)?;
                color::apply(&t, &mut px);
            }
            Ok((json!({"ok": true}), pixels_to_f16(&px)))
        }
        "icc" => {
            let s = color::Space::parse(cmd["space"].as_str().unwrap_or(""))?;
            Ok((json!({"ok": true, "description": s.description()}), color::icc_bytes(s)?))
        }
        _ => Err(anyhow!("onbekende opdracht: {op}")),
    }
}

fn main() -> Result<()> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut r = BufReader::with_capacity(1 << 20, stdin.lock());
    let mut w = BufWriter::with_capacity(1 << 20, stdout.lock());
    while let Some((cmd, payload)) = read_msg(&mut r)? {
        let id = cmd["id"].clone();
        let (mut head, out) = match std::panic::catch_unwind(|| handle(&cmd, payload)) {
            Ok(Ok(v)) => v,
            Ok(Err(e)) => (json!({"ok": false, "error": format!("{e:#}")}), vec![]),
            Err(_) => (json!({"ok": false, "error": "interne fout in de beeldmotor"}), vec![]),
        };
        head["id"] = id;
        write_msg(&mut w, &head, &out)?;
    }
    Ok(())
}
