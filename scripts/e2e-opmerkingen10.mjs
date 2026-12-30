// End-to-end test: opmerkingen van de gebruiker bij 0.11.0 (menu's, bibliotheekknop, snelmasker, kopiëren).
import { ok, waitIdle, shot } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('opmerkingen10', async ({ win, ev, change, open }) => {
  const box = (s) => win.locator(s).first().boundingBox();
  await open();
  for (const [w, h] of [[1536, 816], [1000, 640], [1500, 1100]]) {
    const name = `${w}×${h}`;
    await win.setViewportSize({ width: w, height: h });
    await win.waitForTimeout(300);
    // vensterknoppen van Windows: 138 px rechts
    const lib = await box('.view-switch');
    ok(lib.x + lib.width <= w - 138, `${name}: bibliotheek/bewerken blijft links van de vensterknoppen (${Math.round(lib.x + lib.width)} ≤ ${w - 138})`);
    const over = await ev(() => { const m = document.querySelector('.menubar'); return m.scrollWidth - m.clientWidth; });
    ok(over <= 0, `${name}: menubalk past`);
    // werkbalk
    const t = await ev(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect(), bar = r('.toolbar'), q = r('.quick-btn'), c = r('.color-well');
      const tools = [...document.querySelectorAll('.toolbar-tools .tool-btn')].map((b) => b.getBoundingClientRect());
      return { q: q.bottom, bar: bar.bottom, cb: c.bottom, qt: q.top, ct: c.top, last: Math.max(...tools.map((b) => b.bottom)), n: tools.length };
    });
    ok(t.q <= t.bar && t.cb <= t.bar && t.last <= Math.min(t.ct, t.qt), `${name}: gereedschappen, kleuren en snelmasker staan los van elkaar binnen de balk (${JSON.stringify(t)})`);
    // verwisselpijl: zichtbaar, groot genoeg en werkt
    const kleuren = () => ev(() => { const u = window.__yelu.ui(); return [u.fg, u.bg]; });
    const sw = await box('.mini-btn.swap'), k0 = await kleuren();
    await win.locator('.mini-btn.swap').click();
    const k1 = await kleuren();
    ok(sw.width >= 18 && sw.height >= 18 && k0[0] !== k0[1] && k1[0] === k0[1] && k1[1] === k0[0], `${name}: verwisselpijl wisselt de kleuren (${k0} wordt ${k1})`);
    await win.locator('.mini-btn.swap').click(); // en weer terug
    // elk menu volledig bereikbaar
    const titles = win.locator('.menu-title');
    for (let i = 0; i < (await titles.count()); i++) {
      await titles.nth(i).dispatchEvent('mousedown');
      await win.waitForSelector('.menu-pop');
      const b = await box('.menu-pop');
      const label = await titles.nth(i).innerText();
      await ev(() => { const s = document.querySelector('.menu-scroll'); s.scrollTop = s.scrollHeight; });
      // de pijl onderaan verdwijnt zodra het einde in beeld is
      await win.waitForFunction(() => !document.querySelector('.menu-more.down'), null, { timeout: 5000 });
      const last = await ev(() => { const l = [...document.querySelectorAll('.menu-scroll > *')].at(-1).getBoundingClientRect(); const e = document.elementFromPoint(l.x + 40, l.y + l.height / 2); return { bottom: l.bottom, hit: !!e?.closest('.menu-item') }; });
      if (b.y + b.height > h || last.bottom > h || !last.hit) ok(false, `${name}: menu ${label} loopt van het scherm (${b.y + b.height}, ${JSON.stringify(last)})`);
      const subs = win.locator('.menu-scroll .has-sub');
      for (let k = 0; k < (await subs.count()); k++) {
        await subs.nth(k).hover();
        await win.mouse.move(...(await subs.nth(k).boundingBox().then((r) => [r.x + 30, r.y + r.height / 2])));
        await win.waitForSelector('.menu-fixed', { timeout: 5000 });
        const s = await box('.menu-fixed');
        if (!s || s.y < 0 || s.y + s.height > h || s.x + s.width > w) ok(false, `${name}: submenu ${await subs.nth(k).innerText()} loopt van het scherm ${JSON.stringify(s)}`);
      }
      if (w === 1536 && i === 1) { await ev(() => { document.querySelector('.menu-scroll').scrollTop = 0; }); await win.waitForTimeout(80); await shot(win, 'opm-menu'); }
      if (w === 1000 && i === 1) { await ev(() => { document.querySelector('.menu-scroll').scrollTop = 0; }); await win.waitForTimeout(80); await shot(win, 'opm-menu-klein'); }
      await win.keyboard.press('Escape');
    }
    ok(true, `${name}: alle menu's nagekeken`);
  }
  await win.setViewportSize({ width: 1536, height: 816 });
  // transformeren via het submenu
  await win.locator('.menu-title', { hasText: 'Bewerken' }).dispatchEvent('mousedown');
  await win.locator('.has-sub', { hasText: 'Transformeren' }).hover();
  await change(() => win.locator('.menu-fixed .menu-item', { hasText: '180° draaien' }).click());
  ok(true, 'draaien werkt vanuit het submenu');
  await win.keyboard.press('Control+z');
  await waitIdle(win);
  // bibliotheek: nog eens klikken gaat terug
  const lib = win.locator('.view-switch button').first();
  await lib.click();
  ok((await ev(() => window.__yelu.ui().view)) === 'library', 'bibliotheek opent');
  await shot(win, 'opm-bib');
  await lib.click();
  ok((await ev(() => window.__yelu.ui().view)) === 'edit', 'nog eens op Bibliotheek klikken gaat terug naar het bewerkscherm');
  // snelmasker
  await win.locator('.quick-btn').click();
  await win.waitForTimeout(400);
  await shot(win, 'opm-snelmasker');
  ok(await ev(() => !!window.__yelu.activeDoc().state.quickMask), 'snelmaskerknop werkt');
  await win.locator('.quick-btn').click();
  await win.waitForTimeout(400);
  // kopiëren met een lege laag gekozen
  await change(() => ev(() => void window.__yelu.run('layer.new')));

  await win.waitForTimeout(300);
  await win.keyboard.press('m');
  const { dragDoc } = await import('./e2e-lib.mjs');
  const solo = (x, y) => ev(async ([x, y]) => { const d = window.__yelu.activeDoc(); return [...await d.compositor.samplePixel(window.__yelu.compile(d.state, { solo: d.state.activeLayerId }), x, y)]; }, [x, y]);
  const photo = await ev(async () => { const d = window.__yelu.activeDoc(); return [...await d.compositor.samplePixel(window.__yelu.compile(d.state, {}), 300, 800)]; });
  const same = (a) => a[3] === 1 && [0, 1, 2].every((c) => Math.abs(a[c] - photo[c]) < 0.002);
  for (const how of ['Control+c', 'Control+j']) {
    await change(() => dragDoc(win, [[200, 700], [500, 900]]));
    const n = await ev(() => window.__yelu.activeDoc().state.layers.length);
    if (how === 'Control+c') {
      // meteen na elkaar: plakken wacht op de kopie
      await win.keyboard.press(how);
      await change(() => win.keyboard.press('Control+v'));
    } else await change(() => win.keyboard.press(how));
    ok((await ev(() => window.__yelu.activeDoc().state.layers.length)) === n + 1 && same(await solo(300, 800)) && (await solo(600, 800))[3] === 0, `${how}: lege laag gekozen, toch de selectie op een nieuwe laag, op dezelfde plaats`);
    if (how === 'Control+c') await shot(win, 'opm-kopie');
    await win.keyboard.press('Control+z');
    await waitIdle(win);
    await ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: d.state.layers[0].id }); });
  }
});
