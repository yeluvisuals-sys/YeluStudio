// End-to-end test fase 10 blok 1: vergrendelen, zoeken, samen transformeren, uitlijnen, verdelen, pijltjes, maskers die meegaan.
import { ok, compositePixel, shot, dragDoc } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('lagen10', async ({ win, ev, change, run, open }) => {
  const key = (k) => win.keyboard.press(k);
  const px = (x, y) => compositePixel(win, x, y);
  const isRed = async (x, y) => { const c = await px(x, y); return c[0] > 0.9 && c[1] < 0.1 && c[2] < 0.1; };
  const bounds = (i) => ev(async (i) => { const d = window.__yelu.activeDoc(); const b = await (await window.__yelu.layerOps()).layerBounds(d, d.state.layers[i]); return [b.x, b.y, b.w, b.h]; }, i);
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const select = (...idx) => ev((idx) => { const d = window.__yelu.activeDoc(); const l = d.state.layers; d.setUiState({ activeLayerId: l[idx[0]].id, selectedIds: idx.slice(1).map((i) => l[i].id), editMask: false }); }, idx);
  await open();
  await ev(() => window.__yelu.setUi({ snap: false, fg: '#ff0000' }));
  // drie rode blokjes op eigen lagen: 0 = rechts, 1 = midden, 2 = links
  for (const [x, y, w, h] of [[100, 100, 100, 100], [330, 250, 60, 120], [700, 400, 200, 80]]) {
    await run('layer.new');
    await ev(() => window.__yelu.setUi({ tool: 'marquee' }));
    await change(() => dragDoc(win, [[x, y], [x + w, y + h]]));
    await run('edit.fillFg');
    await run('select.deselect');
  }
  ok(eq(await bounds(0), [700, 400, 200, 80]) && eq(await bounds(2), [100, 100, 100, 100]), 'begrenzing van lagen klopt');
  await select(0, 1, 2);
  await run('align.top');
  ok((await bounds(0))[1] === 100 && (await bounds(1))[1] === 100, 'boven uitlijnen op elkaar');
  await run('distribute.gapsH');
  ok((await bounds(1))[0] === 420, `gelijke tussenruimte (${await bounds(1)})`);
  await run('edit.undo'); await run('edit.undo');
  ok(eq(await bounds(1), [330, 250, 60, 120]), 'elk één stap terug');
  // samen transformeren
  await ev(() => void window.__yelu.run('edit.freeTransform'));
  await win.waitForFunction(() => !!window.__yelu.ui().xform);
  await win.waitForTimeout(300);
  await shot(win, 'samen10');
  await ev(() => window.__yelu.transform().setNumbers({ w: 50, h: 50 }));
  await change(() => key('Enter'));
  ok(eq(await bounds(0), [600, 345, 100, 40]) && eq(await bounds(2), [300, 195, 50, 50]), `samen 50 % rond het midden (${await bounds(0)} / ${await bounds(2)})`);
  await run('edit.undo');
  // slepen met het verplaatsgereedschap
  await key('v');
  await change(() => dragDoc(win, [[750, 430], [800, 480]]));
  ok(eq(await bounds(0), [750, 450, 200, 80]) && eq(await bounds(2), [150, 150, 100, 100]), `samen verslepen (${await bounds(0)} / ${await bounds(2)})`);
  await run('edit.undo');
  // magnetisch verplaatsen op een andere laag
  await ev(() => window.__yelu.setUi({ snap: true }));
  await select(1);
  await change(() => dragDoc(win, [[360, 300], [361, 153], [362, 153]]));
  ok((await bounds(1))[1] === 100, `klikt vast op de bovenrand van een andere laag (${await bounds(1)})`);
  await run('edit.undo');
  // pijltjes: één stap
  const n = await ev(() => window.__yelu.activeDoc().history.index);
  await select(1);
  for (let i = 0; i < 3; i++) { await key('ArrowRight'); await win.waitForTimeout(150); }
  await win.waitForFunction((n) => window.__yelu.activeDoc().history.index > n, n);
  await win.waitForTimeout(1500); // de laatste pijltjes worden bij dezelfde stap gevoegd
  ok((await bounds(1))[0] === 333 && (await ev(() => window.__yelu.activeDoc().history.index)) === n + 1, `pijltjes schuiven per pixel, als één stap (${await bounds(1)}, stappen ${await ev(() => window.__yelu.activeDoc().history.index)} na ${n})`);
  await run('edit.undo');
  // masker gaat mee
  await ev(() => window.__yelu.setUi({ tool: 'marquee' }));
  await change(() => dragDoc(win, [[330, 250], [360, 370]]));
  await run('layer.addMask');
  await select(1);
  await key('v');
  await change(() => dragDoc(win, [[340, 300], [540, 300]]));
  ok((await isRed(540, 300)) && !(await isRed(575, 300)), `het laagmasker verhuist mee (${await px(540, 300)} / ${await px(575, 300)})`);
  await run('edit.undo'); await run('edit.undo'); await run('select.deselect');
  // vergrendelen
  const lock = (t) => win.locator(`.layer-locks button[title*="${t}"]`).click();
  await lock('Lock Transparent Pixels');
  await run('select.all');
  await ev(() => window.__yelu.setUi({ fg: '#00ff00' }));
  await run('edit.fillFg');
  await run('select.deselect');
  const g = await px(350, 300);
  ok(g[1] > 0.9 && g[0] < 0.1 && eq(await bounds(1), [330, 250, 60, 120]), `transparante pixels vergrendeld: vullen kleurt alleen wat er al staat (${g} / ${await bounds(1)})`);
  await lock('Lock Transparent Pixels');
  await lock('Lock Image Pixels');
  const idx = await ev(() => window.__yelu.activeDoc().history.index);
  await ev(() => window.__yelu.setUi({ tool: 'brush' }));
  await dragDoc(win, [[340, 300], [380, 300]]);
  await win.waitForTimeout(400);
  ok((await ev(() => window.__yelu.activeDoc().history.index)) === idx, 'pixels vergrendeld: schilderen gaat niet');
  await key('Control+/');
  await ev(() => void window.__yelu.run('layer.delete'));
  await win.waitForTimeout(300);
  ok((await ev(() => window.__yelu.activeDoc().state.layers.length)) === 4 && (await win.locator('.badge.lock').count()) === 1, 'alles vergrendeld: verwijderen gaat niet, slotje zichtbaar');
  // zoeken en filteren
  await win.click('.layer-controls button[title^="Lagen zoeken"]');
  await win.fill('.layer-search input', 'achter');
  ok((await win.locator('.layers-panel .layer-list .layer-row').count()) === 1, 'zoeken op naam');
  await win.fill('.layer-search input', '');
  await win.selectOption('.layer-search select', 'locked');
  ok((await win.locator('.layers-panel .layer-list .layer-row').count()) === 1, 'filteren op vergrendeld');
  await shot(win, 'lagen10');
  await win.selectOption('.layer-search select', '');
});
