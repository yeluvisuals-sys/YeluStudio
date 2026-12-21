//! EXIF-gegevens van het bronbestand (JPEG, TIFF, RAW, PNG, WebP) meenemen naar het exportbestand.
use exif::experimental::Writer;
use exif::{Field, In, Reader, Tag};
use std::io::{BufReader, Cursor};

/// Tags die meegaan; oriëntatie, afmetingen, miniatuur en makernotes niet (het beeld is al rechtgezet en herschaald).
const KEEP: &[Tag] = &[
    Tag::Make, Tag::Model, Tag::Software, Tag::Artist, Tag::Copyright, Tag::ImageDescription, Tag::DateTime,
    Tag::DateTimeOriginal, Tag::DateTimeDigitized, Tag::OffsetTime, Tag::OffsetTimeOriginal, Tag::SubSecTimeOriginal,
    Tag::ExposureTime, Tag::FNumber, Tag::ExposureProgram, Tag::PhotographicSensitivity, Tag::ExposureBiasValue,
    Tag::MeteringMode, Tag::Flash, Tag::FocalLength, Tag::FocalLengthIn35mmFilm, Tag::WhiteBalance, Tag::ExposureMode,
    Tag::LensMake, Tag::LensModel, Tag::LensSpecification, Tag::BodySerialNumber, Tag::CameraOwnerName,
];

/// Leest de EXIF van `src` en geeft een TIFF-blok terug (zonder "Exif\0\0"-kop), of None als er niets bruikbaars is.
pub fn tiff_block(src: &str, keep_gps: bool) -> Option<Vec<u8>> {
    let f = std::fs::File::open(src).ok()?;
    let ex = Reader::new().read_from_container(&mut BufReader::new(f)).ok()?;
    let fields: Vec<&Field> = ex
        .fields()
        .filter(|f| f.ifd_num == In::PRIMARY && (KEEP.contains(&f.tag) || (keep_gps && f.tag.context() == exif::Context::Gps)))
        .collect();
    if fields.is_empty() {
        return None;
    }
    let mut w = Writer::new();
    for f in &fields {
        w.push_field(f);
    }
    let mut buf = Cursor::new(Vec::new());
    w.write(&mut buf, ex.little_endian()).ok()?;
    Some(buf.into_inner())
}

#[cfg(test)]
mod tests {
    #[test]
    fn leest_arw() {
        let p = "/mnt/user-data/uploads/Downloads/_DSC1078.ARW";
        if !std::path::Path::new(p).exists() {
            return;
        }
        let b = super::tiff_block(p, false).expect("exif");
        let ex = exif::Reader::new().read_raw(b).unwrap();
        assert!(ex.get_field(exif::Tag::Model, exif::In::PRIMARY).is_some());
        assert!(ex.get_field(exif::Tag::FNumber, exif::In::PRIMARY).is_some());
        assert!(ex.get_field(exif::Tag::Orientation, exif::In::PRIMARY).is_none());
    }
}
