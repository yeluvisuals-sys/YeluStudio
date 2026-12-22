// Fase 10 blok 5: grepen, hoeken apart, streepjeslijn, vormen samenvoegen, punten bewerken, pad naar vorm.
// Gebruik: xvfb-run -a node scripts/e2e-vormen10.mjs <foto.jpg>
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ok, shot, tmp, dragDoc, docToPage } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

const wit = path.join(tmp, 'wit.png');
execFileSync('python3', ['-c', `import sys;from PIL import Image;Image.new('RGB',(1600,1000),(255,255,255)).save(sys.argv[1])`, wit]);

await suite('vormen10', async ({ win, ev, change, run, open }) => {
  await win.setViewportSize({ width: 1536, height: 816 }).catch(() => {});
  await open(wit);
  const px = (x, y) => ev(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
  const isRed = async (x, y) => { const c = await px(x, y); return c[0] > 0.8 && c[1] < 0.3; };
  const isWhite = async (x, y) => { const c = await px(x, y); return c[0] > 0.9 && c[1] > 0.9 && c[2] > 0.9; };
  const S = () => ev(() => window.__yelu.activeDoc().activeLayer.shape);
  const tool = (t) => ev((t) => window.__yelu.setUi({ tool: t, fg: '#ff0000' }), t);
  const deselect = () => ev(() => window.__yelu.activeDoc().setUiState({ activeLayerId: window.__yelu.activeDoc().state.layers.at(-1).id, selectedIds: [] }));
  const grip = async (id, x, y, shift) => {
    const b = await win.locator(`[data-grip="${id}"]`).boundingBox();
    const q = await docToPage(win, x, y);
    await change(async () => {
      if (shift) await win.keyboard.down('Shift');
      await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await win.mouse.down();
      await win.mouse.move((b.x + q[0]) / 2, (b.y + q[1]) / 2, { steps: 3 });
      await win.mouse.move(...q, { steps: 4 });
      await win.mouse.up();
      if (shift) await win.keyboard.up('Shift');
    });
  };

  await tool('rectShape');
  await change(() => dragDoc(win, [[200, 200], [600, 500]]));
  ok(await isRed(400, 350) && await isWhite(650, 350), 'rechthoek getekend');
  await grip('1,1', 700, 600);
  let s = await S();
  ok(Math.abs(s.b[0] - 700) < 4 && Math.abs(s.b[1] - 600) < 4 && await isRed(680, 580), `greep maakt de vorm groter (${s.b.map(Math.round)})`);
  await grip('r0', 300, 300);
  s = await S();
  ok(s.radius > 60 && await isWhite(208, 208) && await isWhite(692, 592), `alle hoeken rond (${s.radius})`);
  await grip('r2', 700, 600, true);
  s = await S();
  ok(s.radii && s.radii[2] < 5 && s.radii[0] > 60 && await isRed(692, 592) && await isWhite(208, 208), `Shift: alleen één hoek (${s.radii?.map(Math.round)})`);
  await shot(win, 'vormen10-01-hoeken');
  const over = await ev(() => { const b = document.querySelector('.options-bar'); return b.scrollWidth - b.clientWidth; });
  ok(over <= 1, `optiebalk past (${over})`);

  // tweede vorm: samenvoegen enz.
  await tool('ellipseShape');
  await change(() => dragDoc(win, [[500, 300], [900, 700]]));
  const two = () => ev(() => { const d = window.__yelu.activeDoc(); const v = d.state.layers.filter((l) => l.shape); d.setUiState({ activeLayerId: v[0].id, selectedIds: v.map((l) => l.id) }); return v.length; });
  ok(await two() === 2, 'twee vormlagen');
  await win.waitForSelector('button[title="Subtract Front Shape"]');
  for (const [title, inBoth, onlyA, onlyB] of [['Unite Shapes', 1, 1, 1], ['Subtract Front Shape', 0, 1, 0], ['Unite Shapes at Overlap', 1, 0, 0], ['Subtract Shapes at Overlap', 0, 1, 1]]) {
    await two();
    await change(() => win.locator(`button[title="${title}"]`).click());
    const r = [await isRed(620, 480), await isRed(350, 400), await isRed(800, 500)];
    const n = await ev(() => window.__yelu.activeDoc().state.layers.filter((l) => l.shape).length);
    ok(n === 1 && r[0] === !!inBoth && r[1] === !!onlyA && r[2] === !!onlyB, `${title}: ${r.join(', ')}`);
    if (title.startsWith('Subtract Front')) await shot(win, 'vormen10-02-aftrekken');
    await run('edit.undo');
  }
  await two();
  await run('shape.subtract');

  // punten bewerken
  await ev(() => void window.__yelu.run('shape.points'));
  await win.waitForFunction(() => window.__yelu.ui().tool === 'direct' && window.__yelu.activeDoc().activePath);
  await win.waitForTimeout(300);
  const a0 = await ev(() => window.__yelu.activeDoc().activePath.subpaths[0].anchors.map((a) => a.p));
  // het ankerpunt dat het meest links onderaan ligt naar buiten trekken
  const k = a0.reduce((b, p, i) => (p[0] - p[1] < a0[b][0] - a0[b][1] ? i : b), 0);
  await shot(win, 'vormen10-03-punten');
  await win.mouse.click(...(await docToPage(win, ...a0[k])));
  await change(() => dragDoc(win, [a0[k], [80, 850]]));
  const a1 = await ev((k) => window.__yelu.activeDoc().activePath.subpaths[0].anchors[k].p, k);
  ok(Math.hypot(a1[0] - 80, a1[1] - 850) < 6 && await isRed(170, 650), `punt verplaatst, vorm volgt (${a1.map(Math.round)})`);
  ok((await ev(() => window.__yelu.activeDoc().state.paths?.length ?? 0)) === 0, 'het vormpad komt niet los in de padenlijst');
  await run('edit.undo');

  // streepjeslijn
  await deselect();
  await tool('lineShape');
  await change(() => dragDoc(win, [[200, 900], [1400, 900]], { modifiers: ['Shift'] }));
  await win.waitForTimeout(200);
  const st0 = await S();
  ok(st0.kind === 'line', 'lijn getekend');
  const dash = win.locator('select[aria-label="Lijnsoort"]').first();
  ok(await dash.count() === 1, 'keuze voor de lijnsoort staat er');
  const vals = await dash.locator('option').evaluateAll((o) => o.map((x) => x.value));
  await change(() => dash.selectOption(vals[1]));
  let gaps = 0, was = null;
  for (let x = 220; x < 520; x += 1) { const r = await isRed(x, 900); if (was !== null && r !== was) gaps++; was = r; }
  ok(gaps > 6, `streepjes (${gaps} overgangen)`);
  await shot(win, 'vormen10-04-streepjes');

  // pad naar vorm, vorm naar pad
  await deselect();
  await ev(() => { const d = window.__yelu.activeDoc(); const p = (x, y) => ({ p: [x, y], i: [x, y], o: [x, y] }); d.commit({ ...d.history.current, paths: [{ id: 'p1', name: 'Driehoek', subpaths: [{ closed: true, anchors: [p(1000, 100), p(1400, 100), p(1200, 450)] }] }], activePathId: 'p1' }, 'pad'); });
  await run('path.toShape');
  ok((await S())?.kind === 'path' && await isRed(1200, 250) && await isWhite(1020, 400), 'pad wordt een vormlaag');
  const n0 = await ev(() => window.__yelu.activeDoc().state.paths.length);
  await run('layer.toPath');
  ok(await ev(() => window.__yelu.activeDoc().state.paths.length) === n0 + 1, 'vorm wordt een pad');
  // Ctrl+Z tot alles weg is en opnieuw
  for (let i = 0; i < 3; i++) await run('edit.undo');
  for (let i = 0; i < 3; i++) await run('edit.redo');
  ok(await isRed(1200, 250), 'ongedaan maken en opnieuw');
});
