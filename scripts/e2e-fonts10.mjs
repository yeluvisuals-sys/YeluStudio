// End-to-end test: meegeleverde lettertypes en de keuzelijst.
// Gebruik: xvfb-run -a -s "-screen 0 1536x816x24" node scripts/e2e-fonts10.mjs <foto>
import { suite } from './e2e-suite10.mjs';
import { ok, waitIdle, shot, docToPage } from './e2e-lib.mjs';
import fs from 'node:fs';

const list = JSON.parse(fs.readFileSync(new URL('../src/renderer/doc/fontList.json', import.meta.url), 'utf8'));

await suite('fonts10', async ({ win, ev, change, open }) => {
  await open();
  const label = () => ev(() => { const d = window.__yelu.activeDoc(); return { ...d.activeLayer.text, bounds: d.activeLayer.smart.bounds }; });
  const size = await ev(() => { const s = window.__yelu.activeDoc().state; return [s.width, s.height]; });
  await win.keyboard.press('t');

  // keuzelijst: zoeken, kiezen met Enter, meteen verder typen
  const at = await docToPage(win, size[0] * 0.1, size[1] * 0.4);
  await win.mouse.click(at[0], at[1]);
  await win.waitForSelector('.text-box:focus');
  await win.keyboard.type('Yelu 911');
  const ms = await ev(async () => {
    const t = performance.now();
    document.querySelector('.font-btn').click();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    const shown = performance.now() - t;
    await document.fonts.ready;
    return [Math.round(shown), Math.round(performance.now() - t)];
  });
  ok(ms[0] < 1000, `lijst met ${list.length} lettertypes staat er na ${ms[0]} ms, voorbeelden na ${ms[1]} ms`);
  await win.waitForSelector('.font-pop input:focus');
  await win.waitForTimeout(800);
  await shot(win, 'fonts10-01-lijst');
  const box = await win.locator('.font-pop').boundingBox();
  const view = await ev(() => [innerWidth, innerHeight]);
  ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= view[0] && box.y + box.height <= view[1], 'de lijst past op het scherm');
  const loaded = await ev(() => new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family)).size);
  ok(loaded > 0 && loaded < list.length, `lettertypes laden pas als ze (bijna) in beeld zijn (${loaded})`);
  await win.click('.font-styles button:has-text("Handschrift")');
  await win.waitForTimeout(500);
  await shot(win, 'fonts10-01b-stijl');
  ok((await win.locator('.font-group').allTextContents()).join() === 'Handschrift', 'stijlknop toont alleen die stijl');
  await win.keyboard.type('helvetica');
  await win.waitForTimeout(400);
  await shot(win, 'fonts10-01c-helvetica');
  ok((await win.locator('.font-row[title="TeX Gyre Heros"]').count()) === 1, 'zoeken op Helvetica toont vrije alternatieven');
  await win.locator('.font-pop input').fill('');
  await win.keyboard.type('monoton');
  await win.keyboard.press('Enter');
  await win.waitForSelector('.text-box:focus');
  await win.keyboard.type('!');
  await win.waitForTimeout(500);
  await shot(win, 'fonts10-02-typen');
  await change(() => win.keyboard.press('Control+Enter'));
  let L = await label();
  ok(L.font === 'Monoton' && L.content === 'Yelu 911!', `tekstlaag in Monoton (${L.font}, ${L.content})`);
  const mono = L.bounds;
  await shot(win, 'fonts10-03-laag');

  // een lettertype dat nog nooit in beeld was: de laag moet meteen de juiste vorm hebben
  const choose = (name) => change(async () => {
    await win.click('.font-btn');
    await win.keyboard.type(name);
    await win.keyboard.press('Enter');
  });
  await choose('Press Start 2P');
  L = await label();
  ok(L.font === 'Press Start 2P' && Math.abs(L.bounds.w - mono.w) > 5, `andere vorm in Press Start 2P (${mono.w} -> ${L.bounds.w})`);
  // niet in de lijst: naam zelf intypen
  await choose('Mijn Eigen Font');
  ok((await label()).font === 'Mijn Eigen Font', 'zelf getypte naam blijft mogelijk');

  // Escape sluit alleen de lijst
  await win.click('.font-btn');
  await win.keyboard.press('Escape');
  ok((await win.locator('.font-pop').count()) === 0, 'Escape sluit de lijst');

  // hetzelfde lijstje in het exportvenster (watermerk), boven het venster
  await ev(() => window.__yelu.run('file.export'));
  await win.locator('.export-dialog select').filter({ has: win.locator('option[value="none"]') }).selectOption('text');
  await win.click('.export-dialog .font-btn');
  await win.keyboard.type('orbi');
  await win.waitForTimeout(300);
  await shot(win, 'fonts10-04-watermerk');
  await win.click('.font-row[title="Orbitron"]');
  ok((await win.locator('.export-dialog .font-btn span').textContent()) === 'Orbitron', 'lettertype van het watermerk gekozen');
  await win.click('.export-dialog .font-btn');
  await win.keyboard.press('Escape');
  ok((await win.locator('.export-dialog').count()) === 1, 'Escape laat het exportvenster open');

  // aanmelden bij het starten kost bijna niets
  const reg = await ev((list) => {
    const t = performance.now();
    for (const f of list) for (const a of f.faces) new FontFace(f.name + ' x', 'url("./x")', { weight: a.weight });
    return performance.now() - t;
  }, list);
  ok(reg < 200, `alle bestanden aanmelden duurt ${reg.toFixed(1)} ms`);

  // elk bestand laadt, en elk lettertype tekent anders dan de reserve
  const bad = await ev(async (list) => {
    const bad = [];
    const g = new OffscreenCanvas(900, 120).getContext('2d', { willReadFrequently: true });
    const draw = (css) => {
      g.clearRect(0, 0, 900, 120);
      g.font = css;
      g.fillText('Hág ëéïö€ 129', 5, 80);
      let h = 0;
      const d = g.getImageData(0, 0, 900, 120).data;
      for (let i = 3; i < d.length; i += 4) h = (h * 31 + d[i]) | 0;
      return h;
    };
    const base = draw('400 60px sans-serif');
    for (const f of list) for (const [st, w] of [['normal', 400], ['normal', 700], ['italic', 400]]) {
      const css = `${st} ${w} 60px "${f.name}"`;
      const got = await document.fonts.load(css).catch((e) => bad.push(`${css}: ${e.message}`));
      if (!got?.length) bad.push(css + ' niet gevonden');
      else if (draw(css + ', sans-serif') === base) bad.push(css + ' valt terug');
    }
    for (const f of document.fonts) if (f.status === 'error') bad.push(f.family + ' fout');
    return bad;
  }, list);
  ok(!bad.length, `alle ${list.length} lettertypes laden en tekenen (${bad.slice(0, 5).join('; ')})`);
  await waitIdle(win);
});
