// End-to-end test fase 6: lokale AI (objectselectie, onderwerp, achtergrond en object verwijderen,
// toestemmingsvenster voor het downloaden van een model).
// Gebruik: YELU_MODELS_DIR=<map met modellen> xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-ai6.mjs <foto> [x y van object] [x y van tweede object]
// Zonder coördinaten worden die van de testfoto interieur.jpg (7008×4672) gebruikt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot, docToPage, compositePixel } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
if (!process.env.YELU_MODELS_DIR) throw new Error('zet YELU_MODELS_DIR naar een map met de modellen');
const a = process.argv.slice(3).map(Number);
const obj1 = a.length >= 2 ? [a[0], a[1]] : [3800, 2609]; // kaars op tafel
const obj2 = a.length >= 4 ? [a[2], a[3]] : [4439, 2280]; // vaas met bloemen

let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const last = () => ev(() => { const e = window.__yelu.activeDoc().history.entries; return e[e.length - 1].label; });
const waitLabel = (l, timeout = 300000) => win.waitForFunction((l) => { const e = window.__yelu.activeDoc().history.entries; return e[e.length - 1].label === l && !window.__yelu.ui().task; }, l, { timeout });
const selPx = async (x, y) => (await ev(([x, y]) => { const d = window.__yelu.activeDoc(); return d.compositor.samplePixel(window.__yelu.compile(d.state, { selectionView: true }), x, y); }, [x, y]))[0];
const mark = () => ev(() => { window.__prevState = window.__yelu.activeDoc().history.current; });
const waitChange = (timeout = 300000) => win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__prevState && !window.__yelu.ui().task, null, { timeout });
const hasSel = () => ev(() => !!window.__yelu.activeDoc().history.current.selection);
const click = async (x, y, mods = []) => {
  const q = await docToPage(win, x, y);
  for (const m of mods) await win.keyboard.down(m);
  await win.mouse.click(q[0], q[1]);
  for (const m of mods) await win.keyboard.up(m);
};
// Sluiten vraagt om niet-bewaarde foto's te bewaren; in de test gewoon het proces stoppen.
const close = async (app) => { await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {}); try { app.process().kill(); } catch {} };
const open = async () => {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
};

