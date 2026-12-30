// Tests die op de echte WebGPU-implementatie draaien (in Electron).
// Vergelijkt de GPU-compositie met de referentieformules in src/core/blend.ts.
import { Gpu, TILE } from '../../src/renderer/gpu/gpu';
import { TileStore } from '../../src/renderer/gpu/tiles';
import { Compositor, compile } from '../../src/renderer/gpu/compositor';
import { Stroke, invertMaskTiles } from '../../src/renderer/gpu/brush';
import { BLEND_MODES, composite, type BlendMode } from '../../src/core/blend';
import { newDocument, newPixelLayer, newGroup, type DocState, type Layer, type MaskTileRef } from '../../src/core/document';
import { MaskOps } from '../../src/renderer/gpu/maskops';
import { GpuBlur, type BlurSpec } from '../../src/renderer/gpu/blur';
import { GpuGather } from '../../src/renderer/gpu/gather';
import { shiftTiles } from '../../src/renderer/gpu/shift';
import { gatherSpec, sharpenSpec } from '../../src/renderer/gpu/filterSpec';
import { CloneSource } from '../../src/renderer/gpu/clone';
import { rasterize, rectPoly, ellipsePoly } from '../../src/core/selection';

type Result = { name: string; ok: boolean; detail?: string };

function toHalf(v: number): number {
  const f = new Float32Array([v]);
  const i = new Uint32Array(f.buffer)[0];
  const s = (i >> 16) & 0x8000;
  let e = ((i >> 23) & 0xff) - 127 + 15;
  let m = i & 0x7fffff;
  if (e <= 0) return s;
  if (e >= 31) return s | 0x7c00;
  m = m + 0x1000; // afronden
  if (m & 0x800000) { m = 0; e++; }
  return s | (e << 10) | (m >> 13);
}
function fromHalf(h: number): number {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const m = h & 0x3ff;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

function gradientTile(fn: (x: number, y: number) => [number, number, number, number]): Uint16Array {
  const d = new Uint16Array(TILE * TILE * 4);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const c = fn(x, y);
      for (let i = 0; i < 4; i++) d[(y * TILE + x) * 4 + i] = toHalf(c[i]);
    }
  return d;
}

