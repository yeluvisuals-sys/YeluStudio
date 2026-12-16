// End-to-end test fase 3: aanpassingslagen (live, masker, ongedaan maken, bewaren).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-adjust.mjs <foto.jpg>
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { launch, ok, failed, waitIdle, shot, compositePixel } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const settle = async () => {
  await waitIdle(win);
  await win.waitForTimeout(500);
};
const hist = () => ev(() => { const d = window.__yelu.activeDoc(); return { i: d.history.index, label: d.history.entries[d.history.index].label }; });
const active = () => ev(() => { const d = window.__yelu.activeDoc(); const l = d.activeLayer; return { kind: l.kind, type: l.adjust?.type, editMask: d.state.editMask, n: d.state.layers.length }; });
const setNum = async (label, v) => {
  const el = win.locator(`.adjust-props .slider:has(.slider-label:text-is("${label}")) input[type=number]`).first();
  await el.scrollIntoViewIfNeeded();
  await el.fill(String(v));
  await win.waitForTimeout(250);
};
const lum = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];

await ev((p) => window.__yelu.openFiles([p]), photo);
await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
await settle();
const { w, h } = await ev(() => ({ w: window.__yelu.activeDoc().state.width, h: window.__yelu.activeDoc().state.height }));
// een middentoonpunt zoeken
let probe = [Math.round(w / 2), Math.round(h / 2)];
for (const [fx, fy] of [[0.5, 0.5], [0.3, 0.6], [0.7, 0.4], [0.5, 0.75], [0.2, 0.3]]) {
  const p = await compositePixel(win, Math.round(w * fx), Math.round(h * fy));
  const L = lum(p);
  if (L > 0.15 && L < 0.75 && Math.max(...p.slice(0, 3)) - Math.min(...p.slice(0, 3)) > 0.03) { probe = [Math.round(w * fx), Math.round(h * fy)]; break; }
}
const base = await compositePixel(win, ...probe);
console.log(`     meetpunt ${probe} = ${base.slice(0, 3).map((v) => v.toFixed(3))}`);

// ---------- Curven via Ctrl+M ----------
await win.locator('.canvas-host').click({ position: { x: 5, y: 5 } }).catch(() => {});
await win.keyboard.press('Control+m');
await win.waitForSelector('.adjust-props svg.curves', { timeout: 10000 });
let a = await active();
ok(a.kind === 'adjust' && a.type === 'curves' && a.editMask, 'Ctrl+M maakt een curvenlaag en kiest het masker');
ok((await win.locator('.layer-row .adjust-thumb, .adjust-thumb').count()) >= 1, 'de laag staat in het Lagenpaneel met een eigen pictogram');
const h0 = await hist();
// punt in het midden van de lijn zetten en omhoog slepen
await win.locator('.adjust-props svg.curves').scrollIntoViewIfNeeded();
const box = await win.locator('.adjust-props svg.curves').boundingBox();
const t0 = Date.now();
await win.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
await win.mouse.down();
for (let i = 1; i <= 8; i++) await win.mouse.move(box.x + box.width * 0.5, box.y + box.height * (0.5 - 0.025 * i));
await win.mouse.up();
await win.waitForTimeout(400);
const cur = await compositePixel(win, ...probe);
ok(lum(cur) > lum(base) + 0.03, `curve omhoog maakt de foto lichter (${lum(base).toFixed(3)} → ${lum(cur).toFixed(3)})`);
const h1 = await hist();
ok(h1.i === h0.i + 1 && h1.label === 'Curven wijzigen', `één sleepbeweging is één geschiedenisstap ("${h1.label}")`);
const lutMs = await ev(async () => {
  const d = window.__yelu.activeDoc();
  const l = d.activeLayer;
  const t = performance.now();
  for (let i = 0; i < 5; i++) {
    d.setAdjust(l.id, { ...l.adjust, curves: { ...l.adjust.curves, r: [[0, 0], [0.5, 0.5 + i * 0.02], [1, 1]] } }, 'perf');
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }
  return (performance.now() - t) / 5;
});
await ev(() => window.__yelu.run('edit.undo'));
console.log(`     curve wijzigen tot beeld op scherm: ${lutMs.toFixed(0)} ms per wijziging (software-GPU)`);
await shot(win, 'adjust-01-curven');

