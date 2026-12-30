// Paneel Ontwerpen: een kant-en-klaar ontwerp kiezen, je foto's en teksten invullen, en eigen ontwerpen bewaren.
import { useEffect, useMemo, useRef, useState } from 'react';
import { templateById, TEMPLATES } from '../../core/templateList';
import { formatFor, TEMPLATE_FORMATS, templateFields, type PhotoView, type Template, type TemplateCat } from '../../core/templates';
import { runTask, toast, useActiveDoc, useUi } from '../app/store';
import { makeFromTemplate, openOwnTemplate, pickName, removeOwnTemplate, replacePhoto, saveOwnTemplate, toFormat, type PhotoPick } from '../app/templates';
import type { DocSession } from '../doc/session';
import { makePhotoSlot, openFields, paletteOf, recolor, setFieldText, setPhotoView } from '../doc/templateOps';
import { LazySlider } from './NumSlider';

type Cat = TemplateCat | 'all' | 'own';
const CATS: { id: Cat; nl: string; en: string }[] = [
  { id: 'all', nl: 'Alles', en: 'All' }, { id: 'poster', nl: 'Poster', en: 'Posters' }, { id: 'post', nl: 'Post', en: 'Posts' }, { id: 'story', nl: 'Story', en: 'Stories' }, { id: 'own', nl: 'Eigen', en: 'My Templates' },
];
interface Draft { id: string; format: string; photos: Record<string, PhotoPick | undefined>; texts: Record<string, string> }
// blijft staan als het paneel even dicht gaat
let kept: { cat: Cat; draft: Draft | null } = { cat: 'all', draft: null };

const small = (id: string) => `./ontwerpen/${id}.webp`;

/** Wijzigingen aan het document één voor één, in de volgorde waarin ze gevraagd zijn. */
let line: Promise<unknown> = Promise.resolve();
const queue = (label: string, fn: (signal: AbortSignal) => Promise<unknown>) => (line = line.then(() => runTask(label, (_p, signal) => fn(signal))));

async function choose(): Promise<string[]> {
  return (await window.yelu.openImageDialog()) ?? [];
}

function PhotoRow({ label, pick, onPick, onFiles }: { label: string; pick?: PhotoPick; onPick: (p?: PhotoPick) => void; onFiles: (paths: string[]) => void }) {
  const docs = useUi((s) => s.docs);
  return (
    <div className="tpl-photo">
      {label !== 'Foto' && <span className="tpl-label">{label}</span>}
      <div>
        <button type="button" title="Kies een foto of RAW op je computer (Choose Photo)" onClick={() => void choose().then((f) => f.length && onFiles(f))}>Foto kiezen…</button>
        {docs.length > 0 && (
          <select value={pick && 'doc' in pick ? pick.doc : ''} aria-label={`${label}: uit een open document`} title="Neem een foto die al openstaat (Open Document)" onChange={(e) => onPick(e.target.value ? { doc: e.target.value } : undefined)}>
            <option value="">Open document…</option>
            {docs.map((d) => <option key={d.id} value={d.id}>{d.state.title}</option>)}
          </select>
        )}
      </div>
      {pick && <p className="tpl-picked"><span>{pickName(pick)}</span><button type="button" className="icon-btn" title="Foto weghalen (Clear)" aria-label={`${label} weghalen`} onClick={() => onPick(undefined)}>×</button></p>}
    </div>
  );
}

function Fill({ t, draft, set, back }: { t: Template; draft: Draft; set: (d: Draft) => void; back: () => void }) {
  const f = useMemo(() => templateFields(t), [t]), [busy, setBusy] = useState(false);
  const files = (at: number, paths: string[]) => {
    const photos = { ...draft.photos };
    paths.slice(0, f.photos.length - at).forEach((path, i) => (photos[f.photos[at + i].id] = { path }));
    set({ ...draft, photos });
  };
  const make = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (await makeFromTemplate(t, draft.format, draft.photos, draft.texts)) back();
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="tpl-fill" onSubmit={(e) => { e.preventDefault(); void make(); }}>
      <div className="tpl-head">
        <button type="button" onClick={back} title="Alle ontwerpen (Back)">Terug</button>
        <strong>{t.nl}</strong>
      </div>
      <img className="tpl-big" src={small(t.id)} alt={`Voorbeeld van ${t.nl}`} />
      <h3 title="Size">Formaat</h3>
      <div className="design-tabs tpl-formats" role="radiogroup" aria-label="Formaat">
        {TEMPLATE_FORMATS.map((x) => <button key={x.id} type="button" role="radio" aria-checked={draft.format === x.id} className={draft.format === x.id ? 'on' : ''} title={`${x.en}, ${x.w} × ${x.h} pixels`} data-format={x.id} onClick={() => set({ ...draft, format: x.id })}>{x.nl}</button>)}
      </div>
      {f.photos.length > 0 && <h3 title="Photos">{f.photos.length > 1 ? 'Foto’s' : 'Foto'}</h3>}
      {f.photos.map((p, i) => <PhotoRow key={p.id} label={p.cut ? `${p.label} (wordt uitgeknipt)` : p.label} pick={draft.photos[p.id]} onPick={(v) => set({ ...draft, photos: { ...draft.photos, [p.id]: v } })} onFiles={(v) => files(i, v)} />)}
      <h3 title="Text">Tekst</h3>
      {f.texts.map((x) => (
        <label key={x.id} className="tpl-text">
          <span>{x.label}</span>
          <textarea rows={x.text.split('\n').length} value={draft.texts[x.id] ?? x.text} data-text={x.id} onChange={(e) => set({ ...draft, texts: { ...draft.texts, [x.id]: e.target.value } })} />
        </label>
      ))}
      <button type="submit" className="primary tpl-make" disabled={busy} title="Maakt een nieuw document met gewone lagen (Create)">Ontwerp maken</button>
    </form>
  );
}

