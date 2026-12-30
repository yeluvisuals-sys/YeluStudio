// End-to-end test fase 5: een document met lagen, een groep, een masker, overvloeimodus, dekking,
// een losgeknipt stuk en een aanpassingslaag opslaan als PSD en weer openen.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-psd5.mjs <foto.ARW|foto.jpg>
import path from 'node:path';
import fs from 'node:fs';
import { launch, ok, failed, waitIdle, shot, tmp, dragDoc, compositePixel } from './e2e-lib.mjs';

const photo = process.argv[2];
if (!photo || !fs.existsSync(photo)) {
  console.log('Gebruik: node scripts/e2e-psd5.mjs <foto>');
  process.exit(2);
}
const out = path.join(tmp, 'test.psd');
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const hist = () => ev(() => window.__yelu.activeDoc().history.index);
const waitStep = (i) => win.waitForFunction((i) => window.__yelu.activeDoc().history.index > i && !window.__yelu.ui().task, i, { timeout: 180000 });
const run = async (id) => {
  console.log('     > ' + id);
  const i = await hist();
  await ev((id) => window.__yelu.run(id), id);
  await waitStep(i);
};
const near = (a, b, e) => a.every((v, i) => Math.abs(v - b[i]) < e);
const tree = () =>
  ev(() => {
    const walk = (ls) => ls.map((l) => ({ name: l.name, kind: l.kind, blend: l.blend, opacity: Math.round(l.opacity * 100) / 100, visible: l.visible, clipped: l.clipped, mask: l.mask ? { fill: l.mask.fill, tiles: Object.keys(l.mask.tiles).length } : null, tiles: l.tiles ? Object.keys(l.tiles).length : 0, children: l.children ? walk(l.children) : undefined }));
    return walk(window.__yelu.activeDoc().state.layers);
  });

