// Navigator: de hele foto klein, met een kader om wat je ziet. Slepen verschuift, de schuif zoomt.
import { useEffect, useRef, useState } from 'react';
import { useActiveDoc, useUi } from '../app/store';
import { run, viewSize } from '../app/actions';
import { screenToDoc, zoomAt, MIN_ZOOM, MAX_ZOOM } from '../../core/viewport';
import { compile } from '../gpu/compositor';
import type { DocSession } from '../doc/session';

export function NavigatorPanel() {
  const doc = useActiveDoc();
  if (!doc) return <div className="panel-empty">Geen document geopend.</div>;
  return <Navigator key={doc.id} doc={doc} />;
}

function Navigator({ doc }: { doc: DocSession }) {
  useUi((s) => s.rev);
  const [img, setImg] = useState<ImageData | null>(null);
  const [, redraw] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<[number, number]>([0, 0]);
  // het beeld past altijd helemaal in het paneel, ook in een laag vak
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setRoom([e.contentRect.width, e.contentRect.height]));
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);

  useEffect(() => {
    let alive = true, timer = 0, seq = 0, tries = 0;
    let last: unknown = null;
    const job = async () => {
      const my = ++seq, st = doc.state;
      try {
        const r = await doc.compositor.thumbnail(st, compile(st, { fx: doc.fx }), 320, 'navigator');
        if (!alive || my !== seq) return;
        if (r) setImg(r);
        else if (++tries < 20) timer = window.setTimeout(job, 300);
      } catch (e) {
        console.warn('navigator', e);
      }
    };
    const look = () => {
      redraw((n) => n + 1);
      if (doc.state.layers === last) return;
      last = doc.state.layers;
      clearTimeout(timer);
      tries = 0;
      timer = window.setTimeout(job, 350);
    };
    look();
    const off = doc.subscribe(look);
    window.addEventListener('resize', look);
    return () => {
      alive = false;
      clearTimeout(timer);
      off();
      window.removeEventListener('resize', look);
    };
  }, [doc]);

  useEffect(() => {
    const c = canvas.current;
    if (c && img) c.getContext('2d')!.putImageData(img, 0, 0);
  }, [img]);

  const { width: W, height: H } = doc.state;
  const [vw, vh] = viewSize();
  const corners = [[0, 0], [vw, 0], [vw, vh], [0, vh]].map(([x, y]) => screenToDoc(doc.view, vw, vh, x, y));
  const k = Math.max(1e-6, Math.min(room[0] / W, room[1] / H));
  const go = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * W, y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) * H;
    doc.setView({ ...doc.view, cx: x, cy: y });
  };
  const zoom = (z: number) => doc.setView(zoomAt(doc.view, vw, vh, vw / 2, vh / 2, Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z))));
  const lo = Math.log2(MIN_ZOOM), hi = Math.log2(MAX_ZOOM);
  return (
    <div className="navigator">
      <div className="nav-box" ref={box}>
        <div
          className="nav-img"
          data-testid="navigator"
          title="Klik of sleep om naar een plek te gaan"
          style={{ width: W * k, height: H * k }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); go(e); }}
          onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && go(e)}
        >
          <canvas ref={canvas} width={img?.width ?? 1} height={img?.height ?? 1} />
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
            <polygon points={corners.map((c) => c.join(',')).join(' ')} vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      </div>
      <div className="nav-zoom">
        <button className="icon-btn" title="Uitzoomen (Zoom Out)" onClick={() => run('view.zoomOut')}>−</button>
        <input type="range" min={lo} max={hi} step={0.01} value={Math.log2(doc.view.zoom)} title="Zoom" aria-label="Zoom" onChange={(e) => zoom(2 ** Number(e.target.value))} />
        <button className="icon-btn" title="Inzoomen (Zoom In)" onClick={() => run('view.zoomIn')}>+</button>
        <button title="Passend in venster (Fit on Screen) — Ctrl+0" onClick={() => run('view.fit')}>Passend</button>
        <button title="Ware grootte (Actual Pixels) — Ctrl+1" onClick={() => run('view.actual')}>100 %</button>
        <span className="num">{(doc.view.zoom * 100).toFixed(doc.view.zoom < 0.1 ? 1 : 0)} %</span>
      </div>
    </div>
  );
}
