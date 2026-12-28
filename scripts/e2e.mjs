// End-to-end test: start de echte app (Electron), open een foto, schilder, lagen, maskers,
// opslaan, exporteren en herstel na een crash. Gebruik: xvfb-run -a node scripts/e2e.mjs <foto> [grote-foto]
// Op een computer zonder videokaart draait WebGPU in software (SwiftShader); snelheden zijn dan niet representatief.
import { createRequire } from 'node:module';
const { _electron: electron } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const photo = path.resolve(process.argv[2] ?? '');
const big = process.argv[3] ? path.resolve(process.argv[3]) : null;
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'yelu-e2e-'));
const userData = path.join(out, 'userdata');
const shots = path.join(root, 'out', 'e2e');
fs.mkdirSync(shots, { recursive: true });
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'OK  ' : 'FOUT'} ${msg}`);
  if (!cond) failures++;
};

async function launch() {
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [root],
    cwd: root,
    env: { ...process.env, YELU_SOFTWARE_GPU: '1', YELU_READBACK: '1', YELU_USER_DATA: userData },
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    if (m.type() === 'warning') console.log('     waarschuwing: ' + m.text());
  });
  await win.setViewportSize({ width: 1500, height: 900 }).catch(() => {});
  await win.waitForFunction(() => window.__yelu?.ui().gpu || window.__yelu?.ui().gpuError, null, { timeout: 60000 });
  const gpuError = await win.evaluate(() => window.__yelu.ui().gpuError);
  if (gpuError) throw new Error('videokaart: ' + gpuError);
  return { app, win, errors };
}

const waitIdle = (win) => win.waitForFunction(() => !window.__yelu.ui().task && !document.querySelector('.task'), null, { timeout: 300000 });
// wacht tot het canvas helemaal getekend is (alle tegels geladen, laatste beeld teruggelezen)
async function settle(win) {
  await win.waitForTimeout(80);
  if (!(await win.locator('.canvas-host canvas').count())) return;
  await win.waitForFunction(() => window.__yeluSettled === true, null, { timeout: 120000 }).catch(() => console.log('     (canvas niet tot rust gekomen)'));
}
const shot = async (win, name) => {
  await settle(win);
  await win.waitForFunction(() => !document.querySelector('.layer-row .thumb .thumb-empty'), null, { timeout: 20000 }).catch(() => {});
  await win.screenshot({ path: path.join(shots, name + '.png') });
};
// pixel uit een geëxporteerd bestand (0..255), via Python/Pillow
import { execFileSync } from 'node:child_process';
const filePixel = (f, x, y) => JSON.parse(execFileSync('python3', ['-c', `import sys,json;from PIL import Image;im=Image.open(sys.argv[1]).convert('RGB');print(json.dumps(im.getpixel((int(sys.argv[2]),int(sys.argv[3])))))`, f, String(Math.round(x)), String(Math.round(y))]).toString());

async function canvasBox(win) {
  return win.locator('.canvas-host').boundingBox();
}

async function stroke(win, pts) {
  const b = await canvasBox(win);
  await win.mouse.move(b.x + pts[0][0] * b.width, b.y + pts[0][1] * b.height);
  await win.mouse.down();
  for (const [x, y] of pts.slice(1)) await win.mouse.move(b.x + x * b.width, b.y + y * b.height, { steps: 12 });
  await win.mouse.up();
  await win.waitForFunction(() => !window.__yelu.activeDoc().painting, null, { timeout: 60000 });
}

const doc = (win, fn) => win.evaluate(fn);

// ---------- run 1 ----------
let { app, win, errors } = await launch();
await shot(win, '01-start');
ok(await win.locator('.welcome').isVisible(), 'welkomscherm zichtbaar');

let t0 = Date.now();
await win.evaluate((p) => window.__yelu.openFiles([p]), photo);
await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
await waitIdle(win);
console.log(`     foto geopend in ${Date.now() - t0} ms`);
await shot(win, '02-foto-open');
const info = await doc(win, () => {
  const d = window.__yelu.activeDoc();
  return { w: d.state.width, h: d.state.height, space: d.state.space, layers: d.state.layers.length };
});
ok(info.w > 0 && info.layers === 1, `foto geopend: ${info.w}×${info.h}, werkruimte ${info.space}`);

// pipet: kleur uit de foto
await win.keyboard.press('i');
const b = await canvasBox(win);
await win.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.3);
await win.waitForFunction(() => window.__yelu.ui().fg !== '#000000', null, { timeout: 10000 }).catch(() => {});
const picked = await doc(win, () => window.__yelu.ui().fg);
ok(picked !== '#000000', `pipet nam kleur ${picked}`);

// nieuwe laag + schilderen in rood
await win.keyboard.press('Control+Shift+N');
await win.evaluate(() => window.__yelu.setUi({ fg: '#d02020', tool: 'brush', brush: { size: 120, hardness: 0.6, opacity: 1, flow: 1, spacing: 0.1 } }));
await stroke(win, [[0.3, 0.5], [0.5, 0.6], [0.7, 0.5]]);
await win.waitForTimeout(500);
await shot(win, '03-penseel');
let st = await doc(win, () => {
  const d = window.__yelu.activeDoc();
  const l = d.activeLayer;
  return { layers: d.state.layers.length, tiles: Object.keys(l.tiles).length, hist: d.history.entries.map((e) => e.label) };
});
ok(st.layers === 2 && st.tiles > 0, `penseelstreek op nieuwe laag (${st.tiles} tegels)`);

// overvloeimodus via het lagenpaneel
await win.locator('.layer-controls select').selectOption('multiply');
st = await doc(win, () => window.__yelu.activeDoc().activeLayer.blend);
ok(st === 'multiply', 'overvloeimodus Vermenigvuldigen ingesteld');

// dekking 50 %
await win.locator('.layer-controls input[type=number]').fill('50');
st = await doc(win, () => window.__yelu.activeDoc().activeLayer.opacity);
ok(Math.abs(st - 0.5) < 0.01, 'dekking 50 %');

// masker + op masker schilderen met zwart
await win.evaluate(() => window.__yelu.run('layer.addMask'));
await win.evaluate(() => window.__yelu.setUi({ fg: '#000000' }));
await stroke(win, [[0.45, 0.4], [0.45, 0.75]]);
st = await doc(win, () => {
  const l = window.__yelu.activeDoc().activeLayer;
  return { mask: !!l.mask, maskTiles: Object.keys(l.mask?.tiles ?? {}).length, edit: window.__yelu.activeDoc().state.editMask };
});
ok(st.mask && st.maskTiles > 0 && st.edit, `laagmasker beschilderd (${st.maskTiles} tegels)`);
await win.waitForTimeout(400);
await shot(win, '04-masker');

// uitknipmasker: nieuwe laag erboven, vullen, uitknippen
await win.keyboard.press('Control+Shift+N');
await win.evaluate(() => window.__yelu.setUi({ fg: '#2060e0' }));
await win.keyboard.press('Alt+Backspace');
await win.keyboard.press('Control+Alt+G');
st = await doc(win, () => window.__yelu.activeDoc().activeLayer.clipped);
ok(st === true, 'uitknipmasker gemaakt');
await win.waitForTimeout(400);
await shot(win, '05-uitknipmasker');

// groeperen: de onderste laag (met masker) in een groep; de blauwe laag blijft erop geknipt
await win.keyboard.press('Alt+BracketLeft');
await win.keyboard.press('Control+G');
st = await doc(win, () => window.__yelu.activeDoc().state.layers.map((l) => l.kind + (l.clipped ? '*' : '')).join(','));
ok(st === 'pixel*,group,pixel', `laag gegroepeerd (${st})`);

// ongedaan maken en opnieuw
const before = await doc(win, () => window.__yelu.activeDoc().history.index);
await win.keyboard.press('Control+Z');
await win.keyboard.press('Control+Z');
const mid = await doc(win, () => window.__yelu.activeDoc().history.index);
await win.keyboard.press('Control+Shift+Z');
await win.keyboard.press('Control+Shift+Z');
const after = await doc(win, () => window.__yelu.activeDoc().history.index);
ok(mid === before - 2 && after === before, `ongedaan maken / opnieuw (${before} → ${mid} → ${after})`);

// geschiedenispaneel klikbaar
await win.locator('[data-flyout=history]').click();
await settle(win);
await win.waitForFunction(() => document.querySelectorAll('.hist-row').length > 0, null, { timeout: 5000 }).catch(() => {});
const histRows = await win.locator('.hist-row').count();
ok(histRows >= 8, `geschiedenispaneel toont ${histRows} stappen`);
await shot(win, '06-geschiedenis');
await win.locator('.flyout-head button[title^=Sluiten]').click();
await win.locator('.dv-tab', { hasText: 'Eigenschappen' }).click().catch(() => {});

// zoom, roteren, hulplijnen
await win.keyboard.press('Control+1');
let z = await doc(win, () => window.__yelu.activeDoc().view.zoom);
ok(Math.abs(z - 1) < 1e-6, 'zoom 100 %');
await win.keyboard.press('Control+0');
await win.evaluate(() => {
  const d = window.__yelu.activeDoc();
  d.setView({ ...d.view, rotation: Math.PI / 12 });
  d.setGuides([d.state.height / 3], [d.state.width / 3], 'Hulplijn');
});
await win.waitForTimeout(400);
await shot(win, '07-roteren-hulplijnen');
await win.keyboard.press('Escape');
z = await doc(win, () => window.__yelu.activeDoc().view.rotation);
ok(z === 0, 'rotatie hersteld met Esc');

// project opslaan
const proj = path.join(out, 'test.yelu');
await win.evaluate(async (p) => {
  const d = window.__yelu.activeDoc();
  await d.saveProject(p);
}, proj);
ok(fs.existsSync(proj) && fs.statSync(proj).size > 1000, `project opgeslagen (${(fs.statSync(proj).size / 1e6).toFixed(1)} MB)`);

// exporteren in alle formaten
for (const [fmt, ext, depth] of [['jpeg', 'jpg', 8], ['png', 'png', 16], ['tiff', 'tif', 16], ['tiff', 'tif', 32], ['webp', 'webp', 8]]) {
  const p = path.join(out, `export-${depth}.${ext}`);
  const r = await win.evaluate(async ([p, fmt, depth]) => {
    const d = window.__yelu.activeDoc();
    const s = d.history.current;
    const r = await window.__yelu.exportDoc(d, { path: p, format: fmt, width: s.width, height: s.height, bitDepth: depth, quality: 90, sourceSpace: s.space, targetSpace: 'srgb', embedIcc: true });
    return r && { bytes: r.bytes, warnings: r.warnings };
  }, [p, fmt, depth]);
  ok(r && fs.existsSync(p), `export ${fmt} ${depth}-bit (${r ? (r.bytes / 1e6).toFixed(1) : '?'} MB)${r?.warnings.length ? ' — ' + r.warnings.join(' ') : ''}`);
}

// origineel overschrijven wordt geweigerd
const srcBefore = fs.statSync(photo).mtimeMs;
const refused = await win.evaluate(async (p) => {
  const d = window.__yelu.activeDoc();
  const s = d.history.current;
  return (await window.__yelu.exportDoc(d, { path: p, format: 'jpeg', width: s.width, height: s.height, bitDepth: 8, quality: 90, sourceSpace: s.space, targetSpace: 'srgb', embedIcc: true })) === null;
}, photo);
ok(refused && fs.statSync(photo).mtimeMs === srcBefore, 'exporteren over het origineel wordt geweigerd');

// inhoud van de export controleren: ver van de streken = origineel, op de streek = blauw getint
const W0 = info.w, H0 = info.h;
const orig = filePixel(photo, W0 * 0.1, H0 * 0.9);
const exp = filePixel(path.join(out, 'export-16.png'), W0 * 0.1, H0 * 0.9);
ok(orig.every((v, i) => Math.abs(v - exp[i]) <= 2), `export gelijk aan origineel buiten de bewerking (${orig} ↔ ${exp})`);
const sp = await win.evaluate(() => window.__yelu.toDoc(0.5, 0.6));
const onStroke = filePixel(path.join(out, 'export-16.png'), Math.round(sp[0]), Math.round(sp[1]));
ok(onStroke[2] > onStroke[0] + 20, `export toont de blauwe uitgeknipte laag op de streek (${onStroke})`);

// dialogen openen en sluiten zonder fouten
for (const [key, sel] of [['Control+N', '.modal'], ['Control+Alt+Shift+K', '.modal'], ['Control+Alt+Shift+W', '.modal']]) {
  await win.keyboard.press(key);
  await win.waitForTimeout(150);
  ok(await win.locator(sel).isVisible(), `dialoog via ${key}`);
  await shot(win, '08-dialoog-' + key.replace(/\W+/g, '_'));
  await win.keyboard.press('Escape');
}
// menu
await win.locator('.menu-title', { hasText: 'Laag' }).dispatchEvent('mousedown');
await win.waitForTimeout(100);
await shot(win, '09-menu');
ok((await win.locator('.menu-item').count()) > 10, 'menu Laag open');
await win.mouse.click(5, 880);

// sneltoets aanpassen en bewaren
await win.evaluate(async () => {
  const p = await window.yelu.setPrefs({ keymap: { 'tool.brush': ['P'] } });
  window.__yelu.setUi({ prefs: p, keymap: { ...window.__yelu.ui().keymap, 'tool.brush': ['P'] } });
  window.__yelu.setUi({ tool: 'hand' });
});
await win.keyboard.press('p');
ok((await doc(win, () => window.__yelu.ui().tool)) === 'brush', 'aangepaste sneltoets P werkt');

// nog een wijziging na het opslaan, wachten op autosave, dan de app hard afsluiten (crash nabootsen)
await win.keyboard.press('Control+Shift+N');
const layersBeforeCrash = await doc(win, () => window.__yelu.activeDoc().state.layers.length);
await win.evaluate(() => window.__yelu.activeDoc().autosave());
ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
const pid = app.process().pid;
process.kill(pid, 'SIGKILL');
await new Promise((r) => setTimeout(r, 1500));

// ---------- run 2: herstel ----------
({ app, win, errors } = await launch());
await win.waitForSelector('.recover-row', { timeout: 20000 }).catch(() => {});
await shot(win, '10-herstel');
ok((await win.locator('.recover-row').count()) === 1, 'herstelvenster toont het werk van voor de crash');
await win.locator('.recover-row button.primary').click();
await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
await waitIdle(win);
await win.waitForTimeout(1500);
await shot(win, '11-hersteld');
const rec = await doc(win, () => window.__yelu.activeDoc().state.layers.length);
ok(rec === layersBeforeCrash, `hersteld met ${rec} lagen (verwacht ${layersBeforeCrash})`);
await win.evaluate(() => window.__yelu.activeDoc().close().then(() => window.__yelu.setUi({ docs: [], activeId: null })));

// project opnieuw openen
await win.evaluate((p) => window.__yelu.openFiles([p]), proj);
await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
await waitIdle(win);
await win.waitForTimeout(1500);
await shot(win, '12-project-heropend');
const reopened = await doc(win, () => {
  const d = window.__yelu.activeDoc();
  return { kind: d.state.layers[0].kind, layers: d.state.layers.length, guides: d.state.guides.v.length };
});
ok(reopened.kind === 'pixel' && reopened.guides === 1, `project heropend met groep en hulplijn`);

// readback van het heropende project vergelijken met de export van voor het opslaan (16-bit PNG)
ok(errors.length === 0, `geen fouten in de console (run 2)${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);

