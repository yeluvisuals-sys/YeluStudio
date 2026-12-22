// End-to-end test fase 9: passend plaatsen, inhoud van een slim object bewerken, filter Verplaatsen.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-slim9.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot, compositePixel } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const f = (p) => p.slice(0, 3).map((v) => v.toFixed(3)).join(',');
const diff = (a, b) => Math.max(...[0, 1, 2].map((i) => Math.abs(a[i] - b[i])));
const layer = () => ev(() => { const l = window.__yelu.activeDoc().activeLayer; return { name: l.name, bounds: l.smart?.bounds, t: l.smart?.transform, filters: l.smart?.filters.length, tiles: Object.keys(l.tiles).length }; });
const changed = async (fn, arg) => {
  await ev(() => { window.__h = window.__yelu.activeDoc().history.current; });
  await ev(fn, arg);
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h, null, { timeout: 90000 });
  await waitIdle(win);
};
const pickFile = (p) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, p);
try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const big = await ev(() => { const s = window.__yelu.activeDoc().state; return { w: s.width, h: s.height }; });
  const ref = await compositePixel(win, Math.floor(big.w / 2), Math.floor(big.h / 2));

  // ---------- passend plaatsen in een kleiner document ----------
  await ev(async () => {
    const d = window.__yelu.activeDoc();
    const w = 800, h = 800, px = new Uint16Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; px[o] = px[o + 1] = px[o + 2] = x < 400 ? 0 : 0x3c00; px[o + 3] = 0x3c00; }
    const c = await d.constructor.fromLayers(d.gpu, d.api, { title: 'klein', width: w, height: h, space: 'srgb' }, [{ name: 'Achtergrond', pixels: px.buffer }], 'Nieuw');
    c.subscribe(() => window.__yelu.setUi({ rev: window.__yelu.ui().rev + 1 }));
    window.__yelu.setUi({ docs: [...window.__yelu.ui().docs, c], activeId: c.id });
  });
  await pickFile(photo);
  await changed(() => { window.__yelu.run('file.place'); });
  let l = await layer();
  const k = Math.min(800 / big.w, 800 / big.h);
  const q = l.t?.quad;
  ok(l.bounds?.w === big.w && l.bounds?.h === big.h, `slim object houdt alle pixels (${l.bounds?.w}×${l.bounds?.h})`);
  ok(q && Math.abs(q[2][0] - q[0][0] - big.w * k) < 0.01 && Math.abs(q[0][0] + q[2][0] - 800) < 0.01 && Math.abs(q[0][1] + q[2][1] - 800) < 0.01, 'passend en gecentreerd in het document');
  const top = await compositePixel(win, 600, 5);
  ok(big.w <= big.h || top[0] > 0.99, 'boven en onder blijft de achtergrond zichtbaar');
  await shot(win, 'slim9-plaatsen');

  // ---------- inhoud bewerken ----------
  const mid0 = await compositePixel(win, 400, 400);
  await win.locator('.badge.smart').first().dblclick();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 3, null, { timeout: 90000 });
  await waitIdle(win);
  const c0 = await ev(() => { const d = window.__yelu.activeDoc(); return { w: d.state.width, h: d.state.height, dirty: d.dirty, title: d.title }; });
  ok(c0.w === big.w && c0.h === big.h && !c0.dirty, `inhoud open op ware grootte (${c0.title})`);
  const same = await compositePixel(win, Math.floor(big.w / 2), Math.floor(big.h / 2));
  ok(diff(same, ref) < 0.01, `inhoud is de originele foto (${f(same)} / ${f(ref)})`);
  await changed(() => window.__yelu.activeDoc().fill([1, 0, 0], 'Rood vullen'));
  await ev(() => { window.__yelu.run('file.save'); });
  await win.waitForFunction(() => !window.__yelu.activeDoc().dirty, null, { timeout: 90000 });
  await waitIdle(win);
  await ev(() => { const u = window.__yelu.ui(); window.__yelu.setUi({ activeId: u.docs[1].id }); });
  const mid1 = await compositePixel(win, 400, 400);
  ok(diff(mid1, mid0) > 0.1, `bewaren werkt het slim object bij (${f(mid0)} -> ${f(mid1)})`);
  l = await layer();
  ok(JSON.stringify(l.t.quad) === JSON.stringify(q), 'plaats en grootte blijven gelijk');
  await changed(() => window.__yelu.run('edit.undo'));
  ok(diff(await compositePixel(win, 400, 400), mid0) < 0.01, 'ongedaan maken zet de oude inhoud terug');

  // ---------- verplaatsen: het beeld onder de laag als kaart ----------
  await ev(() => window.__yelu.setUi({ dialog: 'filter', filterDialog: { id: 'displace' } }));
  await win.waitForFunction(() => document.querySelector('.floating .hint')?.textContent.startsWith('Slim object'), null, { timeout: 60000 }).catch(() => {});
  await win.waitForTimeout(1500);
  await shot(win, 'slim9-verplaatsen');
  await changed(() => [...document.querySelectorAll('button.primary')].find((b) => b.textContent.trim() === 'Toepassen').click());
  l = await layer();
  ok(l.filters === 1, 'wordt een slim filter');
  const p1 = await ev(() => { const p = window.__yelu.activeDoc().activeLayer.smart.filters[0].params; return { w: p.mapW, h: p.mapH, n: p.map.length, auto: p.auto }; });
  ok(p1.w === 800 && p1.h === 800 && p1.n > 1e6 && p1.auto, `kaart ${p1.w}×${p1.h}`);
  // kaart uit een bestand, effen wit: alles schuift even ver op
  await changed(() => window.__yelu.run('edit.undo'));
  const white = path.join(process.env.TMPDIR || '/tmp', 'slim9-wit.png');
  const b64 = await ev(async () => { const c = new OffscreenCanvas(40, 40), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 40, 40); const b = new Uint8Array(await (await c.convertToBlob()).arrayBuffer()); return btoa(String.fromCharCode(...b)); });
  fs.writeFileSync(white, Buffer.from(b64, 'base64'));
  await pickFile(white);
  const src = await compositePixel(win, 460, 400);
  await ev(() => window.__yelu.setUi({ dialog: 'filter', filterDialog: { id: 'displace', values: { source: 'file', map: '', horizontal: 60, vertical: 0, smooth: 0, fit: 'stretch', edges: 'repeat' } } }));
  await win.locator('.map-pick').click();
  await win.waitForFunction(() => document.body.textContent.includes('slim9-wit.png'), null, { timeout: 30000 });
  await changed(() => [...document.querySelectorAll('button.primary')].find((b) => b.textContent.trim() === 'Toepassen').click());
  const got = await compositePixel(win, 400, 400);
  ok(diff(got, src) < 0.03, `witte kaart schuift 60 px op (${f(got)} / ${f(src)})`);
  await changed(() => window.__yelu.run('filter.last'));
  ok((await layer()).filters === 2, 'laatste filter herhalen werkt met een kaart');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'slim9-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
