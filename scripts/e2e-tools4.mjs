// End-to-end test fase 4: nieuwe gereedschappen in de uitklapgroepen (rond selectiekader, potlood,
// kleur vervangen, spons, achtergrondgum, tovergum).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-tools4.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot, dragDoc, docToPage, compositePixel } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const tool = () => ev(() => window.__yelu.ui().tool);
const last = () => ev(() => { const e = window.__yelu.activeDoc().history.entries; return e[e.length - 1].label; });
const idle = () => win.waitForFunction(() => !window.__yelu.activeDoc().painting && !window.__yelu.ui().task, null, { timeout: 60000 });
const waitLabel = (l) => win.waitForFunction((l) => { const e = window.__yelu.activeDoc().history.entries; return e[e.length - 1].label === l && !window.__yelu.activeDoc().painting; }, l, { timeout: 60000 });
const layerPx = (x, y) => ev(([x, y]) => { const d = window.__yelu.activeDoc(); return d.compositor.samplePixel(window.__yelu.compile(d.state, { solo: d.state.activeLayerId }), x, y); }, [x, y]);
const selPx = (x, y) => ev(([x, y]) => { const d = window.__yelu.activeDoc(); return d.compositor.samplePixel(window.__yelu.compile(d.state, { selectionView: true }), x, y); }, [x, y]);
const sat = (p) => Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]);
const lum = (p) => 0.3 * p[0] + 0.59 * p[1] + 0.11 * p[2];
const click = async (x, y, mods = []) => {
  const q = await docToPage(win, x, y);
  for (const m of mods) await win.keyboard.down(m);
  await win.mouse.click(q[0], q[1]);
  for (const m of mods) await win.keyboard.up(m);
};

