//! Filters (vervagen, verscherpen, ruis, …) uit photocraft-algo (MIT OR Apache-2.0). De
//! parameters komen als JSON in het formaat van `FilterParams` (bijvoorbeeld
//! `{"filter": "gaussianBlur", "radius": 4}`). Werkt op een laag (of slim object) in het document:
//! randpixels van het canvas worden herhaald, een selectie mengt met het origineel.

use anyhow::{anyhow, Result};
use photocraft_algo::{apply_in, output_area, FilterParams};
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

/// `px` over (x, y, w, h); `mask` (optioneel, zelfde gebied) = de selectie.
pub fn run(cmd: &Value, px: &[[f32; 4]], mask: Option<&[f32]>, w: usize, h: usize) -> Result<Out> {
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
    let area = output_area(&params, content, doc, sel_bounds.flatten()).intersect(&doc);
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

    #[test]
    fn ruis_en_onscherp_masker_werken() {
        for p in [json!({"filter": "addNoise", "amount": 10, "distribution": "gaussian", "monochromatic": true, "seed": 1}), json!({"filter": "unsharpMask", "amount": 100, "radius": 2, "threshold": 0})] {
            let o = run(&json!({"params": p, "x": 0, "y": 0, "docW": 64, "docH": 64, "tile": 16}), &img(), None, 64, 64).unwrap();
            assert!(!o.px.is_empty());
            assert!(o.px.iter().zip(img()).any(|(a, b)| (a[0] - b[0]).abs() > 0.01));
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
