// Tekst in het eigenschappenpaneel: teken, alinea, letterfuncties, buigen en stijlen.
import { useEffect, useState } from 'react';
import type { TextInfo, TextLang, TextPreset } from '../../core/document';
import { WARP_STYLES, type WarpStyle } from '../../core/warps';
import { featureName, featureOn, FEATURE_NAMES, isChoice, setFeature } from '../../core/textFeatures';
import { run } from '../app/actions';
import { runTask } from '../app/store';
import { useText } from '../components/useText';
import { fontFeatures } from '../doc/outlines';
import { addPreset, presetPatch, redefinePreset, removePreset, styleOf } from '../doc/textStyles';
import { LazySlider } from './NumSlider';

/** Knop die aan of uit staat. */
function Tog({ on, title, onClick, children }: { on: boolean; title: string; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" className={on ? 'active' : ''} aria-pressed={on} title={title} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>{children}</button>;
}

export function TextProps() {
  const { te, doc, layer, part, cur, set } = useText();
  const [feats, setFeats] = useState<string[] | null>(null);
  const [name, setName] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setFeats(null);
    fontFeatures(cur).then((f) => live && setFeats([...f].filter(isChoice).sort((a, b) => Number(b in FEATURE_NAMES) - Number(a in FEATURE_NAMES) || a.localeCompare(b))), () => live && setFeats([]));
    return () => { live = false; };
  }, [open, cur.font, cur.bold, cur.italic]);
  if (!doc || (!te && !layer)) return null;
  const size = cur.size, flat = !cur.vertical && !cur.path;
  const num = (label: string, en: string, k: 'shift' | 'before' | 'after' | 'indent' | 'indentL' | 'indentR', min: number, max: number) => (
    <LazySlider label={label} en={en} min={Math.round(min)} max={Math.round(max)} def={0} unit="px" value={cur[k] ?? 0} onChange={(v) => set({ [k]: v || undefined })} />
  );
  const warp = cur.warp;
  const presets = doc.state.textStyles ?? [];
  const list = (kind: TextPreset['kind'], label: string, en: string, id: string | undefined) => {
    const mine = presets.filter((p) => p.kind === kind), on = mine.find((p) => p.id === id);
    const make = () => {
      const p: TextPreset = { id: crypto.randomUUID(), name: name.trim() || `${label} ${mine.length + 1}`, kind, style: styleOf(kind, cur) };
      addPreset(doc, p);
      setName('');
      set(presetPatch(p), label);
    };
    return (
      <>
        <dt title={en}>{label}</dt>
        <dd className="style-row">
          <select
            aria-label={label}
            value={on?.id ?? ''}
            onChange={(e) => {
              const p = mine.find((x) => x.id === e.target.value);
              set(p ? presetPatch(p) : kind === 'char' ? { cs: undefined } : { ps: undefined }, label);
            }}
          >
            <option value="">Geen</option>
            {mine.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button title="Nieuwe stijl uit deze opmaak (New Style)" onClick={make}>+</button>
          <button disabled={!on || !!te} title="Stijl bijwerken met deze opmaak: alle teksten met deze stijl veranderen mee (Redefine Style)" onClick={() => on && runTask('Tekststijl wijzigen', () => redefinePreset(doc, { ...on, style: styleOf(kind, cur) }))}>⟳</button>
          <button disabled={!on} title="Stijl verwijderen; de tekst houdt haar uiterlijk (Delete Style)" onClick={() => on && removePreset(doc, on.id)}>✕</button>
        </dd>
      </>
    );
  };
  return (
    <>
      <section className="text-props">
        <h3 title="Character">Teken{part ? ' (selectie)' : ''}</h3>
        <div className="btn-row">
          <Tog on={cur.caps === 'all'} title="Hoofdletters (All Caps)" onClick={() => set({ caps: cur.caps === 'all' ? undefined : 'all' })}>TT</Tog>
          <Tog on={cur.caps === 'small'} title="Kleine kapitalen (Small Caps)" onClick={() => set({ caps: cur.caps === 'small' ? undefined : 'small' })}>T<small>T</small></Tog>
          <Tog on={cur.pos === 'super'} title="Superscript" onClick={() => set({ pos: cur.pos === 'super' ? undefined : 'super' })}>x²</Tog>
          <Tog on={cur.pos === 'sub'} title="Subscript" onClick={() => set({ pos: cur.pos === 'sub' ? undefined : 'sub' })}>x₂</Tog>
          <Tog on={!!cur.underline} title="Onderstrepen (Underline)" onClick={() => set({ underline: !cur.underline })}><u>U</u></Tog>
          <Tog on={!!cur.strike} title="Doorhalen (Strikethrough)" onClick={() => set({ strike: !cur.strike })}><s>S</s></Tog>
        </div>
        <LazySlider label="Letterbreedte" en="Horizontal Scale" min={25} max={300} def={100} unit="%" value={cur.hs ?? 100} onChange={(v) => set({ hs: v === 100 ? undefined : v })} />
        {num('Hoger of lager', 'Baseline Shift', 'shift', -size, size)}
        <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary title="OpenType">Letterfuncties</summary>
          {!feats ? <p className="hint">Lettertype wordt gelezen…</p> : feats.length ? (
            <div className="feat-list">
              {feats.map((t) => (
                <label key={t} className="check" title={FEATURE_NAMES[t]?.[1] ?? (t.startsWith('ss') ? 'Stylistic Set' : 'Character Variant')}>
                  <input type="checkbox" checked={featureOn(cur.feat, t)} onChange={(e) => set({ feat: setFeature(cur.feat, t, e.target.checked) })} /> {featureName(t)}
                </label>
              ))}
            </div>
          ) : <p className="hint">Dit lettertype heeft geen extra letterfuncties, of is niet als bestand te lezen.</p>}
        </details>
      </section>
      {flat && (
        <section>
          <h3 title="Paragraph">Alinea</h3>
          <div className="btn-row">
            {([['left', 'Links', 'Left Align Text'], ['center', 'Midden', 'Center Text'], ['right', 'Rechts', 'Right Align Text']] as const).map(([a, nl, en]) => (
              <Tog key={a} on={cur.align === a} title={`${nl} uitlijnen (${en})`} onClick={() => set({ align: a })}>{nl}</Tog>
            ))}
            {!!cur.box && <Tog on={cur.align === 'justify'} title="Uitvullen, laatste regel links (Justify Last Left)" onClick={() => set({ align: 'justify' })}>Uitvullen</Tog>}
            {!!cur.box && <Tog on={cur.align === 'justifyAll'} title="Alle regels uitvullen (Justify All)" onClick={() => set({ align: 'justifyAll' })}>Alles vol</Tog>}
          </div>
          {cur.box ? (
            <>
              <dl>
                <dt title="Hyphenate">Afbreken</dt>
                <dd>
                  <select aria-label="Woorden afbreken" value={cur.hyphen ?? ''} onChange={(e) => set({ hyphen: (e.target.value || undefined) as TextLang | undefined })}>
                    <option value="">Nee</option>
                    <option value="nl">Nederlands</option>
                    <option value="fr">Frans</option>
                    <option value="en">Engels</option>
                    <option value="de">Duits</option>
                  </select>
                </dd>
              </dl>
              {num('Eerste regel', 'Indent First Line', 'indent', 0, cur.box / 2)}
              {num('Marge links', 'Indent Left Margin', 'indentL', 0, cur.box / 2)}
              {num('Marge rechts', 'Indent Right Margin', 'indentR', 0, cur.box / 2)}
            </>
          ) : <p className="hint">Uitvullen, afbreken en inspringen werken in een tekstvak: sleep met het tekstgereedschap een kader.</p>}
          {num('Wit erboven', 'Space Before Paragraph', 'before', 0, size * 3)}
          {num('Wit eronder', 'Space After Paragraph', 'after', 0, size * 3)}
        </section>
      )}
      {!cur.path && (
        <section>
          <h3 title="Warp Text">Tekst buigen</h3>
          <dl>
            <dt title="Style">Vorm</dt>
            <dd>
              <select aria-label="Tekst buigen" value={warp?.style ?? ''} onChange={(e) => set({ warp: e.target.value ? { bend: 50, h: 0, v: 0, ...warp, style: e.target.value as WarpStyle } : undefined } as Partial<TextInfo>, 'Tekst buigen')}>
                <option value="">Geen</option>
                {WARP_STYLES.map(([id, nl, en]) => <option key={id} value={id} title={en}>{nl}</option>)}
              </select>
            </dd>
          </dl>
          {warp && ([['bend', 'Buiging', 'Bend'], ['h', 'Vervorming breed', 'Horizontal Distortion'], ['v', 'Vervorming hoog', 'Vertical Distortion']] as const).map(([k, nl, en]) => (
            <LazySlider key={k} label={nl} en={en} min={-100} max={100} def={k === 'bend' ? 50 : 0} unit="%" value={warp[k]} onChange={(v) => set({ warp: { ...warp, [k]: v } }, 'Tekst buigen')} />
          ))}
          {warp && te && <p className="hint">Tijdens het typen staat de tekst recht. Ze buigt zodra je op Toepassen klikt.</p>}
        </section>
      )}
      <section>
        <h3 title="Character Styles / Paragraph Styles">Stijlen</h3>
        <dl>
          {list('char', 'Tekenstijl', 'Character Style', cur.cs)}
          {!part && list('para', 'Alineastijl', 'Paragraph Style', cur.ps)}
          <dt>Naam</dt>
          <dd><input className="text" value={name} placeholder="Naam voor een nieuwe stijl" aria-label="Naam voor een nieuwe stijl" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} /></dd>
        </dl>
        {!te && (
          <div className="btn-row">
            <button title="Convert to Shape" onClick={() => run('text.toShape')}>Naar vorm</button>
            <button title="Create Work Path" onClick={() => run('layer.toPath')}>Naar pad</button>
            <button title="Check Spelling" onClick={() => run('text.spell')}>Spelling…</button>
          </div>
        )}
      </section>
    </>
  );
}

