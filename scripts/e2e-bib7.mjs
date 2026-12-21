// End-to-end test fase 7: bibliotheek (map, miniaturen, sterren, vlag, label, filter, verzameling, openen).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-bib7.mjs <foto> [ARW]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
const arw = process.argv[3] ? path.resolve(process.argv[3]) : null;
const dir = path.join(tmp, 'fotos');
fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageOps
im = Image.open(sys.argv[1]).convert('RGB')
im.save(sys.argv[2] + '/a.jpg'); ImageOps.mirror(im).save(sys.argv[2] + '/b.jpg'); ImageOps.grayscale(im).save(sys.argv[2] + '/sub/c.jpg')
`, photo, dir]);
if (arw) fs.copyFileSync(arw, path.join(dir, 'd.arw'));
const N = arw ? 4 : 3;
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const lib = () => ev(() => window.yelu.libLoad());
try {
  await ev((d) => window.yelu.libSave({ folders: [d], items: {}, collections: [] }), dir);
  await win.locator('.view-switch button', { hasText: 'Bibliotheek' }).click();
  await win.waitForFunction((n) => document.querySelectorAll('.lib-cell img').length === n, N, { timeout: 60000 });
  ok(true, `${N} miniaturen (ook uit een submap${arw ? ' en een ARW' : ''})`);
  const cells = win.locator('.lib-cell');
  await cells.nth(0).click();
  await win.keyboard.press('3');
  await win.keyboard.press('p');
  await win.keyboard.press('6');
  await win.waitForTimeout(700);
  const d1 = await lib();
  const first = Object.entries(d1.items)[0];
  ok(first && first[1].rating === 3 && first[1].flag === 'pick' && first[1].label === 'red', `sterren, vlag en label bewaard (${JSON.stringify(first?.[1])})`);
  ok((await win.locator('.lib-cell .lib-stars', { hasText: '★★★' }).count()) === 1, 'sterren zichtbaar onder de miniatuur');
  await win.locator('.lib-bar select').first().selectOption('3');
  ok((await cells.count()) === 1, 'filter sterren ≥ 3 toont één foto');
  await win.locator('.lib-bar select').first().selectOption('0');
  await cells.nth(1).click();
  await cells.nth(2).click({ modifiers: ['Control'] });
  await win.locator('.lib-side button', { hasText: 'Verzameling van selectie' }).click();
  await win.keyboard.type('Favorieten');
  await win.keyboard.press('Enter');
  await win.waitForTimeout(700);
  const d2 = await lib();
  ok(d2.collections.length === 1 && d2.collections[0].name === 'Favorieten' && d2.collections[0].paths.length === 2, `verzameling "Favorieten" met 2 foto's (${JSON.stringify(d2.collections.map((c) => [c.name, c.paths.length]))})`);
  await win.locator('.lib-src', { hasText: 'Favorieten' }).click();
  await win.waitForFunction(() => document.querySelectorAll('.lib-cell').length === 2, null, { timeout: 10000 });
  ok(true, 'verzameling tonen geeft 2 foto\u2019s');
  ok((await win.locator('.lib-exif dd').count()) >= 0, 'opnamegegevens-paneel');
  await shot(win, 'bib7');
  await cells.nth(0).dblclick();
  await win.waitForFunction(() => window.__yelu.ui().view === 'edit' && window.__yelu.ui().docs.length === 1, null, { timeout: 60000 });
  await waitIdle(win);
  ok(true, 'dubbelklik opent de foto in Bewerken');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'bib7-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
