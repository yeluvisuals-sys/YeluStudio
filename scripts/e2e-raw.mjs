// End-to-end test fase 3: RAW openen, ontwikkelen, opnieuw ontwikkelen, bewaren in het project.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-raw.mjs <bestand.ARW|.dng>
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { launch, ok, failed, waitIdle, shot, compositePixel } from './e2e-lib.mjs';

const raw = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(raw)) throw new Error('geef een RAW-bestand mee');
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);

/** gemiddelde helderheid (0..255) van de voorvertoning */
const previewMean = () =>
  ev(() => {
    const c = document.querySelector('.raw-preview canvas');
    if (!c || !c.width) return -1;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 16) s += (d[i] + d[i + 1] + d[i + 2]) / 3;
    return s / (d.length / 16);
  });
/** wacht tot de voorvertoning klaar is én anders is dan `prev` */
const waitPreview = async (prev) => {
  await win.waitForFunction(
    (prev) => {
      const c = document.querySelector('.raw-preview canvas');
      if (!c || !c.width || document.querySelector('.raw-badges .badge')?.textContent === 'Bezig…') return false;
      if (prev === null) return true;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 16) s += (d[i] + d[i + 1] + d[i + 2]) / 3;
      return Math.abs(s / (d.length / 16) - prev) > 0.5;
    },
    prev,
    { timeout: 120000 },
  ).catch(() => console.log('     (voorvertoning duurde te lang)'));
  await win.waitForTimeout(300);
};
const setRawNumber = async (label, v) => {
  await win.locator(`.raw-dialog .slider:has(.slider-label:text-is("${label}")) input[type=number]`).fill(String(v));
};
const lastLabel = () => ev(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label; });

