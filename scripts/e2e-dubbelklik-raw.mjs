// End-to-end test: dubbelklikken in het RAW-venster (tooncurve: punten en gebieden).
// Gebruik: xvfb-run -a node scripts/e2e-dubbelklik-raw.mjs <raw-bestand>
import { ok, shot } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('dubbelklik-raw', async ({ win, ev, photo }) => {
  ev((p) => window.__yelu.openFiles([p]), photo).catch(() => {});
  await win.waitForSelector('.raw-dialog .raw-preview canvas', { timeout: 60000 });
  const tc = win.locator('.raw-dialog section.fold', { hasText: 'Tooncurve' });
  if (!(await tc.getAttribute('class')).includes('open')) await tc.locator('.fold-head').click();
  const dot = () => tc.locator('.fold-dot').count();
  const reg = tc.locator('label', { hasText: 'Hooglichten' });
  await reg.locator('input[type=range]').fill('60');
  ok((await dot()) === 1, 'gebied Hooglichten aangepast');
  await reg.locator('input[type=range]').dblclick();
  ok((await reg.locator('input[type=number]').inputValue()) === '0' && !(await dot()), 'dubbelklik zet het gebied op 0');

  await tc.locator('button', { hasText: 'Punten' }).click();
  await tc.getByRole('radio', { name: 'Rood' }).click();
  const svg = tc.locator('svg.curves');
  await svg.scrollIntoViewIfNeeded();
  const b = await svg.boundingBox();
  const p = (x, y) => [b.x + x * b.width, b.y + (1 - y) * b.height];
  await win.mouse.move(...p(0.5, 0.5));
  await win.mouse.down();
  await win.mouse.move(...p(0.5, 0.7), { steps: 5 });
  await win.mouse.up();
  await win.waitForTimeout(700);
  ok((await svg.locator('rect.pt').count()) === 3 && (await dot()) === 1, 'punt op de rode curve');
  await shot(win, 'dubbelklik-raw');
  await win.mouse.dblclick(...p(0.5, 0.7));
  await win.waitForTimeout(200);
  ok((await svg.locator('rect.pt').count()) === 2 && !(await dot()), 'dubbelklik maakt de rode curve weer recht');
});
