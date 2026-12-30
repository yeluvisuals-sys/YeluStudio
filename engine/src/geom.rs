//! Lens en perspectief: vervorming uit het lensprofiel van de camera, handmatige vervorming,
//! vignettering, en het rechtzetten van lijnen (automatisch of met hulplijnen).
//!
//! Alles rekent in genormaliseerde coördinaten: het midden van het beeld is (0, 0) en de hoek ligt
//! op afstand 1. Zo geven een kleine voorvertoning en de volledige foto precies dezelfde geometrie.
//! De lijnzoeker, het verdwijnpunt en de rotaties zijn eigen werk.

use rayon::prelude::*;
use serde::{Deserialize, Serialize};

/// Instellingen zoals ze in het document bewaard worden.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Geometry {
    /// Het lensprofiel uit het RAW-bestand toepassen (vervorming).
    pub lens_profile: bool,
    /// Handmatige vervorming, -100..100; positief trekt een tonvorm recht.
    pub distortion: f32,
    /// Vignettering, -100..100; positief maakt de hoeken lichter.
    pub vignette: f32,
    /// Waar de vignettering begint, 0..100.
    pub vignette_mid: f32,
    /// Handmatige kleurafwijking rood/cyaan en blauw/geel, −100..100.
    pub ca_red: f32,
    pub ca_blue: f32,
    /// off | auto | vertical | full | guided
    pub upright: String,
    /// Hulplijnen (x1, y1, x2, y2) in genormaliseerde coördinaten van het lensgecorrigeerde beeld.
    pub guides: Vec<[f32; 4]>,
    /// Kantelen (verticaal perspectief), -100..100.
    pub vertical: f32,
    /// Draaien om de verticale as (horizontaal perspectief), -100..100.
    pub horizontal: f32,
    /// Rechtzetten in graden, -45..45.
    pub rotate: f32,
    /// Breedte/hoogte, -100..100.
    pub aspect: f32,
    /// Schaal in procent.
    pub scale: f32,
    /// Bijsnijden zodat er geen lege randen zijn.
    pub auto_crop: bool,
}

impl Default for Geometry {
    fn default() -> Self {
        Geometry {
            lens_profile: true,
            distortion: 0.0,
            vignette: 0.0,
            vignette_mid: 50.0,
            ca_red: 0.0,
            ca_blue: 0.0,
            upright: "off".into(),
            guides: Vec::new(),
            vertical: 0.0,
            horizontal: 0.0,
            rotate: 0.0,
            aspect: 0.0,
            scale: 100.0,
            auto_crop: true,
        }
    }
}

/// Wat de camera over de lens vastlegde.
#[derive(Clone, Copy, Debug, Default)]
pub struct LensInfo {
    /// Vervormingstabel (16 punten van midden naar hoek), eenheid 1/16384.
    pub distortion: Option<[i16; 16]>,
    /// Vignettering (Sony-schaduwtabel, 16 punten), eenheid 1/8192 in de exponent.
    pub shading: Option<[i16; 16]>,
    /// Laterale kleurafwijking: rood en blauw t.o.v. groen (16 punten), eenheid 2^-21.
    pub ca: Option<[[i16; 16]; 2]>,
    /// Brandpuntsafstand omgerekend naar kleinbeeld (mm).
    pub focal35: Option<f32>,
}

type M3 = [[f64; 3]; 3];

fn mul(a: &M3, b: &M3) -> M3 {
    let mut r = [[0.0; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            r[i][j] = (0..3).map(|k| a[i][k] * b[k][j]).sum();
        }
    }
    r
}
fn mulv(a: &M3, v: [f64; 3]) -> [f64; 3] {
    [0, 1, 2].map(|i| a[i][0] * v[0] + a[i][1] * v[1] + a[i][2] * v[2])
}
fn inv3(a: &M3) -> Option<M3> {
    let c = |i: usize, j: usize| {
        let (r, s) = ((i + 1) % 3, (i + 2) % 3);
        let (p, q) = ((j + 1) % 3, (j + 2) % 3);
        a[r][p] * a[s][q] - a[r][q] * a[s][p]
    };
    let det = (0..3).map(|j| a[0][j] * c(0, j)).sum::<f64>();
    (det.abs() > 1e-12).then(|| std::array::from_fn(|i| std::array::from_fn(|j| c(j, i) / det)))
}
fn transpose(a: &M3) -> M3 {
    [0, 1, 2].map(|i| [0, 1, 2].map(|j| a[j][i]))
}
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn norm(a: [f64; 3]) -> [f64; 3] {
    let l = dot(a, a).sqrt().max(1e-300);
    a.map(|v| v / l)
}
const I3: M3 = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];

/// Rotatie om een as (eenheidsvector) over een hoek in radialen.
fn rot_axis(a: [f64; 3], t: f64) -> M3 {
    let (s, c) = t.sin_cos();
    let cc = 1.0 - c;
    let [x, y, z] = a;
    [[c + x * x * cc, x * y * cc - z * s, x * z * cc + y * s], [y * x * cc + z * s, c + y * y * cc, y * z * cc - x * s], [z * x * cc - y * s, z * y * cc + x * s, c + z * z * cc]]
}
/// Kortste rotatie die richting `d` op richting `t` legt.
fn rot_between(d: [f64; 3], t: [f64; 3]) -> M3 {
    let d = norm(d);
    let t = norm(t);
    let ax = cross(d, t);
    let s = dot(ax, ax).sqrt();
    if s < 1e-12 {
        return I3;
    }
    rot_axis(ax.map(|v| v / s), s.atan2(dot(d, t)))
}

/// Kleinste eigenvector van een symmetrische 3x3-matrix (Jacobi).
fn smallest_eigvec(mut a: M3) -> [f64; 3] {
    let mut v = I3;
    for _ in 0..50 {
        let (mut p, mut q, mut big) = (0, 1, 0.0);
        for i in 0..3 {
            for j in i + 1..3 {
                if a[i][j].abs() > big {
                    big = a[i][j].abs();
                    p = i;
                    q = j;
                }
            }
        }
        if big < 1e-15 {
            break;
        }
        let th = 0.5 * (2.0 * a[p][q]).atan2(a[q][q] - a[p][p]);
        let (s, c) = th.sin_cos();
        let mut j = I3;
        j[p][p] = c;
        j[q][q] = c;
        j[p][q] = s;
        j[q][p] = -s;
        a = mul(&transpose(&j), &mul(&a, &j));
        v = mul(&v, &j);
    }
    let k = (0..3).min_by(|&i, &j| a[i][i].total_cmp(&a[j][j])).unwrap_or(0);
    [v[0][k], v[1][k], v[2][k]]
}

/// Een gevonden rechte lijn (genormaliseerde coördinaten) met haar lengte als gewicht.
#[derive(Clone, Copy, Debug)]
pub struct Segment {
    pub a: [f64; 2],
    pub b: [f64; 2],
    pub len: f64,
}

