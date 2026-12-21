// Snelheid van het RAW-venster: na het slepen van een schuif moet het eindbeeld snel klaar zijn,
// ook bij zware instellingen (ruis verwijderen, korrel, kleurgradatie).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-rawspeed.mjs <bestand.ARW>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed } from './e2e-lib.mjs';

const raw = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(raw)) throw new Error('geef een RAW-bestand mee');
const { app, win, errors } = await launch();
const RD = '.raw-dialog';
const frames = [];
const STEPS = Number(process.env.STEPS ?? 40);
const idle = () => win.waitForFunction(() => document.querySelector('.raw-badges .badge')?.textContent !== 'Bezig…', null, { timeout: 120000 });
// tijd tot het laatste beeld: we kijken naar de voorvertoning zelf, tot ze 2 s niet meer verandert
const settledMs = () =>
  win.evaluate(
    () =>
      new Promise((resolve) => {
        const t0 = performance.now();
        const hash = () => {
          const c = document.querySelector('.raw-preview canvas');
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let h = 0;
          for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0;
          return h + ':' + c.width;
        };
        let last = hash(), changed = t0;
        const iv = setInterval(() => {
          const now = performance.now(), h = hash();
          if (h !== last) { last = h; changed = now; }
          const busy = document.querySelector('.raw-badges .badge')?.textContent === 'Bezig…';
          if (!busy && now - changed > 2000) { clearInterval(iv); resolve(Math.round(changed - t0)); }
          if (now - t0 > 60000) { clearInterval(iv); resolve(99999); }
        }, 20);
      }),
  );
// tellen hoeveel verschillende beelden er tijdens het slepen te zien zijn (meeleven met de muis)
const countStart = () =>
  win.evaluate(() => {
    const w = window;
    w.__frames = 0;
    let last = '';
    w.__frameIv = setInterval(() => {
      const c = document.querySelector('.raw-preview canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0;
      const k = h + ':' + c.width;
      if (k !== last) { last = k; w.__frames++; }
    }, 30);
  });
const countStop = () => win.evaluate(() => { clearInterval(window.__frameIv); return window.__frames - 1; });
const fold = (name) => win.locator(`${RD} .fold-head`, { hasText: name }).click();

// sleep de muis over een schuif, zoals een gebruiker doet (veel tussenwaarden)
async function drag(rangeLocator, from, to) {
  await rangeLocator.scrollIntoViewIfNeeded();
  const b = await rangeLocator.boundingBox();
  const y = b.y + b.height / 2;
  await win.mouse.move(b.x + b.width * from, y);
  await win.mouse.down();
  await countStart();
  for (let i = 1; i <= STEPS; i++) {
    await win.mouse.move(b.x + b.width * (from + ((to - from) * i) / STEPS), y);
    await win.waitForTimeout(25);
  }
  frames.push(await countStop());
  await win.mouse.up();
}

try {
  await win.evaluate((p) => { window.__yelu.openFiles([p]); }, raw);
  await win.waitForSelector(`${RD} .raw-preview canvas`, { timeout: 120000 });
  await idle();
  await win.waitForTimeout(500);

  const results = [];
  // ruis verwijderen (Ruisreductie)
  const denoise = win.locator(`${RD} .raw-slider:has(.slider-label:text-is("Ruis verwijderen")) input[type=range]`);
  await drag(denoise, 0.02, 0.8);
  results.push(['ruis verwijderen', await settledMs()]);

  // korrel toevoegen (Effecten)
  await fold('Effecten');
  const fx = `${RD} .fold.open:has(.fold-head:has-text("Effecten"))`;
  const grain = win.locator(`${fx} .slider:has(.slider-label:text-is("Hoeveelheid")) input[type=range]`).nth(1);
  await drag(grain, 0.02, 0.7);
  results.push(['korrel', await settledMs()]);

  // kleurgradatie: sleep in het wiel
  await fold('Kleurgradatie');
  const wheel = win.locator(`${RD} .color-wheel`).first();
  await wheel.scrollIntoViewIfNeeded();
  const wb = await wheel.boundingBox();
  await win.mouse.move(wb.x + wb.width * 0.5, wb.y + wb.height * 0.5);
  await win.mouse.down();
  await countStart();
  for (let i = 1; i <= STEPS; i++) {
    const a = (i / STEPS) * Math.PI;
    await win.mouse.move(wb.x + wb.width * (0.5 + 0.35 * Math.cos(a)), wb.y + wb.height * (0.5 - 0.35 * Math.sin(a)));
    await win.waitForTimeout(25);
  }
  frames.push(await countStop());
  await win.mouse.up();
  results.push(['kleurgradatie', await settledMs()]);

  results.forEach(([n, ms], i) => {
    ok(frames[i] >= 3, `${n}: beeld volgt tijdens het slepen (${frames[i]} tussenbeelden)`);
    ok(ms < 1500, `${n}: scherp beeld ${ms} ms na loslaten`);
  });
  ok(errors.length === 0, 'geen fouten in de console' + (errors.length ? ': ' + errors.join(' | ') : ''));
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.message ?? e));
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]);
  try { app.process().kill(); } catch {}
}
if (failed()) { console.log('Snelheidstest RAW-venster: FOUT'); process.exit(1); }
console.log('Snelheidstest RAW-venster geslaagd.');
