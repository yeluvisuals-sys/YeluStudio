// End-to-end test fase 3: lens en perspectief (rechte verticalen).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-geo.mjs <vastgoed.ARW> <foto.jpg>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot, compositePixel } from './e2e-lib.mjs';

const raw = path.resolve(process.argv[2] ?? '');
const jpg = path.resolve(process.argv[3] ?? '');
if (!fs.existsSync(raw) || !fs.existsSync(jpg)) throw new Error('geef een RAW-bestand en een JPG mee');
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const notBusy = (sel) =>
  win.waitForFunction((sel) => {
    const d = document.querySelector(sel);
    const c = d?.querySelector('.raw-preview canvas');
    return c && c.width && d.querySelector('.raw-badges .badge')?.textContent !== 'Bezig…';
  }, sel, { timeout: 180000 });
const report = (sel) => win.locator(`${sel} .raw-controls p.hint`).filter({ hasText: /rechtgezet|gevonden|gebruikt|Eén lijn|minstens|Geen |te weinig/ }).last().textContent({ timeout: 60000 }).catch(() => '');
const lastLabel = () => ev(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label; });
const setNum = (sel, label, v) => win.locator(`${sel} .slider:has(.slider-label:text-is("${label}")) input[type=number]`).fill(String(v));

try {
  // ---------- RAW: automatisch verticalen rechtzetten ----------
  const RD = '.raw-dialog';
  ev((p) => window.__yelu.openFiles([p]), raw); // niet wachten: openFiles wacht tot het venster dicht is
  await win.waitForSelector(RD, { timeout: 60000 });
  await notBusy(RD);
  ok((await win.getByRole('radiogroup', { name: 'Rechtzetten' }).count()) === 1, 'RAW-venster heeft de knoppen om recht te zetten');
  await win.getByRole('radio', { name: 'Verticaal' }).click();
  await win.waitForTimeout(500);
  await notBusy(RD);
  const msg = await report(RD);
  ok(/rechtgezet/i.test(msg), `verticalen automatisch rechtgezet ("${msg.trim()}")`);
  await win.keyboard.press('g');
  ok((await win.locator('.guide-overlay').count()) === 1, 'raster over de voorvertoning');
  await shot(win, 'geo-01-raw-verticaal');

  // hulplijnen trekken
  await win.getByRole('radio', { name: 'Hulplijnen' }).click();
  const box = await win.locator('.guide-overlay').boundingBox();
  const drag = async (x1, y1, x2, y2) => {
    await win.mouse.move(box.x + box.width * x1, box.y + box.height * y1);
    await win.mouse.down();
    await win.mouse.move(box.x + box.width * x2, box.y + box.height * y2, { steps: 8 });
    await win.mouse.up();
  };
  await drag(0.2, 0.15, 0.23, 0.85);
  await drag(0.8, 0.15, 0.77, 0.85);
  await win.waitForTimeout(500);
  await notBusy(RD);
  ok((await win.locator('.guide-overlay line.guide, .guide-overlay .guide').count()) >= 2, 'twee hulplijnen getekend');
  const gmsg = await report(RD);
  ok(/2 verticale en 0 horizontale hulplijnen gebruikt/.test(gmsg), `rechtgezet met hulplijnen ("${gmsg.trim()}")`);
  await shot(win, 'geo-02-raw-hulplijnen');

  // terug naar verticaal en openen
  await win.getByRole('radio', { name: 'Verticaal' }).click();
  await win.waitForTimeout(500);
  await notBusy(RD);
  await win.getByRole('button', { name: 'Openen', exact: true }).click();
  await win.waitForSelector(RD, { state: 'detached', timeout: 300000 });
  await win.waitForFunction(() => window.__yelu.activeDoc()?.state?.layers?.[0]?.raw, null, { timeout: 300000 });
  await waitIdle(win);
  const geo = await ev(() => window.__yelu.activeDoc().state.layers[0].raw?.settings.geometry);
  ok(geo?.upright === 'vertical', 'RAW-laag onthoudt het rechtzetten (niet-destructief)');
  await shot(win, 'geo-03-raw-geopend');
  await win.keyboard.press('Control+Shift+R');
  await win.waitForSelector(RD, { timeout: 60000 });
  await notBusy(RD);
  ok((await win.getByRole('radio', { name: 'Verticaal' }).getAttribute('aria-checked')) === 'true', 'opnieuw openen toont dezelfde instelling');
  await win.getByRole('button', { name: 'Annuleren', exact: true }).click();
  await win.waitForSelector(RD, { state: 'detached' });

  // ---------- gewone foto: Lens en perspectief ----------
  ev((p) => window.__yelu.openFiles([p]), jpg);
  await win.waitForFunction((n) => window.__yelu.activeDoc()?.state?.title?.startsWith(n), path.basename(jpg, path.extname(jpg)), { timeout: 60000 });
  await waitIdle(win);
  const W = await ev(() => window.__yelu.activeDoc().state.width);
  const H = await ev(() => window.__yelu.activeDoc().state.height);
  const p0 = await compositePixel(win, Math.round(W * 0.1), Math.round(H * 0.1));
  const GD = '.raw-dialog[aria-label="Lens en perspectief"]';
  await win.keyboard.press('Control+Shift+R');
  await win.waitForSelector(GD, { timeout: 60000 });
  await notBusy(GD);
  await setNum(GD, 'Verticaal', 30);
  await setNum(GD, 'Draaien', 3);
  await win.waitForTimeout(600);
  await notBusy(GD);
  await shot(win, 'geo-04-jpg-venster');
  await win.getByRole('button', { name: 'Toepassen', exact: true }).click();
  await win.waitForSelector(GD, { state: 'detached', timeout: 300000 });
  await win.waitForFunction(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label === 'Lens en perspectief'; }, null, { timeout: 300000 }).catch(() => {});
  await waitIdle(win);
  await win.waitForTimeout(500);
  ok((await lastLabel()) === 'Lens en perspectief', 'stap "Lens en perspectief" in de geschiedenis');
  const p1 = await compositePixel(win, Math.round(W * 0.1), Math.round(H * 0.1));
  const diff = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  ok(diff(p0, p1) > 0.01, 'pixels zijn veranderd');
  await shot(win, 'geo-05-jpg-toegepast');
  await win.keyboard.press('Control+z');
  await win.waitForTimeout(500);
  const p2 = await compositePixel(win, Math.round(W * 0.1), Math.round(H * 0.1));
  ok(diff(p0, p2) < 1e-3, 'Ctrl+Z zet het terug');
} catch (e) {
  ok(false, 'onverwachte fout: ' + e.message);
  await shot(win, 'geo-fout').catch(() => {});
}
ok(errors.length === 0, 'geen fouten in de console' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
console.log(failed() ? `${failed()} controle(s) mislukt` : 'Alle controles van lens en perspectief geslaagd.');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