impl Segment {
    fn line(&self) -> [f64; 3] {
        let l = cross([self.a[0], self.a[1], 1.0], [self.b[0], self.b[1], 1.0]);
        let n = (l[0] * l[0] + l[1] * l[1]).sqrt().max(1e-12);
        l.map(|v| v / n)
    }
    /// Hoek met de verticaal in graden (0..90).
    fn from_vertical(&self) -> f64 {
        let dx = self.b[0] - self.a[0];
        let dy = self.b[1] - self.a[1];
        dx.abs().atan2(dy.abs()).to_degrees()
    }
    /// Hoek in radialen tussen de lijn en de richting van haar midden naar punt v (homogeen).
    fn angle_to(&self, v: [f64; 3]) -> f64 {
        let m = [(self.a[0] + self.b[0]) / 2.0, (self.a[1] + self.b[1]) / 2.0];
        let d = [self.b[0] - self.a[0], self.b[1] - self.a[1]];
        let t = if v[2].abs() < 1e-9 { [v[0], v[1]] } else { [v[0] / v[2] - m[0], v[1] / v[2] - m[1]] };
        let c = (d[0] * t[1] - d[1] * t[0]).abs();
        let s = (d[0] * t[0] + d[1] * t[1]).abs();
        c.atan2(s)
    }
}

/// Zoekt rechte lijnstukken in een grijsbeeld (0..1, gammagecodeerd) door pixels met dezelfde
/// randrichting te laten aangroeien tot gebieden en daar een lijn door te leggen.
pub fn detect_segments(lum: &[f32], w: usize, h: usize) -> Vec<Segment> {
    if w < 8 || h < 8 {
        return Vec::new();
    }
    // licht vervagen tegen ruis
    let blur = |src: &[f32]| -> Vec<f32> {
        let mut t = vec![0f32; w * h];
        for y in 0..h {
            for x in 0..w {
                let xm = x.saturating_sub(1);
                let xp = (x + 1).min(w - 1);
                t[y * w + x] = 0.25 * src[y * w + xm] + 0.5 * src[y * w + x] + 0.25 * src[y * w + xp];
            }
        }
        let mut o = vec![0f32; w * h];
        for y in 0..h {
            let ym = y.saturating_sub(1);
            let yp = (y + 1).min(h - 1);
            for x in 0..w {
                o[y * w + x] = 0.25 * t[ym * w + x] + 0.5 * t[y * w + x] + 0.25 * t[yp * w + x];
            }
        }
        o
    };
    let g = blur(lum);
    let mut mag = vec![0f32; w * h];
    let mut ang = vec![0f32; w * h];
    for y in 1..h - 1 {
        for x in 1..w - 1 {
            let p = |dx: isize, dy: isize| g[(y as isize + dy) as usize * w + (x as isize + dx) as usize];
            let gx = (p(1, -1) + 2.0 * p(1, 0) + p(1, 1)) - (p(-1, -1) + 2.0 * p(-1, 0) + p(-1, 1));
            let gy = (p(-1, 1) + 2.0 * p(0, 1) + p(1, 1)) - (p(-1, -1) + 2.0 * p(0, -1) + p(1, -1));
            mag[y * w + x] = (gx * gx + gy * gy).sqrt() / 4.0;
            // richting van de gradiënt (met teken: de twee randen van een dunne lijn blijven apart)
            ang[y * w + x] = gy.atan2(gx);
        }
    }
    let thr = 0.025f32;
    let mut order: Vec<u32> = (0..w * h).filter(|&i| mag[i] > thr).map(|i| i as u32).collect();
    order.sort_unstable_by(|&a, &b| mag[b as usize].total_cmp(&mag[a as usize]));
    let mut used = vec![false; w * h];
    let tol = 22.5f32.to_radians();
    let diff = |a: f32, b: f32| {
        let d = (a - b).rem_euclid(std::f32::consts::TAU);
        d.min(std::f32::consts::TAU - d)
    };
    let r = (w as f64).hypot(h as f64) / 2.0;
    let min_len = (w.max(h) as f64 / 40.0).max(12.0);
    let mut out = Vec::new();
    let mut region: Vec<u32> = Vec::new();
    for &seed in &order {
        if used[seed as usize] {
            continue;
        }
        region.clear();
        region.push(seed);
        used[seed as usize] = true;
        let a0 = ang[seed as usize];
        let (mut cx, mut cy) = (a0.cos() as f64, a0.sin() as f64);
        let mut i = 0;
        while i < region.len() && region.len() < 20000 {
            let p = region[i] as usize;
            i += 1;
            let (px, py) = (p % w, p / w);
            let mean = cy.atan2(cx) as f32;
            for dy in -1isize..=1 {
                for dx in -1isize..=1 {
                    let nx = px as isize + dx;
                    let ny = py as isize + dy;
                    if nx < 0 || ny < 0 || nx >= w as isize || ny >= h as isize {
                        continue;
                    }
                    let q = ny as usize * w + nx as usize;
                    if used[q] || mag[q] <= thr || diff(ang[q], mean) > tol {
                        continue;
                    }
                    used[q] = true;
                    region.push(q as u32);
                    cx += ang[q].cos() as f64;
                    cy += ang[q].sin() as f64;
                }
            }
        }
        if region.len() < min_len as usize {
            continue;
        }
        // lijn door het gebied (hoofdas), gewogen met de randsterkte
        let (mut sw, mut mx, mut my) = (0.0f64, 0.0f64, 0.0f64);
        for &p in &region {
            let wgt = mag[p as usize] as f64;
            sw += wgt;
            mx += wgt * (p as usize % w) as f64;
            my += wgt * (p as usize / w) as f64;
        }
        mx /= sw;
        my /= sw;
        let (mut sxx, mut syy, mut sxy) = (0.0, 0.0, 0.0);
        for &p in &region {
            let wgt = mag[p as usize] as f64;
            let dx = (p as usize % w) as f64 - mx;
            let dy = (p as usize / w) as f64 - my;
            sxx += wgt * dx * dx;
            syy += wgt * dy * dy;
            sxy += wgt * dx * dy;
        }
        let tr = (sxx + syy) / sw;
        let det = (sxx * syy - sxy * sxy) / (sw * sw);
        let disc = (tr * tr / 4.0 - det).max(0.0).sqrt();
        let l1 = tr / 2.0 + disc;
        let l2 = (tr / 2.0 - disc).max(0.0);
        let th = 0.5 * (2.0 * sxy).atan2(sxx - syy);
        let (dx, dy) = (th.cos(), th.sin());
        // uiteinden langs de as
        let (mut lo, mut hi) = (f64::MAX, f64::MIN);
        for &p in &region {
            let t = ((p as usize % w) as f64 - mx) * dx + ((p as usize / w) as f64 - my) * dy;
            lo = lo.min(t);
            hi = hi.max(t);
        }
        let len = hi - lo;
        if len < min_len || l2.sqrt() > 1.6 || l1 < 25.0 * l2 {
            continue;
        }
        let n = |x: f64, y: f64| [(x + 0.5 - w as f64 / 2.0) / r, (y + 0.5 - h as f64 / 2.0) / r];
        out.push(Segment { a: n(mx + lo * dx, my + lo * dy), b: n(mx + hi * dx, my + hi * dy), len: len / r });
    }
    out
}

