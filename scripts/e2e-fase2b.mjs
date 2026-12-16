// End-to-end test fase 2, deel 2: toverstaf, selectie wijzigen, rand verfijnen, kleurbereik.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-fase2b.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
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
const waitLabel = (label) => win.waitForFunction((l) => {
  const d = window.__yelu.activeDoc();
  return d.history.entries[d.history.index].label === l && !window.__yelu.ui().dialog;
}, label, { timeout: 120000 }).catch(() => {});
const waitPreview = () => win.waitForFunction(() => {
  const h = document.querySelector('.floating .hint:last-of-type');
  return h && !/berekend|voorbereid/.test(h.textContent);
}, null, { timeout: 120000 });

await ev((p) => window.__yelu.openFiles([p]), photo);
await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
await waitIdle(win);

// ---------- toverstaf ----------
await win.keyboard.press('w');
ok((await ev(() => window.__yelu.ui().tool)) === 'wand', 'W kiest de toverstaf');
let t = Date.now();
await clickDoc(2000, 200);
await win.waitForFunction(() => window.__yelu.activeDoc().history.entries.at(-1).label === 'Toverstaf', null, { timeout: 120000 });
await waitIdle(win);
console.log(`     toverstaf (eerste klik, met ophalen pixels): ${Date.now() - t} ms`);
ok((await selAt(2000, 200)) > 0.99, 'toverstaf selecteert de lucht');
ok((await selAt(2000, 1124)) < 0.01, 'toverstaf laat de donkere bomen weg');
await shot(win, 'f2b-01-toverstaf');
t = Date.now();
await clickDoc(2000, 1124, ['Shift']);
await win.waitForFunction(() => window.__yelu.activeDoc().history.entries.filter((e) => e.label === 'Toverstaf').length === 2, null, { timeout: 120000 });
await waitIdle(win);
console.log(`     toverstaf (tweede klik): ${Date.now() - t} ms`);
ok((await selAt(2000, 1124)) > 0.99 && (await selAt(2000, 200)) > 0.99, 'Shift+klik voegt toe aan de selectie');
await win.keyboard.press('Control+z');

// ---------- doezelen ----------
await win.keyboard.press('Shift+F6');
await win.waitForSelector('.floating');
ok((await ev(() => window.__yelu.ui().dialog)) === 'selModify', 'Shift+F6 opent Doezelen');
await setNumber('Straal', 20);
await waitPreview();
await win.locator('.floating button.primary').click();
await waitLabel('Selectie doezelen');
ok((await last()) === 'Selectie doezelen', 'doezelen vastgelegd in de geschiedenis');
const soft = await softCount(2000, 700, 1000);
ok(soft >= 10, `zachte overgang na doezelen (${soft} tussenwaarden)`);
await shot(win, 'f2b-02-gedoezeld');
await win.keyboard.press('Control+z');

// ---------- uitbreiden, inkrimpen, rand, vloeiend ----------
for (const [id, label] of [['select.expand', 'Selectie uitbreiden'], ['select.contract', 'Selectie inkrimpen'], ['select.border', 'Selectie rand'], ['select.smooth', 'Selectie vloeiend maken']]) {
  await ev((id) => window.__yelu.run(id), id);
  await win.waitForSelector('.floating');
  await waitPreview();
  await win.locator('.floating button.primary').click();
  await waitLabel(label);
  ok((await last()) === label, `${label} werkt`);
  if (id === 'select.border') ok((await selAt(2000, 200)) < 0.01, 'rand: midden van de lucht valt weg');
  await win.keyboard.press('Control+z');
}
// annuleren laat de selectie ongemoeid
const histLen = await ev(() => window.__yelu.activeDoc().history.entries.length);
await ev(() => window.__yelu.run('select.expand'));
await win.waitForSelector('.floating');
await waitPreview();
await win.keyboard.press('Escape');
ok((await ev(() => window.__yelu.activeDoc().history.entries.length)) === histLen && (await ev(() => !window.__yelu.ui().dialog)), 'Esc annuleert zonder wijziging');

// ---------- rand verfijnen ----------
t = Date.now();
await win.keyboard.press('Control+Alt+r');
await win.waitForSelector('.floating button.primary:not([disabled])', { timeout: 120000 });
await waitPreview();
console.log(`     rand verfijnen openen + eerste voorvertoning: ${Date.now() - t} ms`);
ok(await ev(() => window.__yelu.activeDoc().selectionView), 'rand verfijnen toont de selectie zwart-wit');
await setNumber('Straal', 30);
await waitPreview();
await shot(win, 'f2b-03-rand-verfijnen');
await win.locator('.floating button.primary').click();
await waitLabel('Rand verfijnen');
ok((await last()) === 'Rand verfijnen', 'rand verfijnen vastgelegd');
ok(!(await ev(() => window.__yelu.activeDoc().selectionView)), 'na toepassen weer de foto');
ok((await selAt(2000, 200)) > 0.99 && (await selAt(2000, 1124)) < 0.05, 'verfijnde selectie: lucht in, bomen uit');

