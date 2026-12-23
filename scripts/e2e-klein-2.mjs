// Kleine functies, deel 2: miniaturen als selectie, losse maskers, toetsen, schermweergave, meer documenten.
import path from 'node:path';
import { ok, shot, dragDoc, docToPage, compositePixel, waitIdle } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('klein-2', async ({ win, ev, change, run, open, photo }) => {
  await open();
  const red = path.join(path.dirname(photo), 'rood.png');
  const st = () => ev(() => { const s = window.__yelu.activeDoc().state; return { names: s.layers.map((l) => l.name), active: s.activeLayerId, ids: s.layers.map((l) => l.id), sel: s.selectedIds ?? [], n: window.__yelu.activeDoc().history.index }; });
  const tool = (t) => ev((x) => window.__yelu.setUi({ tool: x }), t);
  const isRed = async (x, y) => { const c = await compositePixel(win, x, y); return c[0] > 0.6 && c[1] < 0.2; };

  await change(() => ev((p) => void window.__yelu.placePaths([p]), red));
  const click = async (x, y, mods = [], button = 'left') => {
    const [px, py] = await docToPage(win, x, y);
    for (const m of mods) await win.keyboard.down(m);
    await win.mouse.click(px, py, { button });
    for (const m of mods) await win.keyboard.up(m);
    await win.waitForTimeout(3500);
    await waitIdle(win);
  };
  // miniatuur Ctrl+klik = selectie; masker, loskoppelen, toepassen
  await change(() => win.locator('.layer-row .thumb').first().click({ modifiers: ['Control'] }));
  ok(await ev(() => !!window.__yelu.activeDoc().state.selection), 'Ctrl+klik op de miniatuur laadt de selectie');
  await win.locator('.layer-row').first().click();
  await run('layer.addMask');
  await run('layer.linkMask');
  await win.locator('.layer-row .thumb').first().click();
  await tool('move');
  const before = await ev(() => JSON.stringify(window.__yelu.activeDoc().activeLayer.mask.tiles));
  await change(() => dragDoc(win, [[600, 337], [680, 337]]));
  ok((await ev(() => JSON.stringify(window.__yelu.activeDoc().activeLayer.mask.tiles))) === before, 'losgekoppeld masker blijft staan');
  ok(!(await isRed(520, 337)) && (await isRed(660, 337)), 'de laag schuift onder haar masker');
  // het masker zelf verschuiven
  await win.locator('.layer-row .thumb').nth(1).click();
  await change(() => dragDoc(win, [[640, 337], [720, 337]]));
  ok((await isRed(740, 337)) && !(await isRed(570, 337)), 'het masker schuift apart');
  await run('layer.rasterize').catch(() => {});
  await run('layer.applyMask');
  ok((await ev(() => !window.__yelu.activeDoc().activeLayer.mask)) && (await isRed(740, 337)), 'masker toegepast');

  // cijfers, hardheid, Tab, F, Ctrl+H
  await tool('brush');
  await win.locator('.canvas-host').hover();
  await win.keyboard.press('Digit4');
  ok((await ev(() => window.__yelu.ui().brush.opacity)) === 0.4, 'toets 4 = 40 % dekking');
  await win.waitForTimeout(800);
  await win.keyboard.press('Digit2');
  await win.keyboard.press('Digit5');
  ok((await ev(() => window.__yelu.ui().brush.opacity)) === 0.25, 'vlug 2 en 5 = 25 %');
  await win.keyboard.press('Shift+Digit6');
  ok((await ev(() => window.__yelu.ui().brush.flow)) === 0.6, 'Shift+6 = 60 % stroom');
  await win.keyboard.press('Digit0');
  await win.keyboard.press('Shift+BracketLeft');
  ok((await ev(() => window.__yelu.ui().brush.hardness)) === 0.5 || (await ev(() => window.__yelu.ui().brush.hardness)) === 0.55, 'Shift+[ maakt zachter');
  const b0 = await ev(() => window.__yelu.ui().brush.size);
  const [bx, by] = await docToPage(win, 600, 300);
  await win.keyboard.down('Alt');
  await win.mouse.move(bx, by);
  await win.mouse.down({ button: 'right' });
  await win.mouse.move(bx + 60, by + 20, { steps: 4 });
  await shot(win, 'klein-2-penseel');
  await win.mouse.up({ button: 'right' });
  await win.keyboard.up('Alt');
  ok((await ev(() => window.__yelu.ui().brush.size)) > b0 && (await win.locator('.ctx-menu').count()) === 0, 'Alt+rechts slepen maakt het penseel groter');
  await win.mouse.click(bx, by, { button: 'right' });
  await win.waitForSelector('.ctx-brush');
  await shot(win, 'klein-2-penseelmenu');
  await win.keyboard.press('Escape');
  ok((await win.locator('.ctx-menu').count()) === 0, 'Esc sluit het menu');
  await win.keyboard.press('Tab');
  ok(!(await win.locator('.right-dock').isVisible()) && (await win.locator('.menubar').isVisible()), 'Tab verbergt de panelen');
  await win.keyboard.press('Tab');
  ok(await win.locator('.right-dock').isVisible(), 'Tab toont ze terug');
  await win.keyboard.press('f');
  await win.waitForTimeout(500);
  ok(!(await win.locator('.menubar').isVisible()), 'F toont alleen de foto');
  await shot(win, 'klein-2-vol');
  await win.keyboard.press('f');
  await win.waitForTimeout(500);
  ok(await win.locator('.menubar').isVisible(), 'F brengt alles terug');

  // tweede document: Ctrl+Tab en laag kopiëren
  await open(red);
  const a = await ev(() => window.__yelu.ui().activeId);
  await win.keyboard.press('Control+Tab');
  ok((await ev(() => window.__yelu.ui().activeId)) !== a, 'Ctrl+Tab gaat naar het andere document');
  await ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: d.state.layers[1].id }); });
  await ev(() => window.__yelu.run('layer.copyToDoc'));
  await win.waitForFunction(() => window.__yelu.ui().docs[1].state.layers.length === 2, null, { timeout: 20000 });
  ok(true, 'laag naar ander document gekopieerd');

  // kader met vaste grootte
  await tool('marquee');
  await ev(() => window.__yelu.setUi({ marquee: { mode: 'size', w: 300, h: 200 } }));
  await click(100, 100);
  ok(await ev(() => !!window.__yelu.activeDoc().state.selection), 'klik met vaste grootte maakt een selectie');
  await win.keyboard.press('Control+h');
  ok(!(await ev(() => window.__yelu.ui().showEdges)), 'Ctrl+H verbergt de selectieranden');
});
