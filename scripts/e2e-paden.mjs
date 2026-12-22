// End-to-end test fase 2, deel 3: pentool en paden.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-paden.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { launch, ok, failed, waitIdle, shot, docToPage, dragDoc, compositePixel } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const last = () => ev(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label; });
/** selectiewaarde (0..1) op een documentpunt */
const selAt = (x, y) =>
  ev(async ([x, y]) => {
    const d = window.__yelu.activeDoc();
    const s = d.state.selection;
    if (!s) return 0;
    const r = s.tiles[`${Math.floor(x / 512)},${Math.floor(y / 512)}`];
    if (r === undefined) return 0;
    if (typeof r !== 'string') return r.solid;
    const b = new Uint16Array(await d.tiles.readback(r));
    const h = b[(y % 512) * 512 + (x % 512)];
    const e = (h >> 10) & 31, m = h & 1023;
    return e === 0 ? m * 2 ** -24 : (1 + m / 1024) * 2 ** (e - 15);
  }, [x, y]);
/** aantal waarden strikt tussen 0 en 1 in een kolom */
const softCount = async (x, y0, y1) => {
  let n = 0;
  for (let y = y0; y < y1; y += 2) {
    const v = await selAt(x, y);
    if (v > 0.03 && v < 0.97) n++;
  }
  return n;
};
const clickDoc = async (x, y, mods = []) => {
  const [px, py] = await docToPage(win, x, y);
  for (const m of mods) await win.keyboard.down(m);
  await win.mouse.click(px, py);
  for (const m of mods) await win.keyboard.up(m);
};
const setNumber = async (label, v) => {
  const inp = win.locator(`.floating .slider:has(.slider-label:text-is("${label}")) input[type=number]`);
  await inp.fill(String(v));
};
/** wacht tot de laatste geschiedenisstap dit label heeft */
/** wacht tot de nieuwste geschiedenisstap dit label heeft én nieuw is (een herhaald label telt pas bij een nieuwe stap) */
let seenStep = null;
const waitLabel = async (label) => {
  await win.waitForFunction(([l, seen]) => {
    const d = window.__yelu.activeDoc();
    const e = d.history.entries[d.history.index];
    return e.label === l && e.time + '|' + d.history.index !== seen && !window.__yelu.ui().dialog && !d.painting;
  }, [label, seenStep], { timeout: 120000 }).catch(() => console.log(`     (wachten op "${label}" duurde te lang)`));
  seenStep = await ev(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].time + '|' + d.history.index; });
};
const waitPreview = () => win.waitForFunction(() => {
  const h = document.querySelector('.floating .hint:last-of-type');
  return h && !/berekend|voorbereid/.test(h.textContent);
}, null, { timeout: 120000 });

await ev((p) => window.__yelu.openFiles([p]), photo);
await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
await waitIdle(win);


const activePath = () => ev(() => { const d = window.__yelu.activeDoc(); const p = d.activePath; return p && JSON.parse(JSON.stringify(p)); });

// ---------- tekenen ----------
await win.keyboard.press('p');
ok((await ev(() => window.__yelu.ui().tool)) === 'pen', 'P kiest de pen');
for (const [x, y] of [[1000, 500], [2000, 500], [2000, 1500], [1000, 1500]]) await clickDoc(x, y);
await clickDoc(1000, 500);
await waitLabel('Pad sluiten');
let p = await activePath();
ok(p && p.subpaths.length === 1 && p.subpaths[0].closed && p.subpaths[0].anchors.length === 4, `gesloten pad met 4 punten (${p && p.subpaths[0].anchors.length})`);
ok(p && p.name === 'Pad 1', 'het pad heet Pad 1');
ok((await ev(() => window.__yelu.activeDoc().history.entries.filter((e) => /Ankerpunt toevoegen|Nieuw pad/.test(e.label)).length)) === 4, 'elk punt is een stap in de geschiedenis');
await shot(win, 'pad-01-rechthoek');

