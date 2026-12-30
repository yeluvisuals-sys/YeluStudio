// Trefwoorden voorstellen: uit de scores van het beeldmodel de woorden die echt bij de foto passen.
export type TagScore = [word: string, group: string, score: number];

/** Genoeg overeenkomst (gemeten: passende woorden 0,06 tot 0,13), en niet veel minder dan het beste woord. */
export function pickTags(words: TagScore[], max = 8): string[] {
  const best = words[0]?.[2] ?? 0;
  return words.filter((w) => w[2] >= Math.max(0.055, best * 0.55)).slice(0, max).map((w) => w[0]);
}
