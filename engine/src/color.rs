//! Kleurbeheer: de vier werkruimtes en omzettingen met LittleCMS.

use anyhow::{anyhow, Result};
use lcms2::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Space {
    Srgb,
    AdobeRgb,
    DisplayP3,
    ProPhoto,
}

pub const ALL_SPACES: [Space; 4] = [Space::Srgb, Space::AdobeRgb, Space::DisplayP3, Space::ProPhoto];

impl Space {
    pub fn parse(s: &str) -> Result<Space> {
        Ok(match s {
            "srgb" => Space::Srgb,
            "adobergb" => Space::AdobeRgb,
            "displayp3" => Space::DisplayP3,
            "prophoto" => Space::ProPhoto,
            _ => return Err(anyhow!("onbekende kleurruimte: {s}")),
        })
    }
    pub fn id(self) -> &'static str {
        match self {
            Space::Srgb => "srgb",
            Space::AdobeRgb => "adobergb",
            Space::DisplayP3 => "displayp3",
            Space::ProPhoto => "prophoto",
        }
    }
    pub fn description(self) -> &'static str {
        match self {
            Space::Srgb => "sRGB IEC61966-2.1 (YeluStudio)",
            Space::AdobeRgb => "Adobe RGB (1998) compatible (YeluStudio)",
            Space::DisplayP3 => "Display P3 (YeluStudio)",
            Space::ProPhoto => "ProPhoto RGB / ROMM (YeluStudio)",
        }
    }
}

fn xy(x: f64, y: f64) -> CIExyY {
    CIExyY { x, y, Y: 1.0 }
}

/// Bouwt het ICC-profiel voor een werkruimte uit de officiële primaire kleuren en toonkrommes.
pub fn profile(space: Space) -> Result<Profile> {
    let d65 = xy(0.3127, 0.3290);
    let d50 = xy(0.3457, 0.3585);
    let srgb_curve = || ToneCurve::new_parametric(4, &[2.4, 1.0 / 1.055, 0.055 / 1.055, 1.0 / 12.92, 0.04045]);
    let (white, prim, curve) = match space {
        Space::Srgb => (
            d65,
            CIExyYTRIPLE { Red: xy(0.64, 0.33), Green: xy(0.30, 0.60), Blue: xy(0.15, 0.06) },
            srgb_curve()?,
        ),
        Space::AdobeRgb => (
            d65,
            CIExyYTRIPLE { Red: xy(0.64, 0.33), Green: xy(0.21, 0.71), Blue: xy(0.15, 0.06) },
            ToneCurve::new(563.0 / 256.0),
        ),
        Space::DisplayP3 => (
            d65,
            CIExyYTRIPLE { Red: xy(0.680, 0.320), Green: xy(0.265, 0.690), Blue: xy(0.150, 0.060) },
            srgb_curve()?,
        ),
        Space::ProPhoto => (
            d50,
            CIExyYTRIPLE { Red: xy(0.7347, 0.2653), Green: xy(0.1596, 0.8404), Blue: xy(0.0366, 0.0001) },
            // ROMM RGB: lineair stuk onder 1/32, daarboven gamma 1.8
            ToneCurve::new_parametric(4, &[1.8, 1.0, 0.0, 1.0 / 16.0, 1.0 / 32.0])?,
        ),
    };
    let mut p = Profile::new_rgb(&white, &prim, &[&curve, &curve, &curve])?;
    let mut desc = MLU::new(1);
    desc.set_text_ascii(space.description(), Locale::none());
    p.write_tag(TagSignature::ProfileDescriptionTag, Tag::MLU(&desc));
    let mut cprt = MLU::new(1);
    cprt.set_text_ascii("No copyright, use freely", Locale::none());
    p.write_tag(TagSignature::CopyrightTag, Tag::MLU(&cprt));
    Ok(p)
}

pub fn icc_bytes(space: Space) -> Result<Vec<u8>> {
    Ok(profile(space)?.icc()?)
}

pub type FloatTransform = Transform<[f32; 4], [f32; 4], GlobalContext, DisallowCache>;

pub fn transform(src: &Profile, dst: &Profile) -> Result<FloatTransform> {
    Ok(Transform::new_flags_context(
        GlobalContext::new(),
        src,
        PixelFormat::RGBA_FLT,
        dst,
        PixelFormat::RGBA_FLT,
        Intent::RelativeColorimetric,
        Flags::NO_CACHE | Flags::COPY_ALPHA | Flags::NO_OPTIMIZE | Flags::BLACKPOINT_COMPENSATION,
    )?)
}

/// Zet pixels in-place om, verdeeld over alle processorkernen.
pub fn apply(t: &FloatTransform, pixels: &mut [[f32; 4]]) {
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    let chunk = (pixels.len() / threads).max(65536);
    std::thread::scope(|s| {
        for part in pixels.chunks_mut(chunk) {
            s.spawn(move || {
                let src = part.to_vec();
                t.transform_pixels(&src, part);
            });
        }
    });
}

/// Zoekt of een ingesloten profiel overeenkomt met een van de vier werkruimtes,
/// door testkleuren om te zetten en te vergelijken.
pub fn match_space(embedded: &Profile) -> Option<Space> {
    // Waarden weg van nul: bij zuivere gammakrommes vergroot de afronding van de
    // ICC-matrix (s15.16) kleine fouten vlak bij zwart sterk.
    const LEVELS: [f32; 4] = [0.2, 0.5, 0.8, 1.0];
    let mut samples = Vec::new();
    for r in LEVELS {
        for g in LEVELS {
            for b in LEVELS {
                samples.push([r, g, b, 1.0]);
            }
        }
    }
    for space in ALL_SPACES {
        let Ok(p) = profile(space) else { continue };
        let Ok(t) = transform(embedded, &p) else { continue };
        let mut out = samples.clone();
        t.transform_pixels(&samples, &mut out);
        let max = samples
            .iter()
            .zip(out.iter())
            .flat_map(|(a, b)| (0..3).map(move |i| (a[i] - b[i]).abs()))
            .fold(0.0f32, f32::max);
        if max < 0.004 {
            return Some(space);
        }
    }
    None
}

pub fn describe(p: &Profile) -> String {
    p.info(InfoType::Description, Locale::none()).unwrap_or_else(|| "onbekend profiel".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profiles_roundtrip_and_match_themselves() {
        for s in ALL_SPACES {
            let bytes = icc_bytes(s).unwrap();
            let p = Profile::new_icc(&bytes).unwrap();
            assert_eq!(match_space(&p), Some(s), "{s:?}");
        }
    }

    #[test]
    fn builtin_srgb_matches_ours() {
        assert_eq!(match_space(&Profile::new_srgb()), Some(Space::Srgb));
    }

    #[test]
    fn srgb_to_adobe_keeps_gray_and_white() {
        let t = transform(&profile(Space::Srgb).unwrap(), &profile(Space::AdobeRgb).unwrap()).unwrap();
        let mut px = vec![[1.0, 1.0, 1.0, 0.5], [0.5, 0.5, 0.5, 1.0], [1.0, 0.0, 0.0, 1.0]];
        apply(&t, &mut px);
        assert!((px[0][0] - 1.0).abs() < 1e-3 && (px[0][3] - 0.5).abs() < 1e-6);
        assert!((px[1][0] - px[1][1]).abs() < 1e-3);
        // zuiver sRGB-rood ligt binnen Adobe RGB: groen- en blauwkanaal blijven klein maar rood < 1
        assert!(px[2][0] < 0.9 && px[2][0] > 0.8, "{:?}", px[2]);
    }
}
