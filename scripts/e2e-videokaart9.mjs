// End-to-end test: meten welke AI-motor het snelst is, en die daarna gebruiken.
// Met YELU_OPENVINO=…/libopenvino_c.so test je OpenVINO op de processor; zonder blijft de gewone motor in gebruik.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-videokaart9.mjs
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, shot, tmp } from './e2e-lib.mjs';
const { app, win, errors } = await launch();
const ov = !!process.env.YELU_OPENVINO;
const denoise = () => win.evaluate(async () => {
  const m = (await window.yelu.aiModels()).find((m) => m.id === 'scunet'), n = 256, px = new Uint16Array(n * n * 4);
  for (let i = 0; i < px.length; i++) px[i] = i % 4 === 3 ? 0x3c00 : 0x3800 + ((i * 7919) % 255);
  const run = async () => { const t = performance.now(); const r = new Uint16Array(await window.yelu.engineOp('ai_denoise', { w: n, h: n, model: m.dir }, px.slice().buffer)); return { ms: performance.now() - t, r }; };
  await run();
  const a = await run(), b = await run();
  return { ms: Math.min(a.ms, b.ms), px: Array.from(b.r.filter((_, i) => i % 997 === 0)) };
});
try {
  const before = await denoise();
  await win.evaluate(() => window.__yelu.setUi?.({ dialog: 'prefs' }) ?? window.__yelu.run('app.prefs'));
  await win.waitForSelector('select.ai-gpu');
  ok((await win.locator('select.ai-gpu').inputValue()) === 'auto', 'standaard automatisch');
  ok(/rustig moment/.test(await win.locator('.modal, dialog, form').last().innerText()), 'nog niets gemeten');
  await win.locator('button', { hasText: 'Nu meten' }).click();
  await win.waitForFunction(() => /Gemeten: /.test(document.body.innerText) && !/Bezig met meten/.test(document.body.innerText), null, { timeout: 200000 });
  const list = await win.evaluate(() => window.yelu.aiOverview());
  ok(list.length >= 2 && list.every((m) => m.tried), `alle meegeleverde modellen gemeten: ${list.map((m) => `${path.basename(m.model)}=${m.engine}`)}`);
  ok(ov ? list.some((m) => m.engine === 'ov-cpu') : list.every((m) => m.engine === 'ort'), 'motor gekozen volgens de meting');
  await shot(win, 'videokaart9');
  const after = await denoise();
  const diff = Math.max(...after.px.map((v, i) => Math.abs(v - before.px[i])));
  ok(diff <= 4, `zelfde beeld (verschil hoogstens ${diff} stapjes)`);
  if (ov) ok(before.ms / after.ms > 1.2, `sneller: ${Math.round(before.ms)} ms werd ${Math.round(after.ms)} ms`);
  const left = fs.readdirSync(path.join(tmp, 'userdata', 'ai-motor')).filter((f) => f.endsWith('.bezig'));
  ok(!left.length, 'geen onafgemaakte metingen');
  ok(!errors.length, `geen fouten ${errors.slice(0, 2)}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
