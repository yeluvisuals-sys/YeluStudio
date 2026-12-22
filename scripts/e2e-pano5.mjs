// End-to-end test fase 5: panorama en focus stacking.
// Uit één ARW worden drie overlappende uitsneden gemaakt (met helderheidsverschil) voor het
// panorama, en twee opnamen met elk een andere helft onscherp (en 1% vergroot, zoals bij
// scherpstellen) voor focus stacking.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-pano5.mjs foto.ARW
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp } from './e2e-lib.mjs';

const arw = process.argv[2];
if (!arw || !fs.existsSync(arw)) {
  console.log('Geef een ARW-bestand mee.');
  process.exit(2);
}
const maxLong = process.argv[3] === 'vol' ? null : Number(process.argv[3] ?? 3000);
const dir = path.join(tmp, 'pano');
fs.mkdirSync(dir, { recursive: true });
const py = (code, ...args) => execFileSync('python3', ['-c', code, ...args]).toString().trim();

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const closeAll = async () => {
  while (await ev(() => window.__yelu.ui().docs.length)) {
    await ev(() => {
      const d = window.__yelu.activeDoc();
      d.savedState = d.history.current;
      return window.__yelu.closeDoc();
    });
  }
};
const docInfo = () => ev(() => {
  const s = window.__yelu.activeDoc().state;
  return { w: s.width, h: s.height, layers: s.layers.length, name: s.layers[0].name, title: s.title };
});
const exportJpeg = async (p) => {
  await ev(async (p) => {
    const pr = window.__yelu.builtinExportPresets().find((x) => x.id === 'b-client');
    await window.__yelu.exportWithPreset(window.__yelu.activeDoc(), { ...pr, targetSpace: 'srgb' }, p);
  }, p);
};
const pickFiles = (files) =>
  app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
  }, files);

