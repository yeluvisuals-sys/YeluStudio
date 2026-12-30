//! Miniaturen en opnamegegevens voor de bibliotheek. RAW: de ingebouwde JPEG-voorvertoning (snel).
use anyhow::{Result, anyhow};
use craft_metadata::Orientation;
use image::{DynamicImage, ImageReader};
use serde_json::{Value, json};
use std::io::Cursor;
use std::path::Path;

fn orient(img: DynamicImage, o: Option<Orientation>) -> DynamicImage {
    match o.unwrap_or_default() {
        Orientation::Normal => img,
        Orientation::FlipH => img.fliph(),
        Orientation::Rotate180 => img.rotate180(),
        Orientation::FlipV => img.flipv(),
        Orientation::Transpose => img.rotate90().fliph(),
        Orientation::Rotate90 => img.rotate90(),
        Orientation::Transverse => img.rotate270().fliph(),
        Orientation::Rotate270 => img.rotate270(),
    }
}

/// Voorvertoning (gedraaid) die minstens `size` px dekt, plus de metadata.
pub fn preview(path: &str, size: u32) -> Result<(DynamicImage, craft_metadata::Metadata)> {
    let bytes = std::fs::read(path).map_err(|e| anyhow!("kan {path} niet lezen: {e}"))?;
    let m = craft_metadata::extract(&bytes);
    let ext = Path::new(path).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let raw = ["arw", "dng", "nef", "cr2", "cr3", "raf", "orf", "rw2", "pef", "srw"].contains(&ext.as_str());
    let img = if raw {
        let jpg = craft_raw::embedded_jpeg_preview_covering(&bytes, size).ok_or_else(|| anyhow!("geen voorvertoning in dit RAW-bestand"))?;
        ImageReader::new(Cursor::new(jpg)).with_guessed_format()?.decode()?
    } else {
        match ImageReader::new(Cursor::new(&bytes)).with_guessed_format()?.decode() {
            Ok(i) => i,
            Err(_) => return Ok((crate::formats::thumb_image(Path::new(path))?, m)),
        }
    };
    // RAW-voorvertoningen zijn niet gedraaid; gewone JPEG's ook niet (de oriëntatie staat in de EXIF)
    let img = orient(img, m.orientation);
    Ok((img, m))
}

/// Miniatuur (JPEG, lange zijde `size`) en opnamegegevens.
pub fn thumb(path: &str, size: u32) -> Result<(Value, Vec<u8>)> {
    let (img, m) = preview(path, size)?;
    let t = img.thumbnail(size, size).to_rgb8();
    let mut out = Vec::new();
    jpeg_encoder::Encoder::new(&mut out, 82)
        .encode(t.as_raw(), t.width() as u16, t.height() as u16, jpeg_encoder::ColorType::Rgb)
        .map_err(|e| anyhow!("{e}"))?;
    let date = m.capture_time.map(|d| format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}", d.year, d.month, d.day, d.hour, d.minute, d.second));
    let info = json!({
        "ok": true, "w": t.width(), "h": t.height(),
        "width": m.width, "height": m.height, "date": date,
        "make": m.make, "model": m.model, "lens": m.lens_model,
        "iso": m.iso, "fNumber": m.f_number, "exposure": m.exposure_time, "focal": m.focal_length,
        "rating": m.rating, "label": m.label, "keywords": m.keywords, "title": m.title, "caption": m.caption,
    });
    Ok((info, out))
}

#[cfg(test)]
mod tests {
    #[test]
    fn arw_miniatuur() {
        let p = "/mnt/user-data/uploads/Downloads/_DSC1078.ARW";
        if !std::path::Path::new(p).exists() {
            return;
        }
        let t0 = std::time::Instant::now();
        let (info, jpg) = super::thumb(p, 320).unwrap();
        assert!(jpg.len() > 1000 && info["w"].as_u64().unwrap() == 320, "{info}");
        assert!(info["model"].as_str().unwrap_or("").contains("7C"), "{info}");
        assert!(t0.elapsed().as_millis() < 3000);
    }
}
