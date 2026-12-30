// Woorden afbreken met de patronen van TeX (pakket "hyphen"). De patronen worden pas gelezen als ze nodig zijn.
import type { TextLang } from '../../core/document';

type Fn = (text: string, o: { hyphenChar: string; minWordLength: number }) => string;
const langs = new Map<TextLang, Fn>();
const cache = new Map<string, number[]>();

export async function loadHyphens(lang: TextLang | undefined) {
  if (!lang || langs.has(lang)) return;
  const m: any = lang === 'nl' ? await import('hyphen/nl') : lang === 'en' ? await import('hyphen/en') : lang === 'fr' ? await import('hyphen/fr') : await import('hyphen/de');
  langs.set(lang, (m.default ?? m).hyphenateSync);
}

/** Plaatsen in het woord waar een streepje mag komen; minstens twee letters ervoor en drie erna. */
export function hyphens(word: string, lang: TextLang): number[] {
  const id = lang + word, hit = cache.get(id);
  if (hit) return hit;
  const f = langs.get(lang);
  if (!f) return [];
  const out: number[] = [];
  let at = 0;
  for (const part of f(word, { hyphenChar: '\u00ad', minWordLength: 5 }).split('\u00ad').slice(0, -1)) {
    at += part.length;
    if (at >= 2 && word.length - at >= 3) out.push(at);
  }
  if (cache.size > 5000) cache.clear();
  cache.set(id, out);
  return out;
}
