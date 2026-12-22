// Spelling nakijken van alle tekstlagen. Alles gebeurt op deze computer.
import type { Layer, PixelLayer, TextInfo } from '../../core/document';
import { wordsOf } from '../../core/spelling';

export type SpellLang = 'nl' | 'en' | 'fr';
export interface Mistake {
  layerId: string;
  layer: string;
  word: string;
  start: number;
}

let worker: Worker | null = null;
let n = 0;
const wait = new Map<number, { ok: (r: string[]) => void; no: (e: Error) => void }>();

function ask(msg: { lang: SpellLang; words?: string[]; suggest?: string }): Promise<string[]> {
  if (!worker) {
    worker = new Worker(new URL('./spell.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const w = wait.get(e.data.id);
      wait.delete(e.data.id);
      if (e.data.error) w?.no(new Error(e.data.error));
      else w?.ok(e.data.result);
    };
    worker.onerror = (e) => {
      for (const w of wait.values()) w.no(new Error(e.message || 'De spellingcontrole kon niet starten.'));
      wait.clear();
      worker = null;
    };
  }
  return new Promise((ok, no) => {
    const id = ++n;
    wait.set(id, { ok, no });
    worker!.postMessage({ ...msg, id });
  });
}

const OWN = 'yelu.eigenWoorden';
export const ownWords = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(OWN) ?? '[]');
  } catch {
    return [];
  }
};
export const learnWord = (w: string) => localStorage.setItem(OWN, JSON.stringify([...new Set([...ownWords(), w.toLowerCase()])].sort()));

export function textLayers(ls: Layer[]): (PixelLayer & { text: TextInfo })[] {
  return ls.flatMap((l) => (l.kind === 'group' ? textLayers(l.children) : l.kind === 'pixel' && l.text ? [l as PixelLayer & { text: TextInfo }] : []));
}

export async function checkSpelling(layers: Layer[], lang: SpellLang, ignore: Set<string>): Promise<Mistake[]> {
  const own = new Set(ownWords());
  const all = textLayers(layers).flatMap((l) => wordsOf(l.text.content).map((w) => ({ ...w, layerId: l.id, layer: l.name })));
  const bad = new Set(await ask({ lang, words: [...new Set(all.map((w) => w.word))] }));
  return all.filter((w) => bad.has(w.word) && !own.has(w.word.toLowerCase()) && !ignore.has(w.word));
}

export const suggestions = (word: string, lang: SpellLang) => ask({ lang, suggest: word });
