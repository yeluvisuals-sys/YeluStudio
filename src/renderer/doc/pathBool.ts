// Vormen samenvoegen, aftrekken en doorsnijden (Paper.js), en SVG-paden omzetten naar ankerpunten.
import type { SubPath, Vec } from '../../core/path';

type PaperScope = typeof import('paper');
let paper: PaperScope | null = null;

export async function loadPaper() {
  if (paper) return;
  const m: any = await import('paper/dist/paper-core');
  paper = (m.default ?? m) as PaperScope;
  paper.setup(new paper.Size(1, 1));
}

export type BoolOp = 'unite' | 'subtract' | 'intersect' | 'exclude';
export interface Region {
  subs: SubPath[];
  rule: 'nonzero' | 'evenodd';
}

function toPaper(r: Region) {
  const p = paper!;
  const c = new p.CompoundPath({ insert: false } as any);
  for (const sp of r.subs) {
    const path = new p.Path({ insert: false } as any);
    for (const a of sp.anchors) path.add(new p.Segment(new p.Point(a.p[0], a.p[1]), new p.Point(a.i[0] - a.p[0], a.i[1] - a.p[1]), new p.Point(a.o[0] - a.p[0], a.o[1] - a.p[1])));
    path.closed = true;
    c.addChild(path);
  }
  c.fillRule = r.rule;
  return c;
}

function fromPaper(item: any): SubPath[] {
  const paths: any[] = item.children?.length ? item.children : [item];
  return paths.filter((p) => p.segments?.length > 1).map((p) => ({
    closed: true,
    anchors: p.segments.map((s: any) => {
      const q: Vec = [s.point.x, s.point.y];
      return { p: q, i: [q[0] + s.handleIn.x, q[1] + s.handleIn.y] as Vec, o: [q[0] + s.handleOut.x, q[1] + s.handleOut.y] as Vec };
    }),
  }));
}

/** De bewerking van links naar rechts; de eerste is de onderste vorm. */
export function combine(op: BoolOp, regions: Region[]): SubPath[] {
  let cur: any = toPaper(regions[0]);
  if (regions.length === 1) cur = cur.unite(undefined as any, { insert: false });
  for (const r of regions.slice(1)) cur = cur[op](toPaper(r), { insert: false });
  return fromPaper(cur);
}

export function svgSubs(d: string): SubPath[] {
  return fromPaper(new paper!.CompoundPath({ pathData: d, insert: false } as any));
}
