// Blok 6: werkruimtes, navigator, info met meetpunten, stalen, meetlat, notities en het tweede venster.
import { suite } from './e2e-suite10.mjs';
import { waitIdle, shot, ok } from './e2e-lib.mjs';

await suite('werkruimte6', async ({ app, win, ev, run, open, change }) => {
  await win.setViewportSize({ width: 1536, height: 816 }).catch(() => {});
  await open();
  const st = () => ev(() => { const s = window.__yelu.activeDoc().state; return { w: s.width, h: s.height, notes: s.notes ?? [], samplers: s.samplers ?? [] }; });
  const menu = async (...names) => {
    await win.locator('.menu-title', { hasText: names[0] }).dispatchEvent('mousedown');
    for (const n of names.slice(1, -1)) await win.locator('.menu-item.has-sub', { hasText: n }).hover();
    await win.locator('.menu-item', { hasText: names.at(-1) }).last().click();
  };
  const tabs = () => win.locator('.dv-default-tab, .dv-tab').allInnerTexts().then((l) => [...new Set(l.map((t) => t.trim()))]);
  const go = (id) => ev((i) => void window.__yelu.run(i), id);
  const host = await win.locator('.canvas-host').boundingBox();
  const at = async (x, y) => { const p = await ev(([x, y]) => window.__yelu.toScreen(x, y), [x, y]); return [host.x + p[0], host.y + p[1]]; };

  // ---- werkruimtes ----
  await menu('Venster', 'Werkruimte', 'Kleur en toon');
  await win.waitForTimeout(400);
  ok((await tabs()).includes('Info'), `Kleur en toon toont Info (${await tabs()})`);
  await shot(win, 'werk6-kleur');
  await menu('Venster', 'Werkruimte', 'Ontwerp');
  await win.waitForTimeout(300);
  ok((await tabs()).includes('Stalen'), `Ontwerp toont Stalen (${await tabs()})`);
  await menu('Venster', 'Histogram');
  await win.waitForTimeout(200);
  ok(!(await tabs()).includes('Histogram'), 'paneel dicht via het menu');
  await go('window.saveWorkspace');
  await win.getByLabel('Naam').fill('Mijn indeling');
  await win.getByRole('button', { name: 'Bewaren', exact: true }).click();
  await menu('Venster', 'Werkruimte', 'Standaard');
  await win.waitForTimeout(300);
  ok((await tabs()).includes('Histogram') && !(await tabs()).includes('Stalen'), `Standaard teruggezet (${await tabs()})`);
  await menu('Venster', 'Werkruimte', 'Mijn indeling');
  await win.waitForTimeout(300);
  ok((await tabs()).includes('Stalen') && !(await tabs()).includes('Histogram'), 'eigen werkruimte terug');
  await win.locator('.menu-title', { hasText: 'Venster' }).dispatchEvent('mousedown');
  await shot(win, 'werk6-menu');
  await win.keyboard.press('Escape');
  await menu('Venster', 'Werkruimte', 'Standaard');

  // ---- navigator ----
  await win.locator('[data-flyout=navigator]').click();
  await win.waitForTimeout(1200);
  await waitIdle(win);
  await go('view.actual');
  const nav = await win.getByTestId('navigator').boundingBox();
  await win.mouse.click(nav.x + nav.width * 0.75, nav.y + nav.height * 0.25);
  const v = await ev(() => { const d = window.__yelu.activeDoc(); return [d.view.cx / d.state.width, d.view.cy / d.state.height, d.view.zoom]; });
  ok(Math.abs(v[0] - 0.75) < 0.02 && Math.abs(v[1] - 0.25) < 0.02 && v[2] === 1, `navigator springt naar de plek (${v.map((x) => x.toFixed(2))})`);
  await shot(win, 'werk6-navigator');
  const strip = await win.locator('.flyout-btn').last().boundingBox(), bar = await win.locator('.statusbar').boundingBox();
  ok(strip.y + strip.height <= bar.y, 'alle knoppen van de strook passen');
  await win.locator('.flyout-head button[title^=Vastzetten]').click();
  await win.waitForTimeout(300);
  ok((await tabs()).includes('Navigator') && !(await win.locator('.flyout').count()), 'navigator vastgezet bij de panelen');
  await go('view.fit');

  // ---- info en meetpunten ----
  await ev(() => window.__yelu.run('panel:info'));
  await ev(() => window.__yelu.setUi({ tool: 'eyedropper' }));
  const [mx, my] = await at(800, 500);
  await win.mouse.move(mx - 5, my);
  await win.mouse.move(mx, my, { steps: 3 });
  await win.waitForTimeout(1500);
  const grid = await win.locator('.info-panel .info-grid').first().innerText();
  const cells = grid.split(/\s+/);
  ok(cells.filter((c) => c === '–').length === 0 && /C\s+\d+ %/.test(grid), `info toont RGB, HSB, Lab en CMYK (${cells.join(' ')})`);
  for (const [x, y] of [[800, 500], [300, 200]]) { const p = await at(x, y); await win.keyboard.down('Shift'); await win.mouse.click(...p); await win.keyboard.up('Shift'); }
  await win.waitForTimeout(900);
  ok((await st()).samplers.length === 2 && (await win.locator('[data-sampler]').count()) === 2, 'twee meetpunten');
  const s0 = await win.locator('[data-sampler="1"]').innerText();
  await run('adjust.exposure');
  await ev(() => { const d = window.__yelu.activeDoc(), l = d.activeLayer; d.setAdjust(l.id, { ...l.adjust, exposure: 1 }, null); });
  await win.waitForTimeout(3500);
  ok((await win.locator('[data-sampler="1"]').innerText()) !== s0, 'meetpunt volgt een aanpassing');
  await shot(win, 'werk6-info');
  await run('edit.undo'); await run('edit.undo');
  await win.keyboard.press('Escape');

  // ---- stalen ----
  await win.locator('.flyout-btn[data-flyout=swatches]').click();
  await win.locator('.swatch-chip[aria-label=Oranje]').click();
  await win.locator('.swatch-chip[aria-label=Marineblauw]').click({ modifiers: ['Alt'] });
  const cols = await ev(() => [window.__yelu.ui().fg, window.__yelu.ui().bg]);
  ok(cols[0] === '#fb8c00' && cols[1] === '#1e3a8a', `stalen kiezen voor- en achtergrond (${cols})`);
  await win.getByRole('button', { name: 'Voorgrondkleur bewaren' }).click();
  await win.getByLabel('Naam van de staal').fill('Huisstijl');
  await win.keyboard.press('Enter');
  await win.waitForTimeout(200);
  const kept = await ev(() => window.yelu.getLibrary('swatches'));
  ok(kept.length === 1 && kept[0].name === 'Huisstijl', 'eigen staal bewaard op schijf');
  await shot(win, 'werk6-stalen');
  await win.locator('.flyout-head button[title^=Sluiten]').click();

  // ---- meetlat en rechtzetten ----
  await ev(() => window.__yelu.setUi({ tool: 'measure' }));
  const a = await at(200, 500), b = await at(1200, 540);
  await win.mouse.move(...a); await win.mouse.down(); await win.mouse.move(...b, { steps: 4 }); await win.mouse.up();
  const text = await win.locator('.options-bar').innerText();
  ok(/Hoek\s+-2,[23]°/.test(text), `meetlat: ${text.replace(/\s+/g, ' ').slice(0, 110)}`);
  await shot(win, 'werk6-meetlat');
  await change(() => win.getByRole('button', { name: 'Rechtzetten langs deze lijn' }).click(), 60000);
  const s1 = await st();
  ok(s1.w < 1600 && s1.w > 1400 && s1.samplers.length >= 1, `rechtgezet en bijgesneden (${s1.w} × ${s1.h}), meetpunten mee (${s1.samplers.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)})`);
  await run('edit.undo');

  // ---- notities ----
  await go('view.fit');
  await ev(() => window.__yelu.setUi({ tool: 'note' }));
  const p9 = await at(900, 300);
  await change(() => win.mouse.click(...p9));
  await win.getByLabel('Tekst van de notitie').fill('Deze tak nog wegwerken');
  await shot(win, 'werk6-notitie');
  await change(() => win.keyboard.press('Escape'));
  ok((await st()).notes[0]?.text === 'Deze tak nog wegwerken', 'notitie bewaard');
  const pin = await win.locator('[data-note="1"]').boundingBox();
  await win.mouse.move(pin.x + 11, pin.y + 11); await win.mouse.down(); await win.mouse.move(pin.x + 111, pin.y + 61, { steps: 5 }); await win.mouse.up();
  const n1 = (await st()).notes[0];
  ok(n1.x > 950 && n1.y > 330, `notitie versleept (${Math.round(n1.x)},${Math.round(n1.y)})`);
  await run('edit.undo');
  ok(Math.abs((await st()).notes[0].x - 900) < 3, 'verslepen ongedaan');

  // ---- tweede venster ----
  const wait = app.waitForEvent('window');
  await go('window.second');
  const w2 = await wait;
  const probe = async (good) => { let r; for (let i = 0; i < 60; i++) { r = await ev(() => window.__yelu.secondProbe(0.5, 0.5)); if (good(r)) break; await win.waitForTimeout(250); } return r; };
  const pr = await probe((r) => r?.px[3] === 255);
  ok(pr && pr.px[3] === 255 && pr.px[0] + pr.px[1] + pr.px[2] > 30, `tweede venster toont de foto (${JSON.stringify(pr)})`);
  await shot(w2, 'werk6-tweede');
  await w2.getByRole('button', { name: '100 %' }).click();
  ok((await probe((r) => r.zoom.startsWith('100'))).zoom.startsWith('100') && (await ev(() => window.__yelu.activeDoc().view.zoom)) !== 1, 'eigen zoom, los van het hoofdvenster');
  await win.waitForTimeout(3000);
  const before = (await ev(() => window.__yelu.secondProbe(0.5, 0.5))).px;
  await run('adjust.invert');
  const after = (await probe((r) => Math.abs(r.px[0] - before[0]) > 20)).px;
  ok(Math.abs(after[0] - before[0]) > 20, `wijziging meteen te zien (${before} → ${after})`);
  await go('window.second');
  await win.waitForTimeout(400);
  ok(app.windows().length === 1, 'tweede venster dicht');
});
