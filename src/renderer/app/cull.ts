// Selectiehulp (culling): reeksen van bijna-gelijke foto's vinden en per foto zeggen wat er mis is.
// Puur rekenwerk op de metingen van de beeldmotor (scherpte, belichting, vingerafdruk).
import type { CullInfo } from '../../shared/api';

export type CullIssue = 'blur' | 'softer' | 'over' | 'under';
export interface CullResult {
  group: number;
  /** plaats in de reeks (1-gebaseerd) en grootte van de reeks */
  pos: number;
  size: number;
  best: boolean;
  issues: CullIssue[];
}

export const ISSUE_NL: Record<CullIssue, string> = { blur: 'Onscherp', softer: 'Minder scherp dan de rest van de reeks', over: 'Overbelicht', under: 'Onderbelicht' };
/** onder deze scherpte is een foto duidelijk onscherp (gemeten: scherp 28 tot 47, licht vaag 3,5 tot 5,6) */
export const BLUR_LIMIT = 8;

export function hamming(a: string, b: string) {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b), n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}
const secs = (d: string | null) => (d ? Date.parse(d + 'Z') / 1000 : NaN);

/** Groepeert op volgorde: een foto hoort bij de vorige reeks als ze erop lijkt en kort erna genomen is. */
export function groupSimilar(list: { path: string; info: CullInfo }[], maxBits = 10, maxSeconds = 60): string[][] {
  const groups: string[][] = [];
  let prev: { info: CullInfo } | null = null;
  for (const it of list) {
    const dt = prev ? Math.abs(secs(it.info.date) - secs(prev.info.date)) : NaN;
    const near = prev && hamming(it.info.hash, prev.info.hash) <= maxBits && !(dt > maxSeconds);
    if (near) groups[groups.length - 1].push(it.path);
    else groups.push([it.path]);
    prev = it;
  }
  return groups;
}

export function issuesOf(i: CullInfo): CullIssue[] {
  const out: CullIssue[] = [];
  if (i.sharp < BLUR_LIMIT) out.push('blur');
  if (i.hi > 0.08) out.push('over');
  if (i.mean < 0.08 && i.lo > 0.3) out.push('under');
  return out;
}

/** Per foto: reeks, beste van de reeks en problemen. */
export function analyzeCull(list: { path: string; info: CullInfo }[]): Map<string, CullResult> {
  const info = new Map(list.map((x) => [x.path, x.info]));
  const out = new Map<string, CullResult>();
  groupSimilar(list).forEach((g, gi) => {
    const score = (p: string) => info.get(p)!.sharp * (issuesOf(info.get(p)!).some((x) => x === 'over' || x === 'under') ? 0.5 : 1);
    const best = g.reduce((a, b) => (score(b) > score(a) ? b : a));
    const top = Math.max(...g.map((p) => info.get(p)!.sharp));
    g.forEach((p, i) => {
      const inf = info.get(p)!;
      const issues = issuesOf(inf);
      if (g.length > 1 && p !== best && !issues.includes('blur') && inf.sharp < top * 0.6) issues.push('softer');
      out.set(p, { group: gi, pos: i + 1, size: g.length, best: g.length > 1 ? p === best : !issues.length, issues });
    });
  });
  return out;
}

/** Voorstel: beste van elke reeks kiezen, foto's met problemen afwijzen. Alleen foto's zonder vlag. */
export function proposal(res: Map<string, CullResult>): { pick: string[]; reject: string[] } {
  const pick: string[] = [], reject: string[] = [];
  for (const [p, r] of res) {
    if (r.issues.length) reject.push(p);
    else if (r.best && r.size > 1) pick.push(p);
  }
  return { pick, reject };
}
