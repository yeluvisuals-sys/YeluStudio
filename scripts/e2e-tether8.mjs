// End-to-end test fase 8: tethered fotograferen via een bewaakte map (opname komt binnen in stukken).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-tether8.mjs <foto> <ARW>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, shot, tmp, waitIdle } from './e2e-lib.mjs';

const [jpg, arw] = process.argv.slice(2).map((p) => path.resolve(p));
const dir = path.join(tmp, 'camera');
fs.mkdirSync(dir, { recursive: true });
fs.copyFileSync(jpg, path.join(dir, 'oud.jpg'));
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const docs = () => ev(() => window.__yelu.ui().docs.map((d) => d.state.title));
// schrijft een bestand traag in stukken, zoals een camera via USB
const slowCopy = async (src, dst, parts = 6, ms = 250) => {
  const b = fs.readFileSync(src);
  const fd = fs.openSync(dst, 'w');
  for (let i = 0; i < parts; i++) {
    fs.writeSync(fd, b, Math.floor((b.length * i) / parts), Math.floor((b.length * (i + 1)) / parts) - Math.floor((b.length * i) / parts));
    await new Promise((r) => setTimeout(r, ms));
  }
  fs.closeSync(fd);
};
try {
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, dir);
  await ev(() => window.__yelu.run('file.tether'));
  await win.locator('.tether-form button', { hasText: 'Kiezen' }).click();
  await win.locator('.tether-form button.primary').click();
  await win.locator('.tether-badge').waitFor({ timeout: 10000 });
  ok(true, 'tethering gestart, badge zichtbaar');
  await new Promise((r) => setTimeout(r, 1500));
  ok((await docs()).length === 0, 'foto die al in de map stond opent niet');
  const t0 = Date.now();
  await slowCopy(arw, path.join(dir, 'DSC0001.ARW'));
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1 && !window.__yelu.ui().task, null, { timeout: 120000 });
  await waitIdle(win);
  ok((await docs())[0].startsWith('DSC0001'), `RAW-opname opent vanzelf (${Date.now() - t0} ms na het laatste stuk: ${await docs()})`);
  const w = await ev(() => window.__yelu.activeDoc().state.width);
  ok(w > 6000, `volledige RAW-grootte (${w} px breed)`);
  // tweede opname: de eerste was ongewijzigd en gaat dicht
  await slowCopy(jpg, path.join(dir, 'DSC0002.JPG'), 3, 150);
  await win.waitForFunction(() => window.__yelu.ui().docs.some((d) => d.state.title.startsWith('DSC0002')), null, { timeout: 120000 });
  await waitIdle(win);
  await win.waitForTimeout(500);
  const d2 = await docs();
  ok(d2.length === 1 && d2[0].startsWith('DSC0002'), `vorige ongewijzigde opname gesloten (${d2})`);
  const badge = await win.locator('.tether-badge').textContent();
  ok(/2 opnamen/.test(badge) && /DSC0002/.test(badge), `badge telt (${badge.trim()})`);
  const lib = await ev(() => window.yelu.libLoad());
  ok(lib.folders.includes(path.resolve(dir)) || lib.folders.includes(dir), 'map staat in de bibliotheek');
  await shot(win, 'tether8');
  await win.locator('.tether-badge button').click();
  await win.locator('.tether-badge').waitFor({ state: 'detached', timeout: 5000 });
  fs.copyFileSync(jpg, path.join(dir, 'na-stop.jpg'));
  await new Promise((r) => setTimeout(r, 2000));
  ok((await docs()).length === 1, 'na stoppen opent er niets meer');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'tether8-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
