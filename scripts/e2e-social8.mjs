// End-to-end test fase 8: socialmediaformaat (uitsnede + veilige zone) en nieuw document met social-sjabloon.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-social8.mjs <foto>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot } from './e2e-lib.mjs';

const photo = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
let { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const docs = () => ev(() => window.__yelu.ui().docs.length);

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  const orig = await ev(() => { const s = window.__yelu.activeDoc().state; return [s.width, s.height, window.__yelu.activeDoc().history.entries.length]; });

  await ev(() => window.__yelu.run('image.social'));
  await win.locator('button:has-text("Maken"):not([disabled])').waitFor({ timeout: 120000 });
  await win.locator('.floating select').first().selectOption('story');
  // klik links in het voorbeeld: uitsnede schuift naar links
  const box = await win.locator('.social-preview').boundingBox();
  await win.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.5);
  await shot(win, 'social8-venster');
  await win.locator('button:has-text("Maken")').click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 2, null, { timeout: 120000 });
  await waitIdle(win);
  const nd = await ev(() => { const d = window.__yelu.activeDoc(); return { w: d.state.width, h: d.state.height, g: d.state.guides, title: d.state.title, layers: d.state.layers.length }; });
  ok(nd.w === 1080 && nd.h === 1920, `story is 1080 × 1920 (${nd.w} × ${nd.h})`);
  ok(nd.g.h.join() === '250,1580' && nd.g.v.join() === '60,1020', `veilige zone als hulplijnen (${JSON.stringify(nd.g)})`);
  ok(nd.layers === 1 && /Story/.test(nd.title), `één laag, titel met formaat (${nd.title})`);
  await shot(win, 'social8-story');

  // het origineel is onveranderd
  const o2 = await ev(() => { const d = window.__yelu.ui().docs[0]; return [d.state.width, d.state.height, d.history.entries.length]; });
  ok(o2.join() === orig.join(), 'origineel ongewijzigd');

  // YouTube-miniatuur: andere verhouding
  await ev(() => { const u = window.__yelu.ui(); window.__yelu.setUi({ activeId: u.docs[0].id }); });
  await ev(() => window.__yelu.run('image.social'));
  await win.locator('button:has-text("Maken"):not([disabled])').waitFor({ timeout: 120000 });
  await win.locator('.floating select').first().selectOption('yt-thumb');
  await win.locator('button:has-text("Maken")').click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 3, null, { timeout: 120000 });
  await waitIdle(win);
  const yt = await ev(() => { const d = window.__yelu.activeDoc(); return [d.state.width, d.state.height]; });
  ok(yt.join() === '1280,720', `YouTube-miniatuur 1280 × 720 (${yt})`);

  // nieuw document met storysjabloon krijgt ook hulplijnen
  await ev(() => window.__yelu.run('file.new'));
  const sel = win.locator('.modal select').first();
  const opt = await sel.locator('option', { hasText: 'Story' }).getAttribute('value');
  await sel.selectOption(opt);
  await win.locator('.modal button.primary').click();
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 4, null, { timeout: 60000 });
  await waitIdle(win);
  const g = await ev(() => window.__yelu.activeDoc().state.guides);
  ok(g.h.length === 2 && g.v.length === 2, `nieuw storydocument met veilige zone (${JSON.stringify(g)})`);
  ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'social8-fout').catch(() => {});
} finally {
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
  try { app.process().kill(); } catch {}
  console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
  process.exit(failed() ? 1 : 0);
}