/// Verdwijnpunt (homogeen, genormaliseerde coördinaten) van lijnen, robuust tegen uitschieters.
fn vanishing_point(segs: &[Segment], tol_deg: f64) -> Option<[f64; 3]> {
    if segs.len() < 2 {
        return None;
    }
    let tol = tol_deg.to_radians();
    let score = |v: [f64; 3]| segs.iter().filter(|s| s.angle_to(v) < tol).map(|s| s.len).sum::<f64>();
    // vaste, reproduceerbare volgorde: de langste lijnen eerst, alle paren uit de top
    let mut idx: Vec<usize> = (0..segs.len()).collect();
    idx.sort_by(|&a, &b| segs[b].len.total_cmp(&segs[a].len));
    idx.truncate(40);
    let mut best: Option<([f64; 3], f64)> = None;
    for (n, &i) in idx.iter().enumerate() {
        for &j in &idx[n + 1..] {
            let v = cross(segs[i].line(), segs[j].line());
            if dot(v, v) < 1e-20 {
                continue;
            }
            let v = norm(v);
            let sc = score(v);
            if best.map_or(true, |b| sc > b.1) {
                best = Some((v, sc));
            }
        }
    }
    let (mut v, _) = best?;
    // verfijnen met kleinste kwadraten over de lijnen die erbij passen
    for _ in 0..3 {
        let mut m = [[0.0; 3]; 3];
        let mut n = 0;
        for s in segs.iter().filter(|s| s.angle_to(v) < tol) {
            let l = s.line();
            n += 1;
            for i in 0..3 {
                for j in 0..3 {
                    m[i][j] += s.len * l[i] * l[j];
                }
            }
        }
        if n < 2 {
            return None;
        }
        v = norm(smallest_eigvec(m));
    }
    Some(v)
}

/// Verdwijnpunt van precies de gegeven lijnen (hulplijnen): kleinste kwadraten.
fn vp_exact(segs: &[Segment]) -> Option<[f64; 3]> {
    if segs.len() < 2 {
        return None;
    }
    let mut m = [[0.0; 3]; 3];
    for s in segs {
        let l = s.line();
        for i in 0..3 {
            for j in 0..3 {
                m[i][j] += l[i] * l[j];
            }
        }
    }
    Some(norm(smallest_eigvec(m)))
}

/// Brandpuntsafstand in genormaliseerde eenheden (halve diagonaal = 1).
fn focal_n(focal35: Option<f32>) -> f64 {
    let f = f64::from(focal35.filter(|f| *f > 5.0 && *f < 2000.0).unwrap_or(28.0));
    2.0 * f / 43.2666
}

/// Rotatie van de camera die verticale lijnen recht zet (verdwijnpunt naar oneindig, recht onder).
fn upright_vertical(v: [f64; 3], f: f64, max_deg: f64) -> Option<M3> {
    let mut d = norm([v[0] / f, v[1] / f, v[2]]);
    if d[1] < 0.0 {
        d = d.map(|x| -x);
    }
    let r = rot_between(d, [0.0, 1.0, 0.0]);
    let ang = dot(d, [0.0, 1.0, 0.0]).clamp(-1.0, 1.0).acos().to_degrees();
    (ang <= max_deg).then_some(r)
}

/// Draait na een verticale correctie ook om de verticale as, zodat horizontale lijnen recht lopen.
fn upright_horizontal(r1: &M3, h: [f64; 3], f: f64, max_deg: f64) -> Option<M3> {
    let mut d = mulv(r1, norm([h[0] / f, h[1] / f, h[2]]));
    if d[0] < 0.0 {
        d = d.map(|x| -x);
    }
    let yaw = d[2].atan2(d[0]);
    (yaw.abs().to_degrees() <= max_deg).then(|| rot_axis([0.0, 1.0, 0.0], yaw))
}

/// Alleen waterpas: draaien in het beeldvlak naar de gewogen mediaan van de afwijkingen.
fn level_roll(segs: &[Segment]) -> Option<f64> {
    let mut devs: Vec<(f64, f64)> = Vec::new();
    for s in segs {
        let dx = s.b[0] - s.a[0];
        let dy = s.b[1] - s.a[1];
        let a = dy.atan2(dx).to_degrees().rem_euclid(180.0);
        // afwijking van de dichtstbijzijnde as (0 of 90 graden), binnen 8 graden
        let d = if (a - 90.0).abs() < 8.0 {
            a - 90.0
        } else if a < 8.0 {
            a
        } else if a > 172.0 {
            a - 180.0
        } else {
            continue;
        };
        devs.push((d, s.len));
    }
    if devs.len() < 2 {
        return None;
    }
    devs.sort_by(|a, b| a.0.total_cmp(&b.0));
    let total: f64 = devs.iter().map(|d| d.1).sum();
    let mut acc = 0.0;
    for (d, wgt) in &devs {
        acc += wgt;
        if acc >= total / 2.0 {
            return Some(-d.to_radians());
        }
    }
    None
}

/// Scheefstand van een foto: de hoek (graden, positief = met de klok mee gekanteld) waar de meeste bijna
/// horizontale en verticale lijnen het over eens zijn, en welk deel van de lijnlengte dat steunt.
/// Vallende verticalen (perspectief) heffen elkaar op doordat links en rechts even zwaar tellen.
pub fn tilt(lum: &[f32], w: usize, h: usize) -> Option<(f64, f64, usize)> {
    let segs = detect_segments(lum, w, h);
    let total: f64 = segs.iter().map(|s| s.len).sum();
    let mut d: Vec<(f64, f64)> = Vec::new(); // afwijking, gewicht
    for s in &segs {
        let a = (s.b[1] - s.a[1]).atan2(s.b[0] - s.a[0]).to_degrees().rem_euclid(180.0);
        let horizontal = !(45.0..135.0).contains(&a);
        let dev = if !horizontal { a - 90.0 } else if a < 45.0 { a } else { a - 180.0 };
        if dev.abs() <= 12.0 {
            // een horizon zegt meer dan een muur die ook door perspectief scheef kan staan
            d.push((dev, s.len * if horizontal { 1.6 } else { 1.0 }));
        }
    }
    if d.len() < 2 {
        return None;
    }
    let score = |c: f64| d.iter().map(|(v, g)| g * (-((v - c) / 0.8).powi(2)).exp()).sum::<f64>();
    let best = (-240..=240).map(|i| f64::from(i) * 0.05).max_by(|a, b| score(*a).total_cmp(&score(*b)))?;
    let near: Vec<_> = d.iter().filter(|(v, _)| (v - best).abs() < 1.0).collect();
    let g: f64 = near.iter().map(|x| x.1).sum();
    let mean = near.iter().map(|x| x.0 * x.1).sum::<f64>() / g.max(1e-9);
    Some((mean, g / total.max(1e-9), near.len()))
}