try {
  await open();
  const W = await ev(() => window.__yelu.activeDoc().state.width);
  const H = await ev(() => window.__yelu.activeDoc().state.height);
  const far = [W * 0.04, H * 0.06];

  // ---------- gereedschap ----------
  await win.keyboard.press('w');
  for (let i = 0; i < 3 && (await ev(() => window.__yelu.ui().tool)) !== 'objsel'; i++) await win.keyboard.press('w');
  ok((await ev(() => window.__yelu.ui().tool)) === 'objsel', 'W: objectselectie (AI) in de toverstafgroep');
  const help = await win.locator('.options-bar').textContent().catch(() => '');
  ok(/klik/i.test(help ?? ''), 'optiebalk legt objectselectie uit');

  // ---------- objectselectie: klik ----------
  let t0 = Date.now();
  await click(...obj1);
  await waitLabel('Objectselectie');
  console.log(`     eerste klik (incl. beeld voorbereiden): ${Date.now() - t0} ms`);
  ok((await selPx(...obj1)) > 0.5, 'klik selecteert het object onder de muis');
  ok((await selPx(...far)) < 0.1, 'ver weg is niet geselecteerd');
  ok((await selPx(...obj2)) < 0.5, 'tweede object nog niet geselecteerd');
  await shot(win, 'ai6-01-objectselectie');

  // ---------- Shift-klik: tweede object erbij ----------
  t0 = Date.now();
  await mark();
  await click(...obj2, ['Shift']);
  await waitChange();
  console.log(`     tweede klik: ${Date.now() - t0} ms`);
  ok((await selPx(...obj2)) > 0.5, 'Shift-klik voegt het tweede object toe');
  ok((await selPx(...obj1)) > 0.5, 'eerste object blijft geselecteerd');
  await shot(win, 'ai6-02-shiftklik');

  // ---------- object verwijderen (alleen de kaars) ----------
  await ev(() => window.__yelu.run('select.deselect'));
  await mark();
  await click(...obj1); // na deselecteren begint een klik een nieuw object: alleen de kaars
  await waitChange();
  ok((await selPx(...obj2)) < 0.5, 'na deselecteren begint een klik opnieuw');
  const before = await compositePixel(win, ...obj1);
  t0 = Date.now();
  await win.keyboard.press('Control+Shift+Backspace');
  await waitLabel('Object verwijderen (AI)');
  console.log(`     object verwijderen: ${Date.now() - t0} ms`);
  const after = await compositePixel(win, ...obj1);
  const diff = Math.abs(before[0] - after[0]) + Math.abs(before[1] - after[1]) + Math.abs(before[2] - after[2]);
  ok(diff > 0.05, `pixels op de plek van het object veranderd (verschil ${diff.toFixed(3)})`);
  const farBefore = await compositePixel(win, ...far);
  await ev(() => window.__yelu.run('select.deselect'));
  await shot(win, 'ai6-03-object-weg');
  await ev(() => window.__yelu.run('edit.undo'));
  await ev(() => window.__yelu.run('edit.undo'));
  await waitIdle(win);
  const undone = await compositePixel(win, ...obj1);
  ok(Math.abs(undone[0] - before[0]) < 0.01, 'ongedaan maken zet het object terug');
  const farAfter = await compositePixel(win, ...far);
  ok(Math.abs(farAfter[0] - farBefore[0]) < 0.01, 'rest van de foto onaangeroerd');

  // ---------- onderwerp ----------
  await ev(() => window.__yelu.run('select.deselect'));
  t0 = Date.now();
  await ev(() => window.__yelu.run('select.subject'));
  await waitLabel('Onderwerp selecteren');
  console.log(`     onderwerp: ${Date.now() - t0} ms`);
  ok(await hasSel(), 'Selecteren > Onderwerp maakt een selectie');
  await shot(win, 'ai6-04-onderwerp');
  await ev(() => window.__yelu.run('select.deselect'));

  // ---------- achtergrond verwijderen ----------
  t0 = Date.now();
  await ev(() => window.__yelu.run('layer.removeBg'));
  await win.waitForFunction(() => !!window.__yelu.activeDoc().activeLayer?.mask && !window.__yelu.ui().task, null, { timeout: 300000 }).catch(() => {});
  console.log(`     achtergrond verwijderen: ${Date.now() - t0} ms`);
  ok(await ev(() => !!window.__yelu.activeDoc().activeLayer?.mask), 'Laag > Achtergrond verwijderen maakt een laagmasker');
  ok(!(await hasSel()), 'geen selectie meer na achtergrond verwijderen');
  await shot(win, 'ai6-05-achtergrond-weg');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
  await close(app);

  // ---------- toestemming: lege modellenmap ----------
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'yelu-geen-modellen-'));
  process.env.YELU_MODELS_DIR = empty;
  ({ app, win, errors } = await launch(path.join(empty, 'userdata')));
  await open();
  await ev(() => window.__yelu.setUi({ tool: 'objsel' }));
  await click(...obj1);
  const dlg = win.locator('.modal', { hasText: 'Downloaden' });
  await dlg.waitFor({ timeout: 20000 });
  const txt = (await dlg.textContent()) ?? '';
  ok(/huggingface\.co/.test(txt) && /nooit naar buiten/.test(txt) && /Licentie/.test(txt), 'toestemmingsvenster noemt bron, privacy en licentie');
  ok(/MB/.test(txt), 'toestemmingsvenster noemt de grootte');
  await shot(win, 'ai6-06-toestemming');
  await dlg.locator('button', { hasText: 'Niet nu' }).click();
  await win.waitForTimeout(500);
  ok(!(await hasSel()), '"Niet nu": geen selectie en niets gedownload');
  ok(fs.readdirSync(empty).filter((f) => f !== 'userdata').length === 0, 'modellenmap blijft leeg');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'ai6-fout').catch(() => {});
} finally {
  await close(app);
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
