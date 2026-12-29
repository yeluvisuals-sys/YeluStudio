//! YeluStudio-beeldmotor. Draait als apart proces naast de interface.
//!
//! Protocol over stdin/stdout, per bericht:
//!   u32 LE lengte + JSON-kop, daarna u64 LE lengte + binaire gegevens (mag 0 zijn).
//! Pixels worden uitgewisseld als RGBA half float (f16), little-endian, niet-voorvermenigvuldigd.

mod carve;
mod cliptok;
mod codecs;
mod proof;
mod exifcopy;
mod local;
mod thumb;
mod wires;
mod cull;
mod tags;
mod geom;
mod presets;

/// De foto die nu in het venster Lens en perspectief open staat.
static GEO: std::sync::Mutex<Option<std::sync::Arc<geom::GeoBase>>> = std::sync::Mutex::new(None);
mod ai;
mod clip;
mod color;
mod denoise;
mod depth;
mod fast;
mod export;
mod face;
mod filter;
mod formats;
mod genfill;
mod liquify;
mod lora;
mod merge;
mod ops;
mod pano;
mod psd;
mod psdmeta;
mod psfiles;
mod raw;
mod resize;
mod retouch;
mod smart;
mod xform;

/// De reeks opnamen die nu samengevoegd wordt (HDR, stapelen, panorama).
static FOCUS_IDX: std::sync::Mutex<Option<(usize, usize, Vec<u8>)>> = std::sync::Mutex::new(None);
static MERGE: std::sync::Mutex<Option<merge::Set>> = std::sync::Mutex::new(None);
static PSD_OUT: std::sync::Mutex<Option<psd::Writer>> = std::sync::Mutex::new(None);
static PSD_IN: std::sync::Mutex<Option<psd::Reader>> = std::sync::Mutex::new(None);

use anyhow::{Result, anyhow};
use serde_json::{Value, json};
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
    let v =
        serde_json::from_slice(&head).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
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
    use half::slice::{HalfBitsSliceExt, HalfFloatSliceExt};
    use rayon::prelude::*;
    // in blokken, op alle kernen, zonder tussenkopie van het hele beeld
    const N: usize = 1 << 14;
    let mut out = vec![[0f32; 4]; b.len() / 8];
    out.par_chunks_mut(N).zip(b.par_chunks(N * 8)).for_each(|(o, c)| {
        let mut bits = vec![0u16; c.len() / 2];
        for (d, s) in bits.iter_mut().zip(c.chunks_exact(2)) {
            *d = u16::from_le_bytes([s[0], s[1]]);
        }
        bits.reinterpret_cast::<half::f16>().convert_to_f32_slice(o.as_flattened_mut());
    });
    Ok(out)
}

fn pixels_to_f16(px: &[[f32; 4]]) -> Vec<u8> {
    codecs::f32_to_f16_bytes(px)
}

fn f16_to_mono(b: &[u8]) -> Vec<f32> {
    b.chunks_exact(2)
        .map(|c| half::f16::from_le_bytes([c[0], c[1]]).to_f32())
        .collect()
}

fn mono_to_f16(m: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(m.len() * 2);
    for &v in m {
        out.extend_from_slice(&half::f16::from_f32(v).to_le_bytes());
    }
    out
}

fn dims(cmd: &Value) -> Result<(usize, usize)> {
    let w = cmd["w"]
        .as_u64()
        .ok_or_else(|| anyhow!("breedte ontbreekt"))? as usize;
    let h = cmd["h"]
        .as_u64()
        .ok_or_else(|| anyhow!("hoogte ontbreekt"))? as usize;
    if w == 0 || h == 0 || w * h > 400_000_000 {
        return Err(anyhow!("ongeldige afmetingen"));
    }
    Ok((w, h))
}

fn num(cmd: &Value, k: &str, def: f64) -> f64 {
    cmd[k].as_f64().unwrap_or(def)
}

/// Maskerbewerkingen: payload = masker (f16, 1 kanaal), antwoord idem.
fn mask_op(op: &str, cmd: &Value, payload: &[u8]) -> Result<Vec<u8>> {
    let (w, h) = dims(cmd)?;
    if op == "mask_refine" {
        if payload.len() != w * h * 10 {
            return Err(anyhow!("ongeldige gegevens voor randverfijning"));
        }
        let m = f16_to_mono(&payload[..w * h * 2]);
        let px = f16_to_pixels(&payload[w * h * 2..])?;
        let r = num(cmd, "radius", 4.0).max(1.0) as usize;
        let out = ops::refine(
            &m,
            &px,
            w,
            h,
            r,
            num(cmd, "eps", 0.001) as f32,
            num(cmd, "contrast", 0.0) as f32,
            num(cmd, "shift", 0.0) as f32,
        );
        return Ok(mono_to_f16(&out));
    }
    if payload.len() != w * h * 2 {
        return Err(anyhow!("ongeldige maskergegevens"));
    }
    let mut m = f16_to_mono(payload);
    let r = num(cmd, "radius", 1.0).max(0.0) as f32;
    let out = match op {
        "mask_blur" => {
            ops::gaussian(&mut m, w, h, r);
            m
        }
        "mask_grow" => ops::grow(&m, w, h, r),
        "mask_shrink" => ops::shrink(&m, w, h, r),
        "mask_border" => ops::border(&m, w, h, r),
        "mask_smooth" => ops::smooth(&m, w, h, r),
        _ => return Err(anyhow!("onbekende maskerbewerking")),
    };
    Ok(mono_to_f16(&out))
}

