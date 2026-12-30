// End-to-end test fase 9: tekst per woord opmaken, tekstvak met terugloop en tekst op een pad.
// Maakt zelf een testbeeld. Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-tekst9.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, docToPage, tmp } from './e2e-lib.mjs';

const photo = path.join(tmp, 'tekst9.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image
Image.new('RGB', (1200, 800), (60, 70, 90)).save(sys.argv[1])
`, photo]);
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const te = () => ev(() => window.__yelu.ui().textEdit);
const layer = () => ev(() => { const l = window.__yelu.activeDoc().activeLayer; return { text: l.text, bounds: l.smart?.bounds }; });
let seen = 0;
const waitLabel = async (l) => { await win.waitForFunction(([l, n]) => { const d = window.__yelu.activeDoc(); return d.history.index > n && d.history.entries[d.history.index].label === l && !window.__yelu.ui().task; }, [l, seen], { timeout: 60000 }); seen = await ev(() => window.__yelu.activeDoc().history.index); };
const pt = (x, y) => docToPage(win, x, y);
const click = async (x, y) => { const p = await pt(x, y); await win.mouse.click(p[0], p[1]); };
const box = () => win.waitForSelector('.text-box:focus', { timeout: 5000 });
const count = (b, rgb) => ev(async ([b, rgb]) => {
  const d = window.__yelu.activeDoc();
  let n = 0;
  const W = d.state.width, H = d.state.height, all = new Float16Array(await d.compositePixels());
  const px = [];
  for (let y = Math.max(0, b.y); y < Math.min(H, b.y + b.h); y += 4) for (let x = Math.max(0, b.x); x < Math.min(W, b.x + b.w); x += 4) px.push(...all.subarray((Math.floor(y) * W + Math.floor(x)) * 4, (Math.floor(y) * W + Math.floor(x)) * 4 + 4));
  for (let i = 0; i < px.length; i += 4) if (rgb.every((v, k) => Math.abs(px[i + k] - v) < 0.1)) n++;
  return n;
}, [b, rgb]);

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  await ev(() => window.__yelu.setUi({ fg: '#ffffff' }));
  await win.keyboard.press('t');

  // ---------- één woord opmaken ----------
  await click(100, 200);
  await box();
  await win.keyboard.type('Rood woord');
  await win.keyboard.press('Home');
  await win.keyboard.press('Control+Shift+ArrowRight');
  await win.waitForTimeout(200);
  let t = await te();
  ok(t.sel[0] === 0 && t.sel[1] >= 4 && t.sel[1] <= 5, `selectie met het toetsenbord (${t.sel})`);
  await win.locator('.options-bar input[type=color]').fill('#ff0000');
  const size = win.locator('.options-bar label[title^="Grootte"] input');
  await size.fill('160');
  await size.press('Enter');
  t = await te();
  ok(t.info.runs?.[0].s?.color === '#ff0000' && t.info.runs[0].s.size === 160 && t.info.size === 120, `alleen het eerste woord is rood en groter (${JSON.stringify(t.info.runs)})`);
  await shot(win, 'tekst9-01-woord');
  const dom = await ev(() => [...document.querySelectorAll('.text-box span')].map((s) => s.getBoundingClientRect().width));
  await win.locator('.text-box').focus();
  await win.keyboard.press('End');
  await win.keyboard.type('en');
  await win.keyboard.press('Control+z');
  ok((await te()).info.content === 'Rood woorde', 'Ctrl+Z in het tekstvak neemt één teken terug');
  await win.keyboard.press('Control+z');
  await win.keyboard.press('Control+Enter');
  await waitLabel('Tekst toevoegen');
  let L = await layer();
  const zoom = await ev(() => window.__yelu.activeDoc().view.zoom);
  ok(Math.abs(dom.reduce((a, b) => a + b, 0) / zoom - L.bounds.w) < 40, `scherm en laag zijn even breed (${Math.round(dom.reduce((a, b) => a + b, 0) / zoom)} en ${L.bounds.w})`);
  ok((await count(L.bounds, [1, 0, 0])) > 15 && (await count(L.bounds, [1, 1, 1])) > 15, 'rood en wit staan allebei in de laag');
  await shot(win, 'tekst9-02-toegepast');

  // ---------- tekstvak met terugloop ----------
  const a = await pt(100, 330), b = await pt(600, 500);
  await win.mouse.move(a[0], a[1]);
  await win.mouse.down();
  await win.mouse.move(b[0], b[1], { steps: 5 });
  await win.mouse.up();
  await box();
  t = await te();
  ok(Math.abs(t.info.box - 500) < 6, `slepen maakt een tekstvak (${t.info.box} px)`);
  await size.fill('60');
  await size.press('Enter');
  await win.locator('.text-box').focus();
  await win.keyboard.type('Deze zin is veel te lang voor een regel');
  const rows = await win.locator('.text-box > div').count();
  ok(rows >= 2, `de tekst loopt vanzelf terug (${rows} regels)`);
  // wissen over een teruggelopen regel heen
  await win.keyboard.press('Home');
  await win.keyboard.press('Backspace');
  ok((await te()).info.content.length === 38, 'wissen werkt ook op de grens van een regel');
  await win.keyboard.press('Control+z');
  await shot(win, 'tekst9-03-vak');
  await win.keyboard.press('Control+Enter');
  await waitLabel('Tekst toevoegen');
  L = await layer();
  ok(L.bounds.w <= 505 && L.bounds.h > 90, `de laag blijft binnen het vak (${L.bounds.w}×${L.bounds.h})`);

  // ---------- tekst op een pad ----------
  await ev(() => {
    const d = window.__yelu.activeDoc();
    const c = (x, y, dx, dy) => ({ p: [x, y], i: [x - dx, y - dy], o: [x + dx, y + dy] });
    const id = 'boog';
    d.commit({ ...d.history.current, paths: [{ id, name: 'Boog', subpaths: [{ closed: false, anchors: [c(700, 600, 0, -150), c(1100, 600, 0, 150)] }] }], activePathId: id }, 'Pad');
  });
  await click(700, 598);
  await box();
  t = await te();
  ok(!!t.info.path && t.info.path.start < 10, 'klikken op het pad zet de tekst op het pad');
  await win.keyboard.type('Rond de boog');
  await shot(win, 'tekst9-04-pad');
  await win.keyboard.press('Control+Enter');
  await waitLabel('Tekst toevoegen');
  L = await layer();
  ok(L.bounds.y < 480 && L.bounds.h > 60 && L.bounds.w > 150, `de letters volgen de boog (${JSON.stringify(L.bounds)})`);
  await shot(win, 'tekst9-05-klaar');
  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
} catch (e) {
  ok(false, String(e?.stack ?? e).slice(0, 600));
  await shot(win, 'tekst9-fout').catch(() => {});
}
await ev(async () => { for (const d of window.__yelu.ui().docs) await d.close(); window.__yelu.setUi({ docs: [], activeId: null }); }).catch(() => {});
await app.close();
console.log(failed() ? `${failed()} fout(en)` : 'alles in orde');
process.exit(failed() ? 1 : 0);
