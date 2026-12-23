// End-to-end test fase 6: generatief vullen en uitbreiden (SD 1.5 Inpainting, lokaal).
// Gebruik: YELU_MODELS_DIR=<map met sd15-inpaint> xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-genfill6.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, compositePixel, dragDoc, tmp } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
const small = path.join(tmp, 'klein.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
im.thumbnail((800, 800), Image.LANCZOS)
im.save(sys.argv[2])
`, photo, small]);

let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const state = () => ev(() => { const s = window.__yelu.activeDoc().state; return { w: s.width, h: s.height, n: s.layers.length, names: s.layers.map((l) => l.name) }; });
const pickFast = async () => {
  await win.locator('.modal textarea').fill('');
  await win.locator('.modal select:has(option[value="snel"])').selectOption('snel');
};

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), small);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const { w: W, h: H } = await state();
  console.log(`     foto ${W}×${H}`);

  // ---------- vullen: zonder selectie een duidelijke melding ----------
  await ev(() => window.__yelu.run('edit.genFill'));
  ok((await ev(() => window.__yelu.ui().dialog)) === null, 'zonder selectie opent het venster niet');

  // ---------- vullen met selectie ----------
  await win.keyboard.press('m');
  const box = [Math.round(W * 0.4), Math.round(H * 0.4), Math.round(W * 0.6), Math.round(H * 0.62)];
  await dragDoc(win, [[box[0], box[1]], [box[2], box[3]]]);
  await waitIdle(win);
  const mid = [Math.round((box[0] + box[2]) / 2), Math.round((box[1] + box[3]) / 2)];
  const far = [10, 10];
  const before = await compositePixel(win, ...mid);
  const farBefore = await compositePixel(win, ...far);
  await ev(() => window.__yelu.run('edit.genFill'));
  await win.waitForSelector('.modal textarea');
  await pickFast();
  let t = Date.now();
  await win.locator('.modal button.primary').click();
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current.layers.length === 2, null, { timeout: 900000 });
  await waitIdle(win);
  console.log(`     generatief vullen (15 stappen): ${Date.now() - t} ms`);
  const s1 = await state();
  ok(s1.n === 2 && s1.names[0].startsWith('Generatief'), `nieuwe laag bovenaan (${s1.names.join(', ')})`);
  const after = await compositePixel(win, ...mid);
  const diff = [0, 1, 2].reduce((s, c) => s + Math.abs(after[c] - before[c]), 0);
  ok(diff > 0.02, `binnen de selectie is er nieuw beeld (verschil ${diff.toFixed(3)})`);
  const farAfter = await compositePixel(win, ...far);
  ok([0, 1, 2].every((c) => Math.abs(farAfter[c] - farBefore[c]) < 0.002), 'ver buiten de selectie onveranderd');
  await ev(() => window.__yelu.run('select.deselect'));
  await shot(win, 'genfill6-01-vullen');
  await ev(() => window.__yelu.run('edit.undo'));
  await ev(() => window.__yelu.run('edit.undo'));
  await waitIdle(win);
  ok((await state()).n === 1, 'ongedaan maken haalt de laag weg');

  // ---------- uitbreiden: 25 % rechts ----------
  await ev(() => window.__yelu.run('image.genExpand'));
  await win.waitForSelector('.modal textarea');
  const nums = win.locator('.modal input[type=number]');
  await nums.nth(0).fill('0');
  await nums.nth(1).fill('25');
  await nums.nth(2).fill('0');
  await nums.nth(3).fill('0');
  await pickFast();
  t = Date.now();
  await win.locator('.modal button.primary').click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 2 && !window.__yelu.ui().task, null, { timeout: 900000 });
  await waitIdle(win);
  console.log(`     generatief uitbreiden: ${Date.now() - t} ms`);
  const s2 = await state();
  const EW = W + Math.round(W * 0.25);
  ok(s2.w === EW && s2.h === H && s2.n === 2, `nieuw document ${s2.w} × ${s2.h} met ${s2.n} lagen (${s2.names.join(', ')})`);
  const edge = await compositePixel(win, EW - 5, Math.round(H / 2));
  ok(edge[3] > 0.99, `nieuwe rand is gevuld en dekkend (alfa ${edge[3].toFixed(2)})`);
  const inside = await compositePixel(win, 10, 10);
  ok([0, 1, 2].every((c) => Math.abs(inside[c] - farBefore[c]) < 0.004), 'foto zelf ongewijzigd in het nieuwe document');
  await shot(win, 'genfill6-02-uitbreiden');
  ok((await ev(() => window.__yelu.ui().docs[0].state.width)) === W, 'origineel ongewijzigd');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'genfill6-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
