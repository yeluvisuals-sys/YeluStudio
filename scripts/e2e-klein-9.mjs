// Kleine functies, deel 9: rekenen in vakken, linialen, hulplijnen, zoeken en vervangen, foto's naast elkaar, eigen gereedschapsbalk.
import { ok, shot, canvasBox, waitIdle } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('klein-9', async ({ win, ev, change, run, open }) => {
  await open();
  const act = (id) => ev((i) => void window.__yelu.run(i), id);
  const guides = () => ev(() => window.__yelu.activeDoc().state.guides);

  // hulplijn op een precieze plaats, met een som in het getalvak
  await act('view.newGuide');
  const pos = win.getByLabel('Plaats', { exact: true });
  await pos.fill('1200');
  await pos.press('End');
  await win.keyboard.press('/');
  await win.locator('.sum-box').waitFor();
  await win.keyboard.type('4+10');
  await win.keyboard.press('Enter');
  ok((await pos.inputValue()) === '310', `som in een getalvak (${await pos.inputValue()})`);
  await change(() => win.getByRole('button', { name: 'Plaatsen', exact: true }).click());
  ok(String((await guides()).v) === '310', `hulplijn op 310 (${JSON.stringify(await guides())})`);

  // indeling
  await act('view.guideLayout');
  await win.getByLabel('Kolommen').fill('3');
  await win.getByLabel('Rijen').fill('0');
  await win.getByLabel('Marge rondom').fill('60');
  await shot(win, 'klein9-indeling');
  await change(() => win.getByRole('button', { name: 'Plaatsen', exact: true }).click());
  { const g = await guides(); ok(String(g.v) === '60,420,780,1140' && String(g.h) === '60,615', `indeling in kolommen (${JSON.stringify(g)})`); }

  // linialen in cm via rechtsklik
  if (!(await ev(() => window.__yelu.ui().showRulers))) await act('view.rulers');
  const b = await canvasBox(win);
  await win.mouse.click(b.x + 300, b.y + 8, { button: 'right' });
  await win.getByText('Centimeter').click();
  ok((await ev(() => [window.__yelu.ui().rulerUnit, JSON.parse(localStorage.getItem('yelu.keuzes')).rulerUnit])).join() === 'cm,cm', 'liniaal in cm, en bewaard');
  await win.waitForTimeout(300);
  await shot(win, 'klein9-liniaal');

  // tekst: punten, zoeken en vervangen
  for (const [content, y] of [['Te koop: auto en Auto', 100], ['autoweg', 300]]) await change(() => ev(async ([content, y]) => { const T = await window.__yelu.textOps(); await T.addTextLayer(window.__yelu.activeDoc(), { ...T.DEFAULT_TEXT_STYLE, content, x: 100, y, size: 60, color: '#ffffff', vertical: false }); }, [content, y]));
  await ev(() => window.__yelu.setUi({ tool: 'text' }));
  await win.getByLabel('Eenheid van de tekstgrootte').selectOption('pt');
  const size = win.locator('.options-bar label', { hasText: 'Grootte' }).locator('input');
  ok((await size.inputValue()) === '14.4', `60 px is 14,4 pt bij 300 ppi (${await size.inputValue()})`);
  await size.fill('12*2');
  await change(() => size.press('Enter'));
  ok((await ev(() => window.__yelu.activeDoc().activeLayer.text.size)) === 100, 'som in de optiebalk: 24 pt is 100 px');
  const texts = () => ev(() => window.__yelu.activeDoc().state.layers.filter((l) => l.text).map((l) => l.text.content).sort().join('|'));
  await act('text.find');
  await win.getByLabel('Zoeken', { exact: true }).fill('auto');
  await win.getByLabel('Vervangen door').fill('wagen');
  await win.getByLabel('Alleen hele woorden').check();
  await shot(win, 'klein9-zoeken');
  await change(() => win.getByRole('button', { name: 'Alles vervangen' }).click());
  ok((await texts()) === 'Te koop: wagen en wagen|autoweg', `alles vervangen (${await texts()})`);
  await win.getByLabel('Alleen hele woorden').uncheck();
  await change(() => win.getByRole('button', { name: 'Vervangen', exact: true }).click());
  ok(/wagenweg/.test(await texts()), `één vervangen (${await texts()})`);
  await win.keyboard.press('Escape');
  await ev(() => window.__yelu.setUi({ dialog: null }));

  // twee foto's naast elkaar
  await run('image.duplicate').catch(() => {});
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 2);
  await waitIdle(win);
  await act('view.sideBySide');
  await win.locator('.compare-view').waitFor();
  await ev(() => { const d = window.__yelu.activeDoc(); d.setView({ ...d.view, zoom: 1.5, cx: 300, cy: 200 }); });
  const views = () => ev(() => window.__yelu.ui().docs.map((d) => [d.view.zoom, Math.round(d.view.cx), Math.round(d.view.cy)].join()));
  { const v = await views(); ok(v[0] === v[1] && v[0] === '1.5,300,200', `zelfde zoom en plek (${v.join(' / ')})`); }
  const h = await win.locator('.compare-host').boundingBox();
  await win.mouse.move(h.x + 200, h.y + 200); await win.mouse.down(); await win.mouse.move(h.x + 125, h.y + 200, { steps: 4 }); await win.mouse.up();
  { const v = await views(); ok(v[0] === v[1] && v[0] === '1.5,350,200', `slepen in de tweede foto schuift beide (${v.join(' / ')})`); }
  await win.waitForTimeout(600);
  await shot(win, 'klein9-naast');
  const a0 = await ev(() => window.__yelu.ui().activeId);
  await win.mouse.click(h.x + 200, h.y + 200);
  await win.waitForFunction((a) => window.__yelu.ui().activeId !== a, a0);
  ok((await ev(() => window.__yelu.ui().compare)) === a0, 'klikken wisselt van plaats');
  await win.getByLabel('Foto ernaast weghalen').click();
  ok((await win.locator('.compare-view').count()) === 0, 'tweede foto weer weg');

  // eigen gereedschapsbalk
  const n0 = await win.locator('.toolbar-tools .tool-group').count();
  await act('edit.toolbar');
  await win.locator('.toolbar-row label').first().locator('input').uncheck();
  await win.locator('.toolbar-row').nth(1).getByTitle('Omhoog').click();
  await shot(win, 'klein9-balk');
  await win.getByRole('button', { name: 'Klaar' }).click();
  const saved = await ev(() => JSON.parse(localStorage.getItem('yelu.keuzes')));
  ok(saved.hiddenTools.length === 1 && saved.toolOrder.length > 5, `balk aangepast en bewaard (${saved.hiddenTools})`);
  await win.getByLabel('Meer gereedschappen').click();
  await shot(win, 'klein9-meer');
  await win.locator('.menu-drop button, .context-menu button, [role=menuitem]').first().click();
  ok((await ev(() => window.__yelu.ui().tool)) === saved.hiddenTools[0], 'verborgen gereedschap via de knop onderaan');
  await act('edit.toolbar');
  await win.getByRole('button', { name: 'Terug naar standaard' }).click();
  await win.getByRole('button', { name: 'Klaar' }).click();
  ok((await win.locator('.toolbar-tools .tool-group').count()) === n0, 'terug naar de standaardbalk');
});
