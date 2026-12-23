// End-to-end test fase 10 blok 3: laagcomposities, tekengebieden, gekoppelde objecten, afbeelding toepassen en berekeningen.
import fs from 'node:fs';
import path from 'node:path';
import { ok, compositePixel, waitIdle, shot, tmp } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('comps10', async ({ app, win, ev, change, run, open }) => {
  const px = (x, y) => compositePixel(win, x, y);
  const near = (a, b, t = 0.01) => [0, 1, 2].every((c) => Math.abs(a[c] - b[c]) < t);
  const st = (f) => ev(new Function('return (' + f + ')(window.__yelu.activeDoc().state, window.__yelu.activeDoc())'));
  const dialogs = (o) => app.evaluate(({ dialog }, o) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [o.open] });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: o.save });
  }, o);
  const png = (file, rgb, w = 300, h = 200) => app.evaluate(({ nativeImage }, [file, rgb, w, h]) => {
    const b = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) b.set([rgb[2], rgb[1], rgb[0], 255], i * 4);
    process.getBuiltinModule('node:fs').writeFileSync(file, nativeImage.createFromBitmap(b, { width: w, height: h }).toPNG());
  }, [file, rgb, w, h]);
  const panel = (id) => win.locator(`[data-flyout="${id}"]`).click();
  await open();
  const photo = await px(300, 300);

  // ---------- composities ----------
  await change(() => ev(() => { const d = window.__yelu.activeDoc(); d.commit({ ...d.state, selection: null }, 'start'); }));
  await change(() => ev(() => void window.__yelu.run('layer.new')));
  await change(() => ev(() => { window.__yelu.setUi({ fg: '#ff0000' }); window.__yelu.run('edit.fillFg'); }));
  await panel('comps');
  const plus = win.locator('.comps-panel button[title^="Nieuwe compositie"]');
  await change(() => plus.click());
  await change(() => win.locator('.layer-row .eye').first().click());
  ok(near(await px(300, 300), photo), 'laag verborgen');
  await change(() => plus.click());
  const rows = win.locator('.comp-row');
  ok((await rows.count()) === 2, 'twee composities in het paneel');
  ok((await rows.nth(1).locator('button').getAttribute('aria-pressed')) === 'true' && (await rows.nth(0).locator('button').getAttribute('aria-pressed')) === 'false', 'de compositie die nu te zien is, is aangeduid');
  await change(() => rows.nth(0).locator('button').click());
  ok(near(await px(300, 300), [1, 0, 0]), 'eerste compositie: rode laag terug');
  // verplaatsen en terug
  await change(() => ev(async () => { const d = window.__yelu.activeDoc(), o = await window.__yelu.layerOps(); await o.moveLayers(d, new Map([[d.state.layers[0].id, [400, 0]]]), 'schuif'); }));
  ok(near(await px(300, 300), photo), 'rode laag opgeschoven');
  await shot(win, 'comps-paneel');
  await change(() => rows.nth(0).locator('button').click());
  ok(near(await px(300, 300), [1, 0, 0]) && near(await px(3, 3), [1, 0, 0]), 'compositie zet ook de plaats terug, zonder verlies');
  await win.keyboard.press('Control+z');
  await waitIdle(win);
  ok(near(await px(300, 300), photo), 'ongedaan maken in één stap');
  await win.keyboard.press('Control+Shift+z');
  await waitIdle(win);
  // naam wijzigen
  await rows.nth(0).locator('.layer-name').dblclick();
  await change(async () => { await win.locator('.comp-row input').fill('Rood'); await win.keyboard.press('Enter'); });
  ok((await st('(s) => s.comps[0].name')) === 'Rood', 'hernoemen');
  // exporteren
  const out = path.join(tmp, 'uit');
  fs.mkdirSync(out);
  await dialogs({ open: out });
  await ev(() => window.__yelu.run('file.exportComps'));
  await win.locator('.export-many').waitFor();
  await shot(win, 'comps-export');
  await win.locator('.export-many .primary').click();
  await win.waitForFunction(() => window.__yelu.ui().toasts.some((t) => t.text.includes('geëxporteerd')), null, { timeout: 60000 });
  ok(fs.readdirSync(out).length === 2 && fs.readdirSync(out).some((f) => /_Rood/.test(f)), `twee bestanden (${fs.readdirSync(out)})`);
  await panel('comps');

  // ---------- afbeelding toepassen ----------
  await change(() => ev(() => { const d = window.__yelu.activeDoc(); d.commit({ ...d.state, layers: d.state.layers.slice(-1), activeLayerId: d.state.layers.at(-1).id }, 'alleen foto'); }));
  await ev(() => void window.__yelu.run('image.applyImage'));
  await win.locator('.calc-dialog').waitFor();
  await win.waitForTimeout(1500);
  await win.waitForFunction(() => !document.querySelector('.calc-dialog')?.textContent.includes('bezig'), null, { timeout: 60000 });
  await shot(win, 'afbeelding-toepassen');
  await change(() => win.locator('.calc-dialog .primary').click(), 60000);
  const mul = await px(300, 300);
  // vermenigvuldigen gebeurt in de werkruimte van het document
  ok(near(mul, photo.map((v) => v * v), 0.02), `foto met zichzelf vermenigvuldigd (${mul.map((v) => v.toFixed(3))} uit ${photo.map((v) => v.toFixed(3))})`);
  await run('edit.undo');
  // naar een laagmasker: helderheid van de foto
  await run('layer.addMask');
  await ev(() => void window.__yelu.run('image.applyImage'));
  await win.locator('.calc-dialog').waitFor();
  await win.locator('.calc-dialog select[aria-label="Overvloeien"]').selectOption('normal');
  await change(() => win.locator('.calc-dialog .primary').click(), 60000);
  const lum = photo[0] * 0.2126 + photo[1] * 0.7152 + photo[2] * 0.0722;
  const a = (await px(300, 300))[3];
  ok(Math.abs(a - lum) < 0.02, `helderheid van de foto als laagmasker (${a.toFixed(3)} / ${lum.toFixed(3)})`);
  await run('edit.undo');
  // berekeningen: rood × blauw naar een nieuw kanaal
  await ev(() => void window.__yelu.run('image.calculations'));
  await win.locator('.calc-preview').waitFor();
  await win.waitForFunction(() => { const c = document.querySelector('.calc-preview'); return c && c.width > 0 && c.width !== 300; }, null, { timeout: 60000 });
  await win.setViewportSize({ width: 1536, height: 816 });
  await win.locator('.calc-dialog label', { hasText: 'Masker gebruiken' }).locator('input').check();
  await win.waitForTimeout(300);
  const fit = await win.locator('.modal.floating').boundingBox();
  ok(fit.y >= 0 && fit.y + fit.height <= 816, `venster past op een laptopscherm (${fit.y + fit.height})`);
  await win.locator('.calc-dialog label', { hasText: 'Masker gebruiken' }).locator('input').uncheck();
  await win.waitForTimeout(1500);
  await shot(win, 'berekeningen');
  await change(() => win.locator('.calc-dialog .primary').click(), 60000);
  await change(() => ev(() => { const d = window.__yelu.activeDoc(), c = d.state.channels.at(-1); d.commit({ ...d.state, layers: d.state.layers.map((l) => ({ ...l, mask: { tiles: c.tiles, fill: 0, enabled: true } })) }, 'kanaal als masker'); }));
  const ch = (await px(300, 300))[3];
  ok(Math.abs(ch - photo[0] * photo[2]) < 0.02, `rood × blauw als kanaal (${ch.toFixed(3)} / ${(photo[0] * photo[2]).toFixed(3)})`);
  await change(() => ev(() => { const d = window.__yelu.activeDoc(); d.commit({ ...d.state, layers: d.state.layers.map((l) => ({ ...l, mask: null })), editMask: false }, 'masker weg'); }));

  // ---------- tekengebieden ----------
  const W = await st('(s) => s.width');
  await ev(() => void window.__yelu.run('layer.newArtboard'));
  await win.locator('.floating input').first().fill('Post');
  await win.locator('.floating select').selectOption('own').catch(() => {});
  await win.locator('.floating input[type=number]').nth(0).fill('400');
  await win.locator('.floating input[type=number]').nth(1).fill('300');
  await change(() => win.locator('.floating .primary').click(), 60000);
  const b = await st('(s) => s.layers[0].artboard');
  ok(b.x === W + 100 && b.w === 400 && b.h === 300 && (await st('(s) => s.width')) === W + 500, `tekengebied rechts naast de foto, canvas groeit mee (${JSON.stringify(b)})`);
  ok(near(await px(b.x + 200, 150), [1, 1, 1]) && (await px(b.x - 50, 150))[3] === 0, 'witte achtergrond, enkel binnen het kader');
  // laag erin: alles buiten het kader valt weg
  await run('layer.new');
  ok((await st('(s) => s.layers.find((l) => l.artboard).children.length')) === 1, 'een nieuwe laag komt in het gekozen tekengebied');
  await run('edit.fillFg');
  ok(near(await px(b.x + 200, 150), [1, 0, 0]) && (await px(b.x - 50, 150))[3] === 0, 'een laag in het tekengebied wordt op het kader afgesneden');
  // slepen aan de naam
  await ev(() => window.__yelu.run('view.fit'));
  await win.waitForTimeout(400);
  await win.keyboard.press('v');
  const at = await ev(([x, y]) => window.__yelu.toScreen(x, y), [b.x, b.y + 0]);
  const host = await win.locator('.canvas-host').boundingBox();
  await shot(win, 'tekengebied');
  const lx = (at.x ?? at[0]) + 10, ly = (at.y ?? at[1]) - 11;
  const abs = [host.x + lx, host.y + ly];
  await win.mouse.move(...abs);
  await win.mouse.down();
  await win.mouse.move(abs[0], abs[1] + 40, { steps: 4 });
  await win.mouse.up();
  await win.waitForFunction((y) => window.__yelu.activeDoc().state.layers.find((l) => l.artboard).artboard.y !== y, b.y, { timeout: 30000 });
  await waitIdle(win);
  const b2 = await st('(s) => s.layers.find((l) => l.artboard).artboard');
  ok(b2.y > b.y && b2.x === b.x, `aan de naam verslepen verplaatst het tekengebied (${b2.x}, ${b2.y})`);
  // het kader zelf wordt op de achtergrond bijgewerkt
  let moved = await px(b2.x + 200, b2.y + 290);
  for (let i = 0; i < 20 && moved[3] < 0.5; i++) { await win.waitForTimeout(250); moved = await px(b2.x + 200, b2.y + 290); }
  ok(near(moved, [1, 0, 0]) && (await px(b2.x + 200, b2.y - 10))[3] === 0, 'de inhoud en het kader schuiven mee');
  await ev(() => window.__yelu.run('file.exportBoards'));
  await win.locator('.export-many').waitFor();
  fs.rmSync(out, { recursive: true });
  fs.mkdirSync(out);
  await win.locator('.export-many .primary').click();
  await win.waitForFunction(() => window.__yelu.ui().toasts.some((t) => t.text.startsWith('1 bestand')), null, { timeout: 60000 });
  const file = path.join(out, fs.readdirSync(out)[0]);
  const size = await app.evaluate(({ nativeImage }, f) => nativeImage.createFromPath(f).getSize(), file);
  ok(size.width === 400 && size.height === 300, `tekengebied geëxporteerd op eigen maat (${JSON.stringify(size)})`);

  // ---------- gekoppelde objecten ----------
  const linked = path.join(tmp, 'logo.png');
  await png(linked, [0, 255, 0]);
  await dialogs({ open: linked, save: path.join(tmp, 'project.yelu') });
  await ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: d.state.layers.at(-1).id }); });
  await change(() => ev(() => void window.__yelu.run('file.placeLinked')), 60000);
  const c = await st('(s, d) => { const l = d.activeLayer; return { b: l.smart.bounds, p: l.smart.linked.path }; }');
  ok(c.p === linked, 'geplaatst als gekoppeld slim object');
  const find = () => px(1050, 533);
  ok(near(await find(), [0, 1, 0]), 'de inhoud is te zien');
  await new Promise((r) => setTimeout(r, 50));
  await png(linked, [0, 0, 255], 300, 210);
  await ev(() => window.dispatchEvent(new Event('focus')));
  await win.locator('.badge.warn', { hasText: 'Gewijzigd' }).waitFor({ timeout: 10000 });
  ok(true, 'het lagenpaneel meldt dat het bestand gewijzigd is');
  ok(await ev(() => { const r = document.querySelector('.layer-row.active').getBoundingClientRect(), l = document.querySelector('.layer-list').getBoundingClientRect(); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1; }), 'de gekozen laag staat in beeld in het lagenpaneel');
  await shot(win, 'gekoppeld');
  await change(() => win.locator('.linked-props button', { hasText: 'Bijwerken' }).click(), 60000);
  ok(near(await find(), [0, 0, 1]), 'bijwerken toont de nieuwe inhoud');
  // bewaren, sluiten, heropenen
  await ev(() => window.__yelu.saveDoc());
  const n = await ev(() => window.__yelu.ui().docs.length);
  fs.rmSync(linked);
  await ev((f) => void window.__yelu.openFiles([f]), path.join(tmp, 'project.yelu'));
  await win.waitForTimeout(3000);
  if ((await ev(() => window.__yelu.ui().docs.length)) === n) {
    await ev(() => window.__yelu.closeDoc(window.__yelu.activeDoc().id));
    await win.waitForTimeout(500);
    await ev((f) => void window.__yelu.openFiles([f]), path.join(tmp, 'project.yelu'));
    await win.waitForTimeout(3000);
  }
  await waitIdle(win);
  const back = await st('(s) => ({ comps: s.comps?.length, board: !!s.layers.find((l) => l.artboard), link: s.layers.some((l) => l.smart?.linked) })');
  ok(back.comps === 2 && back.board && back.link, `project bewaart composities, tekengebied en koppeling (${JSON.stringify(back)})`);
  await win.locator('.badge.warn', { hasText: 'Ontbreekt' }).waitFor({ timeout: 10000 });
  ok(near(await find(), [0, 0, 1]), 'bestand weg: de laag blijft staan en meldt dat het ontbreekt');
  await change(() => win.locator('.linked-props button', { hasText: 'Insluiten' }).click());
  ok(!(await st('(s, d) => !!d.activeLayer.smart.linked')), 'insluiten maakt los van het bestand');
});
