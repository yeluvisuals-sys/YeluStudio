// Test van het paneel Verlopen (0.25.0): stijlen, kleuren, ruis aan en uit, uitknippen, selectie, rasteren, bewaren en PSD.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-verlopen25.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp, settle, compositePixel } from './e2e-lib.mjs';

const photo = path.join(tmp, 'poster.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
im = Image.new('RGB', (1080, 1350), (240, 240, 240)); d = ImageDraw.Draw(im)
d.rectangle((0, 0, 1080, 500), fill=(20, 60, 140)); d.rectangle((0, 500, 1080, 900), fill=(220, 90, 30))
im.save(sys.argv[1])
`, photo]);
const { app, win, errors } = await launch();
await win.setViewportSize({ width: 1536, height: 816 });
const ev = (fn, arg) => win.evaluate(fn, arg);
const step = async (f) => { const i = await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; }); await f(); await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0 && !window.__yelu.ui().task, i, { timeout: 60000 }); await waitIdle(win); };
const run = (id) => step(() => ev((id) => void window.__yelu.run(id), id));
const art = () => ev(() => window.__yelu.activeDoc().activeLayer.adjust);
const set = (p) => step(() => ev((p) => { const d = window.__yelu.activeDoc(), l = d.activeLayer; d.setAdjust(l.id, { ...l.adjust, ...p }, null); }, p));
/** gemiddelde, spreiding en korrel (verschil met de buurpixel) van een stuk op ware grootte */
const stats = (x = 300, y = 300, n = 256) => ev(async ([x, y, n]) => {
  const d = window.__yelu.activeDoc(), px = new Uint16Array(await d.compositePixels()), W = d.state.width;
  const h = (v) => { const e = (v >> 10) & 31, m = v & 1023; return e ? 2 ** (e - 15) * (1 + m / 1024) : (m / 1024) * 2 ** -14; };
  let s = 0, q = 0, g = 0, col = 0, c = 0;
  for (let j = y; j < y + n; j++) for (let i = x; i < x + n; i++) {
    const o = (j * W + i) * 4, v = h(px[o + 1]), u = h(px[o + 5]);
    s += v; q += v * v; g += Math.abs(v - u); col += Math.abs((h(px[o]) - h(px[o + 4])) - (v - u)); c++;
  }
  return { mean: s / c, std: Math.sqrt(Math.max(0, q / c - (s / c) ** 2)), grain: g / c, col: col / c };
}, [x, y, n]);
const open = async (p) => { const n = await ev(() => window.__yelu.ui().docs.length); await ev((p) => void window.__yelu.openFiles([p]).catch(() => {}), p); await win.waitForFunction((n) => window.__yelu.ui().docs.length > n, n, { timeout: 60000 }); await waitIdle(win); };
const near = (a, b, e) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) < e);

try {
  await win.locator('[data-flyout=gradients]').click();
  ok(await win.locator('.art-panel button.primary', { hasText: 'Nieuw document' }).isVisible(), 'zonder foto biedt het paneel een nieuw document aan');
  await open(photo);
  await win.waitForTimeout(1500);
  await shot(win, 'verlopen25-start');
  // één klik op een stijl = een verloop op de foto
  await step(() => win.locator('[data-art=silk]').click());
  let a = await art();
  ok(a.type === 'fillArt' && a.look === 'silk' && a.noise, 'klik op Zijde zet een verloop met ruis op een nieuwe laag');
  const n = await ev(() => window.__yelu.activeDoc().state.layers.length);
  await win.waitForTimeout(1500);
  await shot(win, 'verlopen25-zijde');
  for (const l of ['wave', 'melt', 'glow', 'lines', 'soft', 'swirl', 'mesh', 'glass']) {
    await step(() => win.locator(`[data-art=${l}]`).click());
    const s = await stats(100, 100, 800);
    ok((await art()).look === l && s.std > 0.05, `stijl ${l} geeft een verloop (spreiding ${s.std.toFixed(2)})`);
  }
  ok((await ev(() => window.__yelu.activeDoc().state.layers.length)) === n, 'andere stijlen passen dezelfde laag aan');
  // ruis
  await step(() => win.locator('[data-art=soft]').click());
  const on = await stats();
  await step(() => win.locator('.art-panel .art-noise button', { hasText: 'Zonder ruis' }).click());
  const off = await stats();
  ok(on.grain > 0.03 && off.grain < 0.004, `ruis aan en uit (${on.grain.toFixed(4)} / ${off.grain.toFixed(4)})`);
  ok(Math.abs(on.mean - off.mean) < 0.01, 'ruis maakt het beeld niet lichter of donkerder');
  ok((await win.locator('.art-panel label[title^="Sterkte"]').count()) === 0, 'zonder ruis geen ruisregelaars');
  await step(() => win.locator('.art-panel .art-noise button', { hasText: 'Met ruis' }).click());
  ok((await art()).grain === a.grain, 'sterkte blijft bewaard als je de ruis even uitzet');
  await step(() => win.locator('.art-panel input[type=checkbox]').last().check());
  const col = await stats();
  ok(col.col > on.col * 3, `gekleurde ruis (${on.col.toFixed(4)} / ${col.col.toFixed(4)})`);
  await run('edit.undo');
  // kleuren
  await step(() => win.locator('.art-panel .art-palettes button[aria-label=Oceaan]').click());
  ok((await art()).colors[0] === '#04102b', 'palet Oceaan gekozen');
  await step(() => win.locator('.art-panel button[aria-label="Kleur erbij"]').click());
  ok((await art()).colors.length === 6 && await win.locator('.art-panel button[aria-label="Kleur erbij"]').isDisabled(), 'hoogstens zes kleuren');
  await step(() => win.locator('.art-panel .art-controls button', { hasText: 'Kleuren uit foto' }).click());
  const c = (await art()).colors.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
  ok(c.some((v) => near(v, [20, 60, 140], 12)) && c.some((v) => near(v, [220, 90, 30], 12)) && c.some((v) => near(v, [240, 240, 240], 12)), `kleuren uit de foto (${(await art()).colors})`);
  await step(() => win.locator('.art-panel .art-controls button', { hasText: 'Verras me' }).click());
  // een schuif slepen is één stap
  const h0 = await ev(() => window.__yelu.activeDoc().history.index);
  const range = win.locator('.art-panel label[title^="Vervorming"] input[type=range]');
  await range.scrollIntoViewIfNeeded();
  const sl = await range.boundingBox();
  await win.mouse.move(sl.x + sl.width / 2, sl.y + sl.height / 2); await win.mouse.down();
  for (let i = 1; i <= 8; i++) await win.mouse.move(sl.x + sl.width / 2 + i * 6, sl.y + sl.height / 2);
  await win.mouse.up();
  ok((await ev(() => window.__yelu.activeDoc().history.index)) === h0 + 1 && (await art()).warp > 60, 'schuif slepen wordt één stap in de geschiedenis');
  // uitgezoomd en op ware grootte hetzelfde verloop
  await set({ noise: false, look: 'melt', seed: 5, scale: 100, warp: 50 });
  const P = [540, 675], full = await compositePixel(win, ...P);
  const small = await ev(async () => { const y = window.__yelu, d = y.activeDoc(); const t = await d.compositor.readSmall(y.compile(d.state, { fx: d.fx }), 200, 'test'); const i = (Math.floor(675 / t.scale) * t.w + Math.floor(540 / t.scale)) * 4; return [...t.data.slice(i, i + 3)]; });
  ok(near(full, small, 0.05), `verkleind hetzelfde beeld (${full.slice(0, 3).map((v) => v.toFixed(2))} / ${small.map((v) => v.toFixed(2))})`);
  // bewaren en heropenen
  const file = path.join(tmp, 'verloop.yelu'), psd = path.join(tmp, 'verloop.psd');
  await ev((p) => window.__yelu.activeDoc().saveProject(p), file);
  const before = await art();
  await open(file);
  ok(JSON.stringify(await art()) === JSON.stringify(before) && near(await compositePixel(win, ...P), full, 0.002), 'project bewaard en heropend: zelfde verloop, nog aanpasbaar');
  // PSD: als gewone pixels
  await ev((p) => window.__yelu.savePsd(window.__yelu.activeDoc(), p), psd).catch((e) => ok(false, 'psd bewaren: ' + e.message));
  await open(psd);
  ok(near(await compositePixel(win, ...P), full, 0.01), 'PSD toont hetzelfde beeld');
  ok((await ev(() => window.__yelu.activeDoc().state.layers[0].kind)) === 'pixel', 'in de PSD is het een gewone laag');
  await ev(() => { const y = window.__yelu; y.setUi({ activeId: y.ui().docs[1].id }); });
  await waitIdle(win);
  // rasteren
  await run('layer.rasterize');
  ok((await ev(() => window.__yelu.activeDoc().activeLayer.kind)) === 'pixel' && near(await compositePixel(win, ...P), full, 0.002), 'rasteren: gewone pixels, zelfde beeld');
  await run('edit.undo');
  ok((await art())?.type === 'fillArt', 'ongedaan maken geeft het verloop terug');
  // met een selectie en uitgeknipt
  await ev(() => { const y = window.__yelu; y.setUi({ activeId: y.ui().docs[0].id }); });
  await run('edit.undo');
  await ev(() => window.__yelu.activeDoc().setUiState({ activeLayerId: window.__yelu.activeDoc().state.layers.at(-1).id }));
  await ev(() => { const d = window.__yelu.activeDoc(); d.setLayerProps(d.state.layers[0].id, { visible: false }, 'test'); });
  const foto = await compositePixel(win, 900, 100);
  await step(() => ev(async () => { const d = window.__yelu.activeDoc(); d.commit({ ...d.state, selection: { tiles: { '0,0': { solid: 1 } } } }, 'test'); }));
  await step(() => win.locator('.art-panel button.primary').click());
  ok(near(await compositePixel(win, 900, 100), foto, 0.002) && !near(await compositePixel(win, 200, 200), foto, 0.02), 'met een selectie komt het verloop alleen daar');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'verlopen25-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 8000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
