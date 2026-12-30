// Fase 10 blok 6: PSD in beide richtingen bewerkbaar. Alles opslaan, weer openen, vergelijken en bewerken.
// Gebruik: xvfb-run -a node scripts/e2e-psd6.mjs <foto.jpg>   (PSD_TOOLS=python met psd-tools voor een tweede lezer)
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ok, shot, tmp, waitIdle } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

const out = path.join(tmp, 'alles.psd');
await suite('psd6', async ({ win, ev, change, run, open }) => {
  await win.setViewportSize({ width: 1536, height: 816 }).catch(() => {});
  await open();
  const text = (o) => change(() => ev(async (o) => { const T = await window.__yelu.textOps(); await T.addTextLayer(window.__yelu.activeDoc(), { font: 'Montserrat', size: 90, bold: false, italic: false, color: '#ffffff', align: 'left', leading: 1.2, tracking: 0, vertical: false, ...o }); }, o));
  const shape = (o) => change(() => ev(async (o) => { const S = await window.__yelu.shapeOps(); await S.addShapeLayer(window.__yelu.activeDoc(), { fill: '#ff3300', stroke: null, strokeWidth: 0, radius: 0, sides: 5, star: false, starDepth: 0.5, custom: 'heart', arrow: false, ...o }); }, o));
  const props = (p) => change(() => ev((p) => { const d = window.__yelu.activeDoc(); d.setLayerProps(d.activeLayer.id, p, 'props'); }, p));
  /** De actieve laag draaien rond haar midden (zoals Ctrl+T). */
  const turn = (deg, k = 1) => change(() => ev(async ([deg, k]) => {
    const d = window.__yelu.activeDoc(), F = await window.__yelu.filterOps(), l = d.activeLayer, b = l.smart.bounds;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2, a = (deg * Math.PI) / 180;
    const quad = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map(([x, y]) => [cx + k * (Math.cos(a) * (x - cx) - Math.sin(a) * (y - cy)), cy + k * (Math.sin(a) * (x - cx) + Math.cos(a) * (y - cy))]);
    const smart = { ...l.smart, transform: { quad } };
    d.setLayerProps(l.id, { smart, tiles: await F.renderSmart(d, smart) }, 'draaien');
  }, [deg, k]));

  // ---- opbouwen ----
  await text({ content: 'Hallo wereld', x: 100, y: 100, runs: [{ n: 6 }, { n: 6, s: { color: '#ffcc00', bold: true, size: 130 } }] });
  await props({ style: { dropShadow: { enabled: true, color: '#0000ff', opacity: 0.8, blend: 'multiply', angle: 120, distance: 10, size: 8, spread: 0.1 }, stroke: { enabled: true, color: '#00ff00', opacity: 1, blend: 'normal', size: 4, position: 'outside' } } });
  await text({ content: 'Een vak met tekst die vanzelf op een volgende regel komt', x: 900, y: 80, size: 50, box: 500, align: 'center' });
  await text({ content: 'Schuin', x: 200, y: 420, size: 100 });
  await turn(20, 1.3);
  await shape({ kind: 'rect', a: [700, 500], b: [900, 650], radius: 20, stroke: '#000000', strokeWidth: 6 });
  await shape({ kind: 'custom', a: [1000, 500], b: [1200, 700], fill: '#cc00cc' });
  await shape({ kind: 'ellipse', a: [1300, 500], b: [1500, 700], fill: '#00aaff' });
  await turn(30);
  await props({ blendIf: { gray: { self: [0, 0, 1, 1], under: [0.1, 0.2, 1, 1] } }, fillOpacity: 0.7, locks: { position: true } });
  // slim object met een draaiing uit een stuk foto
  await ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: d.state.layers.at(-1).id }); });
  await run('layer.duplicate');
  await waitIdle(win);
  await run('layer.toSmart');
  await turn(-10, 0.35);
  await props({ name: 'Slim stuk' });
  for (const [id, set] of [['adjust.curves', { curves: { rgb: [[0, 0], [0.5, 0.6], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0.05], [1, 1]] } }], ['adjust.hsl', null], ['adjust.fillGradient', { scale: 60, x: 30 }]]) {
    await ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: d.state.layers[0].id }); });
    await run(id);
    if (set) await ev((s) => { const d = window.__yelu.activeDoc(); d.setAdjust(d.activeLayer.id, { ...d.activeLayer.adjust, ...s }); }, set);
  }
  await props({ opacity: 0.25 });
  await run('layer.group');
  await props({ name: 'Bovenste groep', mask: { tiles: {}, fill: 0.5, enabled: true } });
  await ev(() => { const d = window.__yelu.activeDoc(); d.commit({ ...d.state, ppi: 240, guides: { h: [200], v: [300, 500] } }, 'hulplijnen'); });
  await waitIdle(win);

  const info = () => ev(() => { const o = []; const walk = (ls) => ls.forEach((l) => { o.push({ n: l.name, k: l.text ? 'text' : l.shape ? 'shape:' + l.shape.kind : l.smart ? 'smart' : l.adjust ? l.adjust.type : l.kind, b: l.smart?.bounds, q: l.smart?.transform?.quad, s: l.style && Object.keys(l.style), t: l.text, f: l.fillOpacity, i: !!l.blendIf, lock: l.locks, m: l.mask?.fill }); if (l.children) walk(l.children); }); walk(window.__yelu.activeDoc().state.layers); return o; });
  const grid = () => ev(async () => {
    const d = window.__yelu.activeDoc(), { width: w, height: h } = d.state, px = new Uint16Array(await d.compositePixels()), o = [];
    const f = (v) => { const e = (v >> 10) & 31, m = v & 1023; return e === 0 ? (m / 1024) * 2 ** -14 : (1 + m / 1024) * 2 ** (e - 15); };
    for (let y = 5; y < h; y += 7) for (let x = 5; x < w; x += 9) o.push([0, 1, 2].map((c) => f(px[(y * w + x) * 4 + c])));
    return o;
  });
  const before = await info(), g0 = await grid();
  await shot(win, 'psd6-voor');

  // ---- opslaan en openen ----
  await ev(async (p) => { window.__r = null; const m = window.yelu.saveDialog; void m; window.__save = window.__yelu.savePsd(window.__yelu.activeDoc(), p).then((r) => (window.__r = r), (e) => (window.__r = { fout: String(e?.stack ?? e) })); }, out);
  await win.waitForFunction(() => window.__r, null, { timeout: 120000 });
  const rep = await ev(() => window.__r);
  ok(!rep.fout && rep.notes.length === 0 && rep.soft.length === 0, 'opgeslagen zonder verlies: ' + JSON.stringify(rep));
  await open(out);
  const after = await info(), g1 = await grid();
  await shot(win, 'psd6-na');
  const kinds = (l) => l.map((x) => x.k).join(' ');
  ok(kinds(before).replace('shape:custom', 'shape:path').replace(/shape:ellipse/, 'shape:path') === kinds(after), `alle lagen dezelfde soort (${kinds(after)})`);
  ok(before.every((b, i) => b.n === after[i]?.n), 'zelfde namen');
  const toasts = await ev(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | '));
  ok(!/overgenomen|bewerkbaar/.test(toasts), 'geen meldingen bij het openen ' + toasts);
  const worst = g0.reduce((m, c, i) => Math.max(m, ...c.map((v, k) => Math.abs(v - g1[i][k]))), 0);
  const mean = g0.reduce((m, c, i) => m + Math.abs(c[0] - g1[i][0]) + Math.abs(c[1] - g1[i][1]) + Math.abs(c[2] - g1[i][2]), 0) / g0.length / 3;
  ok(mean < 0.004, `zelfde beeld (gemiddeld verschil ${(mean * 255).toFixed(2)}/255, grootste ${(worst * 255).toFixed(1)})`);
  const by = (n) => after.find((x) => x.n === n), was = (n) => before.find((x) => x.n === n);
  const t0 = after.find((x) => x.t?.content === 'Hallo wereld');
  ok(t0?.t.runs?.[1]?.s?.color === '#ffcc00' && t0.t.runs[1].s.bold && Math.abs(t0.t.x - 100) < 0.5 && Math.abs(t0.t.y - 100) < 0.5, `tekst met twee stijlen op zijn plaats (${JSON.stringify([t0?.t.x, t0?.t.y, t0?.t.runs])})`);
  ok(t0?.s?.slice().sort().join() === 'dropShadow,stroke', 'laagstijl terug');
  const box = after.find((x) => x.t?.box);
  ok(box && Math.abs(box.t.box - 500) < 0.5 && box.t.align === 'center' && Math.abs(box.b.w - was(box.n).b.w) < 3 && Math.abs(box.b.y - was(box.n).b.y) < 3, 'tekstvak met dezelfde regels');
  const q = by('Schuin'), q0 = was('Schuin');
  const cen = (p) => [0, 1].map((k) => p.reduce((s, v) => s + v[k], 0) / 4);
  ok(q?.q && cen(q.q).every((v, k) => Math.abs(v - cen(q0.q)[k]) < 3), `schuine tekst op dezelfde plek (${q?.q && cen(q.q)} / ${cen(q0.q)})`);
  const e = after.find((x) => x.i);
  ok(e && Math.abs(e.f - 0.7) < 0.01 && e.lock?.position, 'overvloeien op helderheid, vuldekking en vergrendeling');
  const s = by('Slim stuk'), s0 = was('Slim stuk');
  ok(s?.q && s.q.every((p, i) => Math.hypot(p[0] - s0.q[i][0], p[1] - s0.q[i][1]) < 0.5), 'slim object met dezelfde hoeken');
  ok(by('Bovenste groep')?.m != null, 'groepsmasker');
  const st = await ev(() => { const d = window.__yelu.activeDoc().state; return [d.ppi, d.guides]; });
  ok(Math.abs(st[0] - 240) < 0.1 && st[1].v.join() === '300,500' && st[1].h.join() === '200', 'resolutie en hulplijnen ' + JSON.stringify(st));

  // ---- bewerken na het openen ----
  await ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: d.state.layers.find((l) => l.text?.content === 'Hallo wereld').id }); });
  await change(() => ev(async () => { const d = window.__yelu.activeDoc(), T = await window.__yelu.textOps(); await T.updateTextLayer(d, d.activeLayer.id, { ...d.activeLayer.text, content: 'Hallo Mensen' }); }));
  const b2 = (await info()).find((x) => x.t?.content === 'Hallo Mensen').b, b1 = before.find((x) => x.t?.content === 'Hallo wereld').b;
  ok(Math.abs(b2.x - b1.x) < 2 && Math.abs(b2.y - b1.y) < 12, `tekst bewerkt, staat nog op dezelfde plek (${JSON.stringify(b1)} → ${JSON.stringify(b2)})`);
  await shot(win, 'psd6-bewerkt');

  // ---- een onafhankelijke lezer ----
  if (process.env.PSD_TOOLS) {
    const py = `
import sys,json
from psd_tools import PSDImage
p=PSDImage.open(sys.argv[1]); o=[]
for l in p.descendants():
    d={'n':l.name,'k':l.kind,'fx':[type(e).__name__ for e in l.effects] if l.has_effects() else []}
    if l.kind=='type': d['t']=l.text
    if l.kind=='smartobject': d['f']=l.smart_object.filename; d['s']=len(l.smart_object.data)
    o.append(d)
print(json.dumps(o))`;
    const r = JSON.parse(execFileSync(process.env.PSD_TOOLS, ['-c', py, out], { encoding: 'utf8' }));
    console.log('     psd-tools: ' + JSON.stringify(r));
    ok(r.filter((x) => x.k === 'type').length === 3 && r.some((x) => x.t === 'Hallo wereld'), 'psd-tools leest de tekst');
    ok(r.filter((x) => x.k === 'solidcolorfill').length === 3 && r.some((x) => x.k === 'curves') && r.some((x) => x.k === 'huesaturation') && r.some((x) => x.k === 'gradientfill'), 'psd-tools leest vormen en aanpassingen');
    ok(r.some((x) => x.k === 'smartobject' && x.s > 1000) && r.some((x) => x.fx.length === 2), 'psd-tools leest slim object en laagstijl');
  }
});
