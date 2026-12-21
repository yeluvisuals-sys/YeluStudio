//! Drukproef (soft proof): een 3D-tabel die werkruimte-RGB laat zien zoals het gedrukt zou worden,
//! met een uitvoerprofiel (CMYK of RGB-printer). Optioneel een gamutwaarschuwing (grijs).

use crate::color::{icc_bytes, Space};
use anyhow::{anyhow, Result};
use lcms2::*;

/// Ingebouwd CMYK-profiel: craft-coated-fogra39 (craft-libs, MIT/Apache-2.0), benadert Coated FOGRA39.
pub const BUILTIN_CMYK: &[u8] = include_bytes!("../assets/craft-coated-fogra39.icc");

/// Kleur van de gamutwaarschuwing (zoals gebruikelijk: middengrijs).
const ALARM: u16 = 0x8000;

pub fn load(path: Option<&str>) -> Result<Vec<u8>> {
    match path {
        Some(p) if !p.is_empty() => Ok(std::fs::read(p)?),
        _ => Ok(BUILTIN_CMYK.to_vec()),
    }
}

/// Beschrijving en kleurruimte van een profiel ("cmyk", "rgb", "gray", ...).
pub fn info(bytes: &[u8]) -> Result<(String, String, String)> {
    let p = Profile::new_icc(bytes)?;
    let desc = p.info(InfoType::Description, Locale::none()).unwrap_or_default();
    let cs = match p.color_space() {
        ColorSpaceSignature::CmykData => "cmyk",
        ColorSpaceSignature::RgbData => "rgb",
        ColorSpaceSignature::GrayData => "gray",
        _ => "anders",
    };
    let class = match p.device_class() {
        ProfileClassSignature::OutputClass => "output",
        ProfileClassSignature::DisplayClass => "display",
        ProfileClassSignature::InputClass => "input",
        _ => "anders",
    };
    Ok((desc, cs.into(), class.into()))
}

/// Bouwt de tabel (n³ × RGB, r het snelst) in werkruimtewaarden.
pub fn lut(space: Space, proof: &[u8], perceptual: bool, bpc: bool, gamut: bool, n: usize) -> Result<Vec<[f32; 3]>> {
    let mut ctx = ThreadContext::new();
    let mut codes = [0u16; 16];
    codes[0] = ALARM;
    codes[1] = ALARM;
    codes[2] = ALARM;
    ctx.set_alarm_codes(codes);
    let work = Profile::new_icc_context(&ctx, &icc_bytes(space)?)?;
    let pr = Profile::new_icc_context(&ctx, proof).map_err(|_| anyhow!("dit profiel kan niet gelezen worden"))?;
    let intent = if perceptual { Intent::Perceptual } else { Intent::RelativeColorimetric };
    let base = Flags::SOFT_PROOFING | Flags::NO_CACHE;
    let flags = match (bpc, gamut) {
        (true, true) => base | Flags::BLACKPOINT_COMPENSATION | Flags::GAMUT_CHECK,
        (true, false) => base | Flags::BLACKPOINT_COMPENSATION,
        (false, true) => base | Flags::GAMUT_CHECK,
        (false, false) => base,
    };
    let t: Transform<[u16; 3], [u16; 3], ThreadContext, DisallowCache> =
        Transform::new_proofing_context(&ctx, &work, PixelFormat::RGB_16, &work, PixelFormat::RGB_16, &pr, intent, Intent::RelativeColorimetric, flags)
            .map_err(|_| anyhow!("drukproef met dit profiel lukt niet"))?;
    let q = |i: usize| ((i as f64 / (n - 1) as f64) * 65535.0).round() as u16;
    let mut src = Vec::with_capacity(n * n * n);
    for b in 0..n {
        for g in 0..n {
            for r in 0..n {
                src.push([q(r), q(g), q(b)]);
            }
        }
    }
    let mut dst = vec![[0u16; 3]; src.len()];
    t.transform_pixels(&src, &mut dst);
    Ok(dst.iter().map(|c| c.map(|v| v as f32 / 65535.0)).collect())
}

/// Profielen in de Windows-kleurmap (alleen uitvoerprofielen: printers en drukpersen).
pub fn system_profiles() -> Vec<(String, String, String)> {
    let mut out = Vec::new();
    let dirs = [std::env::var("SystemRoot").map(|r| format!("{r}\\System32\\spool\\drivers\\color")).unwrap_or_default(), "/usr/share/color/icc".into()];
    for d in dirs.iter().filter(|d| !d.is_empty()) {
        let Ok(rd) = std::fs::read_dir(d) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            let ext = p.extension().and_then(|x| x.to_str()).unwrap_or("").to_ascii_lowercase();
            if ext != "icc" && ext != "icm" {
                continue;
            }
            let Ok(bytes) = std::fs::read(&p) else { continue };
            if let Ok((desc, cs, class)) = info(&bytes) {
                if class == "output" && (cs == "cmyk" || cs == "rgb") {
                    out.push((p.to_string_lossy().into_owned(), desc, cs));
                }
            }
        }
    }
    out.sort_by(|a, b| a.1.cmp(&b.1));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drukproef_dooft_fel_groen() {
        let (d, cs, class) = info(BUILTIN_CMYK).unwrap();
        assert_eq!(cs, "cmyk", "{d}");
        assert_eq!(class, "output");
        let n = 9;
        let l = lut(Space::AdobeRgb, BUILTIN_CMYK, false, true, false, n).unwrap();
        let at = |r: usize, g: usize, b: usize| l[(b * n + g) * n + r];
        // fel groen (Adobe RGB) valt buiten CMYK: wordt minder verzadigd
        let g = at(0, 8, 0);
        assert!(g[0] > 0.1 || g[2] > 0.1, "{g:?}");
        // middengrijs blijft ongeveer grijs
        let m = at(4, 4, 4);
        assert!((m[0] - m[1]).abs() < 0.03 && (m[1] - m[2]).abs() < 0.03, "{m:?}");
        // gamutwaarschuwing: fel groen wordt het alarmgrijs
        let w = lut(Space::AdobeRgb, BUILTIN_CMYK, false, true, true, n).unwrap();
        let a = w[(0 * n + 8) * n + 0];
        assert!((a[0] - 0.5).abs() < 0.01 && (a[1] - 0.5).abs() < 0.01, "{a:?}");
    }
}