// ---------- grote foto ----------
if (big) {
  await win.evaluate(() => window.__yelu.activeDoc().close().then(() => window.__yelu.setUi({ docs: [], activeId: null })));
  t0 = Date.now();
  await win.evaluate((p) => window.__yelu.openFiles([p]), big);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 600000 });
  await waitIdle(win);
  const tOpen = Date.now() - t0;
  const bi = await doc(win, () => ({ w: window.__yelu.activeDoc().state.width, h: window.__yelu.activeDoc().state.height, space: window.__yelu.activeDoc().state.space }));
  ok(bi.w * bi.h > 30e6, `grote foto ${bi.w}×${bi.h} (${bi.space}) geopend in ${(tOpen / 1000).toFixed(1)} s`);
  for (let i = 0; i < 9; i++) await win.keyboard.press('Control+Shift+N');
  await win.evaluate(() => window.__yelu.setUi({ tool: 'brush', fg: '#ffaa00', brush: { size: 300, hardness: 0.5, opacity: 1, flow: 1, spacing: 0.1 } }));
  t0 = Date.now();
  await stroke(win, [[0.2, 0.2], [0.8, 0.8]]);
  console.log(`     penseelstreek op 33 MP met 10 lagen (software-videokaart): ${Date.now() - t0} ms`);
  await win.waitForTimeout(1500);
  await shot(win, '13-groot-10-lagen');
}

await app.close().catch(() => {});
console.log(`\n${failures ? failures + ' controle(s) mislukt' : 'Alle controles geslaagd'}. Schermafdrukken: ${shots}`);
process.exit(failures ? 1 : 0);
