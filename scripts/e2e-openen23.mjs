// Openen: de foto staat meteen in beeld tijdens het laden, en staande telefoonfoto's openen rechtop.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-openen23.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp } from './e2e-lib.mjs';

const big = path.join(tmp, 'openen-groot.jpg'), portrait = path.join(tmp, 'openen-staand.jpg');
execFileSync('python3', ['-c', `
import sys
from PIL import Image
g = Image.linear_gradient('L').resize((4500, 3000))
Image.merge('RGB', (g, g.transpose(0), Image.effect_noise((4500, 3000), 60))).save(sys.argv[1], quality=92)
im = Image.new('RGB', (600, 400), (20, 40, 200)); im.paste((220, 30, 30), (0, 0, 300, 400))
e = Image.Exif(); e[0x0112] = 6
im.save(sys.argv[2], quality=95, exif=e)
`, big, portrait]);
const { app, win, errors } = await launch();
try {
  await win.evaluate(() => {
    window.__seen = [];
    new MutationObserver(() => {
      const el = document.querySelector('.opening-photo');
      if (el && !window.__seen.length) { const o = window.__yelu.ui().opening, i = el.querySelector('img'); window.__seen.push({ docs: window.__yelu.ui().docs.length, w: o.w, h: o.h, fit: getComputedStyle(i).objectFit }); }
    }).observe(document.body, { childList: true, subtree: true });
  });
  await win.evaluate((p) => void window.__yelu.openFiles([p]), big);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  await win.waitForTimeout(500);
  const [s] = await win.evaluate(() => window.__seen);
  ok(s && s.docs === 0, 'de foto was al te zien voor het document klaar was');
  ok(s && s.w === 4500 && s.h === 3000 && s.fit === 'contain', `voorbeeld is de hele foto, niet uitgerekt (${s && s.w}x${s && s.h}, ${s && s.fit})`);
  ok((await win.locator('.opening-photo').count()) === 0, 'voorbeeld is weg als het document er staat');
  await shot(win, 'openen23-01');
  await win.evaluate((p) => void window.__yelu.openFiles([p]), portrait);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 2, null, { timeout: 60000 });
  await waitIdle(win);
  const d = await win.evaluate(() => { const c = window.__yelu.activeDoc().history.current; return [c.width, c.height]; });
  ok(d[0] === 400 && d[1] === 600, `staande telefoonfoto opent rechtop (${d})`);
  await shot(win, 'openen23-02');
  ok(!errors.length, `geen fouten in de console ${errors.slice(0, 3).join(' | ')}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