// ---------- masker: zwart vullen haalt de aanpassing weg ----------
await ev(() => window.__yelu.setUi({ fg: '#000000' }));
await ev(() => window.__yelu.run('edit.fillFg'));
await settle();
const masked = await compositePixel(win, ...probe);
ok(Math.abs(lum(masked) - lum(base)) < 0.01, 'zwart masker: de foto is weer zoals eerst');
await ev(() => window.__yelu.run('edit.undo'));
await settle();
ok(Math.abs(lum(await compositePixel(win, ...probe)) - lum(cur)) < 0.01, 'Ctrl+Z: het masker is weer wit, de aanpassing is terug');

// ---------- de originele pixels blijven onaangeroerd ----------
await ev(() => { const d = window.__yelu.activeDoc(); d.setLayerProps(d.activeLayer.id, { visible: false }, 'verbergen'); });
await settle();
ok(Math.abs(lum(await compositePixel(win, ...probe)) - lum(base)) < 0.003, 'laag verbergen: de foto zelf is niet veranderd');
await ev(() => window.__yelu.run('edit.undo'));
await settle();

// ---------- Kleurtoon/verzadiging ----------
await win.keyboard.press('Control+u');
await win.waitForSelector('.adjust-props .band-chips', { timeout: 10000 });
await setNum('Verzadiging', -100);
await settle();
let p = await compositePixel(win, ...probe);
ok(Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]) < 0.01, 'HSL verzadiging -100 maakt grijs');
await ev(() => window.__yelu.run('edit.undo'));
await settle();
await win.locator('.band-chips button[title^="Rood"]').click();
await setNum('Kleurtoon', 50);
await settle();
await shot(win, 'adjust-02-hsl');
ok((await ev(() => window.__yelu.activeDoc().activeLayer.adjust.hue[0])) === 50, 'per kleurband instelbaar (rood: kleurtoon 50)');
await ev(() => window.__yelu.run('layer.delete'));
await settle();

// ---------- Niveaus ----------
await win.keyboard.press('Control+l');
await win.waitForSelector('.adjust-props h4', { timeout: 10000 });
const beforeLv = await compositePixel(win, ...probe);
await setNum('Zwartpunt', 60);
await settle();
p = await compositePixel(win, ...probe);
ok(lum(p) < lum(beforeLv) - 0.02, `niveaus: zwartpunt 60 maakt donkerder (${lum(beforeLv).toFixed(3)} → ${lum(p).toFixed(3)})`);
await ev(() => window.__yelu.run('layer.delete'));
await settle();

// ---------- Belichting ----------
await ev(() => window.__yelu.run('adjust.exposure'));
await win.waitForSelector('.adjust-props', { timeout: 10000 });
const beforeEx = await compositePixel(win, ...probe);
await setNum('Belichting', -1);
await settle();
p = await compositePixel(win, ...probe);
ok(lum(p) < lum(beforeEx) * 0.85, `belichting -1 EV maakt donkerder (${lum(beforeEx).toFixed(3)} → ${lum(p).toFixed(3)})`);
await ev(() => window.__yelu.run('layer.delete'));
await settle();

// ---------- Kleurbalans ----------
await win.keyboard.press('Control+b');
await win.waitForSelector('.adjust-props .adj-check', { timeout: 10000 });
const beforeCb = await compositePixel(win, ...probe);
await setNum('Geel – Blauw', 100);
await settle();
p = await compositePixel(win, ...probe);
ok(p[2] - p[0] > beforeCb[2] - beforeCb[0] + 0.02, 'kleurbalans naar blauw maakt het beeld blauwer');
await ev(() => window.__yelu.run('layer.delete'));
await settle();

// ---------- Zwart-wit ----------
await win.keyboard.press('Control+Alt+Shift+b');
await win.waitForSelector('.adjust-props .adj-check', { timeout: 10000 });
await settle();
p = await compositePixel(win, ...probe);
ok(Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]) < 0.01, 'zwart-wit maakt grijs');
await win.locator('.adjust-props .adj-check input').check();
await settle();
p = await compositePixel(win, ...probe);
ok(Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]) > 0.01, 'inkleuren geeft een tint');
await shot(win, 'adjust-03-zwartwit');
await ev(() => window.__yelu.run('layer.delete'));
await settle();

// ---------- 3D-LUT (.cube) ----------
let cube = 'TITLE "omkeren"\nLUT_3D_SIZE 2\n';
for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) cube += `${1 - r} ${1 - g} ${1 - b}\n`;
await ev((c) => { const d = window.__yelu.activeDoc(); d.addAdjustment(window.__yelu.lutFromCube('omkeren', c), 'omkeren'); }, cube);
await settle();
p = await compositePixel(win, ...probe);
ok(Math.abs(p[1] - (1 - cur[1])) < 0.15 || Math.abs(p[1] - (1 - base[1])) < 0.03, `LUT die omkeert werkt (${base[1].toFixed(3)} → ${p[1].toFixed(3)})`);
ok((await win.locator('.adjust-props dd').first().textContent()) === 'omkeren', 'LUT-naam staat in het paneel');
await ev(() => window.__yelu.run('layer.delete'));
await settle();