/// Wat de berekening van het rechtzetten opleverde (voor de gebruiker).
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UprightReport {
    pub lines: usize,
    pub applied: bool,
    pub message: String,
}

/// Het volledige plan: van een punt in het resultaat naar een punt in de bron.
#[derive(Clone, Debug)]
pub struct Plan {
    /// van genormaliseerde lensgecorrigeerde coördinaten (q) naar het resultaat vóór zoom (p1)
    pub h: M3,
    pub hinv: M3,
    pub zoom: f64,
    pub center: [f64; 2],
    pub aspect: f64,
    pub table: Option<[i16; 16]>,
    pub shading: Option<[i16; 16]>,
    pub ca: Option<[[i16; 16]; 2]>,
    /// handmatige kleurafwijking: schaal van rood en blauw aan de rand
    pub ca_manual: [f64; 2],
    pub k: f64,
    pub vignette: f64,
    pub vig_mid: f64,
    pub report: UprightReport,
}

impl Plan {
    /// Wat de gebruikersomgeving nodig heeft om hulplijnen mee te tekenen, plus het verslag.
    pub fn summary(&self) -> serde_json::Value {
        serde_json::json!({
            "h": self.h.iter().flatten().collect::<Vec<_>>(),
            "zoom": self.zoom,
            "center": self.center,
            "aspect": self.aspect,
            "k": self.k,
            "lens": self.table.is_some(),
            "report": self.report,
        })
    }

    pub fn is_identity(&self) -> bool {
        self.table.is_none()
            && self.shading.is_none()
            && self.ca.is_none()
            && self.ca_manual == [0.0, 0.0]
            && self.k == 0.0
            && self.vignette == 0.0
            && (self.zoom - 1.0).abs() < 1e-9
            && self.aspect == 1.0
            && (0..3).all(|i| (0..3).all(|j| (self.h[i][j] - I3[i][j]).abs() < 1e-12))
    }

    /// Radiale lensfactor: bronstraal = straal × factor.
    fn radial(&self, r: f64) -> f64 {
        let mut s = 1.0 - self.k * r * r;
        if let Some(t) = &self.table {
            let at = r.clamp(0.0, 1.0) * 15.0;
            let i = (at.floor() as usize).min(14);
            let (a, b) = (f64::from(t[i]), f64::from(t[i + 1]));
            s *= 1.0 + (a + (b - a) * (at - i as f64)) / 16384.0;
        }
        s
    }

    /// Correctie van de lichtafval aan de rand (≥ 1) op bronstraal r.
    fn shading_gain(&self, r: f64) -> f32 {
        let Some(t) = &self.shading else { return 1.0 };
        let v = interp(t, r);
        (1.0 / 2f64.powf(0.5 - 2f64.powf(v / 8192.0 - 1.0))).clamp(1.0, 4.0) as f32
    }
    /// Schaal van rood (0) en blauw (1) t.o.v. groen op bronstraal r.
    fn ca_scale(&self, r: f64) -> [f64; 2] {
        let mut s = [1.0 + self.ca_manual[0] * r * r, 1.0 + self.ca_manual[1] * r * r];
        if let Some(t) = &self.ca {
            for c in 0..2 {
                s[c] *= 1.0 + interp(&t[c], r) / 4194304.0;
            }
        }
        s
    }

    /// Resultaatpunt (genormaliseerd) → lensgecorrigeerd punt q, of None achter de camera.
    pub fn out_to_q(&self, p: [f64; 2]) -> Option<[f64; 2]> {
        let p1 = [p[0] / self.zoom / self.aspect + self.center[0], p[1] / self.zoom * self.aspect + self.center[1]];
        let q = mulv(&self.hinv, [p1[0], p1[1], 1.0]);
        (q[2] > 1e-6).then(|| [q[0] / q[2], q[1] / q[2]])
    }
    /// Lensgecorrigeerd punt q → resultaatpunt.
    pub fn q_to_out(&self, q: [f64; 2]) -> Option<[f64; 2]> {
        let p = mulv(&self.h, [q[0], q[1], 1.0]);
        (p[2] > 1e-6).then(|| [(p[0] / p[2] - self.center[0]) * self.zoom * self.aspect, (p[1] / p[2] - self.center[1]) * self.zoom / self.aspect])
    }
    /// Lensgecorrigeerd punt → bronpunt (genormaliseerd).
    fn q_to_src(&self, q: [f64; 2]) -> [f64; 2] {
        let r = q[0].hypot(q[1]);
        let f = self.radial(r);
        [q[0] * f, q[1] * f]
    }
    /// Bronpunt → lensgecorrigeerd punt (omgekeerde van `q_to_src`, door herhaald benaderen).
    fn src_to_q(&self, s: [f64; 2]) -> [f64; 2] {
        let mut q = s;
        for _ in 0..8 {
            let f = self.radial(q[0].hypot(q[1])).max(0.1);
            q = [s[0] / f, s[1] / f];
        }
        q
    }
    /// Het plan waaronder een masker gemaakt is (bewaard met `summary`), voor dezelfde foto.
    pub fn from_frame(&self, f: &serde_json::Value, table: Option<[i16; 16]>) -> Option<Plan> {
        let h: Vec<f64> = f["h"].as_array()?.iter().filter_map(|v| v.as_f64()).collect();
        if h.len() != 9 {
            return None;
        }
        let h = [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], h[8]]];
        Some(Plan {
            hinv: inv3(&h)?,
            h,
            zoom: f["zoom"].as_f64().filter(|z| *z > 0.0)?,
            center: [f["center"][0].as_f64()?, f["center"][1].as_f64()?],
            aspect: f["aspect"].as_f64().filter(|z| *z > 0.0)?,
            k: f["k"].as_f64().unwrap_or(self.k),
            table: if f["lens"].as_bool().unwrap_or(self.table.is_some()) { table } else { None },
            ..self.clone()
        })
    }
    /// Zelfde plaatsing (rechtzetten, zoom, lens), los van kleur en vignettering.
    pub fn same_frame(&self, o: &Plan) -> bool {
        let near = |a: f64, b: f64| (a - b).abs() < 1e-7;
        near(self.zoom, o.zoom)
            && near(self.aspect, o.aspect)
            && near(self.k, o.k)
            && self.table == o.table
            && near(self.center[0], o.center[0])
            && near(self.center[1], o.center[1])
            && (0..3).all(|i| (0..3).all(|j| near(self.h[i][j], o.h[i][j])))
    }
    /// Zet een masker dat onder plan `old` getekend is om naar dit plan (zelfde beeldmaat).
    pub fn remap_mask(&self, old: &Plan, m: &[f32], w: usize, h: usize) -> Vec<f32> {
        let r = (w as f64).hypot(h as f64) / 2.0;
        let (cx, cy) = (w as f64 / 2.0, h as f64 / 2.0);
        let mut out = vec![0f32; w * h];
        out.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
            for (x, o) in row.iter_mut().enumerate() {
                let p = [(x as f64 + 0.5 - cx) / r, (y as f64 + 0.5 - cy) / r];
                let Some(q) = self.out_to_src(p).map(|s| old.src_to_q(s)).and_then(|q| old.q_to_out(q)) else { continue };
                let fx = (q[0] * r + cx - 0.5).clamp(0.0, (w - 1) as f64);
                let fy = (q[1] * r + cy - 0.5).clamp(0.0, (h - 1) as f64);
                let (x0, y0) = (fx as usize, fy as usize);
                let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
                let (tx, ty) = ((fx - x0 as f64) as f32, (fy - y0 as f64) as f32);
                let (a, b) = (m[y0 * w + x0] * (1.0 - tx) + m[y0 * w + x1] * tx, m[y1 * w + x0] * (1.0 - tx) + m[y1 * w + x1] * tx);
                *o = a * (1.0 - ty) + b * ty;
            }
        });
        out
    }
    fn out_to_src(&self, p: [f64; 2]) -> Option<[f64; 2]> {
        self.out_to_q(p).map(|q| self.q_to_src(q))
    }
}

