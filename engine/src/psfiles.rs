//! Losse Photoshop-bestanden: stijlen (.asl), contouren (.shc), verlopen (.grd) en patronen (.pat).
//! Het lezen en schrijven zelf komt van craft-psd en photocraft-io (MIT OR Apache-2.0); de laagstijlen
//! hebben dezelfde vorm als die in een PSD, zodat de app ze op dezelfde manier vertaalt.

use crate::psdmeta;
use anyhow::{anyhow, Context, Result};
use craft_psd::{grd, shc};
use photocraft_color::{Color, ColorMode};
use photocraft_doc::effects::Effect;
use photocraft_doc::Pattern;
use photocraft_io::{asl_map, pattern_map};
use serde_json::{json, Value};

fn rgb_of(c: &grd::GrdColor) -> [f32; 3] {
    let from = |mode, c| Color { mode, c, alpha: 1.0 }.to_rgb();
    match *c {
        grd::GrdColor::Rgb(v) => v,
        grd::GrdColor::Hsb([h, s, b]) => {
            let f = |n: f32| {
                let k = (n + h / 60.0).rem_euclid(6.0);
                b - b * s * k.min(4.0 - k).clamp(0.0, 1.0)
            };
            [f(5.0), f(3.0), f(1.0)]
        }
        grd::GrdColor::Cmyk(v) => from(ColorMode::Cmyk, v),
        grd::GrdColor::Lab([l, a, b]) => from(ColorMode::Lab, [l / 100.0, (a + 128.0) / 255.0, (b + 128.0) / 255.0, 0.0]),
        grd::GrdColor::Gray(v) => [1.0 - v; 3],
        grd::GrdColor::Foreground => [0.0; 3],
        grd::GrdColor::Background => [1.0; 3],
    }
}

/// Patronen als lijst, met hun pixels (RGBA, 8 bit) achter elkaar.
fn patterns_out(list: &[Pattern]) -> (Vec<Value>, Vec<u8>) {
    let (mut head, mut px) = (Vec::new(), Vec::new());
    for p in list {
        // een patroon dat niet te lezen is, houdt de rest niet tegen
        let Ok(b) = psdmeta::pattern_rgba(p) else { continue };
        head.push(json!({"id": p.id, "name": p.name, "w": p.width, "h": p.height}));
        px.extend(b);
    }
    (head, px)
}

fn patterns_in(v: &Value, payload: &[u8]) -> Result<Vec<Pattern>> {
    let mut at = 0usize;
    let mut out = Vec::new();
    for p in v.as_array().map(Vec::as_slice).unwrap_or(&[]) {
        let (w, h) = (p["w"].as_u64().unwrap_or(0) as usize, p["h"].as_u64().unwrap_or(0) as usize);
        let n = w.checked_mul(h).and_then(|n| n.checked_mul(4)).unwrap_or(usize::MAX);
        let px = at.checked_add(n).and_then(|end| payload.get(at..end)).ok_or_else(|| anyhow!("gegevens van een patroon ontbreken"))?;
        at += n;
        out.push(psdmeta::pattern(p["id"].as_str().unwrap_or(""), p["name"].as_str().unwrap_or("Patroon"), w as u32, h as u32, px)?);
    }
    Ok(out)
}

pub fn read(kind: &str, bytes: &[u8]) -> Result<(Value, Vec<u8>)> {
    Ok(match kind {
        "asl" => {
            let f = asl_map::read_asl(bytes).map_err(|e| anyhow!("dit is geen leesbaar stijlbestand (.asl): {e}"))?;
            let (patterns, px) = patterns_out(&f.patterns);
            let mut styles = Vec::new();
            for s in &f.styles {
                let mut fx = serde_json::to_value(s.effects.iter().filter(|e| e.enabled()).collect::<Vec<_>>())?;
                psdmeta::plain_colors(&mut fx, &|c| c);
                styles.push(json!({"name": s.name, "effects": fx, "fill": s.fill_opacity, "opacity": s.opacity, "blend": s.blend.map(|b| serde_json::to_value(b)).transpose()?}));
            }
            (json!({"ok": true, "styles": styles, "patterns": patterns, "warnings": f.warnings}), px)
        }
        "pat" => {
            let list = pattern_map::read_pat(bytes).map_err(|e| anyhow!("dit is geen leesbaar patroonbestand (.pat): {e}"))?;
            let (patterns, px) = patterns_out(&list);
            (json!({"ok": true, "patterns": patterns}), px)
        }
        "shc" => {
            let list = shc::parse(bytes).map_err(|e| anyhow!("dit is geen leesbaar contourbestand (.shc): {e}"))?;
            let contours: Vec<Value> = list
                .iter()
                .map(|c| json!({"name": c.name, "points": c.points.iter().map(|p| json!([p.input / 255.0, p.output / 255.0, !p.continuous])).collect::<Vec<_>>()}))
                .collect();
            (json!({"ok": true, "contours": contours}), vec![])
        }
        "grd" => {
            let bad = |e| anyhow!("dit is geen leesbaar verloopbestand (.grd): {e}");
            // een kapotte mappenlijst mag de verlopen zelf niet tegenhouden
            let f = match grd::parse_with_folders(bytes) {
                Ok(f) => f,
                Err(_) => grd::GrdFile { gradients: grd::parse(bytes).map_err(bad)?, folders: Vec::new() },
            };
            let list: Vec<Value> = f
                .gradients
                .iter()
                .enumerate()
                .map(|(i, g)| {
                    json!({
                        "name": g.name, "noise": g.noise, "folder": f.folders.get(i).map(|p| p.join(" / ")).unwrap_or_default(),
                        "stops": g.stops.iter().map(|s| json!({"pos": s.location, "mid": s.midpoint, "rgb": rgb_of(&s.color)})).collect::<Vec<_>>(),
                        "opacity": g.opacity.iter().map(|o| json!([o.0, o.1, o.2])).collect::<Vec<_>>(),
                    })
                })
                .collect();
            (json!({"ok": true, "gradients": list}), vec![])
        }
        _ => return Err(anyhow!("onbekende soort bestand: {kind}")),
    })
}