try {
  await ev((p) => window.__yelu.openFiles([p]), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);

  // ---------- uitklapgroepen ----------
  await win.keyboard.press('b');
  const brushBtn = win.locator('.toolbar .tool-group:has(.tool-btn.active) .tool-btn');
  await brushBtn.click({ button: 'right' });
  const items = await win.locator('.tool-flyout button span').allTextContents();
  ok(['Penseel', 'Potlood', 'Kleur vervangen'].every((n) => items.includes(n)), `penseelgroep: ${items.join(', ')}`);
  await shot(win, 'tools4-01-uitklap');
  await win.locator('.tool-flyout button', { hasText: 'Potlood' }).click();
  ok((await tool()) === 'pencil', 'potlood gekozen in de uitklapgroep');
  await win.keyboard.press('e');
  await win.keyboard.press('e');
  ok((await tool()) === 'bgeraser', 'E, E: achtergrondgum');
  await win.keyboard.press('e');
  ok((await tool()) === 'magiceraser', 'nogmaals E: tovergum');
  await win.keyboard.press('o');
  await win.keyboard.press('o');
  await win.keyboard.press('o');
  ok((await tool()) === 'sponge', 'O, O, O: spons');
  await win.keyboard.press('j');
  ok((await tool()) === 'spot', 'J: snel retoucheerpenseel');

  // ---------- rond selectiekader ----------
  await win.keyboard.press('m');
  await win.keyboard.press('m');
  await win.keyboard.press('m');
  ok((await tool()) === 'circle', 'M, M, M: rond selectiekader');
  await dragDoc(win, [[500, 500], [1500, 900]]);
  await waitIdle(win);
  const inC = await selPx(1000, 1300), outC = await selPx(1450, 550);
  ok(inC[0] > 0.9 && outC[0] < 0.1, `rond kader blijft een cirkel ook bij een plat gesleepte rechthoek (${inC[0].toFixed(2)} / ${outC[0].toFixed(2)})`);
  await win.keyboard.press('Control+d');

  // ---------- potlood versus penseel op een lege laag ----------
  await win.keyboard.press('Control+Shift+N');
  await ev(() => window.__yelu.setUi({ fg: '#ff0000', tool: 'pencil', pencil: { size: 15, hardness: 1, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0, aliased: true } }));
  await dragDoc(win, [[1000, 1000], [1400, 1000]], { steps: 6 });
  await idle();
  ok((await last()) === 'Potlood', 'potloodstreek in de geschiedenis');
  const alphas = [];
  for (let y = 990; y <= 1010; y++) alphas.push((await layerPx(1200, y + 0.5))[3]);
  ok(alphas.every((a) => a < 0.001 || a > 0.999) && alphas.some((a) => a > 0.999), `potlood: alleen volle of lege pixels (${alphas.map((a) => a.toFixed(1)).join('')})`);
  await ev(() => window.__yelu.setUi({ tool: 'brush', brush: { size: 15, hardness: 0.5, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 } }));
  await dragDoc(win, [[1000, 1200], [1400, 1200]], { steps: 6 });
  await idle();
  const soft = [];
  for (let y = 1190; y <= 1210; y++) soft.push((await layerPx(1200, y + 0.5))[3]);
  ok(soft.some((a) => a > 0.05 && a < 0.95), 'penseel ter vergelijking heeft wel zachte randpixels');
  await shot(win, 'tools4-02-potlood');
  await win.keyboard.press('Delete');
  // terug naar de achtergrond
  await ev(() => { const d = window.__yelu.activeDoc(); const bg = d.state.layers.find((l) => l.name === 'Achtergrond'); d.setUiState({ activeLayerId: bg.id, editMask: false }); });
  await win.keyboard.press('Control+j');
  await waitIdle(win);

  // ---------- spons: verzadigen ----------
  const w0 = await compositePixel(win, 3000, 1800);
  await ev(() => window.__yelu.setUi({ tool: 'sponge', sponge: { mode: 'saturate', strength: 1 }, toneBrush: { size: 200, hardness: 1, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 } }));
  await dragDoc(win, [[2990, 1800], [3010, 1800]], { steps: 3 });
  await waitLabel('Spons (verzadigen)');
  const w1 = await compositePixel(win, 3000, 1800);
  ok((await last()) === 'Spons (verzadigen)' && sat(w1) > sat(w0) * 1.5, `spons maakt het water verzadigder (${sat(w0).toFixed(3)} → ${sat(w1).toFixed(3)})`);
  await win.keyboard.press('Control+z');
  await idle();

  // ---------- kleur vervangen ----------
  await ev(() => window.__yelu.setUi({ fg: '#ff0000', tool: 'colorreplace', replace: { tolerance: 60, mode: 0 }, replaceBrush: { size: 200, hardness: 1, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 } }));
  await dragDoc(win, [[2990, 1800], [3010, 1800]], { steps: 3 });
  await waitLabel('Kleur vervangen');
  const r1 = await compositePixel(win, 3000, 1800);
  ok((await last()) === 'Kleur vervangen' && r1[0] > r1[1] + 0.1 && r1[0] > r1[2] + 0.1, `water wordt rood (${r1.map((v) => v.toFixed(2))})`);
  ok(Math.abs(lum(r1) - lum(w0)) < 0.06, `licht blijft gelijk (${lum(w0).toFixed(3)} → ${lum(r1).toFixed(3)})`);
  await shot(win, 'tools4-03-kleur-vervangen');
  await win.keyboard.press('Control+z');
  await idle();

  // ---------- achtergrondgum: water weg, donkere boom blijft ----------
  const treeL = await layerPx(2600, 1100);
  await ev(() => window.__yelu.setUi({ tool: 'bgeraser', bgErase: { tolerance: 50, protectFg: false }, bgEraser: { size: 1700, hardness: 1, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 } }));
  await click(3000, 1800);
  await waitLabel('Achtergrondgum');
  const wa = (await layerPx(3000, 1800))[3], ta = (await layerPx(2600, 1100))[3];
  ok((await last()) === 'Achtergrondgum' && wa < 0.05 && ta > 0.95, `achtergrondgum: water doorzichtig (${wa.toFixed(2)}), boom blijft (${ta.toFixed(2)}, was ${treeL[3].toFixed(2)})`);
  await shot(win, 'tools4-04-achtergrondgum');
  await win.keyboard.press('Control+z');
  await idle();

  // ---------- tovergum ----------
  await ev(() => window.__yelu.setUi({ tool: 'magiceraser', magicEraser: { tolerance: 40, contiguous: false, antiAlias: true, allLayers: false } }));
  await click(3000, 1800);
  await waitIdle(win);
  await win.waitForFunction(() => { const e = window.__yelu.activeDoc().history.entries; return e[e.length - 1].label === 'Tovergum'; }, null, { timeout: 60000 });
  const ma = (await layerPx(3000, 1800))[3], mt = (await layerPx(2600, 1100))[3];
  ok(ma < 0.05 && mt > 0.95, `tovergum: water weg (${ma.toFixed(2)}), boom blijft (${mt.toFixed(2)})`);
  await shot(win, 'tools4-05-tovergum');

  // ---------- vervagen, verscherpen, natte vinger ----------
  await win.keyboard.press('Control+z');
  await waitIdle(win);
  // fijne details: gemiddeld verschil tussen naburige pixels
  const spread = async (cx, cy) => {
    const v = [];
    for (let i = -15; i <= 15; i++) v.push(lum(await layerPx(cx + i, cy)));
    let d = 0;
    for (let i = 1; i < v.length; i++) d += Math.abs(v[i] - v[i - 1]);
    return d / (v.length - 1);
  };
  await win.keyboard.press('y');
  ok((await tool()) === 'blur', 'Y: vervagen');
  const s0 = await spread(2600, 1150);
  await ev(() => window.__yelu.setUi({ fxStrength: 1, fxBrush: { size: 160, hardness: 0.8, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 } }));
  await dragDoc(win, [[2560, 1150], [2640, 1150]], { steps: 4 });
  await waitLabel('Vervagen');
  const s1 = await spread(2600, 1150);
  ok(s1 < s0 * 0.8, `vervagen maakt details zachter (spreiding ${s0.toFixed(4)} → ${s1.toFixed(4)})`);
  await win.keyboard.press('Control+z');
  await idle();
  await win.keyboard.press('y');
  ok((await tool()) === 'sharpen', 'nogmaals Y: verscherpen');
  await dragDoc(win, [[2560, 1150], [2640, 1150]], { steps: 4 });
  await waitLabel('Verscherpen');
  const s2 = await spread(2600, 1150);
  ok(s2 > s0 * 1.15, `verscherpen maakt details scherper (spreiding ${s0.toFixed(4)} → ${s2.toFixed(4)})`);
  await shot(win, 'tools4-06-verscherpen');
  await win.keyboard.press('Control+z');
  await idle();
  // natte vinger: een zwarte stip naar rechts uitsmeren over de lichte lucht
  await ev(() => window.__yelu.setUi({ fg: '#000000', tool: 'brush', brush: { size: 60, hardness: 1, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 } }));
  await dragDoc(win, [[1000, 400], [1001, 400]], { steps: 2 });
  await idle();
  const before = lum(await layerPx(1090, 400));
  await win.keyboard.press('y');
  await win.keyboard.press('y');
  ok((await tool()) === 'smudge', 'nogmaals Y: natte vinger');
  await ev(() => window.__yelu.setUi({ fxStrength: 0.9, fxBrush: { size: 50, hardness: 0.8, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0 } }));
  await dragDoc(win, [[1000, 400], [1120, 400]], { steps: 12 });
  await waitLabel('Natte vinger');
  const after = lum(await layerPx(1090, 400));
  const far = lum(await layerPx(1300, 400));
  ok(after < before - 0.2, `natte vinger sleept de zwarte kleur mee (${before.toFixed(2)} → ${after.toFixed(2)})`);
  ok(Math.abs(far - before) < 0.05, 'verder weg blijft alles zoals het was');
  await shot(win, 'tools4-07-natte-vinger');

  ok(errors.length === 0, 'geen fouten in de console' + (errors.length ? ': ' + errors.join(' | ') : ''));
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'tools4-fout').catch(() => {});
} finally {
  app.process().kill("SIGKILL");
}
process.exit(failed() ? 1 : 0);