fn interp(t: &[i16; 16], r: f64) -> f64 {
    let at = r.clamp(0.0, 1.0) * 15.0;
    let i = (at.floor() as usize).min(14);
    let (a, b) = (f64::from(t[i]), f64::from(t[i + 1]));
    a + (b - a) * (at - i as f64)
}

/// Maakt het plan. `detect` geeft lijnstukken in het lensgecorrigeerde beeld (alleen nodig bij
/// automatisch rechtzetten).
pub fn plan(g: &Geometry, lens: &LensInfo, w: usize, h: usize, detect: &dyn Fn(&Plan) -> Vec<Segment>) -> Plan {
    let mut p = Plan {
        h: I3,
        hinv: I3,
        zoom: 1.0,
        center: [0.0, 0.0],
        aspect: 1.0,
        table: if g.lens_profile { lens.distortion } else { None },
        shading: if g.lens_profile { lens.shading } else { None },
        ca: if g.lens_profile { lens.ca } else { None },
        ca_manual: [f64::from(g.ca_red.clamp(-100.0, 100.0)) / 100.0 * 0.002, f64::from(g.ca_blue.clamp(-100.0, 100.0)) / 100.0 * 0.002],
        k: f64::from(g.distortion.clamp(-100.0, 100.0)) / 100.0 * 0.12,
        vignette: f64::from(g.vignette.clamp(-100.0, 100.0)) / 100.0,
        vig_mid: f64::from(g.vignette_mid.clamp(0.0, 100.0)) / 100.0,
        report: UprightReport::default(),
    };
    let f = focal_n(lens.focal35);
    // 1. automatisch of met hulplijnen rechtzetten
    let mut r_up = I3;
    let mode = g.upright.as_str();
    if mode == "guided" {
        let segs: Vec<Segment> = g
            .guides
            .iter()
            .map(|l| Segment { a: [f64::from(l[0]), f64::from(l[1])], b: [f64::from(l[2]), f64::from(l[3])], len: 1.0 })
            .filter(|s| (s.b[0] - s.a[0]).hypot(s.b[1] - s.a[1]) > 1e-3)
            .collect();
        let verts: Vec<Segment> = segs.iter().copied().filter(|s| s.from_vertical() < 45.0).collect();
        let hors: Vec<Segment> = segs.iter().copied().filter(|s| s.from_vertical() >= 45.0).collect();
        p.report.lines = segs.len();
        if verts.len() >= 2 {
            if let Some(r) = vp_exact(&verts).and_then(|v| upright_vertical(v, f, 60.0)) {
                r_up = r;
            }
        } else if let Some(s) = verts.first() {
            let (mut dx, mut dy) = (s.b[0] - s.a[0], s.b[1] - s.a[1]);
            if dy < 0.0 {
                dx = -dx;
                dy = -dy;
            }
            r_up = rot_axis([0.0, 0.0, 1.0], dx.atan2(dy));
        }
        if hors.len() >= 2 {
            if let Some(r) = vp_exact(&hors).and_then(|v| upright_horizontal(&r_up, v, f, 60.0)) {
                r_up = mul(&r, &r_up);
            }
        } else if verts.is_empty() {
            if let Some(s) = hors.first() {
                let (mut dx, mut dy) = (s.b[0] - s.a[0], s.b[1] - s.a[1]);
                if dx < 0.0 {
                    dx = -dx;
                    dy = -dy;
                }
                r_up = rot_axis([0.0, 0.0, 1.0], (-dy).atan2(dx));
            }
        }
        p.report.applied = segs.len() >= 1;
        p.report.message = match (verts.len(), hors.len()) {
            (0, 0) => "Teken minstens twee lijnen die recht moeten staan.".into(),
            (1, 0) | (0, 1) => "Eén lijn: het beeld is alleen gedraaid. Teken een tweede lijn voor perspectief.".into(),
            _ => format!("{} verticale en {} horizontale hulplijnen gebruikt.", verts.len(), hors.len()),
        };
    } else if mode != "off" && !mode.is_empty() {
        let lens_only = Plan { report: UprightReport::default(), ..p.clone() };
        let segs = detect(&lens_only);
        p.report.lines = segs.len();
        let verts: Vec<Segment> = segs.iter().copied().filter(|s| s.from_vertical() < 30.0).collect();
        let hors: Vec<Segment> = segs.iter().copied().filter(|s| s.from_vertical() > 60.0).collect();
        let mut did_vertical = false;
        if mode == "auto" || mode == "vertical" || mode == "full" {
            let max = if mode == "auto" { 25.0 } else { 40.0 };
            if let Some(r) = vanishing_point(&verts, 1.5).and_then(|v| upright_vertical(v, f, max)) {
                r_up = r;
                did_vertical = true;
            }
        }
        if mode == "full" {
            if let Some(r) = vanishing_point(&hors, 1.5).and_then(|v| upright_horizontal(&r_up, v, f, 35.0)) {
                r_up = mul(&r, &r_up);
            }
        }
        if !did_vertical && (mode == "auto" || mode == "vertical") {
            if let Some(a) = level_roll(&segs) {
                r_up = rot_axis([0.0, 0.0, 1.0], a);
            }
        }
        p.report.applied = did_vertical || r_up != I3;
        p.report.message = if !p.report.applied {
            "Geen bruikbare rechte lijnen gevonden. Probeer het met hulplijnen.".into()
        } else if did_vertical {
            format!("Verticale lijnen rechtgezet ({} lijnen gevonden).", segs.len())
        } else {
            "Alleen waterpas gezet: te weinig verticale lijnen.".into()
        };
    }
    // 2. handmatige perspectiefregelaars
    let rv = rot_axis([1.0, 0.0, 0.0], f64::from(g.vertical.clamp(-100.0, 100.0)) / 100.0 * 25f64.to_radians());
    let rh = rot_axis([0.0, 1.0, 0.0], f64::from(g.horizontal.clamp(-100.0, 100.0)) / 100.0 * 25f64.to_radians());
    let rz = rot_axis([0.0, 0.0, 1.0], f64::from(g.rotate.clamp(-45.0, 45.0)).to_radians());
    let r = mul(&rz, &mul(&rv, &mul(&rh, &r_up)));
    let k = [[f, 0.0, 0.0], [0.0, f, 0.0], [0.0, 0.0, 1.0]];
    let kinv = [[1.0 / f, 0.0, 0.0], [0.0, 1.0 / f, 0.0], [0.0, 0.0, 1.0]];
    p.h = mul(&k, &mul(&r, &kinv));
    p.hinv = mul(&k, &mul(&transpose(&r), &kinv));
    p.aspect = 1.0 + f64::from(g.aspect.clamp(-100.0, 100.0)) / 200.0;
    // 3. midden van het beeld blijft in het midden
    let c = mulv(&p.h, [0.0, 0.0, 1.0]);
    if c[2] > 1e-6 {
        p.center = [c[0] / c[2], c[1] / c[2]];
    }
    // 4. zoom: zonder lege randen (of 1), daarna de schaalregelaar
    let (hw, hh) = (w as f64 / (w as f64).hypot(h as f64), h as f64 / (w as f64).hypot(h as f64));
    if g.auto_crop {
        let inside = |pl: &Plan| {
            let n = 48;
            (0..=n).all(|i| {
                let t = i as f64 / n as f64;
                [[-hw + 2.0 * hw * t, -hh], [-hw + 2.0 * hw * t, hh], [-hw, -hh + 2.0 * hh * t], [hw, -hh + 2.0 * hh * t]].iter().all(|&pt| {
                    pl.out_to_src(pt).is_some_and(|s| s[0].abs() <= hw + 1e-9 && s[1].abs() <= hh + 1e-9)
                })
            })
        };
        let (mut lo, mut hi) = (0.05f64, 20.0f64);
        let mut test = p.clone();
        test.zoom = hi;
        if inside(&test) {
            for _ in 0..50 {
                let mid = (lo * hi).sqrt();
                test.zoom = mid;
                if inside(&test) {
                    hi = mid;
                } else {
                    lo = mid;
                }
            }
            p.zoom = if (hi - 1.0).abs() < 1e-6 { 1.0 } else { hi };
        }
    }
    p.zoom *= f64::from(g.scale.clamp(10.0, 400.0)) / 100.0;
    p
}

