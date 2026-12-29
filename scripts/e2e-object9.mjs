// End-to-end test fase 9: "selecteer de wagen en maak van de wagen een aparte layer".
// De AI-modellen zelf zijn nagebootst (vaste maskers); de weg eromheen is echt.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-object9.mjs <foto.jpg>
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot, tmp, root, compositePixel } from './e2e-lib.mjs';

const [foto] = process.argv.slice(2);
const models = path.join(tmp, 'models-object');
const src = fs.readFileSync(path.join(root, 'src/main/models.ts'), 'utf8');
for (const id of ['clipseg', 'sam2-small']) {
  fs.mkdirSync(path.join(models, id), { recursive: true });
  const part = src.slice(src.indexOf(`id: '${id}'`)).split('\n  },')[0];
  for (const [, name, bytes] of part.matchAll(/name: '([^']+)'.*?bytes: (\d+)/g)) {
    fs.writeFileSync(path.join(models, id, name), '');
    fs.truncateSync(path.join(models, id, name), Number(bytes)); // leeg bestand met de juiste grootte
  }
}
process.env.YELU_MODELS_DIR = models;
const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const D = '.prompt-dialog';
const state = () => ev(() => { const s = window.__yelu.activeDoc().state; return { layers: s.layers.map((l) => l.name), sel: s.selection ? Object.keys(s.selection.tiles).length : 0, active: s.layers.findIndex((l) => l.id === s.activeLayerId), w: s.width, h: s.height, index: window.__yelu.activeDoc().history.index }; });
const ask = async (t) => {
  const n = await win.locator('.prompt-turn').count();
  await win.locator(`${D} textarea`).fill(t);
  await win.keyboard.press('Enter');
  await win.waitForFunction((n) => document.querySelectorAll('.prompt-turn').length > n && document.querySelector('.prompt-dialog .primary').textContent === 'Uitvoeren', n, { timeout: 90000 });
  await waitIdle(win);
  return win.locator('.prompt-turn').last().innerText();
};
const undo = () => win.locator(`${D} button`, { hasText: 'Terugdraaien' }).last().click();
try {
  await ev((p) => window.__yelu.openFiles([p]), foto);
  await waitIdle(win);
  // nagebootste modellen: het tekstmodel geeft een ruwe vlek (plus een kleinere links), het objectmodel een strak vak
  await ev(() => {
    const d = window.__yelu.activeDoc(), { width: W, height: H } = d.state, real = d.api;
    const log = (window.__ops = []);
    const mask = (rects) => {
      const T = 512, x1 = Math.min(W, Math.ceil(W / T) * T), y1 = Math.min(H, Math.ceil(H / T) * T);
      const buf = new ArrayBuffer(16 + x1 * y1 * 2);
      new Uint32Array(buf, 0, 4).set([0, 0, x1, y1]);
      const m = new Uint16Array(buf, 16);
      for (const [a, b, c, e] of rects) for (let y = Math.round(b * H); y < Math.round(e * H); y++) m.fill(0x3c00, y * x1 + Math.round(a * W), y * x1 + Math.round(c * W));
      return buf;
    };
    d.api = new Proxy({}, { get: (_t, k) => (k !== 'engineOp' ? real[k] : async (op, p, b) => {
      if (op !== 'ai_text' && op !== 'ai_select') return real.engineOp(op, p, b);
      log.push({ op, prompt: p.prompt, box: p.box, points: p.points, crop: p.crop });
      // een nummerplaat is te klein voor de hele foto; alleen van dichtbij, rechtsonder, te vinden
      if (op === 'ai_text' && p.prompt === 'license plate') return p.crop && p.crop[0] > 0 && p.crop[1] > 0 ? mask([[0.8, 0.8, 0.9, 0.85]]) : new ArrayBuffer(16);
      if (op === 'ai_select' && p.points[0][0] > W * 0.79) return mask([[0.79, 0.79, 0.91, 0.86]]);
      if (op === 'ai_text') return p.prompt === 'giraffe' ? new ArrayBuffer(16) : mask([[0.42, 0.42, 0.78, 0.78], [0.05, 0.45, 0.2, 0.6]]);
      return p.points[0][0] < W * 0.3 ? mask([[0.05, 0.45, 0.2, 0.6]]) : mask([[0.4, 0.4, 0.8, 0.8]]);
    }) });
  });
  await win.keyboard.press('Control+Alt+p');
  await win.waitForSelector(D);
  const s0 = await state();
  let r = await ask('selecteer de wagen en maak van de wagen een aparte layer');
  let s = await state();
  ok(s.layers.length === 2 && s.layers[0] === 'Wagen' && s.active === 0 && !s.sel, `laag gemaakt: ${s.layers.join(', ')} (actief ${s.active}, selectie ${s.sel})`);
  ok(/Op een aparte laag: wagen/.test(r) && !/geen bewerking/.test(r), 'antwoord zegt wat er gebeurde');
  const ops = await ev(() => window.__ops);
  ok(ops[0].prompt === 'car' && ops[1]?.op === 'ai_select' && ops.length === 2, `eerst zoeken, dan precies uitsnijden (${ops.map((o) => o.op)})`);
  const [x, y] = ops[1].points[0];
  ok(x > s.w * 0.42 && x < s.w * 0.78 && y > s.h * 0.42 && y < s.h * 0.78 && ops[1].box[0] < s.w * 0.42 && ops[1].box[2] > s.w * 0.78, 'punt in het voorwerp, kader er net rond');
  // alleen de nieuwe laag tonen: binnen het voorwerp beeld, erbuiten doorzichtig
  const at = (u, v) => compositePixel(win, Math.round(s.w * u), Math.round(s.h * v));
  const full = [await at(0.6, 0.6), await at(0.41, 0.6), await at(0.2, 0.2)];
  await ev(() => { const d = window.__yelu.activeDoc(), st = d.state; d.commit({ ...st, layers: st.layers.map((l, i) => (i ? { ...l, visible: false } : l)) }, 'test'); });
  await waitIdle(win);
  const only = [await at(0.6, 0.6), await at(0.41, 0.6), await at(0.2, 0.2)];
  ok(only[0][3] > 0.99 && only[1][3] > 0.99 && only[2][3] < 0.01, `alleen het voorwerp staat op de laag (dekking ${only.map((p) => p[3].toFixed(2))})`);
  ok([0, 1, 2].every((c) => Math.abs(only[0][c] - full[0][c]) < 0.01), 'zelfde pixels als de foto');
  await shot(win, 'object9-laag');
  await ev(() => window.__yelu.activeDoc().undo());
  await undo();
  s = await state();
  ok(s.layers.length === 1 && s.index === s0.index, 'terugdraaien haalt alles in één keer weg');

  await ask('selecteer de linkse wagen');
  s = await state();
  ok(s.sel > 0 && s.layers.length === 1, 'alleen selecteren: selectie blijft staan, geen laag');
  ok((await ev(() => window.__ops.at(-1).points[0][0])) < s.w * 0.25, 'de linkse is de linkse');
  await ask('zet de selectie op een nieuwe laag');
  s = await state();
  ok(s.layers.length === 2, 'bestaande selectie naar een laag');
  await ask('knip de stoel uit naar een nieuwe laag');
  s = await state();
  ok(s.layers.includes('Stoel') && s.layers.length === 3, `uitgeknipt van de fotolaag, niet van de vorige uitsnede: ${s.layers.join(', ')}`);
  const hole = await ev(() => { const st = window.__yelu.activeDoc().state; return st.layers.at(-1).name; });
  await ev(() => { const d = window.__yelu.activeDoc(), st = d.state; d.commit({ ...st, layers: st.layers.map((l, i) => ({ ...l, visible: i === st.layers.length - 1 })) }, 'test'); });
  await waitIdle(win);
  ok((await at(0.6, 0.6))[3] < 0.01 && (await at(0.2, 0.2))[3] > 0.99, `gat in de fotolaag (${hole})`);
  await ev(() => window.__yelu.activeDoc().undo());
  const n = (await state()).layers.length;
  r = await ask('zet de giraffe op een aparte laag');
  ok(/niet gevonden/.test(r) && (await state()).layers.length === n, 'niet gevonden: niets veranderd en duidelijk gezegd');
  // Selecteren > Met tekst: van dichterbij kijken en de rand laten volgen
  await win.keyboard.press('Escape');
  const viaMenu = async (w) => {
    await ev(() => { window.__ops.length = 0; return window.__yelu.run('select.text'); });
    await win.locator('.modal input[type="text"], .modal input:not([type])').first().fill(w);
    await win.keyboard.press('Enter');
    await win.waitForFunction(() => window.__ops.length > 0, null, { timeout: 30000 });
    await win.waitForTimeout(300);
    await waitIdle(win);
    return ev(() => window.__ops.map((o) => o.op + (o.crop ? '+vak' : '')).join(' '));
  };
  let trace = await viaMenu('nummerplaat');
  ok(trace === 'ai_text ai_text+vak ai_text+vak ai_text+vak ai_text+vak ai_select' && (await state()).sel > 0, `klein voorwerp van dichtbij gevonden (${trace})`);
  trace = await viaMenu('lucht');
  ok(trace === 'ai_text', `lucht: geen voorwerp, dus alleen het tekstmodel (${trace})`);
  await shot(win, 'object9-klaar');
  ok(!errors.length, `geen fouten in de console ${errors.slice(0, 3).join(' | ')}`);
} catch (e) {
  console.error(e, errors.slice(0, 3));
  await shot(win, 'object9-fout').catch(() => {});
  ok(false, String(e).slice(0, 200));
}
await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 10000))]);
try { app.process().kill(); } catch {}
process.exit(failed() ? 1 : 0);
