// Spelling van alle tekstlagen nakijken.
import { useEffect, useState } from 'react';
import { activeDoc, runTask, setUi, toast } from '../app/store';
import { find } from '../../core/document';
import { replaceText } from '../../core/textLayout';
import { checkSpelling, learnWord, suggestions, textLayers, type Mistake, type SpellLang } from '../doc/spell';
import { retext } from '../doc/textStyles';
import { Floating } from './SelectionDialogs';

const LAST = 'yelu.spelling';

export function SpellDialog() {
  const d = activeDoc();
  const [lang, setLang] = useState<SpellLang>(() => (localStorage.getItem(LAST) as SpellLang | null) ?? 'nl');
  const [list, setList] = useState<Mistake[] | null>(null);
  const [skip] = useState(() => new Set<string>());
  const [opts, setOpts] = useState<string[] | null>(null);
  const [word, setWord] = useState('');
  const [err, setErr] = useState('');
  const close = () => setUi({ dialog: null });
  const cur = list?.[0];
  const check = async (l = lang) => {
    if (!d) return;
    setErr('');
    try {
      const r = await checkSpelling(d.state.layers, l, skip);
      setList(r);
      // de laag met de fout meteen aanduiden
      if (r[0] && d.state.activeLayerId !== r[0].layerId) d.setUiState({ activeLayerId: r[0].layerId, editMask: false });
    } catch (e: any) {
      setErr(`De spelling nakijken is niet gelukt: ${e?.message ?? e}`);
    }
  };
  useEffect(() => {
    setList(null);
    void check(lang);
  }, [lang]);
  useEffect(() => {
    if (!cur) return;
    let live = true;
    setOpts(null);
    setWord('');
    suggestions(cur.word, lang).then((s) => {
      if (!live) return;
      setOpts(s);
      setWord(s[0] ?? cur.word);
    }, () => live && setOpts([]));
    return () => { live = false; };
  }, [cur?.layerId, cur?.start, cur?.word, lang]);
  if (!d) return null;
  const replace = async (all: boolean) => {
    if (!cur || !word.trim()) return;
    const hits = all ? list!.filter((m) => m.word === cur.word) : [cur];
    const change = new Map(textLayers(d.state.layers).filter((l) => hits.some((m) => m.layerId === l.id)).map((l) => {
      let info = l.text;
      for (const m of hits.filter((m) => m.layerId === l.id).sort((a, b) => b.start - a.start)) info = replaceText(info, m.start, m.start + m.word.length, word);
      return [l.id, info] as const;
    }));
    await runTask('Spelling verbeteren', () => retext(d, change, 'Spelling verbeteren'), false);
    await check();
  };
  const layer = cur && find(d.state.layers, cur.layerId)?.layer;
  const text = layer?.kind === 'pixel' ? (layer.text?.content ?? '') : '';
  return (
    <Floating title="Spelling" en="Check Spelling" onClose={close}>
      <div className="form spell">
        <label title="Language">
          Taal
          <select value={lang} onChange={(e) => { const l = e.target.value as SpellLang; localStorage.setItem(LAST, l); setLang(l); }}>
            <option value="nl">Nederlands</option>
            <option value="fr">Frans</option>
            <option value="en">Engels</option>
          </select>
        </label>
        {err ? <p className="hint warn">{err}</p> : !list ? <p className="hint">Het woordenboek wordt gelezen…</p> : !cur ? <p className="hint">{textLayers(d.state.layers).length ? 'Geen fouten gevonden.' : 'Er staat geen tekst in dit document.'}</p> : (
          <>
            <p className="spell-text">{text.slice(Math.max(0, cur.start - 40), cur.start)}<mark>{cur.word}</mark>{text.slice(cur.start + cur.word.length, cur.start + cur.word.length + 40)}</p>
            <label title="Change To">
              Vervangen door
              <input value={word} onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void replace(false); e.stopPropagation(); }} />
            </label>
            <div className="btn-row" aria-label="Voorstellen">
              {!opts ? <span className="hint">Voorstellen zoeken…</span> : opts.length ? opts.map((o) => <button key={o} type="button" className={o === word ? 'active' : ''} onClick={() => setWord(o)}>{o}</button>) : <span className="hint">Geen voorstellen.</span>}
            </div>
            <div className="btn-row">
              <button type="button" title="Ignore" onClick={() => setList(list.slice(1))}>Overslaan</button>
              <button type="button" title="Ignore All" onClick={() => { skip.add(cur.word); setList(list.filter((m) => m.word !== cur.word)); }}>Altijd overslaan</button>
              <button type="button" title="Add to dictionary" onClick={() => { learnWord(cur.word); toast(`"${cur.word}" staat nu in je eigen woordenlijst.`, 'info'); void check(); }}>Woord onthouden</button>
            </div>
            <p className="hint">{list.length === 1 ? 'Nog 1 woord.' : `Nog ${list.length} woorden.`} Alles gebeurt op je eigen computer.</p>
          </>
        )}
        <footer>
          <button type="button" onClick={close}>Sluiten</button>
          {cur && <button type="button" onClick={() => void replace(true)} title="Change All">Overal vervangen</button>}
          {cur && <button className="primary" type="button" onClick={() => void replace(false)} title="Change">Vervangen</button>}
        </footer>
      </div>
    </Floating>
  );
}
