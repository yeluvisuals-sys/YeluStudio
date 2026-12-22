// Fase 10 blok 4: penselen (punten, variatie, textuur, symmetrie, sets, .abr).
// Gebruik: xvfb-run -a node scripts/e2e-penselen10.mjs <foto.jpg>
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { ok, shot, tmp } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

const white = path.join(tmp, 'wit.png'), abr = path.join(tmp, 'Test set.abr'), setFile = path.join(tmp, 'set.yelupenseel');
execFileSync('python3', ['-c', `
import sys, struct
from PIL import Image
Image.new('RGB', (1200, 900), (255,255,255)).save(sys.argv[1])
u=lambda s: struct.pack('>I', len(s)+1)+(s+'\\0').encode('utf-16-be')
key=lambda k: struct.pack('>I', 0 if len(k)==4 else len(k))+k.encode()
unit=lambda t,v: b'UntF'+t.encode()+struct.pack('>d', v)
boo=lambda v: b'bool'+bytes([v])
text=lambda s: b'TEXT'+u(s)
lng=lambda v: b'long'+struct.pack('>i', v)
def obj(cls, items): return u('')+key(cls)+struct.pack('>I', len(items))+b''.join(key(k)+v for k,v in items)
O=lambda cls, items: b'Objc'+obj(cls, items)
dyn=lambda j: O('brVr', [('bVTy', lng(0)), ('fStp', lng(25)), ('jitter', unit('#Prc', j)), ('Mnm ', unit('#Prc', 0))])
sid='$aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
W,H=40,20
raw=bytes(255 if x<30 else 0 for y in range(H) for x in range(W))
samp=bytes([len(sid)])+sid.encode()+bytes(264)+struct.pack('>iiiihB', 0,0,H,W,8,0)+raw
samp=struct.pack('>I', len(samp))+samp+bytes(-len(samp)%4)
common=lambda: [('Angl', unit('#Ang', 0)), ('Rndn', unit('#Prc', 100)), ('Spcn', unit('#Prc', 30)), ('Intr', boo(1)), ('flipX', boo(0)), ('flipY', boo(0))]
b1=O('brushPreset', [('Nm  ', text('Blokje')), ('Brsh', O('sampledBrush', [('Dmtr', unit('#Pxl', 80))]+common()+[('Nm  ', text('Blokje')), ('sampledData', text(sid))])), ('Spcn', unit('#Prc', 30)), ('useTipDynamics', boo(0)),
  ('useScatter', boo(1)), ('Cnt ', lng(2)), ('bothAxes', boo(1)), ('countDynamics', dyn(0)), ('scatterDynamics', dyn(150))])
b2=O('brushPreset', [('Nm  ', text('Rondje')), ('Brsh', O('computedBrush', [('Dmtr', unit('#Pxl', 33)), ('Hrdn', unit('#Prc', 50))]+common())), ('Spcn', unit('#Prc', 30))])
desc=struct.pack('>I', 16)+obj('null', [('Brsh', b'VlLs'+struct.pack('>I', 2)+b1+b2)])
sec=lambda t,d: b'8BIM'+t+struct.pack('>I', len(d))+d+bytes(-len(d)%4)
open(sys.argv[2],'wb').write(struct.pack('>hh', 6, 2)+sec(b'samp', samp)+sec(b'desc', desc))
`, white, abr]);

