// Blok 7 met echte modellen: schaduw mee verwijderen, storende dingen, samenstelling gelijktrekken, eigen lampen.
// Gebruik: YELU_MODELS_DIR=<modellen> node scripts/e2e-samen7.mjs <wagen met schaduw> <kabels tegen de lucht> <achtergrond om op te plakken> <straat met personen>
import path from 'node:path';
import { suite } from './e2e-suite10.mjs';
import { waitIdle, shot, ok } from './e2e-lib.mjs';

const only = process.env.DEEL ?? 'abcd';
await suite('samen7', async ({ win, ev, open, change, run }) => {
  await win.setViewportSize({ width: 1536, height: 816 }).catch(() => {});
  await open();
  const go = (id) => ev((i) => void window.__yelu.run(i), id);
  const px = (x, y) => ev(([x, y]) => window.__yelu.viewPixel(x, y), [x, y]);
  const st = () => ev(() => { const s = window.__yelu.activeDoc().state, f = (l) => ({ name: l.name, kind: l.kind, clipped: l.clipped, blend: l.blend, on: l.visible, n: Object.keys(l.tiles ?? {}).length, kids: l.children?.map(f) }); return { layers: s.layers.map(f), sel: s.selection ? Object.keys(s.selection.tiles).length : 0, w: s.width, h: s.height, active: s.layers.findIndex((l) => l.id === s.activeLayerId) }; });
  const undo = () => change(() => go('edit.undo'));
  const fits = async (n) => { const f = await win.locator('.scene-dialog footer').boundingBox(); ok(f && f.y + f.height <= 816 && f.x >= 0, `${n}: venster past (${Math.round(f.y + f.height)})`); };
  const cover = () => ev(async () => { const d = window.__yelu.activeDoc(), M = await window.__yelu.sceneOps(); return M.selectedArea(d); });
  const big = { timeout: 240000 };

  // ---- a. schaduw mee ----
  if (/[ac]/.test(only)) await change(() => go('select.subject'), 200000);
  if (only.includes('a')) {
    const before = await cover();
    await change(() => go('select.addShadow'), 60000);
    const after = await cover();
    ok(after > before * 1.05 && after < before * 2, `selectie gegroeid met schaduw: ${(before * 100).toFixed(1)}% naar ${(after * 100).toFixed(1)}%`);
    await shot(win, 'samen7-schaduw');
    await undo();
    let t = Date.now();
    await change(() => go('edit.removeWithShadow'), 200000);
    await shot(win, 'samen7-weg');
    console.log('INFO object met schaduw', Date.now() - t, 'ms');
    await undo();
    ok((await st()).sel > 0 && Math.abs((await cover()) - before) < 1e-3, 'in één keer ongedaan, selectie van voordien terug');
  }

  // ---- c. samenstelling ----
  if (only.includes('c')) {
    await go('edit.copy');
    await win.waitForTimeout(2500);
    await open(path.resolve(process.argv[4]));
    await change(() => go('edit.paste'), 30000);
    await shot(win, 'samen7-geplakt');
    await go('layer.match');
    await win.waitForFunction(() => document.querySelector('.scene-dialog .primary')?.disabled === false, null, big);
    await win.waitForTimeout(500);
    await fits('samenstelling');
    await shot(win, 'samen7-samenstelling');
    const s0 = await st();
    await change(() => win.locator('.scene-dialog .primary').click());
    const s = await st();
    ok(s.layers.length === s0.layers.length + 2 && s.layers[0].clipped && s.layers[0].kind === 'adjust' && s.layers[2].name.startsWith('Schaduw') && s.layers[2].blend === 'multiply' && s.active === 1, `curven erboven, schaduw eronder: ${s.layers.map((l) => l.name).join(' / ')}`);
    await win.waitForTimeout(500);
    await shot(win, 'samen7-samenstelling-klaar');
    await undo();
    ok((await st()).layers.length === s0.layers.length, 'gelijktrekken in één keer ongedaan');
    await run('layer.selectDown');
    await go('layer.match');
    await win.waitForFunction(() => document.querySelector('.toast')?.textContent.includes('vult de hele foto'), null, big);
    ok(await win.locator('.scene-dialog').count() === 0, 'duidelijke uitleg als de laag de hele foto vult');
  }

  // ---- d. eigen lampen ----
  if (only.includes('d')) {
    await go('select.deselect');
    await win.waitForTimeout(300);
    await go('filter.lamps');
    await win.waitForFunction(() => document.querySelector('.scene-dialog .primary')?.disabled === false, null, big);
    await win.waitForTimeout(500);
    const view = await win.locator('.scene-view').boundingBox(), lamp = await win.locator('.lamp').first().boundingBox();
    await win.mouse.move(lamp.x + 12, lamp.y + 12);
    await win.mouse.down();
    await win.mouse.move(view.x + view.width * 0.75, view.y + view.height * 0.45, { steps: 6 });
    await win.mouse.up();
    const moved = await win.locator('.lamp').first().boundingBox();
    ok(Math.abs(moved.x + 12 - view.x - view.width * 0.75) < 3, 'lamp versleept');
    await win.getByRole('button', { name: 'Lamp erbij' }).click();
    await win.locator('.scene-side').getByRole('button', { name: 'Koel' }).click();
    await win.getByLabel('Gewoon licht').first().fill('40');
    await win.waitForTimeout(600);
    await fits('lampen');
    await shot(win, 'samen7-lampen');
    await go('view.fit');
    const { w, h } = await st(), here = [Math.round(w * 0.72), Math.round(h * 0.82)], a = await px(...here), corner = [Math.round(w * 0.02), Math.round(h * 0.04)], b = await px(...corner);
    const t = Date.now();
    await change(() => win.locator('.scene-dialog .primary').click(), 120000);
    console.log('INFO lampen', Date.now() - t, 'ms voor', w, h);
    const a2 = await px(...here), b2 = await px(...corner), sum = (c) => c[0] + c[1] + c[2];
    ok(sum(a2) > sum(a) && sum(b2) < sum(b), `lichter bij de lamp (${sum(a).toFixed(2)} > ${sum(a2).toFixed(2)}), donkerder in de hoek (${sum(b).toFixed(2)} > ${sum(b2).toFixed(2)})`);
    ok((await st()).layers[0].name === 'Eigen lampen', 'nieuwe laag boven de foto');
    await shot(win, 'samen7-lampen-klaar');
  }

  // ---- b. storende dingen ----
  for (const [foto, soort] of only.includes('b') ? [[process.argv[3], 'Kabel'], [process.argv[5], 'Persoon']] : []) {
    await open(path.resolve(foto));
    await go('edit.distractions');
    await win.waitForSelector('.scene-dialog');
    await win.getByRole('button', { name: 'Zoeken', exact: true }).click();
    let t = Date.now();
    await win.waitForSelector('.scene-list', big);
    console.log('INFO zoeken', Date.now() - t, 'ms');
    await win.waitForTimeout(500);
    const names = await win.locator('.scene-list label').allInnerTexts();
    ok(names.length && names.every((n) => n.startsWith(soort)), `gevonden: ${names.join(', ')}`);
    await fits('storende dingen');
    await shot(win, 'samen7-storend-' + soort);
    // alles aan, ook wie groot in beeld staat
    for (let i = 0; i < names.length; i++) await win.locator('.scene-list input').nth(i).check();
    const on0 = await win.locator('.scene-list input:checked').count();
    await win.locator('.scene-list input').first().click();
    ok(await win.locator('.scene-list input:checked').count() !== on0, 'aan- en uitzetten');
    await win.locator('.scene-list input').first().click();
    const s0 = await st();
    t = Date.now();
    await ev(() => window.__yelu.setUi({ toasts: [] }));
    await win.getByRole('button', { name: 'Verwijderen', exact: true }).click();
    await win.waitForFunction(() => document.querySelector('.toast')?.textContent.includes('Opgeruimd'), null, { timeout: 300000 });
    await waitIdle(win);
    console.log('INFO verwijderen', Date.now() - t, 'ms');
    const s = await st();
    ok(s.layers.length === s0.layers.length + 1 && s.layers[0].name.startsWith('Opgeruimd') && s.layers[0].n > 0, 'opgevuld op een eigen laag');
    await win.waitForTimeout(500);
    await shot(win, 'samen7-storend-klaar-' + soort);
    await undo();
    ok((await st()).layers.length === s0.layers.length, 'opruimen in één keer ongedaan');
  }
});
