// End-to-end test fase 4: uitvloeien (Liquify). Maakt zelf een testbeeld.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-liquify4.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp } from './e2e-lib.mjs';

const photo = path.join(tmp, 'liquify.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
im = Image.new('RGB', (1600, 1000), (240, 240, 240))
d = ImageDraw.Draw(im)
for x in range(0, 1600, 80):
    d.rectangle((x, 0, x + 39, 999), fill=(20, 20, 20))
im.save(sys.argv[1])
`, photo]);

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const lastLabel = () => ev(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label; });
const waitLabel = (l) => win.waitForFunction((l) => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label === l && !window.__yelu.ui().task; }, l, { timeout: 180000 });
const px = (x, y) => ev(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
const footer = () => win.locator('.liquify-dialog .raw-footer .dim').textContent();
// documentpunt naar paginapunt in het voorbeeld
const toPage = async (x, y) => {
  const b = await win.locator('.liquify-canvas').boundingBox();
  return [b.x + (x / 1600) * b.width, b.y + (y / 1000) * b.height];
};
const drag = async (pts, steps = 6) => {
  let p = await toPage(...pts[0]);
  await win.mouse.move(p[0], p[1]);
  await win.mouse.down();
  for (const q of pts.slice(1)) {
    p = await toPage(...q);
    await win.mouse.move(p[0], p[1], { steps });
  }
  await win.mouse.up();
  await win.waitForTimeout(300);
};

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const before = [await px(60, 500), await px(1500, 100)];

  await win.keyboard.press('Control+Shift+x');
  await win.waitForSelector('.liquify-dialog');
  await win.waitForFunction(() => document.querySelector('.liquify-canvas')?.width > 0 && !window.__yelu.ui().task && !document.querySelector('.liquify-dialog button.primary')?.disabled, null, { timeout: 60000 });
  ok(true, 'Ctrl+Shift+X opent Uitvloeien met een voorbeeld');
  ok((await footer()).includes('Nog niets'), 'begint zonder bewerkingen');

  // vooruit verdraaien: een donkere streep naar rechts duwen
  await drag([[60, 500], [200, 500], [260, 500]]);
  ok((await footer()).startsWith('1 '), `één streek geteld (${await footer()})`);
  await shot(win, 'liquify4-01-streek');
  await win.keyboard.press('Control+z');
  await win.waitForTimeout(300);
  ok((await footer()).includes('Nog niets'), 'Ctrl+Z in het venster haalt de streek weg');

  // opnieuw, plus opblazen (stilstaand, knop ingedrukt houden)
  await drag([[60, 500], [200, 500], [260, 500]]);
  await win.keyboard.press('b');
  ok(await win.locator('.liquify-tools button.active:has-text("Opblazen")').count() === 1, 'B kiest Opblazen');
  const c = await toPage(1000, 300);
  await win.mouse.move(c[0], c[1]);
  await win.mouse.down();
  await win.waitForTimeout(600);
  await win.mouse.up();
  await win.waitForTimeout(300);
  ok((await footer()).startsWith('2 '), `twee bewerkingen (${await footer()})`);

  await win.locator('.liquify-dialog button.primary:has-text("Toepassen")').click();
  await waitLabel('Uitvloeien');
  const after = [await px(140, 500), await px(1500, 100)];
  ok(after[0][0] < 0.5, `de donkere streep is naar rechts geduwd (helderheid op x=140: ${after[0][0].toFixed(2)})`);
  ok(Math.abs(after[1][0] - before[1][0]) < 0.01, 'buiten het penseel verandert niets');
  ok(!(await win.locator('.liquify-dialog').count()), 'het venster is dicht');
  await shot(win, 'liquify4-02-toegepast');

  // ongedaan maken in het document
  await win.keyboard.press('Control+z');
  await waitIdle(win);
  await win.waitForTimeout(200);
  ok((await px(140, 500))[0] > 0.8, 'Ctrl+Z zet de laag terug');

  // Esc annuleert
  await win.keyboard.press('Control+Shift+x');
  await win.waitForFunction(() => document.querySelector('.liquify-canvas')?.width > 0 && !window.__yelu.ui().task && !document.querySelector('.liquify-dialog button.primary')?.disabled, null, { timeout: 60000 });
  await drag([[60, 500], [260, 500]]);
  await win.keyboard.press('Escape');
  await win.waitForTimeout(300);
  ok(!(await win.locator('.liquify-dialog').count()) && (await px(140, 500))[0] > 0.8, 'Esc sluit zonder iets te veranderen');

  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'liquify4-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
