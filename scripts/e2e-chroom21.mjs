// Eindtest laagstijlen 0.21.0: chrome-letters zoals op de Photoshop-schermafbeeldingen (relief + dubbele ring in een groep,
// met Verlooptoewijzing en Curven als uitknipmasker) en de opbouw van de videoles (gestapelde kopieën met vulling 0 %).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-chroom21.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp, settle } from './e2e-lib.mjs';

const photo = path.join(tmp, 'zwart.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image
Image.new('RGB', (1400, 640), (12, 12, 14)).save(sys.argv[1])
`, photo]);
const { app, win, errors } = await launch();
await win.setViewportSize({ width: 1536, height: 816 });
const ev = (fn, arg) => win.evaluate(fn, arg);
const hist = () => ev(() => window.__yelu.activeDoc().history.index);
const step = async (f) => { const i = await hist(); await f(); await win.waitForFunction((i) => window.__yelu.activeDoc().history.index > i && !window.__yelu.ui().task, i, { timeout: 120000 }); };
const run = (id) => step(() => ev((id) => void window.__yelu.run(id), id));
const props = (p) => step(() => ev((p) => { const d = window.__yelu.activeDoc(); d.setLayerProps(d.activeLayer.id, p, 'test'); }, p));
const slider = (nl) => win.locator(`.fx-form label.slider[title^="${nl} ("] input[type=number]`);
const line = (nl) => win.locator(`.fx-form .fx-line[title^="${nl} ("] select`);
/** helderheid langs een lijn door de letters: hoe vaak ze op en neer gaat zegt of het op chroom lijkt */
const waves = async () => {
  await settle(win);
  await win.waitForTimeout(1500);
  const v = await ev(async () => {
    const d = window.__yelu.activeDoc(), px = new Uint16Array(await d.compositePixels()), W = d.state.width, o = [];
    const half = (h) => { const e = (h >> 10) & 31, m = h & 1023; return e ? 2 ** (e - 15) * (1 + m / 1024) : (m / 1024) * 2 ** -14; };
    for (let y = 200; y < 420; y++) { const i = (y * W + 172) * 4; o.push((half(px[i]) + half(px[i + 1]) + half(px[i + 2])) / 3); }
    return o;
  });
  let n = 0, dir = 0, last = v[0];
  for (const x of v) { if (Math.abs(x - last) < 0.12) continue; const s = Math.sign(x - last); if (s !== dir) n++; dir = s; last = x; }
  return { n, min: Math.min(...v), max: Math.max(...v) };
};
const text = (o) => step(() => ev(async (o) => { const T = await window.__yelu.textOps(); await T.addTextLayer(window.__yelu.activeDoc(), { ...T.DEFAULT_TEXT_STYLE, content: 'PANTER', x: 120, y: 170, size: 260, bold: true, font: 'Montserrat', color: '#808080', vertical: false, ...o }); }, o));

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);

  // ---------- 1. zoals op de schermafbeeldingen, met het venster ingesteld ----------
  await text({ color: '#ffffff' });
  await ev(() => void window.__yelu.run('layer.style'));
  await win.waitForSelector('.fx-dialog');
  await win.locator('.fx-list li[data-fx="bevel"] input').click();
  await line('Stijl').selectOption('inner');
  await line('Techniek').selectOption('smooth');
  for (const [k, v] of [['Diepte', 1000], ['Grootte', 46], ['Verzachten', 4], ['Hoek', 90], ['Hoogte', 32], ['Licht', 50], ['Donker', 60]]) await slider(k).fill(String(v));
  await win.locator('.contour-name').click();
  await win.locator('.contour-cells button[title*="Ring - Double"]').click();
  await win.waitForTimeout(1500);
  await shot(win, 'chroom21-01-venster');
  await step(() => win.locator('.fx-actions button.primary').click());
  const b = await ev(() => window.__yelu.activeDoc().activeLayer.style.bevel);
  ok(b.depth === 1000 && b.size === 46 && b.soften === 4 && b.altitude === 32 && b.angle === 90, 'alle waarden van de schermafbeelding zijn in te stellen');
  const plain = await waves();
  await run('layer.group');
  await run('adjust.gradientMap');
  await step(() => ev(() => { const d = window.__yelu.activeDoc(), l = d.activeLayer; d.setAdjust(l.id, { ...l.adjust, stops: [{ pos: 0, hex: '#000000', alpha: 1 }, { pos: 0.2, hex: '#ffffff', alpha: 1 }, { pos: 0.8, hex: '#ffffff', alpha: 1 }, { pos: 1, hex: '#000000', alpha: 1 }] }, null); }));
  await run('layer.clip');
  await run('adjust.curves');
  await step(() => ev(() => { const d = window.__yelu.activeDoc(), l = d.activeLayer; d.setAdjust(l.id, { ...l.adjust, curves: { ...l.adjust.curves, rgb: [[0, 0], [0.3, 0.1], [0.6, 0.75], [1, 1]] } }, null); }));
  if (!(await ev(() => window.__yelu.activeDoc().activeLayer.clipped))) await run('layer.clip');
  const tree = await ev(() => window.__yelu.activeDoc().state.layers.map((l) => [l.name, l.kind, l.clipped]));
  const w = await waves();
  ok(w.n >= 4 && w.max - w.min > 0.7, `chroom: helderheid wisselt ${w.n} keer, van ${w.min.toFixed(2)} tot ${w.max.toFixed(2)} (zonder aanpassingen ${plain.n} keer)`);
  const bg = await ev(() => { const d = window.__yelu.activeDoc(); return d.compositor.samplePixel(d.program, 40, 60); });
  ok(bg[0] < 0.1, `de achtergrond verandert niet mee, het uitknipmasker werkt op de groep (${JSON.stringify(tree)})`);
  await shot(win, 'chroom21-02-panter');

  // ---------- 2. bewaren als PSD en terug ----------
  const psd = path.join(tmp, 'chroom.psd');
  await ev((p) => window.__yelu.savePsd(window.__yelu.activeDoc(), p), psd);
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), psd);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 2, null, { timeout: 120000 });
  await waitIdle(win);
  const back = await ev(() => { const o = []; const walk = (ls) => ls.forEach((l) => { if (l.style?.bevel) o.push(l.style.bevel); if (l.children) walk(l.children); }); walk(window.__yelu.activeDoc().state.layers); return o[0]; });
  ok(back && back.depth === 1000 && back.size === 46 && (back.gloss === 'ringDouble' || back.gloss?.pts?.length >= 7), `PSD heen en terug houdt het reliëf en de contour (${JSON.stringify(back?.gloss)?.slice(0, 60)})`);
  const w2 = await waves();
  ok(Math.abs(w2.max - w.max) < 0.1 && Math.abs(w2.n - w.n) <= 2, `en ziet er hetzelfde uit (${w2.n} wisselingen)`);

  // ---------- 3. opbouw van de videoles: gestapelde kopieën met vulling 0 %, kussenreliëf, satijn Verschil, stijl op de groep ----------
  await ev(() => window.__yelu.activeDoc().close().then(() => { const u = window.__yelu.ui(); window.__yelu.setUi({ docs: u.docs.slice(0, 1), activeId: u.docs[0].id }); }));
  await win.waitForTimeout(300);
  await step(() => ev(() => { const d = window.__yelu.activeDoc(); d.commit({ ...d.history.current, layers: d.history.current.layers.slice(-1) }, 'leeg'); }));
  await text({ color: '#000000' });
  const own = { name: 'Uit een bestand', pts: [[0, 0], [0.2, 0.9], [0.45, 0.15], [0.7, 1], [1, 0.1]] };
  const bevel = (o) => ({ bevel: { enabled: true, kind: 'inner', technique: 'smooth', depth: 1000, size: 40, soften: 3, angle: 90, altitude: 30, highlight: 1, shadow: 0, hiBlend: 'screen', loBlend: 'multiply', hiColor: '#ffffff', loColor: '#000000', gloss: 'ringDouble', glossAa: true, ...o } });
  const stack = [
    bevel({ gloss: own, angle: 60, hiColor: '#dfe8ff' }),
    bevel({ kind: 'pillow', size: 24, angle: -120, hiBlend: 'linearDodge', highlight: 0.4 }),
    { ...bevel({ size: 60, angle: 130, hiBlend: 'colorDodge', highlight: 0.5, gloss: 'ring' }), satin: { enabled: true, color: '#ffffff', opacity: 0.5, blend: 'difference', angle: 20, distance: 30, size: 40, contour: own, aa: true, invert: true } },
  ];
  await props({ style: stack[0] });
  for (const s of stack.slice(1)) { await run('layer.duplicate'); await props({ style: s, fillOpacity: 0 }); }
  await step(() => ev(() => { const d = window.__yelu.activeDoc(); const ids = d.state.layers.slice(0, 3).map((l) => l.id); d.setUiState?.({ activeLayerId: ids[0], selected: ids }); d.commit({ ...d.history.current, layers: [{ kind: 'group', id: 'gchroom', name: 'Chroom', visible: true, opacity: 1, blend: 'normal', clipped: false, mask: null, expanded: true, children: d.state.layers.slice(0, 3), style: { outerGlow: { enabled: true, color: '#6fa8ff', opacity: 0.6, blend: 'screen', size: 40, spread: 0 }, stroke: { enabled: true, color: '#cfd6e6', opacity: 1, blend: 'normal', size: 3, position: 'outside' } } }, ...d.state.layers.slice(3)] }, 'groep'); }));
  await step(() => ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: 'gchroom' }); return window.__yelu.run('adjust.curves'); }));
  await step(() => ev(() => { const d = window.__yelu.activeDoc(), l = d.activeLayer; d.setAdjust(l.id, { ...l.adjust, curves: { ...l.adjust.curves, rgb: [[0, 0], [0.15, 0.7], [0.3, 0.1], [0.5, 0.95], [0.65, 0.2], [0.85, 1], [1, 0.8]] } }, null); }));
  await run('layer.clip');
  const w3 = await waves();
  ok(w3.n >= 4 && w3.max > 0.8, `gestapelde laagstijlen met een golvende curve geven vloeibaar chroom (${w3.n} wisselingen)`);
  const edge = await ev(() => { const d = window.__yelu.activeDoc(); return d.compositor.samplePixel(d.program, 60, 300); });
  ok(edge[2] > edge[0] - 0.02, 'laagstijl op de groep geeft gloed rond alle letters');
  await shot(win, 'chroom21-03-vloeibaar');
  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'chroom21-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
