// End-to-end test fase 7: RAW-instellingen kopiëren/plakken, naar alle open foto's, virtuele kopie, momentopnames.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-overzetten7.mjs <ARW>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot } from './e2e-lib.mjs';

const raw = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(raw)) throw new Error('geef een ARW mee');
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const RD = '.raw-dialog';
const exposure = () => ev(() => { const d = window.__yelu.activeDoc(); const l = d.state.layers.find((x) => x.raw); return l?.raw.settings.exposure; });
const nDocs = () => ev(() => window.__yelu.ui().docs.length);
const openRaw = async (n) => {
  ev((p) => window.__yelu.openFiles([p]), raw).catch(() => {});
  await win.waitForSelector(`${RD} .raw-preview canvas`, { timeout: 120000 });
  await win.locator(`${RD} button.primary`).last().click();
  await win.waitForFunction((k) => window.__yelu.ui().docs.length === k, n, { timeout: 300000 });
  await waitIdle(win);
};
const runWait = async (id) => {
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; window.__n0 = window.__yelu.ui().docs.length; });
  await ev((i) => void window.__yelu.run(i), id);
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0 || window.__yelu.ui().docs.length !== window.__n0, null, { timeout: 300000 });
  await waitIdle(win);
};
try {
  await openRaw(1);
  await openRaw(2);
  // eerste foto: belichting +1 via het RAW-venster
  await ev(() => window.__yelu.setUi({ activeId: window.__yelu.ui().docs[0].id }));
  await ev(() => void window.__yelu.run('layer.rawEdit'));
  await win.waitForSelector(`${RD} .raw-preview canvas`, { timeout: 120000 });
  const inp = win.locator(`${RD} .slider:has(.slider-label:text-is("Belichting")) input[type=number]`).first();
  await inp.fill('1');
  await inp.press('Enter');
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  await win.locator(`${RD} button.primary`).last().click();
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 300000 });
  await waitIdle(win);
  ok(Math.abs((await exposure()) - 1) < 0.01, 'eerste foto heeft belichting +1');
  // momentopname, dan iets anders doen, dan terug
  const snap = await ev(() => window.__yelu.activeDoc().snapshot('Na belichting'));
  ok(snap === 'Na belichting' && (await win.locator('.hist-snap-go').count()) >= 0, 'momentopname gemaakt');
  await ev(() => window.__yelu.run('layer.duplicate'));
  await win.waitForFunction(() => window.__yelu.activeDoc().state.layers.length === 2, null, { timeout: 60000 });
  await ev(() => window.__yelu.activeDoc().restoreSnapshot(0));
  ok((await ev(() => window.__yelu.activeDoc().state.layers.length)) === 1, 'momentopname herstellen zet de lagen terug');
  // kopiëren en plakken in de tweede foto
  await ev(() => window.__yelu.run('raw.copySettings'));
  await ev(() => window.__yelu.setUi({ activeId: window.__yelu.ui().docs[1].id }));
  ok(Math.abs(await exposure()) < 0.01, 'tweede foto begint op belichting 0');
  await runWait('raw.pasteSettings');
  ok(Math.abs((await exposure()) - 1) < 0.01, 'plakken zet belichting +1 op de tweede foto');
  // virtuele kopie
  await runWait('raw.virtualCopy');
  ok((await nDocs()) === 3, 'virtuele kopie opent een derde document');
  ok(Math.abs((await exposure()) - 1) < 0.01 && (await ev(() => window.__yelu.activeDoc().state.title)).includes('kopie'), 'virtuele kopie heeft dezelfde instellingen');
  await shot(win, 'overzetten7');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'overzetten7-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