/// Bicubisch (Catmull-Rom) bemonsteren; buiten het beeld: None.
#[inline]
fn sample<const C: usize>(src: &[[f32; C]], w: usize, h: usize, x: f64, y: f64) -> Option<[f32; C]> {
    if !(x >= -0.5 && y >= -0.5 && x <= w as f64 - 0.5 && y <= h as f64 - 0.5) {
        return None;
    }
    let xf = x.floor();
    let yf = y.floor();
    let tx = (x - xf) as f32;
    let ty = (y - yf) as f32;
    let wts = |t: f32| {
        let t2 = t * t;
        let t3 = t2 * t;
        [-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1.0, -1.5 * t3 + 2.0 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2]
    };
    let wx = wts(tx);
    let wy = wts(ty);
    let mut o = [0f32; C];
    let (x0, y0) = (xf as isize - 1, yf as isize - 1);
    if x0 >= 0 && y0 >= 0 && (x0 as usize) + 3 < w && (y0 as usize) + 3 < h {
        // geheel binnen het beeld: zonder randcontrole per tap
        let (x0, y0) = (x0 as usize, y0 as usize);
        for (j, wyj) in wy.iter().enumerate() {
            let row = &src[(y0 + j) * w + x0..(y0 + j) * w + x0 + 4];
            let mut acc = [0f32; C];
            for (px, wxi) in row.iter().zip(wx.iter()) {
                for c in 0..C {
                    acc[c] += wxi * px[c];
                }
            }
            for c in 0..C {
                o[c] += wyj * acc[c];
            }
        }
        return Some(o);
    }
    for (j, wyj) in wy.iter().enumerate() {
        let yy = (yf as isize + j as isize - 1).clamp(0, h as isize - 1) as usize;
        let row = &src[yy * w..yy * w + w];
        let mut acc = [0f32; C];
        for (i, wxi) in wx.iter().enumerate() {
            let xx = (xf as isize + i as isize - 1).clamp(0, w as isize - 1) as usize;
            let px = row[xx];
            for c in 0..C {
                acc[c] += wxi * px[c];
            }
        }
        for c in 0..C {
            o[c] += wyj * acc[c];
        }
    }
    Some(o)
}

/// Past het plan toe: zelfde afmetingen; buiten de bron dekking 0. `lin` = vignettering in
/// lineair licht (true) of op gecodeerde waarden.
pub fn apply<const C: usize>(plan: &Plan, src: &[[f32; C]], w: usize, h: usize, stop: &dyn Fn() -> bool) -> Option<(Vec<[f32; C]>, Vec<f32>)> {
    let r = (w as f64).hypot(h as f64) / 2.0;
    let (cx, cy) = (w as f64 / 2.0, h as f64 / 2.0);
    let mut out = vec![[0f32; C]; w * h];
    let mut alpha = vec![0f32; w * h];
    let band = 128;
    for (bi, (ob, ab)) in out.chunks_mut(w * band).zip(alpha.chunks_mut(w * band)).enumerate() {
        if stop() {
            return None;
        }
        ob.par_chunks_mut(w).zip(ab.par_chunks_mut(w)).enumerate().for_each(|(yy, (row, arow))| {
            let y = bi * band + yy;
            for x in 0..w {
                let p = [(x as f64 + 0.5 - cx) / r, (y as f64 + 0.5 - cy) / r];
                let Some(q) = plan.out_to_q(p) else { continue };
                let s = plan.q_to_src(q);
                let Some(mut v) = sample(src, w, h, s[0] * r + cx - 0.5, s[1] * r + cy - 0.5) else { continue };
                if C >= 3 && (plan.ca.is_some() || plan.ca_manual != [0.0, 0.0]) {
                    let rs = s[0].hypot(s[1]);
                    let k = plan.ca_scale(rs);
                    for (c, ch) in [(0usize, 0usize), (1, 2)] {
                        if let Some(o) = sample(src, w, h, s[0] * k[c] * r + cx - 0.5, s[1] * k[c] * r + cy - 0.5) {
                            v[ch] = o[ch];
                        }
                    }
                }
                if plan.shading.is_some() {
                    let g = plan.shading_gain(s[0].hypot(s[1]));
                    for c in v.iter_mut().take(3.min(C)) {
                        *c *= g;
                    }
                }
                if plan.vignette != 0.0 {
                    let rr = q[0].hypot(q[1]);
                    let t = ((rr - plan.vig_mid * 0.8) / (1.0 - plan.vig_mid * 0.8)).clamp(0.0, 1.0);
                    let g = 2f32.powf((plan.vignette * 1.5 * t * t) as f32);
                    for c in v.iter_mut().take(3.min(C)) {
                        *c *= g;
                    }
                }
                row[x] = v;
                arow[x] = 1.0;
            }
        });
    }
    Some((out, alpha))
}

