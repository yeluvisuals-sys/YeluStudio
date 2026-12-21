// End-to-end test fase 7: kanalen, drukproef en afdrukken.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-print7.mjs <foto>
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
  // kanaal bekijken
  await ev(() => window.__yelu.run('view.chan1'));
  ok((await ev(() => window.__yelu.ui().viewChannel)) === 1, 'rood kanaal in beeld');
  await shot(win, 'print7-rood');
  await ev(() => window.__yelu.run('view.chan0'));
  // kanaal als selectie (Ctrl-klik op Rood in het kanalenpaneel)
  await win.locator('.dv-tab:has-text("Kanalen")').click();
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  await win.locator('.channels-panel .layer-row:has-text("Rood")').click({ modifiers: ['Control'] });
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 60000 });
  await waitIdle(win);
  ok(await ev(() => !!window.__yelu.activeDoc().state.selection), 'rood kanaal geladen als selectie');
  await ev(() => window.__yelu.run('select.save'));
  ok((await ev(() => (window.__yelu.activeDoc().state.channels ?? []).length)) === 1, 'selectie bewaard als alfakanaal');
  await ev(() => window.__yelu.run('select.deselect'));
  ok(await ev(() => !window.__yelu.activeDoc().state.selection), 'selectie opgeheven');
  await win.locator('.channels-panel .layer-row:has-text("Alfa 1")').click({ modifiers: ['Control'] });
  ok(await ev(() => !!window.__yelu.activeDoc().state.selection), 'alfakanaal weer geladen als selectie');
  // drukproef en gamutwaarschuwing
  await ev(() => window.__yelu.run('view.proof'));
  await win.waitForFunction(() => window.__yelu.ui().proofRev >= 1, null, { timeout: 60000 });
  ok(true, 'drukproeftabel gemaakt');
  await ev(() => window.__yelu.run('view.gamut'));
  await win.waitForFunction(() => window.__yelu.ui().proofRev >= 2, null, { timeout: 60000 });
  ok(await ev(() => window.__yelu.ui().proof.gamut), 'gamutwaarschuwing aan');
  await shot(win, 'print7-proef');
  await ev(() => window.__yelu.run('view.proofSetup'));
  ok((await win.locator('.modal.floating select option').first().textContent()).includes('FOGRA39'), 'ingebouwd CMYK-profiel in de lijst');
  await win.keyboard.press('Escape');
  await ev(() => window.__yelu.run('view.proof'));
  // afdrukvenster
  await ev(() => window.__yelu.run('file.print'));
  const hint = await win.locator('.modal.floating .hint').textContent();
  ok(/ppi/.test(hint) && /cm/.test(hint), 'afdrukvenster toont maat en resolutie: ' + hint.slice(0, 40));
  await shot(win, 'print7-afdruk');
  await win.keyboard.press('Escape');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'print7-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
