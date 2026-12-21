//! Inhoudbewust schalen (seam carving, Avidan & Shamir 2007). De naden worden op een verkleinde
//! werkkopie gezocht; daaruit volgt per uitvoerkolom de bronkolom, die op volle resolutie
//! vloeiend (bilineair) wordt toegepast. Een beschermmasker houdt naden weg uit een gebied.

const WORK: f32 = 700.0;

/// Verandert de breedte van `px` (w×h) naar `nw`; `mask` (0..1, 1 = beschermen) gaat mee.
fn carve_width(px: &[[f32; 4]], mask: Option<&[f32]>, w: usize, h: usize, nw: usize) -> (Vec<[f32; 4]>, Option<Vec<f32>>) {
    if nw == w {
        return (px.to_vec(), mask.map(|m| m.to_vec()));
    }
    let s = (WORK / w.max(h) as f32).min(1.0);
    let ww = ((w as f32 * s).round() as usize).max(2);
    let hw = ((h as f32 * s).round() as usize).max(2);
    // werkkopie: helderheid (met alfa) en bescherming, gemiddeld per blok
    let mut lum = vec![0f32; ww * hw];
    let mut prot = vec![0f32; ww * hw];
    for yw in 0..hw {
        let y0 = yw * h / hw;
        let y1 = ((yw + 1) * h / hw).max(y0 + 1);
        for xw in 0..ww {
            let x0 = xw * w / ww;
            let x1 = ((xw + 1) * w / ww).max(x0 + 1);
            let (mut l, mut p, mut n) = (0f32, 0f32, 0f32);
            for y in y0..y1 {
                for x in x0..x1 {
                    let c = px[y * w + x];
                    l += (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) * c[3].clamp(0.0, 1.0) + c[3];
                    if let Some(m) = mask {
                        p += m[y * w + x];
                    }
                    n += 1.0;
                }
            }
            lum[yw * ww + xw] = l / n;
            prot[yw * ww + xw] = p / n;
        }
    }
    let mut energy = vec![0f32; ww * hw];
    for y in 0..hw {
        for x in 0..ww {
            let l = |xx: usize, yy: usize| lum[yy * ww + xx];
            let dx = l((x + 1).min(ww - 1), y) - l(x.saturating_sub(1), y);
            let dy = l(x, (y + 1).min(hw - 1)) - l(x, y.saturating_sub(1));
            energy[y * ww + x] = dx.abs() + dy.abs() + prot[y * ww + x] * 1000.0;
        }
    }
    let nww = ((ww as f64 * nw as f64 / w as f64).round() as usize).max(1);
    let k = ww.abs_diff(nww).min(ww - 1);
    // naden weghalen op een kopie; per rij de overgebleven bronkolommen bijhouden
    let mut idx: Vec<Vec<u32>> = (0..hw).map(|_| (0..ww as u32).collect()).collect();
    let mut en: Vec<Vec<f32>> = (0..hw).map(|y| energy[y * ww..(y + 1) * ww].to_vec()).collect();
    let mut removed: Vec<Vec<u32>> = vec![Vec::new(); hw];
    let mut cost = vec![0f32; ww * hw];
    let mut cw = ww;
    for _ in 0..k {
        for x in 0..cw {
            cost[x] = en[0][x];
        }
        for y in 1..hw {
            for x in 0..cw {
                let a = cost[(y - 1) * ww + x.saturating_sub(1)];
                let b = cost[(y - 1) * ww + x];
                let c = cost[(y - 1) * ww + (x + 1).min(cw - 1)];
                cost[y * ww + x] = en[y][x] + a.min(b).min(c);
            }
        }
        let mut x = (0..cw).min_by(|&a, &b| cost[(hw - 1) * ww + a].total_cmp(&cost[(hw - 1) * ww + b])).unwrap_or(0);
        for y in (0..hw).rev() {
            removed[y].push(idx[y][x]);
            // de energie van het weggehaalde punt naar de buren, zodat naden niet op elkaar stapelen
            let e = en[y][x];
            if x > 0 {
                en[y][x - 1] += e * 0.5;
            }
            if x + 1 < cw {
                en[y][x + 1] += e * 0.5;
            }
            idx[y].remove(x);
            en[y].remove(x);
            if y > 0 {
                let mut best = x;
                for cand in [x.saturating_sub(1), x, (x + 1).min(cw - 1)] {
                    if cost[(y - 1) * ww + cand] < cost[(y - 1) * ww + best] {
                        best = cand;
                    }
                }
                x = best;
            }
        }
        cw -= 1;
    }
    // per werkrij: bronkolom (werkcoördinaten) voor elke uitvoerkolom
    let map: Vec<Vec<f32>> = if nww < ww {
        idx.iter().map(|r| r.iter().map(|&c| c as f32).collect()).collect()
    } else {
        removed
            .iter()
            .map(|rem| {
                let mut set = vec![false; ww];
                for &c in rem {
                    set[c as usize] = true;
                }
                let mut o = Vec::with_capacity(nww);
                for c in 0..ww {
                    o.push(c as f32);
                    if set[c] {
                        o.push((c as f32 + 0.5).min(ww as f32 - 1.0));
                    }
                }
                o
            })
            .collect()
    };
    let mw = map[0].len();
    let fx = (ww as f32) / (w as f32);
    let fy = (hw as f32) / (h as f32);
    let mut out = vec![[0f32; 4]; nw * h];
    let mut mout = mask.map(|_| vec![0f32; nw * h]);
    for y in 0..h {
        let yw = ((y as f32 + 0.5) * fy - 0.5).clamp(0.0, (hw - 1) as f32);
        let y0 = yw.floor() as usize;
        let y1 = (y0 + 1).min(hw - 1);
        let ty = yw - y0 as f32;
        for x in 0..nw {
            let xm = ((x as f32 + 0.5) * mw as f32 / nw as f32 - 0.5).clamp(0.0, (mw - 1) as f32);
            let x0 = xm.floor() as usize;
            let x1 = (x0 + 1).min(mw - 1);
            let tx = xm - x0 as f32;
            let at = |r: &Vec<f32>| r[x0] * (1.0 - tx) + r[x1] * tx;
            let sw = at(&map[y0]) * (1.0 - ty) + at(&map[y1]) * ty;
            let sx = ((sw + 0.5) / fx - 0.5).clamp(0.0, (w - 1) as f32);
            let a = sx.floor() as usize;
            let b = (a + 1).min(w - 1);
            let t = sx - a as f32;
            let (pa, pb) = (px[y * w + a], px[y * w + b]);
            out[y * nw + x] = [0, 1, 2, 3].map(|c| pa[c] * (1.0 - t) + pb[c] * t);
            if let (Some(mo), Some(m)) = (mout.as_mut(), mask) {
                mo[y * nw + x] = m[y * w + a] * (1.0 - t) + m[y * w + b] * t;
            }
        }
    }
    (out, mout)
}

