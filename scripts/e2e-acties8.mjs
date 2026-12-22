// End-to-end test fase 8: acties met selecties, pauze en voorwaarden; scripts.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-acties8.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot, dragDoc } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const open = async (n) => {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction((k) => window.__yelu.ui().docs.length === k, n, { timeout: 120000 });
  await waitIdle(win);
};
const selBounds = () => ev(async () => {
  const d = window.__yelu.activeDoc();
  const s = d.state.selection;
  if (!s) return null;
  const W = d.state.width, H = d.state.height;
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  // in één keer teruglezen (f16; 0x3800 = 0,5): pixel per pixel is erg traag op een software-videokaart
  const px = new Uint16Array(await d.compositor.readComposite(d.state, window.__yelu.compile(d.state, { selectionView: true })));
  for (let y = 0.02; y < 1; y += 0.04)
    for (let x = 0.02; x < 1; x += 0.04) {
      if (px[(Math.floor(y * H) * W + Math.floor(x * W)) * 4] >= 0x3800) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
  return [x0, y0, x1, y1].map((v) => +v.toFixed(2));
});
try {
  await open(1);
  const W = await ev(() => window.__yelu.activeDoc().state.width);
  const H = await ev(() => window.__yelu.activeDoc().state.height);
  // opnemen: rechthoekige selectie, pauze, spiegelen (alleen liggende foto's)
  await ev(() => window.__yelu.automation().then((a) => a.startRecording('Test8')));
  await win.keyboard.press('m');
  await dragDoc(win, [[W * 0.2, H * 0.3], [W * 0.6, H * 0.7]]);
  await win.waitForFunction(() => !!window.__yelu.activeDoc().state.selection, null, { timeout: 30000 });
  await ev(() => window.__yelu.automation().then((a) => a.recordPause('Even zelf kijken')));
  await ev(() => window.__yelu.run('edit.flipH'));
  await waitIdle(win);
  const saved = await ev(() => window.__yelu.automation().then((a) => a.stopRecording()));
  const types = saved?.steps.map((s) => s.type) ?? [];
  ok(types.includes('shape') && types.includes('pause') && types.includes('run'), `actie opgenomen met selectie, pauze en spiegelen (${saved?.steps.map((s) => s.nl).join(' | ')})`);
  // voorwaarde: spiegelen alleen bij staande foto's (deze is liggend → overslaan)
  await ev((id) => window.__yelu.automation().then((a) => a.saveActions(window.__yelu.ui().prefs.actions.map((x) => (x.id === id ? { ...x, steps: x.steps.map((s) => (s.type === 'run' ? { ...s, when: 'portrait' } : s)) } : x)))), saved.id);
  // afspelen op een nieuwe kopie
  await open(2);
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  const play = ev((id) => window.__yelu.playActionOnActive(id), saved.id);
  await win.waitForSelector('button:has-text("Doorgaan")', { timeout: 60000 });
  ok(true, 'pauze toont een venster met Doorgaan');
  await shot(win, 'acties8-pauze');
  await win.locator('button:has-text("Doorgaan")').click();
  await play;
  await waitIdle(win);
  console.log('sel?', await ev(() => !!window.__yelu.activeDoc().state.selection), 'labels', JSON.stringify(await ev(() => window.__yelu.activeDoc().history.entries.map((e) => e.label))));
  const b = await selBounds();
  ok(b && Math.abs(b[0] - 0.2) < 0.05 && Math.abs(b[2] - 0.6) < 0.05 && Math.abs(b[1] - 0.3) < 0.05 && Math.abs(b[3] - 0.7) < 0.05, `selectie op dezelfde plek afgespeeld (${JSON.stringify(b)})`);
  const labels = await ev(() => window.__yelu.activeDoc().history.entries?.map((e) => e.label) ?? window.__yelu.activeDoc().history.labels?.() ?? []);
  ok(!JSON.stringify(labels).includes('Horizontaal'), 'spiegelen overgeslagen door de voorwaarde (liggende foto)');
  // script
  const log = await ev(() => window.__yelu.runScript('test.js', `
    const d = await yelu.doc();
    await yelu.log('formaat ' + d.width + 'x' + d.height);
    await yelu.run('select.deselect');
    await yelu.filter('gaussianBlur', { radius: 2 });
    await yelu.adjust('exposure', { exposure: 0.5 }, 'Script belichting');
  `));
  await waitIdle(win);
  console.log('toasts', JSON.stringify(await win.locator('.toast').allTextContents()));
  const names = await ev(() => window.__yelu.activeDoc().state.layers.map((l) => l.name));
  ok(log.some((l) => /formaat \d+x\d+/.test(l)) && names.includes('Script belichting'), `script liep: ${log.join('; ')}, lagen ${names.join(', ')}`);
  const bad = await ev(() => window.__yelu.runScript('fout.js', `await yelu.filter('bestaatniet');`));
  await win.waitForTimeout(500);
  const toasts = await win.locator('.toast').allTextContents();
  ok(toasts.some((t) => /niet gelukt.*bestaatniet/.test(t)), 'fout in script wordt duidelijk gemeld');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
  void bad;
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'acties8-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