pub fn write(kind: &str, v: &Value, payload: &[u8]) -> Result<Vec<u8>> {
    let f = |v: &Value| v.as_f64().unwrap_or(0.0) as f32;
    let list = |k: &str| v[k].as_array().cloned().unwrap_or_default();
    let name = |v: &Value| v["name"].as_str().unwrap_or("Naamloos").to_string();
    Ok(match kind {
        "asl" => {
            let patterns = patterns_in(&v["patterns"], payload)?;
            let mut styles = Vec::new();
            for s in list("styles") {
                styles.push(asl_map::AslStyle {
                    name: name(&s),
                    effects: serde_json::from_value::<Vec<Effect>>(s["effects"].clone()).context("laagstijl is onleesbaar")?,
                    blend: None,
                    opacity: None,
                    fill_opacity: s["fill"].as_f64().map(|v| v as f32),
                });
            }
            asl_map::write_asl(&styles, &patterns).map_err(|e| anyhow!("stijlen bewaren: {e}"))?
        }
        "pat" => pattern_map::write_pat(&patterns_in(&v["patterns"], payload)?).map_err(|e| anyhow!("patronen bewaren: {e}"))?,
        "shc" => {
            let all: Vec<shc::ShcContour> = list("contours")
                .iter()
                .map(|c| shc::ShcContour {
                    name: name(c),
                    points: c["points"]
                        .as_array()
                        .map(|p| p.iter().map(|q| shc::ShcPoint { input: f(&q[0]) * 255.0, output: f(&q[1]) * 255.0, continuous: q[2].as_bool() != Some(true) }).collect())
                        .unwrap_or_default(),
                })
                .collect();
            shc::write(&all).map_err(|e| anyhow!("contouren bewaren: {e}"))?
        }
        "grd" => {
            let all: Vec<grd::GrdGradient> = list("gradients")
                .iter()
                .map(|g| grd::GrdGradient {
                    name: name(g),
                    noise: false,
                    stops: g["stops"]
                        .as_array()
                        .map(|s| s.iter().map(|s| grd::GrdStop { location: f(&s["pos"]), midpoint: f(&s["mid"]), color: grd::GrdColor::Rgb([f(&s["rgb"][0]), f(&s["rgb"][1]), f(&s["rgb"][2])]) }).collect())
                        .unwrap_or_default(),
                    opacity: g["opacity"].as_array().map(|o| o.iter().map(|o| (f(&o[0]), f(&o[1]), f(&o[2]))).collect()).unwrap_or_default(),
                })
                .collect();
            grd::write(&all)
        }
        _ => return Err(anyhow!("onbekende soort bestand: {kind}")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contouren_en_verlopen_komen_gelijk_terug() {
        let c = json!({"contours": [{"name": "Eigen", "points": [[0.0, 0.0, false], [0.2, 1.0, true], [1.0, 0.4, false]]}]});
        let (r, _) = read("shc", &write("shc", &c, &[]).unwrap()).unwrap();
        assert_eq!(r["contours"][0]["name"], "Eigen");
        assert_eq!(r["contours"][0]["points"][1], json!([51.0f32 / 255.0, 1.0, true]));
        let g = json!({"gradients": [{"name": "Chroom", "stops": [{"pos": 0.0, "mid": 0.5, "rgb": [0, 0, 0]}, {"pos": 1.0, "mid": 0.25, "rgb": [1, 1, 1]}], "opacity": [[0.0, 1.0, 0.5], [1.0, 0.5, 0.5]]}]});
        let (r, _) = read("grd", &write("grd", &g, &[]).unwrap()).unwrap();
        assert_eq!(r["gradients"][0]["name"], "Chroom");
        assert!((r["gradients"][0]["opacity"][1][1].as_f64().unwrap() - 0.5).abs() < 0.01);
    }

    #[test]
    fn stijl_met_patroon_komt_terug() {
        let col = json!({"mode": "Rgb", "c": [1.0, 0.5, 0.0, 0.0], "alpha": 1.0});
        let id = "11111111-2222-3333-4444-555555555555";
        let common = json!({"enabled": true, "blend": "Normal", "opacity": 0.5});
        let s = json!({"patterns": [{"id": id, "name": "Ruit", "w": 2, "h": 2}], "styles": [{"name": "Goud", "fill": 0.25, "effects": [
            {"ColorOverlay": {"common": common, "color": col}},
            {"PatternOverlay": {"common": common, "name": "Ruit", "id": id, "scale": 0.5, "angle": 0.0, "link": true, "phase": [0.0, 0.0]}},
        ]}]});
        let px = [255u8, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 9, 9, 9, 255];
        let (r, p) = read("asl", &write("asl", &s, &px).unwrap()).unwrap();
        assert_eq!(p, px);
        assert_eq!(r["styles"][0]["name"], "Goud");
        assert!((r["styles"][0]["fill"].as_f64().unwrap() - 0.25).abs() < 0.01);
        assert_eq!(r["styles"][0]["effects"].as_array().unwrap().len(), 2);
        assert!(read("asl", b"geen stijl").is_err());
    }
}