await suite('penselen10', async ({ app, win, ev, change, run, open }) => {
  await app.evaluate(({ dialog }, o) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [o.abr] });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: o.setFile });
  }, { abr, setFile });
  await open(white);
  await run('layer.new');
  /** dekking van de laag in een raster: aandeel gevulde punten en de zwaartepunten */
  const stats = () => ev(async () => {
    const d = window.__yelu.activeDoc();
    const st = d.history.current;
    const px = new Uint16Array(await d.compositor.readComposite(st, d.program, undefined, undefined, { x: 0, y: 0, w: st.width, h: st.height }));
    let n = 0, sx = 0, sy = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, grey = 0;
    for (let y = 0; y < st.height; y++) for (let x = 0; x < st.width; x++) {
      const v = px[(y * st.width + x) * 4];
      if (v < 0x3b00) { n++; sx += x; sy += y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); if (v > 0x2e00) grey++; }
    }
    return { n, cx: sx / n, cy: sy / n, x0, x1, y0, y1, grey: grey / n };
  });
  const stroke = (pts, patch = {}, tool = 'brush') => change(() => ev(async ([pts, patch, tool]) => {
    const y = window.__yelu, d = y.activeDoc(), u = y.ui();
    d.beginStroke({ size: 60, hardness: 1, opacity: 1, flow: 1, spacing: 0.1, ...patch }, tool === 'eraser' ? 'erase' : 'paint', [0, 0, 0]);
    for (const p of pts) await d.strokeTo(p[0], p[1]);
    await d.endStroke();
  }, [pts, patch, tool]));
  const undo = () => run('edit.undo');

  await stroke([[300, 450], [900, 450]]);
  const round = await stats();
  ok(round.x0 >= 268 && round.x0 <= 271 && round.y1 - round.y0 >= 58 && round.y1 - round.y0 <= 61, `ronde punt ongewijzigd (${JSON.stringify(round)})`);
  await undo();
  await stroke([[600, 450]], { size: 200, dyn: { roundness: 0.25, angle: 90 } });
  const kal = await stats();
  ok(kal.x1 - kal.x0 > 44 && kal.x1 - kal.x0 < 54 && kal.y1 - kal.y0 > 195, `platte punt op 90° (${kal.x1 - kal.x0} × ${kal.y1 - kal.y0})`);
  await undo();
  // blad: punt 160 × 80, breder dan hoog; volgt de streek naar beneden
  await stroke([[600, 200], [600, 330]], { size: 160, spacing: 5, tip: { id: 'in-blad', name: 'Blad', w: 160, h: 80 }, dyn: { followDirection: true } });
  const leaf = await stats();
  ok(leaf.y1 - leaf.y0 > 120 && leaf.x1 - leaf.x0 < 90, `punt draait mee met de streek (${leaf.x1 - leaf.x0} × ${leaf.y1 - leaf.y0})`);
  await undo();
  await stroke([[600, 200]], { size: 160, tip: { id: 'in-blad', name: 'Blad', w: 160, h: 80 }, dyn: { followDirection: true } });
  const click = await stats();
  ok(click.x1 - click.x0 > 120 && click.n > 1000, 'één klik zet de punt ook zonder richting');
  await undo();
  await stroke([[200, 450], [1000, 450]], { size: 30, spacing: 0.8, dyn: { scatter: 4, bothAxes: true, count: 3, sizeJitter: 0.5 } });
  const sc = await stats();
  ok(sc.y1 - sc.y0 > 150, `spreiding over ${sc.y1 - sc.y0} px`);
  await undo();
  await stroke([[300, 450], [900, 450]], { size: 200, dyn: { texture: { pattern: { id: 'checker', name: '', w: 0, h: 0, data: '' }, scale: 1, depth: 1, mode: 'multiply', invert: false } } });
  const tex = await stats();
  ok(tex.n > 0.4 * 600 * 200 && tex.n < 0.65 * 800 * 200, `dambordtextuur laat de helft open (${tex.n})`);
  const at = (x, y) => ev(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
  const a = await at(16 + 64 * 8, 16 + 64 * 7), b = await at(48 + 64 * 8, 16 + 64 * 7);
  ok(a[0] > 0.9 !== b[0] > 0.9, 'textuur ligt vast op het document, ook over tegelgrenzen');
  await undo();
  await stroke([[300, 450], [900, 450]], { size: 200, hardness: 0, dyn: { wetEdges: true } });
  const mid = await at(600, 450);
  ok(mid[0] > 0.3 && mid[0] < 0.75, `aquarelrand: midden lichter (${mid[0].toFixed(2)})`);
  await undo();

  // symmetrie via de muis en het paneel
  await ev(() => void window.__yelu.run('view.brushes'));
  await win.waitForSelector('.brushes-panel');
  ok((await win.locator('.brush-grid button').count()) >= 14, 'ingebouwde penselen in het paneel');
  await shot(win, 'penselen10-01-paneel');
  await win.locator('.brush-grid button[title^="Hard rond"]').click();
  await win.locator('.brush-settings summary', { hasText: 'Symmetrie' }).click();
  await win.locator('.brush-sect select').last().selectOption('mandala');
  const box = await win.locator('.canvas-host').boundingBox();
  const M = [box.x + box.width / 2, box.y + box.height / 2];
  await change(async () => {
    await win.mouse.move(M[0] + 20, M[1] - 90);
    await win.mouse.down();
    await win.mouse.move(M[0] + 60, M[1] - 110, { steps: 6 });
    await win.mouse.up();
  });
  const sy = await stats();
  ok(Math.abs(sy.cx - 600) < 6 && Math.abs(sy.cy - 450) < 6 && sy.x1 - sy.x0 > 250, `mandala rond het midden (${sy.cx.toFixed(0)}, ${sy.cy.toFixed(0)})`);
  await shot(win, 'penselen10-02-mandala');
  await undo();
  await win.locator('.brush-sect select').last().selectOption('');

  // elk ingebouwd penseel schildert iets
  await ev(() => window.__yelu.setUi({ fg: '#000000' }));
  for (const name of ['Krijt', 'Aquarel', 'Bladeren', 'Rook en mist', 'Droge borstel', 'Schetspotlood']) {
    await win.locator(`.brush-grid button[title^="${name}"]`).click();
    await change(async () => {
      await win.mouse.move(box.x + box.width * 0.2, M[1]);
      await win.mouse.down();
      await win.mouse.move(box.x + box.width * 0.45, M[1] - 60, { steps: 8 });
      await win.mouse.move(box.x + box.width * 0.6, M[1] + 30, { steps: 8 });
      await win.mouse.up();
    });
    const s = await stats();
    ok(s.n > 200, `${name}: ${s.n} punten`);
    await shot(win, 'penselen10-03-' + name.toLowerCase().replace(/ /g, '-'));
    await undo();
  }

  // penseel uit een selectie, bewaren, terugzetten
  await stroke([[300, 300], [400, 300]], { size: 40 });
  await ev(() => void window.__yelu.run('edit.defineBrush'));
  await win.waitForFunction(() => window.__yelu.ui().brushes.length === 1);
  const own = await ev(() => { const b = window.__yelu.ui().brush; return { size: b.size, w: b.tip.w, h: b.tip.h }; });
  ok(own.w >= 138 && own.w <= 142 && own.h >= 38 && own.h <= 42, `punt uit de foto, lege rand weg (${own.w} × ${own.h})`);
  await undo();
  await change(async () => { await win.mouse.click(M[0], M[1]); });
  const st1 = await stats();
  ok(st1.x1 - st1.x0 >= 134 && st1.y1 - st1.y0 >= 34 && st1.y1 - st1.y0 <= 44, `eigen punt geschilderd (${st1.x1 - st1.x0} × ${st1.y1 - st1.y0})`);
  await undo();

  // .abr laden
  await win.locator('.brush-actions button:has-text("Laden")').click();
  await win.waitForFunction(() => window.__yelu.ui().brushes.length === 3);
  const lib = await ev(() => window.__yelu.ui().brushes.slice(1).map((b) => ({ ...b, tip: b.tip && { w: b.tip.w, h: b.tip.h } })));
  ok(lib[0].name === 'Blokje' && lib[0].group === 'Test set' && lib[0].size === 80 && lib[0].tip.w === 30 && Math.abs(lib[0].dyn.scatter - 1.5) < 1e-6 && lib[0].dyn.count === 2, `.abr met eigen punt gelezen (${JSON.stringify(lib[0])})`);
  ok(lib[1].name === 'Rondje' && lib[1].size === 33 && lib[1].hardness === 0.5 && !lib[1].tip, '.abr met ronde punt gelezen');
  await win.locator('.brush-grid button[title^="Blokje"]').click();
  await shot(win, 'penselen10-04-abr');
  // set als bestand bewaren, verwijderen en terug laden
  await win.locator('.brush-group', { hasText: 'Test set' }).locator('button[title*="als bestand"]').click();
  for (let i = 0; i < 50 && !fs.existsSync(setFile); i++) await win.waitForTimeout(100);
  await win.locator('.brush-group', { hasText: 'Test set' }).locator('button[title*="verwijderen"]').click();
  await win.locator('.modal button:has-text("Verwijderen")').click();
  await win.waitForFunction(() => window.__yelu.ui().brushes.length === 1);
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, setFile);
  await win.locator('.brush-actions button:has-text("Laden")').click();
  await win.waitForFunction(() => window.__yelu.ui().brushes.length === 3);
  ok(await ev(async () => { const b = window.__yelu.ui().brushes[1]; const t = await window.yelu.loadTip(b.tip.id); return t?.byteLength === b.tip.w * b.tip.h; }), 'set bewaard, verwijderd en weer geladen, met de punten');
});
