// End-to-end test fase 7: vastgoed (ramen ophalen, dag naar avond) en mensen verwijderen.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-vastgoed7.mjs <foto met mensen> <buitenfoto met lucht>
import fs from 'node:fs';
import path from 'node:path';
process.env.YELU_MODELS_DIR ??= '/tmp/claude-0/models';
import { launch, ok, failed, waitIdle, shot, compositePixel, dragDoc } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
const outdoor = path.resolve(process.argv[3] ?? '');
if (!fs.existsSync(photo) || !fs.existsSync(outdoor)) throw new Error('geef twee foto\'s mee');
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const layerNames = () => ev(() => { const out = []; const walk = (ls) => ls.forEach((l) => { out.push(l.name); if (l.children) walk(l.children); }); walk(window.__yelu.activeDoc().state.layers); return out; });
try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const W = await ev(() => window.__yelu.activeDoc().state.width);
  const H = await ev(() => window.__yelu.activeDoc().state.height);
  // mensen verwijderen
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  let t0 = Date.now();
  await ev(() => window.__yelu.run('edit.removePeople'));
  await win.waitForTimeout(1500);
  await waitIdle(win);
  console.log(`mensen verwijderen ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const changed = await ev(() => window.__yelu.activeDoc().history.current !== window.__h0);
  ok(changed, 'mensen gevonden en weggevuld');
  await shot(win, 'vastgoed7-mensen');
  await ev(() => window.__yelu.run('select.deselect'));
  // ramen ophalen
  t0 = Date.now();
  await ev(() => window.__yelu.run('image.windowPull'));
  await win.waitForTimeout(1500);
  await waitIdle(win);
  console.log(`ramen ophalen ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const names = await layerNames();
  const toasts = await win.locator('.toast').allTextContents();
  ok(names.includes('Ramen ophalen') || toasts.some((t) => /ramen/i.test(t)), 'ramen ophalen: ' + (names.includes('Ramen ophalen') ? 'belichtingslaag gemaakt' : toasts.find((t) => /ramen/i.test(t))));
  await shot(win, 'vastgoed7-ramen');
  // dag naar avond op een buitenfoto
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), outdoor);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 2, null, { timeout: 120000 });
  await waitIdle(win);
  const W2 = await ev(() => window.__yelu.activeDoc().state.width);
  const H2 = await ev(() => window.__yelu.activeDoc().state.height);
  const s0 = await compositePixel(win, W2 * 0.5, H2 * 0.08), g0 = await compositePixel(win, W2 * 0.5, H2 * 0.85);
  t0 = Date.now();
  await ev(() => window.__yelu.run('image.dusk'));
  await win.waitForFunction(() => (window.__yelu.activeDoc().state.layers[0]?.name ?? '') === 'Dag naar avond', null, { timeout: 300000 });
  await waitIdle(win);
  console.log(`dag naar avond ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const s1 = await compositePixel(win, W2 * 0.5, H2 * 0.08), g1 = await compositePixel(win, W2 * 0.5, H2 * 0.85);
  const f = (p) => p.slice(0, 3).map((v) => v.toFixed(2)).join(',');
  ok(s1[2] > s1[0] && s1[0] + s1[1] + s1[2] < s0[0] + s0[1] + s0[2], `lucht wordt avondblauw (${f(s0)} → ${f(s1)})`);
  ok(g1[0] + g1[1] + g1[2] < (g0[0] + g0[1] + g0[2]) * 0.8, `voorgrond donkerder (${f(g0)} → ${f(g1)})`);
  await shot(win, 'vastgoed7-avond');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'vastgoed7-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
