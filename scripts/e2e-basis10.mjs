// End-to-end test fase 10 blok 1: beeldgrootte en canvasgrootte.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-basis10.mjs <foto>
import { ok, compositePixel, waitIdle, shot, tmp } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';
import fs from 'node:fs';
import path from 'node:path';

await suite('basis10', async ({ win, ev, change, open }) => {
  await open();
  const size = () => ev(() => { const s = window.__yelu.activeDoc().state; return [s.width, s.height, s.ppi ?? 300]; });
  const near = (a, b, t = 0.05) => [0, 1, 2].every((c) => Math.abs(a[c] - b[c]) < t);
  const [W, H] = await size();
  // tekst, slim object, masker, hulplijn en selectie gaan mee
  await ev(async () => {
    const d = window.__yelu.activeDoc();
    const t = await window.__yelu.textOps();
    await t.addTextLayer(d, { ...t.DEFAULT_TEXT_STYLE, content: 'Test', x: 100, y: 100, vertical: false, size: 80, color: '#ff0000' });
    d.setGuides([200], [300], 'hulplijnen');
  });
  await waitIdle(win);
  await win.keyboard.press('Control+a');
  const a = await compositePixel(win, 400, 300), far = await compositePixel(win, W - 3, H - 3);
  await win.keyboard.press('Control+Alt+i');
  await win.getByLabel('Breedte', { exact: true }).fill(String(W / 2));
  ok((await win.getByTestId('size-result').innerText()).startsWith(`${W / 2} × ${Math.round(H / 2)}`), 'hoogte volgt de breedte');
  await shot(win, 'basis10-beeldgrootte');
  await change(() => win.getByRole('button', { name: 'Toepassen' }).click());
  let s = await size();
  ok(s[0] === W / 2 && s[1] === Math.round(H / 2), `gehalveerd (${s})`);
  ok(near(a, await compositePixel(win, 200, 150)), 'zelfde plek, zelfde kleur');
  const edge = await compositePixel(win, s[0] - 1, s[1] - 1);
  ok(edge[3] > 0.999 && near(far, edge, 0.1), `rand blijft dekkend (${edge.map((v) => v.toFixed(2))})`);
  const info = await ev(() => { const st = window.__yelu.activeDoc().state; const t = st.layers.find((l) => l.text); return { g: st.guides, size: t.text.size, x: t.text.x, sel: !!st.selection, tr: t.smart.transform }; });
  ok(info.g.h[0] === 100 && info.g.v[0] === 150, 'hulplijnen schalen mee');
  ok(Math.abs(info.size - 40) < 0.5 && Math.abs(info.x - 50) < 0.5 && !info.tr, `tekst blijft bewerkbaar op halve grootte (${info.size})`);
  ok(info.sel, 'selectie blijft bestaan');
  // alleen de resolutie
  await win.keyboard.press('Control+Alt+i');
  await win.getByLabel(/Pixels herberekenen/).uncheck();
  await win.getByLabel(/Resolutie/).fill('150');
  await change(() => win.getByRole('button', { name: 'Toepassen' }).click());
  s = await size();
  ok(s[0] === W / 2 && s[2] === 150, `alleen de resolutie gewijzigd (${s})`);
  const out = path.join(tmp, 'ppi.png');
  await ev((p) => { const d = window.__yelu.activeDoc(); const t = d.state; return window.__yelu.exportDoc(d, { path: p, format: 'png', width: t.width, height: t.height, bitDepth: 8, quality: 90, sourceSpace: t.space, targetSpace: 'srgb', embedIcc: true }); }, out);
  const b = fs.readFileSync(out), i = b.indexOf('pHYs');
  ok(i > 0 && b.readUInt32BE(i + 4) === Math.round(150 / 0.0254), 'resolutie staat in het geëxporteerde bestand');
  // canvas groter met een witte rand
  await win.keyboard.press('Control+Alt+c');
  await win.getByLabel(/Invullen wat erbij komt/).check();
  await win.getByLabel('Breedte erbij').fill('100');
  await win.getByLabel('Hoogte erbij').fill('60');
  await win.getByLabel('Kleur van de rand').selectOption('white');
  await shot(win, 'basis10-canvasgrootte');
  const mid = await compositePixel(win, 200, 150);
  await change(() => win.getByRole('button', { name: 'Toepassen' }).click());
  s = await size();
  ok(s[0] === W / 2 + 100 && s[1] === Math.round(H / 2) + 60, `canvas groter (${s})`);
  ok(near([1, 1, 1], await compositePixel(win, 10, 10)), 'rand is wit');
  ok(near(mid, await compositePixel(win, 250, 180), 0.01), 'foto staat in het midden en is niet veranderd');
  await shot(win, 'basis10-rand');
  // canvas kleiner, ankerpunt linksboven
  await win.keyboard.press('Control+Alt+c');
  await win.getByLabel('Breedte', { exact: true }).fill('300');
  await win.getByLabel('Hoogte', { exact: true }).fill('200');
  await win.getByRole('radio', { name: 'linksboven' }).click();
  await change(() => win.getByRole('button', { name: 'Toepassen' }).click());
  s = await size();
  ok(s[0] === 300 && s[1] === 200 && near(mid, await compositePixel(win, 250, 180), 0.01), 'canvas kleiner vanaf linksboven');
  for (let k = 0; k < 4; k++) await change(() => ev(() => void window.__yelu.run('edit.undo')));
  s = await size();
  ok(s[0] === W && s[1] === H && near(a, await compositePixel(win, 400, 300), 0.001), 'ongedaan maken herstelt alles');
});