// punt toevoegen op een lijn, en weer weghalen
await clickDoc(1500, 1500);
await waitLabel('Ankerpunt toevoegen');
p = await activePath();
ok(p.subpaths[0].anchors.length === 5 && Math.abs(p.subpaths[0].anchors[3][ 'p'][0] - 1500) < 3, 'klik op een lijn voegt een punt toe');
await clickDoc(1500, 1500);
await waitLabel('Ankerpunt verwijderen');
ok((await activePath()).subpaths[0].anchors.length === 4, 'klik op een punt haalt het weg');

// Ctrl+slepen: punt verplaatsen
await dragDoc(win, [[2000, 500], [2200, 400]], { steps: 6, modifiers: ['Control'] });
await waitLabel('Ankerpunt verplaatsen');
p = await activePath();
const a1 = p.subpaths[0].anchors[1].p;
ok(Math.abs(a1[0] - 2200) < 4 && Math.abs(a1[1] - 400) < 4, `Ctrl+slepen verplaatst het punt (${a1.map(Math.round)})`);

// Alt+klik: hoekpunt wordt vloeiend punt
await clickDoc(2000, 1500, ['Alt']);
await waitLabel('Punt omzetten');
p = await activePath();
const a2 = p.subpaths[0].anchors[2];
ok(Math.hypot(a2.o[0] - a2.p[0], a2.o[1] - a2.p[1]) > 10, 'Alt+klik maakt een vloeiend punt');

// ongedaan maken herstelt de vorm
await win.keyboard.press('Control+z');
await win.waitForFunction(() => { const a = window.__yelu.activeDoc().activePath.subpaths[0].anchors[2]; return a.o[0] === a.p[0] && a.o[1] === a.p[1]; }, null, { timeout: 10000 }).catch(() => {});
p = await activePath();
ok(p.subpaths[0].anchors[2].o[0] === p.subpaths[0].anchors[2].p[0], 'Ctrl+Z maakt de omzetting ongedaan');

// ---------- pad naar selectie ----------
await win.keyboard.press('Control+Enter');
await waitLabel('Pad naar selectie');
ok((await selAt(1500, 1000)) > 0.99 && (await selAt(700, 1000)) < 0.01 && (await selAt(1500, 1600)) < 0.01, 'Ctrl+Enter maakt een selectie van het pad');
await shot(win, 'pad-02-selectie');
await ev(() => window.__yelu.run('select.deselect'));

// ---------- vullen en omlijnen ----------
await win.keyboard.press('Control+Shift+N');
await ev(() => window.__yelu.setUi({ fg: '#ff0000' }));
await ev(() => window.__yelu.run('path.fill'));
await waitLabel('Pad vullen');
const fillPx = await compositePixel(win, 1500, 1000);
const outPx = await compositePixel(win, 700, 1000);
ok(fillPx[0] > 0.99 && fillPx[1] < 0.01 && outPx[0] < 0.99, 'pad vullen kleurt alleen binnen het pad');
await win.keyboard.press('Control+Shift+N');
await ev(() => window.__yelu.setUi({ fg: '#0000ff', brush: { size: 30, hardness: 1, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0.1 } }));
await ev(() => window.__yelu.run('path.stroke'));
await waitLabel('Penseel');
const edge = await compositePixel(win, 1000, 1000);
const mid = await compositePixel(win, 1500, 1000);
ok(edge[2] > 0.99 && edge[0] < 0.01 && mid[0] > 0.99, `pad omlijnen tekent op de rand, niet in het midden (${edge.map((v) => v.toFixed(2))})`);
await shot(win, 'pad-03-vullen-omlijnen');
ok((await ev(() => window.__yelu.activeDoc().history.entries.at(-1).label)) === 'Penseel', 'omlijnen is één stap');

