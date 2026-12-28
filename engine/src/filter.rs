//! Filters (vervagen, verscherpen, ruis, …) uit photocraft-algo (MIT OR Apache-2.0). De
//! parameters komen als JSON in het formaat van `FilterParams` (bijvoorbeeld
//! `{"filter": "gaussianBlur", "radius": 4}`). Werkt op een laag (of slim object) in het document:
//! randpixels van het canvas worden herhaald, een selectie mengt met het origineel.

use anyhow::{anyhow, Result};
use photocraft_algo::{apply_in, output_area, FilterParams, Halo};
use photocraft_color::PixelFormat;
use photocraft_geom::Rect;
use photocraft_raster::Surface;
use serde_json::Value;

pub struct Out {
    /// tegeluitgelijnd gebied (x, y, w, h) dat terugkomt
    pub rect: [i32; 4],
    pub px: Vec<[f32; 4]>,
}

fn surface(px: impl Iterator<Item = f32>, r: Rect) -> Surface {
    let flat: Vec<f32> = px.collect();
    surface_flat(&flat, r)
}

fn surface_flat(flat: &[f32], r: Rect) -> Surface {
    let mut s = Surface::new(PixelFormat::RGBA32F);
    s.write_region(r, flat);
    s
}

/// RGBA-pixels als platte rij getallen bekijken (zonder kopie).
fn flat(px: &[[f32; 4]]) -> &[f32] {
    // [f32; 4] ligt aaneengesloten in het geheugen, met dezelfde uitlijning als f32
    unsafe { std::slice::from_raw_parts(px.as_ptr() as *const f32, px.len() * 4) }
}

/// Een platte rij getallen omzetten naar RGBA-pixels, zonder kopie als dat kan.
fn to_pixels(v: Vec<f32>) -> Vec<[f32; 4]> {
    if v.len() % 4 == 0 && v.capacity() % 4 == 0 {
        let mut v = std::mem::ManuallyDrop::new(v);
        // zelfde uitlijning en grootte per element ×4; lengte en capaciteit zijn veelvouden van 4
        unsafe { Vec::from_raw_parts(v.as_mut_ptr() as *mut [f32; 4], v.len() / 4, v.capacity() / 4) }
    } else {
        v.chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect()
    }
}

/// Hoeveel pixels rond een stuk beeld het filter nodig heeft; None = het hele beeld.
pub fn halo(cmd: &Value) -> Result<Option<i32>> {
    if cmd["params"]["filter"] == "displace" {
        return Ok(None);
    }
    let params: FilterParams = serde_json::from_value(cmd["params"].clone()).map_err(|e| anyhow!("onbekende filterinstellingen: {e}"))?;
    let doc = Rect::new(0, 0, cmd["docW"].as_i64().unwrap_or(1) as i32, cmd["docH"].as_i64().unwrap_or(1) as i32);
    Ok(match params.halo_for(doc) {
        Halo::Radius(_) if params.sizes_by_canvas() => None,
        Halo::Radius(r) => Some(r),
        Halo::Bounds => None,
    })
}

/// Is dit filter een vervaging die de videokaart rechtstreeks kan berekenen? Dan de breedtes van de
/// gemiddelden (`boxes`) of de gewichten (`kernel`), zoals dit bestand ze zelf ook gebruikt.
pub fn blur(cmd: &Value) -> Value {
    use photocraft_algo::separable::Separable;
    let Ok(params) = serde_json::from_value::<FilterParams>(cmd["params"].clone()) else { return Value::Null };
    match (&params, Separable::of(&params)) {
        (_, Some(Separable::Boxes(b))) => serde_json::json!({ "boxes": b }),
        (_, Some(Separable::Kernel(k))) => serde_json::json!({ "kernel": k }),
        (FilterParams::BoxBlur { radius }, _) => serde_json::json!({ "boxes": [2 * radius.clamp(0.0, 16384.0).floor() as usize + 1] }),
        _ => Value::Null,
    }
}

