// Spelling op de achtergrond: een woordenboek inlezen duurt even en mag het scherm niet ophouden.
import nspell from 'nspell';
import { wordOk } from '../../core/spelling';
import nlAff from '../../../node_modules/dictionary-nl/index.aff?url';
import nlDic from '../../../node_modules/dictionary-nl/index.dic?url';
import enAff from '../../../node_modules/dictionary-en/index.aff?url';
import enDic from '../../../node_modules/dictionary-en/index.dic?url';
import frAff from '../../../node_modules/dictionary-fr/index.aff?url';
import frDic from '../../../node_modules/dictionary-fr/index.dic?url';

const urls: Record<string, [string, string]> = { nl: [nlAff, nlDic], en: [enAff, enDic], fr: [frAff, frDic] };
const dicts = new Map<string, Promise<ReturnType<typeof nspell>>>();

function dict(lang: string) {
  let d = dicts.get(lang);
  if (!d) {
    d = Promise.all(urls[lang].map((u) => fetch(new URL(u, self.location.href)).then((r) => r.text()))).then(([aff, dic]) => nspell({ aff, dic }));
    d.catch(() => dicts.delete(lang));
    dicts.set(lang, d);
  }
  return d;
}

self.onmessage = async (e: MessageEvent<{ id: number; lang: string; words?: string[]; suggest?: string }>) => {
  const { id, lang, words, suggest } = e.data;
  try {
    const s = await dict(lang);
    const known = (w: string) => s.correct(w);
    self.postMessage({ id, result: words ? words.filter((w) => !wordOk(w, lang, known)) : s.suggest(suggest!).slice(0, 8) });
  } catch (err: any) {
    self.postMessage({ id, error: String(err?.message ?? err) });
  }
};
