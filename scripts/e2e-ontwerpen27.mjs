// Test van het paneel Ontwerpen (0.27.0): kiezen, foto's en teksten invullen, aanpassen, ander formaat, eigen ontwerpen.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-ontwerpen27.mjs [maken|eigen|alles]
// Met YELU_MODELS_DIR: node scripts/e2e-ontwerpen27.mjs uitknippen <foto> test een ontwerp met een uitgeknipt onderwerp.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp } from './e2e-lib.mjs';

const part = process.argv[2] ?? 'alles';
const make = (name, a, b) => { const p = path.join(tmp, name); execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
im = Image.new('RGB', (1200, 900), sys.argv[2]); d = ImageDraw.Draw(im)
d.rectangle((600, 0, 1200, 900), fill=sys.argv[3])
im.save(sys.argv[1])`, p, a, b]); return p; };
const blue = make('blauw.png', '#2040c0', '#20c0c0'), green = make('groen.png', '#20a030', '#a0c020');
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const pickFile = (files) => app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }); }, files);
const count = () => ev(() => window.__yelu.ui().docs.length);
const newDoc = async (f) => { const n = await count(); await f(); await win.waitForFunction((n) => window.__yelu.ui().docs.length > n && !window.__yelu.ui().task, n, { timeout: 200000 }); await waitIdle(win); };
const step = async (f) => { await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; }); await f(); await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0 && !window.__yelu.ui().task, null, { timeout: 90000 }); await waitIdle(win); };
const st = () => ev(async () => { const d = window.__yelu.activeDoc(), O = await window.__yelu.templateOps(), s = d.history.current, f = O.openFields(s); return { title: s.title, w: s.width, h: s.height, n: s.layers.length, template: s.template, file: d.filePath, texts: Object.fromEntries(f.texts.map((t) => [t.id, t.text])), photos: f.photos.map((p) => ({ id: p.id, filled: !!p.slot.src, view: p.slot.view })), colors: O.paletteOf(s) }; });
/** gemiddelde kleur (0..1) van een klein vlak, op plaats 0..1 */
const at = (x, y) => ev(async ([x, y]) => { const d = window.__yelu.activeDoc(), s = d.history.current, { fromHalf } = await window.__yelu.half(), px = new Uint16Array(await d.compositePixels(undefined, undefined, { x: Math.round(x * s.width), y: Math.round(y * s.height), w: 4, h: 4 })), o = [0, 0, 0]; for (let i = 0; i < 64; i += 4) for (let k = 0; k < 3; k++) o[k] += fromHalf(px[i + k]) / 16; return o; }, [x, y]);
const panel = async () => { if (!(await win.locator('.tpl-panel').count())) await win.locator('[data-flyout=templates]').click(); await win.waitForSelector('.tpl-panel'); };
const choose = async (id) => { await panel(); if (await win.locator('[data-tab=new]').count()) await win.locator('[data-tab=new]').click(); if (await win.locator('.tpl-head button').count()) await win.locator('.tpl-head button').click(); await win.locator(`[data-template=${id}]`).click(); };

const making = async () => {
  await win.locator('.welcome button', { hasText: 'Ontwerp kiezen' }).click();
  await win.waitForSelector('.tpl-panel');
  ok((await win.locator('.tpl-cells button').count()) === 55, 'alle 55 ontwerpen staan in het paneel, ook zonder open document');
  await win.locator('[data-cat=story]').click();
  const stories = await win.locator('.tpl-cells button').count();
  ok(stories > 0 && stories < 55, `soort Story toont er ${stories}`);
  await win.locator('[data-cat=all]').click();
  await win.locator('.tpl-cells button').last().scrollIntoViewIfNeeded();
  await win.waitForTimeout(500);
  const broken = await ev(async () => { const T = (await window.__yelu.templates()).TEMPLATES, bad = []; for (const t of T) { const r = await new Promise((res) => { const i = new Image(); i.onload = () => res(true); i.onerror = () => res(false); i.src = `./ontwerpen/${t.id}.webp`; }); if (!r) bad.push(t.id); } return bad; });
  ok(!broken.length, `elk ontwerp heeft een voorbeeld ${broken.join()}`);
  await win.locator('.tpl-cells button').first().scrollIntoViewIfNeeded();
  await shot(win, 'ontwerpen27-lijst');
  await choose('te-koop');
  await pickFile([blue]);
  await win.locator('.tpl-photo button', { hasText: 'Foto kiezen' }).click();
  await win.waitForSelector('text=blauw.png');
  await win.locator('.tpl-text textarea').first().fill('NIEUW');
  await shot(win, 'ontwerpen27-invullen');
  await newDoc(() => win.locator('.tpl-make').click());
  let s = await st();
  ok(s.w === 1080 && s.h === 1350 && s.template.id === 'te-koop' && s.template.format === 'post', 'nieuw document van 1080 × 1350');
  ok(Object.values(s.texts).includes('NIEUW'), 'de ingevulde tekst staat erin');
  const [l, r] = [await at(0.1, 0.5), await at(0.9, 0.5)];
  ok(s.photos[0].filled && l[2] > 0.6 && l[1] < 0.4 && r[1] > 0.6, 'de gekozen foto staat in het kader');
  ok((await win.locator('[data-tab=doc]').getAttribute('aria-selected')) === 'true', 'het paneel springt naar Dit document');
  await shot(win, 'ontwerpen27-gemaakt');
  // tekst: alle letters binnen de breedte
  const id = Object.keys(s.texts).find((k) => s.texts[k] === 'NIEUW');
  const width = () => ev((id) => { const b = window.__yelu.activeDoc().history.current.layers.find((x) => x.slot?.id === id).smart.bounds; return b.w; }, id);
  await step(() => win.locator(`.tpl-text textarea[data-text=${id}]`).fill('EEN VEEL LANGERE TITEL'));
  s = await st();
  ok(s.texts[id] === 'EEN VEEL LANGERE TITEL' && (await width()) <= 1080, 'een langere titel wordt kleiner gezet');
  // foto verschuiven en vervangen
  const h = win.locator('.tpl-edit .slider', { hasText: 'Horizontaal' }).locator('input[type=range]');
  await step(async () => { await h.focus(); await h.press('Home'); });
  s = await st();
  const left = await at(0.6, 0.5);
  ok(s.photos[0].view.fx === 0 && left[2] > 0.6 && left[1] < 0.4, 'de foto schuift in haar kader');
  await pickFile([green]);
  await step(() => win.locator('.tpl-edit button', { hasText: 'Foto kiezen' }).click());
  const g = await at(0.1, 0.5);
  ok(g[1] > g[2] * 1.5, 'een andere foto in hetzelfde kader');
  // kleur
  const c = s.colors[0], input = win.locator('.tpl-colors input').first();
  await step(() => input.fill('#123456'));
  s = await st();
  ok(s.colors.includes('#123456') && !s.colors.includes(c) && s.template.colors[c] === '#123456', `kleur ${c} overal gewijzigd`);
  await ev(() => window.__yelu.run('edit.undo'));
  await waitIdle(win);
  ok((await st()).colors.includes(c), 'kleur ongedaan gemaakt in één stap');
  await ev(() => window.__yelu.run('edit.redo'));
  await waitIdle(win);
  // ander formaat
  await newDoc(() => win.locator('.tpl-fill [data-format=story]').click());
  s = await st();
  const q = await at(0.1, 0.5);
  ok(s.w === 1080 && s.h === 1920 && s.texts[id] === 'EEN VEEL LANGERE TITEL' && s.colors.includes('#123456') && q[1] > q[2] * 1.5, 'als story: zelfde foto, tekst en kleur');
  await shot(win, 'ontwerpen27-story');
};

const own = async () => {
  await choose('ruit');
  await newDoc(() => win.locator('.tpl-make').click());
  let s = await st();
  ok(!s.photos[0].filled, 'zonder foto: een leeg kader');
  await pickFile([blue]);
  await step(() => win.locator('.tpl-edit button', { hasText: 'Foto kiezen' }).click());
  // naar een ander document: de hele foto gaat mee
  const carried = await ev(async () => { const Y = window.__yelu, d = Y.activeDoc(), l = d.history.current.layers.find((x) => x.slot?.kind === 'photo'); return [l.id, Object.values(l.slot.src.tiles)[0]]; });
  ok(!!carried[1], 'de hele foto zit bij de laag');
  // bewaren en heropenen als project
  const file = path.join(tmp, 'ruit.yelu');
  await ev((f) => window.__yelu.activeDoc().saveProject(f), file);
  ok(fs.statSync(file).size > 1000, 'project bewaard');
  // eigen ontwerp
  await win.locator('.tpl-fill .design-word input').fill('Mijn ruit');
  await win.locator('.tpl-fill .design-word button').click();
  await win.waitForFunction(() => window.__yelu.ui().templates.length === 1 && !window.__yelu.ui().task, null, { timeout: 60000 });
  ok((await st()).file === file, 'het document zelf blijft bij zijn eigen bestand');
  await app.close();
  ({ app, win, errors } = await launch());
  await panel();
  await win.locator('[data-cat=own]').click();
  ok((await win.locator('.tpl-own').count()) === 1, 'na herstart staat het eigen ontwerp er nog');
  await shot(win, 'ontwerpen27-eigen');
  await newDoc(() => win.locator('.tpl-own button').first().click());
  s = await st();
  ok(s.title === 'Mijn ruit' && s.file === null && s.photos[0].filled, 'opent als nieuw document, met de foto');
  await pickFile([green]);
  await step(() => win.locator('.tpl-edit button', { hasText: 'Foto kiezen' }).click());
  const g = await at(0.5, 0.5);
  ok(g[1] > g[2] * 1.5, 'foto vervangen in het eigen ontwerp');
  await newDoc(() => ev((f) => void window.__yelu.openFiles([f]), file));
  const b = await at(0.4, 0.5);
  s = await st();
  ok(s.photos[0].filled && b[2] > b[1], 'het bewaarde project heeft nog zijn eigen foto');
  const h = win.locator('.tpl-edit .slider', { hasText: 'Zoom' }).locator('input[type=range]');
  await step(async () => { await h.focus(); await h.press('End'); });
  ok((await st()).photos[0].view.zoom === 4, 'na heropenen kan de foto nog verschuiven en vergroten');
  // een gewone foto vervangbaar maken
  await newDoc(() => ev((f) => void window.__yelu.openFiles([f]), blue));
  await panel();
  await win.locator('[data-tab=doc]').click();
  await step(() => win.locator('button', { hasText: 'vervangbaar maken' }).click());
  s = await st();
  const p = await at(0.1, 0.5);
  ok(s.photos.length === 1 && s.photos[0].filled && p[2] > 0.6, 'een gewone foto is vervangbaar en ziet er hetzelfde uit');
  await win.locator('[data-tab=new]').click();
  if (await win.locator('.tpl-head button').count()) await win.locator('.tpl-head button').click();
  await win.locator('[data-cat=own]').click();
  await win.locator('.tpl-own .icon-btn').click();
  await win.locator('button', { hasText: 'Ontwerp verwijderen' }).click();
  await win.waitForFunction(() => !window.__yelu.ui().templates.length);
  const dir = path.join(tmp, 'userdata', 'bibliotheek', 'ontwerpen');
  await win.waitForTimeout(500);
  ok(!fs.readdirSync(dir).length, 'verwijderd uit de lijst en van de schijf');
};

const cutting = async () => {
  await choose('chroom');
  await pickFile([path.resolve(process.argv[3])]);
  await win.locator('.tpl-photo button', { hasText: 'Foto kiezen' }).click();
  await win.locator('.tpl-formats [data-format=square]').click();
  await newDoc(() => win.locator('.tpl-make').click());
  const holes = await ev(async () => { const d = window.__yelu.activeDoc(), l = d.history.current.layers.find((x) => x.slot?.cut), { fromHalf } = await window.__yelu.half(), px = new Uint16Array(await d.compositePixels()); return { src: [l.slot.src.w, l.slot.src.h], n: px.length, a: fromHalf(px[3]) }; });
  ok(holes.src[0] > 50, `onderwerp uitgeknipt op ${holes.src.join(' × ')}`);
  await shot(win, 'ontwerpen27-uitgeknipt');
};

try {
  if (part === 'uitknippen') await cutting();
  if (part === 'maken' || part === 'alles') await making();
  if (part === 'eigen' || part === 'alles') await own();
  ok(!errors.length, `geen fouten in de console ${errors.slice(0, 3).join(' | ')}`);
} catch (e) {
  ok(false, String(e).slice(0, 700));
  await win.screenshot({ path: path.join('out', 'e2e', 'ontwerpen27-fout.png') }).catch(() => {});
}
console.log(failed() ? `${failed()} fout(en)` : 'Alles geslaagd');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
