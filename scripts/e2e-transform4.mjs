// End-to-end test fase 4: vrije transformatie (Ctrl+T), verplaatsgereedschap (V), spiegelen/draaien en verdraaien.
// Maakt zelf een testbeeld. Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-transform4.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, dragDoc, tmp } from './e2e-lib.mjs';

const photo = path.join(tmp, 'transform.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
im = Image.new('RGB', (1600, 1000), (128, 128, 128))
d = ImageDraw.Draw(im)
d.rectangle((200, 200, 399, 399), fill=(230, 20, 20))     # rood vierkant
d.rectangle((200, 200, 299, 299), fill=(20, 200, 20))     # groen kwart linksboven
im.save(sys.argv[1])
`, photo]);

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const tool = () => ev(() => window.__yelu.ui().tool);
const labels = () => ev(() => { const d = window.__yelu.activeDoc(); return d.history.entries.slice(0, d.history.index + 1).map((e) => e.label); });
const lastLabel = async () => (await labels()).at(-1);
const waitLabel = (l) => win.waitForFunction((l) => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label === l && !window.__yelu.ui().task; }, l, { timeout: 180000 });
const waitXform = (on) => win.waitForFunction((on) => !!window.__yelu.ui().xform === on && !window.__yelu.ui().task, on, { timeout: 60000 });
const px = (x, y) => ev(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
const isRed = (p) => p[0] > 0.6 && p[1] < 0.2 && p[3] > 0.9;
const isGreen = (p) => p[1] > 0.4 && p[0] < 0.2 && p[3] > 0.9;
const isGrey = (p) => Math.abs(p[0] - p[1]) < 0.05 && p[0] > 0.1 && p[0] < 0.6 && p[3] > 0.9;
const empty = (p) => p[3] < 0.1;
const undo = async () => { await win.keyboard.press('Control+z'); await waitIdle(win); await win.waitForTimeout(150); };

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const start = (await labels()).length;
  ok(isRed(await px(350, 350)) && isGreen(await px(250, 250)), 'testbeeld geladen');

  // ---------- V = verplaatsen ----------
  await win.keyboard.press('v');
  ok((await tool()) === 'move', 'V kiest het verplaatsgereedschap');
  await dragDoc(win, [[300, 300], [450, 400], [600, 500]], { steps: 8 });
  await waitLabel('Verplaatsen');
  ok(isRed(await px(650, 550)) && isGreen(await px(550, 450)), 'verplaatsen: het vierkant staat 300 px verder en 200 px lager');
  ok(empty(await px(250, 250)), 'verplaatsen: de oude plek is nu leeg (laag schoof weg)');
  await shot(win, 'transform4-01-verplaatsen');
  await undo();
  ok(isGreen(await px(250, 250)) && (await labels()).length === start, 'ongedaan maken zet alles terug');

  // ---------- Ctrl+T op een selectie: verschuiven ----------
  await ev(() => window.__yelu.setUi({ tool: 'marquee' }));
  await dragDoc(win, [[190, 190], [410, 410]]);
  await waitLabel('Rechthoekige selectie');
  await win.keyboard.press('Control+t');
  await waitXform(true);
  ok(await win.locator('.options-bar >> text=Vrije transformatie').count() > 0, 'optiebalk toont vrije transformatie');
  await shot(win, 'transform4-02-kader');
  await dragDoc(win, [[300, 300], [600, 300], [900, 300]], { steps: 8 });
  await win.keyboard.press('Enter');
  await waitXform(false);
  await waitLabel('Vrije transformatie');
  ok(isRed(await px(950, 350)) && isGreen(await px(850, 250)), 'selectie is 600 px naar rechts verschoven');
  ok(empty(await px(300, 300)), 'de oude plek van de selectie is leeg');
  ok(isGrey(await px(100, 100)), `de rest van de laag blijft staan (${(await px(100, 100)).map((v) => v.toFixed(2))})`);
  const sel = await ev(() => !!window.__yelu.activeDoc().state.selection);
  ok(sel, 'de selectie blijft bestaan en verhuist mee');
  await undo();
  ok(isGreen(await px(250, 250)), 'ongedaan maken van de transformatie');

  // ---------- Esc annuleert ----------
  await win.keyboard.press('Control+t');
  await waitXform(true);
  await dragDoc(win, [[300, 300], [300, 700]], { steps: 6 });
  await win.keyboard.press('Escape');
  await waitXform(false);
  ok((await lastLabel()) === 'Rechthoekige selectie' && isGreen(await px(250, 250)), 'Esc annuleert zonder iets te veranderen');

  // ---------- schalen via de optiebalk ----------
  await win.keyboard.press('Control+t');
  await waitXform(true);
  const field = win.locator('.options-bar label[title^="B (Width)"] input');
  await field.fill('200');
  await field.press('Enter');
  await win.waitForTimeout(100);
  const w = await ev(() => window.__yelu.ui().xform.w);
  ok(Math.abs(w - 200) < 0.5, `breedte in de optiebalk: ${w.toFixed(1)}%`);
  await win.locator('.options-bar button:has-text("Toepassen")').click();
  await waitXform(false);
  await waitLabel('Vrije transformatie');
  ok(isGreen(await px(120, 250)) && isRed(await px(480, 350)) && isGrey(await px(350, 150)), `schalen 200% breed vanuit het midden (${[await px(120, 250), await px(480, 350), await px(350, 150)].map((p) => p.map((v) => v.toFixed(2)).join('/')).join('  ')})`);
  await shot(win, 'transform4-03-geschaald');
  await undo();

  // ---------- spiegelen en draaien via het menu ----------
  await ev(() => window.__yelu.run('edit.flipH'));
  await waitLabel('Horizontaal spiegelen');
  ok(isGreen(await px(350, 250)) && isRed(await px(250, 250)), 'horizontaal spiegelen: groen staat nu rechtsboven');
  await undo();
  await ev(() => window.__yelu.run('edit.rot90'));
  await waitLabel('90° rechtsom draaien');
  ok(isGreen(await px(350, 250)) && isRed(await px(250, 350)), '90° rechtsom: groen staat nu rechtsboven, rood linksonder');
  await undo();

  // ---------- verdraaien ----------
  await win.keyboard.press('Control+t');
  await waitXform(true);
  await win.locator('.options-bar button:has-text("Verdraaien")').click();
  ok(await ev(() => window.__yelu.ui().xform.warp), 'knop Verdraaien schakelt naar het raster');
  // rechteronderhoek van het raster naar buiten trekken
  await dragDoc(win, [[400, 400], [500, 500], [600, 600]], { steps: 8 });
  await win.keyboard.press('Enter');
  await waitXform(false);
  await waitLabel('Verdraaien');
  ok(isRed(await px(520, 520)), 'verdraaien: de hoek is uitgerekt');
  ok(isGreen(await px(230, 230)), 'verdraaien: de vaste hoek blijft op zijn plaats');
  await shot(win, 'transform4-04-verdraaid');

  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'transform4-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