/// Verkleind grijsbeeld (gammagecodeerd) voor de lijnzoeker, door het lensplan heen.
pub fn detection_image<const C: usize>(plan: &Plan, src: &[[f32; C]], w: usize, h: usize, luma: &(dyn Fn(&[f32; C]) -> f32 + Sync)) -> (Vec<f32>, usize, usize) {
    let long = 900usize;
    let s = (long as f64 / w.max(h) as f64).min(1.0);
    let (dw, dh) = (((w as f64 * s).round() as usize).max(8), ((h as f64 * s).round() as usize).max(8));
    let r = (dw as f64).hypot(dh as f64) / 2.0;
    let rs = (w as f64).hypot(h as f64) / 2.0;
    let out: Vec<f32> = (0..dw * dh)
        .into_par_iter()
        .map(|i| {
            let p = [((i % dw) as f64 + 0.5 - dw as f64 / 2.0) / r, ((i / dw) as f64 + 0.5 - dh as f64 / 2.0) / r];
            let sp = plan.q_to_src(p);
            // gemiddelde van een klein blok bronpixels tegen ruis en aliasing
            let (bx, by) = (sp[0] * rs + w as f64 / 2.0, sp[1] * rs + h as f64 / 2.0);
            let half = (0.5 / s).max(0.5);
            let (x0, x1) = ((bx - half).floor().max(0.0) as usize, ((bx + half).ceil() as usize).min(w));
            let (y0, y1) = ((by - half).floor().max(0.0) as usize, ((by + half).ceil() as usize).min(h));
            if x0 >= x1 || y0 >= y1 {
                return 0.0;
            }
            let step = ((x1 - x0).max(y1 - y0) / 4).max(1);
            let (mut acc, mut n) = (0f32, 0f32);
            for yy in (y0..y1).step_by(step) {
                for xx in (x0..x1).step_by(step) {
                    acc += luma(&src[yy * w + xx]);
                    n += 1.0;
                }
            }
            acc / n.max(1.0)
        })
        .collect();
    (out, dw, dh)
}

#[cfg(test)]
mod tests {
    #[test]
    fn scheefstand_meten() {
        // drie balken en twee palen, 3,2 graden gekanteld
        let (w, h) = (600usize, 400usize);
        let a = 3.2f64.to_radians();
        let lum: Vec<f32> = (0..w * h)
            .map(|i| {
                let (x, y) = ((i % w) as f64 - 300.0, (i / w) as f64 - 200.0);
                let (u, v) = (x * a.cos() + y * a.sin(), -x * a.sin() + y * a.cos());
                if (v.abs() < 12.0) || ((v - 90.0).abs() < 9.0) || ((u + 120.0).abs() < 10.0) || ((u - 150.0).abs() < 10.0) { 0.8 } else { 0.2 }
            })
            .collect();
        let (t, steun, _) = tilt(&lum, w, h).unwrap();
        assert!((t - 3.2).abs() < 0.2, "{t}");
        assert!(steun > 0.7, "{steun}");
        assert!(tilt(&vec![0.5; w * h], w, h).is_none());
    }

    #[test]
    fn lichtafval_uit_tabel() {
        let t = [0, 160, 640, 1376, 2304, 3328, 4448, 5568, 6720, 7840, 8928, 9952, 10880, 11744, 12512, 13280];
        let lens = LensInfo { shading: Some(t), ..Default::default() };
        let p = plan(&Geometry::default(), &lens, 300, 200, &|_| Vec::new());
        assert!((p.shading_gain(0.0) - 1.0).abs() < 1e-4);
        let g = p.shading_gain(1.0);
        assert!(g > 1.9 && g < 2.2, "hoek ongeveer één stop lichter: {g}");
        let src = vec![[0.25f32, 0.25, 0.25]; 300 * 200];
        let (out, _) = apply(&p, &src, 300, 200, &|| false).unwrap();
        assert!(out[0][0] > out[100 * 300 + 150][0] * 1.5);
    }

    use super::*;

    /// Tekent een "gebouw" met verticale lijnen die naar boven toe samenkomen (camera omhoog gekanteld).
    fn keystone(w: usize, h: usize, tilt_deg: f64) -> Vec<[f32; 1]> {
        let f = focal_n(Some(28.0));
        let r = (w as f64).hypot(h as f64) / 2.0;
        // vanuit de gekantelde camera: wat zie je bij pixel (x, y)? kijkstraal draaien en de wand raken
        let rot = rot_axis([1.0, 0.0, 0.0], tilt_deg.to_radians());
        let mut img = vec![[0.2f32]; w * h];
        for y in 0..h {
            for x in 0..w {
                let q = [(x as f64 + 0.5 - w as f64 / 2.0) / r, (y as f64 + 0.5 - h as f64 / 2.0) / r];
                let d = mulv(&rot, [q[0] / f, q[1] / f, 1.0]);
                if d[2] <= 0.0 {
                    continue;
                }
                let wx = d[0] / d[2];
                // verticale stroken op de wand
                if (wx * 12.0).rem_euclid(1.0) < 0.08 {
                    img[y * w + x] = [0.9];
                }
            }
        }
        img
    }

    fn vertical_spread(segs: &[Segment]) -> f64 {
        // alleen de echte (lange) lijnen; korte brokjes aan de rand van een streep tellen niet
        let v: Vec<f64> = segs.iter().filter(|s| s.from_vertical() < 30.0 && s.len > 0.3).map(|s| s.from_vertical()).collect();
        v.iter().copied().fold(0.0, f64::max)
    }

