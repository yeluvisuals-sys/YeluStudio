// End-to-end test fase 6: ruis verminderen met AI (SCUNet, meegeleverd, lokaal).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-denoise6.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, compositePixel, tmp } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
const noisy = path.join(tmp, 'ruis.png');
execFileSync('python3', ['-c', `
import sys, random
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
im.thumbnail((600, 600), Image.LANCZOS)
random.seed(1)
px = im.load()
for y in range(im.height):
    for x in range(im.width):
        r, g, b = px[x, y]
        n = lambda v: max(0, min(255, int(v + random.gauss(0, 14))))
        px[x, y] = (n(r), n(g), n(b))
im.save(sys.argv[2])
`, photo, noisy]);

let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
// ruis meten: standaardafwijking van het verschil tussen buurpixels in een vlak stuk (lucht)
const roughness = () => ev(async () => {
  // in één keer teruglezen: pixel per pixel is erg traag op een software-videokaart
  const d = window.__yelu.activeDoc(), w = Math.min(301, d.state.width - 100);
  const px = new Uint16Array(await d.compositePixels(undefined, undefined, { x: 100, y: 20, w, h: 40 }));
  const f = (v) => { const e = (v >> 10) & 31, m = v & 1023; return (v >> 15 ? -1 : 1) * (e ? (1 + m / 1024) * 2 ** (e - 15) : (m / 1024) * 2 ** -14); };
  let s = 0, n = 0;
  for (let y = 0; y < 40; y++) for (let x = 0; x < w - 1; x++, n++) s += (f(px[(y * w + x) * 4 + 1]) - f(px[(y * w + x + 1) * 4 + 1])) ** 2;
  return Math.sqrt(s / n);
});

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), noisy);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const before = await roughness();
  const far = await compositePixel(win, 300, 200);
  await ev(() => void window.__yelu.run('filter.aiDenoise'));
  await win.locator('.modal button.primary').click();
  const t = Date.now();
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current.layers.length === 2, null, { timeout: 900000 });
  await waitIdle(win);
  console.log(`     ruis verminderen: ${Date.now() - t} ms`);
  const names = await ev(() => window.__yelu.activeDoc().state.layers.map((l) => l.name));
  ok(names[0].includes('ruis verminderd'), `nieuwe laag bovenaan (${names.join(', ')})`);
  const after = await roughness();
  ok(after < before * 0.5, `ruis minstens gehalveerd (${before.toFixed(4)} → ${after.toFixed(4)})`);
  const far2 = await compositePixel(win, 300, 200);
  ok([0, 1, 2].every((c) => Math.abs(far2[c] - far[c]) < 0.08), 'kleuren blijven gelijk');
  await shot(win, 'denoise6');
  await ev(() => window.__yelu.run('edit.undo'));
  await waitIdle(win);
  ok((await ev(() => window.__yelu.activeDoc().state.layers.length)) === 1, 'ongedaan maken haalt de laag weg');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'denoise6-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