// ---------- vloeiend punt door te slepen ----------
await ev(() => window.__yelu.run('path.new'));
await waitLabel('Nieuw pad');
await dragDoc(win, [[500, 1800], [800, 1700]], { steps: 6 });
await dragDoc(win, [[2500, 1900], [2800, 2000]], { steps: 6 });
await win.keyboard.press('Enter');
p = await activePath();
const s0 = p.subpaths[0].anchors[0];
ok(p.name === 'Pad 2' && p.subpaths[0].anchors.length === 2 && Math.abs(s0.o[0] - 800) < 4 && Math.abs(s0.i[0] - 200) < 4, 'slepen maakt een vloeiend punt met gespiegelde handgrepen');
// handgreep los verslepen met Alt (direct selecteren)
await win.keyboard.press('a');
await win.keyboard.press('a');
ok((await ev(() => window.__yelu.ui().tool)) === 'direct', 'A, A kiest direct selecteren');
await clickDoc(500, 1800);
await dragDoc(win, [[800, 1700], [800, 1500]], { steps: 6, modifiers: ['Alt'] });
await waitLabel('Handgreep verplaatsen');
p = await activePath();
const h0 = p.subpaths[0].anchors[0];
ok(Math.abs(h0.o[1] - 1500) < 4 && Math.abs(h0.i[0] - 200) < 4 && Math.abs(h0.i[1] - 1900) < 4, 'Alt+slepen verplaatst één handgreep los van de andere');
await shot(win, 'pad-04-curve');

// ---------- selectie naar pad ----------
await ev(() => {
  const d = window.__yelu.activeDoc();
  const bg = d.state.layers.find((l) => l.name === 'Achtergrond');
  d.setUiState({ activeLayerId: bg.id, editMask: false });
});
for (let i = 0; i < 4 && (await ev(() => window.__yelu.ui().tool)) !== 'wand'; i++) await win.keyboard.press('w'); // W wisselt tussen de selectiegereedschappen
await clickDoc(2000, 200);
await waitLabel('Toverstaf');
await ev(() => window.__yelu.run('path.fromSelection'));
await win.waitForSelector('.floating[aria-label="Pad maken van selectie"]');
await win.click('.floating[aria-label="Pad maken van selectie"] button.primary');
await waitLabel('Pad maken van selectie');
p = await activePath();
const n = p ? p.subpaths.reduce((s, sp) => s + sp.anchors.length, 0) : 0;
ok(p && p.name === 'Pad 3' && n > 4 && n < 3000, `pad gemaakt van de toverstafselectie (${p?.subpaths.length} delen, ${n} punten)`);
const probes = [[2000, 200], [2000, 1124], [60, 60], [3940, 60], [1200, 700], [3600, 1000]];
const selBefore = [];
for (const [x, y] of probes) selBefore.push(await selAt(x, y));
await ev(() => window.__yelu.run('select.deselect'));
await win.keyboard.press('Control+Enter');
await waitLabel('Pad naar selectie');
const selAfter = [];
for (const [x, y] of probes) selAfter.push(await selAt(x, y));
ok(selAfter.every((v, i) => Math.abs(v - selBefore[i]) < 0.5), `het pad geeft weer dezelfde selectie (${selBefore.map((v) => v.toFixed(1))} -> ${selAfter.map((v) => v.toFixed(1))})`);
await shot(win, 'pad-05-selectie-naar-pad');
ok((await ev(() => window.__yelu.activeDoc().paths.length)) === 3, 'het paneel heeft 3 paden');

// ---------- paden blijven bewaard in het project ----------
const proj = path.join(os.tmpdir(), `yelu-paden-${process.pid}.yelu`);
await ev(async (p) => { await window.__yelu.activeDoc().saveProject(p); }, proj);
await ev(() => window.__yelu.activeDoc().close().then(() => window.__yelu.setUi({ docs: [], activeId: null })));
await ev((p) => window.__yelu.openFiles([p]), proj);
await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
const re = await ev(() => { const d = window.__yelu.activeDoc(); return { n: d.paths.length, names: d.paths.map((p) => p.name), closed: d.paths[0].subpaths[0].closed }; });
ok(re.n === 3 && re.names.join(',') === 'Pad 1,Pad 2,Pad 3' && re.closed, `paden bewaard in het project en heropend (${re.names})`);
fs.rmSync(proj, { force: true });

ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
app.process().kill('SIGKILL');
console.log(failed() ? `${failed()} controle(s) mislukt` : 'Alle controles van de pentool geslaagd.');
process.exit(failed() ? 1 : 0);