/// `px` over (x, y, w, h); `mask` (optioneel, zelfde gebied) = de selectie.
pub fn run(cmd: &Value, px: &[[f32; 4]], mask: Option<&[f32]>, w: usize, h: usize) -> Result<Out> {
    if cmd["params"]["filter"] == "displace" {
        return displace(cmd, px, mask, w, h);
    }
    let params: FilterParams = serde_json::from_value(cmd["params"].clone()).map_err(|e| anyhow!("onbekende filterinstellingen: {e}"))?;
    let x = cmd["x"].as_i64().unwrap_or(0) as i32;
    let y = cmd["y"].as_i64().unwrap_or(0) as i32;
    let doc_w = cmd["docW"].as_i64().ok_or_else(|| anyhow!("docW ontbreekt"))? as i32;
    let doc_h = cmd["docH"].as_i64().ok_or_else(|| anyhow!("docH ontbreekt"))? as i32;
    let tile = cmd["tile"].as_i64().unwrap_or(512).max(1) as i32;
    let r = Rect::new(x, y, x + w as i32, y + h as i32);
    let doc = Rect::new(0, 0, doc_w, doc_h);
    let src = surface_flat(flat(px), r);
    let sel = mask.map(|m| surface(m.iter().flat_map(|&v| [v, v, v, 1.0]), r));
    let sel_bounds = sel.as_ref().map(|s| s.content_bounds_channel0());
    let content = src.content_bounds().intersect(&doc);
    let mut area = output_area(&params, content, doc, sel_bounds.flatten()).intersect(&doc);
    // alleen een deel gevraagd (stroken, of wat er op het scherm staat)
    if let Some(a) = cmd["area"].as_array().filter(|a| a.len() == 4) {
        let v = |i: usize| a[i].as_i64().unwrap_or(0) as i32;
        area = area.intersect(&Rect::new(v(0), v(1), v(0) + v(2), v(1) + v(3)));
    }
    if area.is_empty() {
        return Ok(Out { rect: [0, 0, 0, 0], px: Vec::new() });
    }
    let out = apply_in(&src, &params, area, doc, sel.as_ref(), doc);
    let x0 = area.x0.div_euclid(tile) * tile;
    let y0 = area.y0.div_euclid(tile) * tile;
    let x1 = ((area.x1 + tile - 1).div_euclid(tile) * tile).min(doc_w);
    let y1 = ((area.y1 + tile - 1).div_euclid(tile) * tile).min(doc_h);
    let o = Rect::new(x0, y0, x1, y1);
    let data = out.read_region(o);
    Ok(Out { rect: [x0, y0, x1 - x0, y1 - y0], px: to_pixels(data) })
}