fn transpose<T: Copy>(v: &[T], w: usize, h: usize) -> Vec<T> {
    let mut o = Vec::with_capacity(v.len());
    for x in 0..w {
        for y in 0..h {
            o.push(v[y * w + x]);
        }
    }
    o
}

/// Inhoudbewust schalen naar nw×nh (eerst de breedte, dan de hoogte).
pub fn content_aware_scale(px: &[[f32; 4]], mask: Option<&[f32]>, w: usize, h: usize, nw: usize, nh: usize) -> Vec<[f32; 4]> {
    let (a, m) = carve_width(px, mask, w, h, nw);
    if nh == h {
        return a;
    }
    let at = transpose(&a, nw, h);
    let mt = m.map(|m| transpose(&m, nw, h));
    let (b, _) = carve_width(&at, mt.as_deref(), h, nw, nh);
    transpose(&b, nh, nw)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn beschermd_blijft_heel() {
        // 200×60: effen grijs met links een rood blok (beschermd) en rechts een blauw blok
        let (w, h) = (200, 60);
        let mut px = vec![[0.5f32, 0.5, 0.5, 1.0]; w * h];
        let mut mask = vec![0f32; w * h];
        for y in 20..40 {
            for x in 20..50 {
                px[y * w + x] = [1.0, 0.0, 0.0, 1.0];
                mask[y * w + x] = 1.0;
            }
            for x in 150..180 {
                px[y * w + x] = [0.0, 0.0, 1.0, 1.0];
            }
        }
        let o = content_aware_scale(&px, Some(&mask), w, h, 140, h);
        assert_eq!(o.len(), 140 * h);
        let red = (0..140).filter(|&x| o[30 * 140 + x][0] > 0.9).count();
        let blue = (0..140).filter(|&x| o[30 * 140 + x][2] > 0.9).count();
        // de blokken blijven (bijna) even breed, het effen grijs gaf de breedte af
        assert!((28..=32).contains(&red), "rood {red}");
        assert!((24..=34).contains(&blue), "blauw {blue}");
        let g = content_aware_scale(&px, None, w, h, 260, 80);
        assert_eq!(g.len(), 260 * 80);
    }
}
