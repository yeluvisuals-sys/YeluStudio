// End-to-end test fase 5: exportvoorinstellingen (grootte, bijsnijden, verscherpen, watermerk,
// kleurprofiel) en het exportvenster. Maakt zelf de testbeelden.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-export5.mjs
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp } from './e2e-lib.mjs';

const photo = path.join(tmp, 'export-src.png');
const logo = path.join(tmp, 'logo.png');
const small = path.join(tmp, 'klein.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
im = Image.new('RGB', (3000, 2000), (20, 20, 20))
d = ImageDraw.Draw(im)
d.rectangle([0, 0, 599, 1999], fill=(220, 0, 0))      # rode strook links: valt weg bij 4:5 bijsnijden
d.rectangle([1400, 900, 1599, 1099], fill=(240, 240, 240))  # wit vak in het midden
ex = Image.Exif(); ex[0x010F] = 'TestMaker'; ex[0x0110] = 'TestCam 1'; ex[0x0112] = 1; ex.get_ifd(0x8825)[1] = 'N'
im.save(sys.argv[1], exif=ex)
lg = Image.new('RGBA', (400, 200), (0, 0, 0, 0))
ImageDraw.Draw(lg).rectangle([0, 0, 399, 199], fill=(0, 200, 0, 255))
lg.save(sys.argv[2])
Image.new('RGB', (800, 600), (90, 90, 90)).save(sys.argv[3])
`, photo, logo, small]);

const info = (f) => JSON.parse(execFileSync('python3', ['-c', `
import sys, json, io
from PIL import Image, ImageCms
im = Image.open(sys.argv[1])
icc = im.info.get('icc_profile')
desc = ImageCms.getProfileDescription(ImageCms.ImageCmsProfile(io.BytesIO(icc))).strip() if icc else None
bits = list(im.tag_v2.get(258, ())) if hasattr(im, 'tag_v2') else []
ex = im.getexif()
print(json.dumps({'w': im.width, 'h': im.height, 'mode': im.mode, 'icc': desc, 'bits': bits, 'model': ex.get(0x0110), 'gps': bool(ex.get_ifd(0x8825)), 'orient': ex.get(0x0112)}))
`, f]).toString());
const pix = (f, x, y) => JSON.parse(execFileSync('python3', ['-c', `import sys,json;from PIL import Image;im=Image.open(sys.argv[1]).convert('RGB');print(json.dumps(im.getpixel((int(sys.argv[2]),int(sys.argv[3])))))`, f, String(x), String(y)]).toString());
/** gemiddelde helderheid van een vak */
const meanBox = (f, x0, y0, x1, y1) => Number(execFileSync('python3', ['-c', `import sys;from PIL import Image,ImageStat;im=Image.open(sys.argv[1]).convert('L').crop(tuple(int(v) for v in sys.argv[2:6]));print(ImageStat.Stat(im).mean[0])`, f, x0, y0, x1, y1].map(String)).toString());

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const out = path.join(tmp, 'out');
fs.mkdirSync(out, { recursive: true });
const exp = (preset, file) => ev(async ([preset, file]) => {
  const r = await window.__yelu.exportWithPreset(window.__yelu.activeDoc(), preset, file);
  return r && { w: r.w, h: r.h, bytes: r.bytes };
}, [preset, file]);
const builtin = async (id) => (await ev(() => window.__yelu.builtinExportPresets())).find((p) => p.id === id);

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);

  // ---------- het venster ----------
  await ev(() => window.__yelu.run('file.export'));
  await win.waitForSelector('.export-dialog');
  const opts = await win.locator('.export-preset option').count();
  ok(opts >= 9, `exportvenster met ${opts} voorinstellingen`);
  await win.locator('.export-preset').selectOption('b-ig-45');
  const hint = await win.locator('.export-size').textContent();
  ok(hint.includes('1080 × 1350') && hint.includes('bijgesneden'), `Instagram 4:5 toont 1080 × 1350 en bijsnijden ("${hint.trim()}")`);
  // eigen voorinstelling: watermerk aan, bewaren, verwijderen
  await win.locator('.export-dialog select').filter({ has: win.locator('option[value="none"]') }).selectOption('text');
  await win.locator('.export-dialog button:has-text("Bewaren als")').click();
  await win.locator('.export-dialog .inline-form input').fill('Mijn Instagram');
  await win.locator('.export-dialog .inline-form button[type=submit]').click();
  await win.waitForFunction(() => (window.__yelu.ui().prefs.exportPresets ?? []).some((p) => p.name === 'Mijn Instagram'));
  const own = await ev(() => window.__yelu.ui().prefs.exportPresets.find((p) => p.name === 'Mijn Instagram'));
  ok(own && own.watermark?.kind === 'text' && own.size.w === 1080 && own.size.h === 1350, 'eigen voorinstelling bewaard met watermerk en grootte');
  await shot(win, 'export5-01-venster');
  await win.locator('.export-dialog button:has-text("Verwijderen")').click();
  await win.waitForFunction(() => !(window.__yelu.ui().prefs.exportPresets ?? []).some((p) => p.name === 'Mijn Instagram'));
  ok(true, 'eigen voorinstelling verwijderd');
  await win.keyboard.press('Escape');

  // ---------- web: lange zijde 2048, sRGB ----------
  const web = await builtin('b-web');
  const fWeb = path.join(out, 'web.jpg');
  const r1 = await exp(web, fWeb);
  const i1 = info(fWeb);
  ok(r1 && i1.w === 2048 && i1.h === 1365, `web: ${i1.w} × ${i1.h}`);
  ok(i1.icc && /sRGB/i.test(i1.icc), `web: sRGB-profiel ingesloten (${i1.icc})`);
  ok(i1.model === 'TestCam 1' && !i1.gps && i1.orient == null, `web: EXIF meegenomen zonder GPS en oriëntatie (${i1.model}, gps ${i1.gps})`);
  const c1 = pix(fWeb, 1024, 682);
  ok(c1[0] > 200 && c1[1] > 200, `wit vak blijft in het midden (${c1})`);

  // ---------- Instagram 4:5: bijsnijden vanuit het midden ----------
  const ig = await builtin('b-ig-45');
  const fIg = path.join(out, 'ig.jpg');
  await exp(ig, fIg);
  const i2 = info(fIg);
  ok(i2.w === 1080 && i2.h === 1350, `Instagram 4:5: ${i2.w} × ${i2.h}`);
  const left = pix(fIg, 3, 675);
  ok(left[0] < 60, `rode strook links is weggesneden (${left})`);
  const mid = pix(fIg, 540, 675);
  ok(mid[0] > 200, `wit vak staat in het midden (${mid})`);

  // ---------- tekstwatermerk rechtsonder ----------
  const wmP = { ...web, watermark: { kind: 'text', text: 'YELU TEST', font: 'Arial', bold: true, color: '#ffffff', imagePath: '', position: 'br', size: 5, opacity: 100, margin: 3 } };
  const fWm = path.join(out, 'wm.jpg');
  await exp(wmP, fWm);
  const br = meanBox(fWm, 1500, 1200, 2048, 1365);
  const tl = meanBox(fWm, 0 + 700, 0, 1200, 200);
  ok(br > tl + 8, `tekstwatermerk rechtsonder zichtbaar (gem. ${br.toFixed(1)} tegen ${tl.toFixed(1)})`);

  // ---------- logo linksboven, 50 % dekking ----------
  const logoP = { ...web, size: { mode: 'original' }, sharpen: 0, watermark: { kind: 'image', text: '', font: 'Arial', bold: false, color: '#ffffff', imagePath: logo, position: 'tl', size: 5, opacity: 50, margin: 2 } };
  const fLogo = path.join(out, 'logo.png');
  await exp({ ...logoP, format: 'png' }, fLogo);
  // marge 2 % van 2000 = 40; breedte = 4 × 5 % × 2000 = 400 → logo 400 × 200 op (40, 40)
  const lg = pix(fLogo, 240, 140);
  const outside = pix(fLogo, 240, 260);
  ok(lg[1] > 80 && lg[1] < 160 && lg[0] > 100, `logo half doorzichtig over de rode strook (${lg})`);
  ok(outside[1] < 30 && outside[0] > 180, `onder het logo blijft rood (${outside})`);

  // ---------- druk: TIFF 16-bit Adobe RGB, volle grootte ----------
  const pr = await builtin('b-print-tif');
  const fPr = path.join(out, 'druk.tif');
  await exp(pr, fPr);
  const i3 = info(fPr);
  ok(i3.w === 3000 && i3.h === 2000, `druk: volle grootte ${i3.w} × ${i3.h}`);
  ok(i3.bits.length >= 3 && i3.bits.every((b) => b === 16), `druk: 16-bit per kanaal (${i3.bits})`);
  ok(i3.icc && /Adobe|1998|Compatible/i.test(i3.icc), `druk: Adobe RGB-profiel (${i3.icc})`);

  // ---------- geen vergroting zonder toestemming ----------
  await ev(() => window.__yelu.openFiles && null);
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), small);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 2, null, { timeout: 120000 });
  await waitIdle(win);
  const fSm = path.join(out, 'klein.jpg');
  await exp(web, fSm);
  const i4 = info(fSm);
  ok(i4.w === 800 && i4.h === 600, `kleine foto wordt niet vergroot (${i4.w} × ${i4.h})`);
  const fUp = path.join(out, 'klein-groot.jpg');
  await exp({ ...web, size: { mode: 'long', px: 1600, upscale: true } }, fUp);
  const i5 = info(fUp);
  ok(i5.w === 1600 && i5.h === 1200, `met "ook vergroten" wel (${i5.w} × ${i5.h})`);

  // ---------- origineel blijft heilig ----------
  const before = fs.statSync(small).mtimeMs;
  const refused = await ev(async ([p, file]) => (await window.__yelu.exportWithPreset(window.__yelu.activeDoc(), p, file)) === null, [{ ...web, format: 'png' }, small]);
  ok(refused && fs.statSync(small).mtimeMs === before, 'exporteren over het origineel wordt geweigerd');

  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'export5-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
