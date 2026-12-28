// Fase 10 blok 4: kloonbronnen (schaal, hoek, spiegelen, lege laag, ander document, perspectief),
// patroonstempel, mengpenseel en verwijderpenseel. Gebruik: xvfb-run -a node scripts/e2e-klonen10.mjs <foto.jpg>
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ok, shot, tmp } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

const img = path.join(tmp, 'vlakken.png'), other = path.join(tmp, 'groen.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
im = Image.new('RGB', (1400, 1000), (200,200,200)); d = ImageDraw.Draw(im)
d.rectangle((200,200,259,239), fill=(255,0,0))      # rood blokje 60 x 40
d.rectangle((200,200,209,239), fill=(0,0,255))      # blauwe linkerrand
im.save(sys.argv[1])
Image.new('RGB', (800, 600), (0,180,0)).save(sys.argv[2])
`, img, other]);

await suite('klonen10', async ({ win, ev, change, run, open }) => {
  await open(img);
  const px = (x, y) => ev(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
  const f = (c) => c.map((v) => v.toFixed(2)).join(',');
  const red = (c) => c[0] > 0.9 && c[1] < 0.1 && c[2] < 0.1, blue = (c) => c[2] > 0.9 && c[0] < 0.1, grey = (c) => Math.abs(c[0] - c[1]) < 0.03 && Math.abs(c[0] - 0.784) < 0.03;
  const stroke = (pts, extra, size = 300, color = [0, 0, 0], patch = {}) => change(() => ev(async ([pts, extra, size, color, patch]) => {
    const d = window.__yelu.activeDoc();
    d.beginStroke({ size, hardness: 1, opacity: 1, flow: 1, spacing: 0.1, ...patch }, 'paint', color, extra);
    for (const p of pts) await d.strokeTo(p[0], p[1]);
    await d.endStroke();
  }, [pts, extra, size, color, patch]), 40000);
  const clone = (o) => ({ clone: { src: [230, 220], dst: [800, 600], scale: 1, angle: 0, flipX: false, flipY: false, quad: null, sample: 'layer', heal: false, ...o } });

  await stroke([[800, 600]], clone({}));
  ok(red(await px(815, 600)) && blue(await px(774, 600)) && grey(await px(765, 600)), 'gewoon klonen op ware grootte');
  await run('edit.undo');
  await stroke([[800, 600]], clone({ scale: 2 }));
  ok(red(await px(855, 635)) && blue(await px(745, 565)) && grey(await px(865, 600)) && grey(await px(800, 645)), 'kopie op 200 %: 120 × 80, blauwe rand links');
  await run('edit.undo');
  await stroke([[800, 600]], clone({ angle: 90 }));
  ok(blue(await px(800, 574)) && red(await px(800, 625)) && red(await px(785, 610)) && grey(await px(827, 600)), 'kopie 90° gedraaid: blauwe rand boven');
  await run('edit.undo');
  await stroke([[800, 600]], clone({ flipX: true }));
  ok(blue(await px(826, 600)) && red(await px(775, 600)), 'kopie gespiegeld: blauwe rand rechts');
  await run('edit.undo');
  // sterk verkleind: uit een verkleind niveau, zonder rafels
  await stroke([[800, 600]], clone({ scale: 0.25 }));
  const small = await px(801, 600);
  ok(small[0] > 0.9 && small[1] < 0.2 && grey(await px(812, 600)), `kopie op 25 % (${f(small)})`);
  await run('edit.undo');

  // op een lege laag
  await run('layer.new');
  await stroke([[800, 600]], clone({ sample: 'below', scale: 1.5 }));
  const layerOnly = await ev(() => { const l = window.__yelu.activeDoc().state.layers; return [Object.keys(l[0].tiles).length, l[1].name]; });
  ok(red(await px(830, 600)) && layerOnly[0] > 0, 'klonen op een lege laag uit wat eronder ligt');
  await ev(() => window.__yelu.activeDoc().setLayerProps(window.__yelu.activeDoc().state.layers[1].id, { visible: false }, 'test'));
  const alone = await px(830, 600), out = await px(500, 300);
  ok(red(alone) && out[3] < 0.01, 'alleen het gekloonde stuk staat op de laag');
  await run('edit.undo');
  await run('edit.undo');
  // retoucheren op een lege laag: de rode vlek vervangen door grijs
  await stroke([[215, 220], [245, 220]], clone({ src: [600, 220], dst: [215, 220], sample: 'below', heal: true }), 90);
  const healed = await px(230, 220);
  ok(grey(healed), `retoucheerpenseel op een lege laag (${f(healed)})`);
  await run('edit.undo');
  await stroke([[215, 220], [245, 220]], { spot: { sample: 'below' } }, 90);
  const spot = await px(230, 220);
  ok(grey(spot), `snel retoucheren op een lege laag (${f(spot)})`);
  await run('edit.undo');

  // perspectief: bronblokje ver weg, doel dichtbij in hetzelfde vlak
  const quad = [[100, 100], [1300, 350], [1300, 650], [100, 900]];
  await stroke([[1000, 500]], clone({ src: [230, 220], dst: [1000, 420], sample: 'below', quad }), 400);
  const box = await ev(async () => {
    const d = window.__yelu.activeDoc();
    let x0 = 1e9, x1 = -1;
    for (let x = 900; x < 1100; x += 2) { const c = await d.compositor.samplePixel(d.program, x, 430); if (c[1] < 0.3) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); } }
    return x1 - x0;
  });
  ok(box > 8 && box < 48, `in perspectief wordt wat verder ligt kleiner (${box} px in plaats van 60)`);
  await run('edit.undo');

  // patroonstempel
  await stroke([[700, 500]], { pattern: { pattern: { id: 'checker', name: '', w: 0, h: 0, data: '' }, scale: 1, origin: [0, 0] } });
  const a = await px(64 * 11 + 16, 64 * 8 + 16), b = await px(64 * 11 + 48, 64 * 8 + 16), c = await px(64 * 11 + 16, 64 * 8 + 48);
  ok(a[0] > 0.98 !== b[0] > 0.98 && b[0] > 0.98 === c[0] > 0.98, 'patroonstempel zet het dambord op zijn plaats');
  await run('edit.undo');

  // mengpenseel: groene verf over het rode blokje; nat = mengt, droog = zuivere kleur
  const mix = (m) => stroke([[150, 220], [330, 220]], { mixer: { wet: 0, load: 1, mix: 0, sample: 'below', ...m } }, 60, [0, 1, 0], { hardness: 0.8 });
  await mix({});
  const dry = await px(230, 220);
  ok(dry[1] > 0.9 && dry[0] < 0.1, `droog mengpenseel dekt gewoon (${f(dry)})`);
  await run('edit.undo');
  await mix({ wet: 0.8, mix: 0.7 });
  const wet = await px(245, 220);
  ok(wet[0] > 0.15 && wet[1] > 0.1, `nat mengpenseel mengt met de foto (${f(wet)})`);
  const carried = await px(300, 220);
  ok(carried[0] - carried[2] > 0.02, `en sleept het rood mee (${f(carried)})`);
  await run('edit.undo');
  await stroke([[150, 220], [1200, 220]], { mixer: { wet: 0, load: 0.1, mix: 0, sample: 'layer' } }, 40, [0, 1, 0]);
  const near = await px(160, 220), far = await px(1150, 220);
  ok(near[1] > 0.9 && near[0] < 0.2 && far[0] > 0.6, `weinig lading: de streek droogt op (${f(near)} naar ${f(far)})`);
  await run('edit.undo');
  // natte vinger met alle lagen op een lege laag
  await stroke([[230, 220], [330, 220]], { smudge: { strength: 0.95, sample: 'below' } }, 40);
  const sm = await px(290, 220);
  ok(sm[0] - sm[1] > 0.1, `natte vinger op een lege laag sleept de foto mee (${f(sm)})`);
  await run('edit.undo');

  // bediening: bron kiezen met Alt+klik, vlak tekenen, paneel
  await ev(() => window.__yelu.setUi({ tool: 'clone' }));
  const host = await win.locator('.canvas-host').boundingBox();
  const scr = (x, y) => ev(([x, y]) => { const v = window.__yelu.activeDoc().view, r = document.querySelector('.canvas-host').getBoundingClientRect(); return [r.x + r.width / 2 + (x - v.cx) * v.zoom, r.y + r.height / 2 + (y - v.cy) * v.zoom]; }, [x, y]);
  const click = async (x, y, mod) => { const p = await scr(x, y); if (mod) await win.keyboard.down(mod); await win.mouse.click(p[0], p[1]); if (mod) await win.keyboard.up(mod); };
  await win.locator('.options-bar button[aria-label="Kloonbron"]').click();
  await win.waitForSelector('.clone-panel');
  await win.locator('.options-bar label[title^="Waaruit"] select').selectOption('below');
  await click(230, 220, 'Alt');
  ok(await ev(() => { const s = window.__yelu.ui().cloneSlots[0]; return Math.abs(s.point[0] - 230) < 3 && !!s.docId; }), 'Alt+klik vult bron 1');
  await win.locator('.clone-panel label[title^="Schaal"] input[type=number]').fill('200');
  await change(() => click(600, 600));
  ok(await ev(async () => { const d = window.__yelu.activeDoc(); let n = 0; for (let x = 540; x < 660; x += 4) { const c = await d.compositor.samplePixel(d.program, x, 600); if (c[0] > 0.8 && c[1] < 0.2) n++; } return n; }) >= 10, 'klonen met de muis op 200 %');
  await shot(win, 'klonen10-01-paneel');
  await run('edit.undo');
  await win.locator('.clone-panel label:has-text("Klonen in een vlak") input').click();
  for (const [x, y] of [[100, 100], [950, 300], [950, 700], [100, 900]]) await click(x, y); // naast het paneel
  ok(await ev(() => window.__yelu.ui().clonePlane?.quad.length === 4), 'vlak met vier klikken getekend');
  await click(230, 220, 'Alt');
  await change(() => click(800, 450));
  await shot(win, 'klonen10-02-perspectief');
  await run('edit.undo');
  await win.locator('.clone-panel label:has-text("Klonen in een vlak") input').click();

  // bron in een andere foto
  await open(other);
  await ev(() => window.__yelu.setUi({ tool: 'clone', cloneSlot: 1 }));
  await click(400, 300, 'Alt');
  await ev(() => window.__yelu.setUi({ activeId: window.__yelu.ui().docs[0].id }));
  await win.waitForTimeout(500);
  await change(() => click(600, 600));
  const g = await px(600, 600);
  ok(g[1] > 0.6 && g[0] < 0.1, `klonen uit een andere open foto (${f(g)})`);
  await shot(win, 'klonen10-03-andere');
  // elke optiebalk past op het laptopscherm
  await win.setViewportSize({ width: 1536, height: 816 }).catch(() => {});
  for (const t of ['clone', 'heal', 'remove', 'spot', 'mixer', 'patternstamp', 'smudge']) {
    await ev((t) => window.__yelu.setUi({ tool: t }), t);
    await win.waitForTimeout(150);
    const over = await ev(() => { const b = document.querySelector('.options-bar'); return [...b.children].filter((c) => !c.classList.contains('opt-note') && c.getBoundingClientRect().right > b.getBoundingClientRect().right + 1).map((c) => c.textContent); });
    ok(!over.length, `optiebalk ${t} past (${over.join('; ')})`);
    if (t === 'mixer') await shot(win, 'klonen10-04-mixer');
  }
});
