// Spelling: woorden uit een tekst halen, en samenstellingen nakijken die niet in het woordenboek staan.

export interface WordAt {
  word: string;
  start: number;
}

/** Woorden met hun plaats; getallen, webadressen en e-mailadressen niet. */
export function wordsOf(text: string): WordAt[] {
  const skip = [...text.matchAll(/\S*(?:@|:\/\/|www\.|\w\.\w{2,}\/)\S*|\b[\w-]+\.(?:be|nl|com|eu|net|org)\b/gi)].map((m) => [m.index, m.index + m[0].length]);
  return [...text.matchAll(/\p{L}[\p{L}\p{M}]*(?:['’-]\p{L}[\p{L}\p{M}]*)*/gu)]
    .filter((m) => m[0].length > 1 && !/\d/.test(text[m.index - 1] ?? '') && !/\d/.test(text[m.index + m[0].length] ?? '') && !skip.some(([a, b]) => m.index >= a && m.index < b))
    .map((m) => ({ word: m[0], start: m.index }));
}

/** Of een woord goed is; `lang` nl en de schrijven samenstellingen aan elkaar. */
export function wordOk(word: string, lang: string, known: (w: string) => boolean): boolean {
  const w = word.replace(/’/g, "'");
  const ok = (x: string) => known(x) || known(x.toLowerCase());
  if (ok(w)) return true;
  // hele woorden in hoofdletters: ook als gewoon of als naam bekijken
  if (w === w.toUpperCase() && ok(w[0] + w.slice(1).toLowerCase())) return true;
  if (w.includes('-') && w.split('-').every((p) => p.length < 2 || wordOk(p, lang, known))) return true;
  if (lang === 'fr' && /^\p{L}{1,2}'/u.test(w) && ok(w.slice(w.indexOf("'") + 1))) return true;
  if (lang === 'nl') return compound(w.toLowerCase(), known, 0);
  return false;
}

/** Nederlandse samenstelling: bekende delen van minstens vier letters, eventueel met een tussenletter. */
function compound(w: string, known: (w: string) => boolean, depth: number): boolean {
  if (w.length < 8 || depth > 2 || !/^\p{L}+$/u.test(w)) return false;
  for (let k = w.length - 4; k >= 4; k--) {
    const tail = w.slice(k);
    if (!known(tail)) continue;
    const head = w.slice(0, k);
    if (known(head) || (head.length > 4 && head.endsWith('s') && known(head.slice(0, -1))) || compound(head, known, depth + 1)) return true;
  }
  return false;
}
