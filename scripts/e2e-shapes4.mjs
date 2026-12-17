// End-to-end test fase 4: vormgereedschappen (U): rechthoek, ovaal, veelhoek/ster, lijn, eigen vorm.
// Maakt zelf een testbeeld. Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-shapes4.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, dragDoc, tmp } from './e2e-lib.mjs';

const photo = path.join(tmp, 'shapes.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image
Image.new('RGB', (1200, 800), (40, 40, 40)).save(sys.argv[1])
`, photo]);

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const hist = () => ev(() => window.__yelu.activeDoc().history.index);
const lastLabel = () => ev(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label; });
const waitStep = (i) => win.waitForFunction((i) => window.__yelu.activeDoc().history.index > i && !window.__yelu.ui().task, i, { timeout: 120000 });
const layer = () => ev(() => { const l = window.__yelu.activeDoc().activeLayer; return { name: l.name, shape: l.shape ?? null, bounds: l.smart?.bounds ?? null, transform: l.smart?.transform ?? null }; });
const px = (x, y) => ev(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
const near = (c, rgb, t = 0.05) => Math.abs(c[0] - rgb[0]) < t && Math.abs(c[1] - rgb[1]) < t && Math.abs(c[2] - rgb[2]) < t;
const draw = async (pts, opts) => { const i = await hist(); await dragDoc(win, pts, opts); await waitStep(i); };

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  await ev(() => window.__yelu.setUi({ fg: '#00ff00' }));

  await win.keyboard.press('u');
  ok((await ev(() => window.__yelu.ui().tool)) === 'rectShape', 'U kiest de rechthoek');

  // ---------- rechthoek ----------
  await draw([[100, 100], [300, 250]]);
  let L = await layer();
  ok(L.shape?.kind === 'rect' && (await lastLabel()) === 'Rechthoek tekenen', 'rechthoek getekend als vormlaag');
  ok(Math.abs(L.bounds.x - 100) <= 2 && Math.abs(L.bounds.w - 200) <= 3 && Math.abs(L.bounds.h - 150) <= 3, `rechthoek op de juiste plaats (${JSON.stringify(L.bounds)})`);
  ok(near(await px(200, 175), [0, 1, 0]), 'rechthoek gevuld met de voorgrondkleur');
  ok(await win.locator('.badge.smart:has-text("◆")').count() === 1, 'lagenpaneel toont ◆');

  // omlijning en hoeken aanpassen via de optiebalk
  let i = await hist();
  await win.locator('.options-bar label[title^="Omlijning"] input[type=checkbox]').click();
  await waitStep(i);
  ok((await layer()).shape.stroke === '#000000', 'omlijning aan');
  ok(near(await px(101, 175), [0, 0, 0], 0.1), 'de rand is zwart');
  i = await hist();
  const rad = win.locator('.options-bar label[title^="Hoeken"] input');
  await rad.fill('40');
  await rad.press('Enter');
  await waitStep(i);
  ok((await layer()).shape.radius === 40 && near(await px(103, 103), [0.157, 0.157, 0.157], 0.05), 'afgeronde hoeken: de hoek is leeg');
  await shot(win, 'shapes4-01-rechthoek');

  // ---------- ovaal met Shift (cirkel) ----------
  await win.keyboard.press('u');
  ok((await ev(() => window.__yelu.ui().tool)) === 'ellipseShape', 'nog eens U: ovaal');
  await draw([[400, 100], [600, 180]], { modifiers: ['Shift'] });
  L = await layer();
  ok(L.shape.kind === 'ellipse' && Math.abs(L.bounds.w - L.bounds.h) <= 3 && L.bounds.w > 190, `Shift maakt een cirkel (${L.bounds.w}×${L.bounds.h})`);
  ok(near(await px(500, 200), [0, 1, 0]), 'midden van de cirkel gevuld');

  // ---------- ster ----------
  await win.keyboard.press('u');
  ok((await ev(() => window.__yelu.ui().tool)) === 'polyShape', 'U: veelhoek');
  await win.locator('.options-bar label[title^="Ster"] input').click();
  await draw([[800, 100], [1000, 300]]);
  L = await layer();
  ok(L.shape.kind === 'polygon' && L.shape.star && L.shape.sides === 5, 'vijfpuntige ster');
  ok(near(await px(900, 210), [0, 1, 0]) && !near(await px(812, 290), [0, 1, 0]), 'ster: midden vol, hoek tussen de punten leeg');

  // ---------- lijn met pijl ----------
  await win.keyboard.press('u');
  ok((await ev(() => window.__yelu.ui().tool)) === 'lineShape', 'U: lijn');
  await win.locator('.options-bar label[title^="Pijlpunt"] input').click();
  const dik = win.locator('.options-bar label[title^="Dikte"] input');
  await dik.fill('10');
  await dik.press('Enter');
  await draw([[100, 500], [500, 520]], { modifiers: ['Shift'] });
  L = await layer();
  ok(L.shape.kind === 'line' && Math.abs(L.shape.b[1] - 500) < 1, `Shift: lijn recht horizontaal (${L.shape.b.map(Math.round)})`);
  ok(near(await px(300, 500), [0, 1, 0]) && L.bounds.h >= 28, `lijn 10 px met pijlpunt (${L.bounds.h} px hoog)`);

  // ---------- eigen vorm ----------
  await win.keyboard.press('u');
  ok((await ev(() => window.__yelu.ui().tool)) === 'customShape', 'U: eigen vorm');
  await win.locator('.options-bar label[title^="Vorm"] select').selectOption('arrow');
  await draw([[700, 450], [1100, 750]]);
  L = await layer();
  ok(L.shape.kind === 'custom' && L.shape.custom === 'arrow' && near(await px(1050, 600), [0, 1, 0]), 'eigen vorm (pijl) getekend');
  i = await hist();
  await win.locator('.options-bar label[title^="Vulling"] input[type=color]').fill('#ff0000');
  await waitStep(i);
  ok(near(await px(1050, 600), [1, 0, 0]), 'vulkleur van de vormlaag aangepast');

  // ---------- Ctrl+T en daarna vorm aanpassen ----------
  i = await hist();
  await win.keyboard.press('Control+t');
  await win.waitForFunction(() => !!window.__yelu.ui().xform && !window.__yelu.ui().task, null, { timeout: 60000 });
  const hf = win.locator('.options-bar label[title^="Hoek"] input');
  await hf.fill('30');
  await hf.press('Enter');
  await win.locator('.options-bar button:has-text("Toepassen")').click();
  await waitStep(i);
  i = await hist();
  await win.locator('.options-bar label[title^="Vulling"] input[type=color]').fill('#0000ff');
  await waitStep(i);
  L = await layer();
  ok(L.transform && 'quad' in L.transform && L.shape.fill === '#0000ff', 'na draaien blijft de vorm aan te passen');
  await shot(win, 'shapes4-02-alles');

  // rasteren
  i = await hist();
  await ev(() => window.__yelu.run('layer.rasterize'));
  await waitStep(i);
  ok((await lastLabel()) === 'Vorm rasteren' && !(await layer()).shape, 'vorm rasteren');

  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'shapes4-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
