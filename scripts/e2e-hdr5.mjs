// End-to-end test fase 5: HDR en belichtingen samenvoegen, stapelen en lagen met maskers.
// Maakt uit één ARW een belichtingsreeks van −2, 0 en +2 EV, met een kleine verschuiving per opname
// (zoals uit de hand), en gaat dan door het venster Samenvoegen.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-hdr5.mjs foto.ARW [langste-zijde|vol]
import path from 'node:path';
import fs from 'node:fs';
import { launch, ok, failed, waitIdle, shot, tmp } from './e2e-lib.mjs';

const arw = process.argv[2];
if (!arw || !fs.existsSync(arw)) {
  console.log('Geef een ARW-bestand mee.');
  process.exit(2);
}
const sizeArg = process.argv[3] ?? '2400';
const maxLong = sizeArg === 'vol' ? null : Number(sizeArg);
const dir = path.join(tmp, 'reeks');
fs.mkdirSync(dir, { recursive: true });

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);

/** Helderheidsstatistiek van het actieve document. */
const stats = () =>
  ev(async () => {
    const d = window.__yelu.activeDoc();
    const h = new Uint16Array(await d.compositePixels());
    const f = (x) => {
      const e = (x >> 10) & 31, m = x & 1023, s = x & 0x8000 ? -1 : 1;
      return e === 0 ? s * m * 2 ** -24 : e === 31 ? NaN : s * (1 + m / 1024) * 2 ** (e - 15);
    };
    let hi = 0, lo = 0, sum = 0, n = 0;
    for (let i = 0; i < h.length; i += 4 * 5) {
      const l = 0.2126 * f(h[i]) + 0.7152 * f(h[i + 1]) + 0.0722 * f(h[i + 2]);
      if (l > 0.98) hi++;
      if (l < 0.03) lo++;
      sum += l;
      n++;
    }
    return { hi: hi / n, lo: lo / n, mean: sum / n, w: d.state.width, h: d.state.height, layers: d.state.layers.length, masks: d.state.layers.filter((l) => l.mask).length, names: d.state.layers.map((l) => l.name) };
  });
const fmt = (s) => `licht ${(s.hi * 100).toFixed(2)}%, donker ${(s.lo * 100).toFixed(2)}%, gemiddeld ${s.mean.toFixed(3)}`;

const closeAll = async () => {
  while (await ev(() => window.__yelu.ui().docs.length)) {
    await ev(() => {
      const d = window.__yelu.activeDoc();
      d.savedState = d.history.current;
      return window.__yelu.closeDoc();
    });
  }
};

