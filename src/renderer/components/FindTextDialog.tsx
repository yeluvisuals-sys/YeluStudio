// Zoeken en vervangen in alle tekstlagen.
import { useState } from 'react';
import { findAll } from '../../core/findText';
import { replaceText } from '../../core/textLayout';
import { activeDoc, runTask, setUi, toast, useUi } from '../app/store';
import { textLayers } from '../doc/spell';
import { retext } from '../doc/textStyles';
import { Floating } from './SelectionDialogs';

export function FindTextDialog() {
  const d = activeDoc();
  useUi((s) => s.rev);
  const [what, setWhat] = useState('');
  const [by, setBy] = useState('');
  const [match, setMatch] = useState(false);
  const [whole, setWhole] = useState(false);
  const [one, setOne] = useState(false);
  const [at, setAt] = useState(0);
  const close = () => setUi({ dialog: null });
  if (!d) return null;
  const layers = textLayers(d.state.layers).filter((l) => !one || l.id === d.state.activeLayerId);
  const hits = layers.flatMap((l) => findAll(l.text.content, what, { match, whole }).map((start) => ({ l, start })));
  const i = hits.length ? at % hits.length : 0, cur = hits[i];
  const show = (n: number) => {
    if (!hits.length) return;
    const k = ((n % hits.length) + hits.length) % hits.length;
    setAt(k);
    if (d.state.activeLayerId !== hits[k].l.id) d.setUiState({ activeLayerId: hits[k].l.id, editMask: false });
  };
  const replace = async (all: boolean) => {
    const list = all ? hits : cur ? [cur] : [];
    if (!list.length) return;
    const change = new Map(layers.filter((l) => list.some((h) => h.l.id === l.id)).map((l) => {
      let info = l.text;
      // van achter naar voor, dan blijven de plaatsen kloppen
      for (const h of list.filter((h) => h.l.id === l.id).reverse()) info = replaceText(info, h.start, h.start + what.length, by);
      return [l.id, info] as const;
    }));
    await runTask('Tekst vervangen', () => retext(d, change, 'Tekst vervangen'), false);
    if (all) toast(`${list.length} keer vervangen in ${change.size} ${change.size === 1 ? 'laag' : 'lagen'}.`);
  };
  const t = cur?.l.text.content ?? '';
  return (
    <Floating title="Zoeken en vervangen" en="Find and Replace Text" onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); show(i + 1); }}>
        <label title="Find What">Zoeken<input type="text" autoFocus value={what} onChange={(e) => { setWhat(e.target.value); setAt(0); }} /></label>
        <label title="Change To">Vervangen door<input type="text" value={by} onChange={(e) => setBy(e.target.value)} /></label>
        <label className="check" title="Case Sensitive"><input type="checkbox" checked={match} onChange={(e) => setMatch(e.target.checked)} /> Verschil tussen hoofdletters en kleine letters</label>
        <label className="check" title="Whole Word Only"><input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} /> Alleen hele woorden</label>
        <label className="check" title="Uit = alle tekstlagen (Search All Layers)"><input type="checkbox" checked={one} onChange={(e) => setOne(e.target.checked)} /> Alleen in de gekozen laag</label>
        <p className="hint">{!what ? 'Typ wat je zoekt.' : !cur ? 'Niet gevonden.' : <>{i + 1} van {hits.length}, in “{cur.l.name}”: …{t.slice(Math.max(0, cur.start - 15), cur.start)}<b>{t.slice(cur.start, cur.start + what.length)}</b>{t.slice(cur.start + what.length, cur.start + what.length + 15)}…</>}</p>
        <footer>
          <button type="submit" disabled={!cur} title="Find Next">Volgende</button>
          <button type="button" disabled={!cur} title="Change" onClick={() => void replace(false)}>Vervangen</button>
          <button type="button" className="primary" disabled={!cur} title="Change All" onClick={() => void replace(true)}>Alles vervangen</button>
        </footer>
      </form>
    </Floating>
  );
}
