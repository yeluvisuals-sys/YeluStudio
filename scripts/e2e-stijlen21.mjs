// Laagstijlen 0.21.0: paneel Stijlen, venster in drie kolommen, contour- en verloopeditor, slepen op de foto,
// effecten in het lagenpaneel, .asl en .acv heen en terug.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-stijlen21.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp, docToPage } from './e2e-lib.mjs';

const photo = path.join(tmp, 'stijlen.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image
Image.new('RGB', (1400, 700), (70, 74, 82)).save(sys.argv[1])
`, photo]);
const { app, win, errors } = await launch();
await win.setViewportSize({ width: 1536, height: 816 });
const ev = (fn, arg) => win.evaluate(fn, arg);
const hist = () => ev(() => window.__yelu.activeDoc().history.index);
const label = () => ev(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label; });
const step = async (f) => { const i = await hist(); await f(); await win.waitForFunction((i) => window.__yelu.activeDoc().history.index > i && !window.__yelu.ui().task, i, { timeout: 120000 }); };
const style = () => ev(() => window.__yelu.activeDoc().activeLayer.style);
const live = () => ev(() => window.__yelu.ui().styleLive?.style);
const item = (id) => win.locator(`.fx-list li[data-fx="${id}"]`);
const num = (nl) => win.locator(`.fx-form label.slider[title^="${nl} ("] input[type=number]`);
const inside = async (sel, what) => {
  const b = await win.locator(sel).last().boundingBox();
  ok(b && b.x >= 0 && b.y >= 0 && b.x + b.width <= 1536 && b.y + b.height <= 816, `${what} past op het scherm (${b && [b.x, b.y, b.width, b.height].map(Math.round)})`);
};
const files = (open, save) => app.evaluate(({ dialog }, o) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [o.open] });
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: o.save });
}, { open, save });
const drag = async (sel, dx, dy) => {
  const b = await win.locator(sel).boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
  await win.mouse.move(x, y);
  await win.mouse.down();
  await win.mouse.move(x + dx, y + dy, { steps: 6 });
  await win.mouse.up();
};

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  await step(() => ev(async () => { const T = await window.__yelu.textOps(); await T.addTextLayer(window.__yelu.activeDoc(), { ...T.DEFAULT_TEXT_STYLE, content: 'PANTER', x: 120, y: 200, size: 260, bold: true, font: 'Montserrat', color: '#c8c8c8', vertical: false }); }));

  // ---------- paneel Stijlen: één klik ----------
  await ev(() => window.__yelu.run('layer.styles'));
  await win.waitForSelector('.styles-panel .style-cells button');
  ok((await win.locator('.styles-panel .style-cells button').count()) >= 28, 'paneel Stijlen toont de meegeleverde stijlen');
  await step(() => win.locator('.styles-panel .style-cells button').first().click());
  ok((await label()).startsWith('Stijl: '), `één klik zet een stijl (${await label()})`);
  await win.waitForTimeout(2500);
  await shot(win, 'stijlen21-01-paneel');

  // ---------- venster ----------
  await ev(() => window.__yelu.run('layer.style'));
  await win.waitForSelector('.fx-dialog');
  await item('bevel').click();
  await win.waitForTimeout(600);
  await inside('.style-dialog', 'het venster Laagstijl');
  await shot(win, 'stijlen21-02-reliëf');
  await item('styles').click();
  await win.waitForTimeout(2500);
  await shot(win, 'stijlen21-03-stijlen');
  await item('bevel').click();
  // contour bewerken
  await win.locator('.contour-open').first().click();
  await win.waitForSelector('.contour-editor');
  await inside('.contour-editor', 'de contour-editor');
  const c = await win.locator('.contour-canvas').boundingBox();
  await win.mouse.click(c.x + c.width * 0.3, c.y + c.height * 0.2);
  await shot(win, 'stijlen21-04-contour');
  await win.keyboard.press('Escape');
  await win.waitForTimeout(200);
  ok((await win.locator('.contour-editor').count()) === 0 && (await win.locator('.fx-dialog').count()) === 1, 'Escape sluit alleen de contour-editor');
  const g0 = JSON.stringify((await live()).bevel.gloss);
  await win.locator('.contour-open').first().click();
  await win.mouse.click(c.x + c.width * 0.3, c.y + c.height * 0.2);
  await win.locator('.contour-editor button.primary').click();
  ok(JSON.stringify((await live()).bevel.gloss) !== g0, 'eigen contour wordt gebruikt');
  // verloop bewerken
  await item('gradientOverlay').locator('input').click();
  await win.waitForTimeout(100);
  if (!(await item('gradientOverlay').locator('input').isChecked())) await item('gradientOverlay').locator('input').click();
  await win.locator('.gradient-open').click();
  await win.waitForSelector('.gradient-editor');
  await inside('.gradient-editor', 'de verloopeditor');
  const n0 = (await live()).gradientOverlay.stops.length;
  const b = await win.locator('.ge-row.c').boundingBox();
  await win.mouse.click(b.x + b.width * 0.37, b.y + 9);
  await win.locator('.ge-fields input[type=color]').fill('#ff0000');
  await shot(win, 'stijlen21-05-verloop');
  await win.locator('.gradient-editor button.primary').click();
  const st = (await live()).gradientOverlay.stops;
  ok(st.length === n0 + 1 && st.some((s) => s.hex === '#ff0000'), `kleurpunt toegevoegd in het verloop (${n0} werd ${st.length})`);
  // tweede slagschaduw
  const sh0 = (await win.locator('.fx-list li[data-fx="dropShadow"]').count());
  await item('dropShadow').first().hover();
  await item('dropShadow').first().locator('.icon-btn').click();
  ok((await item('dropShadow').count()) >= Math.max(1, sh0), 'plusknop voegt een slagschaduw toe');
  if ((await item('dropShadow').count()) < 2) await item('dropShadow').first().locator('.icon-btn').click();
  ok((await item('dropShadow').count()) === 2, 'twee slagschaduwen in de lijst');
  await num('Afstand').fill('60');
  await shot(win, 'stijlen21-06-schaduw');
  await step(() => win.locator('.fx-actions button.primary').click());

  // ---------- lagenpaneel ----------
  await ev(() => window.__yelu.panels?.show?.('layers'));
  await win.locator('.lm_tab:has-text("Lagen"), [title^="Lagen"]').first().click().catch(() => {});
  await win.locator('.fx-fold').first().click();
  const rows = await win.locator('.fx-row.one').count();
  ok(rows >= 3, `effecten staan onder de laag (${rows})`);
  await shot(win, 'stijlen21-07-lagen');
  await step(() => win.locator('.fx-row .eye').first().click());
  ok((await style()).off === true, 'oog bij Effecten verbergt alles');
  await step(() => win.locator('.fx-row .eye').first().click());
  // een effect naar een andere laag slepen, met Alt een kopie
  const bgRow = win.locator('.layer-row:has-text("Achtergrond")');
  const bg = () => ev(() => window.__yelu.activeDoc().state.layers.at(-1).style);
  await win.keyboard.down('Alt');
  await step(() => win.locator('.fx-row.one:has-text("Lijn")').dragTo(bgRow));
  await win.keyboard.up('Alt');
  ok(!!(await bg())?.stroke && !!(await style()).stroke, 'Alt+slepen kopieert één effect naar een andere laag');
  await step(() => win.locator('.fx-row.one:has-text("Lijn")').first().dragTo(bgRow));
  ok(!!(await bg())?.stroke && !(await style()).stroke, 'slepen verplaatst het effect');
  // effecten schalen
  const d0 = (await style()).bevel.size;
  await ev(() => window.__yelu.run('layer.scaleStyle'));
  await win.locator('.modal.floating input[type=number]').fill('200');
  await step(() => win.locator('.modal.floating button.primary').click());
  ok(Math.abs((await style()).bevel.size - d0 * 2) < 0.2, `effecten schalen (${d0} werd ${(await style()).bevel.size})`);
  await win.locator('.fx-row.one:has-text("Slagschaduw 2")').dblclick();
  ok((await win.locator('.fx-form > h3').innerText()).includes('Slagschaduw 2'), 'dubbelklik opent precies dat effect');
  await win.keyboard.press('Escape');

  // ---------- slepen op de foto ----------
  await ev(() => window.__yelu.run('layer.dragLight'));
  await win.waitForSelector('[data-handle="dropShadow0"]');
  await win.waitForSelector('[data-handle="lamp"]');
  const before = await live();
  await drag('[data-handle="dropShadow0"]', 60, 40);
  const mid = await live();
  const S = (s) => [].concat(s.dropShadow)[0];
  ok(S(mid).distance !== S(before).distance, `schaduw verslepen: afstand ${S(before).distance} werd ${S(mid).distance}`);
  await win.waitForTimeout(800);
  await shot(win, 'stijlen21-08-slepen');
  await drag('[data-handle="lamp"]', 90, 70);
  ok((await live()).bevel.angle !== before.bevel.angle, `lamp verslepen: hoek ${before.bevel.angle} werd ${(await live()).bevel.angle}`);
  await step(() => win.locator('.style-mini button.primary').click());

  // ---------- .asl heen en terug ----------
  const asl = path.join(tmp, 'proef.asl');
  await files(asl, asl);
  await ev(() => window.__yelu.run('layer.style'));
  await win.locator('.fx-actions button:has-text("Nieuwe stijl")').click();
  await win.locator('.fx-new input').fill('Mijn proef');
  await win.keyboard.press('Enter');
  await win.waitForFunction(() => window.__yelu.ui().styles.length === 1);
  await win.keyboard.press('Escape');
  await ev(() => window.__yelu.run('layer.styles'));
  await win.locator('.styles-panel button[title*="Export Styles"]').click();
  await win.waitForFunction(() => !window.__yelu.ui().task);
  await win.waitForTimeout(500);
  ok(fs.existsSync(asl) && fs.statSync(asl).size > 500, 'eigen stijl bewaard als .asl');
  await win.locator('.styles-panel button[title*="Import Styles"]').click();
  await win.waitForFunction(() => window.__yelu.ui().styles.length === 2, null, { timeout: 20000 });
  const two = await ev(() => window.__yelu.ui().styles.map((s) => s.style));
  ok(Object.keys(two[0]).sort().join() === Object.keys(two[1]).sort().join() && two[1].more?.dropShadow?.length === 1, `.asl teruggelezen met dezelfde effecten (${Object.keys(two[1])})`);

  // ---------- .acv ----------
  const acv = path.join(tmp, 'proef.acv');
  await files(acv, acv);
  await step(() => ev(() => window.__yelu.run('adjust.curves')));
  await win.locator('button[title*="(Save Preset)"]').click();
  await win.waitForTimeout(500);
  ok(fs.existsSync(acv), 'curve bewaard als .acv');
  // vijf punten: dezelfde soort golf die chroom geeft
  const pts = [[0, 0], [64, 220], [128, 40], [192, 240], [255, 255]], buf = Buffer.alloc(6 + pts.length * 4);
  buf.writeUInt16BE(4, 0); buf.writeUInt16BE(1, 2); buf.writeUInt16BE(pts.length, 4);
  pts.forEach(([x, y], i) => { buf.writeUInt16BE(y, 6 + i * 4); buf.writeUInt16BE(x, 8 + i * 4); });
  fs.writeFileSync(acv, buf);
  await step(() => win.locator('button[title*="(Load Preset)"]').click());
  ok((await ev(() => window.__yelu.activeDoc().activeLayer.adjust.curves.rgb.length)) === 5, 'curve met vijf punten geladen');
  await shot(win, 'stijlen21-09-einde');
  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'stijlen21-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
