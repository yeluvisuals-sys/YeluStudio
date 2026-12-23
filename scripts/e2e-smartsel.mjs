// End-to-end test fase 4: magnetische lasso en snelle selectie.
// Maakt zelf een testbeeld: donkerrode schijf en blauwe rechthoek op een korrelige lichte achtergrond.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-smartsel.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, dragDoc, docToPage, tmp } from './e2e-lib.mjs';

const photo = path.join(tmp, 'vormen.png');
execFileSync('python3', ['-c', `
import sys, random
from PIL import Image, ImageDraw
random.seed(3)
im = Image.new('RGB', (1600, 1000))
px = im.load()
for y in range(1000):
    for x in range(1600):
        v = 200 + random.randint(-12, 12)
        px[x, y] = (v, v - 4, v - 10)
d = ImageDraw.Draw(im)
d.ellipse((550, 250, 1050, 750), fill=(120, 25, 30))
d.rectangle((1150, 300, 1450, 700), fill=(40, 70, 170))
im.save(sys.argv[1])
`, photo]);

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const tool = () => ev(() => window.__yelu.ui().tool);
const last = () => ev(() => { const e = window.__yelu.activeDoc().history.entries; return e[e.length - 1].label; });
const waitLabel = (l) => win.waitForFunction((l) => { const e = window.__yelu.activeDoc().history.entries; return e[e.length - 1].label === l && !window.__yelu.ui().task; }, l, { timeout: 120000 });
const selPx = async (x, y) => (await ev(([x, y]) => { const d = window.__yelu.activeDoc(); return d.compositor.samplePixel(window.__yelu.compile(d.state, { selectionView: true }), x, y); }, [x, y]))[0];
const move = async (x, y) => {
  const q = await docToPage(win, x, y);
  await win.mouse.move(q[0], q[1]);
};
const click = async (x, y, opts = {}) => {
  const q = await docToPage(win, x, y);
  await win.mouse.click(q[0], q[1], opts);
};

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);

  // ---------- uitklapgroepen ----------
  await win.keyboard.press('l');
  await win.keyboard.press('l');
  await win.keyboard.press('l');
  ok((await tool()) === 'maglasso', 'L, L, L: magnetische lasso');
  await win.keyboard.press('w');
  ok(['objsel', 'quicksel', 'wand'].includes(await tool()), 'W: toverstafgroep');
  if ((await tool()) !== 'quicksel') await win.keyboard.press('w');
  ok((await tool()) === 'quicksel', 'W: snelle selectie');

  // ---------- magnetische lasso rond de schijf ----------
  await ev(() => window.__yelu.setUi({ tool: 'maglasso', magnetic: { width: 15, contrast: 10, frequency: 57 } }));
  // de muis volgt de rand slordig: afwisselend 8 px binnen en buiten
  const cx = 800, cy = 500, R = 250;
  const at = (a, r) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  const start = at(0, R + 6);
  await click(...start);
  // het venster met de voortgang verschijnt pas na een ogenblik; pas daarna volgt de muis de rand
  await win.waitForTimeout(2500);
  await win.waitForFunction(() => !window.__yelu.ui().task, null, { timeout: 120000 });
  await win.waitForTimeout(300);
  const n = 90;
  for (let i = 1; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    await move(...at(a, R + (i % 2 ? 8 : -8)));
    await win.waitForTimeout(25);
  }
  await win.waitForTimeout(500);
  await shot(win, 'smartsel-01-magnetisch-bezig');
  await win.keyboard.press('Enter');
  await waitLabel('Magnetische lasso');
  ok((await last()) === 'Magnetische lasso', 'magnetische lasso maakt een selectie');
  const inner = [], outer = [];
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2 + 0.1;
    inner.push(await selPx(...at(a, R - 5)));
    outer.push(await selPx(...at(a, R + 5)));
  }
  const minIn = Math.min(...inner), maxOut = Math.max(...outer);
  ok(minIn > 0.9 && maxOut < 0.1, `de selectie kleeft aan de rand van de schijf, ook al volgde de muis slordig (binnen min ${minIn.toFixed(2)}, buiten max ${maxOut.toFixed(2)})`);
  ok((await selPx(cx, cy)) > 0.9, 'het midden van de schijf is geselecteerd');
  await shot(win, 'smartsel-02-magnetisch');

  // Esc breekt af zonder iets te veranderen
  await win.keyboard.press('Control+d');
  const before = await last();
  await click(400, 150);
  await win.waitForTimeout(400);
  await move(500, 160);
  await win.waitForTimeout(300);
  await win.keyboard.press('Escape');
  await win.waitForTimeout(300);
  ok((await last()) === before, 'Esc stopt de magnetische lasso zonder selectie');

  // ---------- snelle selectie ----------
  await ev(() => window.__yelu.setUi({ tool: 'quicksel', quickSel: { size: 40 } }));
  await dragDoc(win, [[1250, 450], [1350, 550]], { steps: 8 });
  await waitLabel('Snelle selectie');
  const rIn = [await selPx(1160, 310), await selPx(1440, 690), await selPx(1300, 500)];
  const rOut = [await selPx(1140, 500), await selPx(1300, 715), await selPx(800, 500)];
  ok(Math.min(...rIn) > 0.9 && Math.max(...rOut) < 0.1, `snelle selectie groeit tot de rand van de rechthoek (binnen ${rIn.map((v) => v.toFixed(2)).join('/')}, buiten ${rOut.map((v) => v.toFixed(2)).join('/')})`);
  await shot(win, 'smartsel-03-snel');
  // tweede streek voegt de schijf toe
  await dragDoc(win, [[750, 450], [850, 550]], { steps: 8 });
  await win.waitForFunction(() => { const e = window.__yelu.activeDoc().history.entries; return e.length >= 2 && e[e.length - 1].label === 'Snelle selectie' && e[e.length - 2].label === 'Snelle selectie' && !window.__yelu.ui().task; }, null, { timeout: 120000 });
  ok((await selPx(800, 500)) > 0.9 && (await selPx(1300, 500)) > 0.9, 'tweede streek voegt toe: schijf én rechthoek geselecteerd');
  // Alt-streek trekt de rechthoek weer af
  await dragDoc(win, [[1250, 450], [1350, 550]], { steps: 8, modifiers: ['Alt'] });
  await win.waitForFunction(() => !window.__yelu.ui().task, null, { timeout: 120000 });
  await win.waitForTimeout(500);
  ok((await selPx(1300, 500)) < 0.1 && (await selPx(800, 500)) > 0.9, 'Alt-streek trekt af: alleen de schijf blijft');
  await shot(win, 'smartsel-04-aftrekken');

  ok(errors.length === 0, 'geen fouten in de console' + (errors.length ? ': ' + errors.join(' | ') : ''));
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'smartsel-fout').catch(() => {});
} finally {
  app.process().kill('SIGKILL');
}
process.exit(failed() ? 1 : 0);