function TextField({ d, id, label, text }: { d: DocSession; id: string; label: string; text: string }) {
  const [v, setV] = useState<string | null>(null), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), last = useRef<string | null>(null);
  const put = () => {
    clearTimeout(timer.current);
    const now = last.current;
    last.current = null;
    if (now === null) return;
    void queue('Tekst in ontwerp', (s) => setFieldText(d, id, now, s)).then(() => last.current === null && setV(null));
  };
  useEffect(() => put, []);
  const shown = v ?? text;
  return (
    <label className="tpl-text">
      <span>{label}</span>
      <textarea rows={Math.min(5, shown.split('\n').length)} value={shown} data-text={id} onBlur={put} onChange={(e) => { setV(e.target.value); last.current = e.target.value; clearTimeout(timer.current); timer.current = setTimeout(put, 600); }} />
    </label>
  );
}

let stroke = 0;
function ColorField({ d, color, n }: { d: DocSession; color: string; n: number }) {
  const [v, setV] = useState<string | null>(null), now = useRef(color), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  if (v === null) now.current = color;
  const change = (to: string) => {
    if (v === null) stroke++;
    const merge = `ontwerpkleur:${stroke}`;
    setV(to);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void queue('Kleur van ontwerp', async (s) => { const from = now.current; now.current = to; await recolor(d, from, to, s, merge); }).then(() => setV((x) => (x === to ? null : x))), 250);
  };
  return <input type="color" value={v ?? color} aria-label={`Kleur ${n}`} title="Verandert deze kleur overal in het ontwerp (Recolor)" onChange={(e) => change(e.target.value)} />;
}

function PhotoEdit({ d, id, label, view, cut, filled }: { d: DocSession; id: string; label: string; view: PhotoView; cut: boolean; filled: boolean }) {
  const put = (p: Partial<PhotoView>) => void queue('Foto verschuiven', (s) => setPhotoView(d, id, { ...view, ...p }, s));
  return (
    <div className="tpl-edit">
      <PhotoRow label={label} onPick={(p) => p && void replacePhoto(d, id, p)} onFiles={([path]) => void replacePhoto(d, id, { path })} />
      {filled && (
        <>
          <LazySlider label="Zoom" en="Zoom" min={cut ? 50 : 100} max={400} unit="%" value={Math.round(view.zoom * 100)} def={100} onChange={(v) => put({ zoom: v / 100 })} />
          <LazySlider label="Horizontaal" en="Horizontal Position" min={0} max={100} unit="%" value={Math.round(view.fx * 100)} def={50} onChange={(v) => put({ fx: v / 100 })} />
          <LazySlider label="Verticaal" en="Vertical Position" min={0} max={100} unit="%" value={Math.round(view.fy * 100)} def={50} onChange={(v) => put({ fy: v / 100 })} />
        </>
      )}
    </div>
  );
}