// ---------- kleurbereik ----------
await win.keyboard.press('Control+d');
await ev(() => window.__yelu.run('select.colorRange'));
await win.waitForFunction(() => !!window.__yelu.ui().pickHandler, null, { timeout: 120000 });
await clickDoc(2000, 1124);
await waitPreview();
await win.waitForFunction(() => !!window.__yelu.activeDoc().state.selection, null, { timeout: 60000 });
await shot(win, 'f2b-04-kleurbereik');
await win.locator('.floating button.primary').click();
await waitLabel('Kleurbereik');
ok((await last()) === 'Kleurbereik', 'kleurbereik vastgelegd');
ok((await selAt(2000, 1124)) > 0.9, 'kleurbereik selecteert de aangeklikte kleur');
ok((await selAt(2000, 200)) < 0.01, 'kleurbereik laat de lucht weg');
ok(!(await ev(() => window.__yelu.ui().pickHandler)), 'na toepassen klikt het beeld weer normaal');

// ---------- verloop ----------
await win.keyboard.press('Control+d');
await win.keyboard.press('Control+Shift+N');
await win.keyboard.press('g');
ok((await ev(() => window.__yelu.ui().tool)) === 'gradient', 'G kiest het verloop');
await ev(() => window.__yelu.setUi({ gradient: { ...window.__yelu.ui().gradient, colors: 'bw', type: 'linear', dither: false } }));
await dragDoc(win, [[0, 1000], [4000, 1000]], { steps: 5 });
await waitLabel('Verloop');
ok((await last()) === 'Verloop', 'verloop vastgelegd');
const g1 = await compositePixel(win, 1000, 500), g2 = await compositePixel(win, 3000, 500);
ok(Math.abs(g1[0] - 0.25) < 0.01 && Math.abs(g2[0] - 0.75) < 0.01 && g1[3] === 1, `lineair zwart-wit verloop (${g1[0].toFixed(3)}, ${g2[0].toFixed(3)})`);
await shot(win, 'f2b-05-verloop');
// op een masker, binnen een selectie
await ev(() => window.__yelu.run('layer.addMask'));
await win.keyboard.press('m');
await dragDoc(win, [[0, 0], [2000, 2250]]);
await waitIdle(win);
await ev(() => window.__yelu.setUi({ tool: 'gradient' }));
await dragDoc(win, [[0, 0], [2000, 0]], { steps: 3 });
await waitLabel('Verloop op masker');
ok((await last()) === 'Verloop op masker', 'verloop op laagmasker binnen een selectie');
await win.keyboard.press('Control+d');

// ---------- emmer ----------
await win.keyboard.press('Control+Shift+N');
await win.keyboard.press('b');
await win.keyboard.press('g');
await win.keyboard.press('g');
ok((await ev(() => window.__yelu.ui().tool)) === 'bucket', 'nogmaals G kiest de emmer');
await ev(() => window.__yelu.setUi({ fg: '#ff0000', bucket: { ...window.__yelu.ui().bucket, allLayers: false } }));
// lege laag, aaneengesloten: alles transparant -> hele laag rood
await clickDoc(100, 100);
await waitLabel('Emmer');
const b1 = await compositePixel(win, 3000, 2000);
ok((await last()) === 'Emmer' && b1[0] > 0.99 && b1[1] < 0.01, 'emmer vult een lege laag');
await shot(win, 'f2b-06-emmer');

// ---------- vloeiing ----------
await win.keyboard.press('Control+Shift+N');
await ev(() => window.__yelu.setUi({ fg: '#00ff00', tool: 'brush', brush: { size: 80, hardness: 1, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0.6 } }));
await dragDoc(win, [[500, 1500], [1500, 1500], [2500, 1520]], { steps: 30 });
await win.waitForFunction(() => !window.__yelu.activeDoc().painting, null, { timeout: 60000 });
const s1 = await compositePixel(win, 2490, 1520);
ok(s1[1] > 0.99 && s1[0] < 0.01, 'met vloeiing loopt de streek door tot het loslaatpunt');

ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
app.process().kill('SIGKILL');
console.log(failed() ? `${failed()} controle(s) mislukt` : 'Alle controles van fase 2 (deel 2) geslaagd.');
process.exit(failed() ? 1 : 0);