    #[test]
    fn automatisch_rechtzetten_maakt_verticalen_recht() {
        let (w, h) = (600, 400);
        let img = keystone(w, h, 12.0);
        let lens = LensInfo { distortion: None, focal35: Some(28.0), ..Default::default() };
        let luma = |p: &[f32; 1]| p[0];
        let det = |pl: &Plan| {
            let (l, dw, dh) = detection_image(pl, &img, w, h, &luma);
            detect_segments(&l, dw, dh)
        };
        let before = det(&plan(&Geometry::default(), &lens, w, h, &det));
        assert!(vertical_spread(&before) > 4.0, "lijnen lopen eerst schuin");
        let g = Geometry { upright: "vertical".into(), ..Default::default() };
        let pl = plan(&g, &lens, w, h, &det);
        assert!(pl.report.applied, "{}", pl.report.message);
        let (out, alpha) = apply(&pl, &img, w, h, &|| false).expect("klaar");
        assert!(alpha.iter().all(|a| *a > 0.0), "geen lege randen");
        let (l, dw, dh) = detection_image(&plan(&Geometry { lens_profile: false, ..Default::default() }, &lens, w, h, &|_| Vec::new()), &out, w, h, &luma);
        let segs = detect_segments(&l, dw, dh);
        assert!(segs.iter().filter(|s| s.from_vertical() < 30.0).count() >= 4);
        assert!(vertical_spread(&segs) < 1.0, "na rechtzetten staan de lijnen recht ({:.2}°)", vertical_spread(&segs));
    }

    #[test]
    fn hulplijnen_zetten_recht() {
        let lens = LensInfo { distortion: None, focal35: Some(24.0), ..Default::default() };
        // twee lijnen die naar boven samenkomen
        let g = Geometry { upright: "guided".into(), guides: vec![[-0.4, 0.3, -0.35, -0.3], [0.4, 0.3, 0.35, -0.3]], ..Default::default() };
        let p = plan(&g, &lens, 300, 200, &|_| Vec::new());
        let a = p.q_to_out([-0.4, 0.3]).unwrap();
        let b = p.q_to_out([-0.35, -0.3]).unwrap();
        assert!((a[0] - b[0]).abs() < 1e-6, "linker hulplijn staat recht: {a:?} {b:?}");
        let c = p.q_to_out([0.4, 0.3]).unwrap();
        let d = p.q_to_out([0.35, -0.3]).unwrap();
        assert!((c[0] - d[0]).abs() < 1e-6, "rechter ook");
    }

    #[test]
    fn tonvorm_tabel_trekt_randen_naar_buiten() {
        // negatieve tabel = tonvormige lens: aan de rand ligt de bron dichter bij het midden
        let t = [0, -20, -40, -60, -80, -100, -120, -140, -160, -180, -200, -220, -240, -260, -280, -300];
        let lens = LensInfo { distortion: Some(t), focal35: None, ..Default::default() };
        let p = plan(&Geometry { auto_crop: false, ..Default::default() }, &lens, 300, 200, &|_| Vec::new());
        let s = p.q_to_src([0.9, 0.0]);
        assert!(s[0] < 0.9);
        assert!(!p.is_identity());
        let id = plan(&Geometry { lens_profile: false, ..Default::default() }, &lens, 300, 200, &|_| Vec::new());
        assert!(id.is_identity());
    }

    #[test]
    fn masker_schuift_mee_met_rechtzetten() {
        let (w, h) = (300, 200);
        let mk = |rotate: f32, scale: f32| plan(&Geometry { rotate, scale, lens_profile: false, ..Default::default() }, &LensInfo::default(), w, h, &|_| vec![]);
        let (a, b) = (mk(0.0, 100.0), mk(8.0, 130.0));
        // een vlek in de bron, getekend onder plan a, moet onder plan b op de plaats van de foto liggen
        let img: Vec<[f32; 1]> = (0..w * h).map(|i| { let (x, y) = ((i % w) as f32 - 200.0, (i / w) as f32 - 70.0); [(1.0 - (x * x + y * y).sqrt() / 25.0).clamp(0.0, 1.0)] }).collect();
        let flat: Vec<f32> = img.iter().map(|v| v[0]).collect();
        let want = apply(&b, &img, w, h, &|| false).unwrap().0;
        let old = b.from_frame(&a.summary(), None).unwrap();
        assert!(!old.same_frame(&b) && old.same_frame(&a));
        let got = b.remap_mask(&old, &flat, w, h);
        let err = got.iter().zip(&want).map(|(g, w)| (g - w[0]).abs()).fold(0.0, f32::max);
        assert!(err < 0.1, "grootste verschil {err}");
    }
}

/// Een gewone foto (pixellaag) die rechtgezet wordt: in het geheugen gehouden zolang het venster open is.
pub struct GeoBase {
    pub w: usize,
    pub h: usize,
    pub px: Vec<[f32; 4]>,
    pub lens: LensInfo,
    proxy: std::sync::Mutex<Option<std::sync::Arc<(usize, Vec<[f32; 4]>, usize, usize)>>>,
    detect: std::sync::OnceLock<(Vec<[f32; 4]>, usize, usize)>,
}

impl GeoBase {
    pub fn new(px: Vec<[f32; 4]>, w: usize, h: usize, lens: LensInfo) -> GeoBase {
        GeoBase { w, h, px, lens, proxy: std::sync::Mutex::new(None), detect: std::sync::OnceLock::new() }
    }

    pub fn plan(&self, g: &Geometry) -> Plan {
        let detect = |pl: &Plan| {
            let d = self.detect.get_or_init(|| crate::raw::downscale(&self.px, self.w, self.h, 1800));
            // waarden zijn al gecodeerd (gamma): rechtstreeks als grijs gebruiken
            let luma = |p: &[f32; 4]| (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]).clamp(0.0, 1.0);
            let (l, dw, dh) = detection_image(pl, &d.0, d.1, d.2, &luma);
            detect_segments(&l, dw, dh)
        };
        plan(g, &self.lens, self.w, self.h, &detect)
    }

    /// Rechtgezet beeld (verkleind als `max_long` gegeven is); dekking = bron × bedekking.
    pub fn render(&self, g: &Geometry, max_long: Option<usize>, stop: &dyn Fn() -> bool) -> Option<(usize, usize, Vec<[f32; 4]>, Plan)> {
        let pl = self.plan(g);
        let small;
        let (src, w, h): (&[[f32; 4]], usize, usize) = match max_long {
            Some(m) if self.w.max(self.h) > m => {
                let cached = self.proxy.lock().ok().and_then(|p| p.as_ref().filter(|p| p.0 == m).cloned());
                small = match cached {
                    Some(p) => p,
                    None => {
                        let (px, w, h) = crate::raw::downscale(&self.px, self.w, self.h, m);
                        let p = std::sync::Arc::new((m, px, w, h));
                        if let Ok(mut slot) = self.proxy.lock() {
                            *slot = Some(p.clone());
                        }
                        p
                    }
                };
                (&small.1, small.2, small.3)
            }
            _ => (&self.px, self.w, self.h),
        };
        if pl.is_identity() {
            return Some((w, h, src.to_vec(), pl));
        }
        let (mut out, alpha) = apply(&pl, src, w, h, stop)?;
        out.par_iter_mut().zip(alpha.par_iter()).for_each(|(p, a)| p[3] *= a);
        Some((w, h, out, pl))
    }
}
