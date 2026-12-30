// End-to-end test fase 10 blok 2: de nieuwe aanpassingslagen en automatisch toon/contrast/kleur.
import { ok, compositePixel, shot } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

await suite('kleur10', async ({ win, ev, change, run, open }) => {
  const px = (x, y) => compositePixel(win, x, y);
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const near = (a, b, e = 0.01) => a.every((v, i) => i > 2 || Math.abs(v - b[i]) < e);
  const f3 = (c) => c.slice(0, 3).map((v) => v.toFixed(3)).join(' ');
  const add = (type, patch = {}) => change(() => ev(([t, p]) => {
    const y = window.__yelu; const d = y.activeDoc();
    y.run('adjust.' + t);
    const l = d.activeLayer;
    d.setAdjust(l.id, { ...l.adjust, ...p }, 'test');
  }, [type, patch]));
  /** gemiddelde en spreiding van het hele beeld (klein) */
  const stats = () => ev(async () => {
    const y = window.__yelu, d = y.activeDoc();
    const t = await d.compositor.readSmall(y.compile(d.state, { fx: d.fx }), 512, 'test');
    let s = [0, 0, 0], q = 0, lo = 0, hi = 0, n = 0, dl = 0;
    const L = (i) => 0.2126 * t.data[i] + 0.7152 * t.data[i + 1] + 0.0722 * t.data[i + 2];
    for (let i = 0; i < t.data.length; i += 4) { for (let k = 0; k < 3; k++) s[k] += t.data[i + k]; const v = L(i); q += v * v; if (v < 0.25) lo++; if (v > 0.9) hi++; if ((i / 4) % t.w) dl += Math.abs(v - L(i - 4)); n++; }
    const mean = s.map((v) => v / n); const m = 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2];
    return { mean, lum: m, std: Math.sqrt(q / n - m * m), lo: lo / n, hi: hi / n, edge: dl / n };
  });
  await open();
  const [W, H] = await ev(() => { const s = window.__yelu.activeDoc().state; return [s.width, s.height]; });
  const P = [Math.round(W * 0.3), Math.round(H * 0.6)];
  const o = await px(...P);
  const s0 = await stats();
  const undo = async () => { await run('edit.undo'); await run('edit.undo'); };

  // per pixel na te rekenen
  await change(() => ev(() => void window.__yelu.run('adjust.invert')));
  ok(near(await px(...P), o.map((v) => 1 - v)), `omkeren (${f3(o)} -> ${f3(await px(...P))})`);
  await run('edit.undo');
  await add('threshold', { level: lum(o) - 0.02 });
  ok(near(await px(...P), [1, 1, 1]), 'drempel: net erboven wordt wit');
  await undo();
  await add('threshold', { level: lum(o) + 0.02 });
  ok(near(await px(...P), [0, 0, 0]), 'drempel: net eronder wordt zwart');
  await undo();
  await add('posterize', { levels: 3 });
  ok((await px(...P)).slice(0, 3).every((v) => [0, 0.5, 1].some((g) => Math.abs(g - v) < 0.001)), `posteriseren in 3 niveaus (${f3(await px(...P))})`);
  await undo();
  await add('gradientMap', { stops: [{ pos: 0, hex: '#ff0000', alpha: 1 }, { pos: 1, hex: '#ff0000', alpha: 1 }], dither: false });
  const red = await px(...P);
  ok(red[0] > 0.8 && red[1] < 0.05 + red[2] + 0.4 && red[0] - red[1] > 0.5, `verlooptoewijzing kleurt (${f3(red)})`);
  await undo();
  await add('channelMixer', { rows: [[0, 0, 100, 0], [0, 100, 0, 0], [100, 0, 0, 0]] });
  ok(near(await px(...P), [o[2], o[1], o[0]], 0.012), 'kanaalmixer wisselt rood en blauw');
  await undo();
  await add('brightnessContrast', { brightness: 50 });
  ok((await stats()).lum > s0.lum + 0.05, 'helderheid maakt lichter');
  await undo();
  await add('photoFilter', { density: 60 });
  const pf = await stats();
  ok(pf.mean[0] - pf.mean[2] > s0.mean[0] - s0.mean[2] + 0.05 && Math.abs(pf.lum - s0.lum) < 0.02, 'fotofilter warmt op, helderheid blijft');
  await undo();
  const sel = Array.from({ length: 9 }, () => [0, 0, 0, 0]); sel[7] = [0, 0, 0, 40];
  await add('selectiveColor', { values: sel });
  ok((await stats()).lum < s0.lum - 0.01, 'selectieve kleur: zwart in de neutralen maakt donkerder');
  await undo();
  await add('vibrance', { vibrance: 100, saturation: 0 });
  const vib = await px(...P);
  ok(Math.max(...vib.slice(0, 3)) - Math.min(...vib.slice(0, 3)) > Math.max(...o.slice(0, 3)) - Math.min(...o.slice(0, 3)), 'levendigheid versterkt kleur');
  await undo();

  // kijkt naar de omgeving
  await add('clarity', { amount: 100 });
  const cl = await stats();
  ok(cl.edge > s0.edge * 1.1 && Math.abs(cl.lum - s0.lum) < 0.03, `lokale helderheid: meer lokaal contrast (${s0.edge.toFixed(4)} -> ${cl.edge.toFixed(4)})`);
  await shot(win, 'clarity10');
  // dezelfde pixel op het scherm en bij bewaren
  const same = await ev(async ([x, y]) => {
    const d = window.__yelu.activeDoc(), Y = window.__yelu;
    const p = Y.compile(d.state, { fx: d.fx });
    const a = await d.compositor.samplePixel(p, x, y);
    const f = new Uint16Array(await d.compositor.readComposite(d.state, p, undefined, undefined, { x, y, w: 1, h: 1 }));
    const h = (v) => { const e = (v >> 10) & 31, m = v & 1023; return e ? (1 + m / 1024) * 2 ** (e - 15) : m * 2 ** -24; };
    return [a[0], h(f[0])];
  }, P);
  ok(Math.abs(same[0] - same[1]) < 0.002, 'opslaan geeft dezelfde pixel als het scherm');
  // een wijziging eronder werkt door in de kaart
  await change(() => ev(([i]) => { const d = window.__yelu.activeDoc(); d.setAdjust(d.activeLayer.id, { ...d.activeLayer.adjust, amount: -100 }, 'x'); }, [0]));
  ok((await stats()).edge < s0.edge * 0.95, 'negatief maakt zachter');
  await undo(); await run('edit.undo');
  await add('dehaze', { amount: 80 });
  const dh = await stats();
  ok(dh.std > s0.std, `nevel verwijderen: meer diepte (${s0.std.toFixed(3)} -> ${dh.std.toFixed(3)})`);
  await shot(win, 'dehaze10');
  await undo();
  await add('dehaze', { amount: -80 });
  ok((await stats()).std < s0.std, 'negatief: nevel erbij');
  await undo();
  await add('shadowsHighlights', { shadows: 100, highlights: 0 });
  const sh = await stats();
  ok(sh.lo < s0.lo && sh.lum > s0.lum, `schaduwen ophalen (donker aandeel ${s0.lo.toFixed(2)} -> ${sh.lo.toFixed(2)})`);
  await shot(win, 'schaduwen10');
  await undo();
  await add('shadowsHighlights', { shadows: 0, highlights: 100 });
  ok((await stats()).lum < s0.lum, 'hooglichten terughalen maakt lichte delen donkerder');
  await undo();
  await add('grain', { amount: 100, size: 60 });
  const g = await ev(async () => { const d = window.__yelu.activeDoc(), Y = window.__yelu; const p = Y.compile(d.state, {}); const v = []; for (let i = 0; i < 12; i++) v.push((await d.compositor.samplePixel(p, 300 + i * 9, 40))[1]); return v; });
  ok(Math.max(...g) - Math.min(...g) > 0.05, `korrel is zichtbaar (${(Math.max(...g) - Math.min(...g)).toFixed(3)})`);
  await undo();

  // automatisch
  await add('levels', { levels: { rgb: { inBlack: 0, inWhite: 1, gamma: 1, outBlack: 0.3, outWhite: 0.7 }, r: { inBlack: 0, inWhite: 1, gamma: 1, outBlack: 0, outWhite: 1 }, g: { inBlack: 0, inWhite: 1, gamma: 1, outBlack: 0, outWhite: 1 }, b: { inBlack: 0, inWhite: 1, gamma: 1, outBlack: 0, outWhite: 0.8 } } });
  const flat = await stats();
  await run('image.autoContrast');
  ok((await stats()).std > flat.std * 1.5, `automatisch contrast rekt uit (${flat.std.toFixed(3)} -> ${(await stats()).std.toFixed(3)})`);
  await run('edit.undo');
  await run('image.autoColor');
  const ac = await stats();
  ok(ac.std > flat.std * 1.5 && ac.mean[2] - ac.mean[1] > flat.mean[2] - flat.mean[1], 'automatisch kleur haalt de gele zweem weg');
  await run('edit.undo');
  await run('image.autoTone');
  ok((await stats()).std > flat.std * 1.5 && (await ev(() => window.__yelu.activeDoc().activeLayer.name)).startsWith('Automatisch toon'), 'automatisch toon als eigen laag');
  await run('edit.undo'); await undo();

});
