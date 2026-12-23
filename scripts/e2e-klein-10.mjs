// Kleine functies, deel 10: slim object vervangen, laagstijl naar lagen, elke laag exporteren, één lichtrichting, samengevoegd kopiëren.
import fs from 'node:fs';
import path from 'node:path';
import { ok, shot, compositePixel } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

const out = '/tmp/klein10';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

await suite('klein-10', async ({ app, win, ev, change, run, open, photo }) => {
  await open();
  const red = path.join(path.dirname(photo), 'rood.png');
  const pick = (f) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, f);
  const px = async (x, y) => (await compositePixel(win, x, y)).slice(0, 3).map((v) => +v.toFixed(2));
  const layers = () => ev(() => window.__yelu.activeDoc().state.layers.map((l) => ({ id: l.id, name: l.name, style: l.style, box: l.smart })));
  await change(() => ev((p) => void window.__yelu.placePaths([p]), red));
  const base = await px(20, 660);

  // laagstijl op twee lagen, met dezelfde lichthoek
  const shadow = { enabled: true, color: '#000000', opacity: 1, blend: 'normal', angle: 90, distance: 20, spread: 0, size: 0, global: true };
  await run('layer.duplicate');
  await change(() => ev((sh) => { const d = window.__yelu.activeDoc(), c = d.history.current; d.commit({ ...c, layers: c.layers.map((l, i) => (i < 2 ? { ...l, style: { dropShadow: sh } } : l)) }, 'stijl'); }, shadow));
  await ev(() => void window.__yelu.run('layer.style'));
  await win.getByLabel('Zelfde lichthoek voor alle lagen').waitFor();
  const angle = win.locator('label, .slider, .num-slider').filter({ hasText: /^Hoek/ }).locator('input[type=number]').first();
  await angle.fill('0');
  await angle.press('Enter');
  await shot(win, 'klein10-stijl');
  await change(() => win.getByRole('button', { name: 'Toepassen' }).click());
  { const a = (await layers()).slice(0, 2).map((l) => l.style.dropShadow.angle); ok(a[0] === 0 && a[1] === 0, `één lichtrichting voor beide lagen (${a})`); }

  // laagstijl omzetten in lagen: hetzelfde beeld
  await run('edit.undo');
  await ev(() => { const d = window.__yelu.activeDoc(), s = d.state; d.setUiState({ activeLayerId: s.layers[0].id }); });
  const pts = [[600, 337], [600, 300], [500, 400], [20, 660]];
  const before = []; for (const p of pts) before.push(await px(...p));
  const n0 = (await layers()).length;
  await run('layer.styleToLayers');
  const after = []; for (const p of pts) after.push(await px(...p));
  { const l = await layers(); ok(l.length === n0 + 1 && !l[0].style && JSON.stringify(before) === JSON.stringify(after), `schaduw is een gewone laag, beeld gelijk (${l.map((x) => x.name)})`); }
  await run('edit.undo');

  // elke laag apart exporteren
  await pick(out);
  await ev(() => void window.__yelu.run('layer.exportEach'));
  await win.getByRole('button', { name: 'Map kiezen en exporteren' }).click();
  await win.waitForFunction(() => /geëxporteerd/.test(document.body.innerText), null, { timeout: 30000 });
  { const f = fs.readdirSync(out).filter((x) => x.endsWith('.png')); ok(f.length === n0, `elke laag een PNG (${f})`); }

  // inhoud van een slim object vervangen
  await pick(photo);
  await ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: d.state.layers[0].id }); });
  const c0 = await px(600, 337);
  await run('layer.replaceContents');
  { const c1 = await px(600, 337); ok(c0[0] > 0.6 && c0[1] < 0.2 && Math.abs(c1[0] - c1[1]) < 0.2, `inhoud vervangen (${c0} wordt ${c1})`); }
  await shot(win, 'klein10-vervangen');

  // samengevoegd kopiëren en op dezelfde plaats plakken
  await ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: d.state.layers.at(-1).id }); });
  await run('select.all');
  const all = await px(600, 337);
  await ev(() => window.__yelu.run('edit.copyMerged'));
  await win.waitForFunction(() => !window.__yelu.ui().task);
  await run('edit.pastePlace');
  await ev(() => { const d = window.__yelu.activeDoc(); });
  await change(() => ev(() => { const d = window.__yelu.activeDoc(), c = d.history.current, a = d.state.activeLayerId; d.commit({ ...c, layers: c.layers.map((l) => ({ ...l, visible: l.id === a })) }, 'solo'); }));
  { const p = await px(600, 337), q = await px(20, 660); ok(p.every((v, i) => Math.abs(v - all[i]) < 0.02) && q.every((v, i) => Math.abs(v - base[i]) < 0.02), `samengevoegd geplakt op dezelfde plaats (${p} / ${q})`); }
});
