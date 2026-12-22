// End-to-end test fase 8: selectiehulp in de bibliotheek (scherpte, reeksen, belichting, voorstel).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-cull8.mjs <foto> <andere foto>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, shot, tmp } from './e2e-lib.mjs';

const [p1, p2] = process.argv.slice(2).map((p) => path.resolve(p));
const dir = path.join(tmp, 'reeks');
fs.mkdirSync(dir, { recursive: true });
// reeks van 3 (scherp, iets verschoven, vaag), een losse foto en een overbelichte versie
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageFilter, ImageEnhance
a = Image.open(sys.argv[1]).convert('RGB'); a.thumbnail((2400, 2400))
w, h = a.size
a.save(sys.argv[3] + '/1.jpg', quality=92)
a.crop((20, 10, w, h)).resize((w, h)).save(sys.argv[3] + '/2.jpg', quality=92)
a.filter(ImageFilter.GaussianBlur(w / 400)).save(sys.argv[3] + '/3.jpg', quality=92)
b = Image.open(sys.argv[2]).convert('RGB'); b.thumbnail((2400, 2400))
b.save(sys.argv[3] + '/4.jpg', quality=92)
ImageEnhance.Brightness(b).enhance(3.0).save(sys.argv[3] + '/5.jpg', quality=92)
`, p1, p2, dir]);
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const base = (p) => p.split(/[\\/]/).pop();
try {
  await ev((d) => window.yelu.libSave({ folders: [d], items: {}, collections: [] }), dir);
  await win.locator('.view-switch button', { hasText: 'Bibliotheek' }).click();
  await win.waitForFunction(() => document.querySelectorAll('.lib-cell img').length === 5, null, { timeout: 60000 });
  await win.locator('.lib-bar select').nth(3).selectOption('name');
  const t0 = Date.now();
  await win.locator('.lib-bar button', { hasText: 'Selectiehulp' }).click();
  await win.locator('.cull-apply').waitFor({ timeout: 60000 });
  ok(true, `5 foto's gemeten in ${Date.now() - t0} ms`);
  const badges = await win.locator('.lib-cell').evaluateAll((cs) => cs.map((c) => [c.title, [...c.querySelectorAll('.cull-badges span')].map((s) => s.textContent).join(' ')]));
  const b = Object.fromEntries(badges);
  console.log(JSON.stringify(b));
  ok(/Reeks 1\/3/.test(b['1.jpg']) && /Reeks 2\/3/.test(b['2.jpg']) && /Reeks 3\/3/.test(b['3.jpg']), 'reeks van 3 gevonden');
  ok(/Beste/.test(b['1.jpg']) || /Beste/.test(b['2.jpg']), 'beste is een scherpe foto uit de reeks');
  ok(/Onscherp/.test(b['3.jpg']), 'vage foto als onscherp gemarkeerd');
  ok(/Overbelicht/.test(b['5.jpg']), 'overbelichte foto gemarkeerd');
  // een overbelichte versie van dezelfde opname hoort bij dezelfde reeks; de goede is de beste
  ok(/Reeks 1\/2 Beste/.test(b['4.jpg']) && !/Overbelicht/.test(b['4.jpg']), 'goed belichte versie is de beste van haar reeks');
  await win.locator('.cull-filter').selectOption('issues');
  const n = await win.locator('.lib-cell').count();
  ok(n === 2, `filter "met probleem" toont 2 (${n})`);
  await shot(win, 'cull8');
  await win.locator('.cull-filter').selectOption('all');
  await win.locator('.cull-apply').click();
  await win.waitForTimeout(700);
  const items = (await ev(() => window.yelu.libLoad())).items;
  const flags = Object.fromEntries(Object.entries(items).map(([k, v]) => [base(k), v.flag]));
  ok(flags['3.jpg'] === 'reject' && flags['5.jpg'] === 'reject' && (flags['1.jpg'] === 'pick' || flags['2.jpg'] === 'pick') && flags['4.jpg'] === 'pick', `voorstel toegepast (${JSON.stringify(flags)})`);
  ok(fs.readdirSync(dir).length === 5, 'geen bestanden gewist');
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'cull8-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
