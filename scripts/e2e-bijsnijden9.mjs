// End-to-end test fase 9: bijsnijden en rechtzetten met alle soorten lagen, ongedaan maken, acties.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-bijsnijden9.mjs [portret.jpg]
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp, compositePixel } from './e2e-lib.mjs';

const f = path.join(tmp, 'scheef.png');
// 1200×800: donker onder en lucht boven met een horizon die 3° met de klok mee gekanteld is, plus twee palen
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
im=Image.new('RGB',(2000,1600),(120,170,220)); d=ImageDraw.Draw(im)
d.rectangle([0,900,2000,1600],fill=(60,80,50)); d.rectangle([600,500,640,900],fill=(150,60,40)); d.rectangle([1300,450,1340,900],fill=(150,60,40)); d.rectangle([800,700,1100,900],fill=(230,230,220))
im=im.rotate(-3,resample=Image.BICUBIC).crop((400,400,1600,1200)); im.save(sys.argv[1])`, f]);
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const st = () => ev(() => { const s = window.__yelu.activeDoc().state; return { w: s.width, h: s.height, n: s.layers.length, g: s.guides, t: s.layers.find((l) => l.text)?.text, tr: s.layers.find((l) => l.text)?.smart.transform }; });
const step = async (fn, arg) => {
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  await fn(arg);
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 60000 });
  await waitIdle(win);
};
const CD = '.crop-dialog';
const open = async () => { await win.keyboard.press('c'); await win.waitForSelector(`${CD} .crop-canvas`); };
const near = (a, b, t = 0.03) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) < t);
try {
  await ev((p) => window.__yelu.openFiles([p]), f);
  await waitIdle(win);
  // aanpassingslaag met half masker + hulplijn
  await ev(() => window.__yelu.activeDoc().setGuides([400], [300], 'Hulplijn'));
  const p0 = await compositePixel(win, 500, 420);
  await open();
  await shot(win, 'bijsnijden9-start');
  const box = await win.locator(`${CD} .crop-canvas`).boundingBox();
  const at = (x, y) => [box.x + box.width * (0.5 + (x / 1200 - 0.5) / 1.06), box.y + box.height * (0.5 + (y / 800 - 0.5) / 1.06)];
  await win.locator(`${CD} select`).selectOption('free');
  const drag = async (a, b) => { await win.mouse.move(...at(...a)); await win.mouse.down(); await win.mouse.move(...at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)); await win.mouse.move(...at(...b)); await win.mouse.up(); };
  await drag([0, 0], [200, 100]);
  await drag([1200, 800], [1000, 700]);
  await step(() => win.locator(`${CD} .primary`).click());
  let s = await st();
  ok(Math.abs(s.w - 800) < 6 && Math.abs(s.h - 600) < 6, `vrij bijgesneden: ${s.w} × ${s.h}`);
  ok(Math.abs(s.g.h[0] - 300) < 4 && Math.abs(s.g.v[0] - 100) < 4, 'hulplijnen schuiven mee');
  const gx = 300 - s.g.v[0], gy = 400 - s.g.h[0];
  ok(near(await compositePixel(win, 500 - gx, 420 - gy), p0, 0.004), 'pixel precies op zijn plaats');
  await step(() => ev(() => window.__yelu.activeDoc().undo()));
  s = await st();
  ok(s.w === 1200 && s.h === 800, 'ongedaan maken geeft het oude formaat terug');
  // automatisch rechtzetten in het venster
  await open();
  await win.locator(`${CD} button`, { hasText: 'Alleen rechtzetten' }).click();
  await win.waitForFunction(() => Number(document.querySelector('.crop-dialog input[type=number]').value) !== 0, null, { timeout: 30000 });
  const a = await ev(() => Number(document.querySelector('.crop-dialog input[type=number]').value));
  ok(Math.abs(a + 3) < 0.35, `hoek gevonden: ${a}° (verwacht -3)`);
  await win.locator(`${CD} button`, { hasText: 'Voorstel maken' }).click();
  await win.waitForFunction(() => /Voorstel|onderwerp/.test(document.querySelector('.crop-dialog section .hint')?.textContent ?? ''), null, { timeout: 60000 });
  await shot(win, 'bijsnijden9-voorstel');
  await win.keyboard.press('Escape');
  // tekst, vorm en maskerlaag, dan rechtzetten via het menu
  await ev(async () => { const d = window.__yelu.activeDoc(); const T = await window.__yelu.textOps(); await T.addTextLayer(d, { content: 'HHH', x: 500, y: 100, font: 'Arial', size: 120, bold: true, italic: false, color: '#ff0000', align: 'left', leading: 1.2, tracking: 0, vertical: false }); });
  await waitIdle(win);
  const red = () => ev(async () => { const d = window.__yelu.activeDoc(); const l = d.state.layers.find((x) => x.text); return { tiles: Object.keys(l.tiles).length, b: l.smart.bounds, x: l.text.x }; });
  const r0 = await red();
  await step(() => ev(async () => { const m = await window.__yelu.automation(); await m.playStep(window.__yelu.activeDoc(), { type: 'crop', nl: 'Bijsnijden', angle: 0, x: 0.25, y: 0, w: 0.5, h: 1, ratio: null }); }));
  s = await st();
  const r1 = await red();
  ok(s.w === 600 && r1.x === 200 && r1.b.x === r0.b.x - 300 && !s.tr, `tekst schuift mee en blijft bewerkbaar (x ${r1.x})`);
  await step(() => ev(() => window.__yelu.activeDoc().undo()));
  await step(() => ev(() => void window.__yelu.run('adjust.exposure')));
  await step(() => ev(() => void window.__yelu.run('image.straighten')));
  s = await st();
  ok(s.w < 1200 && Math.abs(s.w / s.h - 1.5) < 0.01, `rechtgezet: ${s.w} × ${s.h}`);
  ok(s.tr?.quad && s.tr.quad[1][1] < s.tr.quad[0][1], 'tekst draait mee');
  await step(() => ev(async () => { const d = window.__yelu.activeDoc(); const T = await window.__yelu.textOps(); const l = d.state.layers.find((x) => x.text); await T.updateTextLayer(d, l.id, { ...l.text, content: 'HHHHH' }); }));
  ok((await st()).t.content === 'HHHHH', 'gedraaide tekst nog te bewerken');
  // de horizon moet links en rechts op dezelfde hoogte liggen
  const hor = async (x) => { let lo = 0, hi = s.h - 1; for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; const p = await compositePixel(win, x, m); if (p[2] > 0.5) lo = m; else hi = m; } return lo; };
  const [h1, h2] = [await hor(20), await hor(s.w - 20)];
  ok(Math.abs(h1 - h2) < 7, `horizon links ${h1.toFixed(0)}, rechts ${h2.toFixed(0)}`);
  const c = [];
  for (const [x, y] of [[0, 0], [s.w - 1, 0], [0, s.h - 1], [s.w - 1, s.h - 1]]) c.push((await compositePixel(win, x, y))[3]);
  ok(c.every((v) => v > 0.995), `geen lege hoeken (${c.map((v) => v.toFixed(3))})`);
  await shot(win, 'bijsnijden9-recht');
  if (process.argv[2]) {
    await ev((p) => window.__yelu.openFiles([p]), path.resolve(process.argv[2]));
    await win.waitForFunction(() => window.__yelu.ui().docs.length === 2);
    await waitIdle(win);
    await open();
    await win.locator(`${CD} button`, { hasText: 'Voorstel maken' }).click();
    await win.waitForFunction(() => /gezicht/.test(document.querySelector('.crop-dialog section .hint')?.textContent ?? ''), null, { timeout: 60000 });
    ok(true, 'voorstel rond het gezicht');
    await shot(win, 'bijsnijden9-portret');
    await win.keyboard.press('Escape');
  }
  ok(!errors.length, `geen fouten ${errors.slice(0, 2)}`);
} catch (e) {
  ok(false, String(e?.stack ?? e).slice(0, 500));
  await shot(win, 'bijsnijden9-fout').catch(() => {});
}
await ev(async () => { for (const d of window.__yelu.ui().docs) await d.close(); window.__yelu.setUi({ docs: [], activeId: null }); }).catch(() => {});
await app.close();
process.exit(failed() ? 1 : 0);
