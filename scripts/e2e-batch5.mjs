// End-to-end test fase 5: een actie opnemen in het paneel Acties, afspelen op een andere foto en
// in batch toepassen op meerdere foto's (optioneel ook een ARW met Lightroom-.xmp ernaast).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-batch5.mjs [foto.ARW]
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp } from './e2e-lib.mjs';

const arw = process.argv[2];
const src = path.join(tmp, 'bron');
fs.mkdirSync(src, { recursive: true });
// drie foto's: links blauw, rechts geel (na spiegelen omgekeerd)
const pngs = ['a', 'b', 'c'].map((n) => path.join(src, `foto-${n}.png`));
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
for i, p in enumerate(sys.argv[1:]):
    im = Image.new('RGB', (1600, 1000), (0, 0, 200))
    ImageDraw.Draw(im).rectangle([800, 0, 1599, 999], fill=(230, 220, 0))
    ImageDraw.Draw(im).rectangle([100 + i * 50, 400, 300 + i * 50, 600], fill=(255, 255, 255))
    im.save(p)
`, ...pngs]);
let rawFiles = [];
if (arw && fs.existsSync(arw)) {
  const dst = path.join(src, path.basename(arw));
  fs.copyFileSync(arw, dst);
  const xmp = arw.replace(/\.[^.]+$/, '.xmp');
  if (fs.existsSync(xmp)) fs.copyFileSync(xmp, dst.replace(/\.[^.]+$/, '.xmp'));
  rawFiles = [dst];
}
const pix = (f, x, y) => JSON.parse(execFileSync('python3', ['-c', `import sys,json;from PIL import Image;im=Image.open(sys.argv[1]).convert('RGB');print(json.dumps(im.getpixel((int(sys.argv[2]),int(sys.argv[3])))))`, f, String(x), String(y)]).toString());
const size = (f) => JSON.parse(execFileSync('python3', ['-c', `import sys,json;from PIL import Image;im=Image.open(sys.argv[1]);print(json.dumps([im.width, im.height]))`, f]).toString());

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const hist = () => ev(() => window.__yelu.activeDoc().history.index);
const waitStep = (i) => win.waitForFunction((i) => window.__yelu.activeDoc().history.index > i && !window.__yelu.ui().task, i, { timeout: 120000 });
const px = (x, y) => ev(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
const open = async (p, n) => {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), p);
  await win.waitForFunction((n) => window.__yelu.ui().docs.length === n, n, { timeout: 120000 });
  await waitIdle(win);
};

try {
  await open(pngs[0], 1);
  await win.evaluate(() => document.querySelector('[data-flyout=actions]:not(.active)')?.click());
  await win.waitForSelector('.actions-panel');

  // ---------- opnemen ----------
  await win.locator('.actions-panel .rec-start').click();
  await win.locator('.action-name-form input').fill('Auto web');
  await win.locator('.action-name-form button[type=submit]').click();
  await win.waitForSelector('.rec-banner');
  ok(true, 'opname gestart (rode balk zichtbaar)');
  let i = await hist();
  await ev(() => window.__yelu.run('edit.flipH'));
  await waitStep(i);
  i = await hist();
  await ev(() => window.__yelu.run('adjust.exposure'));
  await waitStep(i);
  // belichting instellen zoals in het paneel Eigenschappen
  i = await hist();
  await ev(() => {
    const d = window.__yelu.activeDoc();
    const l = d.activeLayer;
    d.setAdjust(l.id, { ...l.adjust, exposure: 1 });
  });
  await waitStep(i);
  i = await hist();
  // terug naar de achtergrond en een filter met venster
  await win.locator('.dv-tab:has-text("Lagen")').click();
  await win.locator('.layers-panel:not(.actions-panel):not(.paths-panel) .layer-row:has-text("Achtergrond") .layer-name').click();
  ok(await ev(() => window.__yelu.activeDoc().activeLayer.kind === 'pixel'), 'achtergrond gekozen in het lagenpaneel');
  await win.evaluate(() => document.querySelector('[data-flyout=actions]:not(.active)')?.click());
  await ev(() => window.__yelu.run('filter.open:gaussianBlur'));
  await win.waitForSelector('.modal.floating');
  await win.locator('.modal.floating label[title^="Straal"] input[type=number]').fill('3');
  await win.waitForTimeout(400);
  await win.locator('.modal.floating button.primary').click();
  await win.waitForFunction(() => window.__yelu.activeDoc().history.entries[window.__yelu.activeDoc().history.index].label === 'Gaussiaans vervagen' && !window.__yelu.ui().task, null, { timeout: 120000 });
  const banner = await win.locator('.rec-banner').textContent();
  ok(/4 stappen/.test(banner), `tijdens de opname: ${banner.trim()}`);
  await win.locator('.actions-panel .rec-stop').click();
  await win.waitForFunction(() => (window.__yelu.ui().prefs.actions ?? []).length === 1);
  const act = await ev(() => window.__yelu.ui().prefs.actions[0]);
  ok(act.name === 'Auto web' && act.steps.length === 4, `actie bewaard: ${act.steps.map((s) => s.nl).join(' → ')}`);
  ok(act.steps[1].type === 'adjust' && act.steps[1].adjust.exposure === 1, 'de aanpassingslaag is opgenomen met de uiteindelijke belichting (+1)');
  ok(act.steps[2].type === 'selectLayer' && act.steps[3].type === 'filter' && act.steps[3].values.radius === 3, 'laag kiezen en het filter (straal 3) zijn opgenomen');
  await shot(win, 'batch5-01-actie');

  // ---------- afspelen op een andere foto ----------
  await open(pngs[1], 2);
  const before = await px(100, 100);
  await win.locator('.actions-panel .layer-row:has-text("Auto web")').click();
  await win.locator('.actions-panel button[title^="Afspelen"]').click();
  await win.waitForFunction(() => window.__yelu.activeDoc().state.layers.some((l) => l.kind === 'adjust') && !window.__yelu.ui().task, null, { timeout: 120000 });
  await waitIdle(win);
  const after = await px(100, 100);
  ok(before[2] > 0.6 && after[0] > 0.8 && after[1] > 0.8, `afgespeeld: links is nu geel en lichter (${before.map((v) => v.toFixed(2))} → ${after.map((v) => v.toFixed(2))})`);
  const labels = await ev(() => window.__yelu.activeDoc().history.entries.map((e) => e.label));
  ok(labels.includes('Gaussiaans vervagen'), `geschiedenis na afspelen: ${labels.slice(1).join(', ')}`);

  // ---------- batch ----------
  const out = path.join(tmp, 'resultaat');
  fs.mkdirSync(out, { recursive: true });
  const docsBefore = await ev(() => window.__yelu.ui().docs.length);
  const files = [...pngs, ...rawFiles];
  const t0 = Date.now();
  const res = await ev(async ([files, out, actId, raw]) => {
    const pr = window.__yelu.builtinExportPresets();
    return window.__yelu.runBatch({ files, raw: { mode: raw ? 'sidecar' : 'default' }, actionId: actId, presets: [pr.find((p) => p.id === 'b-web'), pr.find((p) => p.id === 'b-ig-45')], outDir: out, subfolders: true, saveProject: false });
  }, [files, out, act.id, rawFiles.length > 0]);
  console.log(`     batch van ${files.length} foto's: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  ok(res.done === files.length && res.failed.length === 0, `batch: ${res.done} van ${files.length} verwerkt${res.failed.length ? ' — ' + JSON.stringify(res.failed) : ''}`);
  ok(res.written.length === files.length * 2, `${res.written.length} bestanden geschreven`);
  const webDir = path.join(out, 'Web (lange zijde 2048 px)');
  const igDir = path.join(out, 'Instagram staand 4_5 (1080 × 1350)');
  ok(fs.existsSync(path.join(webDir, 'foto-a_web.jpg')) && fs.existsSync(path.join(igDir, 'foto-a_ig.jpg')), 'submap per voorinstelling met de juiste namen');
  const s1 = size(path.join(webDir, 'foto-a_web.jpg'));
  ok(s1[0] === 1600 && s1[1] === 1000, `web: kleiner dan 2048, dus niet vergroot (${s1})`);
  const s2 = size(path.join(igDir, 'foto-a_ig.jpg'));
  ok(s2[0] === 800 && s2[1] === 1000, `Instagram 4:5 zonder vergroten: ${s2}`);
  const left = pix(path.join(webDir, 'foto-c_web.jpg'), 50, 50);
  ok(left[0] > 200 && left[2] < 120, `de actie is toegepast: gespiegeld en lichter (${left})`);
  if (rawFiles.length) {
    const rb = path.basename(rawFiles[0]).replace(/\.[^.]+$/, '');
    const s3 = size(path.join(webDir, `${rb}_web.jpg`));
    ok(Math.max(...s3) === 2048, `ARW in de batch: web ${s3}`);
  }
  ok((await ev(() => window.__yelu.ui().docs.length)) === docsBefore, 'na de batch zijn de tijdelijke documenten weer gesloten');
  ok(fs.readdirSync(src).length === files.length + (rawFiles.length ? 1 : 0), 'de bronmap is niet veranderd');

  // nog eens: niets overschrijven
  const res2 = await ev(async ([files, out]) => {
    const pr = window.__yelu.builtinExportPresets();
    return window.__yelu.runBatch({ files, raw: { mode: 'default' }, actionId: null, presets: [pr.find((p) => p.id === 'b-web')], outDir: out, subfolders: true, saveProject: false });
  }, [pngs.slice(0, 1), out]);
  ok(res2.written[0]?.endsWith('foto-a_web (2).jpg'), `bestaand bestand niet overschreven: ${path.basename(res2.written[0] ?? '?')}`);

  // ---------- het venster ----------
  await ev(() => window.__yelu.run('file.batch'));
  await win.waitForSelector('.batch-dialog');
  const nPresets = await win.locator('.batch-presets input[type=checkbox]').count();
  const actOpt = await win.locator('.batch-dialog select option:has-text("Auto web")').count();
  ok(nPresets >= 9 && actOpt === 1, `batchvenster: ${nPresets} exportvoorinstellingen en de actie in de lijst`);
  ok(await win.locator('.batch-dialog button.primary').isDisabled(), 'Start blijft uit zolang er geen foto\'s en map gekozen zijn');
  await shot(win, 'batch5-02-venster');
  await win.keyboard.press('Escape');

  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'batch5-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
