// End-to-end test fase 9: AI-ruisverwijdering rechtstreeks op het RAW-beeld.
// Gebruik: YELU_MODELS_DIR=models xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-ruis9.mjs <RAW>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot, tmp } from './e2e-lib.mjs';

const raw = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(raw)) throw new Error('geef een RAW-bestand mee');
// een eerder gemaakte ruisvrije versie (bestand .ycln) meegeven slaat het lange rekenen over
const seed = process.argv[3];
if (seed) {
  fs.mkdirSync(path.join(tmp, 'userdata', 'raw-ai'), { recursive: true });
  fs.copyFileSync(seed, path.join(tmp, 'userdata', 'raw-ai', path.basename(seed)));
}
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const RD = '.raw-dialog';
/** gemiddelde afwijking tussen buurpixels van de laag in een vak: maat voor ruis */
const noise = () => ev(async () => {
  const d = window.__yelu.activeDoc();
  const px = await d.compositePixels();
  const W = d.state.width, H = d.state.height;
  const v = new Uint16Array(px);
  const f = (h) => { const e = (h >> 10) & 31, m = h & 1023; return (h & 0x8000 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + m / 1024) : 2 ** -14 * m / 1024); };
  let s = 0, n = 0;
  for (let y = H >> 2; y < H - (H >> 2); y += 7) for (let x = W >> 2; x < W - (W >> 2); x += 5) { const i = (y * W + x) * 4 + 1; s += Math.abs(f(v[i]) - f(v[i + 4])); n++; }
  return s / n;
});
try {
  ev((p) => window.__yelu.openFiles([p]), raw).catch(() => {});
  await win.waitForSelector(`${RD} .raw-preview canvas`, { timeout: 120000 });
  await win.locator(`${RD} button.primary`).last().click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 300000 });
  await waitIdle(win);
  const n0 = await noise();
  await ev(() => void window.__yelu.run('layer.rawEdit'));
  await win.waitForSelector(`${RD} .raw-preview canvas`, { timeout: 120000 });
  const t0 = Date.now();
  if (!seed) {
    await win.locator(`${RD} .ai-noise`).click();
    await win.waitForSelector(`${RD} .ai-noise.busy progress`);
    ok(true, 'voortgang zichtbaar');
    await win.waitForFunction(() => (document.querySelector('.raw-dialog .ai-noise progress')?.value ?? 0) > 0, null, { timeout: 120000 });
    await win.locator(`${RD} .ai-noise button`).click();
    await win.waitForSelector(`${RD} button.ai-noise`, { timeout: 60000 });
    ok(true, 'stoppen werkt');
    await win.locator(`${RD} .ai-noise`).click();
    await win.waitForSelector(`${RD} .slider:has(.slider-label:text-is("AI-sterkte"))`, { timeout: 3000000 });
  } else {
    await win.locator(`${RD} .slider:has(.slider-label:text-is("AI-sterkte")) input[type=number]`).fill('80');
    ok(true, 'eerder gemaakte ruisvrije versie meteen terug');
  }
  console.log(`     ruisvrije versie in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  await win.waitForTimeout(3000);
  await shot(win, 'ruis9');
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  await win.locator(`${RD} button.primary`).last().click();
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 300000 });
  await waitIdle(win);
  const s = await ev(() => window.__yelu.activeDoc().state.layers.find((l) => l.raw).raw.settings.aiDenoise);
  ok(s === 80, `sterkte bewaard (${s})`);
  const n1 = await noise();
  ok(n1 < n0 * 0.85, `minder ruis: ${n0.toFixed(4)} naar ${n1.toFixed(4)}`);
  ok(fs.readdirSync(path.join(tmp, 'userdata', 'raw-ai')).length === 1, 'ruisvrije versie op schijf bewaard');
  // bijsnijden en daarna opnieuw ontwikkelen: zelfde uitsnede
  const r = await ev(async () => {
    const m = await window.__yelu.automation(), d = window.__yelu.activeDoc();
    await m.playStep(d, { type: 'crop', nl: 'Bijsnijden', angle: 2, x: 0.2, y: 0.2, w: 0.5, h: 0.5, ratio: null });
    const at = () => d.compositor.samplePixel(d.program, 700, 500);
    const a = await at(), size = [d.state.width, d.state.height];
    await m.applyRawStep(d, m.rawLayer(d).raw.settings);
    const b = await at();
    await m.applyRawStep(d, { ...m.rawLayer(d).raw.settings, exposure: 1 });
    return { a, b, c: await at(), size, now: [d.state.width, d.state.height], crops: m.rawLayer(d).raw.crops.length };
  });
  ok(r.size.join() === r.now.join() && r.crops === 1 && r.a.every((v, i) => Math.abs(v - r.b[i]) < 0.004) && r.c[1] > r.b[1], `bijgesneden RAW opnieuw ontwikkeld (${r.now.join(' × ')})`);
  ok(!errors.length, `geen fouten ${errors.slice(0, 2)}`);
} catch (e) {
  ok(false, e.message.split('\n')[0]);
  await shot(win, 'ruis9-fout');
}
await ev(async () => { for (const d of window.__yelu.ui().docs) await d.close(); window.__yelu.setUi({ docs: [], activeId: null }); }).catch(() => {});
await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))]);
process.exit(failed() ? 1 : 0);
