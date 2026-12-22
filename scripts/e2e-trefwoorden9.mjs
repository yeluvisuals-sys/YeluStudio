// End-to-end test fase 9: trefwoorden voorstellen in de bibliotheek.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-trefwoorden9.mjs <map met fruits.jpg en messi5.jpg>
import path from 'node:path';
import { launch, ok, failed, shot } from './e2e-lib.mjs';
const dir = path.resolve(process.argv[2]);
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
try {
  await ev((d) => window.yelu.libSave({ folders: [d], items: {}, collections: [] }), dir);
  await win.locator('.view-switch button', { hasText: 'Bibliotheek' }).click();
  await win.waitForFunction(() => document.querySelectorAll('.lib-cell img').length >= 2, null, { timeout: 60000 });
  const cell = (n) => win.locator(`.lib-cell[title="${n}"]`);
  await cell('fruits.jpg').click();
  await win.locator('.lib-suggest').click();
  await win.waitForSelector('.lib-tags .link', { timeout: 60000 });
  const chips = () => win.locator('.lib-tags button').allTextContents();
  let c = await chips();
  ok(c[0] === '+ fruit', `voorstellen: ${c.join(' ')}`);
  await win.locator('.lib-tags button', { hasText: '+ fruit' }).click();
  ok((await win.locator('.lib-kw input').inputValue()) === 'fruit', 'aangeklikt woord staat bij de trefwoorden');
  ok(!(await chips()).includes('+ fruit'), 'woord verdwijnt uit de voorstellen');
  await cell('messi5.jpg').click({ modifiers: ['Control'] });
  await win.locator('.lib-suggest').click();
  await win.waitForSelector('.lib-tags .link', { timeout: 60000 });
  c = await chips();
  ok(c.some((x) => /voetbal \(1\)/.test(x)), `meer foto's tegelijk: ${c.join(' ')}`);
  await shot(win, 'trefwoorden9');
  await win.locator('.lib-tags button', { hasText: 'voetbal' }).click();
  const items = await ev(async () => { await new Promise((r) => setTimeout(r, 1200)); return (await window.yelu.libLoad()).items; });
  const kw = Object.fromEntries(Object.entries(items).map(([k, v]) => [k.split('/').pop(), v.keywords]));
  ok(kw['messi5.jpg']?.join() === 'voetbal' && kw['fruits.jpg']?.join() === 'fruit', `bewaard per foto: ${JSON.stringify(kw)}`);
  ok(!errors.length, `geen fouten ${errors.slice(0, 2)}`);
} catch (e) {
  ok(false, String(e?.stack ?? e).slice(0, 500));
  await shot(win, 'trefwoorden9-fout').catch(() => {});
}
await app.close();
process.exit(failed() ? 1 : 0);
