// Rendert kant-en-klare ontwerpen naar PNG, voor de voorbeeldplaatjes en om ze na te kijken.
// node scripts/render-templates.mjs <map met foto's> <uitvoermap> <breedte> [id[:formaat] …]
// In de fotomap: foto.jpg, foto2.jpg, … en uitgeknipt met doorzichtige rand: foto-cut.png, foto2-cut.png, …
import fs from 'node:fs';
import path from 'node:path';
import { launch } from './e2e-lib.mjs';

const [photos, out, width, ...want] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const { app, win, errors } = await launch();
const files = Object.fromEntries(fs.readdirSync(photos).filter((f) => /\.(jpe?g|png)$/.test(f)).map((f) => [path.parse(f).name, fs.readFileSync(path.join(photos, f)).toString('base64')]));
try {
  await win.evaluate(async (files) => {
    const { toHalf } = await window.__yelu.half();
    const lut = Uint16Array.from({ length: 256 }, (_, i) => toHalf(i / 255));
    window.__photos = {};
    for (const [k, b] of Object.entries(files)) {
      const im = await createImageBitmap(new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))])), c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d');
      g.drawImage(im, 0, 0);
      const q = g.getImageData(0, 0, im.width, im.height).data, px = new Uint16Array(q.length);
      for (let i = 0; i < q.length; i++) px[i] = lut[q[i]];
      window.__photos[k] = { px, w: im.width, h: im.height, space: 'srgb', alpha: k.endsWith('-cut') ? Float32Array.from({ length: im.width * im.height }, (_, i) => q[i * 4 + 3] / 255) : undefined };
    }
    for (const [k, p] of Object.entries(window.__photos)) { const c = window.__photos[k + '-cut']; if (c && c.w === p.w && c.h === p.h) { p.alpha = c.alpha; c.px = p.px; } }
  }, files);
  const all = await win.evaluate(async () => (await window.__yelu.templates()).TEMPLATES.map((t) => [t.id, t.cat]));
  for (const w of want.length ? want : all.map((a) => a[0])) {
    const [id, format] = w.split(':'), t0 = Date.now();
    try {
      const r = await win.evaluate(async ([id, format, width]) => {
        const FM = { poster: [1400, 1980], post: [1080, 1350], square: [1080, 1080], story: [1080, 1920] };
        const O = await window.__yelu.templateOps(), t = (await window.__yelu.templates()).templateById(id), layers = t.layers(), P = window.__photos, photos = {};
        for (const l of layers) if (l.k === 'photo') photos[l.id] ??= (P[l.id] || P[l.id + '-cut'] ? 0 : layers.some((x) => x.k === 'photo' && x.id === l.id && x.cut) ? P['foto-cut'] : 0) || (layers.some((x) => x.k === 'photo' && x.id === l.id && x.cut) ? P[l.id + '-cut'] : 0) || P[l.id] || P.foto;
        const d = await O.buildTemplate(window.__yelu.ui().gpu, window.yelu, t, width >= 2000 ? format || t.cat : (([w, h]) => ({ id: format || t.cat, nl: '', en: '', cat: t.cat, w: Math.min(w, width), h: Math.round((h * Math.min(w, width)) / w) }))(FM[format || t.cat]), { photos, texts: {} });
        const { width: W, height: H } = d.history.current, px = new Uint16Array(await d.compositePixels()), { fromHalf } = await window.__yelu.half();
        const T = Float32Array.from({ length: 65536 }, (_, i) => fromHalf(i)), im = new ImageData(W, H);
        for (let i = 0; i < px.length; i++) im.data[i] = T[px[i]] * 255 + 0.5;
        await d.close();
        const w = Math.min(W, width), h = Math.round((H * w) / W), a = await createImageBitmap(im, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }), c = new OffscreenCanvas(w, h);
        c.getContext('2d').drawImage(a, 0, 0);
        const u = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
        let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
        return btoa(s);
      }, [id, format, +width]);
      fs.writeFileSync(path.join(out, `${w.replace(':', '-')}.png`), Buffer.from(r, 'base64'));
      console.log(id, format ?? '', Date.now() - t0, 'ms');
    } catch (e) { console.log('FOUT', id, String(e).slice(0, 500)); }
  }
} finally {
  if (errors.length) console.log(errors.slice(0, 5));
  app.process().kill('SIGKILL');
  process.exit(0);
}
