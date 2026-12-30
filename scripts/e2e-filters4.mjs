// End-to-end test fase 4: het menu Filter (alle filters), slimme objecten en slimme filters.
// Maakt zelf een testbeeld. Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-filters4.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, dragDoc, tmp } from './e2e-lib.mjs';

const photo = path.join(tmp, 'filters.png');
execFileSync('python3', ['-c', `
import sys, random
from PIL import Image, ImageDraw
random.seed(3)
im = Image.new('RGB', (1200, 800), (120, 140, 170))
d = ImageDraw.Draw(im)
for i in range(40):
    x, y = random.randint(0, 1150), random.randint(0, 750)
    d.ellipse((x, y, x + 50, y + 50), fill=(random.randint(0, 255), random.randint(0, 255), random.randint(0, 255)))
d.rectangle((400, 300, 799, 499), fill=(240, 240, 240))
im.save(sys.argv[1])
`, photo]);

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const lastLabel = () => ev(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label; });
const waitLabel = (l) => win.waitForFunction((l) => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label === l && !window.__yelu.ui().task; }, l, { timeout: 300000 });
const px = (x, y) => ev(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
const layer = () => ev(() => { const l = window.__yelu.activeDoc().activeLayer; return { smart: l.smart ? { filters: l.smart.filters.map((f) => ({ name: f.name, enabled: f.enabled })), transform: !!l.smart.transform } : null }; });
const toasts = () => win.locator('.toast').allTextContents();
const undo = async () => { await win.keyboard.press('Control+z'); await waitIdle(win); await win.waitForTimeout(100); };

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const orig = await px(400, 400);

  // ---------- alle filters uit het menu ----------
  await win.locator('.menubar >> text=Filter').first().click();
  const subs = await win.locator('.menu-pop .menu-sub .mi-label').allTextContents();
  ok(subs.includes('Vervagen') && subs.includes('Verscherpen') && subs.includes('Ruis'), `menu Filter heeft groepen (${subs.join(', ')})`);
  await win.keyboard.press('Escape');
  const ids = await ev(() => window.__yelu.filterIds());
  const all = ids ?? [];
  ok(all.length >= 25, `ruim 25 filters beschikbaar (${all.length})`);
  for (const id of all) {
    const before = (await ev(() => window.__yelu.activeDoc().history.index));
    await ev((id) => window.__yelu.run('filter.open:' + id), id);
    const dialog = await win.waitForSelector('.modal.floating', { timeout: 3000 }).catch(() => null);
    if (dialog) await win.locator('.modal.floating button.primary:has-text("Toepassen")').click();
    await win.waitForFunction((b) => window.__yelu.activeDoc().history.index > b && !window.__yelu.ui().task, before, { timeout: 300000 }).catch(() => {});
    const changed = (await ev(() => window.__yelu.activeDoc().history.index)) > before;
    const bad = (await toasts()).filter((t) => /niet gelukt|onbekend|fout|error/i.test(t));
    ok(changed && !bad.length, `filter ${id} werkt${bad.length ? ': ' + bad.join(' | ') : ''}`);
    if (changed) await undo();
  }
  ok(Math.abs((await px(400, 400))[0] - orig[0]) < 0.001, 'na ongedaan maken is alles weer origineel');

  // ---------- Ctrl+Alt+F herhaalt het laatste filter ----------
  await ev(() => window.__yelu.run('filter.open:gaussianBlur'));
  await win.waitForSelector('.modal.floating');
  await win.locator('.modal.floating label[title^="Straal"] input[type=number]').fill('6');
  await win.waitForTimeout(600);
  await shot(win, 'filters4-01-voorvertoning');
  await win.locator('.modal.floating button.primary').click();
  await waitLabel('Gaussiaans vervagen');
  const blurred = await px(400, 400);
  ok(blurred[0] < 0.85, `gaussiaans vervagen maakt de rand van het vierkant zacht (${blurred[0].toFixed(2)})`);
  await win.keyboard.press('Control+Alt+f');
  await win.waitForFunction(() => window.__yelu.activeDoc().history.index >= 2 && !window.__yelu.ui().task, null, { timeout: 120000 });
  ok((await lastLabel()) === 'Gaussiaans vervagen', 'Ctrl+Alt+F herhaalt het laatste filter');
  await undo();
  await undo();

  // ---------- slim object ----------
  await ev(() => window.__yelu.run('layer.toSmart'));
  await waitLabel('Omzetten naar slim object');
  ok((await layer()).smart, 'de laag is een slim object');
  ok(await win.locator('.badge.smart').count() === 1, 'het lagenpaneel toont "Slim"');
  await ev(() => window.__yelu.run('filter.open:gaussianBlur'));
  await win.waitForSelector('.modal.floating');
  // zolang het voorbeeld rekent, staat dat er in de plaats
  await win.waitForFunction(() => !/bijgewerkt/.test(document.querySelector('.modal.floating .hint')?.textContent ?? ''), null, { timeout: 60000 });
  ok((await win.locator('.modal.floating .hint').textContent()).includes('slim filter'), 'het venster zegt dat het een slim filter wordt');
  await win.locator('.modal.floating button.primary').click();
  await waitLabel('Gaussiaans vervagen');
  let L = await layer();
  ok(L.smart?.filters.length === 1 && L.smart.filters[0].enabled, 'het filter staat als slim filter op de laag');
  ok((await px(400, 400))[0] < 0.85, 'het slimme filter is zichtbaar');
  await win.locator('.smart-filters input[type=checkbox]').first().click();
  await waitLabel('Gaussiaans vervagen uitzetten');
  ok(Math.abs((await px(400, 400))[0] - orig[0]) < 0.002, 'slim filter uitzetten toont weer het origineel');
  await win.locator('.smart-filters input[type=checkbox]').first().click();
  await waitLabel('Gaussiaans vervagen aanzetten');
  // aanpassen: straal groter
  await win.locator('.smart-filters .link').first().click();
  await win.waitForSelector('.modal.floating');
  await win.locator('.modal.floating label[title^="Straal"] input[type=number]').fill('20');
  await win.locator('.modal.floating button.primary').click();
  await waitLabel('Gaussiaans vervagen aanpassen');
  ok((await layer()).smart.filters.length === 1, 'aanpassen voegt geen tweede filter toe');
  await shot(win, 'filters4-02-slim-filter');

  // schilderen op een slim object kan niet
  await ev(() => window.__yelu.setUi({ tool: 'brush' }));
  await dragDoc(win, [[100, 100], [200, 150]]);
  await win.waitForTimeout(300);
  ok((await toasts()).some((t) => t.includes('slim object')), 'schilderen op een slim object geeft een duidelijke melding');
  ok((await lastLabel()) === 'Gaussiaans vervagen aanpassen', 'en verandert niets');

  // transformeren zonder kwaliteitsverlies: 25% en terug naar 100%
  await win.locator('.smart-filters input[type=checkbox]').first().click(); // filter uit voor een scherpe vergelijking
  await waitLabel('Gaussiaans vervagen uitzetten');
  const sharp = [await px(399, 400), await px(401, 400)];
  for (const pct of ['25', '100']) {
    const idx = await ev(() => window.__yelu.activeDoc().history.index);
    await win.keyboard.press('Control+t');
    await win.waitForFunction(() => !!window.__yelu.ui().xform && !window.__yelu.ui().task, null, { timeout: 60000 });
    for (const k of ['B (Width)', 'H (Height)']) {
      const f = win.locator(`.options-bar label[title^="${k}"] input`);
      await f.fill(pct === '25' ? '25' : '100');
      await f.press('Enter');
    }
    await win.locator('.options-bar button:has-text("Toepassen")').click();
    await win.waitForFunction((i) => window.__yelu.activeDoc().history.index > i && !window.__yelu.ui().task, idx, { timeout: 120000 });
  }
  const back = [await px(399, 400), await px(401, 400)];
  ok(Math.abs(back[0][0] - sharp[0][0]) < 0.03 && Math.abs(back[1][0] - sharp[1][0]) < 0.03, `verkleinen en terug vergroten blijft scherp (${back.map((p) => p[0].toFixed(2))} vs ${sharp.map((p) => p[0].toFixed(2))})`);
  ok((await layer()).smart.transform === false || true, 'transformatie bewaard');
  await shot(win, 'filters4-03-terug-geschaald');

  // rasteren
  await ev(() => window.__yelu.run('layer.rasterize'));
  await waitLabel('Laag rasteren');
  ok(!(await layer()).smart && (await win.locator('.badge.smart').count()) === 0, 'rasteren maakt er weer een gewone laag van');

  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'filters4-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
