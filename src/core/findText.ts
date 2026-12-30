export interface FindOptions {
  /** verschil tussen hoofdletters en kleine letters */
  match: boolean;
  whole: boolean;
}
const LETTER = /[\p{L}\p{N}_]/u;

/** Beginplaatsen van `what` in `text`, zonder overlappingen. */
export function findAll(text: string, what: string, o: FindOptions): number[] {
  if (!what) return [];
  // alleen vergelijken zonder hoofdletters als de lengte gelijk blijft (anders kloppen de plaatsen niet)
  const low = (s: string) => (o.match ? s : [...s].map((c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join(''));
  const hay = low(text), needle = low(what), out: number[] = [];
  for (let i = hay.indexOf(needle); i >= 0;) {
    const end = i + needle.length;
    const hit = !o.whole || !((i > 0 && LETTER.test(text[i - 1])) || (end < text.length && LETTER.test(text[end])));
    if (hit) out.push(i);
    i = hay.indexOf(needle, hit ? end : i + 1);
  }
  return out;
}
