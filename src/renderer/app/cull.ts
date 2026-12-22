// Selectiehulp (culling): reeksen van bijna-gelijke foto's vinden en per foto zeggen wat er mis is.
// Puur rekenwerk op de metingen van de beeldmotor (scherpte, belichting, vingerafdruk).
import type { CullInfo } from '../../shared/api';

export type CullIssue = 'blur' | 'eyes' | 'softer' | 'over' | 'under';
export interface CullResult {
  group: number;
  /** plaats in de reeks (1-gebaseerd) en grootte van de reeks */
  pos: number;
  size: number;
  best: boolean;
  issues: CullIssue[];
}

export const ISSUE_NL: Record<CullIssue, string> = { blur: 'Onscherp', eyes: 'Ogen dicht (iemand knippert of kijkt omlaag)', softer: 'Minder scherp dan de rest van de reeks', over: 'Overbelicht', under: 'Onderbelicht' };
/** onder deze scherpte is een foto duidelijk onscherp (gemeten: scherp 28 tot 47, licht vaag 3,5 tot 5,6) */
export const BLUR_LIMIT = 8;

/** vanaf hier telt een oog als dicht (gemeten: open ogen 0,05 tot 0,3) */
export const BLINK_LIMIT = 0.4;
/** Gezichten die meetellen: niet de kleine figuranten op de achtergrond. */
export function mainFaces(i: CullInfo) {
  const f = i.faces ?? [];
  const big = Math.max(0, ...f.map((x) => x.size));
  return f.filter((x) => x.size >= 0.02 && x.size >= big * 0.4);
}
/** Uitdrukking van de foto, 0..1: iedereen de ogen open telt het zwaarst, daarna een glimlach. */
export function expression(i: CullInfo) {
  const f = mainFaces(i);
  if (!f.length) return null;
  const open = f.filter((x) => x.blink < BLINK_LIMIT).length / f.length;
  return open * 0.7 + (f.reduce((s, x) => s + x.smile, 0) / f.length) * 0.3;
}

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
  if (mainFaces(i).some((f) => f.blink >= BLINK_LIMIT)) out.push('eyes');
  if (i.hi > 0.08) out.push('over');
  if (i.mean < 0.08 && i.lo > 0.3) out.push('under');
  return out;
}

/** Per foto: reeks, beste van de reeks en problemen. */
export function analyzeCull(list: { path: string; info: CullInfo }[]): Map<string, CullResult> {
  const info = new Map(list.map((x) => [x.path, x.info]));
  const out = new Map<string, CullResult>();
  groupSimilar(list).forEach((g, gi) => {
    const top0 = Math.max(...g.map((p) => info.get(p)!.sharp), 1e-6);
    // scherpte telt tot ze duidelijk lager ligt dan de scherpste; daarbinnen beslist de uitdrukking
    const score = (p: string) => {
      const i = info.get(p)!, iss = issuesOf(i), e = expression(i);
      const s = i.sharp / top0;
      return (e === null ? s : Math.min(s, 0.75) + 0.05 * s + e) * (iss.includes('blur') ? 0.3 : 1) * (iss.includes('over') || iss.includes('under') ? 0.5 : 1);
    };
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
