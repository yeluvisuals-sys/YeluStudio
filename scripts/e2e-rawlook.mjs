// End-to-end test fase 4: tooncurve, kleurmixer, puntkleur, kleurgradatie en effecten in het RAW-venster.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-rawlook.mjs <bestand.ARW>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot } from './e2e-lib.mjs';

const raw = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(raw)) throw new Error('geef een RAW-bestand mee');
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const RD = '.raw-dialog';
const stats = () =>
  ev(() => {
    const c = document.querySelector('.raw-preview canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 16) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    return [r / n, g / n, b / n];
  });
const settled = async () => {
  await win.waitForTimeout(400);
  await win.waitForFunction(() => document.querySelector('.raw-badges .badge')?.textContent !== 'Bezig…', null, { timeout: 120000 });
  await win.waitForTimeout(200);
};
const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
const fold = (name) => win.locator(`${RD} .fold-head`, { hasText: name }).click();
const setNum = (scope, label, v) => win.locator(`${scope} .slider:has(.slider-label:text-is("${label}")) input[type=number]`).first().fill(String(v));

try {
  ev((p) => window.__yelu.openFiles([p]), raw);
  await win.waitForSelector(`${RD} .raw-preview canvas`, { timeout: 120000 });
  await settled();
  const s0 = await stats();

  // alle groepen open: regelaars even breed en links gelijk, tabteksten binnen hun knop
  const dicht = win.locator(`${RD} .fold-head[aria-expanded=false]`);
  const open0 = await win.locator(`${RD} .fold-head`).evaluateAll((l) => l.map((e) => e.getAttribute('aria-expanded')));
  while (await dicht.count()) await dicht.first().click();
  const lijn = await ev(() => {
    const vak = [...document.querySelectorAll('.raw-dialog label.slider')].map((e) => e.getBoundingClientRect());
    const tabs = [...document.querySelectorAll('.raw-dialog .seg-buttons button')];
    return { n: vak.length, maten: [...new Set(vak.map((r) => `${Math.round(r.left)}+${Math.round(r.width)}`))], over: tabs.filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent) };
  });
  ok(lijn.n > 40 && lijn.maten.length === 1, `alle ${lijn.n} regelaars even breed en links gelijk (${lijn.maten.join(' ')})`);
  ok(lijn.over.length === 0, `tabteksten overlappen niet (${lijn.over.join(', ')})`);
  for (const [i, o] of open0.entries()) if (o === 'false') await win.locator(`${RD} .fold-head`).nth(i).click();

  // tooncurve: gebieden
  await fold('Tooncurve');
  const tc = `${RD} .fold.open:has(.fold-head:has-text("Tooncurve"))`;
  await setNum(tc, 'Schaduwen', 80);
  await settled();
  const s1 = await stats();
  ok(dist(s0, s1) > 1, `tooncurve verandert de voorvertoning (${dist(s0, s1).toFixed(1)})`);
  // tooncurve: punten (punt slepen in de curve)
  await win.getByRole('radio', { name: 'Punten' }).click();
  await win.locator(`${tc} svg.curves`).scrollIntoViewIfNeeded();
  const box = await win.locator(`${tc} svg.curves`).boundingBox();
  await win.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await win.mouse.down();
  await win.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.3, { steps: 6 });
  await win.mouse.up();
  await settled();
  const s2 = await stats();
  ok(s2[1] > s1[1] + 2, `puntcurve omhoog maakt lichter (${s1[1].toFixed(0)} → ${s2[1].toFixed(0)})`);
  // kanaal rood: kleurassen van cyaan naar rood
  await win.locator(`${tc} .channel-chip:has-text("Rood")`).click();
  ok((await win.locator(`${tc} .curve-wrap.ch-r .curve-ramp-h`).count()) === 1, 'rood kanaal toont de kleuras cyaan → rood');
  await shot(win, 'rawlook-01b-curve-rood');
  await win.locator(`${tc} .channel-chip:has-text("RGB")`).click();
  await shot(win, 'rawlook-01-tooncurve');

  // kleurmixer: alle kleuren ontzadigen via verzadiging
  await fold('Kleurmixer');
  const mx = `${RD} .fold.open:has(.fold-head:has-text("Kleurmixer"))`;
  await win.locator(mx).getByRole('radio', { name: 'Verzadiging' }).click();
  for (const b of ['Rood', 'Oranje', 'Geel', 'Groen', 'Aqua', 'Blauw', 'Paars', 'Magenta']) await setNum(mx, b, -100);
  await settled();
  const s3 = await stats();
  const spread = (s) => Math.max(...s) - Math.min(...s);
  ok(spread(s3) < spread(s2) * 0.7 + 0.5, `kleurmixer ontzadigt (kleurspreiding ${spread(s2).toFixed(1)} → ${spread(s3).toFixed(1)})`);
  for (const b of ['Rood', 'Oranje', 'Geel', 'Groen', 'Aqua', 'Blauw', 'Paars', 'Magenta']) await setNum(mx, b, 0);
  await settled();
  await shot(win, 'rawlook-02-mixer');

  // puntkleur: kleur kiezen in de foto, luminantie omlaag
  await fold('Puntkleur');
  const pcs = `${RD} .fold.open:has(.fold-head:has-text("Puntkleur"))`;
  await win.locator(pcs).getByRole('button', { name: '+ Kleur kiezen' }).click();
  const cv = await win.locator(`${RD} .raw-preview canvas`).boundingBox();
  await win.locator('.pick-overlay').click({ position: { x: cv.width * 0.5, y: cv.height * 0.5 } });
  await win.waitForSelector(`${pcs} .swatch`, { timeout: 10000 });
  ok((await win.locator(`${pcs} .swatch`).count()) === 1, 'puntkleur gekozen uit de foto');
  const before = await stats();
  await setNum(pcs, 'Luminantie', -100);
  await settled();
  const s4 = await stats();
  ok(dist(before, s4) > 0.3, `puntkleur verandert de foto (${dist(before, s4).toFixed(2)})`);
  // tweede kleur erbij
  await win.locator(pcs).getByRole('button', { name: '+ Kleur toevoegen' }).click();
  await win.locator('.pick-overlay').click({ position: { x: cv.width * 0.2, y: cv.height * 0.2 } });
  await win.waitForFunction(() => document.querySelectorAll('.raw-dialog .point-row .swatch').length === 2, null, { timeout: 10000 });
  const sw = await win.locator(`${pcs} .point-row .swatch`).first().boundingBox();
  ok(sw && sw.width >= 18 && sw.height >= 18, 'twee kleurvakjes zichtbaar naast de knop');
  ok((await win.locator(`${pcs} .point-current .big`).count()) === 1 && /Kleur 2 van 2/.test(await win.locator(`${pcs} .point-current`).textContent()), 'gekozen kleur getoond als vakje ("Kleur 2 van 2")');
  await shot(win, 'rawlook-03-puntkleur');

  // kleurgradatie: in het wiel klikken kleurt de middentonen
  await fold('Kleurgradatie');
  const g0 = await stats();
  const wheel = win.locator(`${RD} .color-wheel`);
  await wheel.scrollIntoViewIfNeeded();
  const wh = await wheel.boundingBox();
  await win.mouse.click(wh.x + wh.width * 0.5, wh.y + wh.height * 0.1); // boven = ~90°, geelgroen
  await settled();
  const g1 = await stats();
  ok(dist(g0, g1) > 1, `kleurgradatie verandert de kleur (${dist(g0, g1).toFixed(1)})`);
  await shot(win, 'rawlook-04-gradatie');

  // effecten: vignet maakt de hoeken donkerder, gloed
  await fold('Effecten');
  const fx = `${RD} .fold.open:has(.fold-head:has-text("Effecten"))`;
  const corner = () => ev(() => { const c = document.querySelector('.raw-preview canvas'); const d = c.getContext('2d').getImageData(2, 2, 10, 10).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i + 1]; return s / 100; });
  const c0 = await corner();
  await win.locator(`${fx} .slider:has(.slider-label:text-is("Hoeveelheid")) input[type=number]`).first().fill('-80');
  await settled();
  const c1 = await corner();
  ok(c1 < c0 - 2, `vignet maakt de hoeken donkerder (${c0.toFixed(0)} → ${c1.toFixed(0)})`);
  await setNum(fx, 'Gloed', 60);
  await settled();
  await shot(win, 'rawlook-05-effecten');

  // openen: alles bewaard op de RAW-laag
  await win.getByRole('button', { name: 'Openen', exact: true }).click();
  await win.waitForFunction(() => window.__yelu.activeDoc()?.state?.layers?.[0]?.raw, null, { timeout: 300000 });
  await waitIdle(win);
  const st = await ev(() => window.__yelu.activeDoc().state.layers[0].raw.settings);
  ok(st.curveShadows === 80 && st.pointCurve.length >= 3, 'tooncurve bewaard op de laag');
  ok(st.pointColors.length === 2 && st.pointColors[0].lumShift === -100 && st.pointColors[1].lumShift === 0, 'twee puntkleuren bewaard (eerste met luminantie -100)');
  ok(st.gradeMidtones.sat > 50 && st.vignetteAmount === -80 && st.glow === 60, 'kleurgradatie en effecten bewaard');
  await shot(win, 'rawlook-06-geopend');
} catch (e) {
  ok(false, 'onverwachte fout: ' + e.message);
  await shot(win, 'rawlook-fout').catch(() => {});
}
ok(errors.length === 0, 'geen fouten in de console' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
console.log(failed() ? `${failed()} controle(s) mislukt` : 'Alle controles van het RAW-venster (fase 4) geslaagd.');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
