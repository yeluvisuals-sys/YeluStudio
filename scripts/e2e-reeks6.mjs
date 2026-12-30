// Blok 6: een ontwerp vullen uit een lijst (tekst, foto, tonen) en contactbladen.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { suite } from './e2e-suite10.mjs';
import { waitIdle, shot, ok } from './e2e-lib.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yelu-reeks-'));
await suite('reeks6', async ({ app, win, ev, open, change, photo }) => {
  await win.setViewportSize({ width: 1536, height: 816 }).catch(() => {});
  await open();
  const go = (id) => ev((i) => void window.__yelu.run(i), id);
  const pickDir = (d) => app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, d);
  const px = (x, y) => ev(([x, y]) => window.__yelu.viewPixel(x, y), [x, y]);
  // foto's: effen kleuren in verschillende verhoudingen
  for (const [n, c, w, h] of [['an.png', [1, 0, 0, 1], 900, 300], ['bo.png', [0, 1, 0, 1], 300, 900], ['cas.png', [0, 0, 1, 1], 500, 500]])
    await ev(async ([p, c, w, h]) => { const b = new Uint16Array(w * h * 4), H = (v) => (v ? 0x3c00 : 0); for (let i = 0; i < b.length; i++) b[i] = H(c[i % 4]); await window.yelu.encodeImage({ path: p, format: 'png', width: w, height: h, bitDepth: 8, quality: 90, sourceSpace: 'srgb', targetSpace: 'srgb', embedIcc: true, lossless: false }, b.buffer); }, [path.join(tmp, n), c, w, h]);

  // ---- ontwerp: tekst met gat, vaste tekstlaag, ovaal als fotokader ----
  const style = { font: 'Inter', size: 80, bold: false, italic: false, color: '#ffffff', align: 'left', leading: 1.2, tracking: 0, vertical: false };
  await change(() => ev(async (style) => { const T = await window.__yelu.textOps(), d = window.__yelu.activeDoc(); await T.addTextLayer(d, { ...style, content: 'Dag {Naam}!', x: 100, y: 100 }); }, style));
  await change(() => ev(async (style) => { const T = await window.__yelu.textOps(), d = window.__yelu.activeDoc(); const id = await T.addTextLayer(d, { ...style, content: 'functie', x: 100, y: 250 }); d.commit({ ...d.history.current, layers: d.history.current.layers.map((l) => (l.id === id ? { ...l, name: 'Functie' } : l)) }, 'naam'); }, style));
  await change(() => ev(async () => { const S = await window.__yelu.shapeOps(), d = window.__yelu.activeDoc(); await S.addShapeLayer(d, { kind: 'ellipse', a: [900, 200], b: [1300, 600], fill: '#888888', stroke: null, strokeWidth: 0, radius: 0, sides: 5, star: false, starDepth: 0.5, custom: 'heart', arrow: false }); }));
  await change(() => ev(() => { const d = window.__yelu.activeDoc(), l = d.history.current.layers[0]; d.commit({ ...d.history.current, layers: [{ ...l, name: 'Foto' }, ...d.history.current.layers.slice(1)] }, 'naam'); }));
  await waitIdle(win);
  const steps = await ev(() => window.__yelu.activeDoc().history.entries.length);

  await go('file.series');
  await pickDir(tmp);
  await win.getByRole('textbox', { name: 'Lijst' }).fill('Naam\tFunctie\tFoto\nAn\tKok\tan.png\nBo\t\tbo\nCas\tBakker\tkwijt.png');
  await win.getByRole('button', { name: "Map met foto's…" }).click();
  await win.waitForFunction(() => { const c = document.querySelector('.series-preview canvas'); return c && c.width !== 300; }, null, { timeout: 60000 });
  await win.waitForTimeout(300);
  ok((await win.getByLabel('Inhoud van Foto').inputValue()) === 'Foto' && (await win.getByLabel('Inhoud van Functie').inputValue()) === 'Functie', 'kolommen met dezelfde naam vanzelf gekoppeld');
  await shot(win, 'reeks6-venster');
  const foot = await win.locator('.series-dialog footer').boundingBox();
  ok(foot.y + foot.height <= 816, `venster past (${Math.round(foot.y + foot.height)})`);
  const mid = await ev(() => { const c = document.querySelector('.series-preview canvas'); return [...c.getContext('2d').getImageData(Math.round(c.width * 1100 / 1600), Math.round(c.height * 400 / 1066), 1, 1).data]; });
  ok(mid[0] > 240 && mid[1] < 15, `voorbeeld toont de foto van An (${mid})`);
  await win.locator('[title="Next Data Set"]').click();
  await win.locator('[title="Next Data Set"]').click();
  await win.locator('.series-right .error').waitFor({ timeout: 60000 });
  ok((await win.locator('.series-right .error').innerText()).includes('kwijt.png'), 'ontbrekende foto wordt gemeld');

  const out = path.join(tmp, 'uit');
  fs.mkdirSync(out);
  await pickDir(out);
  await win.getByRole('button', { name: 'Alle 3 versies bewaren…' }).click();
  await win.waitForFunction(() => !window.__yelu.ui().dialog, null, { timeout: 10000 });
  await win.waitForFunction(() => !window.__yelu.ui().task && [...document.querySelectorAll('.toast')].some((t) => /versies? bewaard/.test(t.textContent)), null, { timeout: 90000 });
  ok(fs.readdirSync(out).sort().join() === 'An.png,Bo.png', `twee bestanden, de derde gemeld (${fs.readdirSync(out)})`);
  ok((await ev(() => window.__yelu.activeDoc().history.entries.length)) === steps, 'het ontwerp zelf is niet veranderd');
  await open(path.join(out, 'Bo.png'));
  const c = await px(1100, 400), corner = await px(905, 205);
  ok(c[1] > 0.9 && c[0] < 0.1 && corner[1] < 0.9, `Bo: foto in het ovaal, hoek blijft vrij (${c.slice(0, 3).map((v) => v.toFixed(2))} / ${corner.slice(0, 3).map((v) => v.toFixed(2))})`);
  await shot(win, 'reeks6-bo');
  await ev(() => { const d = window.__yelu.activeDoc(); d.savedState = d.history.current; d.savedSnaps = d.snapKey(); return window.__yelu.closeDoc(); });

  // een rij in het document, als één stap
  await go('file.series');
  await win.waitForTimeout(1500);
  await change(() => win.getByRole('button', { name: 'Deze rij in het document zetten' }).click(), 30000);
  const names = await ev(() => window.__yelu.activeDoc().state.layers.map((l) => l.text?.content ?? l.name));
  ok(names.includes('Dag An!') && names.includes('Kok'), `rij in het document (${names})`);
  await change(() => go('edit.undo'));
  ok((await ev(() => window.__yelu.activeDoc().state.layers.map((l) => l.text?.content))).includes('Dag {Naam}!'), 'ongedaan gemaakt');

  // meerdere bladzijden in één PDF
  await go('file.series');
  await win.locator('.series-right select').first().selectOption('b-print-pdf');
  await win.getByRole('button', { name: 'Alle 3 versies bewaren…' }).click();
  await win.waitForFunction(() => !window.__yelu.ui().task && [...document.querySelectorAll('.toast')].some((t) => /2 bladzijden/.test(t.textContent)), null, { timeout: 90000 });
  const pdf = fs.readdirSync(out).find((f) => f.endsWith('.pdf'));
  ok(pdf && fs.readFileSync(path.join(out, pdf), 'latin1').includes('/Count 2'), `één PDF met twee bladzijden (${pdf})`);

  // ---- contactblad ----
  await ev((f) => window.__yelu.setUi({ batchFiles: f, dialog: 'sheet' }), [photo, path.join(tmp, 'an.png'), path.join(tmp, 'bo.png'), path.join(tmp, 'cas.png'), path.join(tmp, 'kapot.jpg')]);
  await win.getByLabel('Naast elkaar').fill('2');
  await win.getByLabel('Onder elkaar').fill('2');
  await win.getByLabel('Resolutie (dpi)').fill('100');
  await win.getByLabel('Titel bovenaan').fill('Proefdruk');
  await shot(win, 'reeks6-contact');
  const f2 = await win.locator('.sheet-dialog footer').boundingBox();
  ok(f2.y + f2.height <= 816 && (await win.locator('.sheet-dialog').innerText()).includes('5 foto\'s, 2 bladen'), 'contactbladvenster past en telt de bladen');
  const n0 = await ev(() => window.__yelu.ui().docs.length);
  fs.writeFileSync(path.join(tmp, 'kapot.jpg'), 'geen foto');
  await win.getByRole('button', { name: 'Contactblad maken' }).click();
  await win.waitForFunction((n) => window.__yelu.ui().docs.length === n + 2 && !window.__yelu.ui().task, n0, { timeout: 90000 });
  await ev(() => { const d = window.__yelu.ui().docs; window.__yelu.setUi({ activeId: d[d.length - 2].id }); });
  await waitIdle(win);
  await win.waitForTimeout(800);
  const s = await ev(() => { const s = window.__yelu.activeDoc().state; return { w: s.width, h: s.height, ppi: s.ppi, names: s.layers.map((l) => l.name) }; });
  ok(s.w === 827 && s.h === 1169 && s.ppi === 100 && s.names.length === 10, `blad 1: ${s.w} × ${s.h}, lagen ${s.names}`);
  await shot(win, 'reeks6-blad');
  ok([...(await ev(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent)))].some((t) => t.includes('kapot.jpg')), 'kapotte foto overgeslagen en gemeld');
});
fs.rmSync(tmp, { recursive: true, force: true });