// ---------- openen: eerst het RAW-venster ----------
const t0 = Date.now();
ev((p) => window.__yelu.openFiles([p]), raw);
await win.waitForSelector('.raw-dialog', { timeout: 60000 });
await waitPreview(null);
console.log(`     RAW ingelezen en voorvertoning in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
const cam = await win.locator('.raw-camera').textContent();
ok(/×/.test(cam), `camera en formaat getoond (${cam.trim()})`);
ok((await win.locator('.raw-dialog .histogram').count()) === 1, 'histogram staat in het venster');
const m0 = await previewMean();
ok(m0 > 5 && m0 < 250, `voorvertoning heeft een normaal beeld (gemiddeld ${m0.toFixed(0)})`);
await shot(win, 'raw-01-venster');

// belichting +1: lichter
await setRawNumber('Belichting', 1);
await waitPreview(m0);
const m1 = await previewMean();
ok(m1 > m0 + 5, `belichting +1 maakt de voorvertoning lichter (${m0.toFixed(0)} → ${m1.toFixed(0)})`);

// voor/na
await win.locator('.raw-preview').click();
await win.keyboard.press('\\');
await win.waitForTimeout(300);
const mb = await previewMean();
ok(Math.abs(mb - m0) < 2, `\\ toont "voor": de standaardontwikkeling (${mb.toFixed(0)})`);
await win.getByRole('button', { name: 'Voor / na' }).click();
await win.waitForTimeout(300);
ok(Math.abs((await previewMean()) - m1) < 2, 'de knop Voor / na gaat terug naar "na"');

// clippingwaarschuwing
await win.getByRole('button', { name: 'Clipping tonen' }).click();
await win.waitForTimeout(300);
await shot(win, 'raw-02-clipping');
await win.getByRole('button', { name: 'Clipping tonen' }).click();

// temperatuur kouder: meer blauw
const blueRatio = () => ev(() => {
  const c = document.querySelector('.raw-preview canvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let r = 0, b = 0;
  for (let i = 0; i < d.length; i += 16) { r += d[i]; b += d[i + 2]; }
  return b / Math.max(1, r);
});
const br0 = await blueRatio();
const tempNow = Number(await win.locator('.raw-dialog .slider:has(.slider-label:text-is("Temperatuur")) input[type=number]').inputValue());
await setRawNumber('Temperatuur', Math.max(2500, tempNow - 1500));
await waitPreview(m1);
const br1 = await blueRatio();
ok(br1 > br0 * 1.05, `lagere temperatuur maakt het beeld blauwer (${br0.toFixed(2)} → ${br1.toFixed(2)})`);
await setRawNumber('Temperatuur', tempNow);
await waitPreview(await previewMean());

// ---------- Openen: document met een RAW-laag ----------
const t1 = Date.now();
await win.getByRole('button', { name: 'Openen', exact: true }).click();
await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 300000 });
await waitIdle(win);
console.log(`     volledige ontwikkeling in ${((Date.now() - t1) / 1000).toFixed(1)} s`);
const info = await ev(() => {
  const d = window.__yelu.activeDoc();
  const l = d.state.layers[0];
  return { w: d.state.width, h: d.state.height, raw: l.raw ?? null, n: d.state.layers.length, label: d.history.entries[d.history.index].label };
});
ok(info.raw && Math.abs(info.raw.settings.exposure - 1) < 1e-6, 'de achtergrond is een RAW-laag met de gekozen instellingen');
ok(info.w * info.h > 1e6, `document op volle grootte (${info.w} × ${info.h})`);
await win.waitForTimeout(1500);
await shot(win, 'raw-03-document');

// ---------- opnieuw ontwikkelen ----------
const probe = [Math.round(info.w * 0.5), Math.round(info.h * 0.5)];
const before = await compositePixel(win, ...probe);
await win.keyboard.press('Control+Shift+A');
await win.waitForSelector('.raw-dialog', { timeout: 60000 });
await waitPreview(null);
const exp = await win.locator('.raw-dialog .slider:has(.slider-label:text-is("Belichting")) input[type=number]').inputValue();
ok(Number(exp) === 1, `het venster opent met de bewaarde instellingen (belichting ${exp})`);
await setRawNumber('Belichting', -1);
await waitPreview(await previewMean());
await win.getByRole('button', { name: 'Toepassen', exact: true }).click();
await win.waitForFunction(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label === 'RAW-instellingen' && !window.__yelu.ui().dialog; }, null, { timeout: 300000 });
await waitIdle(win);
await win.waitForTimeout(800);
const after = await compositePixel(win, ...probe);
ok(after[1] < before[1] - 0.02, `opnieuw ontwikkeld: 2 stops donkerder (${before[1].toFixed(3)} → ${after[1].toFixed(3)})`);
await win.keyboard.press('Control+z');
await win.waitForTimeout(800);
const undone = await compositePixel(win, ...probe);
ok(Math.abs(undone[1] - before[1]) < 0.005, 'Ctrl+Z zet de vorige ontwikkeling terug');
ok((await ev(() => window.__yelu.activeDoc().state.layers[0].raw.settings.exposure)) === 1, 'en ook de vorige instellingen');

// ---------- bewaren in het project, het RAW gaat mee ----------
const proj = path.join(os.tmpdir(), `yelu-raw-${process.pid}.yelu`);
await ev(async (p) => { await window.__yelu.activeDoc().saveProject(p); }, proj);
const size = fs.statSync(proj).size;
ok(size > fs.statSync(raw).size, `project bevat het originele RAW-bestand (${(size / 1e6).toFixed(0)} MB)`);
await ev(() => window.__yelu.activeDoc().close().then(() => window.__yelu.setUi({ docs: [], activeId: null })));
await ev((p) => window.__yelu.openFiles([p]), proj);
await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
await waitIdle(win);
await win.keyboard.press('Control+Shift+A');
await win.waitForSelector('.raw-dialog', { timeout: 60000 });
await waitPreview(null);
ok((await previewMean()) > 5, 'na heropenen van het project is de RAW-laag nog te ontwikkelen');
await win.keyboard.press('Escape');
fs.rmSync(proj, { force: true });

ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
app.process().kill('SIGKILL');
console.log(failed() ? `${failed()} controle(s) mislukt` : 'Alle controles van RAW ontwikkelen geslaagd.');
process.exit(failed() ? 1 : 0);