try {
  // ---------- reeks maken ----------
  const t0 = Date.now();
  const SHIFTS = [
    [-2, 0, 0],
    [0, 14, -9],
    [2, -11, 7],
  ];
  const files = await ev(
    async ([arw, dir, maxLong, shifts]) => {
      const api = window.yelu;
      const s0 = window.__yelu.rawDefaults();
      await api.rawOpen(arw);
      const out = [];
      for (const [e, dx, dy] of shifts) {
        const r = await api.rawRender(arw, { ...s0, exposure: e }, 'srgb', maxLong);
        const src = new Uint16Array(r.pixels);
        const dst = new Uint16Array(src.length);
        for (let y = 0; y < r.h; y++) {
          const sy = Math.min(r.h - 1, Math.max(0, y - dy));
          for (let x = 0; x < r.w; x++) {
            const sx = Math.min(r.w - 1, Math.max(0, x - dx));
            const a = (y * r.w + x) * 4, b = (sy * r.w + sx) * 4;
            dst[a] = src[b];
            dst[a + 1] = src[b + 1];
            dst[a + 2] = src[b + 2];
            dst[a + 3] = src[b + 3];
          }
        }
        const p = `${dir}/reeks_${e < 0 ? 'min' : 'plus'}${Math.abs(e)}.tif`;
        await api.encodeImage({ path: p, format: 'tiff', width: r.w, height: r.h, bitDepth: 16, quality: 100, sourceSpace: 'srgb', targetSpace: 'srgb', embedIcc: true }, dst.buffer);
        out.push(p);
      }
      return out;
    },
    [arw, dir, maxLong, SHIFTS],
  );
  ok(files.length === 3 && files.every((f) => fs.existsSync(f)), `belichtingsreeks −2/0/+2 EV gemaakt (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

  // losse opnamen ter vergelijking
  const single = [];
  for (const f of files) {
    await ev((p) => window.__yelu.openFiles([p]), f);
    await waitIdle(win);
    single.push(await stats());
  }
  await closeAll();
  console.log(`     −2 EV: ${fmt(single[0])}\n      0 EV: ${fmt(single[1])}\n     +2 EV: ${fmt(single[2])}`);

  // bestandskiezer van het systeem vervangen door de reeks
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
  }, files);

  const openAndLoad = async (action) => {
    await ev((a) => window.__yelu.run(a), action);
    await win.waitForSelector('.merge-dialog');
    await win.locator('.merge-dialog button:has-text("Foto\'s toevoegen")').click();
    await win.waitForFunction(() => document.querySelectorAll('.merge-files li:not(.dim)').length === 3);
    const t = Date.now();
    await win.locator('.merge-dialog button:has-text("Laden en uitlijnen")').click();
    await win.waitForSelector('.merge-frames li', { timeout: 600000 });
    await win.waitForSelector('.merge-dialog .raw-preview canvas', { timeout: 120000 });
    await win.waitForFunction(() => !document.querySelector('.merge-dialog .badge:not(.warn)')?.textContent?.includes('Bezig'), null, { timeout: 120000 });
    return (Date.now() - t) / 1000;
  };
  const merge = async () => {
    const t = Date.now();
    await win.locator('.merge-dialog button.primary').click();
    await win.waitForFunction(() => window.__yelu.ui().docs.length >= 1 && !window.__yelu.ui().dialog, null, { timeout: 900000 });
    await waitIdle(win);
    return (Date.now() - t) / 1000;
  };
  const setMode = (m) => win.locator('.merge-controls select').first().selectOption(m);

  // ---------- belichtingsfusie ----------
  const tl = await openAndLoad('file.mergeHdr');
  ok(true, `3 opnamen geladen en uitgelijnd (${tl.toFixed(1)} s)`);
  const titles = await win.locator('.merge-frames li').evaluateAll((els) => els.map((e) => e.getAttribute('title') ?? ''));
  const shifts = titles.map((t) => t.match(/(-?\d+), (-?\d+) px/)?.slice(1).map(Number) ?? [0, 0]);
  // referentie = 0 EV (verschoven 14, −9): −2 EV moet (14, −9) verschuiven, +2 EV (25, −16)
  const near = (a, b) => Math.abs(a[0] - b[0]) <= 2 && Math.abs(a[1] - b[1]) <= 2;
  ok(near(shifts[0], [14, -9]) && near(shifts[2], [25, -16]), `verschuivingen gevonden: ${JSON.stringify(shifts)} (verwacht [14,-9] en [25,-16])`);
  const evs = await win.locator('.merge-frames li .dim').allTextContents();
  ok(evs[0].startsWith('0') && /\+[3-5]/.test(evs[2]), `belichtingen geschat: ${evs.join(' / ')}`);
  ok((await win.locator('.merge-controls select').first().inputValue()) === 'fusion', 'standaardmethode is belichtingsfusie');
  await shot(win, 'hdr5-fusie-venster');
  const tf = await merge();
  const fusion = await stats();
  console.log(`     fusie: ${fmt(fusion)} (${tf.toFixed(1)} s)`);
  ok(fusion.w <= single[1].w - 20 && fusion.w >= single[1].w - 30, `bijgesneden tot het gemeenschappelijke gebied (${fusion.w} x ${fusion.h})`);
  ok(fusion.hi < single[2].hi && fusion.hi <= single[1].hi + 0.002, 'fusie: minder uitgebrand dan de lichte opnamen');
  ok(fusion.lo < single[0].lo && fusion.lo <= single[1].lo + 0.002, 'fusie: minder dichtgelopen dan de donkere opnamen');
  ok(fusion.layers === 1 && /Belichtingsfusie/.test(fusion.names[0]), `nieuw document met één laag "${fusion.names[0]}"`);
  await shot(win, 'hdr5-fusie');
  await closeAll();

  // ---------- HDR met tonemapping ----------
  await openAndLoad('file.mergeHdr');
  await setMode('hdr');
  await win.waitForSelector('.merge-controls label[title^="Gloed: straal"]');
  await win.locator('.merge-controls input[type=checkbox]').first().check();
  await win.waitForTimeout(400);
  await shot(win, 'hdr5-hdr-venster');
  const th = await merge();
  const hdr = await stats();
  console.log(`     HDR: ${fmt(hdr)} (${th.toFixed(1)} s)`);
  ok(hdr.mean > 0.12 && hdr.mean < 0.8 && hdr.hi < single[2].hi && hdr.lo < single[0].lo, 'HDR met tonemapping: hoge lichten en schaduwen behouden');
  await shot(win, 'hdr5-hdr');
  await closeAll();

  // ---------- als lagen met maskers ----------
  await openAndLoad('file.mergeHdr');
  await setMode('layers');
  await win.waitForSelector('.merge-controls label[title^="Zachte overgang"]');
  await merge();
  const lay = await stats();
  ok(lay.layers === 3 && lay.masks === 2, `als lagen: 3 lagen, 2 met masker (${lay.names.join(' | ')})`);
  ok(/basis/.test(lay.names[2]) && /hoge lichten/.test(lay.names.join()) && /schaduwen/.test(lay.names.join()), 'basis onderaan, donkere opname op de hoge lichten, lichte op de schaduwen');
  ok(lay.hi <= single[1].hi + 0.002 && lay.lo <= single[1].lo + 0.002, `gemengd beeld niet slechter dan 0 EV (${fmt(lay)})`);
  await shot(win, 'hdr5-lagen');
  await closeAll();

  // ---------- stapelen ----------
  await openAndLoad('file.stack');
  ok((await win.locator('.merge-controls select').first().inputValue()) === 'stack', 'Opnamen stapelen opent met de methode Stapelen');
  const statSel = win.locator('.merge-controls select').nth(1);
  await statSel.selectOption('max');
  await merge();
  const mx = await stats();
  ok(mx.mean >= single[2].mean - 0.02, `lichtste (maximum): ${mx.mean.toFixed(3)} ≥ +2 EV ${single[2].mean.toFixed(3)}`);
  await closeAll();
  await openAndLoad('file.stack');
  await win.locator('.merge-controls select').nth(1).selectOption('min');
  await merge();
  const mn = await stats();
  ok(mn.mean <= single[0].mean + 0.02, `donkerste (minimum): ${mn.mean.toFixed(3)} ≤ −2 EV ${single[0].mean.toFixed(3)}`);
  await closeAll();

  // ---------- als lagen (lightpainting) en lagen automatisch uitlijnen ----------
  await ev(() => window.__yelu.run('file.stack'));
  await win.waitForSelector('.merge-dialog');
  await win.locator('.merge-dialog button:has-text("Foto\'s toevoegen")').click();
  await win.locator('.merge-pick select').selectOption('none');
  await win.locator('.merge-dialog button:has-text("Laden en uitlijnen")').click();
  await win.waitForSelector('.merge-dialog .raw-preview canvas', { timeout: 120000 });
  await setMode('stackLayers');
  await win.waitForSelector('.merge-controls label[title^="Overvloeimodus"]');
  ok((await win.locator('.merge-controls select').nth(1).inputValue()) === 'lighten', 'als lagen: standaard overvloeien met Lichter');
  await merge();
  const st = await ev(() => {
    const s = window.__yelu.activeDoc().state;
    return { n: s.layers.length, blends: s.layers.map((l) => l.blend), w: s.width };
  });
  ok(st.n === 3 && st.blends.join() === 'lighten,lighten,normal' && st.w === single[0].w, `3 lagen op volle grootte, bovenste twee op Lichter (${st.blends.join(', ')})`);
  // onderste laag (−2 EV, niet verschoven) actief maken en de rest erop uitlijnen
  await ev(() => {
    const d = window.__yelu.activeDoc();
    const ls = d.state.layers;
    d.history.reset({ ...d.history.current, activeLayerId: ls[ls.length - 1].id }, 'test');
    window.__tilesBefore = ls[0].tiles;
  });
  await ev(() => window.__yelu.run('layer.autoAlign'));
  await win
    .waitForFunction(() => window.__yelu.activeDoc().state.layers[0].tiles !== window.__tilesBefore, null, { timeout: 300000 })
    .catch(() => ok(false, 'lagen automatisch uitlijnen veranderde niets: ' + JSON.stringify([])));
  await waitIdle(win);
  console.log('     meldingen: ' + JSON.stringify(await ev(() => window.__yelu.ui().toasts.map((t) => t.text ?? t.message))));
  const alpha = await ev(async () => {
    const d = window.__yelu.activeDoc();
    const ls = d.state.layers;
    // alleen de bovenste laag (+2 EV, inhoud 11 px naar links en 7 omlaag verschoven) zichtbaar
    for (const l of ls.slice(1)) d.setLayerProps(l.id, { visible: false }, 'test');
    const w = d.state.width;
    const h = new Uint16Array(await d.compositePixels());
    const a = (x, y) => h[(y * w + x) * 4 + 3];
    const H = d.state.height;
    return { left: a(4, 300), leftIn: a(30, 300), bottom: a(300, H - 3), bottomIn: a(300, H - 20) };
  });
  ok(alpha.left === 0 && alpha.leftIn !== 0 && alpha.bottom === 0 && alpha.bottomIn !== 0, `lagen automatisch uitlijnen: opgeschoven laag heeft een doorzichtige rand links en onder (${JSON.stringify(alpha)})`);
  await shot(win, 'hdr5-lightpainting-lagen');
  await closeAll();

  // venster: annuleren ruimt op
  await ev(() => window.__yelu.run('file.mergeHdr'));
  await win.waitForSelector('.merge-dialog');
  ok(await win.locator('.merge-dialog button.primary').isDisabled(), 'Laden blijft uit zonder opnamen');
  await win.locator('.merge-dialog button:has-text("Annuleren")').click();
  ok(!(await ev(() => window.__yelu.ui().dialog)), 'venster gesloten');

  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'hdr5-fout').catch(() => {});
} finally {
  await app.close().catch(() => {});
}
console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
process.exit(failed() ? 1 : 0);
