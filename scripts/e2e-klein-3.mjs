// Kleine functies, deel 3: hele foto draaien, vaste maat, buiten de foto, weggesneden delen terug, randen wegknippen, bijsnijden tot selectie.
import { ok, shot, compositePixel } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('klein-3', async ({ win, ev, change, run, open }) => {
  await open();
  const size = () => ev(() => { const s = window.__yelu.activeDoc().state; return [s.width, s.height]; });
  const px = (x, y) => compositePixel(win, x, y);
  const near = (a, b, e = 0.01) => a.every((v, i) => Math.abs(v - b[i]) < e);
  const select = (x, y, w, h) => change(() => ev(async (r) => void (await window.__yelu.selectionOps()).selectShape(window.__yelu.activeDoc(), [[[r[0], r[1]], [r[0] + r[2], r[1]], [r[0] + r[2], r[1] + r[3]], [r[0], r[1] + r[3]]]], 'replace', 'Rechthoek', false), [x, y, w, h]));
  const crop = (...a) => change(() => ev(async ([c, o]) => void (await window.__yelu.cropOps()).cropDocument(window.__yelu.activeDoc(), c, 'Bijsnijden', undefined, undefined, o), a));
  const [W, H] = await size();
  const p = await px(100, 50), q = await px(900, 600), m = await px(600, 337);

  await run('image.rot90');
  ok(near([...(await size())], [H, W], 1) && near(await px(H - 1 - 50, 100), p, 0.002), '90° rechtsom: canvas mee en dezelfde pixel');
  await run('image.rot-90');
  ok(near(await px(100, 50), p, 0.002) && near(await px(900, 600), q, 0.002), 'en weer terug, pixel per pixel gelijk');
  await run('image.flipH');
  ok(near(await px(W - 1 - 100, 50), p, 0.002), 'horizontaal gespiegeld');
  await run('image.rot180');
  ok(near(await px(100, H - 1 - 50), p, 0.002), '180° gedraaid');
  await run('image.flipV');
  ok(near(await px(100, 50), p, 0.002), 'alles samen heft elkaar op');

  // vaste maat, via het venster
  await ev(() => window.__yelu.run('image.crop'));
  await win.waitForSelector('.crop-canvas');
  await win.locator('.crop-ratio select').selectOption('px');
  await win.locator('.crop-size input').nth(0).fill('640');
  await win.locator('.crop-size input').nth(1).fill('400');
  await win.locator('.crop-dialog label.check', { hasText: 'Weggesneden delen' }).locator('input').check();
  await shot(win, 'klein3-bijsnijden');
  await change(() => win.locator('.crop-dialog .primary').click());
  ok(near(await size(), [640, 400], 0.1), `precies 640 × 400 (${await size()})`);
  await run('image.revealAll');
  ok(near([(await size())[0] / 640], [W / Math.min(W, H * 1.6)], 0.01), `alles weer zichtbaar (${await size()})`);
  await run('edit.undo');
  await run('edit.undo');
  ok(near(await size(), [W, H], 0.1), 'ongedaan maken');

  // bewaren zonder vergroten: pixels exact terug, ook na verschuiven van de uitsnede en met een aanpassing erbij
  await ev(() => window.__yelu.setUi({ cropKeep: true }));
  await select(300, 200, 400, 250);
  await run('image.cropSelection');
  ok(near(await size(), [400, 250], 0.1) && near(await px(300, 137), m, 0.002), 'bijgesneden tot de selectie');
  await select(50, 30, 200, 150);
  await run('image.cropSelection');
  await run('image.revealAll');
  ok(near(await size(), [W, H], 0.1) && near(await px(100, 50), p, 0.002) && near(await px(900, 600), q, 0.002) && near(await px(600, 337), m, 0.002), 'twee keer bijgesneden en alles exact terug');

  // kader buiten de foto, gevuld; daarna die rand wegknippen
  await ev(() => window.__yelu.setUi({ cropKeep: false, bg: '#ffffff' }));
  await crop({ angle: 0, x: -100, y: -60, w: W + 300, h: H + 100 }, { free: true, fill: [1, 1, 1] });
  ok(near(await size(), [W + 300, H + 100], 0.1) && near((await px(10, 10)).slice(0, 3), [1, 1, 1], 0.01) && near(await px(200, 110), p, 0.002), 'canvas erbij rond de foto, met kleur');
  await ev(() => window.__yelu.run('image.trim'));
  await win.getByText('De kleur linksboven').click();
  await shot(win, 'klein3-wegknippen');
  await change(() => win.locator('.floating .primary, .modal .primary').first().click());
  ok(near(await size(), [W, H], 3), `rand weggeknipt (${await size()})`);
  // rechtgezet én bewaard
  await ev(() => window.__yelu.setUi({ cropKeep: true }));
  await crop({ angle: 5, x: 200, y: 150, w: 600, h: 300 }, { keep: true });
  const c0 = await px(300, 150);
  await run('image.revealAll');
  const [w2, h2] = await size(), a = (5 * Math.PI) / 180;
  const x0 = Math.floor(W / 2 - (W / 2) * Math.cos(a) - (H / 2) * Math.sin(a)), y0 = Math.floor(H / 2 - (W / 2) * Math.sin(a) - (H / 2) * Math.cos(a));
  ok(w2 > W && h2 > H && near(await px(500 - x0, 300 - y0), c0, 0.002), `rechtgezet en toch alles terug (${w2} × ${h2})`);
});
