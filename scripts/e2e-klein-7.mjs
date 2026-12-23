// Kleine functies, deel 7: overvloeimodus voor penselen, vullen, omlijnen, afzwakken, inkleuren, bewaarde gereedschappen.
import { ok, shot, compositePixel, dragDoc, docToPage } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('klein-7', async ({ win, ev, change, run, open }) => {
  await open();
  const px = (x, y) => compositePixel(win, x, y);
  const near = (a, b, t = 0.03) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) < t);
  const f = (a) => a.slice(0, 3).map((v) => v.toFixed(2)).join('/');
  const select = (x, y, w, h) => change(() => ev(async (r) => void (await window.__yelu.selectionOps()).selectShape(window.__yelu.activeDoc(), [[[r[0], r[1]], [r[0] + r[2], r[1]], [r[0] + r[2], r[1] + r[3]], [r[0], r[1] + r[3]]]], 'replace', 'Rechthoek', false), [x, y, w, h]));
  const primary = () => change(() => win.locator('.floating button.primary').click());
  const undo = () => run('edit.undo');

  // penseel: vermenigvuldigen met middengrijs = half zo licht
  await ev(() => { const u = window.__yelu.ui(); window.__yelu.setUi({ tool: 'brush', fg: '#808080', brush: { ...u.brush, size: 80, hardness: 1, opacity: 1, flow: 1, smoothing: 0 } }); });
  await win.locator('.options-bar select[class], .options-bar .opt select').first().selectOption('multiply');
  const a = await px(600, 60);
  await change(() => dragDoc(win, [[560, 60], [640, 60]]));
  const b = await px(600, 60);
  ok(near(b, a.map((v) => v * 0.502)), `penseel vermenigvuldigen (${f(a)} naar ${f(b)})`);
  await undo();
  ok(near(await px(600, 60), a, 0.005), 'ongedaan maken');

  // vullen met wit in modus Verschil: de foto keert om binnen de selectie
  await select(500, 40, 200, 60);
  await ev(() => window.__yelu.run('edit.fill'));
  await win.locator('.floating select').nth(0).selectOption('white');
  await win.locator('.floating select').nth(1).selectOption('difference');
  await shot(win, 'klein7-vullen');
  await primary();
  { const c = await px(600, 60); ok(near(c, a.map((v) => 1 - v)), `vullen in modus Verschil (${f(c)})`); }
  // afzwakken tot 50 %: precies ertussenin, dus middengrijs
  await ev(() => window.__yelu.run('edit.fade'));
  await win.locator('.floating input[type=number]').fill('50');
  await win.keyboard.press('Enter');
  await win.waitForTimeout(400);
  await shot(win, 'klein7-afzwakken');
  await primary();
  { const c = await px(600, 60); ok(near(c, [0.5, 0.5, 0.5]), `afzwakken tot de helft (${f(c)})`); }
  await undo(); await undo();
  // patroon
  await ev(() => window.__yelu.run('edit.fill'));
  await win.locator('.floating select').nth(0).selectOption('pattern');
  await win.locator('.floating select').nth(1).selectOption('normal');
  await shot(win, 'klein7-patroon');
  await primary();
  { const c = await px(600, 60), o = await px(600, 130); ok(!near(c, a, 0.02) && o[3] === 1, `vullen met patroon (${f(c)})`); }
  await undo();

  // omlijnen
  await run('select.all');
  await ev(() => { window.__yelu.setUi({ fg: '#ff0000' }); window.__yelu.run('edit.strokeSelection'); });
  await win.locator('.floating input[type=number]').first().fill('10');
  await win.keyboard.press('Enter');
  await shot(win, 'klein7-omlijnen');
  await primary();
  { const e1 = await px(3, 3), e2 = await px(1195, 400), m = await px(30, 30); ok(near(e1, [1, 0, 0]) && near(e2, [1, 0, 0]) && !near(m, [1, 0, 0], 0.2), `kader langs de fotorand (${f(e1)} ${f(e2)} ${f(m)})`); }
  await undo();
  await select(500, 40, 200, 100);
  await ev(() => { const s = window.__yelu.ui().strokeOpts; window.__yelu.setUi({ strokeOpts: { ...s, where: 'outside', newLayer: true } }); window.__yelu.run('edit.strokeSelection'); });
  const steps = await ev(() => window.__yelu.activeDoc().history.index);
  await primary();
  { const o = await px(494, 90), i = await px(506, 90), n = await ev(() => [window.__yelu.activeDoc().state.layers.length, window.__yelu.activeDoc().history.index]); ok(near(o, [1, 0, 0]) && !near(i, [1, 0, 0], 0.2) && n[0] === 2 && n[1] === steps + 1, `omlijnen buitenkant op een nieuwe laag, in één stap (${f(o)} ${f(i)} ${n})`); }
  await undo();
  await run('select.deselect');

  // emmer en verloop met een modus
  await ev(() => window.__yelu.setUi({ tool: 'bucket', fg: '#808080' }));
  await win.locator('.options-bar select').nth(1).selectOption('multiply');
  await shot(win, 'klein7-emmer');
  const click = async (x, y) => { const p = await docToPage(win, x, y); await win.mouse.click(p[0], p[1]); };
  await change(() => click(600, 60));
  { const c = await px(600, 60); ok(near(c, a.map((v) => v * 0.502)), `emmer vermenigvuldigen (${f(c)})`); }
  await undo();
  await ev(() => { const g = window.__yelu.ui().gradient; window.__yelu.setUi({ tool: 'gradient', gradient: { ...g, colors: 'bw', blend: 'multiply', dither: false } }); });
  await change(() => dragDoc(win, [[200, 60], [1000, 60]]));
  { const c = await px(600, 60); ok(near(c, a.map((v) => v * 0.5), 0.04), `verloop vermenigvuldigen (${f(c)})`); }
  await undo();

  // inkleuren
  await change(() => ev(() => void window.__yelu.run('adjust.hsl')));
  await win.getByLabel('Inkleuren in één tint').check();
  await win.waitForTimeout(300);
  await shot(win, 'klein7-inkleuren');
  { const c = await px(600, 60), e = await px(700, 310); ok(c[0] > c[1] && c[1] > c[2] && e[0] > e[1] && e[1] > e[2], `inkleuren in één tint (${f(c)} ${f(e)})`); }
  await undo(); await undo();

  // bewaarde gereedschapsinstellingen
  await ev(() => window.__yelu.setUi({ tool: 'brush', fg: '#00ff00' }));
  await win.locator('.tool-presets > button').click();
  await win.locator('.tool-presets input[type=text]').fill('Test 80');
  await win.getByLabel('Voorgrondkleur mee bewaren').check();
  await win.getByRole('button', { name: 'Bewaren' }).click();
  await win.getByRole('button', { name: 'Test 80', exact: true }).waitFor();
  await shot(win, 'klein7-bewaard');
  await win.getByRole('button', { name: 'Beginwaarden' }).click();
  const size0 = await ev(() => window.__yelu.ui().brush.size);
  await ev(() => window.__yelu.setUi({ fg: '#000000', tool: 'wand' }));
  await win.locator('.tool-presets > button').click();
  await win.getByLabel('Van alle gereedschappen').check();
  await win.getByRole('button', { name: 'Test 80 · Penseel' }).click();
  { const s = await ev(() => { const u = window.__yelu.ui(); return [u.tool, u.brush.size, u.brush.blend, u.fg]; }); ok(size0 !== 80 && s.join() === 'brush,80,multiply,#00ff00', `bewaard gereedschap terug (${s}; begin ${size0})`); }

  // pipet en kloonvoorbeeld
  await ev(() => window.__yelu.setUi({ tool: 'eyedropper' }));
  await win.locator('.options-bar select').selectOption('11');
  await shot(win, 'klein7-pipet');
  await click(700, 310);
  await win.waitForFunction(() => window.__yelu.ui().fg !== '#00ff00', null, { timeout: 8000 }).catch(() => {});
  ok(await ev(() => window.__yelu.ui().sampleSize === 11 && window.__yelu.ui().fg !== '#00ff00'), 'pipet meet over 11 × 11');
  await ev(() => { const u = window.__yelu.ui(); window.__yelu.setUi({ tool: 'clone', stamp: { ...u.stamp, size: 160 } }); });
  const s = await docToPage(win, 700, 310), t = await docToPage(win, 700, 100);
  await win.keyboard.down('Alt'); await win.mouse.click(s[0], s[1]); await win.keyboard.up('Alt');
  await win.mouse.move(t[0] - 5, t[1]); await win.mouse.move(t[0], t[1]);
  await win.waitForTimeout(400);
  await shot(win, 'klein7-kloonvoorbeeld');
});
