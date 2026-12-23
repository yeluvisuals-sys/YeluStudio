// Kleine functies, deel 6: kleurgroepen, gelijke kleuren, scherpe delen, transformatie herhalen, draaipunt.
import path from 'node:path';
import { ok, shot, compositePixel, waitIdle, docToPage } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('klein-6', async ({ win, ev, change, run, open, photo }) => {
  await open();
  const sel = (x, y) => ev(async ([a, b]) => { const Y = window.__yelu, d = Y.activeDoc(); return (await d.compositor.samplePixel(Y.compile(d.state, { selectionView: true }), a, b))[0]; }, [x, y]);
  const vals = async (...p) => { const o = []; for (const q of p) o.push(+(await sel(...q)).toFixed(2)); return o; };
  const select = (x, y, w, h) => change(() => ev(async (r) => void (await window.__yelu.selectionOps()).selectShape(window.__yelu.activeDoc(), [[[r[0], r[1]], [r[0] + r[2], r[1]], [r[0] + r[2], r[1] + r[3]], [r[0], r[1] + r[3]]]], 'replace', 'Rechthoek', false), [x, y, w, h]));
  const apply = () => change(() => win.locator('.floating button.primary').click());

  await ev(() => window.__yelu.run('select.colorRange'));
  await win.locator('.floating select').first().selectOption('highlights');
  await win.waitForTimeout(1500);
  await shot(win, 'klein6-hooglichten');
  await apply();
  { const v = await vals([600, 60], [700, 310]); ok(v[0] > 0.9 && v[1] < 0.1, `hooglichten: lucht wel, bomen niet (${v})`); }
  await select(500, 30, 60, 40);
  await run('select.similar');
  { const v = await vals([1100, 60], [700, 310]); ok(v[0] > 0.9 && v[1] < 0.1, `gelijke kleuren in de hele foto (${v})`); }
  await select(560, 300, 60, 20);
  await run('select.grow');
  { const v = await vals([700, 310], [600, 60]); ok(v[0] > 0.9 && v[1] < 0.1, `groeien blijft bij de bomen (${v})`); }
  await ev(() => window.__yelu.run('select.focus'));
  await win.waitForFunction(() => !document.querySelector('.floating button.primary')?.disabled);
  await win.waitForTimeout(1500);
  await shot(win, 'klein6-scherp');
  await apply();
  { const v = await vals([700, 310], [500, 60]); ok(v[0] > 0.8 && v[1] < 0.2, `scherpe delen: bomen wel, wolken niet (${v})`); }
  await run('select.deselect');

  // herhalen: twee keer dezelfde draaiing en verschuiving
  await change(() => ev((p) => void window.__yelu.placePaths([p]), path.join(path.dirname(photo), 'rood.png')));
  const T = () => ev(() => window.__yelu.transform());
  const quad = () => ev(() => window.__yelu.activeDoc().activeLayer.smart.transform.quad);
  await ev(() => void window.__yelu.run('edit.freeTransform'));
  await win.waitForFunction(() => window.__yelu.transform());
  await win.getByRole('button', { name: 'Draaipunt' }).click();
  await win.getByRole('button', { name: 'links boven' }).click();
  const q0 = await ev(() => window.__yelu.transform().quad);
  await ev(() => window.__yelu.transform().setNumbers({ angle: 30 }));
  const q1 = await ev(() => window.__yelu.transform().quad);
  ok(Math.hypot(q1[0][0] - q0[0][0], q1[0][1] - q0[0][1]) < 0.01 && Math.hypot(q1[2][0] - q0[2][0], q1[2][1] - q0[2][1]) > 50, 'draait rond het gekozen punt linksboven');
  await shot(win, 'klein6-draaipunt');
  // het punt verslepen
  const [ax, ay] = await docToPage(win, q1[0][0], q1[0][1]);
  await win.mouse.move(ax, ay);
  await win.mouse.down();
  await win.mouse.move(ax - 30, ay - 40, { steps: 4 });
  await win.mouse.up();
  ok(await ev(() => { const r = window.__yelu.transform().ref; return r[0] !== 0 && r[1] !== 0; }), 'draaipunt versleept');
  await change(() => win.keyboard.press('Enter'));
  const a = await quad();
  await run('edit.transformAgain');
  const b = await quad();
  const ang = (q) => (Math.atan2(q[1][1] - q[0][1], q[1][0] - q[0][0]) * 180) / Math.PI;
  ok(Math.abs(ang(a) - 30) < 0.01 && Math.abs(ang(b) - 60) < 0.01, `herhaald: ${ang(a).toFixed(1)}° en ${ang(b).toFixed(1)}°`);
  const n = await ev(() => window.__yelu.activeDoc().state.layers.length);
  await run('edit.transformCopy');
  for (let i = 0; i < 40 && Math.abs(ang(await quad()) - 90) > 0.01; i++) await win.waitForTimeout(500);
  await waitIdle(win);
  ok((await ev(() => window.__yelu.activeDoc().state.layers.length)) === n + 1 && Math.abs(ang(await quad()) - 90) < 0.01, 'en op een kopie');
});
