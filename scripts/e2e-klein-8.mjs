// Kleine functies, deel 8: terug naar bewaard, dupliceren, sluiten, bestandsinfo, export met een grootste bestandsgrootte.
import fs from 'node:fs';
import path from 'node:path';
import { ok, shot, compositePixel } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

const out = '/tmp/klein8';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

await suite('klein-8', async ({ win, ev, change, run, open }) => {
  await open();
  const px = async (x, y) => (await compositePixel(win, x, y)).slice(0, 3).map((v) => +v.toFixed(3));
  const docs = () => ev(() => window.__yelu.ui().docs.map((d) => d.state.title));
  const a = await px(600, 60);
  await run('image.flipH');
  await ev(() => window.__yelu.setUi({ fg: '#ff0000' }));
  await run('edit.fillFg');
  await run('file.revert');
  ok(String(await px(600, 60)) === String(a), 'terug naar de geopende foto');
  await run('edit.undo');
  ok((await px(600, 60))[0] === 1, 'terugkeren is zelf ongedaan te maken');
  await ev((p) => window.__yelu.activeDoc().saveProject(p), path.join(out, 'proef.yelu'));
  await run('image.flipV');
  await run('edit.fillBg');
  await run('file.revert');
  { const s = await ev(() => [window.__yelu.activeDoc().dirty, window.__yelu.activeDoc().history.entries.at(-1).label]); ok((await px(600, 60))[1] === 0 && s[0] === false, `terug naar laatst bewaard (${s})`); }

  // dupliceren: los document, en het origineel mag dicht
  await run('edit.undo'); await run('edit.undo'); await run('edit.undo'); await run('edit.undo'); 
  await run('select.all');
  await ev(() => window.__yelu.run('image.duplicate'));
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 2 && !window.__yelu.ui().task);
  const b = await px(600, 60);
  await ev(() => window.__yelu.ui().docs[0].markSaved());
  await win.locator('.doc-tab').nth(1).click({ button: 'right' });
  await shot(win, 'klein8-tabmenu');
  await win.getByText('Andere documenten sluiten').click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1);
  ok(/kopie/.test(String(await docs())), `dupliceren en andere sluiten (${await docs()})`);
  await run('select.deselect');
  await run('image.flipH');
  { const c = await px(1199 - 600, 60); ok(c.every((v, i) => Math.abs(v - b[i]) < 0.03), `kopie werkt zonder het origineel (${b} ${c})`); }

  // bestandsinfo
  await ev(() => window.__yelu.run('file.info'));
  const field = (n) => win.locator('.form input[type=text]').nth(n);
  await field(0).fill('Meer in de winter');
  await field(1).fill('Proef & Zoon');
  await field(2).fill('© 2026 Proef');
  await win.locator('.form textarea').fill('Een bevroren meer');
  await win.getByLabel('Maker en copyright bij elke foto invullen').check();
  await shot(win, 'klein8-bestandsinfo');
  await win.locator('.form button.primary').click();
  await win.waitForFunction(() => window.__yelu.ui().prefs.info?.author === 'Proef & Zoon');
  const exp = (patch, name) => ev(async ([patch, p]) => { const E = window.__yelu; const pr = { id: 'x', name: 'x', format: 'jpeg', quality: 95, bitDepth: 8, targetSpace: 'srgb', embedIcc: true, size: { mode: 'original' }, sharpen: 0, medium: 'screen', watermark: null, suffix: '', ...patch }; return E.exportWithPreset(E.activeDoc(), pr, p); }, [patch, path.join(out, name)]);
  for (const [f, n] of [['jpeg', 'a.jpg'], ['png', 'a.png'], ['webp', 'a.webp'], ['tiff', 'a.tif']]) {
    const r = await exp({ format: f }, n);
    const t = fs.readFileSync(path.join(out, n)).toString('utf8');
    ok(t.includes('Proef &amp; Zoon') && t.includes('© 2026 Proef') && r.bytes === fs.statSync(path.join(out, n)).size, `${f} met maker en copyright`);
  }
  await exp({ format: 'webp', embedIcc: false, keepExif: false }, 'b.webp');
  {
    const r = await exp({ maxKb: 60 }, 'klein.jpg'), s = fs.statSync(path.join(out, 'klein.jpg')).size;
    ok(s <= 60 * 1024 && s > 50 * 1024 && r.quality < 95, `hoogstens 60 kB: ${(s / 1024).toFixed(1)} kB met kwaliteit ${r.quality}`);
    const w = await exp({ maxKb: 5 }, 'onmogelijk.jpg');
    ok(w.warnings.some((x) => x.includes('lukt niet')), 'melding als het niet kan');
  }
  await ev(() => window.__yelu.setUi({ dialog: 'export' }));
  await win.waitForTimeout(300);
  await shot(win, 'klein8-export');
  await ev(() => window.__yelu.setUi({ dialog: null }));
  await ev(() => window.__yelu.activeDoc().markSaved());
  await ev(() => window.__yelu.run('file.closeAll'));
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 0);
  ok(true, 'alles sluiten');
});
