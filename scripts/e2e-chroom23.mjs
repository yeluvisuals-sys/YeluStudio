// Chroom paars en roze en Chroom donker (0.23.0): glinstering met licht opnieuw plaatsen en bewaren als PSD.
// glinsteringen, wissen, ongedaan maken en bewaren als PSD. Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-chroom23.mjs
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, waitIdle, shot, shots, tmp, settle } from './e2e-lib.mjs';

const photo = path.join(tmp, 'zwart.png');
execFileSync('python3', ['-c', `
import sys
from PIL import Image
Image.new('RGB', (1400, 640), (0, 0, 0)).save(sys.argv[1])
`, photo]);
const { app, win, errors } = await launch();
await win.setViewportSize({ width: 1536, height: 816 });
const ev = (fn, arg) => win.evaluate(fn, arg);
const hist = () => ev(() => window.__yelu.activeDoc().history.index);
const step = async (f) => { const i = await hist(); await f(); await win.waitForFunction((i) => window.__yelu.activeDoc().history.index > i && !window.__yelu.ui().task, i, { timeout: 120000 }); };
const tree = () => ev(() => { const t = (l) => (l.kind === 'group' ? { n: l.name, look: l.look?.id, c: l.children.map(t) } : { n: l.name, k: l.kind, clip: l.clipped, text: l.text?.content }); return window.__yelu.activeDoc().state.layers.map(t); });
const flat = (t) => t.flatMap((l) => [l, ...(l.c ? flat(l.c) : [])]);
/** gemiddelde kleur per kleurtint van de zichtbare pixels, en een afdruk als png */
const look = async (name) => {
  await settle(win);
  await win.waitForTimeout(2500);
  const r = await ev(async () => {
    const d = window.__yelu.activeDoc(), px = new Uint16Array(await d.compositePixels()), W = d.state.width, H = d.state.height;
    const half = (h) => { const e = (h >> 10) & 31, m = h & 1023; return e ? 2 ** (e - 15) * (1 + m / 1024) : (m / 1024) * 2 ** -14; };
    const out = new Uint8Array(W * H * 3), hue = new Array(12).fill(0);
    let lit = 0, white = 0;
    for (let i = 0, j = 0; i < W * H * 4; i += 4, j += 3) {
      const c = [half(px[i]), half(px[i + 1]), half(px[i + 2])].map((v) => Math.min(1, Math.max(0, v)));
      for (let k = 0; k < 3; k++) out[j + k] = Math.round(c[k] * 255);
      const mx = Math.max(...c), mn = Math.min(...c);
      if (mx > 0.25) { lit++; if (mn > 0.9) white++; if (mx - mn > 0.12) { const dl = mx - mn, h = mx === c[0] ? ((c[1] - c[2]) / dl + 6) % 6 : mx === c[1] ? (c[2] - c[0]) / dl + 2 : (c[0] - c[1]) / dl + 4; hue[Math.floor(h * 2) % 12]++; } }
    }
    let s = ''; for (let i = 0; i < out.length; i += 32768) s += String.fromCharCode(...out.subarray(i, i + 32768));
    return { W, H, b64: btoa(s), lit, white: white / lit, hue: hue.map((v) => +(v / lit).toFixed(3)) };
  });
  execFileSync('python3', ['-c', `
import sys,base64
from PIL import Image
Image.frombytes('RGB',(${r.W},${r.H}),base64.b64decode(sys.stdin.read())).save(sys.argv[1])
`, path.join(shots, name + '.png')], { input: r.b64 });
  delete r.b64;
  return r;
};
const text = (o) => step(() => ev(async (o) => { const T = await window.__yelu.textOps(); await T.addTextLayer(window.__yelu.activeDoc(), { ...T.DEFAULT_TEXT_STYLE, content: 'Panter', x: 120, y: 90, size: 380, bold: false, font: 'Manufacturing Consent', color: '#d04040', vertical: false, ...o }); }, o));
const pick = (id) => step(() => win.locator(`.styles-panel [data-look="${id}"]`).click());

try {
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), photo);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 1, null, { timeout: 120000 });
  await waitIdle(win);
  await ev(() => window.__yelu.run('layer.styles'));
  await win.waitForSelector('.styles-panel [data-look]', { timeout: 10000 });
  await text({});

  const same = async (id, name) => {
    await pick(id);
    if (id === 'look:pink') {
      await step(() => ev(() => void window.__yelu.run('layer.sparkles')));
      const f = flat(await tree());
      ok(f.filter((l) => l.n === 'Glinsteringen').length === 1 && f.filter((l) => l.n === 'Licht').length === 1, 'glinstering en licht worden vervangen, niet verdubbeld');
    }
    const psd = path.join(tmp, name + '.psd'), n = await ev(() => window.__yelu.ui().docs.length), before = await look(name + '-voor');
    await ev((p) => window.__yelu.savePsd(window.__yelu.activeDoc(), p), psd);
    const first = await ev(() => window.__yelu.ui().activeId ?? window.__yelu.activeDoc().id);
    await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), psd);
    await win.waitForFunction((n) => window.__yelu.ui().docs.length === n + 1, n, { timeout: 120000 });
    await waitIdle(win);
    const after = await look(name + '-na');
    ok(Math.abs(after.lit / before.lit - 1) < 0.05 && before.hue.every((v, i) => Math.abs(v - after.hue[i]) < 0.04), `${id} als PSD ziet er hetzelfde uit (${JSON.stringify([before, after])})`);
    return first;
  };
  await same('look:dark', 'chroom23-donker');
  await win.locator('.doc-tab, [role="tab"]').filter({ hasText: 'zwart' }).first().click();
  await win.waitForTimeout(1500);
  await same('look:pink', 'chroom23-roze');
  ok(errors.length === 0, `geen fouten (${errors.slice(0, 3).join(' | ')})`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'chroom22-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
