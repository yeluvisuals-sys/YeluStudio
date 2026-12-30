// End-to-end test fase 9: bewerken met een tekstopdracht (woordherkenning, RAW, nagebootst taalmodel).
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-prompt9.mjs <foto.jpg> [foto.raw]
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, tmp, root, compositePixel } from './e2e-lib.mjs';

const [foto, raw] = process.argv.slice(2);
const log = path.join(tmp, 'vraag.json');
const models = path.join(tmp, 'models');
fs.mkdirSync(path.join(models, 'taalmodel'), { recursive: true });
Object.assign(process.env, { YELU_FAKE_LOG: log, YELU_MODELS_DIR: models, YELU_LLAMA_SERVER: path.join(root, 'scripts', 'fake-llama.mjs') });
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const D = '.prompt-dialog';
const layers = () => ev(() => window.__yelu.activeDoc().state.layers.map((l) => l.name));
const mean = async () => { const s = await ev(() => [window.__yelu.activeDoc().state.width, window.__yelu.activeDoc().state.height]); let a = [0, 0, 0]; for (const [u, v] of [[0.3, 0.3], [0.5, 0.5], [0.7, 0.4], [0.4, 0.7], [0.6, 0.6]]) { const p = await compositePixel(win, Math.round(s[0] * u), Math.round(s[1] * v)); a = a.map((x, i) => x + p[i] / 5); } return a; };
const ask = async (t) => {
  const n = await win.locator('.prompt-turn').count();
  await win.locator(`${D} textarea`).fill(t);
  await win.keyboard.press('Enter');
  await win.waitForFunction((n) => document.querySelectorAll('.prompt-turn').length > n && document.querySelector('.prompt-dialog .primary').textContent === 'Uitvoeren', n, { timeout: 90000 });
  await waitIdle(win);
  return win.locator('.prompt-turn').last().innerText();
};
try {
  await ev((p) => window.__yelu.openFiles([p]), foto);
  await waitIdle(win);
  const m0 = await mean(), h0 = await ev(() => window.__yelu.activeDoc().history.index);
  await win.keyboard.press('Control+Alt+p');
  await win.waitForSelector(D);
  await shot(win, 'prompt9-leeg');
  let r = await ask('iets warmer, schaduwen lichter en een vignet');
  let m = await mean(), L = await layers();
  ok(['Warmer', 'Licht en contrast', 'Vignet'].every((n) => L.includes(n)), `lagen: ${L.join(', ')}`);
  ok(m[0] - m[2] > m0[0] - m0[2] + 0.01, 'foto is warmer');
  const c = await compositePixel(win, 3, 3);
  await shot(win, 'prompt9-gedaan');
  await win.locator(`${D} button`, { hasText: 'Terugdraaien' }).click();
  ok((await ev(() => window.__yelu.activeDoc().history.index)) === h0 && (await layers()).length === 1, 'terugdraaien haalt alles in één keer weg');
  const c0 = await compositePixel(win, 3, 3);
  ok(c[0] + c[1] + c[2] < c0[0] + c0[1] + c0[2], 'vignet maakt de hoek donkerder');
  r = await ask('scherper met korrel');
  ok(await ev(() => window.__yelu.activeDoc().state.layers.some((l) => l.smart?.filters.length === 2)), 'scherpte en korrel als slimme filters');
  r = await ask('zwart-wit en meer contrast');
  m = await mean();
  ok(Math.abs(m[0] - m[2]) < 0.01, 'zwart-wit bovenop de vorige opdracht');
  const size = await ev(() => [window.__yelu.activeDoc().state.width, window.__yelu.activeDoc().state.height]);
  r = await ask('snijd bij naar vierkant');
  const s = await ev(() => [window.__yelu.activeDoc().state.width, window.__yelu.activeDoc().state.height]);
  ok(Math.abs(s[0] - s[1]) <= 1 && s[0] <= Math.min(...size), `vierkant bijgesneden: ${s}`);
  const n1 = (await layers()).length;
  r = await ask('bestel een pizza');
  ok(/geen bewerking|Niet begrepen/.test(r) && (await layers()).length === n1, 'onbegrepen opdracht verandert niets en zegt dat');
  // met een selectie: alleen daar
  await win.keyboard.press('Escape');
  await win.keyboard.press('Control+a');
  await win.keyboard.press('Control+Alt+p');
  await ask('donkerder');
  ok(await ev(() => window.__yelu.activeDoc().state.layers[0].mask?.fill === 0), 'met een selectie krijgt de laag dat masker');
  await win.keyboard.press('Escape');
  if (raw) {
    ev((p) => window.__yelu.openFiles([p]), raw).catch(() => {});
    await win.waitForSelector('.raw-dialog .raw-preview canvas', { timeout: 120000 });
    await win.locator('.raw-dialog button.primary').last().click();
    await win.waitForFunction(() => window.__yelu.activeDoc().state.layers.some((l) => l.raw), null, { timeout: 120000 });
    await waitIdle(win);
    await win.keyboard.press('Control+Alt+p');
    await ask('warmer, schaduwen lichter, blauw verzadigder en een vignet');
    const st = await ev(() => { const l = window.__yelu.activeDoc().state.layers; return { n: l.length, s: l[0].raw?.settings }; });
    ok(st.n === 1 && st.s.shadows === 40 && st.s.temperature > 0 && st.s.vignetteAmount === -35 && st.s.hslSat[5] > 0, 'RAW: rechtstreeks in de RAW-instellingen');
    await ask('nog iets lichter');
    ok((await ev(() => window.__yelu.activeDoc().state.layers[0].raw.settings.exposure)) > 0, 'vervolgopdracht telt erbij op');
    await shot(win, 'prompt9-raw');
  } else await win.keyboard.press('Control+Alt+p');
  // taalmodel
  const def = /name: '(Qwen[^']+)'[\s\S]*?bytes: (\d+)/.exec(fs.readFileSync(path.join(root, 'src/main/models.ts'), 'utf8'));
  fs.writeFileSync(path.join(models, 'taalmodel', def[1]), '');
  fs.truncateSync(path.join(models, 'taalmodel', def[1]), Number(def[2])); // leeg bestand met de juiste grootte
  fs.writeFileSync(path.join(models, 'taalmodel', 'mmproj-test.gguf'), 'x');
  r = await ask('geef de foto een koude sfeer');
  console.log('     antwoord: ' + r.replace(/\n/g, ' / ') + ' ' + errors.slice(0, 3).join(' | '));
  const q = JSON.parse(fs.readFileSync(log, 'utf8'));
  const last = q.messages.at(-1).content;
  ok(q.response_format.json_schema.schema.required.includes('stappen') && last[0].image_url.url.startsWith('data:image/jpeg') && /koude sfeer/.test(last[1].text) && /helderheid \d+%/.test(last[1].text), 'taalmodel krijgt schema, foto en gegevens');
  ok(/verzadiging -100/.test(r) && !/formatteer/.test(r) && /Test\./.test(r), 'antwoord begrensd, onbekende stap geweigerd');
  // de ingelezen uitleg wordt bewaard, en na een nieuwe start teruggezet in plaats van opnieuw ingelezen
  const slots = () => (fs.existsSync(log + '.slots') ? fs.readFileSync(log + '.slots', 'utf8').trim().split('\n') : []);
  const reopen = async () => {
    try { execSync('pkill -f fake-llama.mjs'); } catch { /* draaide niet */ }
    await win.keyboard.press('Escape');
    await win.waitForSelector(D, { state: 'detached' });
    await win.waitForTimeout(500);
    await win.keyboard.press('Control+Alt+p');
    await win.waitForTimeout(3000);
    return slots().join(',');
  };
  ok((await reopen()) === 'save', `uitleg bewaard (${slots()})`);
  ok((await reopen()) === 'save,restore', `uitleg teruggezet (${slots()})`);
  ok(!errors.length, `geen fouten in de console ${errors.slice(0, 3).join(' | ')}`);
} catch (e) {
  console.error(e, errors.slice(0, 3));
  await shot(win, 'prompt9-fout').catch(() => {});
  ok(false, String(e).slice(0, 200));
}
await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 10000))]);
try { app.process().kill(); } catch {}
process.exit(failed() ? 1 : 0);
