// End-to-end test fase 7: selecteren met tekst, mensen verwijderen, schittering.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-ai7.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
process.env.YELU_MODELS_DIR ??= '/tmp/claude-0/models';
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
  const selPx = async (x, y) => (await ev(([x, y]) => { const d = window.__yelu.activeDoc(); return d.compositor.samplePixel(window.__yelu.compile(d.state, { selectionView: true }), x, y); }, [x, y]))[0];
  // selecteren met tekst (Nederlands woord)
  await ev(() => window.__yelu.run('select.text'));
  await win.locator('.modal.floating input:not([type])').fill('tafel');
  ok((await win.locator('.modal.floating .hint').first().textContent()).includes('table'), 'tafel wordt vertaald naar table');
  const t0 = Date.now();
  await win.locator('.modal.floating button.primary').click();
  await win.waitForFunction(() => !!window.__yelu.activeDoc().history.current.selection, null, { timeout: 180000 });
  await waitIdle(win);
  console.log(`tekstselectie ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const inT = await selPx(W * 0.6, H * 0.75), outT = await selPx(W * 0.1, H * 0.1);
  ok(inT > 0.5 && outT < 0.5, `tafel geselecteerd (binnen ${inT.toFixed(2)}, buiten ${outT.toFixed(2)})`);
  await shot(win, 'ai7-tafel');
  // schittering verminderen in een stuk van de muur
  await ev(() => window.__yelu.run('select.deselect'));
  await ev(([W, H]) => window.__yelu.selectRect?.(W * 0.62, H * 0.2, W * 0.18, H * 0.2), [W, H]);
  if (!(await ev(() => !!window.__yelu.activeDoc().history.current.selection))) {
    await ev(() => window.__yelu.setUi({ tool: 'marquee' }));
    await dragDoc(win, [[W * 0.62, H * 0.2], [W * 0.8, H * 0.4]]);
    await waitIdle(win);
  }
  ok(await ev(() => !!window.__yelu.activeDoc().history.current.selection), 'rechthoek geselecteerd');
  const g0 = await compositePixel(win, W * 0.72, H * 0.3);
  await ev(() => window.__yelu.run('edit.glare'));
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  await win.locator('.modal.floating button.primary').click();
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 180000 });
  await waitIdle(win);
  const g1 = await compositePixel(win, W * 0.72, H * 0.3);
  ok(Math.abs(g0[0] - g1[0]) > 0.005, `schittering: pixel veranderd (${g0[0].toFixed(3)} → ${g1[0].toFixed(3)})`);
  await shot(win, 'ai7-schittering');
  // mensen verwijderen: geen mensen in deze foto
  await ev(() => window.__yelu.run('select.deselect'));
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  await ev(() => window.__yelu.run('edit.removePeople'));
  await win.waitForTimeout(1000);
  await waitIdle(win);
  const toastTxt = await win.locator('.toast').allTextContents();
  ok(toastTxt.some((t) => t.includes('geen mensen')) || (await ev(() => window.__yelu.activeDoc().history.current !== window.__h0)), 'mensen verwijderen loopt (hier: ' + (toastTxt.find((t) => /mensen/.test(t)) ?? 'resultaat') + ')');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'ai7-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
