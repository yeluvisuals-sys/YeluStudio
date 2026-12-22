// Grepen op een vormlaag terwijl een vormgereedschap actief is: maat, uiteinden, hoeken en insnijding.
import { useRef, useState } from 'react';
import type { ShapeInfo } from '../../core/document';
import { docToScreen } from '../../core/viewport';
import { runTask, useUi } from '../app/store';
import { SHAPE_TOOLS } from '../app/tools';
import type { DocSession } from '../doc/session';
import { shapeBox, shapePath, updateShapeLayer } from '../doc/shapeOps';

type Pt = [number, number];
interface Grip {
  id: string;
  p: Pt;
  title: string;
  round?: boolean;
  move: (s: ShapeInfo, q: Pt, shift: boolean) => ShapeInfo;
}

function gripsOf(s: ShapeInfo): Grip[] {
  if (s.kind === 'line')
    return (['a', 'b'] as const).map((k) => ({ id: k, p: s[k], title: 'Uiteinde verslepen. Shift: per 45°', move: (o, q, shift) => {
      const c = k === 'a' ? o.b : o.a;
      if (!shift) return { ...o, [k]: q };
      const len = Math.hypot(q[0] - c[0], q[1] - c[1]), a = Math.round(Math.atan2(q[1] - c[1], q[0] - c[0]) / (Math.PI / 4)) * (Math.PI / 4);
      return { ...o, [k]: [c[0] + Math.cos(a) * len, c[1] + Math.sin(a) * len] };
    } }));
  const { x, y, w, h } = shapeBox(s);
  const out: Grip[] = [];
  for (const [fx, fy] of [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]])
    out.push({
      id: `${fx},${fy}`, p: [x + fx * w, y + fy * h], title: 'Maat aanpassen zonder de hoeken te vervormen. Shift: verhouding behouden',
      move: (o, q, shift) => {
        const b = shapeBox(o);
        let x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
        if (fx === 0) x0 = Math.min(q[0], x1 - 1);
        if (fx === 1) x1 = Math.max(q[0], x0 + 1);
        if (fy === 0) y0 = Math.min(q[1], y1 - 1);
        if (fy === 1) y1 = Math.max(q[1], y0 + 1);
        if (shift && fx !== 0.5 && fy !== 0.5) {
          const k = Math.max((x1 - x0) / b.w, (y1 - y0) / b.h);
          if (fx) x1 = x0 + b.w * k; else x0 = x1 - b.w * k;
          if (fy) y1 = y0 + b.h * k; else y0 = y1 - b.h * k;
        }
        return { ...o, a: [x0, y0], b: [x1, y1] };
      },
    });
  if (s.kind === 'rect') {
    const lim = Math.min(w, h) / 2;
    const r = s.radii ?? [s.radius, s.radius, s.radius, s.radius];
    ([[0, 0], [1, 0], [1, 1], [0, 1]] as Pt[]).forEach(([cx, cy], i) => {
      const d = Math.max(Math.min(r[i], lim), lim * 0.18);
      out.push({
        id: `r${i}`, round: true, title: 'Hoeken afronden. Shift: alleen deze hoek', p: [x + (cx ? w - d : d), y + (cy ? h - d : d)],
        move: (o, q, shift) => {
          const v = Math.round(Math.max(0, Math.min(lim, (Math.abs(q[0] - (x + cx * w)) + Math.abs(q[1] - (y + cy * h))) / 2)));
          if (!shift && !o.radii) return { ...o, radius: v };
          const all = [...(o.radii ?? [o.radius, o.radius, o.radius, o.radius].map((n) => Math.min(n, lim)))] as [number, number, number, number];
          return { ...o, radii: shift ? (all.map((n, k) => (k === i ? v : n)) as typeof all) : [v, v, v, v] };
        },
      });
    });
  }
  if (s.kind === 'polygon' && s.star) {
    const n = Math.max(3, Math.round(s.sides)), a = -Math.PI / 2 + Math.PI / n, k = 1 - s.starDepth;
    out.push({
      id: 'star', round: true, title: 'Punten van de ster dieper of ondieper', p: [x + w / 2 + (Math.cos(a) * w * k) / 2, y + h / 2 + (Math.sin(a) * h * k) / 2],
      move: (o, q) => ({ ...o, starDepth: Math.max(0.05, Math.min(0.95, 1 - Math.hypot((q[0] - x - w / 2) / (w / 2), (q[1] - y - h / 2) / (h / 2)))) }),
    });
  }
  return out;
}

export function ShapeHandles({ doc, size, toDoc }: { doc: DocSession; size: [number, number]; toDoc: (e: { clientX: number; clientY: number }) => Pt }) {
  const tool = useUi((s) => s.tool);
  useUi((s) => s.rev);
  const [drag, setDrag] = useState<{ from: ShapeInfo; now: ShapeInfo; id: string } | null>(null);
  const cur = useRef(drag);
  cur.current = drag;
  const l = doc.activeLayer;
  if (!SHAPE_TOOLS[tool] || l?.kind !== 'pixel' || !l.shape || !l.visible || l.smart?.transform || l.locks?.position || l.locks?.all) return null;
  const s = drag?.now ?? l.shape;
  const at = (p: Pt) => docToScreen(doc.view, size[0], size[1], p[0], p[1]);
  const o = at([0, 0]), ex = at([1, 0]), ey = at([0, 1]);
  return (
    <>
      {drag && <ShapeGhost s={s} m={new DOMMatrix([ex[0] - o[0], ex[1] - o[1], ey[0] - o[0], ey[1] - o[1], o[0], o[1]])} size={size} />}
      {gripsOf(s).map((g) => {
        const [x, y] = at(g.p);
        return (
          <div
            key={g.id}
            className={`shape-grip${g.round ? ' round' : ''}`}
            title={g.title}
            data-grip={g.id}
            style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}
            onPointerDown={(e) => {
              if (e.button) return;
              e.stopPropagation();
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag({ from: l.shape!, now: l.shape!, id: g.id });
            }}
            onPointerMove={(e) => {
              const c = cur.current;
              if (!c || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              e.stopPropagation();
              const grip = gripsOf(c.from).find((q) => q.id === c.id)!;
              setDrag({ ...c, now: grip.move(c.from, toDoc(e), e.shiftKey) });
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              const c = cur.current;
              if (!c) return;
              if (c.now === c.from) return setDrag(null);
              void runTask('Vorm aanpassen', () => updateShapeLayer(doc, l.id, c.now), false).finally(() => setDrag(null));
            }}
            onPointerCancel={() => setDrag(null)}
          />
        );
      })}
    </>
  );
}

function ShapeGhost({ s, m, size }: { s: ShapeInfo; m: DOMMatrix; size: [number, number] }) {
  return (
    <canvas
      className="shape-ghost"
      width={size[0]}
      height={size[1]}
      ref={(c) => {
        const g = c?.getContext('2d');
        if (!g) return;
        g.clearRect(0, 0, size[0], size[1]);
        const p = shapePath(s, m);
        for (const [col, w] of [['#000', 3], ['#fff', 1]] as const) {
          g.strokeStyle = col;
          g.lineWidth = w;
          g.stroke(p);
        }
      }}
    />
  );
}
