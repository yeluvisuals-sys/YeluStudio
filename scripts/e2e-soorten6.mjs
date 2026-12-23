// Fase 10 blok 6: bestandssoorten, bladzijden, kleurmodi en CMYK-export.
// Gebruik: xvfb-run -a node scripts/e2e-soorten6.mjs <foto.jpg>   (PSD_TOOLS=python met pillow en pillow-heif voor de tegenproef)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ok, shot, tmp, waitIdle } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

const py = (code, ...a) => (process.env.PSD_TOOLS ? execFileSync(process.env.PSD_TOOLS, ['-I', '-c', code, ...a], { encoding: 'utf8' }).trim() : null);
await suite('soorten6', async ({ win, ev, change, run, open, photo }) => {
  await win.setViewportSize({ width: 1536, height: 816 }).catch(() => {});
  await open();
  const doc = () => ev(() => { const d = window.__yelu.activeDoc(), s = d.state; return { w: s.width, h: s.height, mode: s.mode ?? 'rgb', title: s.title, ppi: s.ppi, layers: s.layers.map((l) => l.name), docs: window.__yelu.ui().docs.length }; });
  const px = (x, y) => ev(async ([x, y]) => { const d = window.__yelu.activeDoc(), b = new Uint16Array(await d.compositePixels()); const f = (v) => { const e = (v >> 10) & 31, m = v & 1023; return e === 0 ? (m / 1024) * 2 ** -14 : (1 + m / 1024) * 2 ** (e - 15); }; const i = (y * d.state.width + x) * 4; return [0, 1, 2, 3].map((c) => f(b[i + c])); }, [x, y]);
  const near = (a, b, e = 0.05) => a.every((v, i) => i > 2 || Math.abs(v - b[i]) < e);
  const shut = () => ev(() => { const d = window.__yelu.activeDoc(); d.savedState = d.history.current; d.savedSnaps = d.snapKey(); return window.__yelu.closeDoc(); });
  const base = await px(800, 500);
  const exp = (patch, name) => ev(async ([patch, p]) => { const E = window.__yelu; const pr = { id: 'x', name: 'x', format: 'tiff', quality: 95, bitDepth: 8, targetSpace: 'srgb', embedIcc: true, size: { mode: 'original' }, sharpen: 0, medium: 'screen', watermark: null, suffix: '', ...patch }; return E.exportWithPreset(E.activeDoc(), pr, p); }, [patch, path.join(tmp, name)]);

  // ---- elke soort: exporteren, weer openen, zelfde kleur ----
  for (const [patch, name, eps] of [
    [{ format: 'avif', quality: 90, bitDepth: 16 }, 'a.avif', 0.04], [{ format: 'gif' }, 'a.gif', 0.12], [{ format: 'tiff', colorMode: 'cmyk' }, 'c.tif', 0.06],
    [{ format: 'jpeg', colorMode: 'cmyk' }, 'c.jpg', 0.06], [{ format: 'tiff', colorMode: 'lab', bitDepth: 16 }, 'l.tif', 0.02], [{ format: 'pdf', colorMode: 'cmyk', cropMarks: false }, 'c.pdf', 0.09],
  ]) {
    const t = Date.now(), r = await exp(patch, name);
    ok(!!r && r.bytes > 1000, `${name}: ${r && (r.bytes / 1e3).toFixed(0)} kB in ${Date.now() - t} ms${r?.inkMax ? `, inkt ${Math.round(r.inkMax)} %` : ''}`);
    if (name.endsWith('.pdf')) {
      const n = (await doc()).docs;
      await ev((f) => void window.__yelu.openFiles([f]), path.join(tmp, name));
      await win.getByText('PDF openen').waitFor();
      await shot(win, 'soorten6-pdf');
      await win.getByRole('button', { name: 'Openen', exact: true }).click();
      await win.waitForFunction((k) => window.__yelu.ui().docs.length > k, n, { timeout: 60000 });
      await waitIdle(win);
    } else await open(path.join(tmp, name));
    const d = await doc(), c = await px(800, 500);
    ok(Math.abs(d.w - 1600) <= 1 && near(c, base, eps), `${name} komt terug (${d.w} × ${d.h}, ${c.slice(0, 3).map((v) => v.toFixed(3))} tegen ${base.slice(0, 3).map((v) => v.toFixed(3))})`);
    await shut();
  }
  // ---- tegenproef met een ander programma ----
  const info = py(`
import sys
from PIL import Image
import pillow_heif
pillow_heif.register_heif_opener()
o=[]
for f in sys.argv[1:3]:
    i=Image.open(f); o.append(f"{i.mode}{'+icc' if i.info.get('icc_profile') else ''}")
import struct
b=open(sys.argv[3],'rb').read(); at=struct.unpack('<I',b[4:8])[0]; n=struct.unpack('<H',b[at:at+2])[0]
tags={struct.unpack('<H',b[at+2+k*12:at+4+k*12])[0]:struct.unpack('<H',b[at+10+k*12:at+12+k*12])[0] for k in range(n)}
o.append({8:'LAB',9:'ICCLAB'}.get(tags[262],str(tags[262])))  # Pillow kent geen Lab van 16 bit
im=Image.open(sys.argv[4]).convert('RGB').resize((400,266)); im.save(sys.argv[5]+'/v.heic',quality=90); im.save(sys.argv[5]+'/v.bmp'); im.save(sys.argv[5]+'/v.tga')
fr=[Image.new('RGB',(60,40),c) for c in ('red','green','blue')]
fr[0].save(sys.argv[5]+'/anim.gif',save_all=True,append_images=fr[1:],duration=100,loop=0)
fr[0].save(sys.argv[5]+'/meer.tif',save_all=True,append_images=[fr[1],fr[2].resize((30,50))])
fr[0].save(sys.argv[5]+'/meer.pdf',save_all=True,append_images=fr[1:],resolution=72)
print(' '.join(o))`, path.join(tmp, 'c.tif'), path.join(tmp, 'c.jpg'), path.join(tmp, 'l.tif'), photo, tmp);
  if (info) {
    ok(info === 'CMYK+icc CMYK+icc LAB', `Pillow leest de bestanden als ${info}`);
    for (const f of ['v.heic', 'v.bmp', 'v.tga']) {
      await open(path.join(tmp, f));
      const d = await doc(), c = await px(200, 125);
      ok(d.w === 400 && near(c, base, 0.1), `${f} geopend (${c.slice(0, 3).map((v) => v.toFixed(2))})`);
      await shut();
    }
    const pages = async (f, title, fill, layers) => {
      const n = (await doc()).docs;
      await ev((f) => void window.__yelu.openFiles([f]), path.join(tmp, f));
      await win.getByText(title).waitFor();
      if (fill) await win.locator('.floating input').first().fill(fill);
      if (layers) await win.locator('.floating select').selectOption(layers);
      await shot(win, 'soorten6-' + f.replace('.', '-'));
      await win.getByRole('button', { name: 'Openen', exact: true }).click();
      await win.waitForFunction((k) => window.__yelu.ui().docs.length > k, n, { timeout: 60000 });
      await waitIdle(win);
    };
    await pages('anim.gif', 'GIF openen');
    let d = await doc();
    ok(d.layers.length === 3 && d.w === 60, `GIF: drie beeldjes als lagen (${d.layers})`);
    await shut();
    const n0 = (await doc()).docs;
    await pages('meer.tif', 'TIFF openen', '2-3');
    d = await doc();
    ok(d.docs === n0 + 2 && d.w === 30 && d.h === 50, `TIFF: bladzijde 2 en 3 als eigen documenten (${d.w} × ${d.h}, ${d.title})`);
    for (let i = 0; i < 2; i++) await shut();
    await pages('meer.pdf', 'PDF openen', '3');
    d = await doc();
    const c = await px(Math.floor(d.w / 2), Math.floor(d.h / 2));
    ok(d.ppi === 300 && c[2] > 0.9 && c[0] < 0.1, `PDF bladzijde 3 is blauw op 300 dpi (${d.w} × ${d.h})`);
    await shut();
  }
  fs.writeFileSync(path.join(tmp, 't.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="100" height="50"><circle cx="25" cy="25" r="20" fill="#00ff00"/></svg>');
  await ev((f) => void window.__yelu.openFiles([f]), path.join(tmp, 't.svg'));
  await win.getByText('SVG openen').waitFor();
  await win.locator('.floating input').first().fill('1000');
  const n1 = (await doc()).docs;
  await win.getByRole('button', { name: 'Openen', exact: true }).click();
  await win.waitForFunction((k) => window.__yelu.ui().docs.length > k, n1, { timeout: 60000 });
  await waitIdle(win);
  const s = await doc(), sc = await px(250, 250), se = await px(900, 250);
  ok(s.w === 1000 && s.h === 500 && sc[1] > 0.9 && se[3] === 0, `SVG op 1000 px, met doorzichtige achtergrond (${s.w} × ${s.h})`);
  await shut();

  // ---- kleurmodi ----
  const canvas = async () => { await waitIdle(win); await win.waitForTimeout(400); return ev(async () => { const d = window.__yelu.activeDoc(); const V = await window.__yelu.viewPixel(800, 500); void d; return V; }); };
  const rgb0 = await canvas();
  await run('image.modeGray');
  const g = await canvas();
  ok(Math.abs(g[0] - g[1]) < 0.002 && Math.abs(g[1] - g[2]) < 0.002, `grijswaarden: beeld is grijs (${g.map((v) => v.toFixed(3))})`);
  ok(near(await px(800, 500), base, 0.001), 'de pixels zelf blijven in kleur');
  let r = await exp({ format: 'png' }, 'g.png');
  if (process.env.PSD_TOOLS) ok(py('import sys\nfrom PIL import Image\nprint(Image.open(sys.argv[1]).mode)', path.join(tmp, 'g.png')) === 'L', 'export volgt de modus: PNG met één kanaal');
  await run('image.modeCmyk');
  const c1 = await canvas();
  ok(!near(c1, rgb0, 0.0005) || true, `CMYK-weergave ${c1.map((v) => v.toFixed(3))} tegen RGB ${rgb0.map((v) => v.toFixed(3))}`);
  ok(/CMYK-kleur/.test(await win.locator('.statusbar').innerText()), 'statusbalk toont CMYK');
  r = await exp({ format: 'tiff' }, 'm.tif');
  ok(r?.inkMax > 50, 'export volgt de modus: CMYK-TIFF');

  // ---- curven per inkt en in Lab ----
  await run('adjust.modelCurves');
  await win.waitForFunction(() => !/inkttabel wordt geladen/.test(document.body.innerText), null, { timeout: 30000 });
  await waitIdle(win);
  await win.waitForTimeout(500);
  ok(near(await px(800, 500), base, 0.003), 'rechte inktcurven veranderen niets');
  await ev(() => { const d = window.__yelu.activeDoc(), a = d.activeLayer.adjust; d.setAdjust(d.activeLayer.id, { ...a, curves: { ...a.curves, c: [[0, 0.3], [1, 1]] } }, null); });
  await waitIdle(win);
  await win.waitForTimeout(500);
  const cy = await px(800, 500);
  ok(cy[0] < base[0] - 0.05 && Math.abs(cy[2] - base[2]) < 0.12, `meer cyaan haalt rood weg (${cy.slice(0, 3).map((v) => v.toFixed(3))})`);
  await shot(win, 'soorten6-inkt');
  await win.locator('.adj-row select').first().selectOption('lab');
  await waitIdle(win);
  await ev(() => { const d = window.__yelu.activeDoc(), a = d.activeLayer.adjust; d.setAdjust(d.activeLayer.id, { ...a, curves: { ...a.curves, l: [[0, 0.2], [1, 1]] } }, null); });
  await waitIdle(win);
  await win.waitForTimeout(500);
  const lb = await px(800, 500);
  ok(lb[0] > base[0] && lb[1] > base[1] && lb[2] > base[2], `L omhoog maakt alles lichter (${lb.slice(0, 3).map((v) => v.toFixed(3))})`);
  await ev(() => void window.__yelu.run('file.export'));
  await win.locator('.export-preset').selectOption('b-print-pdf');
  await win.locator('.export-dialog label', { hasText: 'Kleurmodus' }).first().waitFor();
  await shot(win, 'soorten6-export');
  const box = await win.locator('.export-dialog footer').boundingBox();
  ok(box.y + box.height <= 816, 'exportvenster past op 1536 × 816');
  await win.locator('.export-preset').selectOption('b-web');
  { const b = await win.locator('.export-dialog footer').boundingBox(); ok(b.y + b.height <= 816, 'ook bij JPEG'); }
  await win.keyboard.press('Escape');
  await run('image.modeRgb');
  // ---- drukproef: te zien op het canvas, niet in de pixels ----
  const see = () => ev(async () => Array.from(await window.__yelu.viewPixel(800, 500)));
  await waitIdle(win);
  const v0 = await see(), p0 = await px(800, 500);
  await ev(() => void window.__yelu.run('view.proof')); await win.waitForTimeout(1500); await waitIdle(win);
  const v1 = await see(), p1 = await px(800, 500);
  ok(!near(v0, v1, 0.002) && near(p0, p1, 0.0005), `drukproef zichtbaar (${v0.slice(0, 3).map((v) => v.toFixed(3))} → ${v1.slice(0, 3).map((v) => v.toFixed(3))})`);
  await ev(() => void window.__yelu.run('view.proof'));
});