/// Verplaatsen (Displace): elke pixel schuift volgens een kaart. Rood = horizontaal, groen = verticaal.
/// De kaart (`map`, base64, 2 bytes per punt) ligt over het hele document, of wordt herhaald (`tile`).
/// Middengrijs verschuift niet; met `auto` is dat het gemiddelde van de kaart onder de laag.
fn displace(cmd: &Value, px: &[[f32; 4]], mask: Option<&[f32]>, w: usize, h: usize) -> Result<Out> {
    use base64::Engine as _;
    use rayon::prelude::*;
    let p = &cmd["params"];
    let int = |v: &Value, naam: &str| v.as_i64().ok_or_else(|| anyhow!("{naam} ontbreekt"));
    let (x, y) = (cmd["x"].as_i64().unwrap_or(0) as i32, cmd["y"].as_i64().unwrap_or(0) as i32);
    let (doc_w, doc_h) = (int(&cmd["docW"], "docW")? as i32, int(&cmd["docH"], "docH")? as i32);
    let tile = cmd["tile"].as_i64().unwrap_or(512).max(1) as i32;
    let (mw, mh) = (int(&p["mapW"], "de kaart")? as usize, int(&p["mapH"], "de kaart")? as usize);
    let raw = base64::engine::general_purpose::STANDARD.decode(p["map"].as_str().unwrap_or("")).map_err(|_| anyhow!("de verplaatsingskaart is beschadigd"))?;
    if mw == 0 || mh == 0 || raw.len() != mw * mh * 2 {
        return Err(anyhow!("kies eerst een verplaatsingskaart"));
    }
    let f = |k: &str, d: f64| p[k].as_f64().unwrap_or(d) as f32;
    let (sh, sv) = (f("horizontal", 0.0), f("vertical", 0.0));
    let (repeat_map, wrap, auto) = (p["tile"].as_bool().unwrap_or(false), p["wrap"].as_bool().unwrap_or(false), p["auto"].as_bool().unwrap_or(false));
    // schaal: documentpixels per kaartpunt
    let (kx, ky) = if repeat_map { let s = f("mapScale", 1.0).max(1e-3); (s, s) } else { (doc_w as f32 / mw as f32, doc_h as f32 / mh as f32) };
    let mut map: Vec<[f32; 2]> = raw.chunks_exact(2).map(|c| [c[0] as f32 / 255.0, c[1] as f32 / 255.0]).collect();
    let soft = f("smooth", 0.0) / kx.max(ky);
    if soft > 0.3 {
        map = blur_map(&map, mw, mh, soft, repeat_map);
    }
    let r = Rect::new(x, y, x + w as i32, y + h as i32);
    let doc = Rect::new(0, 0, doc_w, doc_h);
    let content = surface_flat(flat(px), r).content_bounds().intersect(&doc);
    if content.is_empty() {
        return Ok(Out { rect: [0; 4], px: Vec::new() });
    }
    let at_map = |dx: f32, dy: f32| -> [f32; 2] {
        let (u, v) = (dx / kx - 0.5, dy / ky - 0.5);
        let (iu, iv) = (u.floor(), v.floor());
        let (fu, fv) = (u - iu, v - iv);
        let ix = |i: i64| if repeat_map { i.rem_euclid(mw as i64) as usize } else { i.clamp(0, mw as i64 - 1) as usize };
        let iy = |i: i64| if repeat_map { i.rem_euclid(mh as i64) as usize } else { i.clamp(0, mh as i64 - 1) as usize };
        let (x0, x1, y0, y1) = (ix(iu as i64), ix(iu as i64 + 1), iy(iv as i64), iy(iv as i64 + 1));
        let mut o = [0.0; 2];
        for (c, o) in o.iter_mut().enumerate() {
            let a = map[y0 * mw + x0][c] * (1.0 - fu) + map[y0 * mw + x1][c] * fu;
            let b = map[y1 * mw + x0][c] * (1.0 - fu) + map[y1 * mw + x1][c] * fu;
            *o = a * (1.0 - fv) + b * fv;
        }
        o
    };
    let mid = if auto {
        let (mut s, mut n) = ([0f64; 2], 0f64);
        let (sx, sy) = ((content.width() / 200).max(1), (content.height() / 200).max(1));
        for yy in (content.y0..content.y1).step_by(sy as usize) {
            for xx in (content.x0..content.x1).step_by(sx as usize) {
                let m = at_map(xx as f32 + 0.5, yy as f32 + 0.5);
                s[0] += m[0] as f64;
                s[1] += m[1] as f64;
                n += 1.0;
            }
        }
        [(s[0] / n) as f32, (s[1] / n) as f32]
    } else {
        [128.0 / 255.0; 2]
    };
    // zo ver kan de inhoud hoogstens opschuiven
    let (gx, gy) = ((sh.abs() * 2.0).ceil() as i32 + 1, (sv.abs() * 2.0).ceil() as i32 + 1);
    let area = if wrap { doc } else { Rect::new(content.x0 - gx, content.y0 - gy, content.x1 + gx, content.y1 + gy).intersect(&doc) };
    let x0 = area.x0.div_euclid(tile) * tile;
    let y0 = area.y0.div_euclid(tile) * tile;
    let x1 = ((area.x1 + tile - 1).div_euclid(tile) * tile).min(doc_w);
    let y1 = ((area.y1 + tile - 1).div_euclid(tile) * tile).min(doc_h);
    let (ow, oh) = ((x1 - x0) as usize, (y1 - y0) as usize);
    let edge = |v: i32, n: i32| if wrap { v.rem_euclid(n) } else { v.clamp(0, n - 1) };
    // voorvermenigvuldigd ophalen; buiten het laaggebied is het doorzichtig
    let get = |xx: i32, yy: i32| -> [f32; 4] {
        let (a, b) = (edge(xx, doc_w) - x, edge(yy, doc_h) - y);
        if a < 0 || b < 0 || a >= w as i32 || b >= h as i32 {
            return [0.0; 4];
        }
        let c = px[b as usize * w + a as usize];
        [c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]]
    };
    let mut out = vec![[0f32; 4]; ow * oh];
    out.par_chunks_mut(ow).enumerate().for_each(|(j, row)| {
        let yy = y0 + j as i32;
        for (i, o) in row.iter_mut().enumerate() {
            let xx = x0 + i as i32;
            let (rx, ry) = (xx - x, yy - y);
            let inside = rx >= 0 && ry >= 0 && rx < w as i32 && ry < h as i32;
            let k = match mask {
                Some(m) if inside => m[ry as usize * w + rx as usize],
                Some(_) => 0.0,
                None => 1.0,
            };
            let m = at_map(xx as f32 + 0.5, yy as f32 + 0.5);
            let (sx, sy) = (xx as f32 + (m[0] - mid[0]) * 2.0 * sh, yy as f32 + (m[1] - mid[1]) * 2.0 * sv);
            let (ix, iy) = (sx.floor(), sy.floor());
            let (fx, fy) = (sx - ix, sy - iy);
            let (ix, iy) = (ix as i32, iy as i32);
            let mut c = [0f32; 4];
            if k > 0.0 {
                for (dx, dy, g) in [(0, 0, (1.0 - fx) * (1.0 - fy)), (1, 0, fx * (1.0 - fy)), (0, 1, (1.0 - fx) * fy), (1, 1, fx * fy)] {
                    if g > 0.0 {
                        let q = get(ix + dx, iy + dy);
                        for n in 0..4 {
                            c[n] += q[n] * g;
                        }
                    }
                }
            }
            if k < 1.0 {
                let q = get(xx, yy);
                for n in 0..4 {
                    c[n] = c[n] * k + q[n] * (1.0 - k);
                }
            }
            if c[3] > 1e-5 {
                *o = [c[0] / c[3], c[1] / c[3], c[2] / c[3], c[3]];
            }
        }
    });
    Ok(Out { rect: [x0, y0, x1 - x0, y1 - y0], px: out })
}

