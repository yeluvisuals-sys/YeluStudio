// Merktekens van een filter op de foto (vervagingsgalerie, belichting, lensflits): slepen, toevoegen en kiezen.
import { useRef } from 'react';
import { docToScreen } from '../../core/viewport';
import { MARKS, type Mark } from '../app/filtersMore';
import { useUi } from '../app/store';
import type { DocSession } from '../doc/session';

type Pt = [number, number];
const N = (m: Mark, k: string) => Number(m[k]);

export function FilterMarks({ doc, size, toDoc }: { doc: DocSession; size: [number, number]; toDoc: (e: { clientX: number; clientY: number }) => Pt }) {
  const fm = useUi((s) => s.filterMarks);
  useUi((s) => s.rev);
  const latest = useRef(fm);
  latest.current = fm;
  if (!fm || fm.docId !== doc.id) return null;
  const { width: W, height: H } = doc.state, S = Math.min(W, H);
  const at = (x: number, y: number) => docToScreen(doc.view, size[0], size[1], x * W, y * H);
  const rel = (e: { clientX: number; clientY: number }): Pt => {
    const [x, y] = toDoc(e);
    return [Math.max(0, Math.min(1, x / W)), Math.max(0, Math.min(1, y / H))];
  };
  const put = (i: number, m: Mark, done: boolean) => {
    const c = latest.current;
    if (!c) return;
    // meteen onthouden: bij een snelle sleep komt de volgende beweging voor het scherm bijgewerkt is
    latest.current = { ...c, items: c.items.map((o, k) => (k === i ? m : o)) };
    c.change(latest.current.items, i, done);
  };
  const dot = (key: string, p: Pt, i: number, title: string, move: (m: Mark, q: Pt, e: React.PointerEvent) => Mark, cls = '', extra: Partial<React.HTMLAttributes<HTMLDivElement>> = {}) => {
    const [x, y] = at(p[0], p[1]);
    return (
      <div
        key={key}
        data-mark={key}
        className={`filter-mark ${cls}${i === fm.sel ? ' on' : ''}`}
        title={title}
        style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}
        onPointerDown={(e) => {
          if (e.button) return;
          e.stopPropagation();
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          fm.change(fm.items, i, false);
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          e.stopPropagation();
          const m = latest.current?.items[i];
          if (m) put(i, move(m, rel(e), e), false);
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          const m = latest.current?.items[i];
          if (m) put(i, m, true);
        }}
        {...extra}
      />
    );
  };
  const oval = fm.kind === 'iris' || fm.kind === 'spin';
  /** punt op de ovaal in delen van de foto; u, v in −1..1 */
  const edge = (m: Mark, u: number, v: number): Pt => {
    const a = (N(m, 'angle') * Math.PI) / 180, x = u * N(m, 'radiusX') * S, y = v * N(m, 'radiusY') * S;
    return [N(m, 'x') + (x * Math.cos(a) - y * Math.sin(a)) / W, N(m, 'y') + (x * Math.sin(a) + y * Math.cos(a)) / H];
  };
  const reach = (m: Mark, q: Pt, k: 'radiusX' | 'radiusY') => {
    const a = (N(m, 'angle') * Math.PI) / 180, dx = (q[0] - N(m, 'x')) * W, dy = (q[1] - N(m, 'y')) * H;
    return Math.max(0.01, Math.min(2, Math.abs(k === 'radiusX' ? dx * Math.cos(a) + dy * Math.sin(a) : -dx * Math.sin(a) + dy * Math.cos(a)) / S));
  };
  const line = (pts: Pt[], close = false) => pts.map((p, k) => `${k ? 'L' : 'M'}${at(p[0], p[1]).join(' ')}`).join('') + (close ? 'Z' : '');
  const ring = (m: Mark, k: number) => line(Array.from({ length: 64 }, (_, j) => edge(m, Math.cos((j * Math.PI) / 32) * k, Math.sin((j * Math.PI) / 32) * k)), true);
  const move = (m: Mark, q: Pt): Mark => ({ ...m, x: q[0], y: q[1] });
  return (
    <div
      className={`filter-marks${fm.kind === 'point' ? ' through' : ''}`}
      title={fm.kind === 'point' ? undefined : 'Klik op een lege plek om er een toe te voegen'}
      onPointerDown={(e) => {
        if (e.button || e.target !== e.currentTarget || fm.kind === 'point') return;
        e.stopPropagation();
        const [x, y] = rel(e);
        fm.change([...fm.items, MARKS[fm.kind].fresh(x, y)], fm.items.length, true);
      }}
    >
      <svg width={size[0]} height={size[1]}>
        {fm.items.map((m, i) => {
          const d = oval ? [ring(m, 1), ...(fm.kind === 'iris' ? [ring(m, N(m, 'feather'))] : [])] : fm.kind === 'path' ? [line(m.points as Pt[])] : fm.kind === 'light' && m.kind === 'spot' ? [line([[N(m, 'x'), N(m, 'y')], [N(m, 'tx'), N(m, 'ty')]])] : [];
          return d.map((p, k) => <g key={`${i}.${k}`} className={i === fm.sel ? 'on' : ''}><path d={p} className="under" /><path d={p} strokeDasharray={k ? '4 4' : undefined} /></g>);
        })}
      </svg>
      {fm.items.flatMap((m, i) => {
        if (fm.kind === 'path') {
          const pts = m.points as Pt[];
          return [
            ...pts.map((p, k) => dot(`${i}.${k}`, p, i, 'Verslepen. Dubbelklikken: punt weghalen', (o, q) => ({ ...o, points: (o.points as Pt[]).map((r, j) => (j === k ? q : r)) }), k === pts.length - 1 ? 'end' : '', {
              onDoubleClick: (e) => {
                e.stopPropagation();
                if (pts.length > 2) put(i, { ...m, points: pts.filter((_, j) => j !== k) }, true);
              },
            })),
            // tussenpunten: slepen buigt de lijn
            ...pts.slice(1).map((p, k) => {
              const mid: Pt = [(p[0] + pts[k][0]) / 2, (p[1] + pts[k][1]) / 2];
              const [x, y] = at(mid[0], mid[1]);
              return <div key={`${i}+${k}`} className="filter-mark add" title="Klik: extra punt om de lijn te buigen" style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }} onPointerDown={(e) => { e.stopPropagation(); put(i, { ...m, points: [...pts.slice(0, k + 1), mid, ...pts.slice(k + 1)] }, true); }} />;
            }),
          ];
        }
        if (fm.kind === 'light' && m.kind === 'infinite') return [];
        const out = [dot(`${i}`, [N(m, 'x'), N(m, 'y')], i, 'Verslepen', move)];
        if (oval) {
          out.push(dot(`${i}x`, edge(m, 1, 0), i, 'Breedte en hoek', (o, q, e) => {
            const a = (Math.atan2((q[1] - N(o, 'y')) * H, (q[0] - N(o, 'x')) * W) * 180) / Math.PI;
            return e.shiftKey ? { ...o, radiusX: reach(o, q, 'radiusX') } : { ...o, angle: Math.round(a), radiusX: Math.max(0.01, Math.hypot((q[0] - N(o, 'x')) * W, (q[1] - N(o, 'y')) * H) / S) };
          }, 'small'));
          out.push(dot(`${i}y`, edge(m, 0, 1), i, 'Hoogte', (o, q) => ({ ...o, radiusY: reach(o, q, 'radiusY') }), 'small'));
        }
        if (fm.kind === 'light' && m.kind === 'spot') out.push(dot(`${i}t`, [N(m, 'tx'), N(m, 'ty')], i, 'Waar de lamp op schijnt', (o, q) => ({ ...o, tx: q[0], ty: q[1] }), 'small'));
        return out;
      })}
    </div>
  );
}
