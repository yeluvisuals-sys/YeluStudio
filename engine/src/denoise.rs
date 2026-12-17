//! "Ruis verwijderen" in één schuifregelaar (RAW-ontwikkelen). Meet eerst hoeveel ruis de foto
//! heeft (Immerkær, 1996) en stemt de sterkte daarop af, zodat dezelfde stand bij ISO 100 en bij
//! ISO 12 800 zinvol is. Het gladmaken zelf is een randbewarend geleid filter (He, Sun & Tang,
//! 2010) op de helderheid, en een sterker filter op de kleur, geleid door de opgeschoonde
//! helderheid zodat kleuren niet over randen lopen. Eigen implementatie.

use rayon::prelude::*;

/// Gemiddelde over een (2r+1)² venster, aan de randen over de pixels die er zijn.
fn box_mean(src: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    let mut tmp = vec![0.0f32; w * h];
    // horizontaal
    for y in 0..h {
        let row = &src[y * w..(y + 1) * w];
        let out = &mut tmp[y * w..(y + 1) * w];
        let mut acc = 0.0f32;
        let mut n = 0usize;
        for x in 0..=r.min(w - 1) {
            acc += row[x];
            n += 1;
        }
        for x in 0..w {
            out[x] = acc / n as f32;
            if x + r + 1 < w {
                acc += row[x + r + 1];
                n += 1;
            }
            if x >= r {
                acc -= row[x - r];
                n -= 1;
            }
        }
    }
    // verticaal, rij per rij met een lopende som per kolom
    let mut out = vec![0.0f32; w * h];
    let mut acc = vec![0.0f32; w];
    let mut n = 0usize;
    for y in 0..=r.min(h - 1) {
        for x in 0..w {
            acc[x] += tmp[y * w + x];
        }
        n += 1;
    }
    for y in 0..h {
        let inv = 1.0 / n as f32;
        for x in 0..w {
            out[y * w + x] = acc[x] * inv;
        }
        if y + r + 1 < h {
            let a = (y + r + 1) * w;
            for x in 0..w {
                acc[x] += tmp[a + x];
            }
            n += 1;
        }
        if y >= r {
            let a = (y - r) * w;
            for x in 0..w {
                acc[x] -= tmp[a + x];
            }
            n -= 1;
        }
    }
    out
}

/// Geleid filter: `p` gladmaken, geleid door `g`.
fn guided(g: &[f32], p: &[f32], w: usize, h: usize, r: usize, eps: f32) -> Vec<f32> {
    let n = g.len();
    let mg = box_mean(g, w, h, r);
    let mp = box_mean(p, w, h, r);
    let gp: Vec<f32> = (0..n).map(|i| g[i] * p[i]).collect();
    let gg: Vec<f32> = (0..n).map(|i| g[i] * g[i]).collect();
    let mgp = box_mean(&gp, w, h, r);
    let mgg = box_mean(&gg, w, h, r);
    let mut a = vec![0.0f32; n];
    let mut b = vec![0.0f32; n];
    for i in 0..n {
        let var = (mgg[i] - mg[i] * mg[i]).max(0.0);
        let cov = mgp[i] - mg[i] * mp[i];
        a[i] = cov / (var + eps);
        b[i] = mp[i] - a[i] * mg[i];
    }
    let ma = box_mean(&a, w, h, r);
    let mb = box_mean(&b, w, h, r);
    (0..n).map(|i| ma[i] * g[i] + mb[i]).collect()
}

/// Ruisniveau (standaardafwijking) van een vlak, uit de absolute Laplace-respons.
fn noise_sigma(v: &[f32], w: usize, h: usize) -> f32 {
    if w < 3 || h < 3 {
        return 0.0;
    }
    let step = (h / 400).max(1);
    let mut sum = 0.0f64;
    let mut cnt = 0usize;
    let mut y = 1;
    while y < h - 1 {
        for x in 1..w - 1 {
            let c = |dx: isize, dy: isize| v[((y as isize + dy) as usize) * w + (x as isize + dx) as usize];
            let l = c(-1, -1) - 2.0 * c(0, -1) + c(1, -1) - 2.0 * c(-1, 0) + 4.0 * c(0, 0) - 2.0 * c(1, 0) + c(-1, 1) - 2.0 * c(0, 1) + c(1, 1);
            sum += f64::from(l.abs());
            cnt += 1;
        }
        y += step;
    }
    ((std::f64::consts::PI / 2.0).sqrt() / 6.0 * sum / cnt.max(1) as f64) as f32
}

fn planes(px: &[[f32; 4]]) -> (Vec<f32>, Vec<f32>, Vec<f32>) {
    let y: Vec<f32> = px.iter().map(|p| 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]).collect();
    let cb = px.iter().zip(&y).map(|(p, l)| p[2] - l).collect();
    let cr = px.iter().zip(&y).map(|(p, l)| p[0] - l).collect();
    (y, cb, cr)
}

