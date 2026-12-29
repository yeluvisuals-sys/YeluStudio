declare const __APP_VERSION__: string;
// Prestatietest op de echte videokaart (YeluStudio.exe --bench <uitvoer.json> [foto]).
// Opent een foto (of maakt een leeg document van 33 MP), maakt 10 lagen, schildert, zoomt en
// meet hoe lang elk beeld duurt. Het resultaat gaat naar het hoofdproces, dat het wegschrijft.
import { ui, setUi, useUi } from './app/store';
import { newDocument, openFiles } from './app/actions';
import type { DocSession } from './doc/session';
import { find as findLayer, type PixelLayer } from '../core/document';
import { defaultAdjustment } from '../core/adjust';
import { applyFilter } from './doc/filterOps';
import { FilterLive } from './doc/filterLive';
import { cancelTransform, startTransform } from './components/transformTool';

// alle 'lange taken' (> 50 ms waarin de interface niet reageert) tijdens de hele meting
const longTasks: { at: number; ms: number; phase: string }[] = [];
let phase = 'opstarten';
/** begin van elk onderdeel (klok van de computer), om het geheugen per onderdeel te kunnen aflezen */
const phases: Record<string, number> = {};
const start = (name: string) => {
  phase = name;
  phases[name] = Date.now();
};
try {
  new PerformanceObserver((l) => l.getEntries().forEach((e) => longTasks.push({ at: Math.round(e.startTime), ms: Math.round(e.duration), phase }))).observe({ type: 'longtask', buffered: true });
} catch {
  /* niet beschikbaar */
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 120000) => {
  const t0 = performance.now();
  while (!fn()) {
    if (performance.now() - t0 > ms) throw new Error('tijd verstreken');
    await sleep(20);
  }
};

function stats(v: number[]) {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const q = (p: number) => +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1);
  return { n: s.length, p50: q(0.5), p95: q(0.95), max: +s[s.length - 1].toFixed(1) };
}