/// Kaart verzachten: drie keer een lopend gemiddelde, ongeveer een Gauss met die straal.
fn blur_map(m: &[[f32; 2]], w: usize, h: usize, radius: f32, repeat: bool) -> Vec<[f32; 2]> {
    let r = radius.round().max(1.0) as i64;
    let line = |src: &dyn Fn(i64) -> [f32; 2], n: usize, put: &mut dyn FnMut(usize, [f32; 2])| {
        let at = |i: i64| src(if repeat { i.rem_euclid(n as i64) } else { i.clamp(0, n as i64 - 1) });
        let mut s = [0f64; 2];
        for i in -r..=r {
            let v = at(i);
            s[0] += v[0] as f64;
            s[1] += v[1] as f64;
        }
        let k = 1.0 / (2 * r + 1) as f64;
        for i in 0..n as i64 {
            put(i as usize, [(s[0] * k) as f32, (s[1] * k) as f32]);
            let (a, b) = (at(i + r + 1), at(i - r));
            s[0] += (a[0] - b[0]) as f64;
            s[1] += (a[1] - b[1]) as f64;
        }
    };
    let mut cur = m.to_vec();
    for _ in 0..3 {
        let mut t = cur.clone();
        for y in 0..h {
            line(&|i| cur[y * w + i as usize], w, &mut |i, v| t[y * w + i] = v);
        }
        let mut u = t.clone();
        for x in 0..w {
            line(&|i| t[i as usize * w + x], h, &mut |i, v| u[i * w + x] = v);
        }
        cur = u;
    }
    cur
}

trait Channel0 {
    fn content_bounds_channel0(&self) -> Option<Rect>;
}

impl Channel0 for Surface {
    /// Begrenzing van waar de selectie (kanaal 0) groter dan 0 is.
    fn content_bounds_channel0(&self) -> Option<Rect> {
        let b = self.content_bounds();
        if b.is_empty() {
            return None;
        }
        let d = self.read_region(b);
        let w = b.width() as usize;
        let (mut x0, mut y0, mut x1, mut y1) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
        for (i, c) in d.chunks_exact(4).enumerate() {
            if c[0] > 0.0 {
                let (x, y) = ((i % w) as i32 + b.x0, (i / w) as i32 + b.y0);
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x + 1);
                y1 = y1.max(y + 1);
            }
        }
        (x1 > x0).then(|| Rect::new(x0, y0, x1, y1))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// 64×64 zwart met een wit vierkant 24..40.
    fn img() -> Vec<[f32; 4]> {
        (0..64 * 64).map(|i| { let (x, y) = (i % 64, i / 64); if (24..40).contains(&x) && (24..40).contains(&y) { [1.0; 4] } else { [0.0, 0.0, 0.0, 1.0] } }).collect()
    }