/// Ruis verwijderen, `amount` 0…100. Werkt in stroken (parallel); alfa blijft.
pub fn denoise(px: &mut [[f32; 4]], w: usize, h: usize, amount: f32, stop: &dyn Fn() -> bool) {
    let t = (amount / 100.0).clamp(0.0, 1.0);
    if t <= 0.0 || w < 3 || h < 3 {
        return;
    }
    // ruisniveau van de hele foto
    let (sy, scb, scr) = {
        let (y, cb, cr) = planes(px);
        (noise_sigma(&y, w, h), noise_sigma(&cb, w, h), noise_sigma(&cr, w, h))
    };
    let sc = scb.max(scr);
    let r_l = 2 + (3.0 * t).round() as usize;
    let r_c = 3 + (8.0 * t).round() as usize;
    let eps_l = (sy * (0.6 + 3.0 * t)).powi(2).max(1e-7);
    let eps_c = (sc * (1.0 + 5.0 * t) + 0.01 * t).powi(2).max(1e-7);
    let mix_l = (0.4 + 0.9 * t).min(1.0);
    let mix_c = (0.6 + 0.6 * t).min(1.0);
    let pad = 2 * (r_l.max(r_c)) + 4;
    const STRIP: usize = 512;
    let strips: Vec<(usize, usize)> = (0..h).step_by(STRIP).map(|y| (y, (y + STRIP).min(h))).collect();
    let src: &[[f32; 4]] = px;
    // in groepen zo groot als het aantal rekenkernen, met tussendoor de vraag of er geannuleerd is
    let group = rayon::current_num_threads().max(1);
    let mut results: Vec<Option<Vec<[f32; 3]>>> = Vec::with_capacity(strips.len());
    for chunk in strips.chunks(group) {
        if stop() {
            return;
        }
        let part: Vec<Option<Vec<[f32; 3]>>> = chunk.par_iter().map(|&(y0, y1)| {
            let a0 = y0.saturating_sub(pad);
            let a1 = (y1 + pad).min(h);
            let sh = a1 - a0;
            let part = &src[a0 * w..a1 * w];
            let (y, cb, cr) = planes(part);
            let yd = guided(&y, &y, w, sh, r_l, eps_l);
            let yn: Vec<f32> = y.iter().zip(&yd).map(|(a, b)| a + (b - a) * mix_l).collect();
            let cbd = guided(&yn, &cb, w, sh, r_c, eps_c);
            let crd = guided(&yn, &cr, w, sh, r_c, eps_c);
            let mut out = Vec::with_capacity((y1 - y0) * w);
            for i in (y0 - a0) * w..(y1 - a0) * w {
                let l = yn[i];
                let b = cb[i] + (cbd[i] - cb[i]) * mix_c + l;
                let r = cr[i] + (crd[i] - cr[i]) * mix_c + l;
                let g = (l - 0.299 * r - 0.114 * b) / 0.587;
                out.push([r, g, b]);
            }
            Some(out)
        }).collect();
        results.extend(part);
    }
    for (&(y0, _), res) in strips.iter().zip(results) {
        let Some(rgb) = res else { return };
        for (p, c) in px[y0 * w..].iter_mut().zip(rgb) {
            p[0] = c[0];
            p[1] = c[1];
            p[2] = c[2];
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn noisy(w: usize, h: usize, amp: f32) -> Vec<[f32; 4]> {
        let mut seed = 7u32;
        let mut rnd = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed >> 8) as f32 / 16_777_216.0 - 0.5
        };
        (0..w * h)
            .map(|i| {
                // links donker, rechts licht: een rand die moet blijven
                let base = if i % w < w / 2 { 0.25 } else { 0.75 };
                [base + rnd() * amp, base + rnd() * amp, base + rnd() * amp, 1.0]
            })
            .collect()
    }
    fn sd(px: &[[f32; 4]], w: usize, x0: usize, x1: usize) -> f32 {
        let v: Vec<f32> = px.iter().enumerate().filter(|(i, _)| (x0..x1).contains(&(i % w))).map(|(_, p)| p[1]).collect();
        let m = v.iter().sum::<f32>() / v.len() as f32;
        (v.iter().map(|x| (x - m).powi(2)).sum::<f32>() / v.len() as f32).sqrt()
    }

    #[test]
    fn ruis_wordt_veel_kleiner_en_de_rand_blijft() {
        let (w, h) = (96, 1300);
        let src = noisy(w, h, 0.25);
        let mut a = src.clone();
        denoise(&mut a, w, h, 60.0, &|| false);
        let before = sd(&src, w, 5, 40);
        let after = sd(&a, w, 5, 40);
        assert!(after < before * 0.35, "ruis {before} -> {after}");
        // de rand tussen donker en licht blijft scherp
        let row = 600 * w;
        assert!(a[row + w / 2 - 3][1] < 0.35 && a[row + w / 2 + 2][1] > 0.65, "{:?} {:?}", a[row + w / 2 - 3], a[row + w / 2 + 2]);
        // geen naad tussen de stroken (rij 512)
        let strip_sd = |y: usize| sd(&a[y * w..(y + 6) * w], w, 5, 40);
        assert!(strip_sd(509) < strip_sd(200) * 2.0 + 1e-3);
        assert!(a.iter().all(|p| p[3] == 1.0));
    }

    #[test]
    fn nul_verandert_niets() {
        let src = noisy(20, 20, 0.2);
        let mut a = src.clone();
        denoise(&mut a, 20, 20, 0.0, &|| false);
        assert_eq!(a, src);
    }
}

#[cfg(test)]
mod bench {
    #[test]
    #[ignore]
    fn snelheid_33mp() {
        let (w, h) = (7008, 4672);
        let mut px = vec![[0.5f32, 0.4, 0.3, 1.0]; w * h];
        for (i, p) in px.iter_mut().enumerate() {
            p[1] += ((i * 2654435761usize) % 1000) as f32 / 10000.0;
        }
        let t = std::time::Instant::now();
        super::denoise(&mut px, w, h, 50.0, &|| false);
        eprintln!("33 MP: {:?}", t.elapsed());
    }
}
