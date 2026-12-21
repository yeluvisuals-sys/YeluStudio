// End-to-end test fase 6: opschalen 2× en 4× (Real-ESRGAN, meegeleverd, lokaal).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-upscale6.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, compositePixel, tmp } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
// een kleine uitsnede, zodat de test vlot loopt (en 4× niet te groot wordt)
const small = path.join(tmp, 'klein.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
w, h = im.size
im = im.crop((w // 4, h // 4, w // 4 + 1200, h // 4 + 800)).resize((600, 400), Image.LANCZOS)
im.save(sys.argv[2])
`, photo, small]);

let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const docs = () => ev(() => window.__yelu.ui().docs.length);
const dims = () => ev(() => [window.__yelu.activeDoc().state.width, window.__yelu.activeDoc().state.height, window.__yelu.activeDoc().state.layers.length]);

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), small);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const pts = [0.13, 0.5, 0.87].flatMap((fx) => [0.15, 0.5, 0.85].map((fy) => [fx, fy]));
  const before = [];
  for (const [fx, fy] of pts) before.push(await compositePixel(win, Math.floor(600 * fx), Math.floor(400 * fy)));

  for (const s of [2, 4]) {
    await ev(() => window.__yelu.setUi({ activeId: window.__yelu.ui().docs[0].id }));
    const n = await docs();
    const t = Date.now();
    await ev((s) => window.__yelu.run(`image.upscale${s}`), s);
    await win.waitForFunction((n) => window.__yelu.ui().docs.length === n + 1 && !window.__yelu.ui().task, n, { timeout: 600000 });
    await waitIdle(win);
    console.log(`     opschalen ${s}×: ${Date.now() - t} ms`);
    const [w, h, nl] = await dims();
    ok(w === 600 * s && h === 400 * s && nl === 1, `${s}×: nieuw document van ${w} × ${h} met één laag`);
    let worst = 0;
    for (let i = 0; i < pts.length; i++) {
      const [fx, fy] = pts[i];
      // gemiddelde van een klein blok rond hetzelfde punt (het model maakt details, geen andere kleuren)
      let acc = [0, 0, 0];
      for (let dy = 0; dy < s; dy++)
        for (let dx = 0; dx < s; dx++) {
          const p = await compositePixel(win, Math.floor(600 * fx) * s + dx, Math.floor(400 * fy) * s + dy);
          acc = acc.map((v, c) => v + p[c] / (s * s));
        }
      worst = Math.max(worst, ...acc.map((v, c) => Math.abs(v - before[i][c])));
    }
    ok(worst < 0.08, `${s}×: kleuren blijven gelijk (grootste verschil ${worst.toFixed(3)})`);
    await shot(win, `upscale6-${s}x`);
  }
  ok((await ev(() => window.__yelu.ui().docs[0].state.width)) === 600, 'origineel ongewijzigd');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'upscale6-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
