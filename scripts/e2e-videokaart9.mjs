// End-to-end test fase 9: meten of AI op de videokaart sneller is (in de cloud is er geen DirectML: dan wint de processor).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-videokaart9.mjs
import { launch, ok, failed, shot } from './e2e-lib.mjs';
const { app, win, errors } = await launch();
await win.evaluate(() => window.__yelu.setUi?.({ dialog: 'prefs' }) ?? window.__yelu.run('app.prefs'));
await win.waitForSelector('select.ai-gpu');
ok((await win.locator('select.ai-gpu').inputValue()) === 'auto', 'standaard automatisch');
await win.locator('button', { hasText: 'Nu meten' }).click();
await win.waitForFunction(() => /Gemeten: processor/.test(document.body.innerText), null, { timeout: 90000 });
const p = await win.evaluate(() => window.yelu.getPrefs());
ok(p.aiGpuTest.cpu > 0 && p.aiGpuTest.on === false, `gemeten: ${JSON.stringify(p.aiGpuTest)}`);
await shot(win, 'videokaart9');
ok(!errors.length, `geen fouten ${errors.slice(0, 2)}`);
await app.close();
process.exit(failed() ? 1 : 0);
