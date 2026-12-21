// End-to-end test fase 7: verloop met meerdere kleurpunten.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-verloop7.mjs <foto>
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
  await ev(() => window.__yelu.setUi({ tool: 'gradient' }));
  await ev(() => window.__yelu.setUi({ gradient: { ...window.__yelu.ui().gradient, type: 'linear', dither: false, reverse: false, opacity: 1, colors: 'custom', stops: [{ pos: 0, hex: '#ff0000', alpha: 1 }, { pos: 0.5, hex: '#00ff00', alpha: 1 }, { pos: 1, hex: '#0000ff', alpha: 1 }] } }));
  ok((await win.locator('.grad-stop').count()) === 3, 'drie kleurpunten in de optiebalk');
  const h0 = await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  await dragDoc(win, [[0, 50], [W, 50]], { steps: 5 });
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 60000 });
  await waitIdle(win);
  const a = await compositePixel(win, 2, 40), m = await compositePixel(win, W / 2, 40), e = await compositePixel(win, W - 2, 40);
  const f = (p) => p.slice(0, 3).map((v) => v.toFixed(2)).join(',');
  ok(a[0] > 0.9 && a[1] < 0.1, `begin rood (${f(a)})`);
  ok(m[1] > 0.9 && m[0] < 0.1 && m[2] < 0.1, `midden groen (${f(m)})`);
  ok(e[2] > 0.9 && e[1] < 0.1, `eind blauw (${f(e)})`);
  // voorinstelling kiezen en een punt toevoegen via de balk
  const bar = await win.locator('.grad-bar').boundingBox();
  await win.mouse.click(bar.x + bar.width * 0.25, bar.y + bar.height / 2);
  ok((await ev(() => window.__yelu.ui().gradient.stops.length)) === 4, 'klik op de balk voegt een kleurpunt toe');
  await shot(win, 'verloop7');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'verloop7-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
