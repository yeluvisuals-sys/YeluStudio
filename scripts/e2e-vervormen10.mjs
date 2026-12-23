// Fase 10 blok 4: vaste vervormingen, vervormen in perspectief, kleurranden wegwerken en verwijderpenseel.
// Gebruik: YELU_MODELS_DIR=<map met lama> xvfb-run -a node scripts/e2e-vervormen10.mjs <foto.jpg>
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ok, shot, tmp } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

const gevel = path.join(tmp, 'gevel.png'), los = path.join(tmp, 'los.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
im = Image.new('RGB', (1400, 1000), (210,210,210)); d = ImageDraw.Draw(im)
d.polygon([(300,200),(700,100),(700,900),(300,800)], fill=(200,40,40))    # gevel links, in perspectief
d.polygon([(700,100),(1100,200),(1100,800),(700,900)], fill=(40,40,200))  # gevel rechts
im.save(sys.argv[1])
im = Image.new('RGBA', (600, 400), (0,0,0,0)); p = im.load()
for y in range(400):
    for x in range(600):
        dist = min(x-100, 500-x, y-80, 320-y)
        a = max(0, min(1, (dist+2)/4))
        g = max(0, min(1, (dist-2)/2)) if dist < 4 else 1                  # groene gloed tot 4 px naar binnen
        p[x,y] = (int(200*g), int(255-215*g), 40, int(a*255))
im.save(sys.argv[2])
`, gevel, los]);

await suite('vervormen10', async ({ win, ev, change, run, open }) => {
  const px = (x, y) => ev(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
  const f = (c) => c.map((v) => v.toFixed(2)).join(',');
  const red = (c) => c[0] > 0.7 && c[2] < 0.3 && c[3] > 0.9, blue = (c) => c[2] > 0.7 && c[0] < 0.3 && c[3] > 0.9;
  const scr = (x, y) => ev(([x, y]) => { const v = window.__yelu.activeDoc().view, r = document.querySelector('.canvas-host').getBoundingClientRect(); return [r.x + r.width / 2 + (x - v.cx) * v.zoom, r.y + r.height / 2 + (y - v.cy) * v.zoom]; }, [x, y]);
  const drag = async (a, b) => {
    const p = await scr(...a), q = await scr(...b);
    await win.mouse.move(...p);
    await win.mouse.down();
    await win.mouse.move((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, { steps: 3 });
    await win.mouse.move(...q, { steps: 3 });
    await win.mouse.up();
    await win.waitForTimeout(80);
  };
  const cmd = async (id) => { await ev((i) => void window.__yelu.run(i), id); await win.waitForTimeout(300); await win.waitForFunction(() => !window.__yelu.ui().task); };
  const xf = (g) => ev((g) => new Function('x', `return ${g}`)(window.__yelu.ui().xform), g);
  await win.setViewportSize({ width: 1536, height: 816 }).catch(() => {});

  // ---- vaste vervormingen ----
  await open(los);
  await cmd('edit.warp');
  await win.waitForSelector('.options-bar:has-text("Vorm")');
  await win.locator('.options-bar label[title^="Vaste"] select').selectOption('arc');
  await win.waitForTimeout(200);
  const bar = async (n) => {
    const over = await ev(() => { const b = document.querySelector('.options-bar'); return [...b.children].filter((c) => !c.classList.contains('opt-note') && c.getBoundingClientRect().right > b.getBoundingClientRect().right + 1).map((c) => c.textContent); });
    ok(!over.length, `balk ${n} past (${over.join('; ')})`);
  };
  await bar('verdraaien');
  await shot(win, 'vervormen10-01-boog');
  await change(() => win.keyboard.press('Enter'));
  // 90° boog van een vak van ±403 breed rond (300, 200): het midden blijft, de hoeken zakken
  const mid = await px(300, 200), corner = await px(110, 95), low = await px(140, 290);
  ok(mid[3] > 0.9 && corner[3] < 0.1 && low[3] > 0.9, `boog toegepast (${f(mid)} / ${f(corner)} / ${f(low)})`);
  await run('edit.undo');
  await cmd('edit.warp');
  for (const s of ['flag', 'fish', 'twist', 'squeeze', 'shellLower']) {
    await win.locator('.options-bar label[title^="Vaste"] select').selectOption(s);
    ok(await xf(`x.preset.style === '${s}'`), `vorm ${s}`);
  }
  await win.locator('.options-bar button:has-text("Rechtop")').click();
  ok(await xf('x.preset.vertical'), 'rechtop');
  const c0 = await scr(300, 200);
  await win.mouse.move(...c0); await win.mouse.down(); await win.mouse.move(c0[0] + 20, c0[1] + 10, { steps: 3 }); await win.mouse.up();
  ok(await xf('x.preset === null && x.warp'), 'zelf verder slepen kan');
  await win.keyboard.press('Escape');

  // ---- kleurranden ----
  const edge = await px(102, 200);
  ok(edge[1] > edge[0], `groene rand aanwezig (${f(edge)})`);
  await cmd('layer.decontaminate');
  await win.waitForSelector('.modal:has-text("Kleurranden wegwerken")');
  await win.locator('.modal .slider:has-text("Breedte") input[type=number]').fill('6');
  await win.waitForTimeout(1500);
  const prev = await px(102, 200);
  ok(prev[0] > 0.7 && prev[1] < 0.3, `voorvertoning zonder groen (${f(prev)})`);
  await shot(win, 'vervormen10-02-kleurrand');
  await win.locator('.modal label:has-text("Voorvertoning") input').click();
  ok((await px(102, 200))[1] > 0.5, 'voorvertoning uit toont het origineel');
  await win.locator('.modal label:has-text("Voorvertoning") input').click();
  await change(() => win.locator('.modal button.primary').click());
  const clean = await px(102, 200), soft = await px(99, 200);
  ok(clean[0] > 0.7 && clean[1] < 0.3 && soft[0] > 0.7 && soft[3] < 0.8 && soft[3] > 0.05, `groene rand weg, zachte rand blijft (${f(clean)} / ${f(soft)})`);
  await run('edit.undo');
  ok((await px(102, 200))[1] > 0.5, 'ongedaan maken');

  // ---- vervormen in perspectief ----
  await open(gevel);
  await cmd('edit.perspectiveWarp');
  await win.waitForSelector('.options-bar:has-text("Vlakken")');
  await bar('perspectief 1');
  await drag([320, 230], [660, 770]);
  ok(await xf('x.planes.n === 1'), 'eerste vlak getekend');
  for (const [a, b] of [[[320, 230], [300, 200]], [[660, 230], [700, 100]], [[660, 770], [700, 900]], [[320, 770], [300, 800]]]) await drag(a, b);
  await drag([700, 500], [1080, 500]);
  ok(await xf('x.planes.n === 2'), 'tweede vlak uit de rand getrokken');
  await drag([1080, 100], [1100, 200]);
  await drag([1080, 900], [1100, 800]);
  await shot(win, 'vervormen10-03-vlakken');
  await win.keyboard.press('Enter');
  ok(await xf("x.planes.phase === 'warp'"), 'Enter gaat naar vervormen');
  await bar('perspectief 2');
  // de gevels frontaal zetten
  for (const [a, b] of [[[300, 200], [300, 100]], [[300, 800], [300, 900]], [[1100, 200], [1100, 100]], [[1100, 800], [1100, 900]]]) await drag(a, b);
  await win.locator('.options-bar button:has-text("Allebei")').click();
  await win.waitForTimeout(200);
  await shot(win, 'vervormen10-04-vervormd');
  await change(() => win.keyboard.press('Enter'));
  const a = await px(310, 120), b = await px(1090, 885), l = await px(690, 500), r = await px(710, 500), o = await px(500, 60);
  ok(red(a) && blue(b) && red(l) && blue(r), `gevels recht getrokken (${f(a)} / ${f(b)})`);
  ok(o[0] > 0.7 && o[1] > 0.7, `lucht erboven blijft gevuld (${f(o)})`);
  await run('edit.undo');
  // op een slim object: opnieuw te openen
  await run('layer.toSmart');
  await cmd('edit.perspectiveWarp');
  await win.waitForSelector('.options-bar:has-text("Vlakken")');
  await drag([400, 300], [600, 700]);
  await win.keyboard.press('Enter');
  await drag([400, 300], [380, 280]);
  await change(() => win.keyboard.press('Enter'));
  ok(await ev(() => 'planes' in (window.__yelu.activeDoc().activeLayer.smart.transform ?? {})), 'slim object bewaart de vlakken');
  await cmd('edit.perspectiveWarp');
  await win.waitForFunction(() => window.__yelu.ui().xform);
  ok(await xf("x.planes?.phase === 'warp' && x.planes.n === 1"), 'opnieuw openen toont dezelfde vlakken');
  await win.keyboard.press('Escape');
  await run('edit.undo');
  await run('edit.undo');

  // ---- verwijderpenseel (met het model in YELU_MODELS_DIR) ----
  if (process.env.YELU_MODELS_DIR) {
    await run('layer.new');
    await ev(() => window.__yelu.setUi({ tool: 'remove', healSample: 'below', removeBrush: { ...window.__yelu.ui().removeBrush, size: 60 } }));
    const p = await scr(500, 500);
    await win.mouse.click(...p);
    await win.waitForTimeout(1500);
    await change(() => drag([480, 500], [530, 500]), 120000);
    const m = await ev(() => { const l = window.__yelu.activeDoc().state.layers[0]; return Object.keys(l.tiles).length; });
    ok(m > 0 && m < 5, `opvulling staat op de lege laag (${m} tegels)`);
    ok((await px(500, 500))[3] > 0.9, 'geen gat');
    await run('edit.undo');
    // lus: ook het midden gaat weg
    const L = [[420, 420], [580, 420], [580, 580], [420, 580], [420, 420]];
    await change(async () => {
      await win.mouse.move(...(await scr(...L[0])));
      await win.mouse.down();
      for (const q of L.slice(1)) await win.mouse.move(...(await scr(...q)), { steps: 6 });
      await win.mouse.up();
    }, 120000);
    ok(await ev(async () => { const d = window.__yelu.activeDoc(); const under = d.state.layers[1].id; d.setLayerProps(under, { visible: false }, 'test'); const c = await d.compositor.samplePixel(d.program, 500, 500); return c[3] > 0.9; }), 'een lus vult ook het midden');
    await shot(win, 'vervormen10-05-verwijderen');
  }
});
