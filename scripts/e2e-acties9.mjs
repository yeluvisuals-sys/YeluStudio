// End-to-end test fase 9: penseelstreken en toverstaf in acties, momentopnames in het projectbestand,
// gezichtsschuiven in Uitvloeien en opslagtijden.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-acties9.mjs [portret.jpg]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, dragDoc, docToPage, tmp } from './e2e-lib.mjs';

const make = (name, w, h) => {
  const p = path.join(tmp, name);
  execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
w, h = int(sys.argv[2]), int(sys.argv[3])
im = Image.new('RGB', (w, h), (60, 70, 90))
ImageDraw.Draw(im).rectangle((w * 0.6, h * 0.2, w * 0.9, h * 0.6), fill=(200, 60, 60))
im.save(sys.argv[1])
`, p, String(w), String(h)]);
  return p;
};
const a = make('klein.png', 1200, 800), b = make('groot.png', 2400, 1600);
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const open = async (p, n) => {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), p);
  await win.waitForFunction((k) => window.__yelu.ui().docs.length === k, n, { timeout: 120000 });
  await waitIdle(win);
};
const px = (x, y) => ev(async ([x, y]) => { const d = window.__yelu.activeDoc(); return (await d.compositor.samplePixel(d.program, Math.floor(x), Math.floor(y))).map((v) => +v.toFixed(2)); }, [x, y]);
const sel = (x, y) => ev(async ([x, y]) => { const d = window.__yelu.activeDoc(); return d.state.selection ? (await d.compositor.samplePixel(window.__yelu.compile(d.state, { selectionView: true }), x, y))[0] : null; }, [x, y]);
const settled = () => win.waitForFunction(() => { const d = window.__yelu.activeDoc(); return !d.painting && !window.__yelu.ui().task; }, null, { timeout: 60000 });

try {
  await open(a, 1);
  await ev(() => { const u = window.__yelu.ui(); window.__yelu.setUi({ fg: '#00ff00', brush: { ...u.brush, size: 60, hardness: 1, opacity: 1, flow: 1 } }); });
  await ev(() => window.__yelu.automation().then((m) => m.startRecording('Streken')));
  await ev(() => window.__yelu.setUi({ tool: 'brush' }));
  await dragDoc(win, [[100, 100], [400, 100], [400, 300]]);
  await settled();
  await ev(() => window.__yelu.setUi({ tool: 'wand' }));
  const c = await docToPage(win, 900, 300);
  await win.mouse.click(c[0], c[1]);
  await win.waitForFunction(() => !!window.__yelu.activeDoc().state.selection && !window.__yelu.ui().task, null, { timeout: 60000 });
  const saved = await ev(() => window.__yelu.automation().then((m) => m.stopRecording()));
  ok(saved.steps.map((s) => s.type).join() === 'stroke,wand', `streek en toverstaf opgenomen (${saved.steps.map((s) => s.nl).join(' | ')})`);

  await open(b, 2);
  await ev((id) => window.__yelu.playActionOnActive(id), saved.id);
  await waitIdle(win);
  await settled();
  const on = await px(500, 200), edge = await px(500, 250), off = await px(500, 280);
  ok(on[1] > 0.9 && on[0] < 0.1 && edge[1] > 0.9 && off[1] < 0.5, `streek staat op dezelfde plaats en is mee vergroot (${JSON.stringify([on, edge, off])})`);
  ok((await sel(1800, 600)) > 0.5 && (await sel(200, 1500)) < 0.5, 'de toverstaf selecteert hetzelfde vlak');
  await shot(win, 'acties9-01-afgespeeld');

  // ---------- momentopname in het project ----------
  await ev(() => window.__yelu.activeDoc().snapshot('Met streek'));
  await ev(() => window.__yelu.run('select.deselect'));
  await waitIdle(win);
  await ev(() => window.__yelu.run('edit.flipH'));
  await win.waitForFunction(() => { const d = window.__yelu.activeDoc(); return /spiegel/i.test(d.history.entries[d.history.index].label) && !window.__yelu.ui().task; }, null, { timeout: 60000 });
  await win.waitForTimeout(300);
  const file = path.join(tmp, 'snap.yelu');
  const t = await ev(async (p) => { const t0 = performance.now(); await window.__yelu.activeDoc().saveProject(p); return performance.now() - t0; }, file);
  ok(fs.existsSync(file) && !(await ev(() => window.__yelu.activeDoc().dirty)), `project bewaard in ${Math.round(t)} ms (${Math.round(fs.statSync(file).size / 1024)} kB)`);
  await ev(() => window.__yelu.activeDoc().snapshot('Later'));
  ok(await ev(() => window.__yelu.activeDoc().dirty), 'een nieuwe momentopname telt als niet bewaard');
  await open(file, 3);
  ok((await ev(() => window.__yelu.activeDoc().history.snapshots.map((s) => s.label).join())) === 'Met streek', 'de momentopname zit in het projectbestand');
  ok(!(await ev(() => window.__yelu.activeDoc().dirty)), 'pas geopend = niets te bewaren');
  ok((await px(500, 200))[1] < 0.5, 'het project opent met de laatste toestand (gespiegeld)');
  await ev(() => window.__yelu.activeDoc().restoreSnapshot(0));
  await win.waitForTimeout(500);
  ok((await px(500, 200))[1] > 0.9, 'teruggaan naar de momentopname werkt na heropenen');

  // ---------- gezicht in Uitvloeien ----------
  const face = process.argv[2];
  if (face) {
    await open(path.resolve(face), 4);
    await ev(() => window.__yelu.run('filter.liquify'));
    await win.waitForSelector('.liquify-face', { timeout: 60000 });
    ok(true, 'Uitvloeien vindt het gezicht');
    const before = await ev(() => [...document.querySelectorAll('.liquify-face input[type=range]')].length);
    ok(before === 11, `${before} gezichtsschuiven`);
    await win.keyboard.press('Escape');
  }
  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
} catch (e) {
  ok(false, String(e?.stack ?? e).slice(0, 600));
  await shot(win, 'acties9-fout').catch(() => {});
}
await ev(async () => { for (const d of window.__yelu.ui().docs) await d.close(); window.__yelu.setUi({ docs: [], activeId: null }); }).catch(() => {});
await app.close();
console.log(failed() ? `${failed()} fout(en)` : 'alles in orde');
process.exit(failed() ? 1 : 0);
