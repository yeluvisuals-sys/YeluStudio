// Overvloeien op helderheid (Blend If): een laag alleen tonen waar zijzelf of het beeld eronder
// binnen een bereik valt. Elk bereik heeft twee gesplitste schuifjes, zodat de overgang zacht kan zijn.

/** [donker begin, donker eind, licht begin, licht eind], 0..1 en oplopend: 0 → 1 tussen de eerste twee, 1 → 0 tussen de laatste twee */
export type BlendRange = [number, number, number, number];
export type BlendIfChannel = 'gray' | 'r' | 'g' | 'b';
export const BLEND_IF_CHANNELS: { id: BlendIfChannel; nl: string; en: string }[] = [
  { id: 'gray', nl: 'Grijs', en: 'Gray' },
  { id: 'r', nl: 'Rood', en: 'Red' },
  { id: 'g', nl: 'Groen', en: 'Green' },
  { id: 'b', nl: 'Blauw', en: 'Blue' },
];
export type BlendIf = Partial<Record<BlendIfChannel, { self: BlendRange; under: BlendRange }>>;

export const FULL_RANGE: BlendRange = [0, 0, 1, 1];
export const isFullRange = (r: BlendRange) => r[0] <= 0 && r[1] <= 0 && r[2] >= 1 && r[3] >= 1;

/** Zonder kanalen die niets doen; undefined als er niets overblijft. */
export function cleanBlendIf(b: BlendIf | undefined): BlendIf | undefined {
  const out: BlendIf = {};
  for (const { id } of BLEND_IF_CHANNELS) {
    const c = b?.[id];
    if (c && !(isFullRange(c.self) && isFullRange(c.under))) out[id] = c;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Hoeveel van de laag overblijft bij waarde v (zelfde formule als in de shader). */
export function rangeAt(r: BlendRange, v: number): number {
  const x = v < 0 ? 0 : v > 1 ? 1 : v;
  if (x < r[0] || x > r[3]) return 0;
  const lo = x < r[1] ? (x - r[0]) / (r[1] - r[0]) : 1;
  const hi = x > r[2] ? (r[3] - x) / (r[3] - r[2]) : 1;
  return Math.min(lo, hi);
}

/** Een schuifje verzetten; de volgorde van de vier blijft kloppen. `split` = alleen deze helft. */
export function moveHandle(r: BlendRange, i: 0 | 1 | 2 | 3, v: number, split: boolean): BlendRange {
  const out = [...r] as BlendRange;
  const x = Math.min(1, Math.max(0, v));
  if (split) {
    out[i] = i === 0 ? Math.min(x, r[1]) : i === 1 ? Math.min(Math.max(x, r[0]), r[2]) : i === 2 ? Math.max(Math.min(x, r[3]), r[1]) : Math.max(x, r[2]);
    return out;
  }
  if (i < 2) out[0] = out[1] = Math.min(x, r[2]);
  else out[2] = out[3] = Math.max(x, r[1]);
  return out;
}

/** Als 32 getallen voor de shader: grijs, rood, groen, blauw, telkens deze laag en dan het beeld eronder. */
export function packBlendIf(b: BlendIf): Float32Array {
  const f = new Float32Array(32);
  BLEND_IF_CHANNELS.forEach(({ id }, i) => {
    f.set(b[id]?.self ?? FULL_RANGE, i * 8);
    f.set(b[id]?.under ?? FULL_RANGE, i * 8 + 4);
  });
  return f;
}
