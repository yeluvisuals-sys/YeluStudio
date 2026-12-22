// End-to-end test fase 4: tekstgereedschap (horizontaal en verticaal), bewerken, opmaak, transformeren.
// Maakt zelf een testbeeld. Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-text4.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, docToPage, tmp } from './e2e-lib.mjs';

const photo = path.join(tmp, 'text.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
im = Image.new('RGB', (1200, 800), (60, 70, 90))
ImageDraw.Draw(im).rectangle((900, 500, 1100, 700), fill=(200, 200, 200))
im.save(sys.argv[1])
`, photo]);

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const lastLabel = () => ev(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label; });
const hist = () => ev(() => window.__yelu.activeDoc().history.index);
const waitLabel = (l) => win.waitForFunction((l) => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label === l && !window.__yelu.ui().task; }, l, { timeout: 120000 });
const waitStep = (i) => win.waitForFunction((i) => window.__yelu.activeDoc().history.index > i && !window.__yelu.ui().task, i, { timeout: 120000 });
const layer = () => ev(() => { const l = window.__yelu.activeDoc().activeLayer; return { name: l.name, text: l.text ?? null, bounds: l.smart?.bounds ?? null, transform: l.smart?.transform ?? null, smart: !!l.smart, n: Object.keys(l.tiles).length }; });
const clickDoc = async (x, y) => { const p = await docToPage(win, x, y); await win.mouse.click(p[0], p[1]); };
/** hoeveel punten in een raster over het gebied (bijna) de gegeven kleur hebben */
const countColor = (b, rgb) => ev(async ([b, rgb]) => {
  const d = window.__yelu.activeDoc();
  // het hele vak in één keer teruglezen: pixel per pixel is erg traag op een software-videokaart
  const R = { x: Math.max(0, Math.floor(b.x)), y: Math.max(0, Math.floor(b.y)) };
  R.w = Math.min(d.state.width, Math.ceil(b.x + b.w)) - R.x;
  R.h = Math.min(d.state.height, Math.ceil(b.y + b.h)) - R.y;
  const px = new Uint16Array(await d.compositePixels(undefined, undefined, R));
  const f = (v) => { const e = (v >> 10) & 31, m = v & 1023; return (v >> 15 ? -1 : 1) * (e ? (1 + m / 1024) * 2 ** (e - 15) : (m / 1024) * 2 ** -14); };
  let n = 0;
  for (let y = 0; y < R.h; y += Math.max(1, R.h / 24)) for (let x = 0; x < R.w; x += Math.max(1, R.w / 24)) {
    const o = (Math.floor(y) * R.w + Math.floor(x)) * 4;
    if ([0, 1, 2].every((c) => Math.abs(f(px[o + c]) - rgb[c]) < 0.08)) n++;
  }
  return n;
}, [b, rgb]);

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  await ev(() => window.__yelu.setUi({ fg: '#ff0000' }));

  // ---------- T kiest het tekstgereedschap ----------
  await win.keyboard.press('t');
  ok((await ev(() => window.__yelu.ui().tool)) === 'text', 'T kiest horizontale tekst');

  // ---------- nieuwe tekst ----------
  await clickDoc(100, 300);
  await win.waitForSelector('.text-box:focus', { timeout: 5000 });
  await win.keyboard.type('Hallo');
  await win.keyboard.press('Enter');
  await win.keyboard.type('Yelu');
  await shot(win, 'text4-01-typen');
  await win.keyboard.press('Control+Enter');
  await waitLabel('Tekst toevoegen');
  let L = await layer();
  ok(L.text && L.text.content === 'Hallo\nYelu' && L.smart, `tekstlaag gemaakt (${JSON.stringify(L.text?.content)})`);
  ok(L.name === 'Hallo', `laagnaam is de eerste regel (${L.name})`);
  ok(L.bounds && L.bounds.x >= 95 && L.bounds.x < 130 && L.bounds.y < 300 && L.bounds.h > 200, `tekst staat bij het klikpunt over twee regels (${JSON.stringify(L.bounds)})`);
  ok((await countColor(L.bounds, [1, 0, 0])) > 20, 'de tekst is rood (voorgrondkleur)');
  ok(await win.locator('.badge.smart:has-text("T")').count() === 1, 'het lagenpaneel toont T');
  ok(await win.locator('.text-box').count() === 0, 'het tekstvak is weg na toepassen');
  await shot(win, 'text4-02-toegepast');

  // ---------- bestaande tekst bewerken ----------
  await clickDoc(L.bounds.x + 20, L.bounds.y + 40);
  await win.waitForSelector('.text-box:focus', { timeout: 5000 });
  ok((await ev(() => window.__yelu.ui().textEdit.info.content)) === 'Hallo\nYelu', 'klikken op tekst opent ze om te bewerken');
  ok(await ev(() => !!window.__yelu.activeDoc().previewLayers), 'de laag zelf is verborgen tijdens het bewerken');
  await win.keyboard.press('End');
  await win.keyboard.type(' Studio');
  await win.keyboard.press('Control+Enter');
  await waitLabel('Tekst bewerken');
  const L2 = await layer();
  ok(L2.text.content === 'Hallo\nYelu Studio' && L2.bounds.w > L.bounds.w, `tekst gewijzigd en breder (${L2.bounds.w} > ${L.bounds.w})`);
  ok(await ev(() => !window.__yelu.activeDoc().previewLayers), 'de laag is weer zichtbaar');

  // ---------- opmaak via de optiebalk ----------
  const size = win.locator('.options-bar label[title^="Grootte"] input');
  await size.fill('200');
  await size.press('Enter');
  await waitLabel('Tekstopmaak');
  const L3 = await layer();
  ok(L3.text.size === 200 && L3.bounds.h > L2.bounds.h * 1.4, `grootte 200 px maakt de tekst groter (${L3.bounds.h} vs ${L2.bounds.h})`);
  let hi = await hist();
  await win.locator('.options-bar button[title^="Vet"]').click();
  await waitStep(hi);
  ok((await layer()).text.bold, 'vet aan');
  hi = await hist();
  await win.locator('.options-bar button[title^="Centreren"]').click();
  await waitStep(hi);
  ok((await layer()).text.align === 'center', 'centreren');

  // ---------- transformeren, daarna tekst bewerken: transformatie blijft ----------
  const idx = await hist();
  await win.keyboard.press('Control+t');
  await win.waitForFunction(() => !!window.__yelu.ui().xform && !window.__yelu.ui().task, null, { timeout: 60000 });
  const hf = win.locator('.options-bar label[title^="Hoek"] input');
  await hf.fill('20');
  await hf.press('Enter');
  await win.locator('.options-bar button:has-text("Toepassen")').click();
  await win.waitForFunction((i) => window.__yelu.activeDoc().history.index > i && !window.__yelu.ui().task, idx, { timeout: 120000 });
  ok(!!(await layer()).transform, 'tekst gedraaid met Ctrl+T');
  await win.keyboard.press('t'); // T wisselt naar verticaal, nog eens T terug
  await win.keyboard.press('t');
  ok((await ev(() => window.__yelu.ui().tool)) === 'text', 'T wisselt binnen de tekstgroep');
  const L4 = await layer();
  await clickDoc(L4.bounds.x + L4.bounds.w / 2, L4.bounds.y + L4.bounds.h / 2);
  await win.waitForSelector('.text-box:focus', { timeout: 5000 });
  await win.keyboard.press('Control+End');
  await win.keyboard.type('!');
  await win.keyboard.press('Control+Enter');
  await waitLabel('Tekst bewerken');
  const L5 = await layer();
  ok(L5.text.content.endsWith('!') && L5.transform && 'quad' in L5.transform, 'na bewerken blijft de tekst gedraaid');
  await shot(win, 'text4-03-gedraaid');

  // ---------- verticale tekst ----------
  await win.keyboard.press('t');
  ok((await ev(() => window.__yelu.ui().tool)) === 'vtext', 'T nogmaals: verticale tekst');
  await clickDoc(1000, 60);
  await win.waitForSelector('.text-box:focus', { timeout: 5000 });
  await win.keyboard.type('ABC');
  await win.keyboard.press('Control+Enter');
  await waitLabel('Tekst toevoegen');
  const V = await layer();
  ok(V.text.vertical && V.bounds.h > V.bounds.w * 2, `verticale tekst staat onder elkaar (${V.bounds.w}×${V.bounds.h})`);
  ok(Math.abs(V.bounds.x + V.bounds.w / 2 - 1000) < 40 && V.bounds.y >= 55, 'verticale tekst begint bij het klikpunt');
  await shot(win, 'text4-04-verticaal');

  // ---------- Esc annuleert, lege tekst maakt niets ----------
  const h0 = await hist();
  await clickDoc(300, 650);
  await win.waitForSelector('.text-box:focus', { timeout: 5000 });
  await win.keyboard.type('weg');
  await win.keyboard.press('Escape');
  await win.waitForTimeout(300);
  ok((await hist()) === h0 && (await win.locator('.text-box').count()) === 0, 'Esc annuleert zonder laag');
  await clickDoc(300, 650);
  await win.waitForSelector('.text-box:focus', { timeout: 5000 });
  await clickDoc(500, 650); // ergens anders klikken past toe; leeg = niets
  await win.waitForTimeout(500);
  ok((await hist()) === h0, 'lege tekst maakt geen laag');
  await win.keyboard.press('Escape');

  // ---------- ongedaan maken en rasteren ----------
  await win.keyboard.press('Control+z');
  await waitIdle(win);
  ok((await lastLabel()) === 'Tekst bewerken', 'ongedaan maken haalt de verticale tekst weg');
  await ev(() => window.__yelu.run('layer.rasterize'));
  await waitLabel('Tekst rasteren');
  const R = await layer();
  ok(!R.text && !R.smart && R.n > 0, 'tekst rasteren maakt er een gewone laag van');

  // ---------- bewaren en heropenen ----------
  await win.keyboard.press('Control+z'); // rasteren ongedaan: de tekstlaag is terug
  await waitIdle(win);
  const proj = path.join(tmp, `text-${process.pid}.yelu`);
  await ev(async (p) => { await window.__yelu.activeDoc().saveProject(p); }, proj);
  await ev(() => window.__yelu.activeDoc().close().then(() => window.__yelu.setUi({ docs: [], activeId: null })));
  await ev((p) => window.__yelu.openFiles([p]), proj);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const reT = await ev(() => window.__yelu.activeDoc().state.layers.filter((l) => l.text).map((l) => ({ c: l.text.content, smart: !!l.smart, q: !!(l.smart?.transform && 'quad' in l.smart.transform) })));
  ok(reT.length > 0 && reT.every((l) => l.smart && l.q), `na heropenen blijft de gedraaide tekstlaag bewerkbare tekst (${JSON.stringify(reT)})`);

  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'text4-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