try {
  // ---------- bronbeeld ----------
  const src = path.join(dir, 'bron.png');
  await ev(
    async ([arw, p, maxLong]) => {
      const api = window.yelu;
      await api.rawOpen(arw);
      const r = await api.rawRender(arw, window.__yelu.rawDefaults(), 'srgb', maxLong);
      await api.encodeImage({ path: p, format: 'png', width: r.w, height: r.h, bitDepth: 8, quality: 100, sourceSpace: 'srgb', targetSpace: 'srgb', embedIcc: true }, r.pixels);
    },
    [arw, src, maxLong],
  );
  const [W, H] = JSON.parse(py(`import sys,json;from PIL import Image;im=Image.open(sys.argv[1]);print(json.dumps(im.size))`, src));
  ok(Math.max(W, H) > 1500, `bronbeeld ${W} x ${H}`);

  // ---------- panorama ----------
  const pieces = JSON.parse(
    py(
      `
import sys, json
from PIL import Image, ImageEnhance
src, out = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')
W, H = im.size
pw = int(W * 0.45)
xs = [0, int(W * 0.275), W - pw]
paths = []
for k, (x, g) in enumerate(zip(xs, [1.0, 1.1, 0.92])):
    p = f"{out}/pano_{k}.png"
    ImageEnhance.Brightness(im.crop((x, 0, x + pw, H))).enhance(g).save(p)
    paths.append(p)
print(json.dumps({"paths": paths, "span": W, "pw": pw}))
`,
      src,
      dir,
    ),
  );
  await pickFiles(pieces.paths);
  await ev(() => window.__yelu.run('file.panorama'));
  await win.waitForSelector('.pano-dialog');
  await win.locator('.pano-dialog button:has-text("Foto\'s toevoegen")').click();
  await win.waitForFunction(() => document.querySelectorAll('.merge-files li:not(.dim)').length === 3);
  let t = Date.now();
  await win.locator('.pano-dialog button:has-text("Laden en plaatsen")').click();
  await win.waitForSelector('.pano-dialog .raw-preview canvas', { timeout: 300000 });
  await win.waitForFunction(() => !document.querySelector('.pano-dialog .raw-badges .badge'), null, { timeout: 120000 });
  ok(true, `3 uitsneden geladen en geplaatst (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  const full = await win.locator('.pano-dialog .merge-controls .hint.dim').first().textContent();
  const fw = Number(full.match(/(\d+) × (\d+)/)?.[1]);
  ok(Math.abs(fw - W) < W * 0.03, `volledig panorama ${fw} px breed (bron ${W})`);
  ok((await win.locator('.pano-dialog .badge.warn').count()) === 0, 'alle opnamen geplaatst');
  await shot(win, 'pano5-venster');
  t = Date.now();
  await win.locator('.pano-dialog button.primary').click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1 && !window.__yelu.ui().dialog, null, { timeout: 600000 });
  await waitIdle(win);
  const pano = await docInfo();
  ok(pano.w > W * 0.95 && pano.w <= W + 4 && pano.h > H * 0.9 && pano.h <= H + 4, `panorama-document ${pano.w} x ${pano.h} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  const pj = path.join(dir, 'pano.jpg');
  await exportJpeg(pj);
  // vergelijk met de bron: gemiddelde absolute fout na het zoeken van de beste verschuiving
  const err = JSON.parse(
    py(
      `
import sys, json
from PIL import Image, ImageChops, ImageStat
a = Image.open(sys.argv[1]).convert('L'); b = Image.open(sys.argv[2]).convert('L')
a = a.resize((a.size[0] // 4, a.size[1] // 4), Image.BOX); b = b.resize((b.size[0] // 4, b.size[1] // 4), Image.BOX)
w, h = b.size
best = 999
for dx in range(0, max(1, a.size[0] - w + 1)):
    for dy in range(0, max(1, a.size[1] - h + 1)):
        d = ImageChops.difference(a.crop((dx, dy, dx + w, dy + h)), b)
        best = min(best, ImageStat.Stat(d).mean[0])
# naden: verschil links/rechts van de overgangen klein
print(json.dumps({"mae": best}))
`,
      src,
      pj,
    ),
  );
  ok(err.mae < 12, `panorama lijkt op het origineel (gemiddeld verschil ${err.mae.toFixed(1)} van 255; helderheidsverschillen gelijkgetrokken)`);
  await shot(win, 'pano5-resultaat');
  await closeAll();

  // ---------- focus stacking ----------
  const fs2 = JSON.parse(
    py(
      `
import sys, json
from PIL import Image, ImageFilter
src, out = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')
W, H = im.size
blur = im.filter(ImageFilter.GaussianBlur(6))
a = im.copy(); a.paste(blur.crop((W // 2, 0, W, H)), (W // 2, 0))
b = im.copy(); b.paste(blur.crop((0, 0, W // 2, H)), (0, 0))
# focus breathing: b iets groter
b = b.resize((int(W * 1.01), int(H * 1.01)), Image.BICUBIC).crop((int(W * 0.005), int(H * 0.005), int(W * 0.005) + W, int(H * 0.005) + H))
pa, pb = f"{out}/focus_a.png", f"{out}/focus_b.png"
a.save(pa); b.save(pb)
print(json.dumps([pa, pb]))
`,
      src,
      dir,
    ),
  );
  await pickFiles(fs2);
  await ev(() => window.__yelu.run('file.focusStack'));
  await win.waitForSelector('.merge-dialog');
  ok((await win.locator('.merge-dialog h2').textContent()) === 'Focus stacking', 'venster Focus stacking');
  await win.locator('.merge-dialog button:has-text("Foto\'s toevoegen")').click();
  await win.locator('.merge-dialog button:has-text("Laden en uitlijnen")').click();
  await win.waitForSelector('.merge-dialog .raw-preview canvas', { timeout: 300000 });
  ok((await win.locator('.merge-controls select').first().inputValue()) === 'focus', 'methode Focus stacking gekozen');
  await win.waitForSelector('.merge-controls label[title^="Meetstraal"]');
  await shot(win, 'focus5-venster');
  t = Date.now();
  await win.locator('.merge-dialog button.primary').click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1 && !window.__yelu.ui().dialog, null, { timeout: 600000 });
  await waitIdle(win);
  const fd = await docInfo();
  ok(/Focus stack/.test(fd.name), `focus stack als nieuw document (${fd.w} x ${fd.h}, ${((Date.now() - t) / 1000).toFixed(1)} s)`);
  const fj = path.join(dir, 'focus.jpg');
  await exportJpeg(fj);
  const sharp = JSON.parse(
    py(
      `
import sys, json
from PIL import Image, ImageFilter, ImageStat
def energy(p, box):
    im = Image.open(p).convert('L')
    W, H = im.size
    x0, x1 = int(W * box[0]), int(W * box[1])
    e = im.crop((x0, int(H * 0.1), x1, int(H * 0.9))).filter(ImageFilter.FIND_EDGES)
    return ImageStat.Stat(e).mean[0]
r = {}
for name, p in [("bron", sys.argv[1]), ("a", sys.argv[2]), ("b", sys.argv[3]), ("stack", sys.argv[4])]:
    r[name] = [energy(p, (0.05, 0.45)), energy(p, (0.55, 0.95))]
print(json.dumps(r))
`,
      src,
      fs2[0],
      fs2[1],
      fj,
    ),
  );
  const fmt = (v) => v.map((x) => x.toFixed(2)).join(' / ');
  console.log(`     scherpte links/rechts: bron ${fmt(sharp.bron)}, a ${fmt(sharp.a)}, b ${fmt(sharp.b)}, stack ${fmt(sharp.stack)}`);
  ok(sharp.stack[0] > sharp.b[0] * 1.5 && sharp.stack[1] > sharp.a[1] * 1.5, 'focus stack is links én rechts scherp');
  ok(sharp.stack[0] > sharp.bron[0] * 0.7 && sharp.stack[1] > sharp.bron[1] * 0.7, 'scherpte bijna zoals het origineel');
  await shot(win, 'focus5-resultaat');
  await closeAll();
  // focus stacking als lagen met maskers
  await pickFiles(fs2);
  await ev(() => window.__yelu.run('file.focusStack'));
  await win.waitForSelector('.merge-dialog');
  await win.locator('.merge-dialog button:has-text("Foto\'s toevoegen")').click();
  await win.locator('.merge-dialog button:has-text("Laden en uitlijnen")').click();
  await win.waitForSelector('.merge-dialog .raw-preview canvas', { timeout: 300000 });
  await win.locator('.merge-controls select').first().selectOption('focusLayers');
  await win.locator('.merge-dialog button.primary').click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1 && !window.__yelu.ui().dialog, null, { timeout: 600000 });
  await waitIdle(win);
  const fl = await ev(() => window.__yelu.activeDoc().state.layers.map((l) => ({ name: l.name, mask: !!l.mask })));
  ok(fl.length === 2 && fl.filter((l) => l.mask).length === 1, `focus stack als lagen: ${fl.map((l) => l.name + (l.mask ? ' (masker)' : '')).join(', ')}`);
  const fj2 = path.join(dir, 'focus2.jpg');
  await exportJpeg(fj2);
  const sharp2 = JSON.parse(py(`
import sys, json
from PIL import Image, ImageFilter, ImageStat
im = Image.open(sys.argv[1]).convert('L'); W, H = im.size
e = lambda b: ImageStat.Stat(im.crop((int(W*b[0]), int(H*0.1), int(W*b[1]), int(H*0.9))).filter(ImageFilter.FIND_EDGES)).mean[0]
print(json.dumps([e((0.05,0.45)), e((0.55,0.95))]))
`, fj2));
  console.log(`     lagen: scherpte ${fmt(sharp2)}`);
  ok(sharp2[0] > sharp.b[0] * 1.4 && sharp2[1] > sharp.a[1] * 1.4, 'lagen met maskers: links én rechts scherp');
  await closeAll();

  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  console.log('     meldingen: ' + JSON.stringify(await ev(() => window.__yelu.ui().toasts.map((t) => t.text ?? t.message)).catch(() => [])));
  await shot(win, 'pano5-fout').catch(() => {});
} finally {
  await app.close().catch(() => {});
}
console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
process.exit(failed() ? 1 : 0);
