// Een tweede open foto naast de foto waaraan je werkt, met dezelfde zoom en plek.
import { useEffect, useRef } from 'react';
import { fitView, zoomAt, type View } from '../../core/viewport';
import type { DocSession } from '../doc/session';
import { viewProgram } from '../app/proof';
import { setUi, ui, useUi } from '../app/store';

const READBACK = new URLSearchParams(location.search).has('readback');

/** Hetzelfde stuk van de foto, ook als de afmetingen verschillen. */
const mirrored = (from: DocSession, to: DocSession): View => ({ ...to.view, zoom: from.view.zoom, rotation: from.view.rotation, cx: (from.view.cx / from.state.width) * to.state.width, cy: (from.view.cy / from.state.height) * to.state.height });

export function CompareView({ doc, main }: { doc: DocSession; main: DocSession }) {
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const docs = useUi((s) => s.docs);
  const link = useUi((s) => s.compareLink);
  const draw = useRef(() => {});

  useEffect(() => {
    const gpu = ui().gpu, c = canvas.current!, h = host.current!;
    if (!gpu) return;
    let raf = 0, tex: GPUTexture | null = null, dead = false;
    const ctx = READBACK ? null : c.getContext('webgpu')!;
    if (ctx) {
      try {
        ctx.configure({ device: gpu.device, format: 'rgba16float', colorSpace: 'display-p3', toneMapping: { mode: 'standard' }, alphaMode: 'opaque' });
      } catch {
        ctx.configure({ device: gpu.device, format: navigator.gpu.getPreferredCanvasFormat(), colorSpace: 'display-p3', alphaMode: 'opaque' });
      }
    }
    const paint = () => {
      raf = 0;
      const w = h.clientWidth, hh = h.clientHeight, dpr = devicePixelRatio || 1;
      if (dead || doc.closed || w < 2 || hh < 2) return;
      const W = Math.round(w * dpr), H = Math.round(hh * dpr);
      if (c.width !== W || c.height !== H) Object.assign(c, { width: W, height: H });
      if (!doc.viewInitialized) {
        doc.view = fitView(doc.state.width, doc.state.height, w, hh, 0);
        doc.viewInitialized = true;
      }
      const t = { view: doc.view, width: w, height: hh, dpr };
      let full = true;
      if (ctx) full = doc.compositor.render(ctx.getCurrentTexture(), doc.state, viewProgram(doc), t, 'naast');
      else {
        if (!tex || tex.width !== W || tex.height !== H) {
          tex?.destroy();
          tex = gpu.device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
        }
        full = doc.compositor.render(tex, doc.state, viewProgram(doc), t, 'naast');
        void gpu.readTexture(tex, 4).then((b) => { if (!dead && c.width === W && c.height === H) c.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(b), W, H), 0, 0); });
      }
      if (!full) setTimeout(ask, 30);
    };
    const ask = () => { if (!raf && !dead) raf = requestAnimationFrame(paint); };
    draw.current = ask;
    const ro = new ResizeObserver(ask);
    ro.observe(h);
    const off = doc.subscribe(ask);
    ask();
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      off();
      tex?.destroy();
    };
  }, [doc]);

  // de foto waaraan je werkt bepaalt zoom en plek
  useEffect(() => {
    if (!link) return;
    let last: View | null = null;
    const follow = () => {
      if (main.view === last || !main.viewInitialized) return;
      last = main.view;
      doc.viewInitialized = true;
      doc.setView(mirrored(main, doc));
    };
    follow();
    const off = main.subscribe(follow);
    return () => void off();
  }, [doc, main, link]);

  const put = (v: View) => {
    doc.setView(v);
    if (link) main.setView(mirrored(doc, main));
  };
  const grab = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);
  useEffect(() => {
    const h = host.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = h.getBoundingClientRect();
      put(zoomAt(doc.view, r.width, r.height, e.clientX - r.left, e.clientY - r.top, doc.view.zoom * Math.exp(-e.deltaY * 0.0015)));
    };
    h.addEventListener('wheel', wheel, { passive: false });
    return () => h.removeEventListener('wheel', wheel);
  }, [doc, main, link]);

  return (
    <div className="compare-view">
      <header>
        <select aria-label="Foto ernaast" value={doc.id} onChange={(e) => setUi({ compare: e.target.value })}>
          {docs.filter((d) => d !== main).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
        </select>
        <label className="adj-check" title="Match Zoom and Location"><input type="checkbox" checked={link} onChange={(e) => setUi({ compareLink: e.target.checked })} /> Zelfde zoom en plek</label>
        <button className="flat" title="Foto ernaast weghalen (Consolidate All to Tabs)" aria-label="Foto ernaast weghalen" onClick={() => setUi({ compare: null })}>✕</button>
      </header>
      <div
        ref={host} className="compare-host" title="Klik om aan deze foto te werken, sleep om te verschuiven"
        onPointerDown={(e) => { grab.current = { x: e.clientX, y: e.clientY, view: doc.view, moved: false }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => {
          const g = grab.current;
          if (!g) return;
          const dx = e.clientX - g.x, dy = e.clientY - g.y;
          if (!g.moved && Math.hypot(dx, dy) < 4) return;
          g.moved = true;
          const c = Math.cos(-g.view.rotation), s = Math.sin(-g.view.rotation);
          put({ ...g.view, cx: g.view.cx - (dx * c - dy * s) / g.view.zoom, cy: g.view.cy - (dx * s + dy * c) / g.view.zoom });
        }}
        onPointerUp={() => {
          const g = grab.current;
          grab.current = null;
          if (g && !g.moved) setUi({ activeId: doc.id, compare: main.id });
        }}
      >
        <canvas ref={canvas} />
      </div>
    </div>
  );
}
