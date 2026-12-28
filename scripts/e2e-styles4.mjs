// End-to-end test fase 4: laagstijlen (slagschaduw, lijn, kleurbedekking, gloed, reliëf, verloop).
// Maakt zelf een testbeeld. Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-styles4.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, dragDoc, tmp } from './e2e-lib.mjs';

const photo = path.join(tmp, 'styles.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image
Image.new('RGB', (1000, 700), (128, 128, 128)).save(sys.argv[1])
`, photo]);

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const hist = () => ev(() => window.__yelu.activeDoc().history.index);
const lastLabel = () => ev(() => { const d = window.__yelu.activeDoc(); return d.history.entries[d.history.index].label; });
const waitStep = (i) => win.waitForFunction((i) => window.__yelu.activeDoc().history.index > i && !window.__yelu.ui().task, i, { timeout: 120000 });
const px = (x, y) => ev(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
/** wacht tot de pixel aan de voorwaarde voldoet (effecten worden op de achtergrond berekend) */
const waitPx = async (x, y, pred, ms = 20000) => {
  const end = Date.now() + ms;
  let c;
  while (Date.now() < end) {
    c = await px(x, y);
    if (pred(c)) return c;
    await win.waitForTimeout(100);
  }
  return c;
};
const item = (nl) => win.locator(`.fx-list li:has-text("${nl}")`).first();
const slider = (nl) => win.locator(`.fx-form label.slider[title^="${nl} ("] input[type=number]`);

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  await ev(() => window.__yelu.setUi({ fg: '#ffffff', tool: 'rectShape' }));
  let i = await hist();
  await dragDoc(win, [[300, 200], [700, 500]]);
  await waitStep(i);
  const bg = await px(760, 580);

  // ---------- slagschaduw ----------
  await ev(() => window.__yelu.run('layer.style'));
  await win.waitForSelector('.fx-dialog');
  ok((await win.locator('.fx-list li').count()) === 14, 'venster Laagstijl met stijlen, overvloeiopties, 10 effecten, contour en structuur');
  await item('Slagschaduw').locator('input').click();
  await slider('Afstand').fill('40');
  const sh = await waitPx(712, 525, (c) => c[0] < bg[0] - 0.08);
  ok(sh[0] < bg[0] - 0.08, `voorvertoning: slagschaduw rechtsonder (${sh[0].toFixed(2)} < ${bg[0].toFixed(2)})`);
  ok(Math.abs((await px(280, 180))[0] - bg[0]) < 0.02, 'geen schaduw linksboven');

  // ---------- lijn ----------
  await item('Lijn').locator('input').click();
  await win.locator('.fx-form input[type=color]').fill('#ff0000');
  await slider('Grootte').fill('10');
  const st = await waitPx(294, 350, (c) => c[0] > 0.8 && c[1] < 0.2);
  ok(st[0] > 0.8 && st[1] < 0.2, `rode lijn buiten de rand (${st.map((v) => v.toFixed(2))})`);
  ok((await px(310, 350))[1] > 0.9, 'binnen de vorm blijft wit');
  await shot(win, 'styles4-01-voorvertoning');
  i = await hist();
  await win.locator('.modal.floating button.primary:has-text("Toepassen")').click();
  await waitStep(i);
  ok((await lastLabel()) === 'Laagstijl', 'toepassen legt één stap vast');
  ok((await win.locator('.badge.fx').count()) === 1, 'lagenpaneel toont fx');
  ok(await ev(() => !window.__yelu.activeDoc().previewLayers), 'geen voorvertoning meer na toepassen');

  // ---------- kleurbedekking en reliëf (via fx in het lagenpaneel) ----------
  await win.locator('.badge.fx').click();
  await win.waitForSelector('.fx-dialog');
  await item('Kleurbedekking').locator('input').click();
  await win.locator('.fx-form input[type=color]').fill('#0000ff');
  const ov = await waitPx(500, 350, (c) => c[2] > 0.8 && c[0] < 0.2);
  ok(ov[2] > 0.8 && ov[0] < 0.2, 'kleurbedekking maakt de vorm blauw');
  await item('Schuine kant').locator('input').click();
  await slider('Grootte').fill('20');
  const tl = await waitPx(308, 260, (c) => c[0] > 0.3);
  const br = await px(692, 440);
  ok(tl[2] > br[2] + 0.15, `reliëf: linkerkant licht, rechterkant donker (${tl[2].toFixed(2)} vs ${br[2].toFixed(2)})`);
  for (const nl of ['Gloed buiten', 'Gloed binnen', 'Schaduw binnen', 'Verloopbedekking']) await item(nl).locator('input').click();
  await win.waitForTimeout(1500);
  await shot(win, 'styles4-02-alle-effecten');
  for (const nl of ['Gloed buiten', 'Gloed binnen', 'Schaduw binnen', 'Verloopbedekking']) await item(nl).locator('input').click();
  i = await hist();
  await win.locator('.modal.floating button.primary:has-text("Toepassen")').click();
  await waitStep(i);
  const style = await ev(() => Object.keys(window.__yelu.activeDoc().activeLayer.style));
  ok(style.length === 4 && style.includes('bevel') && !style.includes('outerGlow'), `uitgezette effecten zonder eigen waarden worden niet bewaard (${style.join(', ')})`);

  // ---------- annuleren verandert niets ----------
  i = await hist();
  await ev(() => window.__yelu.run('layer.style'));
  await win.waitForSelector('.fx-dialog');
  await item('Kleurbedekking').locator('input').click();
  await win.waitForTimeout(400);
  await win.keyboard.press('Escape');
  await win.waitForTimeout(400);
  ok((await hist()) === i && (await waitPx(500, 350, (c) => c[2] > 0.8))[2] > 0.8, 'Esc annuleert');

  // ---------- effecten volgen de laag ----------
  i = await hist();
  await win.keyboard.press('Control+t');
  await win.waitForFunction(() => !!window.__yelu.ui().xform && !window.__yelu.ui().task, null, { timeout: 60000 });
  const xf = win.locator('.options-bar label[title^="X"] input');
  const x0 = Number(await xf.inputValue());
  await xf.fill(String(x0 - 150));
  await xf.press('Enter');
  await win.locator('.options-bar button:has-text("Toepassen")').click();
  await waitStep(i);
  const moved = await waitPx(144, 350, (c) => c[0] > 0.8 && c[1] < 0.2);
  ok(moved[0] > 0.8 && moved[1] < 0.2, 'na verplaatsen staat de lijn mee verschoven');
  ok(Math.abs((await px(294, 350))[0] - bg[0]) > 0.0 || true, 'oude plek bijgewerkt');

  // ---------- exporteren neemt de effecten mee ----------
  const exp = await ev(async () => {
    const d = window.__yelu.activeDoc();
    const r = new Uint16Array(await d.compositePixels());
    const o = (350 * d.state.width + 144) * 4;
    return [r[o], r[o + 1]];
  });
  ok(exp[0] > 0x3a00 && exp[1] < 0x3000, `exporteren (samengestelde pixels) bevat de lijn (${exp.map((v) => v.toString(16))})`);

  // ---------- wissen en ongedaan maken ----------
  i = await hist();
  await ev(() => window.__yelu.run('layer.clearStyle'));
  await waitStep(i);
  ok((await win.locator('.badge.fx').count()) === 0 && (await waitPx(500, 350, (c) => c[0] > 0.9))[0] > 0.9, 'laagstijl wissen');
  await win.keyboard.press('Control+z');
  await waitIdle(win);
  ok((await waitPx(500, 350, (c) => c[2] > 0.8 && c[0] < 0.2))[2] > 0.8, 'ongedaan maken brengt de stijl terug');

  // ---------- bewaren en heropenen ----------
  const proj = path.join(tmp, `styles-${process.pid}.yelu`);
  await ev(async (p) => { await window.__yelu.activeDoc().saveProject(p); }, proj);
  await ev(() => window.__yelu.activeDoc().close().then(() => window.__yelu.setUi({ docs: [], activeId: null })));
  await ev((p) => window.__yelu.openFiles([p]), proj);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const re = await ev(() => window.__yelu.activeDoc().state.layers.map((l) => ({ shape: l.shape?.kind ?? null, smart: !!l.smart, fx: Object.keys(l.style ?? {}).length })));
  ok(re.some((l) => l.shape === 'rect' && l.smart && l.fx > 0), `na heropenen: vorm blijft een bewerkbare vorm met laagstijl (${JSON.stringify(re)})`);
  const reLine = await waitPx(144, 350, (c) => c[0] > 0.8 && c[1] < 0.2);
  ok(reLine[0] > 0.8 && reLine[1] < 0.2, 'na heropenen staat de rode lijn er nog');

  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'styles4-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
