// Kleine functies, deel 5 (met een RAW-bestand): pipet voor de witbalans, en bewaarde delen bij een nieuwe ontwikkeling.
// De testfoto heeft in het midden een grijs vlak.
import { ok, shot, compositePixel, waitIdle } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('klein-5', async ({ win, ev, change, run, photo }) => {
  await ev((p) => void window.__yelu.openFiles([p]), photo);
  const cv = win.locator('.raw-preview canvas').first();
  await cv.waitFor({ timeout: 60000 });
  await win.waitForTimeout(3000);
  const mid = () => ev(() => { const c = document.querySelector('.raw-preview canvas'); return [...c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data].slice(0, 3); });
  const a = await mid();
  await win.locator('.wb-pick').click();
  const b = await cv.boundingBox();
  await win.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await win.waitForFunction(() => document.querySelector('.raw-controls select')?.value === 'custom', null, { timeout: 60000 });
  await win.waitForTimeout(3000);
  const c = await mid();
  const spread = (v) => Math.max(...v) - Math.min(...v);
  ok(spread(a) > 15 && spread(c) <= 3, `grijs vlak neutraal na de pipet (${a} wordt ${c})`);
  await shot(win, 'klein5-witbalans');
  await win.locator('.raw-dialog .primary').click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length > 0, null, { timeout: 60000 });
  await waitIdle(win);
  const px = (x, y) => compositePixel(win, x, y);
  const p = await px(100, 100);
  await ev(() => window.__yelu.setUi({ cropKeep: true }));
  await change(() => ev(async () => void (await window.__yelu.cropOps()).cropDocument(window.__yelu.activeDoc(), { angle: 0, x: 300, y: 200, w: 500, h: 400 }, 'Bijsnijden', undefined, undefined, { keep: true })));
  // opnieuw ontwikkelen na de uitsnede, dan alles terug
  await change(() => ev(async () => { const d = window.__yelu.activeDoc(), l = d.activeLayer; const s = { ...l.raw.settings, exposure: 1 }; const r = await window.yelu.rawRender(await window.yelu.sessionSourcePath(d.id), s, d.state.space, null); await d.applyRaw(l.id, r, s); }));
  await run('image.revealAll');
  const q = await px(100, 100), size = await ev(() => { const s = window.__yelu.activeDoc().state; return [s.width, s.height, s.layers[0].raw.crops?.length ?? 0]; });
  ok(q[0] > p[0] * 1.15 && size[0] === 1200 && size[1] === 800 && size[2] === 0, `bewaard deel krijgt de nieuwe ontwikkeling (${p[0].toFixed(2)} naar ${q[0].toFixed(2)}, ${size})`);
});
