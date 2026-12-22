// End-to-end test fase 6: lucht vervangen (AI, lokaal).
// Gebruik: YELU_MODELS_DIR=<map met modellen> xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-sky6.mjs <foto met lucht> [foto zonder lucht]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, compositePixel, tmp } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto met lucht mee');
const noSky = process.argv[3] ? path.resolve(process.argv[3]) : null;
if (!process.env.YELU_MODELS_DIR) throw new Error('zet YELU_MODELS_DIR naar een map met de modellen');

// een eigen testlucht: diepblauw naar oranje aan de horizon, met wat wolken
const skyFile = path.join(tmp, 'testlucht.jpg');
execFileSync('python3', ['-c', `
import sys, random
from PIL import Image, ImageDraw, ImageFilter
W, H = 3000, 1500
im = Image.new('RGB', (W, H))
px = im.load()
for y in range(H):
    t = y / (H - 1)
    c = (int(20 + 220 * t ** 2), int(60 + 110 * t), int(170 - 60 * t))
    for x in range(W):
        px[x, y] = c
d = ImageDraw.Draw(im)
random.seed(4)
for _ in range(40):
    x, y, r = random.randint(0, W), random.randint(0, H // 2), random.randint(40, 160)
    d.ellipse((x - r * 2, y - r, x + r * 2, y + r), fill=(235, 235, 240))
im = im.filter(ImageFilter.GaussianBlur(6))
im.save(sys.argv[1], quality=92)
`, skyFile]);

let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const last = () => ev(() => { const e = window.__yelu.activeDoc().history.entries; return e[e.length - 1].label; });
const waitLabel = (l, timeout = 300000) => win.waitForFunction((l) => { const e = window.__yelu.activeDoc().history.entries; return e[e.length - 1].label === l && !window.__yelu.ui().task; }, l, { timeout });
const layerNames = () => ev(() => { const out = []; const walk = (ls) => ls.forEach((l) => { out.push(l.name); if (l.children) walk(l.children); }); walk(window.__yelu.activeDoc().state.layers); return out; });
const open = async (p) => {
  const n = (await ev(() => window.__yelu.ui().docs.length)) + 1;
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), p);
  await win.waitForFunction((n) => window.__yelu.ui().docs.length === n, n, { timeout: 120000 });
  await waitIdle(win);
};

try {
  await app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
  }, skyFile);
  await open(photo);
  const W = await ev(() => window.__yelu.activeDoc().state.width);
  const H = await ev(() => window.__yelu.activeDoc().state.height);
  const top = [W * 0.5, H * 0.05], bottom = [W * 0.5, H * 0.92];
  const t0 = await compositePixel(win, ...top), b0 = await compositePixel(win, ...bottom);

  const t = Date.now();
  await ev(() => window.__yelu.run('edit.replaceSky'));
  await win.locator('button:has-text("Eigen foto kiezen")').click();
  await waitLabel('Lucht vervangen');
  console.log(`     lucht vervangen: ${Date.now() - t} ms`);
  const names = await layerNames();
  ok(names.includes('Lucht vervangen') && names.some((n) => n.startsWith('Lucht: ')) && names.includes('Voorgrond in luchtkleur'), `groep met lucht en voorgrondlaag (${names.join(', ')})`);
  const t1 = await compositePixel(win, ...top), b1 = await compositePixel(win, ...bottom);
  // de testlucht heeft wolken: minstens één punt bovenaan moet duidelijk blauw zijn
  let blue = 0;
  for (let i = 1; i <= 9; i++) {
    const p = await compositePixel(win, W * (i / 10), H * 0.03);
    blue = Math.max(blue, p[2] - p[0]);
  }
  ok(blue > 0.2, `boven: nieuwe blauwe lucht (blauw − rood tot ${blue.toFixed(2)}, was ${(t0[2] - t0[0]).toFixed(2)})`);
  const db = Math.abs(b1[0] - b0[0]) + Math.abs(b1[1] - b0[1]) + Math.abs(b1[2] - b0[2]);
  ok(db < 0.25, `onderaan blijft de foto (licht bijgekleurd, verschil ${db.toFixed(3)})`);
  ok(await ev(() => window.__yelu.activeDoc().activeLayer?.smart != null && window.__yelu.activeDoc().activeLayer?.mask != null), 'lucht is een slim object met laagmasker');
  await shot(win, 'sky6-01-vervangen');
  await ev(() => window.__yelu.run('edit.undo'));
  await waitIdle(win);
  const t2 = await compositePixel(win, ...top);
  ok(Math.abs(t2[2] - t0[2]) < 0.01, 'één keer ongedaan maken zet de oude lucht terug');
  // ingebouwde lucht (fase 8)
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  await ev(() => window.__yelu.run('edit.replaceSky'));
  ok((await win.locator('.sky-preset').count()) >= 6, 'ingebouwde luchten getoond');
  await win.locator('.sky-preset:has-text("Blauw met stapelwolken")').click();
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 300000 });
  await waitIdle(win);
  let blue2 = 0;
  for (let i = 1; i <= 9; i++) {
    const p = await compositePixel(win, W * (i / 10), H * 0.03);
    blue2 = Math.max(blue2, p[2] - p[0]);
  }
  ok(blue2 > 0.2, `ingebouwde lucht is blauw (${blue2.toFixed(2)})`);
  await shot(win, 'sky8-ingebouwd');
  // weerspiegeling in water
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  await ev(() => window.__yelu.run('filter.reflection'));
  await win.locator('button.primary:has-text("Toepassen")').click();
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 300000 });
  await waitIdle(win);
  ok((await layerNames()).includes('Weerspiegeling'), 'laag Weerspiegeling gemaakt');
  const refl = await compositePixel(win, W * 0.5, H * 0.97);
  ok(refl[2] - refl[0] > 0.05, `de nieuwe blauwe lucht spiegelt mee onderaan (${refl.slice(0, 3).map((v) => v.toFixed(2))})`);
  await shot(win, 'sky8-weerspiegeling');

  if (noSky) {
    await open(noSky);
    const before = (await layerNames()).length;
    await ev(() => window.__yelu.run('edit.replaceSky'));
    await win.locator('button:has-text("Eigen foto kiezen")').click();
    await win.waitForFunction(() => !window.__yelu.ui().task && [...document.querySelectorAll('.toasts *')].some((e) => /geen lucht/.test(e.textContent)), null, { timeout: 120000 }).catch(() => {});
    const toastText = await win.locator('.toasts').textContent().catch(() => '');
    ok(/geen lucht/.test(toastText ?? ''), 'foto zonder lucht: duidelijke melding');
    ok((await layerNames()).length === before, 'foto zonder lucht: geen lagen bijgemaakt');
  }
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'sky6-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
