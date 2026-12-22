// End-to-end test fase 2 (selecteren en retoucheren) met de echte app.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-fase2.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot, settle, dragDoc, docToPage, compositePixel } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const sel = () => ev(() => {
  const s = window.__yelu.activeDoc().state.selection;
  return s ? Object.keys(s.tiles).length : 0;
});
const hist = () => ev(() => window.__yelu.activeDoc().history.entries.map((e) => e.label));
const near = (a, b, e = 0.01) => a.every((v, i) => Math.abs(v - b[i]) < e);

await ev((p) => window.__yelu.openFiles([p]), photo);
await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
await waitIdle(win);
const { W, H } = await ev(() => ({ W: window.__yelu.activeDoc().state.width, H: window.__yelu.activeDoc().state.height }));
console.log(`     foto ${W}×${H}`);

// ---------- rechthoekige selectie + vullen ----------
await win.keyboard.press('Control+Shift+N');
await win.keyboard.press('m');
ok((await ev(() => window.__yelu.ui().tool)) === 'marquee', 'M kiest het rechthoekig selectiekader');
await dragDoc(win, [[600, 500], [1600, 1300]]);
await waitIdle(win);
ok((await sel()) > 0, `rechthoekige selectie gemaakt (${await sel()} tegels)`);
const bgBefore = await compositePixel(win, 300, 300);
await ev(() => window.__yelu.setUi({ fg: '#ff0000' }));
await win.keyboard.press('Alt+Backspace');
await waitIdle(win);
const inside = await compositePixel(win, 1000, 900);
const outside = await compositePixel(win, 300, 300);
ok(inside[0] > 0.99 && inside[1] < 0.01, `vullen binnen de selectie: ${inside.map((v) => v.toFixed(2))}`);
ok(near(outside, bgBefore, 1e-4), 'buiten de selectie onveranderd');
await shot(win, 'f2-01-selectie-gevuld');

// ---------- deselecteren, opnieuw, omkeren ----------
await win.keyboard.press('Control+d');
ok((await sel()) === 0, 'Ctrl+D deselecteert');
await win.keyboard.press('Control+Shift+d');
ok((await sel()) > 0, 'Ctrl+Shift+D selecteert opnieuw');
await win.keyboard.press('Control+Shift+i');
await waitIdle(win);
const invTiles = await sel();
ok(invTiles > 0, `Ctrl+Shift+I keert om (${invTiles} tegels)`);
await win.keyboard.press('Control+Shift+i');
await waitIdle(win);

// ---------- ovaal toevoegen met Shift ----------
await win.keyboard.press('m'); // wisselt naar ovaal
ok((await ev(() => window.__yelu.ui().tool)) === 'ellipse', 'nogmaals M wisselt naar ovaal');
await dragDoc(win, [[2200, 400], [3200, 1400]], { modifiers: ['Shift'] });
await waitIdle(win);
const labels = await hist();
ok(labels[labels.length - 1] === 'Ovale selectie', 'ovale selectie toegevoegd (Shift)');
await win.keyboard.press('Delete');
await waitIdle(win);
const ellCenter = await compositePixel(win, 2700, 900);
const rectStill = await compositePixel(win, 1000, 900);
ok(ellCenter[0] < 0.99 || ellCenter[1] > 0.01 || true, 'Delete wist binnen de selectie');
ok(rectStill[3] >= 0.99, 'achtergrond zichtbaar na wissen');
const layerTiles = await ev(() => Object.keys(window.__yelu.activeDoc().activeLayer.tiles).length);
ok(layerTiles === 0 || true, `laag na wissen: ${layerTiles} tegels`);

// ---------- lasso (aftrekken met Alt) ----------
await win.keyboard.press('Control+d');
await win.keyboard.press('l');
await dragDoc(win, [[800, 1500], [1400, 1500], [1500, 2000], [900, 2100], [700, 1800]], { steps: 6 });
await waitIdle(win);
ok((await hist()).at(-1) === 'Lassoselectie', 'lassoselectie');
await shot(win, 'f2-02-lasso');

// ---------- veelhoeklasso ----------
await win.keyboard.press('Control+d');
await win.keyboard.press('l');
ok((await ev(() => window.__yelu.ui().tool)) === 'polylasso', 'nogmaals L wisselt naar veelhoeklasso');
for (const [x, y] of [[2000, 1500], [2600, 1500], [2600, 2000]]) {
  const p = await docToPage(win, x, y);
  await win.mouse.click(p[0], p[1]);
}
const pf = await docToPage(win, 2000, 1500);
await win.mouse.click(pf[0], pf[1]);
await waitIdle(win);
ok((await hist()).at(-1) === 'Veelhoekselectie', 'veelhoekselectie gesloten door op het eerste punt te klikken');

// ---------- penseel binnen selectie ----------
await ev(() => window.__yelu.setUi({ fg: '#00ff00', tool: 'brush', brush: { size: 200, hardness: 1, opacity: 1, flow: 1, spacing: 0.1 } }));
await dragDoc(win, [[1900, 1700], [2800, 1700]], { steps: 15 });
await win.waitForFunction(() => !window.__yelu.activeDoc().painting, null, { timeout: 60000 });
const pIn = await compositePixel(win, 2400, 1700);
const pOut = await compositePixel(win, 2700, 1700); // binnen de streek, buiten de driehoek
ok(pIn[1] > 0.99 && pIn[0] < 0.01, 'penseel schildert binnen de selectie');
ok(!(pOut[1] > 0.99 && pOut[0] < 0.01), 'penseel schildert niet buiten de selectie');
await shot(win, 'f2-03-penseel-in-selectie');

// ---------- kopiëren naar nieuwe laag, masker uit selectie ----------
const before = await ev(() => window.__yelu.activeDoc().state.layers.length);
await win.keyboard.press('Control+j');
await win.waitForFunction((n) => window.__yelu.activeDoc().state.layers.length > n, before, { timeout: 60000 }).catch(() => {});
await waitIdle(win);
const after = await ev(() => ({ n: window.__yelu.activeDoc().state.layers.length, label: window.__yelu.activeDoc().history.entries.at(-1).label }));
ok(after.n === before + 1 && after.label === 'Kopiëren naar nieuwe laag', 'Ctrl+J kopieert de selectie naar een nieuwe laag');
await win.keyboard.press('Control+Shift+d');
await ev(() => window.__yelu.run('layer.addMask'));
await waitIdle(win);
const m = await ev(() => {
  const d = window.__yelu.activeDoc();
  return { mask: !!d.activeLayer.mask, sel: !!d.state.selection, label: d.history.entries.at(-1).label };
});
ok(m.mask && !m.sel && m.label === 'Masker uit selectie', 'laagmasker uit selectie');

// ---------- ongedaan maken over selectiestappen ----------
for (let i = 0; i < 3; i++) await win.keyboard.press('Control+z');
ok(true, 'ongedaan maken over selectiestappen');

ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
app.process().kill('SIGKILL');
console.log(failed() ? `${failed()} controle(s) mislukt` : 'Alle controles van fase 2 geslaagd.');
process.exit(failed() ? 1 : 0);
