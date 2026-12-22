// End-to-end test fase 8: klantgalerij maken, als klant kiezen in een browser, keuze terug inlezen.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-galerij8.mjs <foto> <foto> [ARW]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { launch, ok, failed, shot, tmp, waitIdle } from './e2e-lib.mjs';

const srcs = process.argv.slice(2).map((p) => path.resolve(p));
const dir = path.join(tmp, 'shoot');
const out = path.join(tmp, 'galerijen');
fs.mkdirSync(dir, { recursive: true });
fs.mkdirSync(out, { recursive: true });
srcs.forEach((p, i) => fs.copyFileSync(p, path.join(dir, `foto${i + 1}${path.extname(p).toLowerCase()}`)));
const N = srcs.length;
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
try {
  await ev((d) => window.yelu.libSave({ folders: [d], items: {}, collections: [] }), dir);
  await win.locator('.view-switch button', { hasText: 'Bibliotheek' }).click();
  await win.waitForFunction((n) => document.querySelectorAll('.lib-cell img').length === n, N, { timeout: 60000 });
  await win.locator('.lib-cell').first().click();
  await win.keyboard.press('Control+a');
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, out);
  await win.locator('.lib-bar button', { hasText: 'Klantgalerij' }).click();
  await win.locator('.gallery-form input').first().fill('Huwelijk Test');
  await win.locator('.gallery-form button', { hasText: 'Kiezen' }).click();
  const t0 = Date.now();
  await win.locator('.gallery-form button.primary').click();
  const index = path.join(out, 'Huwelijk Test', 'index.html');
  await win.waitForFunction(() => !window.__yelu.ui().task && !window.__yelu.ui().dialog, null, { timeout: 300000 });
  for (let i = 0; i < 50 && !fs.existsSync(index); i++) await new Promise((r) => setTimeout(r, 200));
  const fotos = fs.existsSync(path.join(out, 'Huwelijk Test', 'fotos')) ? fs.readdirSync(path.join(out, 'Huwelijk Test', 'fotos')) : [];
  ok(fs.existsSync(index) && fotos.length === N, `galerij met index.html en ${fotos.length} van ${N} foto's in ${Date.now() - t0} ms`);
  const html = fs.readFileSync(index, 'utf8');
  ok(!/https?:\/\//.test(html), 'pagina laadt niets van internet');

  // de klant: kiest foto 1 en de laatste, schrijft een opmerking, bewaart
  const br = await chromium.launch();
  const pg = await br.newPage({ acceptDownloads: true });
  const perr = [];
  pg.on('pageerror', (e) => perr.push(String(e)));
  pg.on('dialog', (d) => d.accept());
  await pg.goto('file://' + index);
  await pg.waitForFunction((n) => [...document.querySelectorAll('.cell img')].filter((i) => i.complete && i.naturalWidth > 0).length === n, N, { timeout: 30000 });
  ok(true, 'alle foto\'s zichtbaar in de browser');
  await pg.fill('#client', 'Familie Peeters');
  const cells = pg.locator('.cell');
  await cells.nth(0).locator('.heart').click();
  await cells.nth(N - 1).locator('.heart').click();
  await cells.nth(N - 1).locator('textarea').fill('Graag de lantaarnpaal wegwerken');
  await pg.screenshot({ path: path.join(path.dirname(index), '..', 'klant.png') });
  fs.copyFileSync(path.join(path.dirname(index), '..', 'klant.png'), path.join(process.cwd(), 'out', 'e2e', 'galerij8-klant.png'));
  const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('#save')]);
  const choice = path.join(tmp, dl.suggestedFilename());
  await dl.saveAs(choice);
  ok(/keuze-Familie_Peeters\.json$/.test(choice), `keuzebestand ${path.basename(choice)}`);
  // na herladen blijft de keuze staan
  await pg.reload();
  ok((await pg.locator('.cell.on').count()) === 2, 'keuze blijft bewaard in de browser');
  ok(perr.length === 0, `geen fouten in de galerijpagina (${perr.join(' | ')})`);
  await br.close();

  // terug in YeluStudio: keuze inlezen
  if (!(await ev(() => window.__yelu.ui().view === 'library'))) await win.locator('.view-switch button', { hasText: 'Bibliotheek' }).click();
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, choice);
  await win.locator('.lib-bar button', { hasText: 'Klantkeuze inlezen' }).click();
  await win.waitForTimeout(1000);
  const items = (await ev(() => window.yelu.libLoad())).items;
  const v = Object.entries(items).map(([k, x]) => [path.basename(k), x]);
  const picked = v.filter(([, x]) => x.flag === 'pick' && x.keywords.includes('klantkeuze')).map(([k]) => k).sort();
  ok(picked.length === 2 && picked[0].startsWith('foto1'), `2 foto's gekozen met trefwoord klantkeuze (${picked})`);
  ok(v.some(([k, x]) => k.startsWith(`foto${N}`) && /Familie Peeters: Graag de lantaarnpaal/.test(x.note ?? '')), 'opmerking van de klant bij de foto');
  ok((await win.locator('.lib-cell').count()) === 2, 'bibliotheek toont meteen de gekozen foto\'s');
  await win.locator('.lib-cell').nth(1).click();
  await shot(win, 'galerij8');
  // ongeldig bestand geeft een duidelijke melding
  const bad = path.join(tmp, 'x.json');
  fs.writeFileSync(bad, '{"iets":1}');
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, bad);
  await win.locator('.lib-bar button', { hasText: 'Klantkeuze inlezen' }).click();
  await win.locator('.toast', { hasText: 'geen keuzebestand' }).waitFor({ timeout: 5000 });
  ok(true, 'ongeldig bestand: duidelijke melding');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'galerij8-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
