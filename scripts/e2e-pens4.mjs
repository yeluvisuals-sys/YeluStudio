// End-to-end test fase 4: vrije pen, krommingspen, ankerpunten toevoegen/verwijderen/omzetten en padselectie.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-pens4.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot, docToPage, dragDoc } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const tool = () => ev(() => window.__yelu.ui().tool);
const last = () => ev(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label; });
const activePath = () => ev(() => window.__yelu.activeDoc().activePath);
const clickDoc = async (x, y, mods = []) => {
  const [px, py] = await docToPage(win, x, y);
  for (const m of mods) await win.keyboard.down(m);
  await win.mouse.click(px, py);
  for (const m of mods) await win.keyboard.up(m);
  await win.waitForTimeout(60);
};
const bezAt = (a, b, t) => {
  const u = 1 - t;
  return [0, 1].map((c) => u * u * u * a.p[c] + 3 * u * u * t * a.o[c] + 3 * u * t * t * b.i[c] + t * t * t * b.p[c]);
};

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);

  // ---------- P-groep ----------
  for (const want of ['pen', 'freepen', 'curvpen', 'addanchor', 'delanchor', 'convert']) {
    await win.keyboard.press('p');
    ok((await tool()) === want, `P: ${want}`);
  }
  await win.keyboard.press('a');
  ok((await tool()) === 'pathsel', 'A: padselectie');

  // ---------- vrije pen: een cirkel ----------
  await ev(() => window.__yelu.setUi({ tool: 'freepen' }));
  const C = [1500, 1000], R = 400;
  const circle = Array.from({ length: 121 }, (_, k) => [C[0] + R * Math.cos((k / 120) * 2 * Math.PI), C[1] + R * Math.sin((k / 120) * 2 * Math.PI)]);
  await dragDoc(win, circle, { steps: 1 });
  await win.waitForTimeout(200);
  let p = await activePath();
  const sp = p?.subpaths[0];
  ok((await last()).toLowerCase().includes('vrije pen'), `vrije pen in de geschiedenis (${await last()})`);
  ok(sp?.closed && sp.anchors.length >= 4 && sp.anchors.length < 40, `vrije pen: gesloten pad met ${sp?.anchors.length} punten in plaats van 120`);
  let worst = 0;
  for (let k = 0; k < sp.anchors.length; k++) {
    const a = sp.anchors[k], b = sp.anchors[(k + 1) % sp.anchors.length];
    for (const t of [0.25, 0.5, 0.75]) {
      const q = bezAt(a, b, t);
      worst = Math.max(worst, Math.abs(Math.hypot(q[0] - C[0], q[1] - C[1]) - R));
    }
  }
  ok(worst < 12, `vrije pen volgt de getekende cirkel (grootste afwijking ${worst.toFixed(1)} px)`);
  await shot(win, 'pens4-01-vrije-pen');

  // ---------- krommingspen ----------
  await ev(() => window.__yelu.setUi({ tool: 'curvpen' }));
  const pts = [[400, 2000], [900, 1700], [1400, 2000], [1900, 1700]];
  for (const q of pts) await clickDoc(...q);
  await win.keyboard.press('Enter');
  p = await activePath();
  let cs = p.subpaths[p.subpaths.length - 1];
  ok(cs.anchors.length === 4 && cs.anchors.every((a, k) => Math.hypot(a.p[0] - pts[k][0], a.p[1] - pts[k][1]) < 3), 'krommingspen: de lijn gaat door de vier aangeklikte punten');
  const m = cs.anchors[1];
  ok(Math.hypot(m.o[0] - m.p[0], m.o[1] - m.p[1]) > 20 && Math.abs((m.i[0] - m.p[0]) * (m.o[1] - m.p[1]) - (m.i[1] - m.p[1]) * (m.o[0] - m.p[0])) < 1, 'krommingspen: vloeiende punten (handgrepen op één lijn)');
  await shot(win, 'pens4-02-krommingspen');

  // ---------- ankerpunt toevoegen / verwijderen / omzetten ----------
  const sub = p.subpaths.length - 1;
  const mid = bezAt(cs.anchors[1], cs.anchors[2], 0.5);
  await ev(() => window.__yelu.setUi({ tool: 'addanchor' }));
  await clickDoc(...mid);
  p = await activePath();
  ok(p.subpaths[sub].anchors.length === 5 && (await last()) === 'Ankerpunt toevoegen', 'ankerpunt toevoegen op de lijn');
  await ev(() => window.__yelu.setUi({ tool: 'delanchor' }));
  await clickDoc(...mid);
  p = await activePath();
  ok(p.subpaths[sub].anchors.length === 4 && (await last()) === 'Ankerpunt verwijderen', 'ankerpunt verwijderen');
  await ev(() => window.__yelu.setUi({ tool: 'convert' }));
  await clickDoc(...pts[2]);
  p = await activePath();
  const c2 = p.subpaths[sub].anchors[2];
  ok(Math.hypot(c2.o[0] - c2.p[0], c2.o[1] - c2.p[1]) < 1e-6 && (await last()) === 'Punt omzetten', 'punt omzetten: vloeiend wordt hoekpunt');
  await dragDoc(win, [pts[2], [pts[2][0] + 150, pts[2][1]], [pts[2][0] + 250, pts[2][1]]], { steps: 6 });
  p = await activePath();
  const c3 = p.subpaths[sub].anchors[2];
  ok(Math.abs(c3.o[0] - (pts[2][0] + 250)) < 15 && Math.abs(c3.i[0] - (pts[2][0] - 250)) < 15, 'punt omzetten: slepen trekt nieuwe handgrepen');

  // ---------- padselectie: hele subpad verslepen ----------
  await ev(() => window.__yelu.setUi({ tool: 'pathsel' }));
  const before = (await activePath()).subpaths[0].anchors.map((a) => a.p);
  const other = (await activePath()).subpaths[sub].anchors[0].p;
  const onLine = [C[0] + R, C[1]];
  await dragDoc(win, [onLine, [onLine[0] + 100, onLine[1] + 50], [onLine[0] + 200, onLine[1] + 100]], { steps: 6 });
  p = await activePath();
  const moved = p.subpaths[0].anchors.map((a, k) => [a.p[0] - before[k][0], a.p[1] - before[k][1]]);
  ok(moved.every((d) => Math.abs(d[0] - 200) < 8 && Math.abs(d[1] - 100) < 8), 'padselectie verplaatst het hele subpad');
  ok(p.subpaths[sub].anchors[0].p[0] === other[0] && p.subpaths[sub].anchors[0].p[1] === other[1], 'het andere subpad blijft staan');
  ok((await last()) === 'Pad verplaatsen', 'padselectie in de geschiedenis');
  await shot(win, 'pens4-03-padselectie');

  ok(errors.length === 0, 'geen fouten in de console' + (errors.length ? ': ' + errors.join(' | ') : ''));
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'pens4-fout').catch(() => {});
} finally {
  app.process().kill('SIGKILL');
}
process.exit(failed() ? 1 : 0);
