// End-to-end test fase 7: meerdere lagen selecteren, samen verplaatsen, samenvoegen, stempelen, plat maken.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-lagen7.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot, compositePixel, dragDoc } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const n = () => ev(() => window.__yelu.activeDoc().state.layers.length);
const mark = () => ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
const changed = () => win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 120000 });
const run = async (id) => { await mark(); await ev((i) => void window.__yelu.run(i), id); await changed(); await waitIdle(win); };
const near = (a, b) => [0, 1, 2].every((c) => Math.abs(a[c] - b[c]) < 0.02);
try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  await run('layer.duplicate');
  await run('layer.duplicate');
  ok((await n()) === 3, 'drie lagen');
  const rows = win.locator('.layer-row');
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ['Control'] });
  const sel = await ev(() => window.__yelu.activeDoc().selectedLayerIds().length);
  ok(sel === 2, `Ctrl-klik selecteert twee lagen (${sel})`);
  ok((await win.locator('.layer-row.picked').count()) >= 1, 'geselecteerde lagen zijn gemarkeerd');
  const src = await compositePixel(win, 100, 100);
  await ev(() => window.__yelu.ui().setTool?.('move'));
  await win.keyboard.press('v');
  await mark();
  await dragDoc(win, [[100, 100], [140, 130]]);
  await changed();
  await waitIdle(win);
  const dst = await compositePixel(win, 140, 130);
  ok(near(src, dst), `twee lagen samen verplaatst (${src.map((v) => v.toFixed(2))} → ${dst.map((v) => v.toFixed(2))})`);
  ok((await n()) === 3, 'verplaatsen houdt drie lagen');
  await shot(win, 'lagen7-verplaatst');
  await run('layer.mergeDown');
  ok((await n()) === 2, 'Ctrl+E voegt de twee geselecteerde lagen samen');
  ok(near(await compositePixel(win, 140, 130), dst), 'samenvoegen verandert het beeld niet');
  await run('layer.stampVisible');
  ok((await n()) === 3, 'stempelen voegt een laag toe');
  await run('layer.flatten');
  ok((await n()) === 1, 'plat maken laat één laag over');
  ok(near(await compositePixel(win, 140, 130), dst), 'plat maken verandert het beeld niet');
  await run('edit.undo');
  await run('edit.undo');
  await run('edit.undo');
  ok((await n()) === 3, 'ongedaan maken herstelt de lagen');
  await win.locator('.layer-row').nth(0).click();
  await win.locator('.layer-row').nth(2).click({ modifiers: ['Shift'], force: true });
  await run('layer.delete');
  ok((await n()) === 0 || (await n()) === 1, 'Shift-klik + verwijderen haalt een reeks lagen weg');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'lagen7-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