function EditDoc({ d }: { d: DocSession }) {
  const st = d.state, f = openFields(st), colors = paletteOf(st), t = st.template && templateById(st.template.id), l = d.activeLayer;
  const [name, setName] = useState('');
  const free = l?.kind === 'pixel' && !l.text && !l.shape && !l.slot ? l : null;
  const save = async () => { if (name.trim() && (await saveOwnTemplate(d, name.trim()))) setName(''); };
  return (
    <div className="tpl-fill">
      {f.photos.length > 0 && <h3 title="Photos">{f.photos.length > 1 ? 'Foto’s' : 'Foto'}</h3>}
      {f.photos.map((p) => <PhotoEdit key={p.id} d={d} id={p.id} label={p.label} view={p.slot.view} cut={!!p.slot.cut} filled={!!p.slot.src} />)}
      {free && <button type="button" title="Je kunt deze foto daarna vanuit dit paneel vervangen, ook in een bewaard ontwerp (Make Placeholder)" onClick={() => void queue('Foto vervangbaar maken', (s) => makePhotoSlot(d, free, 'Foto', s))}>Gekozen laag vervangbaar maken</button>}
      {f.texts.length > 0 && <h3 title="Text">Tekst</h3>}
      {f.texts.map((x) => <TextField key={`${d.id}:${x.id}`} d={d} id={x.id} label={x.label} text={x.text} />)}
      {colors.length > 0 && <h3 title="Colors">Kleuren</h3>}
      {colors.length > 0 && <div className="design-colors tpl-colors">{colors.map((c, i) => <ColorField key={`${d.id}:${i}`} d={d} color={c} n={i + 1} />)}</div>}
      {t && (
        <>
          <h3 title="Resize">Ander formaat</h3>
          <div className="design-tabs tpl-formats">
            {TEMPLATE_FORMATS.filter((x) => x.id !== st.template!.format).map((x) => <button key={x.id} type="button" title={`${x.en}, ${x.w} × ${x.h} pixels`} data-format={x.id} onClick={() => void line.then(() => toFormat(d, x.id))}>{x.nl}</button>)}
          </div>
          <p className="hint">Je krijgt een nieuw document met je foto’s, teksten en kleuren. Wat je zelf aan lagen veranderde, gaat niet mee.</p>
        </>
      )}
      <h3 title="Save as Template">Bewaren als eigen ontwerp</h3>
      <form className="design-word" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input type="text" value={name} maxLength={40} placeholder="Naam" aria-label="Naam van je ontwerp" onChange={(e) => setName(e.target.value)} />
        <button type="submit" disabled={!name.trim()} title="Komt bij Eigen te staan (Save Template)">Ontwerp bewaren</button>
      </form>
    </div>
  );
}

export function TemplatePanel() {
  const doc = useActiveDoc(), own = useUi((s) => s.templates);
  const [cat, setCat0] = useState<Cat>(kept.cat), [draft, setDraft0] = useState<Draft | null>(kept.draft);
  const [tab, setTab] = useState<'new' | 'doc'>(doc?.state.template && !kept.draft ? 'doc' : 'new');
  const setCat = (c: Cat) => { kept.cat = c; setCat0(c); };
  const setDraft = (d: Draft | null) => { kept.draft = d; setDraft0(d); };
  // een ontwerp dat net gemaakt of gekozen is, meteen kunnen aanpassen
  const seen = useRef(doc?.id);
  useEffect(() => { if (seen.current !== doc?.id) { seen.current = doc?.id; if (doc?.state.template) setTab('doc'); else if (!doc) setTab('new'); } }, [doc?.id]);
  const t = draft && templateById(draft.id);
  const pick = (x: Template) => {
    const first = templateFields(x).photos[0], open = doc && !doc.state.template ? doc : null;
    setDraft({ id: x.id, format: formatFor(x.cat).id, photos: first && open ? { [first.id]: { doc: open.id } } : {}, texts: {} });
  };
  const list = cat === 'own' ? [] : TEMPLATES.filter((x) => cat === 'all' || x.cat === cat);

  return (
    <section className="styles-panel art-panel tpl-panel">
      {doc && (
        <div className="seg" role="tablist" aria-label="Ontwerpen">
          {(['new', 'doc'] as const).map((v) => <button key={v} type="button" role="tab" aria-selected={tab === v} className={tab === v ? 'active' : ''} title={v === 'new' ? 'New from Template' : 'Edit Template'} data-tab={v} onClick={() => setTab(v)}>{v === 'new' ? 'Nieuw ontwerp' : 'Dit document'}</button>)}
        </div>
      )}
      {doc && tab === 'doc' ? <EditDoc key={doc.id} d={doc} /> : t ? <Fill t={t} draft={draft!} set={setDraft} back={() => setDraft(null)} /> : (
        <>
          <div className="design-tabs tpl-cats" role="tablist" aria-label="Soort ontwerp">
            {CATS.map((c) => <button key={c.id} type="button" role="tab" aria-selected={cat === c.id} className={cat === c.id ? 'on' : ''} title={c.en} data-cat={c.id} onClick={() => setCat(c.id)}>{c.nl}</button>)}
          </div>
          {cat === 'own' && !own.length && <p className="hint">Je hebt nog geen eigen ontwerpen. Open of maak een document en kies daar “Ontwerp bewaren” bij Dit document.</p>}
          <div className="tpl-cells">
            {cat === 'own'
              ? own.map((o) => (
                  <div key={o.id} className="tpl-own">
                    <button type="button" title={`${o.name}, ${o.w} × ${o.h} pixels`} onClick={() => void openOwnTemplate(o)}><img src={o.thumb} alt="" /><span>{o.name}</span></button>
                    <button type="button" className="icon-btn" title="Ontwerp verwijderen (Delete)" aria-label={`${o.name} verwijderen`} onClick={() => void removeOwnTemplate(o).catch((e) => toast(`Verwijderen is niet gelukt: ${e?.message ?? e}`, 'error'))}>×</button>
                  </div>
                ))
              : list.map((x) => <button key={x.id} type="button" title={x.nl} data-template={x.id} onClick={() => pick(x)}><img src={small(x.id)} width={x.w} height={x.h} loading="lazy" alt="" /><span>{x.nl}</span></button>)}
          </div>
        </>
      )}
    </section>
  );
}