    #[test]
    fn gaussisch_vervagen_maakt_de_rand_zacht() {
        let o = run(&json!({"params": {"filter": "gaussianBlur", "radius": 3}, "x": 0, "y": 0, "docW": 64, "docH": 64, "tile": 16}), &img(), None, 64, 64).unwrap();
        assert_eq!(o.rect, [0, 0, 64, 64]);
        let at = |x: usize, y: usize| o.px[y * 64 + x][0];
        assert!(at(24, 32) > 0.2 && at(24, 32) < 0.8, "rand {}", at(24, 32));
        assert!(at(32, 32) > 0.95 && at(5, 5) < 0.01);
    }

    #[test]
    fn selectie_beperkt_het_filter() {
        let mask: Vec<f32> = (0..64 * 64).map(|i| if i % 64 < 32 { 1.0 } else { 0.0 }).collect();
        let o = run(&json!({"params": {"filter": "gaussianBlur", "radius": 3}, "x": 0, "y": 0, "docW": 64, "docH": 64, "tile": 16}), &img(), Some(&mask), 64, 64).unwrap();
        let at = |x: i32, y: i32| o.px[((y - o.rect[1]) * o.rect[2] + (x - o.rect[0])) as usize][0];
        assert!(at(24, 32) < 0.8, "links (in de selectie) vervaagd");
        // rechts buiten de selectie: harde rand bij x = 40 blijft
        if o.rect[0] + o.rect[2] > 40 {
            assert!(at(39, 32) > 0.99 && at(40, 32) < 0.01);
        }
    }

    fn kaart(f: impl Fn(usize, usize) -> [u8; 2], n: usize) -> String {
        use base64::Engine as _;
        let v: Vec<u8> = (0..n * n).flat_map(|i| f(i % n, i / n)).collect();
        base64::engine::general_purpose::STANDARD.encode(v)
    }

    fn verplaats(map: String, extra: Value, px: &[[f32; 4]], mask: Option<&[f32]>) -> Result<Out> {
        let mut p = json!({"filter": "displace", "mapW": 8, "mapH": 8, "map": map, "horizontal": 10, "vertical": 0});
        for (k, v) in extra.as_object().unwrap() {
            p[k] = v.clone();
        }
        run(&json!({"params": p, "x": 0, "y": 0, "docW": 64, "docH": 64, "tile": 16}), px, mask, 64, 64)
    }

    #[test]
    fn verplaatsen_volgt_de_kaart() {
        let at = |o: &Out, x: i32, y: i32| o.px[((y - o.rect[1]) * o.rect[2] + x - o.rect[0]) as usize][0];
        // middengrijs: niets verandert
        let o = verplaats(kaart(|_, _| [128, 128], 8), json!({}), &img(), None).unwrap();
        assert!(o.px.iter().zip(img()).all(|(a, b)| (a[0] - b[0]).abs() < 1e-3));
        // wit = +10 px bemonsteren: het vierkant 24..40 schuift naar links, 14..30
        let o = verplaats(kaart(|_, _| [255, 128], 8), json!({}), &img(), None).unwrap();
        assert!(at(&o, 16, 32) > 0.99 && at(&o, 12, 32) < 0.01 && at(&o, 28, 32) > 0.99 && at(&o, 32, 32) < 0.01);
        // met een automatisch midden doet een effen kaart niets
        let o = verplaats(kaart(|_, _| [255, 0], 8), json!({"auto": true, "vertical": 10}), &img(), None).unwrap();
        assert!(o.px.iter().zip(img()).all(|(a, b)| (a[0] - b[0]).abs() < 1e-3));
        // groen stuurt de verticale richting, en de selectie begrenst
        let mask: Vec<f32> = (0..64 * 64).map(|i| if i % 64 < 32 { 1.0 } else { 0.0 }).collect();
        let o = verplaats(kaart(|_, _| [128, 255], 8), json!({"horizontal": 0, "vertical": 10}), &img(), Some(&mask)).unwrap();
        assert!(at(&o, 28, 17) > 0.99 && at(&o, 28, 35) < 0.01 && at(&o, 36, 35) > 0.99 && at(&o, 36, 17) < 0.01);
        assert!(verplaats("AAAA".into(), json!({}), &img(), None).is_err());
    }

