// Fase 10 blok 5: vervagingsgalerie, filtergalerie en de overige filters, elk via het echte venster.
// Gebruik: xvfb-run -a node scripts/e2e-filters10.mjs <foto.jpg>
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ok, shot, tmp, docToPage, waitIdle } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';
import { GALLERY, newEffect } from '../src/core/galleryEffects.ts';

const klein = path.join(tmp, 'klein.jpg');
execFileSync('python3', ['-c', `import sys;from PIL import Image;im=Image.open(sys.argv[1]).convert('RGB');im.thumbnail((900,900));im.save(sys.argv[2],quality=95)`, process.argv[2], klein]);

const NEW = ['average', 'shapeBlur', 'fieldBlur', 'irisBlur', 'pathBlur', 'spinBlur', 'wave', 'zigzag', 'polar', 'shear', 'wind', 'diffuse', 'extrude', 'tiles', 'traceContour', 'solarize', 'colorHalftone', 'pointillize', 'mezzotint', 'facet', 'fragment', 'clouds', 'diffClouds', 'fibers', 'lensFlare', 'lighting', 'offset', 'colorToAlpha', 'custom'];

await suite('filters10', async ({ win, ev, change, run, open }) => {
  await win.setViewportSize({ width: 1536, height: 816 }).catch(() => {});
  await open(klein);
  const [W, H] = await ev(() => { const s = window.__yelu.activeDoc().state; return [s.width, s.height]; });
  /** 6 × 4 punten uit het beeld */
  const grid = () => ev(async ([W, H]) => { const d = window.__yelu.activeDoc(); const o = []; for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) o.push(...(await d.compositor.samplePixel(d.program, Math.floor(((x + 0.5) * W) / 6), Math.floor(((y + 0.5) * H) / 4)))); return o; }, [W, H]);
  const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  const start = async (id) => { await ev((i) => void window.__yelu.run('filter.open:' + i), id); };
  const dlg = '.modal, .floating';
  const base = await grid();
  const fits = async (id) => {
    const r = await ev(() => { const m = [...document.querySelectorAll('.modal, .floating')].at(-1); if (!m) return null; const b = m.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom), innerHeight, m.scrollWidth - m.clientWidth]; });
    if (r && (r[0] < 0 || r[1] > r[2] || r[3] > 1)) ok(false, `venster ${id} past niet (${r})`);
  };
  for (const id of NEW) {
    await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
    await start(id);
    await win.waitForFunction(() => window.__yelu.ui().dialog === 'filter' || window.__yelu.activeDoc().history.current !== window.__h0, null, { timeout: 30000 });
    if (await ev(() => window.__yelu.ui().dialog === 'filter')) {
      await win.waitForTimeout(400);
      await fits(id);
      await win.locator('button.primary').last().click();
    }
    await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0 && !window.__yelu.ui().dialog, null, { timeout: 120000 });
    await waitIdle(win);
    const d = diff(base, await grid());
    ok(d > 0.0005 && Number.isFinite(d), `${id}: verschil ${d.toFixed(4)}`);
    if (['tiles', 'lighting', 'lensFlare', 'extrude'].includes(id)) await shot(win, 'filters10-' + id);
    await run('edit.undo');
  }

  // ---- merktekens slepen en toevoegen ----
  await start('irisBlur');
  await win.waitForSelector('.filter-mark');
  await win.waitForTimeout(1500);
  const m = await win.locator('[data-mark="0"]').boundingBox();
  const to = await docToPage(win, W * 0.3, H * 0.4);
  await win.mouse.move(m.x + m.width / 2, m.y + m.height / 2);
  await win.mouse.down();
  await win.mouse.move(...to, { steps: 5 });
  await win.mouse.up();
  const items = () => ev(() => window.__yelu.ui().filterMarks.items);
  let it = await items();
  ok(Math.abs(it[0].x - 0.3) < 0.02 && Math.abs(it[0].y - 0.4) < 0.02, `merkteken versleept (${it[0].x.toFixed(2)}, ${it[0].y.toFixed(2)})`);
  await win.mouse.click(...(await docToPage(win, W * 0.1, H * 0.85)));
  it = await items();
  ok(it.length === 2, 'klik op een lege plek zet er een bij');
  await win.waitForTimeout(2500);
  await shot(win, 'filters10-iris');
  await change(() => win.locator('button.primary').last().click(), 60000);
  ok(await ev(() => !window.__yelu.ui().filterMarks), 'merktekens weg na toepassen');
  await run('edit.undo');

  // ---- filtergalerie: twee effecten, slim filter en opnieuw openen ----
  await run('layer.toSmart');
  await start('gallery');
  await win.waitForSelector('.gallery-list button');
  await fits('gallery');
  await win.locator('.gallery-list button').nth(1).click();
  await win.locator('button[title*="New Effect Layer"]').click();
  await win.locator('.gallery-edit button:has-text("Schets")').first().click();
  await win.locator('.gallery-list button').first().click();
  await win.waitForTimeout(2500);
  await fits('gallery 2');
  await shot(win, 'filters10-galerie');
  await change(() => win.locator('button.primary').last().click(), 60000);
  const g = await ev(() => { const f = window.__yelu.activeDoc().activeLayer.smart.filters[0]; return f && JSON.parse(f.values.effects).map((e) => e.filter); });
  ok(g?.length === 2 && diff(base, await grid()) > 0.005, `galerie als slim filter (${g})`);
  await run('edit.undo');
  await run('edit.undo');

  // ---- elk effect van de galerie rekent en verandert iets ----
  const bad = [];
  for (const g of GALLERY) {
    const values = { effects: JSON.stringify([newEffect(g.id, '#203040', '#f0e0c0')]) };
    try {
      await change(() => ev((values) => window.__yelu.automation().then((m) => m.playStep(window.__yelu.activeDoc(), { type: 'filter', nl: 'Filtergalerie', spec: 'gallery', values })), values), 60000);
      const d = diff(base, await grid());
      if (!(d > 0.0003)) bad.push(`${g.id} (${d})`);
    } catch (e) {
      bad.push(`${g.id}: ${String(e).slice(0, 120)}`);
      continue;
    }
    await run('edit.undo');
  }
  ok(!bad.length, `alle ${GALLERY.length} effecten van de galerie werken (${bad.join('; ')})`);

  // ---- lege laag ----
  await run('layer.new');
  await start('clouds');
  await win.waitForFunction(() => window.__yelu.ui().dialog === 'filter', null, { timeout: 15000 });
  await change(() => win.locator('button.primary').last().click(), 60000);
  ok(await ev(() => Object.keys(window.__yelu.activeDoc().activeLayer.tiles).length > 0), 'wolken op een lege laag');
  await shot(win, 'filters10-wolken');
});