export async function runGpuTests(results: Result[]): Promise<Result[]> {
  const gpu = await Gpu.create();
  const disk = new Map<string, ArrayBuffer>();
  const store = new TileStore(gpu, { write: async (t) => t.forEach((x) => disk.set(x.id, x.data)), read: async (id) => disk.get(id)! });
  const comp = new Compositor(gpu, store);
  const W = 600, H = 300; // twee tegels breed, gedeeltelijke rand

  const bgFn = (x: number, y: number): [number, number, number, number] => [x / 511, y / 511, 0.3, 1];
  const fgFn = (x: number, y: number): [number, number, number, number] => [1 - x / 511, 0.8 * (y / 511), ((x + y) % 97) / 96, 0.25 + 0.75 * (x / 511)];
  const bgId = store.upload('color', gradientTile(bgFn), 0, TILE * 8, TILE, TILE);
  const fgId = store.upload('color', gradientTile(fgFn), 0, TILE * 8, TILE, TILE);
  store.flushMips();

  const read = async (st: DocState) => {
    const buf = new Uint16Array(await comp.readComposite(st, compile(st)));
    return (x: number, y: number) => [0, 1, 2, 3].map((i) => fromHalf(buf[(y * W + x) * 4 + i]));
  };
  const pts = [[0, 0], [100, 37], [300, 200], [511, 299], [250, 150]];

  for (const b of BLEND_MODES) {
    if (b.id === 'dissolve') continue;
    const bg = newPixelLayer('bg', { '0,0': bgId });
    const fg = { ...newPixelLayer('fg', { '0,0': fgId }), blend: b.id as BlendMode, opacity: 0.8 };
    const st: DocState = { ...newDocument({ title: 't', width: W, height: H, space: 'srgb', background: null }), layers: [fg, bg] };
    const px = await read(st);
    let maxErr = 0;
    for (const [x, y] of pts) {
      // harde mix springt bij b + s = 1: punten precies op die grens zijn niet zinvol te vergelijken
      if (b.id === 'hardMix' && [0, 1, 2].some((i) => Math.abs(bgFn(x, y)[i] + fgFn(x, y)[i] - 1) < 0.01)) continue;
      const ref = composite(b.id as BlendMode, bgFn(x, y).slice(0, 3) as any, 1, fgFn(x, y).slice(0, 3) as any, fgFn(x, y)[3] * 0.8);
      const got = px(x, y);
      for (let i = 0; i < 3; i++) maxErr = Math.max(maxErr, Math.abs(got[i] - ref.c[i]));
      maxErr = Math.max(maxErr, Math.abs(got[3] - ref.a));
    }
    results.push({ name: `overvloeimodus ${b.nl}`, ok: maxErr < 0.004, detail: `max fout ${maxErr.toFixed(5)}` });
  }

  // groepen, effen tegels, maskers en uitknipmasker
  {
    const base = newPixelLayer('basis', { '0,0': { solid: [0, 0, 1, 1] } }); // blauw links
    const clip = { ...newPixelLayer('rood', { '0,0': { solid: [1, 0, 0, 1] }, '1,0': { solid: [1, 0, 0, 1] } }), clipped: true };
    const masked = { ...newPixelLayer('groen', { '1,0': { solid: [0, 1, 0, 1] } }), mask: { tiles: {}, fill: 0.5, enabled: true } };
    const g = { ...newGroup('groep', [masked]), blend: 'normal' as const, opacity: 0.5 };
    const st: DocState = { ...newDocument({ title: 't', width: W, height: H, space: 'srgb', background: null }), layers: [g, clip, base] as Layer[] };
    const px = await read(st);
    const a = px(10, 10); // rood geknipt op blauw
    const b = px(550, 10); // rechts: geen basis -> rood onzichtbaar; groen 50% masker * 50% groep = 25%
    results.push({ name: 'uitknipmasker', ok: Math.abs(a[0] - 1) < 0.002 && a[2] < 0.002 && Math.abs(a[3] - 1) < 0.002, detail: a.map((v) => v.toFixed(3)).join(' ') });
    results.push({ name: 'groep + masker + dekking', ok: Math.abs(b[1] - 1) < 0.002 && Math.abs(b[3] - 0.25) < 0.002 && b[0] < 0.002, detail: b.map((v) => v.toFixed(3)).join(' ') });
  }

  // doorlaatgroep met dekking: vermenigvuldigen binnen de groep werkt op de achtergrond
  {
    const bg = newPixelLayer('bg', { '0,0': { solid: [0.5, 0.5, 0.5, 1] } });
    const mul = { ...newPixelLayer('mul', { '0,0': { solid: [0.5, 1, 1, 1] } }), blend: 'multiply' as const };
    const g = { ...newGroup('pt', [mul]), opacity: 0.5 };
    const st: DocState = { ...newDocument({ title: 't', width: 512, height: 512, space: 'srgb', background: null }), layers: [g, bg] as Layer[] };
    const p = (await read({ ...st, width: 600, height: 300 }))(5, 5);
    results.push({ name: 'doorlaatgroep met dekking', ok: Math.abs(p[0] - 0.375) < 0.002 && Math.abs(p[1] - 0.5) < 0.002, detail: p.map((v) => v.toFixed(3)).join(' ') });
  }

  // penseel: een streek over een tegelgrens, origineel blijft ongewijzigd
  {
    const layer = newPixelLayer('l', {});
    const stroke = new Stroke(gpu, store, { kind: 'pixel', tiles: layer.tiles, color: [1, 0, 0], erase: false }, { size: 40, hardness: 1, opacity: 1, flow: 1, spacing: 0.1 }, 1024, 512);
    stroke.addPoint(480, 100);
    stroke.addPoint(560, 100);
    const rep = stroke.replaced;
    stroke.end();
    const st: DocState = { ...newDocument({ title: 't', width: 1024, height: 512, space: 'srgb', background: null }), layers: [{ ...layer, tiles: rep }] };
    const buf = new Uint16Array(await comp.readComposite(st, compile(st)));
    const at = (x: number, y: number) => [0, 1, 2, 3].map((i) => fromHalf(buf[(y * 1024 + x) * 4 + i]));
    const inside = at(520, 100);
    const outside = at(520, 140);
    results.push({ name: 'penseel over tegelgrens', ok: Object.keys(rep).length === 2 && inside[3] > 0.99 && inside[0] > 0.99 && outside[3] < 0.01, detail: `${Object.keys(rep).length} tegels, in ${inside.map((v) => v.toFixed(2))}, uit ${outside[3]}` });
  }

  // maskers schilderen en omkeren
  {
    const stroke = new Stroke(gpu, store, { kind: 'mask', tiles: {}, fill: 1, value: 0 }, { size: 100, hardness: 1, opacity: 1, flow: 1, spacing: 0.1 }, 512, 512);
    stroke.addPoint(100, 100);
    const rep = stroke.replaced;
    stroke.end();
    const inv = await invertMaskTiles(gpu, store, Object.values(rep));
    const layer = { ...newPixelLayer('w', { '0,0': { solid: [1, 1, 1, 1] } }), mask: { tiles: { '0,0': inv.get(rep['0,0'])! }, fill: 0, enabled: true } };
    const st: DocState = { ...newDocument({ title: 't', width: 512, height: 512, space: 'srgb', background: null }), layers: [layer] };
    const buf = new Uint16Array(await comp.readComposite(st, compile(st)));
    const a = fromHalf(buf[(100 * 512 + 100) * 4 + 3]);
    const b = fromHalf(buf[(400 * 512 + 400) * 4 + 3]);
    results.push({ name: 'masker schilderen en omkeren', ok: a > 0.99 && b < 0.01, detail: `binnen ${a}, buiten ${b}` });
  }

  // naar schijf en terug
  {
    await store.persist([fgId]);
    const before = new Uint16Array(await store.readback(fgId));
    await store.evict(new Set([fgId]), 0);
    const st: DocState = { ...newDocument({ title: 't', width: 512, height: 512, space: 'srgb', background: null }), layers: [newPixelLayer('x', { '0,0': fgId })] };
    await store.ensure([fgId]);
    const after = new Uint16Array(await store.readback(fgId));
    let same = before.length === after.length;
    for (let i = 0; same && i < before.length; i++) if (before[i] !== after[i]) same = false;
    results.push({ name: 'tegel naar schijf en terug is bit-identiek', ok: same && disk.has(fgId), detail: '' });
    await comp.readComposite(st, compile(st));
  }

  // weergave en miniatuur werken zonder validatiefouten
  {
    const errors: string[] = [];
    gpu.device.onuncapturederror = (e) => errors.push(e.error.message);
    const target = gpu.device.createTexture({ size: [400, 300], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const st: DocState = { ...newDocument({ title: 't', width: W, height: H, space: 'srgb', background: null }), layers: [newPixelLayer('bg', { '0,0': { solid: [1, 0, 0, 1] }, '1,0': fgId })] };
    for (const zoom of [0.1, 0.5, 1, 3]) comp.render(target, st, compile(st), { view: { zoom, rotation: 0, cx: 300, cy: 150 }, width: 400, height: 300, dpr: 1 }, 'v');
    // bij zoom 3 is het midden (300,150) zichtbaar; links van het midden (x<256 in document) is rood
    comp.render(target, st, compile(st), { view: { zoom: 1, rotation: 0, cx: 300, cy: 150 }, width: 400, height: 300, dpr: 1 }, 'v');
    const px = new Uint16Array(await gpu.readTexture(target, 8, 1, 1, 100, 150)); // document x = 0..: x=100 -> doc 0
    const red = [0, 1, 2].map((i) => fromHalf(px[i]));
    // sRGB-rood in Display P3 is ongeveer (0.917, 0.200, 0.139)
    const p3ok = Math.abs(red[0] - 0.917) < 0.01 && Math.abs(red[1] - 0.2) < 0.01 && Math.abs(red[2] - 0.139) < 0.01;
    results.push({ name: 'weergave zet sRGB-rood correct om naar Display P3', ok: p3ok, detail: red.map((v) => v.toFixed(3)).join(' ') });
    comp.render(target, st, compile(st), { view: { zoom: 0.5, rotation: 0, cx: 300, cy: 150 }, width: 400, height: 300, dpr: 1 }, 'v');
    const pb = new Uint16Array(await gpu.readTexture(target, 8, 1, 1, 5, 5)); // documentpunt (-90, -140)
    results.push({ name: 'achtergrond buiten het document', ok: Math.abs(fromHalf(pb[0]) - 0.105) < 0.01, detail: fromHalf(pb[0]).toFixed(3) });
    const th = await comp.thumbnail(st, compile(st), 64, 'th');
    await gpu.device.queue.onSubmittedWorkDone();
    results.push({ name: 'weergave en miniatuur', ok: errors.length === 0 && !!th && th.width === 64, detail: errors.join('; ') });
  }

  // groot document: tussenresultaten die wegvallen, mogen niet verdwijnen zolang de opdracht die ze gebruikt nog loopt
  {
    const errors: string[] = [];
    gpu.device.onuncapturederror = (e) => errors.push(e.error.message);
    const N = 8 * TILE, S = 512;
    const target = gpu.device.createTexture({ size: [S, S], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const vol = (c: [number, number, number, number]) => {
      const tiles: Record<string, { solid: [number, number, number, number] }> = {};
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) tiles[`${x},${y}`] = { solid: c };
      return tiles;
    };
    const base = newDocument({ title: 't', width: N, height: N, space: 'srgb', background: null });
    const groot = new Compositor(gpu, store);
    const zien = async (onder: [number, number, number, number], boven: number, midden: number) => {
      const top = { ...newPixelLayer('boven', vol([0, 0, 0, 1])), opacity: boven }, mid = { ...newPixelLayer('midden', vol([0, 0, 0, 1])), opacity: midden };
      const st: DocState = { ...base, layers: [top, mid, newPixelLayer('onder', vol(onder))] };
      groot.render(target, st, compile(st), { view: { zoom: S / N, rotation: 0, cx: N / 2, cy: N / 2 }, width: S, height: S, dpr: 1 }, 'groot');
      const px = new Uint16Array(await gpu.readTexture(target, 8, S, S));
      let goed = 0;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const o = ((y * 64 + 32) * S + x * 64 + 32) * 4;
        if (Math.abs(fromHalf(px[o + 1]) - onder[1]) < 0.02 && Math.abs(fromHalf(px[o]) - onder[1]) < 0.02) goed++;
      }
      return goed;
    };
    const tel = [
      await zien([0.5, 0.5, 0.5, 1], 0, 0),
      await zien([0.5, 0.5, 0.5, 1], 0.001, 0), // bewaart per tegel een tussenresultaat
      await zien([0.7, 0.7, 0.7, 1], 0.001, 0), // onderaan veranderd: alle tussenresultaten vallen weg
      await zien([0.7, 0.7, 0.7, 1], 0.002, 0),
      await zien([0.7, 0.7, 0.7, 1], 0.002, 0.001),
      await zien([0.3, 0.3, 0.3, 1], 0, 0),
    ];
    await gpu.device.queue.onSubmittedWorkDone();
    groot.destroy();
    results.push({ name: 'groot document: alle blokken blijven staan als tussenresultaten wegvallen', ok: !errors.length && tel.every((n) => n === 64), detail: `${tel.join(' ')} van 64; ${errors[0] ?? ''}` });
  }

  // weergave tijdens een streek: de cache moet bijwerken als dezelfde tegel verder beschilderd wordt
  {
    const target = gpu.device.createTexture({ size: [256, 256], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const base: DocState = { ...newDocument({ title: 't', width: 512, height: 512, space: 'srgb', background: null }), layers: [newPixelLayer('l', {})] };
    const stroke = new Stroke(gpu, store, { kind: 'pixel', tiles: {}, color: [0, 0, 1], erase: false }, { size: 30, hardness: 1, opacity: 1, flow: 1, spacing: 0.1 }, 512, 512);
    const view = { view: { zoom: 0.25, rotation: 0, cx: 256, cy: 256 }, width: 256, height: 256, dpr: 1 };
    const withTiles = (): DocState => ({ ...base, layers: [{ ...(base.layers[0] as any), tiles: stroke.replaced }] });
    stroke.addPoint(100, 100);
    let st = withTiles();
    comp.render(target, st, compile(st), view, 'stroke');
    stroke.addPoint(400, 400); // zelfde tegel, nieuwe inhoud, zelfde tegel-id
    st = withTiles();
    comp.render(target, st, compile(st), view, 'stroke');
    // documentpunt (400,400) ligt bij zoom 0.25 op scherm (128 + 144*0.25, ...) = (164, 164)
    const px = new Uint16Array(await gpu.readTexture(target, 8, 1, 1, 164, 164));
    stroke.end();
    const [r, b] = [fromHalf(px[0]), fromHalf(px[2])];
    // blauw in Display P3 is ongeveer (0, 0, 0.96); het lichte dambord (leeg) is grijs
    results.push({ name: 'weergave volgt een lopende penseelstreek (cache)', ok: b > 0.5 && r < 0.2, detail: `rood ${r.toFixed(3)}, blauw ${b.toFixed(3)}` });
  }
  // ---------- selecties ----------
  const ops = MaskOps.for(gpu);
  const selFrom = (polys: [number, number][][], w: number, h: number) => {
    const tiles: Record<string, MaskTileRef> = {};
    for (const c of rasterize(polys, w, h)) tiles[c.key] = 'full' in c ? { solid: 1 } : ops.uploadCoverage(store, c.data);
    store.flushMips();
    return tiles;
  };
  const maskAt = async (ref: MaskTileRef | undefined, x: number, y: number) => {
    if (ref === undefined) return 0;
    if (typeof ref !== 'string') return ref.solid;
    const b = new Uint16Array(await gpu.readTexture(store.get(ref)!, 2, 1, 1, x, y));
    return fromHalf(b[0]);
  };
  {
    // dekking komt bit-exact (binnen half-float) op de videokaart
    const t = selFrom([rectPoly(10.5, 10, 100.25, 50)], 512, 512);
    const a = await maskAt(t['0,0'], 10, 20), b = await maskAt(t['0,0'], 100, 20), c = await maskAt(t['0,0'], 50, 30), d = await maskAt(t['0,0'], 200, 30);
    results.push({ name: 'selectie: dekking op de videokaart', ok: Math.abs(a - 0.5) < 1e-3 && Math.abs(b - 0.25) < 1e-3 && c === 1 && d === 0, detail: [a, b, c, d].join(' ') });
  }
  {
    // combineren: toevoegen, aftrekken, doorsnede
    const A = selFrom([rectPoly(0, 0, 200, 200)], 512, 512)['0,0'];
    const B = selFrom([rectPoly(100, 100, 300, 300)], 512, 512)['0,0'];
    const [add, sub, inter, inv] = [ops.run(store, [{ a: A, b: B }], 'max')[0], ops.run(store, [{ a: A, b: B }], 'subtract')[0], ops.run(store, [{ a: A, b: B }], 'min')[0], ops.run(store, [{ a: A, b: undefined }], 'invert')[0]];
    const v = async (id: string, x: number, y: number) => maskAt(id, x, y);
    const ok =
      (await v(add, 50, 50)) === 1 && (await v(add, 250, 250)) === 1 && (await v(add, 50, 250)) === 0 &&
      (await v(sub, 50, 50)) === 1 && (await v(sub, 150, 150)) === 0 && (await v(sub, 250, 250)) === 0 &&
      (await v(inter, 150, 150)) === 1 && (await v(inter, 50, 50)) === 0 &&
      (await v(inv, 50, 50)) === 0 && (await v(inv, 300, 300)) === 1;
    results.push({ name: 'selectie: toevoegen, aftrekken, doorsnede, omkeren', ok, detail: '' });
  }
  {
    // vullen binnen een zachte selectie, en wissen; buiten de selectie blijft alles bit-identiek
    const sel = selFrom([ellipsePoly(50, 50, 450, 450)], 512, 512)['0,0'];
    const [filled] = ops.run(store, [{ a: fgId, b: sel }], 'fill', [0.25, 0.5, 0.75, 1]);
    const [cleared] = ops.run(store, [{ a: fgId, b: sel }], 'clear');
    const orig = new Uint16Array(await store.readback(fgId));
    const f = new Uint16Array(await store.readback(filled));
    const c = new Uint16Array(await store.readback(cleared));
    const idx = (x: number, y: number) => (y * TILE + x) * 4;
    const inF = [0, 1, 2, 3].map((i) => fromHalf(f[idx(250, 250) + i]));
    let outsideSame = true;
    for (const [x, y] of [[5, 5], [500, 10], [10, 500], [505, 505]]) for (let i = 0; i < 4; i++) if (f[idx(x, y) + i] !== orig[idx(x, y) + i] || c[idx(x, y) + i] !== orig[idx(x, y) + i]) outsideSame = false;
    const inC = fromHalf(c[idx(250, 250) + 3]);
    // randpixel van de ellips: gedeeltelijke dekking geeft een tussenwaarde
    let soft = false;
    for (let x = 100; x < 140 && !soft; x++) { const a = await maskAt(sel, x, 100); if (a > 0.05 && a < 0.95) soft = true; }
    results.push({ name: 'vullen en wissen binnen een selectie (16-bit, buiten ongewijzigd)', ok: outsideSame && Math.abs(inF[0] - 0.25) < 1e-3 && Math.abs(inF[2] - 0.75) < 1e-3 && inF[3] === 1 && inC === 0 && soft, detail: `in ${inF.map((v) => v.toFixed(4))} gewist ${inC} zacht ${soft}` });
  }
  {
    // penseel binnen een selectie: buiten de selectie komt geen verf
    const sel = selFrom([rectPoly(0, 0, 256, 512)], 512, 512);
    const stroke = new Stroke(gpu, store, { kind: 'pixel', tiles: {}, color: [1, 0, 0], erase: false, sel }, { size: 60, hardness: 1, opacity: 1, flow: 1, spacing: 0.1 }, 512, 512);
    stroke.addPoint(200, 100);
    stroke.addPoint(320, 100);
    const rep = stroke.replaced;
    stroke.end();
    const b = new Uint16Array(await store.readback(rep['0,0']));
    const a = (x: number) => fromHalf(b[(100 * TILE + x) * 4 + 3]);
    results.push({ name: 'penseel blijft binnen de selectie', ok: a(220) > 0.99 && a(255) > 0.99 && a(256) === 0 && a(300) === 0, detail: `${a(220)} ${a(255)} ${a(256)} ${a(300)}` });
  }
  {
    // mieren tekenen zonder validatiefouten en met zwart/wit op de rand
    const errors: string[] = [];
    gpu.device.onuncapturederror = (e) => errors.push(e.error.message);
    const target = gpu.device.createTexture({ size: [300, 300], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const st: DocState = { ...newDocument({ title: 't', width: 512, height: 512, space: 'srgb', background: null }), layers: [newPixelLayer('bg', { '0,0': { solid: [0.5, 0.5, 0.5, 1] } })] };
    const selection = { tiles: selFrom([rectPoly(100, 100, 400, 400)], 512, 512) };
    comp.render(target, st, compile(st), { view: { zoom: 1, rotation: 0, cx: 256, cy: 256 }, width: 300, height: 300, dpr: 1 }, 'ants', { selection, phase: 0 });
    // documentrand x=100 ligt op scherm x = 150 - 156 = -6 -> buiten beeld; neem y = 100 -> scherm y = -6. Gebruik zoom 0.5.
    comp.render(target, st, compile(st), { view: { zoom: 0.5, rotation: 0, cx: 256, cy: 256 }, width: 300, height: 300, dpr: 1 }, 'ants', { selection, phase: 0 });
    // documentpunt (100, 256) -> scherm (150 + (100-256)*0.5, 150) = (72, 150)
    const row = new Uint16Array(await gpu.readTexture(target, 8, 6, 1, 70, 150));
    const lum = [0, 1, 2, 3, 4, 5].map((i) => fromHalf(row[i * 4]));
    const hasEdge = lum.some((v) => v < 0.05 || v > 0.95);
    await gpu.device.queue.onSubmittedWorkDone();
    results.push({ name: 'mieren rond de selectie', ok: errors.length === 0 && hasEdge, detail: `${lum.map((v) => v.toFixed(2)).join(' ')} ${errors.join('; ')}` });
  }
  {
    // verloop: lineair zwart->wit over tegel (1,0) (oorsprong 512), half dekking, en naar transparant zonder donkere rand
    const g = { type: 'linear' as const, from: [512, 0] as [number, number], to: [1024, 0] as [number, number], c0: [0, 0, 0, 1], c1: [1, 1, 1, 1], opacity: 1, reverse: false, dither: false };
    const [lin] = ops.run(store, [{ a: undefined, b: { solid: 1 }, origin: [512, 0] }], 'gradient', undefined, g);
    const [half] = ops.run(store, [{ a: { solid: [1, 0, 0, 1] }, b: { solid: 1 }, origin: [512, 0] }], 'gradient', undefined, { ...g, opacity: 0.5 });
    const [trans] = ops.run(store, [{ a: undefined, b: { solid: 1 }, origin: [512, 0] }], 'gradient', undefined, { ...g, c0: [1, 0, 0, 1], c1: [1, 0, 0, 0] });
    const [rad] = ops.run(store, [{ a: undefined, b: { solid: 1 }, origin: [0, 0] }], 'gradient', undefined, { ...g, type: 'radial', from: [256, 256], to: [256, 456] });
    const [msk] = ops.run(store, [{ a: undefined, aFill: [1, 0, 0, 1], b: { solid: 1 }, origin: [0, 0] }], 'gradientMask', undefined, { ...g, from: [0, 0], to: [512, 0], c0: [1, 1, 1, 1], c1: [0, 0, 0, 1] });
    const px = async (id: string, x: number, y: number, n = 4) => {
      const b = new Uint16Array(await store.readback(id));
      return [...Array(n).keys()].map((i) => fromHalf(b[(y * TILE + x) * n + i]));
    };
    const l = await px(lin, 255, 10); // pixelmidden 767.5 -> t = 0.4990
    const h = await px(half, 255, 10);
    const tr = await px(trans, 400, 10);
    const r0 = await px(rad, 256, 256), r1 = await px(rad, 256, 356);
    const m = (await px(msk, 128, 0, 1))[0];
    const ok =
      Math.abs(l[0] - 0.499) < 2e-3 && l[3] === 1 &&
      Math.abs(h[0] - (0.5 + 0.5 * 0.499)) < 3e-3 && Math.abs(h[1] - 0.5 * 0.499) < 3e-3 &&
      Math.abs(tr[0] - 1) < 1e-3 && Math.abs(tr[3] - (1 - 400.5 / 512)) < 3e-3 &&
      r0[0] < 0.01 && Math.abs(r1[0] - 0.5) < 0.01 &&
      Math.abs(m - (1 - 128.5 / 512)) < 3e-3;
    results.push({ name: 'verloop: lineair, dekking, naar transparant, radiaal, op masker', ok, detail: `lin ${l[0].toFixed(4)} half ${h.slice(0, 2).map((v) => v.toFixed(3))} trans ${tr.map((v) => v.toFixed(3))} rad ${r0[0].toFixed(3)}/${r1[0].toFixed(3)} masker ${m.toFixed(4)}` });
  }
  {
    // kloonstempel: bron = doel + verschuiving, ook over tegelgrenzen en uit een effen tegel
    const tiles = { '0,0': bgId, '1,0': { solid: [0, 0, 1, 1] as [number, number, number, number] } };
    const strokeAt = async (offset: [number, number], x: number, y: number) => {
      const clone = new CloneSource(gpu, store, comp, { kind: 'layer', tiles }, 1024, 512, offset);
      const stroke = new Stroke(gpu, store, { kind: 'pixel', tiles, color: [0, 0, 0], erase: false, clone }, { size: 20, hardness: 1, opacity: 1, flow: 1, spacing: 0.1 }, 1024, 512);
      stroke.addPoint(x, y);
      const rep = stroke.replaced;
      await gpu.device.queue.onSubmittedWorkDone();
      stroke.end();
      return rep;
    };
    const px = async (id: string, x: number, y: number) => {
      const b = new Uint16Array(await store.readback(id));
      return [0, 1, 2, 3].map((i) => fromHalf(b[(y * TILE + x) * 4 + i]));
    };
    const r1 = await strokeAt([30, 5], 100, 100);
    const a = await px(r1['0,0'], 100, 100); // verwacht bg op (130, 105)
    const want = bgFn(130, 105);
    const r2 = await strokeAt([500, 0], 100, 100);
    const b = await px(r2['0,0'], 100, 100); // bron (600, 100) ligt in de effen blauwe tegel
    const r3 = await strokeAt([-200, 0], 100, 100);
    const c = await px(r3['0,0'], 100, 100); // bron buiten het document: transparant, dus niets verandert
    const okA = a.every((v, i) => Math.abs(v - want[i]) < 2e-3);
    const okB = b[0] < 1e-3 && b[2] > 0.999 && b[3] === 1;
    const origC = bgFn(100, 100);
    const okC = c.every((v, i) => Math.abs(v - origC[i]) < 2e-3);
    results.push({ name: 'kloonstempel: verschuiving, effen brontegel, buiten het document', ok: okA && okB && okC, detail: `a ${a.map((v) => v.toFixed(3))} b ${b.map((v) => v.toFixed(2))} c ${c.map((v) => v.toFixed(3))}` });

    // retoucheren: de bron wordt na de streek vervangen door wat de oplosser teruggeeft
    const clone = new CloneSource(gpu, store, comp, { kind: 'layer', tiles }, 1024, 512, [30, 0]);
    const stroke = new Stroke(gpu, store, { kind: 'pixel', tiles, color: [0, 0, 0], erase: false, clone }, { size: 20, hardness: 1, opacity: 1, flow: 1, spacing: 0.1 }, 1024, 512);
    stroke.addPoint(200, 200);
    let seen = { w: 0, h: 0, masked: 0 };
    await stroke.heal(async (w, h, payload) => {
      let m = 0;
      for (let i = 0; i < w * h; i++) if (fromHalf(payload[i]) > 0.5) m++;
      seen = { w, h, masked: m };
      const out = new Uint16Array(w * h * 4);
      for (let i = 0; i < w * h; i++) out.set([toHalf(0), toHalf(1), toHalf(0), toHalf(1)], i * 4);
      return out;
    });
    const h = await px(stroke.replaced['0,0'], 200, 200);
    stroke.end();
    results.push({ name: 'retoucheerpenseel: resultaat van de oplosser wordt toegepast', ok: seen.w === 512 && seen.h === 512 && seen.masked > 250 && seen.masked < 400 && h[1] > 0.999 && h[0] < 1e-3, detail: `${JSON.stringify(seen)} ${h.map((v) => v.toFixed(3))}` });
  }
  {
    // tegenhouden en doordrukken: middentonen lichter/donkerder, kleurtoon (verhouding) blijft
    const tiles = { '0,0': { solid: [0.4, 0.5, 0.2, 1] as [number, number, number, number] } };
    const run = async (mode: 'dodge' | 'burn') => {
      const stroke = new Stroke(gpu, store, { kind: 'pixel', tiles, color: [0, 0, 0], erase: false, tone: { mode, exposure: 0.5, range: 1 } }, { size: 40, hardness: 1, opacity: 1, flow: 1, spacing: 0.1 }, 512, 512);
      stroke.addPoint(100, 100);
      const b = new Uint16Array(await store.readback(stroke.replaced['0,0']));
      stroke.end();
      return [0, 1, 2].map((i) => fromHalf(b[(100 * TILE + 100) * 4 + i]));
    };
    const d = await run('dodge');
    const bu = await run('burn');
    const ratio = (v: number[]) => v[0] / v[1];
    const ok = d[1] > 0.6 && bu[1] < 0.42 && Math.abs(ratio(d) - 0.8) < 0.01 && Math.abs(ratio(bu) - 0.8) < 0.01;
    results.push({ name: 'tegenhouden/doordrukken: lichter/donkerder, zelfde kleurtoon', ok, detail: `tegenhouden ${d.map((v) => v.toFixed(3))} doordrukken ${bu.map((v) => v.toFixed(3))}` });
  }
  {
    // vervagen op de videokaart: gelijk aan de rechtstreekse berekening, over tegelgrenzen en tot aan de rand
    const w = 1300, h = 1100;
    const fn = (x: number, y: number): [number, number, number, number] => [((x * 7 + y * 13) % 101) / 100, (x % 64) / 64, y % 37 < 18 ? 1 : 0.1, 0.2 + 0.8 * (((x >> 5) + (y >> 5)) % 2)];
    const tiles: Record<string, any> = {};
    for (const [tx, ty] of [[0, 0], [1, 0], [2, 0], [0, 1], [1, 2], [2, 2]]) tiles[`${tx},${ty}`] = store.upload('color', gradientTile((x, y) => fn(x + tx * TILE, y + ty * TILE)), 0, TILE * 8, TILE, TILE);
    tiles['1,1'] = { solid: [0.25, 0.5, 0.75, 1] }; // 2,1 en 0,2 zijn leeg
    store.flushMips();
    const src = new Float64Array(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const t = tiles[`${x >> 9},${y >> 9}`];
        if (!t) continue;
        const c = typeof t === 'string' ? fn(x, y).map((v) => fromHalf(toHalf(v))) : t.solid;
        for (let i = 0; i < 4; i++) src[(y * w + x) * 4 + i] = i < 3 ? c[i] * c[3] : c[3];
      }
    const gauss = Array.from({ length: 13 }, (_, i) => Math.exp(-((i - 6) ** 2) / 8));
    const sum = gauss.reduce((a, b) => a + b);
    const specs: [string, BlurSpec][] = [['gewichten', { kernel: gauss.map((v) => v / sum) }], ['drie gemiddelden', { boxes: [15, 15, 17] }], ['grote straal', { boxes: [401, 401, 403] }], ['één gemiddelde', { boxes: [31] }], ['twee gemiddelden', { boxes: [9, 11] }]];
    const blur = new GpuBlur(gpu, store);
    for (const [naam, spec] of specs) {
      const kernels = 'boxes' in spec ? spec.boxes.map((n) => new Array<number>(n).fill(1 / n)) : [spec.kernel];
      // als één gewichtenrij; genoeg punten nemen om elke tegel en rand te raken
      const k = kernels.reduce((a, b) => { const o = new Array<number>(a.length + b.length - 1).fill(0); a.forEach((x, i) => b.forEach((y, j) => { o[i + j] += x * y; })); return o; });
      const r = k.length >> 1;
      const got = await blur.run(tiles, { width: w, height: h }, spec);
      const back = new Map<string, Uint16Array>();
      for (const [key, t] of Object.entries(got)) if (typeof t === 'string') back.set(key, new Uint16Array(await store.readback(t)));
      let max = 0;
      for (const y of [0, 3, 511, 512, 700, 1023, 1024, 1099]) {
        const row = new Float64Array(w * 4);
        for (let j = -r; j <= r; j++) {
          const yy = Math.max(0, Math.min(h - 1, y + j)) * w * 4;
          for (let x = 0; x < w * 4; x++) row[x] += src[yy + x] * k[j + r];
        }
        for (const x of [0, 5, 510, 511, 512, 900, 1023, 1024, 1299]) {
          const c = [0, 0, 0, 0];
          for (let j = -r; j <= r; j++) for (let i = 0; i < 4; i++) c[i] += row[Math.max(0, Math.min(w - 1, x + j)) * 4 + i] * k[j + r];
          const px = back.get(`${x >> 9},${y >> 9}`), o = ((y & 511) * TILE + (x & 511)) * 4;
          for (let i = 0; i < 4; i++) max = Math.max(max, Math.abs((i < 3 ? (c[3] > 1e-7 ? c[i] / c[3] : 0) : c[3]) - (px ? fromHalf(px[o + i]) : 0)));
        }
      }
      const edge = back.get('2,2')!;
      const buiten = fromHalf(edge[(90 * TILE + 20) * 4 + 3]) + fromHalf(edge[(10 * TILE + 300) * 4 + 3]);
      results.push({ name: `vervagen op de videokaart: ${naam}`, ok: max < 0.0012 && buiten === 0, detail: `max fout ${max.toFixed(5)}, buiten het beeld ${buiten}` });
      store.release(Object.values(got).filter((t): t is string => typeof t === 'string'));
    }
    const effen = await blur.run({ '0,0': { solid: [1, 0, 0, 1] }, '1,0': { solid: [1, 0, 0, 1] } }, { width: 1024, height: 512 }, { boxes: [15, 15, 17] });
    results.push({ name: 'vervagen op de videokaart: effen blijft effen', ok: Object.values(effen).every((t) => typeof t !== 'string') && Object.keys(effen).length === 2 });
  }
  {
    // verscherpen en de filters met losse punten: gelijk aan de rechtstreekse berekening
    const w = 700, h = 600, size = { width: w, height: h };
    const fn = (x: number, y: number): [number, number, number, number] => [((x * 3 + y) % 101) / 100, x % 64 < 32 ? 0.8 : 0.3, y % 37 < 18 ? 1 : 0.1, x < 600 ? 1 : 0.5];
    const tiles: Record<string, any> = {};
    for (const [tx, ty] of [[0, 0], [1, 0], [0, 1]]) tiles[`${tx},${ty}`] = store.upload('color', gradientTile((x, y) => fn(x + tx * TILE, y + ty * TILE)), 0, TILE * 8, TILE, TILE);
    tiles['1,1'] = { solid: [0.25, 0.5, 0.75, 1] };
    store.flushMips();
    const cl = (v: number, n: number) => Math.max(0, Math.min(n - 1, v));
    const at = (x: number, y: number) => { x = cl(x, w); y = cl(y, h); return x >= 512 && y >= 512 ? [0.25, 0.5, 0.75, 1] : fn(x, y).map((v) => fromHalf(toHalf(v))); };
    const pre = (x: number, y: number) => { const c = at(x, y); return [c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]]; };
    const straight = (c: number[]) => (c[3] > 1e-7 ? [c[0] / c[3], c[1] / c[3], c[2] / c[3], c[3]] : [0, 0, 0, 0]);
    const lin = (px: number, py: number) => {
      const x = Math.floor(px - 0.5), y = Math.floor(py - 0.5), fx = px - 0.5 - x, fy = py - 0.5 - y;
      const [a, b, c, d] = [pre(x, y), pre(x + 1, y), pre(x, y + 1), pre(x + 1, y + 1)];
      return a.map((_, i) => (a[i] * (1 - fx) + b[i] * fx) * (1 - fy) + (c[i] * (1 - fx) + d[i] * fx) * fy);
    };
    const mean = (n: number, f: (i: number) => number[]) => { const s = [0, 0, 0, 0]; for (let i = 0; i < n; i++) f(i).forEach((v, k) => (s[k] += v / n)); return straight(s); };
    const blurAt = (x: number, y: number, k: number[]) => { const r = k.length >> 1, s = [0, 0, 0, 0]; for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) pre(x + i, y + j).forEach((v, c) => (s[c] += v * k[i + r] * k[j + r])); return straight(s); };
    const blur = new GpuBlur(gpu, store), gather = new GpuGather(gpu, store);
    const cases: [string, any, (x: number, y: number) => number[]][] = [];
    for (const p of [{ filter: 'unsharpMask', amount: 150, radius: 2, threshold: 20 }, { filter: 'smartSharpen', amount: 120, radius: 1.5, reduceNoise: 40 }, { filter: 'highPass', radius: 3 }] as any[]) {
      const s = sharpenSpec(p)! as { kernel: number[] };
      cases.push([p.filter, p, (x, y) => {
        const o = at(x, y), b = blurAt(x, y, s.kernel);
        return o.map((v, i) => { const d = v - b[i]; return i === 3 ? v : p.filter === 'highPass' ? 0.5 + d : p.filter === 'smartSharpen' ? v + 1.2 * d * (1 - 0.4 * Math.exp(-Math.abs(d) * 40)) : Math.abs(d) + 1e-6 >= 20 / 255 ? v + 1.5 * d : v; });
      }]);
    }
    for (const method of ['spin', 'zoom']) {
      const p = { filter: 'radialBlur', method, amount: 20, quality: 'draft', centerX: 0.4, centerY: 0.6 };
      cases.push([`radialBlur ${method}`, p, (x, y) => {
        const cx = w * 0.4, cy = h * 0.6, dx = x + 0.5 - cx, dy = y + 0.5 - cy, e = method === 'spin' ? (20 * Math.PI) / 180 : 0.1;
        const n = Math.max(1, Math.min(64, Math.ceil(e * Math.hypot(dx, dy))));
        return mean(n + 1, (i) => { const k = i / n; if (method === 'zoom') return lin(cx + dx * (1 - e * k), cy + dy * (1 - e * k)); const a = (k - 0.5) * e; return lin(cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)); });
      }]);
    }
    cases.push(['motionBlur', { filter: 'motionBlur', angle: 30, distance: 41 }, (x, y) => mean(42, (i) => { const t = i / 41 - 0.5; return lin(x + 0.5 + Math.cos(Math.PI / 6) * 41 * t, y + 0.5 - Math.sin(Math.PI / 6) * 41 * t); })]);
    cases.push(['surfaceBlur', { filter: 'surfaceBlur', radius: 6, threshold: 40 }, (x, y) => {
      const o = at(x, y), t = (40 / 255) * 2.5;
      return o.map((v0, c) => { if (c === 3) return v0; let a = 0, s = 0; for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) { const v = at(x + i, y + j)[c], q = Math.max(0, 1 - Math.abs(v - v0) / t); a += v * q; s += q; } return a / s; });
    }]);
    for (const [naam, p, want] of cases) {
      const b = sharpenSpec(p), g = gatherSpec(p);
      const got = b ? await blur.run(tiles, size, b) : await gather.run(tiles, size, g!);
      const back = new Map<string, Uint16Array>();
      for (const [key, t] of Object.entries(got)) if (typeof t === 'string') back.set(key, new Uint16Array(await store.readback(t)));
      let max = 0, waar = '';
      for (const y of [0, 5, 300, 511, 512, 599]) for (const x of [0, 7, 300, 511, 512, 598, 602, 699]) {
        const t = got[`${x >> 9},${y >> 9}`], px = back.get(`${x >> 9},${y >> 9}`), o = ((y & 511) * TILE + (x & 511)) * 4;
        const v = px ? [0, 1, 2, 3].map((i) => fromHalf(px[o + i])) : ((t as any)?.solid ?? [0, 0, 0, 0]);
        want(x, y).forEach((e, i) => { const d = Math.abs(e - v[i]); if (d > max) { max = d; waar = `${x},${y},${i} ${e.toFixed(4)}/${v[i].toFixed(4)}`; } });
      }
      // de interpolatie van de videokaart rekent met 1/256 pixel
      results.push({ name: `filter op de videokaart: ${naam}`, ok: max < (g && g.kind !== 'surface' ? 0.004 : 0.0015), detail: `max fout ${max.toFixed(5)} (${waar})` });
      store.release(Object.values(got).filter((t): t is string => typeof t === 'string' && !Object.values(tiles).includes(t)));
    }
  }
  {
    // tegels delen een textuur: een vrijgekomen plaats is weer leeg, de buren blijven, verkleinde versies komen terug
    const vol = new Uint16Array(TILE * TILE * 4).fill(toHalf(0.5));
    const ids = Array.from({ length: 20 }, () => store.upload('color', vol, 0, TILE * 8, TILE, TILE));
    store.flushMips();
    store.release(ids.filter((_, i) => i % 2));
    const nieuw = Array.from({ length: 10 }, () => store.create('color'));
    const px = async (id: string, lod: number) => {
      let v = -1;
      await store.readRects('color', [{ id, x: 3, y: 3, w: 1, h: 1 }], lod, (_, src) => (v = fromHalf(src[0])));
      return v;
    };
    const leeg = await Promise.all(nieuw.map((n) => px(n.id, 0)));
    const buren = await Promise.all(ids.filter((_, i) => !(i % 2)).map((id) => px(id, 0)));
    const voor = await px(ids[0], 2);
    store.dropSmall([ids[0]]);
    const na = await px(ids[0], 2);
    results.push({ name: 'tegels delen een textuur: hergebruikte plaats leeg, buren heel, verkleinde versies terug', ok: leeg.every((v) => v === 0) && buren.every((v) => v === 0.5) && Math.abs(voor - 0.5) < 1e-3 && na === voor, detail: `leeg ${Math.max(...leeg)}, buren ${Math.min(...buren)}, klein ${voor} ${na}` });
    store.release([...ids.filter((_, i) => !(i % 2)), ...nieuw.map((n) => n.id)]);
  }
  {
    // verschuiven over hele pixels: exact dezelfde pixels, ook over tegelgrenzen, aan de rand en bij effen tegels
    const size = { width: 1300, height: 900 };
    const f = (x: number, y: number) => [((x * 7 + y) % 101) / 128, ((x + y * 3) % 89) / 128, 0.25, 0.5 + (x % 7) / 16];
    const a = store.upload('color', gradientTile((x, y) => f(x, y) as [number, number, number, number]), 0, TILE * 8, TILE, TILE);
    const mpx = new Uint16Array(TILE * TILE).map((_, i) => toHalf((i % 113) / 128));
    const m = store.upload('mask', mpx, 0, TILE * 2, TILE, TILE);
    store.flushMips();
    const solid = [0.5, 0.25, 0.75, 1] as [number, number, number, number];
    const colorAt = (x: number, y: number) => (x < 0 || y < 0 || x >= size.width || y >= size.height ? [0, 0, 0, 0] : x < 512 && y < 512 ? f(x, y) : x < 1024 && y < 512 ? solid : [0, 0, 0, 0]);
    const maskAt = (x: number, y: number) => (x >= 0 && y >= 0 && x < 512 && y < 512 ? [((y * TILE + x) % 113) / 128] : [1]);
    let fout = '', leeg = true;
    for (const [dx, dy] of [[0, 0], [37, -21], [-600, 300], [512, 0], [1200, 850], [-3, 700]]) {
      for (const kind of ['color', 'mask'] as const) {
        const got = kind === 'color' ? await shiftTiles<any>(gpu, store, kind, { '0,0': a, '1,0': { solid } }, size, size, dx, dy) : await shiftTiles<any>(gpu, store, kind, { '0,0': m }, size, size, dx, dy, 1);
        const at = kind === 'color' ? colorAt : maskAt, ch = kind === 'color' ? 4 : 1;
        const back = new Map<string, Uint16Array>();
        for (const [k, t] of Object.entries(got)) if (typeof t === 'string') back.set(k, new Uint16Array(await store.readback(t)));
        for (let y = 0; y < size.height; y += 1) for (let x = y % 5; x < size.width; x += 5) {
          const k = `${x >> 9},${y >> 9}`, px = back.get(k), o = ((y & 511) * TILE + (x & 511)) * ch;
          const w = at(x - dx, y - dy);
          for (let c = 0; c < ch; c++) {
            const v = px ? px[o + c] : toHalf(got[k] ? [got[k].solid].flat()[c] : kind === 'mask' ? 1 : 0);
            if (v !== toHalf(w[c])) fout ||= `${kind} ${dx},${dy} op ${x},${y},${c}: ${fromHalf(v)} i.p.v. ${w[c]}`;
          }
        }
        for (const px of back.values()) if (px.every((v) => v === toHalf(kind === 'mask' ? 1 : 0))) leeg = false;
        store.release([...back.keys()].map((k) => got[k]));
      }
    }
    results.push({ name: 'verschuiven op de videokaart: exact dezelfde pixels', ok: !fout && leeg, detail: fout || (leeg ? '' : 'lege tegel bewaard') });
    store.release([a, m]);
  }
  return results;
}
