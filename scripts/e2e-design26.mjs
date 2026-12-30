// Test van het paneel Design (0.26.0): alle stijlen op tekst, regelaars, foto uitknippen, bewaren en PSD.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-design26.mjs [tekst|regelaars|foto|alles] [soorten, bv. paper,solid]
// Met YELU_MODELS_DIR en een foto: node scripts/e2e-design26.mjs uitknippen <foto> test het uitknippen met het echte model.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp, compositePixel } from './e2e-lib.mjs';

const part = process.argv[2] ?? 'alles';
const photo = path.join(tmp, 'foto.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw, ImageFilter
im = Image.new('RGB', (1200, 900), (205, 212, 220)); d = ImageDraw.Draw(im)
for y in range(900): d.line((0, y, 1200, y), fill=(120 + y // 12, 150 + y // 16, 200 - y // 12))
d.ellipse((380, 200, 820, 700), fill=(214, 84, 40)); d.ellipse((470, 280, 610, 420), fill=(250, 190, 120))
im.filter(ImageFilter.GaussianBlur(1)).save(sys.argv[1])
`, photo]);
const leeg = path.join(tmp, 'leeg.png');
execFileSync('python3', ['-c', `import sys\nfrom PIL import Image\nImage.new('RGB', (1200, 800), (255, 255, 255)).save(sys.argv[1])`, leeg]);
const { app, win, errors } = await launch();
await win.setViewportSize({ width: 1536, height: 816 });
const ev = (fn, arg) => win.evaluate(fn, arg);
const step = async (f) => { await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; }); await f(); await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0 && !window.__yelu.ui().task, null, { timeout: 90000 }); await waitIdle(win); };
const run = (id) => step(() => ev((id) => void window.__yelu.run(id), id));
const open = async (p) => { const n = await ev(() => window.__yelu.ui().docs.length); await ev((p) => void window.__yelu.openFiles([p]).catch(() => {}), p); await win.waitForFunction((n) => window.__yelu.ui().docs.length > n, n, { timeout: 60000 }); await waitIdle(win); };
const st = () => ev(() => { const d = window.__yelu.activeDoc(), l = d.activeLayer; return { n: d.state.layers.length, index: d.history.index, names: d.state.layers.map((x) => x.name), vis: d.state.layers.map((x) => x.visible), kinds: d.state.layers.map((x) => x.kind), text: l?.text?.content, filters: l?.smart?.filters.map((f) => f.params), bounds: l?.smart?.bounds, transform: l?.smart?.transform, sel: !!d.state.selection, tiles: Object.keys(l?.tiles ?? {}).length }; });
const near = (a, b, e) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) < e);
/** verschil tussen twee beelden, op een raster van punten */
const print = () => ev(async () => { const d = window.__yelu.activeDoc(), px = new Uint16Array(await d.compositePixels()), out = []; for (let i = 0; i < px.length; i += 4 * 211) out.push(px[i], px[i + 1], px[i + 2], px[i + 3]); return out; });
const diff = (a, b) => a.reduce((s, v, i) => s + (v !== b[i] ? 1 : 0), 0) / a.length;
const tab = (f) => win.locator(`[data-family=${f}]`).click();
const only = process.argv[3]?.split(',');
const FAM = await ev(async () => (await window.__yelu.design()).DESIGN.map((f) => [f.id, f.styles.map((s) => s.id)]));

const text = async () => {
  await open(leeg);
  await tab('solid');
  await win.waitForTimeout(3000);
  await shot(win, 'design26-leeg');
  await win.locator('[data-design=chrome]').click();
  await win.waitForSelector('text=lege achtergrond', { timeout: 10000 });
  ok((await st()).n === 1, 'op een lege achtergrond: uitleg in plaats van een stijl');
  await win.locator('.design-word input').fill('YELU');
  await step(() => win.locator('.design-word button').click());
  let s = await st();
  ok(s.text === 'YELU' && s.filters.length === 1 && s.filters[0].family === 'solid', 'een getypt woord staat meteen in 3D in beeld');
  const { W, H } = await ev(() => { const d = window.__yelu.activeDoc().state; return { W: d.width, H: d.height }; });
  ok(Math.abs(s.bounds.x + s.bounds.w / 2 - W / 2) < W * 0.02 && Math.abs(s.bounds.y + s.bounds.h / 2 - H / 2) < H * 0.02, 'het woord staat in het midden');
  await step(() => win.locator('.design-panel button', { hasText: 'Achtergrond erbij' }).click());
  s = await st();
  const n = s.n, seen = [];
  for (const [f, styles] of FAM) {
    if (part === 'regelaars' || (part === 'tekst' && only && !only.includes(f))) continue;
    await tab(f);
    for (const id of styles) {
      if ((await st()).filters[0].style !== id) await step(() => win.locator(`[data-design=${id}]`).click());
      const now = await st(), p = await print();
      if (seen.length) ok(now.filters.length === 1 && now.filters[0].style === id && now.tiles > 0 && diff(p, seen.at(-1)) > 0.003, `${f}/${id}`);
      seen.push(p);
    }
    await win.waitForTimeout(1500);
    await shot(win, `design26-${f}`);
  }
  s = await st();
  ok(s.n === n && s.text === 'YELU', 'alle stijlen op dezelfde laag, tekst blijft tekst');
  if (part === 'tekst') return;
  const back = () => ev(() => window.__yelu.activeDoc().state.layers.find((l) => l.kind === 'adjust').adjust.color), bg = await back();
  // schuif: één stap
  await tab('neon');
  await step(() => win.locator('[data-design=tube]').click());
  const bg2 = await back();
  ok(bg2 === '#120a1f' && bg2 !== bg, `achtergrond volgt de stijl (${bg2})`);
  const i0 = (await st()).index, range = win.locator('.design-panel label[title^="Dikte"] input[type=range]');
  await range.scrollIntoViewIfNeeded();
  const b = await range.boundingBox();
  await win.mouse.move(b.x + b.width * 0.35, b.y + b.height / 2); await win.mouse.down();
  for (let i = 1; i <= 8; i++) { await win.mouse.move(b.x + b.width * (0.35 + i * 0.05), b.y + b.height / 2); await win.waitForTimeout(40); }
  await step(() => win.mouse.up());
  await win.waitForTimeout(900);
  s = await st();
  ok(s.index === i0 + 1 && s.filters[0].values.thick > 60, `schuif slepen wordt één stap (${s.index - i0}, ${s.filters[0].values.thick})`);
  const a = await print();
  await win.waitForTimeout(500);
  await step(() => win.locator('.design-colors input').first().fill('#00ff66'));
  ok((await st()).filters[0].colors[0] === '#00ff66' && diff(await print(), a) > 0.003, 'kleur aanpassen');
  // tekst bewerken houdt de stijl
  await step(() => ev(async () => { const d = window.__yelu.activeDoc(), l = d.activeLayer; await (await window.__yelu.textOps()).updateTextLayer(d, l.id, { ...l.text, content: 'HALLO' }); }));
  s = await st();
  ok(s.text === 'HALLO' && s.filters[0].style === 'tube', 'andere tekst, zelfde stijl');
  await shot(win, 'design26-hallo');
  const file = path.join(tmp, 'design.yelu'), psd = path.join(tmp, 'design.psd'), full = await print();
  await ev((p) => window.__yelu.activeDoc().saveProject(p), file);
  await open(file);
  ok(diff(await print(), full) < 0.001 && (await st()).filters[0].style === 'tube', 'project heropend: zelfde beeld, nog aanpasbaar');
  await ev((p) => window.__yelu.savePsd(window.__yelu.activeDoc(), p), psd);
  const P = [Math.round(W / 2), Math.round(H / 2)], c = await compositePixel(win, ...P);
  await open(psd);
  ok(near(await compositePixel(win, ...P), c, 0.02), 'PSD toont hetzelfde beeld');
};

const foto = async () => {
  await open(photo);
  await tab('print');
  await win.waitForTimeout(3500);
  await shot(win, 'design26-foto');
  const orig = await print();
  await step(() => win.locator('[data-design=halftone]').click());
  let s = await st();
  ok(s.n === 1 && s.filters[0].style === 'halftone' && diff(await print(), orig) > 0.5, 'raster over de hele foto, op dezelfde laag');
  await run('edit.undo');
  ok(diff(await print(), orig) === 0, 'ongedaan maken geeft de foto terug');
  // hele foto als instantfoto
  await tab('paper');
  await win.locator('.design-panel .seg button', { hasText: 'Hele foto' }).click();
  await step(() => win.locator('[data-design=instant]').click());
  s = await st();
  ok(s.n === 3 && s.kinds[1] === 'adjust' && !s.vis[2] && s.transform, 'hele foto als instantfoto: kopie, achtergrond, foto verborgen');
  ok(near(await compositePixel(win, 15, 15), [0xd8, 0xc7, 0xad].map((v) => v / 255), 0.02), 'achtergrond rond de instantfoto');
  await shot(win, 'design26-instant');
  await run('edit.undo');
  ok((await st()).n === 1, 'in één keer ongedaan');
  // met een selectie: sticker van het stuk
  const select = () => step(() => ev(async () => { const m = await window.__yelu.selectionOps(), d = window.__yelu.activeDoc(), pts = Array.from({ length: 90 }, (_, i) => [600 + 220 * Math.cos(i * Math.PI / 45), 450 + 250 * Math.sin(i * Math.PI / 45)]); await m.selectShape(d, [pts], 'replace', 'test'); }));
  await select();
  await step(() => win.locator('[data-design=sticker]').click());
  s = await st();
  ok(s.n === 3 && !s.sel && s.bounds.w > 420 && s.bounds.w < 460, `sticker van de selectie (${s.bounds.w} breed)`);
  ok(near(await compositePixel(win, 600, 190), [1, 1, 1], 0.06), 'witte rand rond de sticker');
  await shot(win, 'design26-sticker');
  await tab('solid');
  await step(() => win.locator('[data-design=matte]').click());
  s = await st();
  ok(s.n === 3 && s.filters.length === 1 && s.filters[0].style === 'matte', 'van sticker naar 3D op dezelfde uitsnede');
  await run('edit.undo'); await run('edit.undo'); await run('edit.undo');
  await select();
  await tab('neon');
  await step(() => win.locator('[data-design=outline]').click());
  s = await st();
  ok(s.n === 2 && s.vis.every(Boolean), 'neonrand staat op de foto zelf');
  await shot(win, 'design26-neonrand');
  await run('edit.undo'); await run('edit.undo');
  await select();
  await tab('glitch');
  await step(() => win.locator('[data-design=slices]').click());
  const p = await print();
  ok((await st()).n === 1 && diff(p, orig) > 0.05 && near(await compositePixel(win, 20, 20), [0.47, 0.59, 0.77], 0.05), 'glitch alleen in de selectie');
  await step(() => win.locator('.design-panel button', { hasText: 'Stijl weghalen' }).click());
  ok(diff(await print(), orig) === 0, 'stijl weghalen geeft de foto terug');
};

const uitknippen = async () => {
  await open(process.argv[3]);
  await tab('paper');
  for (const [f, id] of [['paper', 'sticker'], ['paper', 'torn'], ['neon', 'outline'], ['solid', 'balloon']]) {
    await tab(f);
    await step(() => win.locator(`[data-design=${id}]`).click());
    const s = await st();
    ok(s.n === (f === 'neon' ? 2 : 3) && s.filters[0].style === id && s.bounds.w > 50, `${id}: onderwerp uitgeknipt (${JSON.stringify(s.bounds)})`);
    await shot(win, `design26-ai-${id}`);
    await run('edit.undo');
  }
};

try {
  await win.locator('[data-flyout=design]').click();
  ok(await win.locator('.design-panel button.primary', { hasText: 'Nieuw document' }).isVisible(), 'zonder document biedt het paneel een nieuw document aan');
  if (part === 'uitknippen') await uitknippen();
  else {
    if (part !== 'foto') await text();
    if (part === 'foto' || part === 'alles') await foto();
  }
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, `design26-fout-${part}`).catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 8000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
