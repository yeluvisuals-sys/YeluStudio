// End-to-end test: dubbelklikken zet curvepunten en schuifregelaars terug naar hun standaardwaarde.
import { ok, settle, shot } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('dubbelklik', async ({ win, ev, change, run, open }) => {
  await open();
  const adj = () => ev(() => window.__yelu.activeDoc().activeLayer.adjust);
  const curve = async () => (await adj()).curves.rgb;
  await change(() => ev(() => void window.__yelu.run('adjust.curves')));
  const svg = win.locator('.adjust-props svg.curves');
  await svg.scrollIntoViewIfNeeded();
  const at = async (x, y) => { const b = await svg.boundingBox(); return [b.x + x * b.width, b.y + (1 - y) * b.height]; };
  const drag = async (from, to) => {
    await win.mouse.move(...(await at(...from)));
    await win.mouse.down();
    await win.mouse.move(...(await at(...to)), { steps: 5 });
    await win.mouse.up();
    await win.waitForTimeout(700); // geen dubbelklik met de volgende klik
  };
  const dbl = async (p) => { await win.mouse.dblclick(...(await at(...p))); await win.waitForTimeout(700); };

  await drag([0.5, 0.5], [0.5, 0.75]);
  await drag([0.25, 0.4], [0.25, 0.2]);
  ok((await curve()).length === 4, `twee punten gezet (${JSON.stringify(await curve())})`);
  await shot(win, 'dubbelklik-1-voor');
  await dbl([0.5, 0.75]);
  let c = await curve();
  ok(c.length === 3 && Math.abs(c[1][0] - 0.25) < 0.02, `dubbelklik haalt alleen dat punt weg (${JSON.stringify(c)})`);
  await run('edit.undo');
  c = await curve();
  ok(c.length === 4 && Math.abs(c[2][1] - 0.75) < 0.02, 'één keer ongedaan maken zet het punt terug');
  await dbl([0.5, 0.75]);
  await dbl([0.25, 0.2]);
  ok(JSON.stringify(await curve()) === '[[0,0],[1,1]]', 'daarna weer een rechte lijn');
  await drag([0.01, 0.01], [0.15, 0.1]);
  await drag([0.99, 0.99], [0.9, 0.8]);
  c = await curve();
  ok(c[0][0] > 0.1 && c[1][0] < 0.95, 'uiteinden versleept');
  await dbl([0.15, 0.1]);
  ok(JSON.stringify((await curve())[0]) === '[0,0]', 'zwartpunt terug in de hoek');
  await dbl([0.9, 0.8]);
  ok(JSON.stringify(await curve()) === '[[0,0],[1,1]]', 'witpunt terug in de hoek');
  await dbl([0.6, 0.6]);
  ok((await curve()).length === 3, 'dubbelklik op een lege plek laat het nieuwe punt staan');
  await shot(win, 'dubbelklik-2-na');

  // schuifregelaar met en zonder uitgestelde waarde
  const slider = (root, name) => win.locator(`${root} label`, { hasText: name }).first();
  const setRange = (l, v) => l.locator('input[type=range]').fill(String(v));
  await change(() => ev(() => void window.__yelu.run('adjust.exposure')));
  const ex = slider('.adjust-props', 'Belichting');
  await setRange(ex, 2);
  ok((await adj()).exposure === 2, 'belichting op 2');
  await ex.locator('input[type=number]').dblclick();
  ok((await adj()).exposure === 2, 'dubbelklik in het getalvak laat de waarde staan');
  await ex.locator('input[type=range]').dblclick({ position: { x: 5, y: 5 } });
  ok((await adj()).exposure === 0, 'dubbelklik op de regelaar zet belichting op 0');

  const op = win.locator('label.opacity[title^="Dekking"]');
  await setRange(op, 40);
  await op.locator('input[type=range]').dblclick();
  ok((await ev(() => window.__yelu.activeDoc().activeLayer.opacity)) === 1, 'laagdekking terug op 100%');

  // optiebalk: elk gereedschap zijn eigen standaard
  await ev(() => { const y = window.__yelu; y.setUi({ tool: 'brush' }); });
  const size = slider('.options-bar', 'Grootte');
  await setRange(size, 900);
  await size.locator('input[type=range]').dblclick({ position: { x: 12, y: 10 } });
  ok((await ev(() => window.__yelu.ui().brush.size)) === 60, 'penseelgrootte terug op 60');

  // venster: filter met onthouden waarde
  await ev(() => { const d = window.__yelu.activeDoc(); const l = d.state.layers.find((x) => x.kind === 'pixel'); d.setUiState({ activeLayerId: l.id, editMask: false }); });
  await ev(() => void window.__yelu.setUi({ dialog: 'filter', filterDialog: { id: 'gaussianBlur' } }));
  const rad = slider('.modal', 'Straal');
  await rad.waitFor();
  const def = await rad.locator('input[type=number]').inputValue();
  await setRange(rad, 60);
  await rad.locator('input[type=range]').dblclick();
  ok((await rad.locator('input[type=number]').inputValue()) === def, `filterstraal terug op ${def}`);
  await win.locator('.modal button', { hasText: 'Annuleren' }).click();

  // vormeigenschap die pas bij loslaten rekent (eerst de trage softwarevideokaart laten bijkomen)
  const t = Date.now();
  await settle(win);
  console.log(`     canvas tot rust na ${Date.now() - t} ms`);
  await ev(() => void window.__yelu.setUi({ tool: 'rectShape' }));
  const cb = await win.locator('.canvas-host').boundingBox();
  await change(async () => {
    await win.mouse.move(cb.x + 400, cb.y + 300);
    await win.mouse.down();
    await win.mouse.move(cb.x + 600, cb.y + 400, { steps: 4 });
    await win.mouse.up();
  }, 60000);
  const radius = () => ev(() => window.__yelu.activeDoc().activeLayer.shape.radius);
  const range = win.locator('label', { hasText: 'Hoeken' }).locator('input[type=range]');
  await range.scrollIntoViewIfNeeded();
  await change(() => range.click(), 60000);
  ok((await radius()) > 0, `hoeken afgerond (${await radius()})`);
  await win.waitForTimeout(700);
  await range.dblclick();
  await win.waitForFunction(() => !window.__yelu.activeDoc().activeLayer.shape.radius, null, { timeout: 20000 }).catch(() => {});
  ok(!(await radius()), 'hoeken meteen terug op 0');
});