fn handle(cmd: &Value, payload: Vec<u8>) -> Result<(Value, Vec<u8>)> {
    let op = cmd["op"].as_str().unwrap_or("");
    match op {
        "ping" => Ok((
            json!({"ok": true, "version": env!("CARGO_PKG_VERSION")}),
            vec![],
        )),
        "decode" => {
            let path = cmd["path"]
                .as_str()
                .ok_or_else(|| anyhow!("pad ontbreekt"))?;
            let target = cmd["target"].as_str().unwrap_or("auto");
            let fallback = color::Space::parse(cmd["fallback"].as_str().unwrap_or("srgb"))?;
            let pick = formats::Pick { page: cmd["page"].as_u64().map(|p| p as usize), dpi: cmd["dpi"].as_f64().unwrap_or(0.0) as f32, scale: cmd["scale"].as_f64().unwrap_or(0.0) as f32 };
            let (info, px) = if pick.page.is_some() || pick.scale > 0.0 || formats::wants(Path::new(path)) {
                let r = formats::decode(Path::new(path), target, fallback, pick)?;
                (r.info, codecs::f32_to_f16_bytes(&r.px))
            } else {
                codecs::decode_f16(Path::new(path), target, fallback)?
            };
            Ok((json!({"ok": true, "info": info}), px))
        }
        "raw_open" => {
            let path = cmd["path"]
                .as_str()
                .ok_or_else(|| anyhow!("pad ontbreekt"))?;
            let base = if cmd["direct"].as_bool() == Some(true) { raw::load_direct(Path::new(path), cmd["quick"].as_bool() == Some(true))? } else { raw::load(Path::new(path))? };
            Ok((json!({"ok": true, "info": base.info}), vec![]))
        }
        "raw_ai" => {
            let base = raw::load(Path::new(cmd["path"].as_str().ok_or_else(|| anyhow!("pad ontbreekt"))?))?;
            let model = cmd["model"].as_str().map(|m| Path::new(m).join("scunet_color_real_psnr.onnx"));
            let (done, total) = base.ai_clean(model.as_deref(), cmd["cache"].as_str().map(Path::new), cmd["probe"].as_bool() == Some(true))?;
            Ok((json!({"ok": true, "done": done, "total": total}), vec![]))
        }
        "raw_prefetch" => {
            raw::prefetch(Path::new(cmd["path"].as_str().ok_or_else(|| anyhow!("pad ontbreekt"))?), cmd["quick"].as_bool() == Some(true));
            Ok((json!({"ok": true}), vec![]))
        }
        "raw_render" => {
            let path = cmd["path"]
                .as_str()
                .ok_or_else(|| anyhow!("pad ontbreekt"))?;
            let space = color::Space::parse(cmd["space"].as_str().unwrap_or("srgb"))?;
            let settings: raw::Settings =
                serde_json::from_value(cmd["settings"].clone()).unwrap_or_default();
            let max_long = cmd["maxLong"].as_u64().map(|v| v.max(64) as usize);
            let base = raw::load(Path::new(path))?;
            let (w, h, px, plan) = raw::render(&base, &settings, space, max_long, &|| false)?;
            // na de eerste voorvertoning: het volledige beeld op de achtergrond verder ontwikkelen
            if cmd["batch"].as_bool() != Some(true) {
                base.start_background();
            }
            Ok((
                json!({"ok": true, "w": w, "h": h, "geometry": plan.summary()}),
                pixels_to_f16(&px),
            ))
        }
        "geom_load" => {
            let w = cmd["w"]
                .as_u64()
                .ok_or_else(|| anyhow!("breedte ontbreekt"))? as usize;
            let h = cmd["h"]
                .as_u64()
                .ok_or_else(|| anyhow!("hoogte ontbreekt"))? as usize;
            let px = f16_to_pixels(&payload)?;
            if px.len() != w * h {
                return Err(anyhow!("pixelgegevens passen niet bij {w} x {h}"));
            }
            let focal35 = cmd["path"]
                .as_str()
                .and_then(|p| std::fs::read(p).ok())
                .and_then(|b| raw::focal35(&b));
            let base = geom::GeoBase::new(
                px,
                w,
                h,
                geom::LensInfo {
                    focal35,
                    ..Default::default()
                },
            );
            if let Ok(mut slot) = GEO.lock() {
                *slot = Some(std::sync::Arc::new(base));
            }
            Ok((json!({"ok": true, "focal35": focal35}), vec![]))
        }
        "geom_render" => {
            let g: geom::Geometry =
                serde_json::from_value(cmd["geometry"].clone()).unwrap_or_default();
            let max_long = cmd["maxLong"].as_u64().map(|v| v.max(64) as usize);
            let base = GEO
                .lock()
                .ok()
                .and_then(|s| s.clone())
                .ok_or_else(|| anyhow!("geen foto geladen om recht te zetten"))?;
            let (w, h, px, plan) = base
                .render(&g, max_long, &|| false)
                .ok_or_else(|| anyhow!("geannuleerd"))?;
            Ok((
                json!({"ok": true, "w": w, "h": h, "geometry": plan.summary()}),
                pixels_to_f16(&px),
            ))
        }
        "merge_begin" => {
            let space = color::Space::parse(cmd["space"].as_str().unwrap_or("srgb"))?;
            *MERGE.lock().map_err(|_| anyhow!("samenvoegen bezet"))? = Some(merge::Set::new(space));
            Ok((json!({"ok": true}), vec![]))
        }
        "merge_add" => {
            let path = cmd["path"]
                .as_str()
                .ok_or_else(|| anyhow!("pad ontbreekt"))?;
            let mut slot = MERGE.lock().map_err(|_| anyhow!("samenvoegen bezet"))?;
            let set = slot.as_mut().ok_or_else(|| anyhow!("geen reeks gestart"))?;
            let name = Path::new(path)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let (w, h, px) = if cmd["raw"].is_object() {
                let settings: raw::Settings =
                    serde_json::from_value(cmd["raw"].clone()).unwrap_or_default();
                let base = raw::load(Path::new(path))?;
                let (w, h, px, _) = raw::render(&base, &settings, set.space, None, &|| false)?;
                (w, h, px)
            } else {
                let d = codecs::decode(Path::new(path), set.space.id(), set.space)?;
                (d.info.width as usize, d.info.height as usize, d.pixels)
            };
            let bytes = std::fs::read(path).ok();
            let exif = bytes.as_deref().and_then(merge::exif_exposure);
            if set.focal35.is_none() {
                set.focal35 = bytes.as_deref().and_then(raw::focal35);
            }
            let i = set.add(name.clone(), w, h, &px, exif)?;
            Ok((
                json!({"ok": true, "i": i, "w": w, "h": h, "name": name, "exposure": exif}),
                vec![],
            ))
        }
        "merge_add_pixels" => {
            let (w, h) = dims(cmd)?;
            let px = f16_to_pixels(&payload)?;
            if px.len() != w * h {
                return Err(anyhow!("pixelgegevens passen niet bij {w} x {h}"));
            }
            let mut slot = MERGE.lock().map_err(|_| anyhow!("samenvoegen bezet"))?;
            let set = slot.as_mut().ok_or_else(|| anyhow!("geen reeks gestart"))?;
            let i = set.add(
                cmd["name"].as_str().unwrap_or("laag").to_string(),
                w,
                h,
                &px,
                cmd["exposure"].as_f64(),
            )?;
            Ok((json!({"ok": true, "i": i}), vec![]))
        }
        "merge_align" => {
            let mut slot = MERGE.lock().map_err(|_| anyhow!("samenvoegen bezet"))?;
            let set = slot.as_mut().ok_or_else(|| anyhow!("geen reeks gestart"))?;
            let mode = merge::AlignMode::parse(cmd["mode"].as_str().unwrap_or("auto"));
            let long = cmd["previewLong"].as_u64().unwrap_or(1400) as usize;
            let mut r = merge::align(
                set,
                mode,
                long,
                cmd["crop"].as_bool().unwrap_or(true),
                cmd["reference"].as_u64().map(|v| v as usize),
                &|| false,
            )?;
            if let Some(ex) = cmd["exposures"].as_array() {
                // vaste belichtingen (tests, of handmatig opgegeven)
                let v: Vec<f64> = ex.iter().filter_map(|e| e.as_f64()).collect();
                if v.len() == set.frames.len() {
                    set.exposures = v;
                    set.exposure_source = "opgegeven";
                }
            }
            r["ok"] = json!(true);
            r["pw"] = json!(set.pw);
            r["ph"] = json!(set.ph);
            r["exposures"] = json!(set.exposures);
            r["exposureSource"] = json!(set.exposure_source);
            r["names"] = json!(
                set.frames
                    .iter()
                    .map(|f| f.name.clone())
                    .collect::<Vec<_>>()
            );
            Ok((r, vec![]))
        }
        "merge_run" => {
            let slot = MERGE.lock().map_err(|_| anyhow!("samenvoegen bezet"))?;
            let set = slot.as_ref().ok_or_else(|| anyhow!("geen reeks gestart"))?;
            if !set.aligned {
                return Err(anyhow!("de opnamen zijn nog niet uitgelijnd"));
            }
            let preview = cmd["preview"].as_bool().unwrap_or(false);
            let mode = cmd["mode"].as_str().unwrap_or("fusion");
            let pv: Vec<&[merge::Px]> = set.prev.iter().map(|p| p.as_slice()).collect();
            let full: Vec<&[merge::Hx]> = set.frames.iter().map(|f| f.px.as_slice()).collect();
            let sel: Vec<usize> = match cmd["use"].as_array() {
                Some(a) => a
                    .iter()
                    .filter_map(|v| v.as_u64().map(|v| v as usize))
                    .filter(|i| *i < set.frames.len())
                    .collect(),
                None => (0..set.frames.len()).collect(),
            };
            if sel.is_empty() {
                return Err(anyhow!("geen opnamen gekozen"));
            }
            let pv: Vec<&[merge::Px]> = sel.iter().map(|&i| pv[i]).collect();
            let full: Vec<&[merge::Hx]> = sel.iter().map(|&i| full[i]).collect();
            let exps: Vec<f64> = sel.iter().map(|&i| set.exposures[i]).collect();
            let (w, h) = if preview {
                (set.pw, set.ph)
            } else {
                (set.w, set.h)
            };
            let out = match mode {
                "hdr" => {
                    let p: merge::HdrParams =
                        serde_json::from_value(cmd["params"].clone()).unwrap_or_default();
                    // geestbasis telt in de gekozen opnamen
                    let mut p = p;
                    p.ghost_base = p.ghost_base.and_then(|b| sel.iter().position(|&i| i == b));
                    if preview {
                        merge::run_hdr(&pv, w, h, &pv, set.pw, set.ph, &exps, set.space, &p)
                    } else {
                        merge::run_hdr(&full, w, h, &pv, set.pw, set.ph, &exps, set.space, &p)
                    }
                }
                "fusion" => {
                    let p: merge::FusionParams =
                        serde_json::from_value(cmd["params"].clone()).unwrap_or_default();
                    if preview {
                        merge::run_fusion(&pv, w, h, &p, &|| false)?
                    } else {
                        merge::run_fusion(&full, w, h, &p, &|| false)?
                    }
                }
                "focus" => {
                    let p: merge::FocusParams =
                        serde_json::from_value(cmd["params"].clone()).unwrap_or_default();
                    if preview {
                        merge::run_focus(&pv, w, h, &p, &|| false)?
                    } else {
                        merge::run_focus(&full, w, h, &p, &|| false)?
                    }
                }
                "stack" => {
                    let stat = merge::parse_stat(cmd["params"]["stat"].as_str().unwrap_or("mean"))?;
                    if preview {
                        merge::run_stack(&pv, w, h, stat, &|| false)?
                    } else {
                        merge::run_stack(&full, w, h, stat, &|| false)?
                    }
                }
                _ => return Err(anyhow!("onbekende samenvoegmodus {mode}")),
            };
            Ok((json!({"ok": true, "w": w, "h": h}), pixels_to_f16(&out)))
        }
        "merge_frame" => {
            let slot = MERGE.lock().map_err(|_| anyhow!("samenvoegen bezet"))?;
            let set = slot.as_ref().ok_or_else(|| anyhow!("geen reeks gestart"))?;
            let i = cmd["i"].as_u64().unwrap_or(0) as usize;
            let f = set
                .frames
                .get(i)
                .ok_or_else(|| anyhow!("opname {i} bestaat niet"))?;
            let px = merge::to_full(&f.px);
            Ok((
                json!({"ok": true, "w": set.w, "h": set.h, "name": f.name, "exposure": set.exposures.get(i)}),
                pixels_to_f16(&px),
            ))
        }
        "merge_focus_index" => {
            let slot = MERGE.lock().map_err(|_| anyhow!("samenvoegen bezet"))?;
            let set = slot.as_ref().ok_or_else(|| anyhow!("geen reeks gestart"))?;
            let use_: Vec<usize> = cmd["use"].as_array().map(|a| a.iter().filter_map(|v| v.as_u64().map(|v| v as usize)).collect()).unwrap_or_default();
            let p: merge::FocusParams = serde_json::from_value(cmd["params"].clone()).unwrap_or_default();
            let idx = merge::focus_index(set, &use_, &p, &|| false)?;
            *FOCUS_IDX.lock().map_err(|_| anyhow!("bezet"))? = Some((set.w, set.h, idx));
            Ok((json!({"ok": true}), Vec::new()))
        }
        "merge_focus_mask" => {
            let g = FOCUS_IDX.lock().map_err(|_| anyhow!("bezet"))?;
            let (w, h, idx) = g.as_ref().ok_or_else(|| anyhow!("eerst de scherptekaart maken"))?;
            let soft = ((*w).max(*h) / 800).max(1);
            let m = merge::focus_mask(idx, *w, *h, cmd["k"].as_u64().unwrap_or(0) as u8, soft);
            Ok((json!({"ok": true, "w": w, "h": h}), mono_to_f16(&m)))
        }
        "merge_mask" => {
            let slot = MERGE.lock().map_err(|_| anyhow!("samenvoegen bezet"))?;
            let set = slot.as_ref().ok_or_else(|| anyhow!("geen reeks gestart"))?;
            let r = cmd["reference"].as_u64().unwrap_or(0) as usize;
            let f = set
                .frames
                .get(r)
                .ok_or_else(|| anyhow!("opname {r} bestaat niet"))?;
            let m = merge::blend_mask(
                &f.px,
                set.w,
                set.h,
                cmd["darker"].as_bool().unwrap_or(true),
                num(cmd, "softness", 0.004) as f32,
            );
            Ok((json!({"ok": true, "w": set.w, "h": set.h}), mono_to_f16(&m)))
        }
        "pano_prepare" => {
            let mut slot = MERGE.lock().map_err(|_| anyhow!("samenvoegen bezet"))?;
            let set = slot.as_mut().ok_or_else(|| anyhow!("geen reeks gestart"))?;
            let focal = cmd["focal35"].as_f64().map(|f| f as f32).or(set.focal35);
            let (plan, mut info) =
                pano::prepare(set, cmd["layout"].as_str().unwrap_or("auto"), focal)?;
            set.pano = Some(plan);
            info["ok"] = json!(true);
            info["names"] = json!(
                set.frames
                    .iter()
                    .map(|f| f.name.clone())
                    .collect::<Vec<_>>()
            );
            info["focal35"] = json!(focal);
            Ok((info, vec![]))
        }
        "pano_render" => {
            let slot = MERGE.lock().map_err(|_| anyhow!("samenvoegen bezet"))?;
            let set = slot.as_ref().ok_or_else(|| anyhow!("geen reeks gestart"))?;
            let plan = set
                .pano
                .as_ref()
                .ok_or_else(|| anyhow!("het panorama is nog niet voorbereid"))?;
            let p: pano::RenderParams =
                serde_json::from_value(cmd["params"].clone()).unwrap_or_default();
            let long = cmd["previewLong"].as_u64().map(|v| v.max(64) as usize);
            let (w, h, px, mut info) = pano::render(set, plan, &p, long, &|| false)?;
            info["ok"] = json!(true);
            info["w"] = json!(w);
            info["h"] = json!(h);
            Ok((info, pixels_to_f16(&px)))
        }
        "psd_begin" => {
            let (w, h) = dims(&cmd)?;
            let space = color::Space::parse(cmd["space"].as_str().unwrap_or("srgb"))?;
            let wr = psd::Writer::new(w, h, space)?;
            *PSD_OUT.lock().map_err(|_| anyhow!("PSD bezet"))? = Some(wr);
            Ok((json!({"ok": true}), vec![]))
        }
        "psd_smart_source" => {
            // de bron van een slim object: gaat als PNG (16 bit) met de volgende laag mee
            let (w, h) = dims(&cmd)?;
            let px = f16_to_pixels(&payload)?;
            if px.len() != w * h {
                return Err(anyhow!("ongeldige gegevens van het slim object"));
            }
            let space = color::Space::parse(cmd["space"].as_str().unwrap_or("srgb"))?;
            let png = codecs::png16(space, w, h, &px)?;
            let mut slot = PSD_OUT.lock().map_err(|_| anyhow!("PSD bezet"))?;
            slot.as_mut().ok_or_else(|| anyhow!("geen PSD gestart"))?.smart = Some(png);
            Ok((json!({"ok": true}), vec![]))
        }
        "psd_pattern_add" => {
            let (w, h) = dims(&cmd)?;
            if payload.len() != w * h * 4 {
                return Err(anyhow!("ongeldig patroon"));
            }
            let mut slot = PSD_OUT.lock().map_err(|_| anyhow!("PSD bezet"))?;
            // de sleutel heet `pattern`: `id` is in het protocol het nummer van de opdracht
            slot.as_mut().ok_or_else(|| anyhow!("geen PSD gestart"))?.patterns.push(psdmeta::PatternIn {
                id: cmd["pattern"].as_str().unwrap_or("").to_string(),
                name: cmd["name"].as_str().unwrap_or("Patroon").to_string(),
                w: w as u32,
                h: h as u32,
                px: payload.to_vec(),
            });
            Ok((json!({"ok": true}), vec![]))
        }
        "psd_layer" => {
            let mut slot = PSD_OUT.lock().map_err(|_| anyhow!("PSD bezet"))?;
            let wr = slot.as_mut().ok_or_else(|| anyhow!("geen PSD gestart"))?;
            let (x, y) = (
                cmd["x"].as_i64().unwrap_or(0),
                cmd["y"].as_i64().unwrap_or(0),
            );
            let (w, h) = (
                cmd["w"].as_u64().unwrap_or(0) as usize,
                cmd["h"].as_u64().unwrap_or(0) as usize,
            );
            let n = w * h * 8;
            if payload.len() < n {
                return Err(anyhow!("ongeldige laaggegevens"));
            }
            let px = f16_to_pixels(&payload[..n])?;
            let m = &cmd["mask"];
            let mask_px;
            let mask = if m.is_object() {
                let (mw, mh) = (
                    m["w"].as_u64().unwrap_or(0) as usize,
                    m["h"].as_u64().unwrap_or(0) as usize,
                );
                if payload.len() != n + mw * mh * 2 {
                    return Err(anyhow!("ongeldige maskergegevens"));
                }
                mask_px = f16_to_mono(&payload[n..]);
                Some((
                    m["x"].as_i64().unwrap_or(0),
                    m["y"].as_i64().unwrap_or(0),
                    mw,
                    mh,
                    &mask_px[..],
                    num(m, "fill", 1.0) as f32,
                ))
            } else {
                None
            };
            let smart = wr.smart.take();
            wr.layer(&cmd, x, y, w, h, &px, mask, smart)?;
            Ok((json!({"ok": true}), vec![]))
        }
        "psd_group_begin" => {
            let mut slot = PSD_OUT.lock().map_err(|_| anyhow!("PSD bezet"))?;
            let m = &cmd["mask"];
            let data = f16_to_mono(&payload);
            let mask = m.is_object().then(|| {
                let side = |k: &str| m[k].as_u64().unwrap_or(0) as usize;
                (m["x"].as_i64().unwrap_or(0), m["y"].as_i64().unwrap_or(0), side("w"), side("h"), &data[..], num(m, "fill", 1.0) as f32)
            });
            slot.as_mut()
                .ok_or_else(|| anyhow!("geen PSD gestart"))?
                .begin_group(&cmd, mask)?;
            Ok((json!({"ok": true}), vec![]))
        }
        "psd_group_end" => {
            let mut slot = PSD_OUT.lock().map_err(|_| anyhow!("PSD bezet"))?;
            slot.as_mut()
                .ok_or_else(|| anyhow!("geen PSD gestart"))?
                .end_group()?;
            Ok((json!({"ok": true}), vec![]))
        }
        "psd_finish" => {
            let wr = PSD_OUT
                .lock()
                .map_err(|_| anyhow!("PSD bezet"))?
                .take()
                .ok_or_else(|| anyhow!("geen PSD gestart"))?;
            let path = cmd["path"]
                .as_str()
                .ok_or_else(|| anyhow!("pad ontbreekt"))?;
            let layers = wr.layers;
            let comp = f16_to_pixels(&payload)?;
            let (bytes, warnings) = wr.finish(path, &comp, &cmd["doc"])?;
            Ok((
                json!({"ok": true, "bytes": bytes, "layers": layers, "warnings": warnings}),
                vec![],
            ))
        }
        "psd_cancel" => {
            if let Ok(mut s) = PSD_OUT.lock() {
                *s = None;
            }
            Ok((json!({"ok": true}), vec![]))
        }
        "psd_open" => {
            let path = cmd["path"]
                .as_str()
                .ok_or_else(|| anyhow!("pad ontbreekt"))?;
            let fallback = color::Space::parse(cmd["fallback"].as_str().unwrap_or("srgb"))?;
            let (rd, mut info) =
                psd::Reader::open(path, cmd["space"].as_str().unwrap_or("auto"), fallback)?;
            *PSD_IN.lock().map_err(|_| anyhow!("PSD bezet"))? = Some(rd);
            info["ok"] = json!(true);
            Ok((info, vec![]))
        }
        "psd_layer_pixels" => {
            let mut slot = PSD_IN.lock().map_err(|_| anyhow!("PSD bezet"))?;
            let rd = slot.as_mut().ok_or_else(|| anyhow!("geen PSD geopend"))?;
            let (x, y, w, h, px) = rd.layer_pixels(cmd["index"].as_u64().unwrap_or(0) as usize)?;
            Ok((
                json!({"ok": true, "x": x, "y": y, "w": w, "h": h}),
                pixels_to_f16(&px),
            ))
        }
        "psd_smart_pixels" => {
            let slot = PSD_IN.lock().map_err(|_| anyhow!("PSD bezet"))?;
            let rd = slot.as_ref().ok_or_else(|| anyhow!("geen PSD geopend"))?;
            let (w, h, px) = rd.smart_pixels(cmd["index"].as_u64().unwrap_or(0) as usize)?;
            Ok((json!({"ok": true, "w": w, "h": h}), pixels_to_f16(&px)))
        }
        "psd_pattern" => {
            let slot = PSD_IN.lock().map_err(|_| anyhow!("PSD bezet"))?;
            let rd = slot.as_ref().ok_or_else(|| anyhow!("geen PSD geopend"))?;
            Ok((json!({"ok": true}), rd.pattern(cmd["pattern"].as_str().unwrap_or(""))?))
        }
        "psd_layer_mask" => {
            let slot = PSD_IN.lock().map_err(|_| anyhow!("PSD bezet"))?;
            let rd = slot.as_ref().ok_or_else(|| anyhow!("geen PSD geopend"))?;
            match rd.layer_mask(
                cmd["index"].as_u64().unwrap_or(0) as usize,
                cmd["tile"].as_u64().unwrap_or(512) as usize,
            )? {
                Some((x, y, w, h, m, fill)) => Ok((
                    json!({"ok": true, "mask": true, "x": x, "y": y, "w": w, "h": h, "fill": fill}),
                    mono_to_f16(&m),
                )),
                None => Ok((json!({"ok": true, "mask": false}), vec![])),
            }
        }
        "psd_composite" => {
            let slot = PSD_IN.lock().map_err(|_| anyhow!("PSD bezet"))?;
            let rd = slot.as_ref().ok_or_else(|| anyhow!("geen PSD geopend"))?;
            let px = rd.composite()?;
            Ok((
                json!({"ok": true, "w": rd.file.header.width, "h": rd.file.header.height}),
                pixels_to_f16(&px),
            ))
        }
        "psd_close" => {
            if let Ok(mut s) = PSD_IN.lock() {
                *s = None;
            }
            Ok((json!({"ok": true}), vec![]))
        }
        "merge_end" => {
            if let Ok(mut slot) = MERGE.lock() {
                *slot = None;
            }
            Ok((json!({"ok": true}), vec![]))
        }
        "geom_unload" => {
            if let Ok(mut slot) = GEO.lock() {
                *slot = None;
            }
            Ok((json!({"ok": true}), vec![]))
        }
        "file_pages" => {
            let path = cmd["path"].as_str().ok_or_else(|| anyhow!("pad ontbreekt"))?;
            Ok((json!({"ok": true, "file": formats::pages(Path::new(path))?}), vec![]))
        }
        "cmyk_tables" => {
            let space = color::Space::parse(cmd["space"].as_str().unwrap_or("srgb"))?;
            let n = cmd["n"].as_u64().unwrap_or(33).clamp(2, 65) as usize;
            let m = cmd["m"].as_u64().unwrap_or(17).clamp(2, 25) as usize;
            let t = formats::cmyk_tables(space, &proof::load(cmd["cmykProfile"].as_str())?, n, m)?;
            Ok((json!({"ok": true, "n": n, "m": m}), t.iter().flat_map(|v| v.to_le_bytes()).collect()))
        }
        "encode" if formats::wants_encode(&cmd["options"]) => {
            let (info, extra) = formats::encode(&cmd["options"], f16_to_pixels(&payload)?)?;
            Ok((json!({"ok": true, "info": info, "ink": extra}), vec![]))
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
            Ok((
                json!({"ok": true, "description": s.description()}),
                color::icc_bytes(s)?,
            ))
        }
        "mask_blur" | "mask_grow" | "mask_shrink" | "mask_border" | "mask_smooth"
        | "mask_refine" => Ok((json!({"ok": true}), mask_op(op, cmd, &payload)?)),
        "preset_import" => {
            // Lightroom-voorinstelling(en) of XMP-sidecar lezen: .xmp, .lrtemplate of .zip.
            let path = cmd["path"]
                .as_str()
                .ok_or_else(|| anyhow!("pad ontbreekt"))?;
            let list = presets::import_file(std::path::Path::new(path))?;
            Ok((json!({"ok": true, "presets": list}), Vec::new()))
        }
        "ps_read" => psfiles::read(cmd["kind"].as_str().unwrap_or(""), &payload),
        "ps_write" => {
            let out = psfiles::write(cmd["kind"].as_str().unwrap_or(""), cmd, &payload)?;
            Ok((json!({"ok": true}), out))
        }
        "oklch" => {
            // Kleur van de voorvertoning (gecodeerd in `space`) als OkLCh, voor puntkleur.
            let space = color::Space::parse(cmd["space"].as_str().unwrap_or("srgb"))?;
            let c = [
                num(cmd, "r", 0.0) as f32,
                num(cmd, "g", 0.0) as f32,
                num(cmd, "b", 0.0) as f32,
            ];
            let l = raw::oklch(space, c);
            Ok((
                json!({"ok": true}),
                l.iter().flat_map(|v| v.to_le_bytes()).collect(),
            ))
        }
        "wand" => {
            let (w, h) = dims(cmd)?;
            let px = f16_to_pixels(&payload)?;
            if px.len() != w * h {
                return Err(anyhow!("ongeldige pixelgegevens"));
            }
            let x = (num(cmd, "x", 0.0) as usize).min(w - 1);
            let y = (num(cmd, "y", 0.0) as usize).min(h - 1);
            let m = ops::wand(
                &px,
                w,
                h,
                x,
                y,
                num(cmd, "tolerance", 0.1) as f32,
                cmd["contiguous"].as_bool().unwrap_or(true),
                cmd["antiAlias"].as_bool().unwrap_or(true),
            );
            Ok((json!({"ok": true}), mono_to_f16(&m)))
        }
        "red_eye" => {
            let (w, h) = dims(cmd)?;
            let mut px = f16_to_pixels(&payload)?;
            if px.len() != w * h {
                return Err(anyhow!("ongeldige pixelgegevens"));
            }
            let n = retouch::red_eye(cmd, &mut px, w, h)?;
            Ok((json!({"ok": true, "changed": n}), pixels_to_f16(&px)))
        }
        "transform" => {
            let (w, h) = dims(cmd)?;
            let px = f16_to_pixels(&payload)?;
            if px.len() != w * h {
                return Err(anyhow!("ongeldige pixelgegevens"));
            }
            let sx = cmd["sx"].as_i64().unwrap_or(0) as i32;
            let sy = cmd["sy"].as_i64().unwrap_or(0) as i32;
            let o = xform::transform(cmd, &px, sx, sy, w, h)?;
            let mut out = Vec::with_capacity(16 + o.px.len() * 8);
            for v in o.rect {
                out.extend_from_slice(&v.to_le_bytes());
            }
            out.extend_from_slice(&pixels_to_f16(&o.px));
            Ok((json!({"ok": true}), out))
        }
        "resize" => Ok((json!({"ok": true}), resize::run(cmd, &payload)?)),
        "export_prep" => {
            let (w, h) = dims(cmd)?;
            let px = f16_to_pixels(&payload)?;
            if px.len() != w * h {
                return Err(anyhow!("ongeldige pixelgegevens"));
            }
            let (ow, oh, out) = export::prepare(cmd, &px, w, h)?;
            Ok((json!({"ok": true, "w": ow, "h": oh}), pixels_to_f16(&out)))
        }
        "filter" => {
            let (w, h) = dims(cmd)?;
            let n = w * h;
            let has_sel = cmd["sel"].as_bool().unwrap_or(false);
            let (mask, rest) = if has_sel {
                if payload.len() != n * 10 {
                    return Err(anyhow!("ongeldige gegevens voor het filter"));
                }
                (Some(f16_to_mono(&payload[..n * 2])), &payload[n * 2..])
            } else {
                (None, &payload[..])
            };
            let px = f16_to_pixels(rest)?;
            if px.len() != n {
                return Err(anyhow!("ongeldige pixelgegevens"));
            }
            drop(payload);
            let o = filter::run(cmd, &px, mask.as_deref(), w, h)?;
            drop(px);
            let mut out = Vec::with_capacity(16 + o.px.len() * 8);
            for v in o.rect {
                out.extend_from_slice(&v.to_le_bytes());
            }
            out.extend_from_slice(&pixels_to_f16(&o.px));
            Ok((json!({"ok": true}), out))
        }
        "filter_halo" => Ok((json!({"ok": true, "halo": filter::halo(cmd)?, "blur": filter::blur(cmd)}), vec![])),
        "liquify_begin" => {
            let (w, h) = dims(cmd)?;
            let px = f16_to_pixels(&payload)?;
            if px.len() != w * h {
                return Err(anyhow!("ongeldige pixelgegevens"));
            }
            Ok((json!({"ok": true}), liquify::begin(cmd, &px, w, h)?))
        }
        "liquify_stroke" => Ok((json!({"ok": true}), liquify::stroke(cmd)?)),
        "liquify_global" => Ok((json!({"ok": true}), liquify::global(cmd)?)),
        "liquify_face" => Ok((json!({"ok": true}), liquify::face(cmd)?)),
        "liquify_undo" => {
            let (left, out) = liquify::undo()?;
            Ok((json!({"ok": true, "strokes": left}), out))
        }
        "liquify_apply" => {
            let (w, h) = dims(cmd)?;
            let px = f16_to_pixels(&payload)?;
            if px.len() != w * h {
                return Err(anyhow!("ongeldige pixelgegevens"));
            }
            Ok((
                json!({"ok": true}),
                pixels_to_f16(&liquify::apply(cmd, &px, w, h)?),
            ))
        }
        "liquify_end" => {
            liquify::end();
            Ok((json!({"ok": true}), Vec::new()))
        }
        "ca_fill" => {
            let (w, h) = dims(cmd)?;
            let n = w * h;
            if payload.len() != n * 10 {
                return Err(anyhow!("ongeldige gegevens voor inhoudbewust vullen"));
            }
            let mask = f16_to_mono(&payload[..n * 2]);
            let px = f16_to_pixels(&payload[n * 2..])?;
            Ok((
                json!({"ok": true}),
                pixels_to_f16(&retouch::content_fill(cmd, &mask, &px, w, h)),
            ))
        }
        "defringe" => {
            let (w, h) = dims(cmd)?;
            let n = w * h;
            if payload.len() != n * 10 {
                return Err(anyhow!("ongeldige gegevens"));
            }
            let mask = f16_to_mono(&payload[..n * 2]);
            let px = f16_to_pixels(&payload[n * 2..])?;
            let matte = cmd["matte"].as_f64().map(|v| v as f32);
            let out = ops::defringe(&mask, &px, w, h, num(cmd, "width", 3.0) as f32, num(cmd, "amount", 1.0) as f32, matte);
            Ok((json!({"ok": true}), pixels_to_f16(&out)))
        }
        "deglare" => {
            let (w, h) = dims(cmd)?;
            let n = w * h;
            if payload.len() != n * 10 {
                return Err(anyhow!("ongeldige gegevens"));
            }
            let mask = f16_to_mono(&payload[..n * 2]);
            let px = f16_to_pixels(&payload[n * 2..])?;
            let out = ops::deglare(&mask, &px, w, h, num(cmd, "sigma", 8.0) as f32, num(cmd, "amount", 1.0) as f32);
            Ok((json!({"ok": true}), pixels_to_f16(&out)))
        }
        "img_cache" => {
            let (w, h) = dims(cmd)?;
            Ok((smart::cache(cmd, w, h, &payload)?, Vec::new()))
        }
        "ai_info" => Ok((json!({"ok": true, "version": ai::runtime()?}), Vec::new())),
        "ai_unload" => {
            ai::unload_all();
            Ok((json!({"ok": true}), Vec::new()))
        }
        "ai_sam_ready" => Ok((
            json!({"ok": true, "ready": ai::sam_ready(cmd["key"].as_str().unwrap_or_default())}),
            Vec::new(),
        )),
        "ai_select" => Ok((json!({"ok": true}), ai::sam_select(cmd)?)),
        "ai_subject" => Ok((json!({"ok": true}), ai::subject(cmd)?)),
        "cull" => {
            let path = cmd["path"].as_str().ok_or_else(|| anyhow!("pad ontbreekt"))?;
            Ok((cull::analyze(path, cmd["faces"].as_str())?, Vec::new()))
        }
        "ai_tags" => {
            let path = cmd["path"].as_str().ok_or_else(|| anyhow!("pad ontbreekt"))?;
            let model = cmd["model"].as_str().ok_or_else(|| anyhow!("model ontbreekt"))?;
            Ok((json!({"ok": true, "words": tags::suggest(path, Path::new(model), 24)?}), vec![]))
        }
        "thumb" => {
            let path = cmd["path"].as_str().ok_or_else(|| anyhow!("pad ontbreekt"))?;
            let size = cmd["size"].as_u64().unwrap_or(320).clamp(64, 2048) as u32;
            thumb::thumb(path, size)
        }
        "ai_prob" => {
            let (w, h) = dims(cmd)?;
            let px = f16_to_pixels(&payload)?;
            if px.len() != w * h {
                return Err(anyhow!("ongeldige pixelgegevens"));
            }
            let (s, m) = ai::prob_map(cmd, &px, w, h)?;
            Ok((json!({"ok": true, "w": s, "h": s}), m))
        }
        "ai_sky" => Ok((json!({"ok": true}), ai::sky(cmd)?)),
        "ai_config" => {
            fast::configure(cmd["dir"].as_str().map(std::path::PathBuf::from));
            Ok((json!({"ok": true}), vec![]))
        }
        "ai_overview" => Ok((json!({"ok": true, "list": fast::overview(Path::new(cmd["dir"].as_str().unwrap_or_default()))}), vec![])),
        "ai_prepare" => {
            let models: Vec<std::path::PathBuf> = cmd["models"].as_array().into_iter().flatten().filter_map(|m| m.as_str()).map(std::path::PathBuf::from).collect();
            let dir = cmd["dir"].as_str().ok_or_else(|| anyhow!("map ontbreekt"))?;
            Ok((fast::prepare(Path::new(dir), &models, cmd["version"].as_str().unwrap_or("0"))?, vec![]))
        }
        "ai_text" => Ok((json!({"ok": true}), ai::text_select(cmd)?)),
        "ai_faces" => Ok((json!({"ok": true}), face::faces_json(cmd)?)),
        "ai_face_mask" => Ok((json!({"ok": true}), face::mask(cmd)?)),
        "ai_wires" => Ok((wires::wires(cmd)?, Vec::new())),
        "ai_depth" => Ok((json!({"ok": true}), depth::depth_map(cmd)?)),
        "depth_blur" => {
            let (w, h) = dims(cmd)?;
            let n = w * h;
            if payload.len() != n * 10 {
                return Err(anyhow!("ongeldige gegevens voor lensvervaging"));
            }
            let d = f16_to_mono(&payload[..n * 2]);
            let px = f16_to_pixels(&payload[n * 2..])?;
            let out = depth::depth_blur(&px, &d, w, h, num(cmd, "focus", 1.0) as f32, num(cmd, "range", 0.1) as f32, num(cmd, "radius", 10.0) as f32);
            Ok((json!({"ok": true}), pixels_to_f16(&out)))
        }
        "ai_inpaint" => {
            let (w, h) = dims(cmd)?;
            let n = w * h;
            if payload.len() != n * 10 {
                return Err(anyhow!("ongeldige gegevens voor object verwijderen"));
            }
            let mask = f16_to_mono(&payload[..n * 2]);
            let px = f16_to_pixels(&payload[n * 2..])?;
            let model = std::path::PathBuf::from(
                cmd["model"]
                    .as_str()
                    .ok_or_else(|| anyhow!("model ontbreekt"))?,
            );
            Ok((
                json!({"ok": true}),
                pixels_to_f16(&ai::inpaint(
                    &model.join("lama_fp32.onnx"),
                    &px,
                    &mask,
                    w,
                    h,
                )?),
            ))
        }
        "ai_denoise" => {
            let (w, h) = dims(cmd)?;
            let px = f16_to_pixels(&payload)?;
            let model = std::path::PathBuf::from(cmd["model"].as_str().ok_or_else(|| anyhow!("model ontbreekt"))?);
            let o = ai::denoise(&model.join("scunet_color_real_psnr.onnx"), &px, w, h, num(cmd, "strength", 1.0) as f32)?;
            Ok((json!({"ok": true}), pixels_to_f16(&o)))
        }
        // maakt het snelle vulmodel uit het gewone model en de LCM-LoRA
        "gen_fast" => {
            let path = |k: &str| cmd[k].as_str().map(std::path::PathBuf::from).ok_or_else(|| anyhow!("model ontbreekt"));
            let (dir, lora) = (path("model")?, path("lora")?);
            let out = dir.join(genfill::FAST_UNET);
            if !out.exists() {
                lora::merge(&dir.join("unet/model.onnx"), &lora, &out)?;
            }
            Ok((json!({"ok": true}), vec![]))
        }
        "gen_start" => {
            let (w, h) = dims(cmd)?;
            let n = w * h;
            if payload.len() != n * 10 {
                return Err(anyhow!("ongeldige gegevens voor generatief vullen"));
            }
            let mask = f16_to_mono(&payload[..n * 2]);
            let px = f16_to_pixels(&payload[n * 2..])?;
            let dir = std::path::PathBuf::from(
                cmd["model"]
                    .as_str()
                    .ok_or_else(|| anyhow!("model ontbreekt"))?,
            );
            let mut info = genfill::start(
                &dir,
                px,
                mask,
                w,
                h,
                cmd["prompt"].as_str().unwrap_or(""),
                cmd["negative"].as_str().unwrap_or(""),
                cmd["steps"].as_u64().unwrap_or(20) as usize,
                num(cmd, "guidance", 7.5) as f32,
                cmd["seed"].as_u64().unwrap_or(1),
                cmd["lcm"].as_bool().unwrap_or(false),
                num(cmd, "free", 0.0) as f32,
            )?;
            info["ok"] = json!(true);
            Ok((info, Vec::new()))
        }
        "gen_step" => Ok((json!({"ok": true, "done": genfill::step()?}), Vec::new())),
        "gen_finish" => {
            let up = cmd["upscaler"]
                .as_str()
                .map(|d| std::path::PathBuf::from(d).join("realesr-general-x4v3.onnx"));
            let (o, w, h) = genfill::finish(up.as_deref())?;
            Ok((json!({"ok": true, "w": w, "h": h}), pixels_to_f16(&o)))
        }
        "gen_cancel" => {
            genfill::cancel();
            Ok((json!({"ok": true}), Vec::new()))
        }
        "ai_upscale" => {
            let (w, h) = dims(cmd)?;
            let px = f16_to_pixels(&payload)?;
            let model = std::path::PathBuf::from(
                cmd["model"]
                    .as_str()
                    .ok_or_else(|| anyhow!("model ontbreekt"))?,
            );
            let (o, ow, oh) = ai::upscale(
                &model.join("realesr-general-x4v3.onnx"),
                &px,
                w,
                h,
                num(cmd, "keep", 0.25) as f32,
            )?;
            // het model vergroot 4×; voor 2× middelen we blokken van 2×2 (scherper dan rechtstreeks 2×)
            let scale = cmd["scale"].as_u64().unwrap_or(4) as usize;
            let k = (ow / w / scale.max(1)).max(1);
            let (o, ow, oh) = if k > 1 {
                raw::downscale(&o, ow, oh, ow.max(oh) / k)
            } else {
                (o, ow, oh)
            };
            Ok((json!({"ok": true, "w": ow, "h": oh}), pixels_to_f16(&o)))
        }
        "img_has" => Ok((json!({"ok": true, "has": smart::has(cmd)}), Vec::new())),
        "magnetic_snap" => Ok((json!({"ok": true}), smart::snap(cmd)?)),
        "magnetic_trace" => Ok((json!({"ok": true}), smart::trace(cmd)?)),
        "quick_select" => Ok((json!({"ok": true}), smart::quick(cmd)?)),
        "color_range" => {
            let px = f16_to_pixels(&payload)?;
            let colors: Vec<[f32; 3]> = serde_json::from_value(cmd["colors"].clone())?;
            let m = ops::color_range(&px, &colors, num(cmd, "fuzz", 0.1) as f32);
            Ok((json!({"ok": true}), mono_to_f16(&m)))
        }
        "heal" => {
            let (w, h) = dims(cmd)?;
            let n = w * h;
            if payload.len() != n * 18 {
                return Err(anyhow!("ongeldige gegevens voor retoucheren"));
            }
            let mask = f16_to_mono(&payload[..n * 2]);
            let dest = f16_to_pixels(&payload[n * 2..n * 10])?;
            let src = f16_to_pixels(&payload[n * 10..])?;
            Ok((
                json!({"ok": true}),
                pixels_to_f16(&ops::heal(&mask, &dest, &src, w, h)),
            ))
        }
        "spot_heal" => {
            let (w, h) = dims(cmd)?;
            let n = w * h;
            if payload.len() != n * 10 {
                return Err(anyhow!("ongeldige gegevens voor retoucheren"));
            }
            let mask = f16_to_mono(&payload[..n * 2]);
            let dest = f16_to_pixels(&payload[n * 2..])?;
            Ok((
                json!({"ok": true}),
                pixels_to_f16(&ops::spot_heal(&mask, &dest, w, h)),
            ))
        }
        "blur_rgba" => {
            let (w, h) = dims(cmd)?;
            let mut px = f16_to_pixels(&payload)?;
            if px.len() != w * h {
                return Err(anyhow!("ongeldige pixelgegevens"));
            }
            ops::blur_rgba(&mut px, w, h, num(cmd, "sigma", 1.0) as f32);
            Ok((json!({"ok": true}), pixels_to_f16(&px)))
        }
        "freq_sep" => {
            let (w, h) = dims(cmd)?;
            let px = f16_to_pixels(&payload)?;
            if px.len() != w * h {
                return Err(anyhow!("ongeldige pixelgegevens"));
            }
            let (low, high) = ops::freq_sep(&px, w, h, num(cmd, "sigma", 4.0) as f32);
            let mut out = pixels_to_f16(&low);
            out.extend(pixels_to_f16(&high));
            Ok((json!({"ok": true}), out))
        }
        "proof_lut" => {
            let space = color::Space::parse(cmd["space"].as_str().unwrap_or("srgb"))?;
            let bytes = proof::load(cmd["profile"].as_str())?;
            let n = (cmd["size"].as_u64().unwrap_or(33) as usize).clamp(2, 65);
            let l = proof::lut(space, &bytes, cmd["intent"].as_str() == Some("perceptual"), cmd["bpc"].as_bool().unwrap_or(true), cmd["gamut"].as_bool().unwrap_or(false), n)?;
            let (desc, cs, _) = proof::info(&bytes)?;
            let out: Vec<u8> = l.iter().flat_map(|c| c.iter().flat_map(|v| half::f16::from_f32(*v).to_le_bytes())).collect();
            Ok((json!({"ok": true, "size": n, "name": desc, "colorSpace": cs}), out))
        }
        "proof_profiles" => {
            let list: Vec<_> = proof::system_profiles().into_iter().map(|(path, name, cs)| json!({"path": path, "name": name, "colorSpace": cs})).collect();
            Ok((json!({"ok": true, "profiles": list}), vec![]))
        }
        "tilt" => {
            // klein grijsbeeld (bytes) -> scheefstand in graden
            let (w, h) = dims(cmd)?;
            if payload.len() != w * h {
                return Err(anyhow!("grijsbeeld past niet bij {w} x {h}"));
            }
            let lum: Vec<f32> = payload.iter().map(|v| f32::from(*v) / 255.0).collect();
            let t = geom::tilt(&lum, w, h);
            Ok((json!({"ok": true, "angle": t.map(|t| t.0), "support": t.map_or(0.0, |t| t.1), "lines": t.map_or(0, |t| t.2)}), vec![]))
        }
        "ca_scale" => {
            let (w, h) = dims(cmd)?;
            let nw = cmd["newW"].as_u64().unwrap_or(0) as usize;
            let nh = cmd["newH"].as_u64().unwrap_or(0) as usize;
            if nw < 1 || nh < 1 || nw > w * 2 || nh > h * 2 {
                return Err(anyhow!("ongeldige nieuwe maat"));
            }
            let n = w * h * 8;
            if payload.len() < n {
                return Err(anyhow!("ongeldige pixelgegevens"));
            }
            let px = f16_to_pixels(&payload[..n])?;
            let mask: Option<Vec<f32>> = (payload.len() >= n + w * h * 2).then(|| payload[n..n + w * h * 2].chunks_exact(2).map(|c| half::f16::from_le_bytes([c[0], c[1]]).to_f32()).collect());
            let out = carve::content_aware_scale(&px, mask.as_deref(), w, h, nw, nh);
            Ok((json!({"ok": true}), pixels_to_f16(&out)))
        }
        _ => Err(anyhow!("onbekende opdracht: {op}")),
    }
}

