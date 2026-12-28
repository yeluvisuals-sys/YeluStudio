// End-to-end test fase 10 blok 2: vullagen, patronen, eigen voorinstellingen, kleur afstemmen en alle panelen.
import os from 'node:os';
import path from 'node:path';
import { ok, compositePixel, shot, dragDoc, waitIdle } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('vullagen10', async ({ app, win, ev, change, run, open, photo }) => {
  const px = (x, y) => compositePixel(win, x, y);
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const near = (a, b, e = 0.01) => a.every((v, i) => i > 2 || Math.abs(v - b[i]) < e);
  const f3 = (c) => c.slice(0, 3).map((v) => v.toFixed(3)).join(' ');
  const add = (type, patch = {}) => change(() => ev(([t, p]) => {
    const y = window.__yelu; const d = y.activeDoc();
    y.run('adjust.' + t);
    const l = d.activeLayer;
    d.setAdjust(l.id, { ...l.adjust, ...p }, 'test');
  }, [type, patch]));
  /** gemiddelde en spreiding van het hele beeld (klein) */
  const stats = () => ev(async () => {
    const y = window.__yelu, d = y.activeDoc();
    const t = await d.compositor.readSmall(y.compile(d.state, { fx: d.fx }), 512, 'test');
    let s = [0, 0, 0], q = 0, lo = 0, hi = 0, n = 0, dl = 0;
    const L = (i) => 0.2126 * t.data[i] + 0.7152 * t.data[i + 1] + 0.0722 * t.data[i + 2];
    for (let i = 0; i < t.data.length; i += 4) { for (let k = 0; k < 3; k++) s[k] += t.data[i + k]; const v = L(i); q += v * v; if (v < 0.25) lo++; if (v > 0.9) hi++; if ((i / 4) % t.w) dl += Math.abs(v - L(i - 4)); n++; }
    const mean = s.map((v) => v / n); const m = 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2];
    return { mean, lum: m, std: Math.sqrt(q / n - m * m), lo: lo / n, hi: hi / n, edge: dl / n };
  });
  await open();
  const [W, H] = await ev(() => { const s = window.__yelu.activeDoc().state; return [s.width, s.height]; });
  const P = [Math.round(W * 0.3), Math.round(H * 0.6)];
  const o = await px(...P);
  const undo = async () => { await run('edit.undo'); await run('edit.undo'); };

  // vullagen, ook over doorzichtige delen en uitgeknipt
  await add('fillColor', { color: '#00ff00' });
  const gr = await px(...P);
  ok(gr[1] > 0.9 && gr[2] < 0.35, `kleurvulling dekt (${f3(gr)})`);
  await change(() => ev(() => { const d = window.__yelu.activeDoc(); d.setLayerProps(d.activeLayer.id, { opacity: 0.5 }, 'Dekking'); }));
  ok(near(await px(...P), o.map((v, i) => (v + gr[i]) / 2), 0.01), 'vulling met halve dekking');
  await run('edit.undo'); await undo();
  await add('fillGradient', { angle: 0, dither: false, stops: [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 1, hex: '#ffffff', alpha: 1 }] });
  const row = [await px(5, 50), await px(W / 2, 50), await px(W - 5, 50)].map((c) => c[1]);
  ok(row[0] < 0.02 && Math.abs(row[1] - 0.5) < 0.03 && row[2] > 0.98, `verloopvulling van links naar rechts (${row.map((v) => v.toFixed(2))})`);
  await undo();
  await add('fillPattern', { scale: 400 });
  await win.waitForTimeout(300);
  await shot(win, 'patroon10');
  const cx = Math.round(W / 2), cy = Math.round(H / 2);
  ok(lum(await px(cx + 63, cy + 63)) < 0.05, 'stip in het midden van een patroontegel');
  // eigen patroon uit een selectie
  await run('edit.undo');
  await ev(() => window.__yelu.setUi({ tool: 'marquee', snap: false }));
  await change(() => dragDoc(win, [[200, 200], [300, 260]]));
  await win.locator('.adjust-props button', { hasText: 'Nieuw uit foto' }).click();
  await win.waitForFunction(() => window.__yelu.ui().patterns.length === 1);
  const pat = await ev(() => { const p = window.__yelu.ui().patterns[0]; return [p.w, p.h, p.name]; });
  ok(pat[0] === 100 && pat[1] === 60, `eigen patroon uit de selectie (${pat})`);
  await run('select.deselect');
  await waitIdle(win);
  ok((await ev(() => window.__yelu.activeDoc().activeLayer.adjust.pattern.name)) === 'Patroon 1', 'nieuw patroon meteen in gebruik, zonder zichzelf erin');
  // tegel begint in het midden van de foto: pixel (cx, cy) is pixel (200, 200) van de selectie
  const src = await ev(async () => { const y = window.__yelu, d = y.activeDoc(); const st = { ...d.state, layers: d.state.layers.slice(1) }; return d.compositor.samplePixel(y.compile(st, {}), 240, 230); });
  ok(near(await px(cx + 40, cy + 30), src, 0.04), `patroon herhaalt de foto (${f3(await px(cx + 40, cy + 30))} / ${f3(src)})`);
  await shot(win, 'eigenpatroon10');
  // bewaren en weer openen: patroon en instellingen komen mee
  const file = path.join(os.tmpdir(), `kleur10-${process.pid}.yelu`);
  await ev((p) => window.__yelu.activeDoc().saveProject(p), file);
  const now = await px(cx + 40, cy + 30);
  await open(file);
  ok(near(await px(cx + 40, cy + 30), now, 0.001), 'project bewaard en heropend: zelfde beeld');
  await ev(() => { const y = window.__yelu; y.setUi({ activeId: y.ui().docs[0].id }); });
  await waitIdle(win);

  // als PSD: de vullaag blijft een vullaag met haar masker (sinds blok 6)
  const psd = file.replace('.yelu', '.psd');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, psd);
  await ev(() => void window.__yelu.run('file.savePsd'));
  await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /PSD/.test(t.textContent)), null, { timeout: 120000 });
  ok(!/als gewone pixels/.test(await ev(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' '))), 'vullaag blijft bewerkbaar in de PSD');
  await open(psd);
  const inPsd = await ev(() => window.__yelu.activeDoc().state.layers.map((l) => l.adjust?.type ?? l.kind)), seen = await px(cx + 40, cy + 30);
  ok(inPsd.length === 2 && near(seen, now, 0.01), `PSD: vullaag als eigen laag, zelfde beeld (${inPsd}; ${seen.map((v) => v.toFixed(3))} en ${now.map((v) => v.toFixed(3))})`);
  await ev(() => { const y = window.__yelu; y.setUi({ activeId: y.ui().docs[0].id }); });
  await waitIdle(win);

  // voorinstellingen
  await add('vibrance', { vibrance: 42, saturation: -7 });
  await win.locator('.adj-presets button', { hasText: 'Bewaren' }).click();
  await win.locator('.adj-presets input').fill('Zomer');
  await win.locator('.adj-presets form button').click();
  await win.waitForFunction(() => window.__yelu.ui().adjustPresets.length === 1);
  await run('adjust.vibrance');
  await change(() => win.locator('.adj-presets select').selectOption({ label: 'Zomer' }));
  ok((await ev(() => JSON.stringify(window.__yelu.activeDoc().activeLayer.adjust))) === '{"type":"vibrance","vibrance":42,"saturation":-7}', 'voorinstelling toepassen');
  ok((await ev(() => window.yelu.getLibrary('adjustPresets'))).length === 1 && (await ev(() => window.yelu.getLibrary('patterns'))).length === 1, 'bewaard op schijf');
  await win.locator('.adj-presets button[title*="Delete"]').click();
  await win.waitForFunction(() => window.__yelu.ui().adjustPresets.length === 0);
  ok(true, 'voorinstelling verwijderd');
  while (await ev(() => window.__yelu.activeDoc().history.index > 0)) await run('edit.undo');
  ok(near(await px(...P), o, 0.0001), 'alles ongedaan: de foto is ongewijzigd');

  // kleur afstemmen op een andere geopende foto
  await change(() => ev(() => { const y = window.__yelu, d = y.activeDoc(); y.run('adjust.photoFilter'); d.setAdjust(d.activeLayer.id, { ...d.activeLayer.adjust, density: 100, color: '#4060ff', preserveLum: false }, 't'); }));
  const srcStats = await stats();
  const id0 = await ev(() => window.__yelu.activeDoc().id);
  await open(photo);
  ok((await ev(() => window.__yelu.activeDoc().id)) !== id0, 'tweede foto open');
  const b0 = await stats();
  await run('adjust.matchColor');
  await waitIdle(win);
  await win.locator('.adjust-props select').first().selectOption(id0);
  await win.waitForFunction(() => window.__yelu.activeDoc().activeLayer.adjust.source, null, { timeout: 60000 });
  await waitIdle(win);
  const m = await stats();
  const dist = (a, b) => Math.hypot(...a.mean.map((v, i) => v - b.mean[i]));
  ok(dist(m, srcStats) < dist(b0, srcStats) * 0.35, `kleur afstemmen (afstand ${dist(b0, srcStats).toFixed(3)} -> ${dist(m, srcStats).toFixed(3)})`);
  await shot(win, 'afstemmen10');

  // alle panelen openen zonder fouten, en één beeld van het menu
  for (const t of ['brightnessContrast', 'photoFilter', 'channelMixer', 'selectiveColor', 'gradientMap', 'posterize', 'threshold', 'clarity', 'dehaze', 'shadowsHighlights', 'grain', 'fillColor', 'fillGradient', 'fillPattern']) {
    await run('adjust.' + t);
    ok((await win.locator('.adjust-props h3').count()) === 1, 'paneel ' + t);
    if (['channelMixer', 'selectiveColor', 'gradientMap', 'fillGradient', 'fillPattern', 'shadowsHighlights'].includes(t)) await shot(win, 'paneel-' + t);
    await run('edit.undo');
  }
  await win.locator('button[title*="New Fill or Adjustment"]').click();
  await win.waitForTimeout(200);
  await shot(win, 'menu10');
});
