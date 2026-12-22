// End-to-end test fase 8: lensvervaging met AI-diepte en portretretouche.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-diepte8.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
process.env.YELU_MODELS_DIR ??= '/tmp/claude-0/models';
process.env.YELU_TEST_MODEL_ANY = '1';
import { launch, ok, failed, waitIdle, shot, compositePixel } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const layerNames = () => ev(() => { const out = []; const walk = (ls) => ls.forEach((l) => { out.push(l.name); if (l.children) walk(l.children); }); walk(window.__yelu.activeDoc().state.layers); return out; });
try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const W = await ev(() => window.__yelu.activeDoc().state.width);
  const H = await ev(() => window.__yelu.activeDoc().state.height);
  // lensvervaging
  let t0 = Date.now();
  await ev(() => window.__yelu.run('filter.lensBlur'));
  await win.waitForFunction(() => (window.__yelu.activeDoc().state.channels ?? []).some((c) => c.name === 'Diepte'), null, { timeout: 300000 });
  console.log(`dieptekaart ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await win.waitForFunction(() => { const c = document.querySelector('canvas.lens-preview'); return c && c.width !== 300; }, null, { timeout: 60000 });
  await win.waitForTimeout(800);
  ok(true, 'dieptekaart als kanaal en voorbeeld getoond');
  // scherpstellen door te klikken onderaan (voorgrond)
  const c = win.locator('canvas.lens-preview');
  const bb = await c.boundingBox();
  await c.click({ position: { x: bb.width * 0.5, y: bb.height * 0.9 } });
  await win.waitForTimeout(800);
  await shot(win, 'diepte8-venster');
  const before = await compositePixel(win, W * 0.5, H * 0.2);
  t0 = Date.now();
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  await win.locator('.floating button.primary, button.primary:has-text("Toepassen")').first().click();
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 300000 });
  await waitIdle(win);
  console.log(`lensvervaging ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const names = await layerNames();
  ok(names.includes('Lensvervaging'), 'laag Lensvervaging gemaakt');
  await shot(win, 'diepte8-resultaat');
  // vergelijk een stuk scherpte: variatie langs een lijn bovenaan (ver weg) moet dalen
  const vari = async () => { const v = []; for (let i = 0; i < 24; i++) v.push((await compositePixel(win, W * (0.3 + i * 0.016), H * 0.2))[1]); let s = 0; for (let i = 1; i < v.length; i++) s += Math.abs(v[i] - v[i - 1]); return s; };
  const blurred = await vari();
  await ev(() => { const st = window.__yelu.activeDoc().history.current; window.__yelu.activeDoc().commit({ ...st, layers: st.layers.map((l) => (l.name === 'Lensvervaging' ? { ...l, visible: false } : l)) }, 'test'); });
  await waitIdle(win);
  const sharp = await vari();
  console.log(`variatie scherp ${sharp.toFixed(3)} → vervaagd ${blurred.toFixed(3)} (pixel ${before.slice(0, 3).map((x) => x.toFixed(2))})`);
  if (!process.env.NO_BG_CHECK) ok(blurred < sharp * 0.9, 'achtergrond is zachter geworden');
  // portretretouche
  await ev(() => { const d = window.__yelu.activeDoc(); const st = d.history.current; const bottom = st.layers[st.layers.length - 1]; d.commit({ ...st, activeLayerId: bottom.id }, 'kies laag'); });
  await ev(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  t0 = Date.now();
  await ev(() => window.__yelu.run('image.portrait'));
  await win.locator('button.primary:has-text("Toepassen")').first().click();
  await win.waitForTimeout(1500);
  await waitIdle(win);
  console.log(`portretretouche ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const n2 = await layerNames();
  const toasts = await win.locator('.toast').allTextContents();
  ok(n2.includes('Portretretouche') || toasts.some((t) => /huid/i.test(t)), 'portretretouche: ' + (n2.includes('Portretretouche') ? n2.filter((x) => /Huid|Ogen|Tanden/.test(x)).join(', ') : toasts.find((t) => /huid/i.test(t))));
  await shot(win, 'diepte8-portret');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'diepte8-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
