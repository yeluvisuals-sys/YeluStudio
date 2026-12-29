// Eindtest chroom met lagen (0.22.0): de drie looks uit het paneel Stijlen op tekst en op een logo, wisselen, tekst wijzigen,
// glinsteringen, wissen, ongedaan maken en bewaren als PSD. Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-chroom22.mjs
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
  const base = await hist();

  // ---------- 1. de drie looks op tekst ----------
  await pick('look:blue');
  let t = await tree(), f = flat(t);
  ok(await hist() === base + 1, 'een look is één stap in de geschiedenis');
  ok(t[0].look === 'look:blue' && f.some((l) => l.text === 'Panter') && f.some((l) => l.n === 'Glinsteringen'), `de tekst blijft tekst, in een groep met glinsteringen (${JSON.stringify(t[0])})`);
  let r = await look('chroom22-blauw');
  ok(r.hue[7] + r.hue[8] > 0.2 && r.hue[0] + r.hue[1] < 0.02, `blauw-wit (${JSON.stringify(r)})`);
  await shot(win, 'chroom22-01-blauw');
  await pick('look:iris');
  t = await tree();
  ok(t[0].look === 'look:iris' && flat(t).filter((l) => l.look).length === 1, 'een andere look komt in de plaats van de vorige');
  r = await look('chroom22-regenboog');
  ok(r.hue[0] + r.hue[1] > 0.12 && r.hue[6] + r.hue[7] > 0.25, `regenboog: koper en blauw door elkaar (${JSON.stringify(r)})`);
  await shot(win, 'chroom22-02-regenboog');
  await pick('look:purple');
  r = await look('chroom22-paars');
  ok(r.hue[1] + r.hue[0] + r.hue[2] > 0.03 && r.hue[9] + r.hue[10] + r.hue[8] > 0.1, `paars en oranje (${JSON.stringify(r)})`);
  await shot(win, 'chroom22-03-paars');

  await pick('look:pink');
  t = await tree();
  ok(flat(t).some((l) => l.n === 'Licht') && flat(t).some((l) => l.n === 'Korrel' && l.clip), 'paars en roze heeft licht en korrel');
  r = await look('chroom22-roze');
  ok(r.hue[8] + r.hue[9] + r.hue[10] > 0.4 && r.white > 0.02, `paars en roze (${JSON.stringify(r)})`);
  await shot(win, 'chroom22-03b-roze');
  await pick('look:dark');
  t = await tree();
  ok(flat(t).filter((l) => l.n === 'Rand').length === 2 && flat(t).some((l) => l.text === 'Panter'), 'donker chroom heeft twee randen en de tekst blijft tekst');
  r = await look('chroom22-donker');
  ok(r.hue[6] + r.hue[7] > 0.3 && r.hue[0] + r.hue[1] + r.hue[2] < 0.02, `donkerblauw (${JSON.stringify(r)})`);
  await shot(win, 'chroom22-03c-donker');
  await pick('look:purple');

  // ---------- 2. de tekst wijzigen, glinsteringen opnieuw ----------
  await step(() => ev(async () => { const T = await window.__yelu.textOps(), d = window.__yelu.activeDoc(); await T.updateTextLayer(d, d.activeLayer.id, { ...d.activeLayer.text, content: 'Yelu' }); }));
  t = await tree();
  ok(t[0].look === 'look:purple' && flat(t).some((l) => l.text === 'Yelu'), 'de tekst is aan te passen en houdt haar look');
  await step(() => ev(() => void window.__yelu.run('layer.sparkles')));
  t = await tree();
  ok(flat(t).filter((l) => l.n === 'Glinsteringen').length === 1, 'glinsteringen worden opnieuw geplaatst, niet verdubbeld');
  await look('chroom22-tekst-gewijzigd');

  // ---------- 3. PSD heen en terug ----------
  const psd = path.join(tmp, 'chroom22.psd'), before = await look('chroom22-psd-voor');
  await ev((p) => window.__yelu.savePsd(window.__yelu.activeDoc(), p), psd);
  await ev((p) => window.__yelu.openFiles([p]).catch(() => {}), psd);
  await win.waitForFunction(() => window.__yelu.ui().docs.length === 2, null, { timeout: 120000 });
  await waitIdle(win);
  const after = await look('chroom22-psd-na');
  ok(Math.abs(after.lit / before.lit - 1) < 0.05 && before.hue.every((v, i) => Math.abs(v - after.hue[i]) < 0.04), `PSD ziet er hetzelfde uit (${JSON.stringify(after)})`);
  await ev(() => window.__yelu.activeDoc().close().then(() => { const u = window.__yelu.ui(); window.__yelu.setUi({ docs: u.docs.slice(0, 1), activeId: u.docs[0].id }); }));
  await win.waitForTimeout(300);

  // ---------- 4. wissen en ongedaan maken ----------
  await step(() => ev(() => void window.__yelu.run('layer.clearStyle')));
  t = await tree();
  ok(!flat(t).some((l) => l.look) && t[0].text === 'Yelu', 'Laagstijl wissen geeft de gewone tekstlaag terug');
  await ev(() => window.__yelu.run('edit.undo'));
  ok((await tree())[0].look === 'look:purple', 'en dat is ongedaan te maken');

  // ---------- voorbeelden om naast de voorbeeldfoto's te leggen ----------
  for (const [id, name, o] of [
    ['look:blue', 'voorbeeld-blauw', { content: 'panter', size: 420, x: 170, y: 80 }],
    ['look:purple', 'voorbeeld-paars', { content: 'D', font: 'Playfair Display', bold: true, italic: true, size: 560, x: 440, y: -60 }],
    ['look:pink', 'voorbeeld-roze', { content: 'CHROME', font: 'Playfair Display', size: 300, x: 60, y: 90 }],
    ['look:dark', 'voorbeeld-donker', { content: 'S', font: 'Playfair Display', bold: true, italic: true, size: 560, x: 480, y: -60 }],
    ['look:iris', 'voorbeeld-regenboog', { content: 'Gothics', size: 400, x: 120, y: 90 }],
  ]) {
    await step(() => ev(() => { const d = window.__yelu.activeDoc(); d.commit({ ...d.history.current, layers: d.history.current.layers.slice(-1) }, 'leeg'); }));
    await text(o);
    await pick(id);
    await look('chroom22-' + name);
  }

  // ---------- 5. op een logo (gewone pixels) ----------
  await step(() => ev(() => { const d = window.__yelu.activeDoc(); d.commit({ ...d.history.current, layers: d.history.current.layers.slice(-1) }, 'leeg'); }));
  await text({ content: 'D', size: 520, x: 480, y: 20 });
  await step(() => ev(() => void window.__yelu.run('layer.rasterize')));
  ok(!(await ev(() => window.__yelu.activeDoc().activeLayer.text)), 'de laag is nu gewone pixels');
  await pick('look:purple');
  r = await look('chroom22-logo');
  ok(r.hue[9] + r.hue[10] + r.hue[8] > 0.1, `werkt ook op een logo (${JSON.stringify(r)})`);
  await shot(win, 'chroom22-04-logo');
  ok(errors.length === 0, `geen fouten in de console${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'chroom22-fout').catch(() => {});
}
console.log(failed() ? `\n${failed()} MISLUKT` : '\nALLES OK');
app.process().kill('SIGKILL');
process.exit(failed() ? 1 : 0);
