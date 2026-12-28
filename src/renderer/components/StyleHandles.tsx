// Handgrepen op de foto terwijl het venster Laagstijl open is: de lamp (richting en hoogte van het licht),
// het eindpunt van een schaduw of satijn, en het midden en de richting van een verloop of patroon.
import { useEffect, useRef, useState } from 'react';
import { find } from '../../core/document';
import { docToScreen } from '../../core/viewport';
import { useUi } from '../app/store';
import { layerBounds } from '../doc/layerOps';
import type { FxKey } from '../doc/layerStyles';
import type { DocSession } from '../doc/session';
import { aimFx, fxList, patchFx, turn, type AnyFx } from '../doc/styleLive';

type Pt = [number, number];
type Box = { x: number; y: number; w: number; h: number };
const rad = (a: number) => (a * Math.PI) / 180;
const LIT: FxKey[] = ['bevel', 'dropShadow', 'innerShadow'];

export function StyleHandles({ doc, size, toDoc }: { doc: DocSession; size: [number, number]; toDoc: (e: { clientX: number; clientY: number }) => Pt }) {
  const live = useUi((s) => s.styleLive);
  useUi((s) => s.rev);
  const [box, setBox] = useState<Box | null>(null);
  const [tip, setTip] = useState('');
  const grab = useRef<Pt>([0, 0]);
  const id = live?.docId === doc.id ? live.layerId : null;
  useEffect(() => {
    setBox(null);
    const l = id && find(doc.history.current.layers, id)?.layer;
    if (!l) return;
    let alive = true;
    void layerBounds(doc, l).catch(() => null).then((b) => alive && setBox(b ?? { x: 0, y: 0, w: doc.state.width, h: doc.state.height }));
    return () => void (alive = false);
  }, [id]);
  if (!live || !id || !box) return null;
  const { style, sel, change } = live;
  const c: Pt = [box.x + box.w / 2, box.y + box.h / 2];
  const scr = (p: Pt) => docToScreen(doc.view, size[0], size[1], p[0], p[1]);
  const sc = scr(c), zoom = doc.view.zoom;
  // de lamp loopt op een cirkel rond de laag, altijd groot genoeg om te grijpen
  const R = Math.min(Math.max(80, (Math.max(box.w, box.h) / 2) * zoom), Math.min(size[0], size[1]) * 0.42) / zoom;
  const parts: React.ReactNode[] = [], lines: React.ReactNode[] = [];
  const line = (key: string, a: Pt, b: Pt) => {
    const [p, q] = [scr(a), scr(b)], d = `M${p.join(' ')}L${q.join(' ')}`;
    lines.push(<g key={key}><path d={d} className="under" /><path d={d} /></g>);
  };
  const dot = (key: string, p: Pt, title: string, move: (q: Pt, e: React.PointerEvent) => string, cls = '') => {
    const [x, y] = scr(p);
    parts.push(
      <div
        key={key}
        data-handle={key}
        className={`filter-mark on ${cls}`}
        title={title}
        style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}
        onPointerDown={(e) => {
          if (e.button) return;
          e.stopPropagation();
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          const q = toDoc(e);
          grab.current = [q[0] - p[0], q[1] - p[1]];
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          e.stopPropagation();
          const q = toDoc(e);
          setTip(move([q[0] - grab.current[0], q[1] - grab.current[1]], e));
        }}
        onPointerUp={(e) => { e.stopPropagation(); setTip(''); }}
        onPointerCancel={() => setTip('')}
      />,
    );
  };
  const polar = (q: Pt, step: boolean) => {
    const dx = q[0] - c[0], dy = c[1] - q[1], a = (Math.atan2(dy, dx) * 180) / Math.PI;
    return { a: turn(step ? Math.round(a / 15) * 15 : a), d: Math.hypot(dx, dy) };
  };
  const on = (k: FxKey) => fxList(style, k).map((f, i) => ({ f, i })).filter((x) => x.f.enabled);
  /** de lamp van een effect met een lichtrichting */
  const lamp = (k: FxKey, i: number, f: AnyFx) => {
    const high = k === 'bevel', alt = high ? Number(f.altitude) : null, r = R * (alt === null ? 1 : Math.max(0, 1 - alt / 90)), a = Number(f.angle);
    const p: Pt = [c[0] + r * Math.cos(rad(a)), c[1] - r * Math.sin(rad(a))];
    line('lamp', c, p);
    dot('lamp', p, high ? 'Sleep het licht rond de laag; dichter bij het midden is hoger. Shift: per 15°' : 'Sleep het licht rond de laag. Shift: per 15°', (q, e) => {
      const v = polar(q, e.shiftKey), h = high ? Math.round(90 * (1 - Math.min(1, v.d / R))) : undefined;
      change((s) => aimFx(s, k, i, v.a, h));
      return `Licht ${v.a}°${h === undefined ? '' : `, hoogte ${h}°`}`;
    }, 'lamp-mark');
  };
  /** het eindpunt van een verschoven effect: tegenover het licht */
  const offset = (k: FxKey, i: number, f: AnyFx, name: string) => {
    const a = Number(f.angle), d = Number(f.distance), p: Pt = [c[0] - d * Math.cos(rad(a)), c[1] + d * Math.sin(rad(a))];
    line(`${k}${i}`, c, p);
    dot(`${k}${i}`, p, `${name}: sleep om te verplaatsen. Shift: per 15°`, (q, e) => {
      const v = polar(q, e.shiftKey), dist = Math.round(v.d), ang = dist ? turn(v.a + 180) : a;
      change((s) => patchFx(aimFx(s, k, i, ang), k, i, { distance: dist }));
      return `${name}: ${dist} px, ${ang}°`;
    });
  };
  const list = sel && fxList(style, sel.k), f = sel && list?.[sel.i];
  if (!sel) {
    // klein venster: één lamp voor alles wat het gedeelde licht volgt, en elke slagschaduw
    const lit = LIT.flatMap((k) => on(k).map((x) => ({ k, ...x }))), main = lit.find((x) => x.f.global && x.k === 'bevel') ?? lit.find((x) => x.k === 'bevel') ?? lit.find((x) => x.f.global) ?? lit[0];
    if (main) lamp(main.k, main.i, main.f);
    for (const { f: s, i } of on('dropShadow')) offset('dropShadow', i, s, i ? `Schaduw ${i + 1}` : 'Schaduw');
  } else if (f?.enabled) {
    const { k, i } = sel;
    if (k === 'bevel') lamp(k, i, f);
    else if (k === 'dropShadow' || k === 'innerShadow') { lamp(k, i, f); offset(k, i, f, 'Schaduw'); }
    else if (k === 'satin') offset(k, i, f, 'Satijn');
    else {
      const strokeKey = k === 'stroke' ? (f.fill === 'gradient' ? 'gradient' : f.fill === 'pattern' ? 'pattern' : null) : null;
      const g = (strokeKey ? f[strokeKey] : f) as Record<string, any>;
      const put = (p: Record<string, unknown>) => change((s) => patchFx(s, k, i, strokeKey ? { [strokeKey]: { ...(fxList(s, k)[i][strokeKey] as object), ...p } } : p));
      if ((k === 'gradientOverlay' || strokeKey === 'gradient') && g.shape !== 'burst') {
        const whole = g.align === false, W = whole ? doc.state.width : box.w, H = whole ? doc.state.height : box.h, o: Pt = whole ? [W / 2, H / 2] : c;
        const m: Pt = [o[0] + (g.x ?? 0) * W, o[1] + (g.y ?? 0) * H];
        const L = R * 0.8, a = Number(g.angle), tipAt: Pt = [m[0] + L * Math.cos(rad(a)), m[1] - L * Math.sin(rad(a))];
        line('verloop', m, tipAt);
        dot('verloop', m, 'Sleep het midden van het verloop', (q) => {
          put({ x: Math.round(((q[0] - o[0]) / W) * 1000) / 1000, y: Math.round(((q[1] - o[1]) / H) * 1000) / 1000 });
          return 'Midden van het verloop';
        });
        dot('verloophoek', tipAt, 'Draai het verloop. Shift: per 15°', (q, e) => {
          const r = (Math.atan2(m[1] - q[1], q[0] - m[0]) * 180) / Math.PI, v = turn(e.shiftKey ? Math.round(r / 15) * 15 : r);
          put({ angle: v });
          return `Hoek ${v}°`;
        }, 'small');
      } else if (k === 'patternOverlay' || strokeKey === 'pattern') {
        const p: Pt = [c[0] + (g.x ?? 0), c[1] + (g.y ?? 0)];
        dot('patroon', p, 'Sleep het patroon', (q) => {
          put({ x: Math.round(q[0] - c[0]), y: Math.round(q[1] - c[1]) });
          return `Patroon ${Math.round(q[0] - c[0])}, ${Math.round(q[1] - c[1])} px`;
        });
      }
    }
  }
  if (!parts.length) return null;
  return (
    <div className="filter-marks through style-handles">
      <svg width={size[0]} height={size[1]}>{lines}<circle cx={sc[0]} cy={sc[1]} r={3} className="center" /></svg>
      {parts}
      {tip && <output className="handle-tip" style={{ transform: `translate(${sc[0]}px, ${sc[1]}px) translate(-50%, 14px)` }}>{tip}</output>}
    </div>
  );
}