    #[test]
    fn verplaatsen_randen_en_doorzichtig() {
        // helft links rood: herhalen langs de rand of rondlopen
        let half: Vec<[f32; 4]> = (0..64 * 64).map(|i| if i % 64 < 32 { [1.0, 0.0, 0.0, 1.0] } else { [0.0, 0.0, 1.0, 1.0] }).collect();
        let w = kaart(|_, _| [255, 128], 8);
        let a = verplaats(w.clone(), json!({}), &half, None).unwrap();
        let b = verplaats(w.clone(), json!({"wrap": true}), &half, None).unwrap();
        assert!(a.px[63][0] < 0.01 && b.px[63][0] > 0.99);
        // een losse stip in een doorzichtige laag verhuist en laat niets achter
        let dot: Vec<[f32; 4]> = (0..64 * 64).map(|i| if (30..34).contains(&(i % 64)) && (30..34).contains(&(i / 64)) { [1.0, 0.5, 0.0, 1.0] } else { [0.0; 4] }).collect();
        let o = verplaats(w, json!({"smooth": 20}), &dot, None).unwrap();
        let at = |x: i32, y: i32| o.px[((y - o.rect[1]) * o.rect[2] + x - o.rect[0]) as usize];
        assert!(at(21, 31)[3] > 0.99 && (at(21, 31)[1] - 0.5).abs() < 1e-3 && at(32, 31)[3] < 0.01);
    }

    #[test]
    fn ruis_en_onscherp_masker_werken() {
        for p in [json!({"filter": "addNoise", "amount": 10, "distribution": "gaussian", "monochromatic": true, "seed": 1}), json!({"filter": "unsharpMask", "amount": 100, "radius": 2, "threshold": 0})] {
            let o = run(&json!({"params": p, "x": 0, "y": 0, "docW": 64, "docH": 64, "tile": 16}), &img(), None, 64, 64).unwrap();
            assert!(!o.px.is_empty());
            assert!(o.px.iter().zip(img()).any(|(a, b)| (a[0] - b[0]).abs() > 0.01));
        }
    }

    #[test]
    fn stroken_geven_hetzelfde_als_het_hele_beeld() {
        let (w, h) = (300usize, 700usize);
        let px: Vec<[f32; 4]> = (0..w * h).map(|i| { let v = ((i * 7919) % 1000) as f32 / 1000.0; [v, 1.0 - v, (i % w) as f32 / w as f32, 1.0] }).collect();
        for p in [json!({"filter": "gaussianBlur", "radius": 6.0}), json!({"filter": "unsharpMask", "amount": 120.0, "radius": 3.0, "threshold": 2.0}), json!({"filter": "median", "radius": 3.0}), json!({"filter": "addNoise", "amount": 20.0, "distribution": "gaussian", "monochromatic": true, "seed": 5})] {
            let cmd = |y: usize| json!({"x": 0, "y": y, "docW": w, "docH": h, "tile": 128, "params": p});
            let full = run(&cmd(0), &px, None, w, h).unwrap();
            let pad = halo(&cmd(0)).unwrap().unwrap() as usize;
            for y in (0..h).step_by(256) {
                let y1 = (y + 256).min(h);
                let (a, b) = (y.saturating_sub(pad), (y1 + pad).min(h));
                let mut c = cmd(a);
                c["area"] = json!([0, y, w, y1 - y]);
                let part = run(&c, &px[a * w..b * w], None, w, b - a).unwrap();
                assert_eq!(part.rect, [0, y as i32, w as i32, (y1 - y) as i32]);
                for (i, q) in part.px.iter().enumerate() {
                    let f = full.px[y * w + i];
                    for k in 0..4 {
                        assert!((q[k] - f[k]).abs() < 2e-3, "{p} {i} {q:?} {f:?}");
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tijd {
    #[test]
    #[ignore]
    fn gauss_tijd() {
        use photocraft_geom::Rect;
        let (w, h) = (3200usize, 4000usize);
        let px: Vec<[f32; 4]> = (0..w * h).map(|i| [(i % 97) as f32 / 97.0, 0.5, 0.2, 1.0]).collect();
        let r = Rect::new(0, 0, w as i32, h as i32);
        let t = std::time::Instant::now();
        let src = super::surface_flat(super::flat(&px), r);
        eprintln!("surface {:?}", t.elapsed());
        let p: photocraft_algo::FilterParams = serde_json::from_value(serde_json::json!({"filter": "gaussianBlur", "radius": 8})).unwrap();
        let t = std::time::Instant::now();
        let out = photocraft_algo::apply_in(&src, &p, r, r, None, r);
        eprintln!("apply {:?}", t.elapsed());
        let t = std::time::Instant::now();
        let d = out.read_region(r);
        let v = super::to_pixels(d);
        eprintln!("lezen {:?} {}", t.elapsed(), v.len());
    }
}
