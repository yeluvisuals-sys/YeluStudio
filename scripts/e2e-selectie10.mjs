// End-to-end test fase 10 blok 1: selectie verplaatsen en transformeren, snelmasker, historiepenseel, magnetisch en raster.
import { ok, compositePixel, waitIdle, shot, dragDoc } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('selectie10', async ({ win, ev, change, run, open }) => {
  const sel = (x, y) => ev(async ([x, y]) => { const d = window.__yelu.activeDoc(); return (await d.compositor.samplePixel(window.__yelu.compile(d.state, { selectionView: true }), x, y))[0]; }, [x, y]);
  const px = (x, y) => compositePixel(win, x, y);
  const near = (a, b, t = 0.02) => [0, 1, 2].every((c) => Math.abs(a[c] - b[c]) < t);
  const key = (k) => win.keyboard.press(k);
  const st = (f) => ev(`(() => { const s = window.__yelu.activeDoc().state; return ${f}; })()`);
  await open();
  await key('m');
  await change(() => dragDoc(win, [[200, 200], [400, 400]]));
  await change(() => dragDoc(win, [[300, 300], [600, 500]]));
  ok((await sel(250, 250)) === 0 && (await sel(550, 450)) === 1, 'in de selectie slepen verplaatst de selectie');
  await change(() => key('Shift+ArrowRight'));
  ok((await sel(505, 450)) === 0 && (await sel(705, 450)) === 1, 'pijltjes schuiven de selectie op');
  // magnetisch: bijna op de rand van het document
  await ev(() => window.__yelu.setUi({ snap: true }));
  await key('Control+d');
  await change(() => dragDoc(win, [[4, 5], [400, 400]]));
  ok((await sel(0, 0)) === 1, 'een kader klikt vast op de documentrand');
  // transformeren van de selectie, zonder de pixels
  await run('select.deselect');
  await change(() => dragDoc(win, [[200, 200], [400, 400]]));
  const before = await px(300, 300);
  await ev(() => void window.__yelu.run('select.transform'));
  await win.waitForFunction(() => !!window.__yelu.ui().xform);
  await win.waitForTimeout(400);
  await shot(win, 'seltransform10');
  await ev(() => window.__yelu.transform().setNumbers({ w: 200, h: 50 }));
  await change(() => key('Enter'));
  ok((await sel(120, 300)) > 0.9 && (await sel(300, 220)) === 0, 'selectie transformeren: breder en lager');
  ok(near(before, await px(300, 300), 0.001), 'de pixels blijven staan');
  // snelmasker
  await change(() => key('q'));
  ok((await st('!!s.quickMask && !s.selection')) && (await win.locator('.view-badges').innerText()).includes('Snelmasker'), 'Q opent het snelmasker');
  await ev(() => window.__yelu.setUi({ tool: 'brush', brush: { ...window.__yelu.ui().brush, size: 100, hardness: 1, opacity: 1, flow: 1 }, fg: '#ffffff' }));
  await change(() => dragDoc(win, [[800, 800], [1000, 800]]));
  await win.waitForTimeout(500);
  await shot(win, 'snelmasker10');
  await change(() => key('q'));
  ok((await sel(900, 800)) > 0.95 && (await sel(200, 300)) > 0.95 && (await sel(1200, 200)) === 0, 'geschilderd wit wordt selectie, de rest blijft');
  ok(near(before, await px(300, 300), 0.001), 'schilderen in het snelmasker raakt de foto niet');
  await run('edit.undo'); await run('edit.undo'); await run('edit.undo');
  ok(await st('!!s.selection && !s.quickMask'), 'ongedaan maken gaat stap voor stap terug');
  // leeg snelmasker zonder selectie = niets veranderd
  await run('select.deselect');
  await change(() => key('q')); await change(() => key('q'));
  ok(await st('!s.selection'), 'snelmasker zonder schilderen geeft geen selectie');
  // historiepenseel
  const orig = await px(500, 500);
  await ev(() => window.__yelu.setUi({ tool: 'brush', fg: '#ff0000' }));
  await change(() => dragDoc(win, [[450, 500], [700, 500]]));
  ok((await px(500, 500))[0] > 0.9 && (await px(500, 500))[1] < 0.1, 'rode streek geschilderd');
  await key('Shift+Y');
  ok(await ev(() => window.__yelu.ui().tool === 'histbrush'), 'Shift+Y kiest het historiepenseel');
  await change(() => dragDoc(win, [[480, 500], [540, 500]]));
  ok(near(await px(500, 500), orig, 0.003) && (await px(680, 500))[0] > 0.9, 'historiepenseel brengt plaatselijk de eerste stap terug');
  await win.getByText('Geschiedenis', { exact: true }).first().click();
  await win.waitForSelector('.hist-src.on');
  await shot(win, 'histbron10');
  ok((await win.locator('.hist-src.on').count()) === 1, 'de bron is aangeduid in Geschiedenis');
  // raster
  await key("Control+'");
  ok(await ev(() => window.__yelu.ui().showGrid), "Ctrl+' toont het raster");
  await win.waitForTimeout(400);
  await shot(win, 'raster10');
  await waitIdle(win);
});