try {
  // ---------- foto openen ----------
  ev((p) => window.__yelu.openFiles([p]), photo).catch(() => {});
  if (/\.(arw|nef|cr[23]|raf|dng|orf|rw2)$/i.test(photo)) {
    await win.waitForSelector('.raw-dialog', { timeout: 60000 });
    await win.waitForTimeout(3000);
    await win.getByRole('button', { name: 'Openen', exact: true }).click();
  }
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 180000 });
  await waitIdle(win);
  const { W, H } = await ev(() => ({ W: window.__yelu.activeDoc().state.width, H: window.__yelu.activeDoc().state.height }));
  console.log(`     foto ${W}×${H}`);

  // ---------- lagen opbouwen ----------
  // 1. een stuk uitknippen naar een eigen laag (inhoud alleen in een deel van het beeld)
  await win.keyboard.press('m');
  const cx = Math.round(W * 0.55), cy = Math.round(H * 0.3);
  await dragDoc(win, [[cx, cy], [cx + Math.round(W * 0.2), cy + Math.round(H * 0.25)]]);
  await waitIdle(win);
  await run('layer.cutToLayer');
  await ev(() => window.__yelu.activeDoc().setLayerProps(window.__yelu.activeDoc().activeLayer.id, { name: 'Uitgeknipt stuk' }, 'naam'));
  await ev(() => window.__yelu.run('select.deselect'));
  await waitIdle(win);
  // 2. de achtergrond dupliceren: vermenigvuldigen, 60 %, masker op de linkerhelft
  await ev(() => {
    const d = window.__yelu.activeDoc();
    const bottom = d.state.layers[d.state.layers.length - 1];
    d.setUiState({ activeLayerId: bottom.id, editMask: false });
  });
  await run('layer.duplicate');
  console.log('     actieve laag na dupliceren: ' + (await ev(() => window.__yelu.activeDoc().activeLayer.name)) + ', ' + (await ev(() => Object.keys(window.__yelu.activeDoc().activeLayer.tiles).length)) + ' tegels');
  await ev(() => {
    const d = window.__yelu.activeDoc();
    d.setLayerProps(d.activeLayer.id, { name: 'Donkerder', blend: 'multiply', opacity: 0.6 }, 'props');
  });
  await dragDoc(win, [[Math.round(W * 0.05), Math.round(H * 0.05)], [Math.round(W * 0.45), Math.round(H * 0.95)]]);
  await waitIdle(win);
  await run('layer.addMask');
  await ev(() => window.__yelu.run('select.deselect'));
  await waitIdle(win);
  // 3. in een groep
  await run('layer.group');
  await ev(() => {
    const d = window.__yelu.activeDoc();
    d.setLayerProps(d.activeLayer.id, { name: 'Groep Donker', opacity: 0.9 }, 'props');
  });
  // 4. een aanpassingslaag bovenaan (gaat als bewerkbare laag mee in de PSD)
  await ev(() => {
    const d = window.__yelu.activeDoc();
    d.setUiState({ activeLayerId: d.state.layers[0].id, editMask: false });
  });
  await run('adjust.exposure');
  await ev(() => {
    const d = window.__yelu.activeDoc();
    d.setAdjust(d.activeLayer.id, { ...d.activeLayer.adjust, exposure: 0.5 });
  });
  await waitIdle(win);
  const before = await tree();
  console.log('     lagen voor: ' + JSON.stringify(before));
  ok(before.length === 4 && before[0].kind === 'adjust' && before.some((l) => l.kind === 'group'), 'testdocument opgebouwd (aanpassing, groep, uitgeknipt stuk, achtergrond)');
  await shot(win, 'psd5-voor');

  const pts = [[W * 0.2, H * 0.5], [W * 0.6, H * 0.4], [W * 0.8, H * 0.8], [W * 0.62, H * 0.35]].map(([x, y]) => [Math.round(x), Math.round(y)]);
  const withAdjust = [];
  for (const p of pts) withAdjust.push(await compositePixel(win, ...p));
  // zonder de aanpassing (zo hoort de PSD met bewerkbare lagen eruit te zien)
  await ev(() => {
    const d = window.__yelu.activeDoc();
    d.setLayerProps(d.state.layers[0].id, { visible: false }, 'verberg');
  });
  await waitIdle(win);
  const noAdjust = [];
  for (const p of pts) noAdjust.push(await compositePixel(win, ...p));
  await ev(() => {
    const d = window.__yelu.activeDoc();
    d.setLayerProps(d.state.layers[0].id, { visible: true }, 'toon');
  });
  await waitIdle(win);

  // ---------- opslaan als PSD ----------
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: f });
  }, out);
  const t0 = Date.now();
  await ev(() => window.__yelu.run('file.savePsd'));
  await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /PSD/.test(t.textContent)), null, { timeout: 600000 });
  await win.waitForTimeout(300);
  await waitIdle(win);
  const tSave = (Date.now() - t0) / 1000;
  const size = fs.existsSync(out) ? fs.statSync(out).size : 0;
  if (!size) console.log('     meldingen: ' + JSON.stringify(await ev(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent))));
  ok(size > 1000, `PSD weggeschreven in ${tSave.toFixed(1)} s (${(size / 1048576).toFixed(1)} MB)`);
  if (!size) throw new Error('geen PSD');
  const head = fs.readFileSync(out).subarray(0, 26);
  ok(head.toString('latin1', 0, 4) === '8BPS' && head.readUInt16BE(22) === 16, 'bestand begint als PSD, 16 bit per kanaal');
  const toasts = await ev(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
  ok(!toasts.some((t) => /niet als aparte laag/.test(t)), 'geen melding: alles gaat als aparte laag mee');

  // ---------- opnieuw openen ----------
  const t1 = Date.now();
  await ev((p) => window.__yelu.openFiles([p]), out);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 2, null, { timeout: 600000 });
  await waitIdle(win);
  const tOpen = (Date.now() - t1) / 1000;
  const after = await tree();
  console.log(`     geopend in ${tOpen.toFixed(1)} s; lagen na: ` + JSON.stringify(after));
  const st = await ev(() => ({ w: window.__yelu.activeDoc().state.width, h: window.__yelu.activeDoc().state.height, space: window.__yelu.activeDoc().state.space }));
  ok(st.w === W && st.h === H, `zelfde afmetingen (${st.w}×${st.h}, ${st.space})`);
  ok(after[0]?.kind === 'adjust' && after.length === 4, 'vier lagen terug, de aanpassingslaag bovenaan');
  await ev(() => { const d = window.__yelu.activeDoc(); d.setLayerProps(d.state.layers[0].id, { visible: false }, 'verberg'); });
  const g = after.find((l) => l.kind === 'group');
  ok(g && g.name === 'Groep Donker' && Math.abs(g.opacity - 0.9) < 0.01, 'groep met naam en dekking terug');
  const dk = g?.children?.[0];
  ok(dk && dk.name === 'Donkerder' && dk.blend === 'multiply' && Math.abs(dk.opacity - 0.6) < 0.01, 'laag in de groep: vermenigvuldigen, 60 %');
  ok(dk && dk.mask && dk.mask.tiles > 0, 'laagmasker terug');
  const cut = after.find((l) => l.name === 'Uitgeknipt stuk');
  const cutBefore = before.find((l) => l.name === 'Uitgeknipt stuk');
  ok(cut && cut.kind === 'pixel' && cut.tiles > 0 && cut.tiles <= cutBefore.tiles + 2, `uitgeknipt stuk alleen in zijn eigen tegels (${cut?.tiles} tegels, was ${cutBefore?.tiles})`);
  ok(after[after.length - 1]?.kind === 'pixel', 'onderste laag is de foto');

  let maxDiff = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = await compositePixel(win, ...pts[i]);
    const d = Math.max(...[0, 1, 2].map((c) => Math.abs(p[c] - noAdjust[i][c])));
    maxDiff = Math.max(maxDiff, d);
  }
  ok(maxDiff < 0.01, `bewerkbare lagen geven hetzelfde beeld als het origineel zonder aanpassing (grootste verschil ${(maxDiff * 255).toFixed(2)}/255)`);
  // het samengevoegde beeld in het bestand hoort het origineel mét aanpassing te zijn
  const flat = await ev(async ([p, pts]) => {
    const r = await window.yelu.decodeImage(p, 'auto');
    const h = new Uint16Array(r.pixels);
    const f = (v) => { const s = v >> 15, e = (v >> 10) & 31, m = v & 1023; return (s ? -1 : 1) * (e === 0 ? m / 1024 * 2 ** -14 : (1 + m / 1024) * 2 ** (e - 15)); };
    return pts.map(([x, y]) => { const i = (y * r.info.width + x) * 4; return [f(h[i]), f(h[i + 1]), f(h[i + 2])]; });
  }, [out, pts]);
  let maxFlat = 0;
  for (let i = 0; i < pts.length; i++) maxFlat = Math.max(maxFlat, ...[0, 1, 2].map((c) => Math.abs(flat[i][c] - Math.min(1, withAdjust[i][c]))));
  ok(maxFlat < 0.01, `samengevoegd beeld in de PSD = origineel met aanpassing (grootste verschil ${(maxFlat * 255).toFixed(2)}/255)`);
  await shot(win, 'psd5-na');

  // ---------- PSD plaatsen in een document (als één beeld) ----------
  const img = await ev((p) => window.yelu.decodeImage(p, 'auto').then((r) => ({ w: r.info.width, h: r.info.height, f: r.info.format })), out);
  ok(img.w === W && img.h === H && img.f === 'psd', 'PSD als één afbeelding te lezen (plaatsen, samenvoegen)');

  ok(errors.length === 0, 'geen fouten in de console' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'psd5-fout').catch(() => {});
} finally {
  // twee gewijzigde documenten: niet wachten op de vraag om op te slaan
  await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 10000))]);
  try { app.process().kill(); } catch {}
}
console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
process.exit(failed() ? 1 : 0);
