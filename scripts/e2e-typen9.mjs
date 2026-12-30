// End-to-end test: in elk venster met een tekstvak blijft de cursor staan tijdens het typen.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-typen9.mjs <foto>
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot } from './e2e-lib.mjs';

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const VELD = '.modal textarea, .modal input:not([type]), .modal input[type=text], .modal input[type=number], .modal input[type=search]';
try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), path.resolve(process.argv[2]));
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  // de opdracht letter voor letter, zoals een mens typt, zonder eerst in het vak te klikken
  await win.keyboard.press('Control+Alt+p');
  await win.waitForSelector('.prompt-dialog');
  await win.waitForTimeout(300);
  await win.keyboard.type('iets warmer en een vignet', { delay: 30 });
  ok((await win.locator('.prompt-dialog textarea').inputValue()) === 'iets warmer en een vignet', 'opdracht typen zonder terug te klikken');
  await win.keyboard.press('Escape');
  ok((await win.locator('.prompt-dialog').count()) === 0, 'Escape sluit het venster');
  // alle andere vensters
  let n = 0;
  for (const id of process.env.VENSTERS?.split(',') ?? ['new', 'prefs', 'export', 'batch', 'social', 'gallery', 'tether', 'print', 'genFill', 'genExpand', 'textSelect', 'shortcuts', 'freqSep', 'makePath', 'layerStyle', 'filter']) {
    await ev((id) => {
      const u = window.__yelu;
      u.setUi({ dialog: id, ...(id === 'filter' ? { filterDialog: { id: 'gaussianBlur' } } : {}), ...(id === 'layerStyle' ? { styleDialog: { layerId: u.activeDoc().activeLayer.id } } : {}) });
    }, id);
    await win.waitForTimeout(400);
    const velden = win.locator(VELD);
    const c = Math.min(4, await velden.count());
    if (!c) console.log(`     ${id}: geen tekstvak`);
    for (let i = 0; i < c; i++) {
      const v = velden.nth(i);
      if (!(await v.isVisible()) || !(await v.isEnabled())) continue;
      await v.click();
      let vast = true;
      for (const t of ['1', '2', '3']) {
        await win.keyboard.type(t);
        await win.waitForTimeout(40);
        vast &&= await v.evaluate((e) => document.activeElement === e);
      }
      n++;
      ok(vast, `${id}: cursor blijft in tekstvak ${i + 1}`);
    }
    await ev(() => window.__yelu.setUi({ dialog: null, filterDialog: null, styleDialog: null }));
    await win.waitForTimeout(100);
  }
  ok(n > 8, `${n} tekstvakken nagekeken`);
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'typen9-fout').catch(() => {});
} finally {
  await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 10000))]);
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
