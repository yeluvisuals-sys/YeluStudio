// End-to-end test fase 7: marionet en inhoudbewust schalen.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-vervorm7.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot, compositePixel, dragDoc } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const W = await ev(() => window.__yelu.activeDoc().state.width);
  const H = await ev(() => window.__yelu.activeDoc().state.height);
  const before = [await compositePixel(win, W * 0.2, H * 0.5), await compositePixel(win, W * 0.8, H * 0.3)];
  await ev(() => window.__yelu.run('edit.puppet'));
  await win.waitForFunction(() => { const c = document.querySelector('.puppet-canvas'); return c && c.width !== 300; }, null, { timeout: 60000 });
  await waitIdle(win);
  const box = await win.locator('.puppet-canvas').boundingBox();
  const at = (fx, fy) => [box.x + (box.width * (0.25 + fx)) / 1.5, box.y + (box.height * (0.25 + fy)) / 1.5];
  let p = at(0.2, 0.5);
  await win.mouse.click(p[0], p[1]);
  p = at(0.8, 0.5);
  await win.mouse.move(p[0], p[1]);
  await win.mouse.down();
  const q = at(0.8, 0.3);
  await win.mouse.move(q[0], q[1], { steps: 6 });
  await win.mouse.up();
  await shot(win, 'vervorm7-spelden');
  ok((await win.locator('.raw-footer .dim').textContent()).includes('2 spelden'), 'twee spelden gezet: ' + JSON.stringify(box));
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  await win.locator('.raw-footer button.primary').click();
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 120000 });
  await waitIdle(win);
  const after = [await compositePixel(win, W * 0.2, H * 0.5), await compositePixel(win, W * 0.8, H * 0.3)];
  const diff = (a, b) => Math.max(...a.slice(0, 3).map((v, i) => Math.abs(v - b[i])));
  ok(diff(before[0], after[0]) < 0.03, `vaste speld blijft op zijn plek (${diff(before[0], after[0]).toFixed(3)})`);
  ok(diff(before[1], after[1]) > 0.02 || diff(await compositePixel(win, W * 0.8, H * 0.5), before[1]) < 0.06, 'getrokken deel is verschoven');
  const label = await ev(() => window.__yelu.activeDoc().history.current.label ?? '');
  await shot(win, 'vervorm7-marionet');
  // inhoudbewust schalen naar 70% breedte
  await ev(() => window.__yelu.run('edit.caScale'));
  await win.locator('.modal.floating button.primary').click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 2, null, { timeout: 180000 });
  await waitIdle(win);
  const nw = await ev(() => window.__yelu.activeDoc().state.width);
  const nh = await ev(() => window.__yelu.activeDoc().state.height);
  ok(nw === Math.round(W * 0.7) && nh === H, `nieuw document ${nw}×${nh} (verwacht ${Math.round(W * 0.7)}×${H})`);
  const c = await compositePixel(win, nw / 2, nh / 2);
  ok(c[3] > 0.99, 'resultaat is gevuld');
  await shot(win, 'vervorm7-schalen');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'vervorm7-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