/** Meet de tijd tussen opeenvolgende beelden zolang `work` loopt. */
async function frames<T>(work: () => Promise<T>): Promise<{ result: T; frameMs: ReturnType<typeof stats> }> {
  const gaps: number[] = [];
  let last = performance.now();
  let run = true;
  const loop = () => {
    const now = performance.now();
    gaps.push(now - last);
    last = now;
    if (run) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  const result = await work();
  run = false;
  await sleep(50);
  return { result, frameMs: stats(gaps.slice(1)) };
}

export async function runBench(photo: string | null) {
  const out: Record<string, unknown> = { version: __APP_VERSION__, when: new Date().toISOString(), photo };
  try {
    await until(() => !!ui().gpu || !!ui().gpuError);
    if (ui().gpuError) throw new Error('videokaart: ' + ui().gpuError);
    out.gpu = ui().gpu!.adapterInfo;
    out.screen = { w: screen.width, h: screen.height, dpr: devicePixelRatio };
    out.memoryGB = (navigator as any).deviceMemory ?? null;
    out.gpuReadyMs = Math.round(performance.now());
    out.cores = navigator.hardwareConcurrency;
    start('openen');

    let t0 = performance.now();
    // wanneer de foto voor het eerst te zien is (de snelle versie, terwijl ze nog laadt)
    let seenAt = 0;
    const watch = useUi.subscribe((s) => void (s.opening && !seenAt && (seenAt = performance.now())));
    if (photo) await openFiles([photo]);
    else await newDocument({ title: 'bench', width: 7008, height: 4672, space: 'adobergb', background: 'white' });
    await until(() => ui().docs.length > 0 && !ui().task);
    const d = ui().docs[0] as DocSession;
    out.openMs = Math.round(performance.now() - t0);
    watch();
    out.firstViewMs = seenAt ? Math.round(seenAt - t0) : null;
    out.doc = { w: d.state.width, h: d.state.height, space: d.state.space };
    await sleep(1500);

    start('lagen');
    for (let i = 0; i < 9; i++) d.addLayer();
    out.layers = d.state.layers.length;
    await sleep(500);

    // schilderen: 3 streken van 80 punten, grootte 200 px
    const host = document.querySelector('.canvas-host') as HTMLElement;
    const W = d.state.width, H = d.state.height;
    setUi({ fg: '#e09020' });
    const dabMs: number[] = [];
    const paint = await frames(async () => {
      for (let s = 0; s < 3; s++) {
        d.beginStroke({ size: 200, hardness: 0.6, opacity: 1, flow: 1, spacing: 0.1 }, 'paint', [0.88, 0.56, 0.13]);
        for (let i = 0; i <= 80; i++) {
          const x = W * (0.15 + 0.7 * (i / 80));
          const y = H * (0.3 + 0.2 * s + 0.1 * Math.sin(i / 8));
          const a = performance.now();
          await d.strokeTo(x, y);
          dabMs.push(performance.now() - a);
          await new Promise((r) => requestAnimationFrame(r));
        }
        await d.endStroke();
      }
    });
    start('na schilderen');
    out.paint = { pointMs: stats(dabMs), frameMs: paint.frameMs };

    start('zoomen');
    // zoomen en pannen
    const zoom = await frames(async () => {
      for (let i = 0; i < 60; i++) {
        const z = 0.1 + (i / 60) * 1.2;
        d.setView({ ...d.view, zoom: z, cx: W / 2 + Math.sin(i / 6) * W * 0.2, cy: H / 2 });
        await new Promise((r) => requestAnimationFrame(r));
      }
      d.fit(host.clientWidth, host.clientHeight);
      await sleep(300);
    });
    out.zoomPan = { frameMs: zoom.frameMs };

    // andere laag kiezen (alleen de interface moet bijwerken)
    start('laag kiezen');
    const ids = d.state.layers.map((l) => l.id);
    const pick = await frames(async () => {
      for (let i = 0; i < 30; i++) {
        d.setUiState({ activeLayerId: ids[i % ids.length] });
        await new Promise((r) => requestAnimationFrame(r));
      }
    });
    out.layerSelect = { frameMs: pick.frameMs };

    // aanpassingslaag (curven) live wijzigen, zoals met een schuifje
    start('curven');
    const adj = d.addAdjustment(defaultAdjustment('curves'));
    const curve = await frames(async () => {
      for (let i = 0; i < 40; i++) {
        const y = 0.5 + 0.2 * Math.sin(i / 5);
        d.setAdjust(adj.id, { type: 'curves', curves: { rgb: [[0, 0], [0.5, y], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] } });
        await new Promise((r) => requestAnimationFrame(r));
      }
    });
    out.curvesLive = { frameMs: curve.frameMs };

    // kleurbalans live (niet per kanaal te splitsen: de zwaarste soort tabel)
    start('kleurbalans');
    const cb = d.addAdjustment(defaultAdjustment('colorBalance'));
    const bal = await frames(async () => {
      for (let i = 0; i < 40; i++) {
        const v = Math.round(40 * Math.sin(i / 5));
        const a = defaultAdjustment('colorBalance') as any;
        d.setAdjust(cb.id, { ...a, midtones: [v, -v / 2, 0] });
        await new Promise((r) => requestAnimationFrame(r));
      }
    });
    out.colorBalanceLive = { frameMs: bal.frameMs };

    // filter op de achtergrondlaag (gaussiaans vervagen 8 px), volledige foto
    start('filter');
    d.setUiState({ activeLayerId: ids[ids.length - 1], editMask: false });
    t0 = performance.now();
    await applyFilter(d, { filter: 'gaussianBlur', radius: 8 }, 'Gaussiaans vervagen');
    out.gaussianFullMs = Math.round(performance.now() - t0);
    await sleep(500);

    start('ongedaan maken');
    // ongedaan maken / opnieuw
    t0 = performance.now();
    for (let i = 0; i < 3; i++) d.undo();
    for (let i = 0; i < 3; i++) d.redo();
    out.undoRedoMs = Math.round(performance.now() - t0);

    // voorbeeld van een filter terwijl er aan de schuif getrokken wordt
    start('filtervoorbeeld');
    const base = ids[ids.length - 1];
    const live = new FilterLive(d, base, { busy() {}, error() {} });
    const firsts: number[] = [];
    const slide = await frames(async () => {
      for (let i = 1; i <= 8; i++) {
        const seen = d.state;
        t0 = performance.now();
        live.show({ key: `b${i}`, params: { filter: 'gaussianBlur', radius: 4 + i * 3 }, meta: { spec: 'gaussianBlur', values: {} } as any, name: 'Gaussiaans vervagen' });
        await until(() => d.state !== seen, 20000);
        firsts.push(performance.now() - t0);
        await sleep(400);
      }
    });
    live.close();
    out.filterPreview = { firstMs: stats(firsts), frameMs: slide.frameMs };
    await sleep(500);

    // laagstijl op de volle fotolaag: eerste beeld, klaar, en hoe vloeiend het intussen blijft
    start('laagstijl');
    const fx = await frames(async () => {
      t0 = performance.now();
      d.setLayerProps(base, { style: { dropShadow: { enabled: true, color: '#000000', opacity: 0.6, blend: 'multiply', angle: 120, distance: 12, spread: 0, size: 16, contour: 'linear' }, bevel: { enabled: true, size: 46, depth: 100, angle: 90, altitude: 32, soften: 3, highlight: 0.75, shadow: 0.75, down: false, kind: 'inner', technique: 'smooth', hiColor: '#ffffff', loColor: '#000000', contour: 'linear' } } as any }, 'Laagstijl');
      await sleep(0);
      await until(() => !!d.fx.get(findLayer(d.state.layers, base)!.layer as PixelLayer), 60000);
      const first = Math.round(performance.now() - t0);
      await d.fx.ensure(d.state.layers);
      return { firstMs: first, fullMs: Math.round(performance.now() - t0) };
    });
    out.layerStyle = { ...fx.result, frameMs: fx.frameMs };
    d.undo();
    await sleep(500);

    // vrije transformatie van de volle fotolaag: tijd tot je kunt slepen
    start('transformeren');
    d.setUiState({ activeLayerId: base, editMask: false });
    const starts: number[] = [];
    const xf = await frames(async () => {
      for (let i = 0; i < 3; i++) {
        t0 = performance.now();
        const c = await startTransform(d);
        if (!c) throw new Error('transformeren startte niet');
        starts.push(performance.now() - t0);
        cancelTransform();
        await sleep(300);
      }
    });
    out.transformStart = { ms: stats(starts), frameMs: xf.frameMs };

    // samenvoegen op volle resolutie (zoals bij exporteren)
    t0 = performance.now();
    const px = await d.compositePixels();
    out.compositeFullMs = Math.round(performance.now() - t0);
    out.compositeBytes = px.byteLength;
    // zware filters op de volle foto
    start('zware filters');
    const heavy: Record<string, number> = {};
    for (const params of [
      { filter: 'unsharpMask', amount: 120, radius: 1.5, threshold: 0 },
      { filter: 'motionBlur', angle: 20, distance: 40 },
      { filter: 'radialBlur', amount: 10, method: 'zoom', quality: 'good', centerX: 0.5, centerY: 0.5 },
      { filter: 'surfaceBlur', radius: 5, threshold: 15 },
    ]) {
      t0 = performance.now();
      await applyFilter(d, params as any, params.filter);
      await d.gpu.device.queue.onSubmittedWorkDone();
      heavy[params.filter] = Math.round(performance.now() - t0);
      d.undo();
      await sleep(300);
    }
    out.heavyFiltersMs = heavy;
    start('klaar');
    out.ok = true;
  } catch (e: any) {
    out.ok = false;
    out.error = String(e?.stack ?? e);
  }
  await sleep(1000);
  out.longTasks = { n: longTasks.length, totalMs: longTasks.reduce((a, b) => a + b.ms, 0), worst: [...longTasks].sort((a, b) => b.ms - a.ms).slice(0, 15) };
  out.memory = (performance as any).memory ? { usedMB: Math.round((performance as any).memory.usedJSHeapSize / 1e6) } : null;
  out.phases = phases;
  window.yelu.benchDone(out);
}
