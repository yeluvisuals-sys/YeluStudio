// Kleine functies, deel 4: pipetten in Niveaus en Curven, curve verslepen op de foto, voor/na naast elkaar.
import { ok, shot, compositePixel, docToPage, waitIdle } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('klein-4', async ({ win, ev, change, run, open }) => {
  await open();
  const px = (x, y) => compositePixel(win, x, y);
  const click = async (x, y) => { const [a, b] = await docToPage(win, x, y); await win.mouse.click(a, b); };
  const btn = (t) => win.locator('.tone-pick button', { hasText: t });
  const spread = (c) => Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3));
  const c0 = await px(400, 590);

  await run('adjust.levels');
  await btn('Neutraal').click();
  await change(() => click(400, 590));
  ok(spread(c0) > 0.03 && spread(await px(400, 590)) < 0.02, `niveaus: de aangeklikte plek is neutraal (${c0.slice(0, 3).map((v) => v.toFixed(2))} wordt ${(await px(400, 590)).slice(0, 3).map((v) => v.toFixed(2))})`);
  await btn('Wit').click();
  await change(() => click(400, 590));
  ok(Math.min(...(await px(400, 590)).slice(0, 3)) > 0.97, 'niveaus: de aangeklikte plek is wit');
  await shot(win, 'klein4-niveaus');
  await win.keyboard.press('Escape');
  ok(await ev(() => !window.__yelu.ui().pickHandler), 'Esc stopt de pipet');
  await run('edit.undo');
  await run('edit.undo');
  await run('edit.undo');

  await run('adjust.curves');
  await btn('Slepen').click();
  const n = await ev(() => window.__yelu.activeDoc().history.index);
  const [x, y] = await docToPage(win, 400, 590);
  await win.mouse.move(x, y);
  await win.mouse.down();
  await win.mouse.move(x, y - 20, { steps: 4 });
  await win.waitForTimeout(1500);
  await win.mouse.move(x, y - 40, { steps: 4 });
  await win.waitForTimeout(500);
  await win.mouse.up();
  await waitIdle(win);
  const c1 = await px(400, 590);
  ok(c1[1] > c0[1] + 0.08, `curve omhoog gesleept op de foto (${c0[1].toFixed(2)} naar ${c1[1].toFixed(2)})`);
  ok((await ev(() => window.__yelu.activeDoc().history.index)) <= n + 2 && (await ev(() => window.__yelu.activeDoc().activeLayer.adjust.curves.rgb.length)) === 3, 'met één punt in de curve');
  await btn('Zwart').click();
  await change(() => click(400, 590));
  ok(Math.max(...(await px(400, 590)).slice(0, 3)) < 0.03, 'curven: de aangeklikte plek is zwart');
  await win.keyboard.press('Escape');

  await ev(() => window.__yelu.run('view.split'));
  await win.waitForSelector('.split-line');
  await win.waitForTimeout(2500);
  await waitIdle(win);
  const grab = () => ev(() => { const c = document.querySelector('.gpu-canvas'), g = c.getContext('2d'); const r = (f) => { const d = g.getImageData(Math.round(c.width * f), c.height >> 1, 40, 40).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i + 1]; return s / (d.length / 4); }; return [r(0.4), r(0.6)]; });
  const a = await grab();
  const box = await win.locator('.canvas-host').boundingBox();
  await shot(win, 'klein4-voorna');
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await win.mouse.down();
  await win.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 4 });
  await win.mouse.up();
  await win.waitForTimeout(2000);
  await waitIdle(win);
  const b = await grab();
  ok(Math.abs(a[0] - b[0]) < 2 && b[1] > a[1] + 8, `links voor, rechts na; de lijn schuift (${a.map(Math.round)} / ${b.map(Math.round)})`);
  await ev(() => window.__yelu.run('view.split'));
  ok((await win.locator('.split-line').count()) === 0, 'weer uit');
});
