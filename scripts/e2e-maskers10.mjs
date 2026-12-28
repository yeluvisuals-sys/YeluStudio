// Fase 10 blok 3: overvloeien op helderheid, maskerdichtheid en zachte rand, vectormaskers, vuldekking,
// uitgebreide laagstijlen en maskers per slim filter. Gebruik: xvfb-run -a node scripts/e2e-maskers10.mjs <foto.jpg>
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ok, shot, settle, tmp } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

const ramp = path.join(tmp, 'verloop.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image
im = Image.new('RGB', (1024, 600))
im.putdata([(int(x/1023*255),)*3 for y in range(600) for x in range(1024)])
im.save(sys.argv[1])
`, ramp]);

await suite('maskers10', async ({ win, ev, change, run, open }) => {
  await open(ramp);
  const px = (x, y) => ev(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
  const until = async (x, y, pred) => {
    let c;
    for (let i = 0; i < 150; i++) { c = await px(x, y); if (pred(c)) return c; await win.waitForTimeout(100); }
    return c;
  };
  const f = (c) => c.map((v) => v.toFixed(2)).join(',');
  const isRed = (c) => c[0] > 0.7 && c[1] < 0.35;
  const layer = () => ev(() => { const l = window.__yelu.activeDoc().activeLayer; return JSON.parse(JSON.stringify({ ...l, tiles: null, children: null })); });

  // rode laag boven een verloop van zwart naar wit
  await run('layer.new');
  await ev(() => window.__yelu.setUi({ fg: '#ff0000' }));
  await run('edit.fillFg');
  ok(isRed(await until(100, 300, isRed)), 'rode laag boven het verloop');

  // ---------- overvloeien op helderheid ----------
  await ev(() => void window.__yelu.run('layer.blendOptions'));
  await win.waitForSelector('.blendif');
  const bar = win.locator('.blendif-row:has-text("Laag eronder") .blendif-bar');
  const b = await bar.boundingBox();
  const h = win.locator('.blendif-row:has-text("Laag eronder") .blendif-handle').nth(1);
  const hb = await h.boundingBox();
  await win.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await win.mouse.down();
  await win.mouse.move(b.x + b.width / 2, hb.y + hb.height / 2, { steps: 6 });
  await win.mouse.up();
  const dark = await until(200, 300, (c) => !isRed(c));
  ok(!isRed(dark) && Math.abs(dark[0] - dark[1]) < 0.05, `donkere delen eronder komen door (${f(dark)})`);
  ok(isRed(await px(850, 300)), 'lichte delen blijven rood');
  await shot(win, 'maskers10-01-blendif');
  await change(() => win.locator('.modal.floating button.primary:has-text("Toepassen")').click());
  ok(!!(await layer()).blendIf?.gray, 'bereik bewaard bij de laag');
  ok((await win.locator('.layer-row .badge:has-text("◐")').count()) === 1, 'lagenpaneel toont het beperkte bereik');
  // gesplitst schuifje: geleidelijke overgang
  await ev(() => void window.__yelu.run('layer.blendOptions'));
  await win.waitForSelector('.blendif');
  const h2 = await win.locator('.blendif-row:has-text("Laag eronder") .blendif-handle').nth(1).boundingBox();
  await win.keyboard.down('Alt');
  await win.mouse.move(h2.x + h2.width / 2, h2.y + h2.height / 2);
  await win.mouse.down();
  await win.mouse.move(b.x + b.width * 0.9, h2.y + h2.height / 2, { steps: 6 });
  await win.mouse.up();
  await win.keyboard.up('Alt');
  const mid = await until(715, 300, (c) => c[0] - c[1] > 0.1 && c[1] > 0.2);
  ok(mid[0] - mid[1] > 0.1 && mid[1] > 0.2, `Alt-slepen geeft een zachte overgang (${f(mid)})`);
  await win.locator('.blendif button:has-text("Bereik terugzetten")').click();
  await change(() => win.locator('.modal.floating button.primary:has-text("Toepassen")').click());
  ok(!(await layer()).blendIf && isRed(await until(200, 300, isRed)), 'terugzetten maakt alles weer rood');

  // ---------- laagmasker: dichtheid en zachte rand ----------
  await win.locator('.dv-tab', { hasText: 'Eigenschappen' }).click();
  await change(() => ev(() => {
    const d = window.__yelu.activeDoc(), l = d.activeLayer;
    // linker tegel verborgen
    d.setLayerProps(l.id, { mask: { tiles: { '0,0': { solid: 0 }, '0,1': { solid: 0 } }, fill: 1, enabled: true } }, 'test');
  }));
  ok(!isRed(await until(300, 300, (c) => !isRed(c))), 'masker verbergt links');
  const sect = (t) => win.locator('.props-panel section', { has: win.locator(`h3:text-is("${t}")`) });
  await change(() => sect('Laagmasker').locator('label[title^="Dichtheid"] input[type=number]').fill('50'));
  const half = await until(300, 300, (c) => c[0] - c[1] > 0.1);
  ok(half[0] - half[1] > 0.1 && !isRed(half), `dichtheid 50%: half zichtbaar (${f(half)})`);
  await change(() => sect('Laagmasker').locator('label[title^="Dichtheid"] input[type=number]').fill('100'));
  await change(() => sect('Laagmasker').locator('label[title^="Zachte rand"] input[type=number]').fill('40'));
  const soft = await until(495, 300, (c) => c[0] - c[1] > 0.1);
  ok(soft[0] - soft[1] > 0.1 && !isRed(await px(200, 300)), `zachte rand loopt over de grens (${f(soft)})`);
  await shot(win, 'maskers10-02-masker');
  await run('layer.deleteMask');

  // ---------- vectormasker ----------
  await change(() => ev(() => {
    const d = window.__yelu.activeDoc();
    const c = (x, y) => ({ p: [x, y], i: [x, y], o: [x, y] });
    d.setPaths([{ id: 'p1', name: 'Pad 1', subpaths: [{ closed: true, anchors: [c(300, 150), c(700, 150), c(700, 450), c(300, 450)] }] }], 'p1', 'test');
  }));
  await change(() => sect('Vectormasker').locator('button:has-text("Vectormasker uit pad")').click());
  const out1 = await until(100, 300, (c) => !isRed(c));
  ok(!isRed(out1) && isRed(await px(500, 300)), 'vectormasker: alleen binnen het pad zichtbaar');
  await shot(win, 'maskers10-03-vector');
  await change(() => sect('Vectormasker').locator('input[aria-label="Vectormasker omgekeerd"]').click());
  ok(isRed(await until(100, 300, isRed)) && !isRed(await until(500, 300, (c) => !isRed(c))), 'omgekeerd: buiten het pad zichtbaar');
  await change(() => sect('Vectormasker').locator('input[aria-label="Vectormasker omgekeerd"]').click());
  // verschuiven neemt het vectormasker mee
  await change(() => ev(async () => { const d = window.__yelu.activeDoc(); const l = d.activeLayer; d.setLayerProps(l.id, { vectorMask: { ...l.vectorMask, feather: 20 } }, 'zacht'); }));
  const vs = await until(300, 300, (c) => c[0] - c[1] > 0.1 && !isRed(c));
  ok(vs[0] - vs[1] > 0.1 && !isRed(vs), `zachte rand op het vectormasker (${f(vs)})`);
  await run('layer.rasterizeVectorMask');
  const l1 = await layer();
  ok(!l1.vectorMask && !!l1.mask && isRed(await until(500, 300, isRed)) && !isRed(await px(100, 300)), 'omzetten in een gewoon masker geeft hetzelfde beeld');
  await run('edit.undo');
  await run('layer.deleteVectorMask');
  await until(100, 300, isRed);

  // ---------- vuldekking met laagstijl, dubbele effecten, eigen stijl ----------
  await change(() => ev(() => {
    const d = window.__yelu.activeDoc(), l = d.activeLayer;
    d.setLayerProps(l.id, { mask: { tiles: { '0,0': { solid: 0 }, '0,1': { solid: 0 } }, fill: 1, enabled: true } }, 'test');
  }));
  await ev(() => void window.__yelu.run('layer.style'));
  await win.waitForSelector('.fx-dialog');
  const item = (n) => win.locator(`.fx-list li:has-text("${n}")`);
  await item('Lijn').first().locator('input').click();
  await win.locator('.fx-form input[type=color]').first().fill('#00ff00');
  await win.locator('.fx-form label[title^="Grootte"] input[type=number]').fill('10');
  await item('Lijn').first().locator('button').click();
  ok((await item('Lijn').count()) === 2, 'tweede lijn toegevoegd');
  await win.locator('.fx-form input[type=color]').first().fill('#0000ff');
  await win.locator('.fx-form label[title^="Grootte"] input[type=number]').fill('24');
  const g = await until(506, 300, (c) => c[1] > 0.7 && c[0] < 0.4);
  const bl = await until(494, 300, (c) => c[2] > 0.7 && c[1] < 0.4);
  ok(g[1] > 0.7 && bl[2] > 0.7 && bl[1] < 0.4, `twee lijnen naast elkaar (${f(g)} en ${f(bl)})`);
  await item('Overvloeiopties').click();
  await win.locator('.fx-form label[title^="Vuldekking"] input[type=number]').fill('0');
  const hole = await until(800, 300, (c) => !isRed(c));
  ok(!isRed(hole) && (await px(506, 300))[1] > 0.7, `vuldekking 0: de laag weg, de lijn blijft (${f(hole)})`);
  await win.locator('.fx-actions button:has-text("Nieuwe stijl")').click();
  await win.locator('.fx-new input').fill('Mijn rand');
  await win.locator('.fx-new button[type=submit]').click();
  await win.waitForFunction(() => window.__yelu.ui().styles.length === 1);
  ok(true, 'eigen laagstijl bewaard');
  await shot(win, 'maskers10-04-stijl');
  await change(() => win.locator('.modal.floating button.primary:has-text("Toepassen")').click());
  // alle meegeleverde stijlen zonder fouten
  await ev(() => void window.__yelu.run('layer.style'));
  await win.waitForSelector('.fx-dialog');
  await item('Stijlen').first().click();
  // een greep uit de stijlen; alle 28 na elkaar duurt met de softwarevideokaart te lang
  for (const o of (await win.locator('.fx-form .style-cells button').all()).filter((_, i) => i % 5 === 0)) {
    await o.click();
    await win.waitForTimeout(150);
    await settle(win);
  }
  for (const n of ['Satijn', 'Patroonbedekking']) { await item(n).first().locator('input').click(); await win.waitForTimeout(500); }
  await shot(win, 'maskers10-05-patroon');
  await win.keyboard.press('Escape');

  // stijl kopiëren en plakken
  await ev(() => void window.__yelu.run('layer.copyStyle'));
  await run('layer.new');
  await run('layer.pasteStyle');
  const l2 = await layer();
  ok(l2.style?.more?.stroke?.length === 1 && l2.fillOpacity === 0, 'laagstijl geplakt op een andere laag');
  await run('edit.undo');
  await run('edit.undo');
  await run('layer.delete');

  // ---------- masker per slim filter ----------
  await ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: d.state.layers[0].id }); });
  console.log(await ev(() => { const d = window.__yelu.activeDoc(); return JSON.stringify([d.activeLayer?.name, !!d.activeLayer?.smart, d.state.layers.map((l) => l.name), window.__yelu.ui().dialog, window.__yelu.ui().toasts?.map((t) => t.text)]); }));
  await run('layer.toSmart');
  // selectie links, dan Omkeren-achtig filter: Drempel is duidelijk te zien
  await change(() => ev(() => { const d = window.__yelu.activeDoc(); d.commit({ ...d.state, selection: { tiles: { '0,0': { solid: 1 }, '0,1': { solid: 1 } } } }, 'sel'); }));
  const before = [await px(100, 300), await px(900, 300)];
  await ev(() => void window.__yelu.run('filter.open:emboss'));
  await win.waitForSelector('.modal.floating');
  await change(() => win.locator('.modal.floating button.primary').click(), 60000);
  await run('select.deselect');
  const after = [await until(100, 300, (c) => Math.abs(c[0] - before[0][0]) > 0.1), await px(900, 300)];
  ok(Math.abs(after[0][0] - before[0][0]) > 0.1, `slim filter werkt in de selectie (${f(before[0])} → ${f(after[0])})`);
  ok(Math.abs(after[1][0] - before[1][0]) < 0.02, `en niet erbuiten (${f(before[1])} → ${f(after[1])})`);
  const li = win.locator('.smart-filters li');
  await li.locator('button[aria-expanded]').click();
  await change(() => li.locator('button:has-text("Omkeren")').click());
  const inv = await until(100, 300, (c) => Math.abs(c[0] - before[0][0]) < 0.02);
  ok(Math.abs(inv[0] - before[0][0]) < 0.02 && Math.abs((await px(900, 300))[0] - before[1][0]) > 0.1, 'filtermasker omkeren');
  const fullR = (await px(900, 300))[0];
  const op = li.locator('label[title^="Dekking"] input[type=number]');
  await op.fill('50');
  await change(() => op.press('Enter'));
  const o50 = (await until(900, 300, (c) => Math.abs(c[0] - fullR) > 0.05))[0];
  ok(Math.abs(o50 - (fullR + before[1][0]) / 2) < 0.03, `filterdekking 50% ligt ertussenin (${o50.toFixed(2)})`);
  await change(() => li.locator('button:has-text("Masker schilderen")').click());
  ok(await ev(() => !!window.__yelu.activeDoc().state.quickMask?.filter), 'filtermasker staat klaar om op te schilderen');
  await shot(win, 'maskers10-06-filtermasker');
  await run('edit.fillFg'); // zwart: nergens
  await change(() => li.locator('button:has-text("Masker toepassen")').click());
  const none = await until(900, 300, (c) => Math.abs(c[0] - before[1][0]) < 0.02);
  ok(Math.abs(none[0] - before[1][0]) < 0.02 && await ev(() => !window.__yelu.activeDoc().state.quickMask), 'zwart geschilderd: filter werkt nergens');
  await run('edit.undo');

  // ---------- bewaren en heropenen ----------
  const proj = path.join(tmp, 'maskers.yelu');
  const want = await px(900, 300);
  await ev((p) => window.__yelu.activeDoc().saveProject(p), proj);
  await ev(() => window.__yelu.activeDoc().close().then(() => window.__yelu.setUi({ docs: [], activeId: null })));
  await open(proj);
  const got = await until(900, 300, (c) => Math.abs(c[0] - want[0]) < 0.02);
  const has = await ev(() => { const f = window.__yelu.activeDoc().state.layers.find((l) => l.smart)?.smart.filters[0]; return !!f?.mask && f.opacity === 0.5; });
  ok(has && Math.abs(got[0] - want[0]) < 0.02, 'na heropenen klopt het filtermasker nog');
});
