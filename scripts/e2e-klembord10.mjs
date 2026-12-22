// End-to-end test fase 10 blok 1: kopiëren, knippen en plakken, ook van en naar andere programma's.
import { ok, compositePixel, waitIdle, shot, dragDoc } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('klembord10', async ({ app, win, ev, change, run, open }) => {
  const px = (x, y) => compositePixel(win, x, y);
  const near = (a, b, t = 0.02) => [0, 1, 2].every((c) => Math.abs(a[c] - b[c]) < t);
  const n = () => ev(() => window.__yelu.activeDoc().state.layers.length);
  const keys = async (k) => { await win.keyboard.press(k); };
  const idle = async () => { await win.waitForTimeout(400); await waitIdle(win); await win.waitForTimeout(300); };
  await open();
  await keys('m');
  await change(() => dragDoc(win, [[200, 700], [500, 900]]));
  const src = await px(300, 800);
  await keys('Control+c');
  await idle();
  // andere programma's zien een PNG
  const types = await app.evaluate(async ({ clipboard }) => (await clipboard.read()).flatMap((i) => i.types));
  ok(types.includes('image/png'), `afbeelding staat op het klembord van het systeem (${types})`);
  await change(() => keys('Control+Alt+v'));
  ok((await n()) === 2, 'plakken geeft een nieuwe laag');
  const only = await ev(async () => { const d = window.__yelu.activeDoc(); return [...await d.compositor.samplePixel(window.__yelu.compile(d.state, { solo: d.state.activeLayerId }), 300, 800), ...await d.compositor.samplePixel(window.__yelu.compile(d.state, { solo: d.state.activeLayerId }), 600, 800)]; });
  ok(near(only, src, 0.001) && only[3] === 1 && only[7] === 0, 'op dezelfde plaats, op volle kwaliteit, alleen de selectie');
  await run('edit.undo');
  // knippen
  await change(() => keys('Control+x'));
  ok((await px(300, 800))[3] < 0.01, 'knippen haalt de pixels weg');
  await idle();
  await run('edit.undo');
  // plakken in een andere selectie
  await change(() => dragDoc(win, [[900, 100], [1000, 200]]));
  await change(() => keys('Control+Alt+Shift+v'));
  ok(near(await px(950, 150), await px(350, 800), 0.12) && (await ev(() => !!window.__yelu.activeDoc().activeLayer.mask)), 'plakken in de selectie: midden erin, met masker');
  await shot(win, 'klembord10');
  // hele laag kopiëren: tekst blijft tekst
  await change(() => ev(async () => {
    const d = window.__yelu.activeDoc(), t = await window.__yelu.textOps();
    await t.addTextLayer(d, { ...t.DEFAULT_TEXT_STYLE, content: 'Hallo', x: 100, y: 100, vertical: false, size: 80 });
  }));
  await keys('Control+c');
  await idle();
  const before = await n();
  await change(() => keys('Control+v'));
  ok((await n()) === before + 1 && (await ev(() => window.__yelu.activeDoc().activeLayer.text?.content)) === 'Hallo', 'een tekstlaag kopiëren geeft een bewerkbare tekstlaag');
  // afbeelding uit een ander programma
  await app.evaluate(async ({ clipboard, ClipboardItem, nativeImage }) => {
    const w = 60, h = 40, b = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) b.set([0, 128, 255, 255], i * 4);
    const png = nativeImage.createFromBitmap(b, { width: w, height: h }).toPNG();
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
  });
  await change(() => keys('Control+v'));
  const c = await px(800, 533);
  ok(near(c, [1, 0.5, 0], 0.02), `afbeelding van een ander programma staat in het midden (${c.map((v) => v.toFixed(2))})`);
  const docs = await ev(() => window.__yelu.ui().docs.length);
  await ev(() => void window.__yelu.run('edit.pasteNew'));
  await win.waitForFunction((k) => window.__yelu.ui().docs.length > k, docs);
  await waitIdle(win);
  ok(JSON.stringify(await ev(() => { const s = window.__yelu.activeDoc().state; return [s.width, s.height]; })) === '[60,40]', 'plakken als nieuw document heeft de maat van het klembord');
  // groter dan het document: niets gaat verloren
  await ev(() => window.__yelu.setUi({ activeId: window.__yelu.ui().docs[0].id }));
  await run('edit.undo');
  await ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: d.state.layers.at(-1).id }); });
  await keys('Control+c');
  await idle();
  await ev(() => window.__yelu.setUi({ activeId: window.__yelu.ui().docs[1].id }));
  await change(() => keys('Control+v'));
  const s = await ev(() => { const l = window.__yelu.activeDoc().activeLayer; return l.smart?.bounds; });
  ok(s?.w === 1600, `een grotere laag wordt een slim object met alle pixels (${s?.w})`);
});