// ---------- voor/na, clipping en histogram ----------
const withC = await compositePixel(win, ...probe);
await win.locator('.canvas-host').click({ position: { x: 5, y: 5 } }).catch(() => {});
await ev(() => window.__yelu.setUi({ tool: 'hand' }));
await win.locator('.canvas-host').hover();
await win.keyboard.press('\\');
await settle();
ok(Math.abs(lum(await compositePixel(win, ...probe)) - lum(base)) < 0.004, '\\ toont "voor": de foto zonder aanpassingslagen');
ok(await win.locator('.view-badges').isVisible(), 'een label op het canvas zegt dat je "voor" ziet');
await win.keyboard.press('\\');
await settle();
ok(Math.abs(lum(await compositePixel(win, ...probe)) - lum(withC)) < 0.004, 'nogmaals \\: terug naar "na"');
await win.keyboard.press('Alt+j');
await settle();
ok(await ev(() => window.__yelu.ui().clipWarn), 'Alt+J zet de clippingwaarschuwing aan');
await shot(win, 'adjust-04-clipping');
await win.keyboard.press('Alt+j');
await win.locator('.dv-default-tab:has-text("Histogram"), .dv-tab:has-text("Histogram")').first().click();
await win.waitForFunction(() => /\d/.test(document.querySelector('.histo-stats')?.textContent ?? ''), null, { timeout: 30000 });
const stats = await win.locator('.histo-stats').textContent();
ok(/Uitgebeten: [\d<]/.test(stats), `histogrampaneel toont de clipping (${stats.trim()})`);
// zwartpunt hoog: veel dichtgelopen schaduwen
await ev(() => window.__yelu.run('adjust.levels'));
await ev(() => { const d = window.__yelu.activeDoc(); const l = d.activeLayer; d.setAdjust(l.id, { ...l.adjust, levels: { ...l.adjust.levels, rgb: { ...l.adjust.levels.rgb, inBlack: 0.6 } } }, null); });
await win.locator('.dv-default-tab:has-text("Histogram"), .dv-tab:has-text("Histogram")').first().click();
// wachten tot de nieuwste berekening er staat (een eerdere tussenstap mag eerst verschijnen)
await win.waitForFunction(() => Number(/Dichtgelopen: ([\d,]+)/.exec(document.querySelector('.histo-stats')?.textContent ?? '')?.[1]?.replace(',', '.') ?? 0) > 5, null, { timeout: 30000 }).catch(() => {});
const stats2 = await win.locator('.histo-stats').textContent();
const low = Number(/Dichtgelopen: ([\d,]+)/.exec(stats2)?.[1]?.replace(',', '.') ?? 0);
ok(low > 5, `histogram werkt live bij: zwartpunt omhoog geeft ${low} % dichtgelopen`);
await shot(win, 'adjust-05-histogram');
await ev(() => window.__yelu.run('layer.delete'));
await settle();

// ---------- bewaren en heropenen ----------
const withCurve = await compositePixel(win, ...probe);
const proj = path.join(os.tmpdir(), `yelu-adj-${process.pid}.yelu`);
await ev(async (p) => { await window.__yelu.activeDoc().saveProject(p); }, proj);
await ev(() => window.__yelu.activeDoc().close().then(() => window.__yelu.setUi({ docs: [], activeId: null })));
await ev((p) => window.__yelu.openFiles([p]), proj);
await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
await settle();
const re = await ev(() => window.__yelu.activeDoc().state.layers.map((l) => l.kind + (l.adjust ? ':' + l.adjust.type : '')));
ok(re.includes('adjust:curves'), `na heropenen staat de curvenlaag er nog (${re.join(', ')})`);
const reP = await compositePixel(win, ...probe);
ok(Math.abs(lum(reP) - lum(withCurve)) < 0.004, 'en de foto ziet er hetzelfde uit');
fs.rmSync(proj, { force: true });

ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
app.process().kill('SIGKILL');
console.log(failed() ? `${failed()} controle(s) mislukt` : 'Alle controles van aanpassingslagen geslaagd.');
process.exit(failed() ? 1 : 0);
