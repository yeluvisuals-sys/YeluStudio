// Kleine functies, deel 1: rechtsklikmenu's, laag aanklikken, Alt+slepen, foto inslepen, toetsen, lagen koppelen.
import path from 'node:path';
import { ok, shot, dragDoc, docToPage, compositePixel, waitIdle } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('klein-1', async ({ win, ev, change, run, open, photo }) => {
  await open();
  const red = path.join(path.dirname(photo), 'rood.png');
  const st = () => ev(() => { const s = window.__yelu.activeDoc().state; return { names: s.layers.map((l) => l.name), active: s.activeLayerId, ids: s.layers.map((l) => l.id), sel: s.selectedIds ?? [], n: window.__yelu.activeDoc().history.index }; });
  const tool = (t) => ev((x) => window.__yelu.setUi({ tool: x }), t);
  const isRed = async (x, y) => { const c = await compositePixel(win, x, y); return c[0] > 0.6 && c[1] < 0.2; };

  // foto op het canvas laten vallen = laag; het pad komt normaal van Windows
  await change(() => ev((p) => void window.__yelu.placePaths([p]), red));
  let s = await st();
  ok(s.names.length === 2 && (await isRed(600, 337)), 'gesleepte foto staat als laag in het midden');

  // Ctrl+klik kiest de laag onder de muis
  await tool('move');
  const click = async (x, y, mods = [], button = 'left') => {
    const [px, py] = await docToPage(win, x, y);
    for (const m of mods) await win.keyboard.down(m);
    await win.mouse.click(px, py, { button });
    for (const m of mods) await win.keyboard.up(m);
    await win.waitForTimeout(3500);
    await waitIdle(win);
  };
  await click(100, 100, ['Control']);
  s = await st();
  ok(s.active === s.ids[1], 'Ctrl+klik op de achtergrond kiest de achtergrond');
  await click(600, 337, ['Control']);
  s = await st();
  ok(s.active === s.ids[0], 'Ctrl+klik op het rode vlak kiest die laag');

  // Alt+slepen = kopie, in één stap ongedaan te maken
  const n0 = s.n;
  await win.keyboard.down('Alt');
  await dragDoc(win, [[600, 337], [250, 200]]);
  await win.keyboard.up('Alt');
  await win.waitForTimeout(3000);
  await waitIdle(win);
  s = await st();
  ok(s.names.length === 3 && (await isRed(600, 337)) && (await isRed(250, 200)), 'Alt+slepen maakt een kopie en laat het origineel staan');
  ok(s.n === n0 + 1, `kopiëren en verplaatsen zijn één stap (${s.n - n0})`);

  // rechtsklik op de foto: lijst met lagen onder de muis
  await click(250, 200, [], 'right');
  await win.waitForSelector('.ctx-menu');
  let items = await win.locator('.ctx-menu .mi-label').allTextContents();
  ok(items[0].includes('kopie') && items.includes('Achtergrond') && items.includes('Vrije transformatie'), `menu met lagen: ${items.slice(0, 4).join(', ')}`);
  await shot(win, 'klein-1-menu');
  await win.locator('.ctx-menu .menu-item', { hasText: 'Achtergrond' }).first().click();
  s = await st();
  ok(s.active === s.ids[2] && (await win.locator('.ctx-menu').count()) === 0, 'kiezen in het menu kiest de laag en sluit het menu');

  // koppelen: samen bewegen
  await ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: d.state.layers[0].id, selectedIds: [d.state.layers[1].id] }); });
  await run('layer.link');
  await ev(() => { const d = window.__yelu.activeDoc(); d.setUiState({ activeLayerId: d.state.layers[0].id }); });
  await change(() => dragDoc(win, [[250, 200], [250, 260]]));
  ok((await isRed(600, 337 + 60 + 60)) && !(await isRed(600, 337 - 60)), 'gekoppelde lagen verplaatsen samen');

  // rechtsklik in het lagenpaneel, kleurlabel
  await win.locator('.layer-row').first().click({ button: 'right' });
  await win.waitForSelector('.ctx-menu');
  items = await win.locator('.ctx-menu .mi-label').allTextContents();
  ok(!items.some((t) => /^[a-z]+\.[a-zA-Z]+$/.test(t)), 'alle regels in het laagmenu hebben een naam');
  await shot(win, 'klein-1-laagmenu');
  await win.locator('.ctx-menu .menu-item', { hasText: 'Kleurlabel' }).hover();
  await win.locator('.ctx-menu .menu-item', { hasText: 'Groen' }).click();
  ok(await ev(() => window.__yelu.activeDoc().state.layers[0].label === 'green'), 'kleurlabel gezet');

  // Alt+klik op het oog: solo en terug
  const eye = win.locator('.layer-row .eye').first();
  await eye.click({ modifiers: ['Alt'] });
  ok((await ev(() => window.__yelu.activeDoc().state.layers.map((l) => l.visible).join())) === 'true,false,false', 'solo toont alleen deze laag');
  await eye.click({ modifiers: ['Alt'] });
  ok((await ev(() => window.__yelu.activeDoc().state.layers.map((l) => l.visible).join())) === 'true,true,true', 'nog eens solo zet alles terug');
  // over de ogen slepen
  const e0 = await eye.boundingBox(), e1 = await win.locator('.layer-row .eye').nth(1).boundingBox();
  await win.mouse.move(e0.x + 8, e0.y + 8);
  await win.mouse.down();
  await win.mouse.move(e1.x + 8, e1.y + 8, { steps: 6 });
  await win.mouse.up();
  ok((await ev(() => window.__yelu.activeDoc().state.layers.map((l) => l.visible).join())) === 'false,false,true', 'slepen over de ogen verbergt beide');
  await run('layer.deleteHidden');
  ok((await st()).names.length === 1, 'verborgen lagen verwijderd');
});
