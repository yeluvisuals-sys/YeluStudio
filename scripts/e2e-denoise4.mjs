// End-to-end test fase 4: "Ruis verwijderen" in het RAW-venster, op een echte RAW.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-denoise4.mjs <bestand.ARW>
// Kies een foto met zichtbare ruis (bv. _DSC1244); bij een heel schone foto is het verschil te klein om te meten.
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, shot } from './e2e-lib.mjs';

const src = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(src)) throw new Error('geef een RAW-bestand mee');
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const RD = '.raw-dialog';
/** gemiddeld verschil tussen buurpixels (hoge frequenties: ruis en fijn detail) */
const hf = () =>
  ev(() => {
    const c = document.querySelector('.raw-preview canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let s = 0, n = 0;
    for (let y = 1; y < c.height - 1; y += 2)
      for (let x = 1; x < c.width - 1; x += 2) {
        const i = (y * c.width + x) * 4;
        s += Math.abs(d[i + 1] - d[i + 5]) + Math.abs(d[i + 1] - d[i + 1 + c.width * 4]);
        n++;
      }
    return s / n;
  });
const settled = async () => {
  await win.waitForTimeout(400);
  await win.waitForFunction(() => document.querySelector('.raw-badges .badge')?.textContent !== 'Bezig…', null, { timeout: 120000 });
  await win.waitForTimeout(200);
};
const slider = (label) => win.locator(`${RD} .slider:has(.slider-label:text-is("${label}")) input[type=number]`).first();

try {
  ev((p) => window.__yelu.openFiles([p]), src).catch(() => {});
  await win.waitForSelector(`${RD} .raw-preview canvas`, { timeout: 120000 });
  await settled();
  const h0 = await hf();
  ok((await slider('Ruis verwijderen').count()) === 1, 'schuifregelaar "Ruis verwijderen" bij Ruisreductie');
  await slider('Ruis verwijderen').fill('100');
  await slider('Ruis verwijderen').press('Tab');
  await settled();
  const h1 = await hf();
  ok(h1 < h0 * 0.9, `voorvertoning wordt rustiger (${h0.toFixed(2)} -> ${h1.toFixed(2)})`);
  await shot(win, 'denoise4-01-voorvertoning');
  const t0 = Date.now();
  await win.locator(`${RD} footer button.primary`).click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1 && !window.__yelu.ui().task, null, { timeout: 300000 });
  const secs = (Date.now() - t0) / 1000;
  const s = await ev(() => window.__yelu.activeDoc().activeLayer.raw?.settings.denoise);
  ok(s === 100, `de RAW-laag onthoudt Ruis verwijderen (${s})`);
  ok(secs < 120, `volledige ontwikkeling met ruis verwijderen duurt ${secs.toFixed(1)} s`);
  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'denoise4-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
