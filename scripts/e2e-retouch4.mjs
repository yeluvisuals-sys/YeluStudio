// End-to-end test fase 4: patch, inhoudbewust verplaatsen, inhoudbewust vullen en rode ogen.
// Maakt zelf een testbeeld. Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-retouch4.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, dragDoc, docToPage, tmp } from './e2e-lib.mjs';

const photo = path.join(tmp, 'retouch.png');
execFileSync('python3', ['-c', `
import sys, random
from PIL import Image, ImageDraw
random.seed(5)
im = Image.new('RGB', (1600, 1000))
px = im.load()
for y in range(1000):
    for x in range(1600):
        v = 190 + random.randint(-10, 10)
        px[x, y] = (v, v - 6, v - 16)
d = ImageDraw.Draw(im)
d.rectangle((300, 300, 360, 360), fill=(10, 10, 10))       # vlek voor patch
d.rectangle((300, 700, 350, 750), fill=(10, 10, 10))       # vlek voor inhoudbewust vullen
d.ellipse((840, 440, 960, 560), fill=(30, 60, 200))        # voorwerp om te verplaatsen
d.ellipse((1250, 200, 1350, 300), fill=(225, 190, 170))    # huid
d.ellipse((1275, 235, 1325, 265), fill=(245, 245, 245))    # oogwit
d.ellipse((1290, 240, 1310, 260), fill=(210, 20, 25))      # rode pupil
im.save(sys.argv[1])
`, photo]);

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const tool = () => ev(() => window.__yelu.ui().tool);
const labels = () => ev(() => window.__yelu.activeDoc().history.entries.map((e) => e.label));
const waitLabel = (l) => win.waitForFunction((l) => { const e = window.__yelu.activeDoc().history.entries; return e[e.length - 1].label === l && !window.__yelu.ui().task; }, l, { timeout: 180000 });
const px = (x, y) => ev(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
const selPx = async (x, y) => (await ev(([x, y]) => { const d = window.__yelu.activeDoc(); return d.compositor.samplePixel(window.__yelu.compile(d.state, { selectionView: true }), x, y); }, [x, y]))[0];
const lum = (p) => 0.3 * p[0] + 0.59 * p[1] + 0.11 * p[2];
const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0 + 2]];

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const bg = lum(await px(500, 500));

  // ---------- gereedschapsgroep J ----------
  for (const want of ['spot', 'remove', 'heal', 'patch', 'camove', 'redeye']) {
    await win.keyboard.press('j');
    ok((await tool()) === want, `J: ${want}`);
  }

  // ---------- patch (bron) ----------
  await ev(() => window.__yelu.setUi({ tool: 'patch', patch: { mode: 'source' } }));
  await dragDoc(win, square(285, 285, 375, 375), { steps: 4 });
  await waitLabel('Lassoselectie');
  await win.waitForTimeout(300);
  await dragDoc(win, [[330, 330], [330, 480], [330, 530]], { steps: 6 });
  await waitLabel('Patch');
  const p1 = lum(await px(330, 330));
  ok(Math.abs(p1 - bg) < 0.08, `patch: de zwarte vlek is vervangen door de omgeving (${p1.toFixed(2)} vs achtergrond ${bg.toFixed(2)})`);
  await shot(win, 'retouch4-01-patch');
  await win.keyboard.press('Control+d');

  // ---------- inhoudbewust vullen ----------
  await ev(() => window.__yelu.setUi({ tool: 'marquee' }));
  await dragDoc(win, [[290, 690], [360, 760]]);
  await waitLabel('Rechthoekige selectie');
  await win.keyboard.press('Shift+Backspace');
  await waitLabel('Inhoudbewust vullen');
  const p2 = lum(await px(325, 725));
  ok(Math.abs(p2 - bg) < 0.08, `inhoudbewust vullen haalt de vlek weg (${p2.toFixed(2)})`);
  ok(Math.abs(lum(await px(500, 725)) - bg) < 0.08, 'buiten de selectie verandert niets');
  await shot(win, 'retouch4-02-vullen');
  await win.keyboard.press('Control+d');

  // ---------- inhoudbewust verplaatsen ----------
  await ev(() => window.__yelu.setUi({ tool: 'camove', caMove: { mode: 'move', adapt: true } }));
  await dragDoc(win, square(825, 425, 975, 575), { steps: 4 });
  await waitLabel('Lassoselectie');
  await win.waitForTimeout(300);
  await dragDoc(win, [[900, 500], [1000, 500], [1100, 500]], { steps: 6 });
  await waitLabel('Inhoudbewust verplaatsen');
  const old = await px(900, 500), neu = await px(1100, 500);
  ok(old[2] - old[0] < 0.1, `de oude plek is opgevuld (rgb ${old.slice(0, 3).map((v) => v.toFixed(2)).join(',')})`);
  ok(neu[2] - neu[0] > 0.4, `het voorwerp staat op de nieuwe plek (rgb ${neu.slice(0, 3).map((v) => v.toFixed(2)).join(',')})`);
  ok((await selPx(1100, 500)) > 0.9 && (await selPx(900, 470)) < 0.1, 'de selectie is mee verplaatst');
  await shot(win, 'retouch4-03-verplaatsen');
  await win.keyboard.press('Control+d');

  // ---------- rode ogen ----------
  await ev(() => window.__yelu.setUi({ tool: 'redeye', redEye: { pupil: 50, darken: 50 } }));
  const before = await px(1300, 250);
  const q = await docToPage(win, 1300, 250);
  await win.mouse.click(q[0], q[1]);
  await waitLabel('Rode ogen');
  const after = await px(1300, 250);
  ok(before[0] - before[1] > 0.5 && after[0] - after[1] < 0.15 && lum(after) < 0.35, `rode pupil wordt donker en neutraal (${before.slice(0, 3).map((v) => v.toFixed(2))} → ${after.slice(0, 3).map((v) => v.toFixed(2))})`);
  const white = await px(1280, 250);
  ok(white[0] > 0.85 && white[1] > 0.85, 'het oogwit blijft wit');
  // klik naast een oog: niets veranderd, wel een melding
  const n = (await labels()).length;
  const q2 = await docToPage(win, 600, 150);
  await win.mouse.click(q2[0], q2[1]);
  await win.waitForTimeout(1500);
  await win.waitForFunction(() => !window.__yelu.ui().task, null, { timeout: 60000 });
  ok((await labels()).length === n, 'klik zonder rood oog verandert niets');
  await shot(win, 'retouch4-04-rode-ogen');

  ok(errors.length === 0, 'geen fouten in de console' + (errors.length ? ': ' + errors.join(' | ') : ''));
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'retouch4-fout').catch(() => {});
} finally {
  app.process().kill('SIGKILL');
}
process.exit(failed() ? 1 : 0);
