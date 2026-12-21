// End-to-end test fase 7: lokale aanpassingen in het RAW-venster (lineair verloop, penseel, AI-onderwerp).
// Gebruik: YELU_MODELS_DIR=<map met birefnet-lite> xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-lokaal7.mjs <ARW>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot, compositePixel } from './e2e-lib.mjs';

const raw = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(raw)) throw new Error('geef een ARW mee');
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const RD = '.raw-dialog';
const settled = async () => {
  await win.waitForTimeout(400);
  await win.waitForFunction(() => !document.querySelector('.raw-badges .badge') || document.querySelector('.raw-badges .badge')?.textContent !== 'Bezig…', null, { timeout: 120000 });
};
const local = () => ev(() => window.__yelu.activeDoc().state.layers.find((l) => l.raw)?.raw.settings.local ?? []);
const slider = (label) => win.locator(`${RD} .local-edit .slider:has(.slider-label:text-is("${label}")) input[type=number]`).first();
const drag = async (a, b) => {
  const box = await win.locator(`${RD} .local-overlay`).boundingBox();
  await win.mouse.move(box.x + box.width * a[0], box.y + box.height * a[1]);
  await win.mouse.down();
  for (let i = 1; i <= 8; i++) await win.mouse.move(box.x + box.width * (a[0] + (b[0] - a[0]) * i / 8), box.y + box.height * (a[1] + (b[1] - a[1]) * i / 8));
  await win.mouse.up();
};
try {
  ev((p) => window.__yelu.openFiles([p]), raw).catch(() => {});
  await win.waitForSelector(`${RD} .raw-preview canvas`, { timeout: 120000 });
  await win.locator(`${RD} button.primary`).last().click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 300000 });
  await waitIdle(win);
  const [W, H] = await ev(() => [window.__yelu.activeDoc().state.width, window.__yelu.activeDoc().state.height]);
  const top0 = await compositePixel(win, W / 2, H * 0.05), bot0 = await compositePixel(win, W / 2, H * 0.9);

  await ev(() => void window.__yelu.run('layer.rawEdit'));
  await win.waitForSelector(`${RD} .raw-preview canvas`, { timeout: 120000 });
  await win.locator(`${RD} .local-add button`, { hasText: 'Lineair verloop' }).click();
  ok(await win.locator(`${RD} .local-overlay`).isVisible(), 'lineair verloop toegevoegd, tekenvlak zichtbaar');
  await drag([0.5, 0.0], [0.5, 0.4]);
  await slider('Belichting').fill('2');
  await settled();
  await shot(win, 'lokaal7-b');
  // penseel
  await win.locator(`${RD} .local-add button`, { hasText: 'Penseel' }).click();
  await drag([0.3, 0.6], [0.7, 0.6]);
  await slider('Verzadiging').fill('-100');
  // AI-onderwerp
  await win.locator(`${RD} .local-add button`, { hasText: 'Onderwerp (AI)' }).click();
  await win.waitForFunction(() => document.querySelectorAll('.raw-dialog .local-row').length === 3, null, { timeout: 180000 });
  await settled();
  await shot(win, 'lokaal7-venster');
  await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
  await win.locator(`${RD} button.primary`).last().click();
  await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 300000 });
  await waitIdle(win);
  const L = await local();
  ok(L.length === 3, `drie lokale aanpassingen bewaard (${L.map((l) => l.kind).join(', ')})`);
  const lin = L.find((l) => l.kind === 'linear');
  ok(lin && lin.exposure === 2 && lin.geom[3] > 0.3, `verloop: belichting +2, eindpunt ${lin?.geom.map((v) => v.toFixed(2))}`);
  ok(L.find((l) => l.kind === 'brush')?.strokes.length === 1, 'penseel: één streek');
  const subj = L.find((l) => l.kind === 'subject');
  ok(subj && subj.maskW > 0 && subj.mask.length > 1000, `onderwerpmasker berekend (${subj?.maskW} px)`);
  const top1 = await compositePixel(win, W / 2, H * 0.05), bot1 = await compositePixel(win, W / 2, H * 0.9);
  ok(top1[1] > top0[1] + 0.08, `bovenaan lichter (${top0[1].toFixed(3)} → ${top1[1].toFixed(3)})`);
  ok(Math.abs(bot1[1] - bot0[1]) < 0.03, `onderaan onveranderd (${bot0[1].toFixed(3)} → ${bot1[1].toFixed(3)})`);
  const mid = await compositePixel(win, W / 2, H * 0.6);
  ok(Math.abs(mid[0] - mid[1]) < 0.02 && Math.abs(mid[1] - mid[2]) < 0.02, `penseelstreek ontkleurd (${mid.slice(0, 3).map((v) => v.toFixed(3))})`);
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'lokaal7-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