/// Geheugen dat na een zware bewerking vrij is, teruggeven aan Windows zodra de motor even niets doet.
/// Anders houdt het proces het bij voor een volgende keer.
#[cfg(windows)]
fn trim_when_idle(commands: &'static std::sync::atomic::AtomicU64) {
    use std::sync::atomic::Ordering::Relaxed;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn HeapSetInformation(heap: *mut std::ffi::c_void, class: i32, info: *const u32, len: usize) -> i32;
    }
    let _ = std::thread::Builder::new().name("opruimen".into()).spawn(move || {
        let (mut seen, mut trimmed) = (0, 0);
        loop {
            std::thread::sleep(std::time::Duration::from_secs(3));
            let now = commands.load(Relaxed);
            // oneven = er loopt een bewerking
            if now == seen && now != trimmed && now % 2 == 0 {
                // HeapOptimizeResources (3), versie 1, voor alle heaps
                let info = [1u32, 0];
                unsafe { HeapSetInformation(std::ptr::null_mut(), 3, info.as_ptr(), 8) };
                trimmed = now;
            }
            seen = now;
        }
    });
}
#[cfg(not(windows))]
fn trim_when_idle(_: &'static std::sync::atomic::AtomicU64) {}

fn main() -> Result<()> {
    static COMMANDS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    trim_when_idle(&COMMANDS);
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut r = BufReader::with_capacity(1 << 20, stdin.lock());
    let mut w = BufWriter::with_capacity(1 << 20, stdout.lock());
    while let Some((cmd, payload)) = read_msg(&mut r)? {
        COMMANDS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let id = cmd["id"].clone();
        let (mut head, out) = match std::panic::catch_unwind(|| handle(&cmd, payload)) {
            Ok(Ok(v)) => v,
            Ok(Err(e)) => (json!({"ok": false, "error": format!("{e:#}")}), vec![]),
            Err(_) => (
                json!({"ok": false, "error": "interne fout in de beeldmotor"}),
                vec![],
            ),
        };
        head["id"] = id;
        write_msg(&mut w, &head, &out)?;
        COMMANDS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    }
    Ok(())
}
