// Bibliotheek: foto's per map of verzameling bekijken, beoordelen (sterren, vlaggen, kleurlabels, trefwoorden),
// filteren en openen of exporteren. Alleen de bibliotheek verandert; originelen worden nooit aangepast.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LibraryData, LibraryInfo, LibraryItem } from '../../shared/api';
import { runTask, setUi, toast } from '../app/store';
import { analyzeCull, ISSUE_NL, proposal, type CullResult } from '../app/cull';
import type { CullInfo } from '../../shared/api';
import { ensureModel } from '../app/ai';
import { pickTags } from '../app/tags';
import { applyChoice, parseChoice } from '../app/gallery';
import { openFiles } from '../app/actions';

const api = () => window.yelu;
type Label = LibraryItem['label'];
const LABELS: { id: Exclude<Label, null>; nl: string; en: string; color: string; key: string }[] = [
  { id: 'red', nl: 'Rood', en: 'Red', color: '#d84a4a', key: '6' },
  { id: 'yellow', nl: 'Geel', en: 'Yellow', color: '#d8c04a', key: '7' },
  { id: 'green', nl: 'Groen', en: 'Green', color: '#4ab45a', key: '8' },
  { id: 'blue', nl: 'Blauw', en: 'Blue', color: '#4a7fd8', key: '9' },
  { id: 'purple', nl: 'Paars', en: 'Purple', color: '#9a5ad0', key: '' },
];
const blank = (): LibraryItem => ({ rating: 0, flag: null, label: null, keywords: [] });
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
type Source = { kind: 'all' } | { kind: 'folder'; path: string } | { kind: 'collection'; id: string };

// miniaturen blijven bewaard zolang de app open is
const thumbs = new Map<string, { url: string; info: LibraryInfo }>();
const big = new Map<string, string>();

export function LibraryView() {
  const [data, setData] = useState<LibraryData | null>(null);
  const [files, setFiles] = useState<{ path: string; mtime: number }[]>([]);
  const [source, setSource] = useState<Source>({ kind: 'all' });
  const [sel, setSel] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [minRating, setMinRating] = useState(0);
  const [flag, setFlag] = useState<'all' | 'pick' | 'unflagged' | 'reject'>('all');
  const [label, setLabel] = useState<Label | 'all'>('all');
  const [text, setText] = useState('');
  const [sort, setSort] = useState<'name' | 'date' | 'rating'>('date');
  const [size, setSize] = useState(170);
  const [, bump] = useState(0);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [tags, setTags] = useState<Map<string, string[]>>(new Map());
  const [cull, setCull] = useState<Map<string, CullResult> | null>(null);
  const [cullFilter, setCullFilter] = useState<'all' | 'issues' | 'best'>('all');
  const saveT = useRef<number>(0);
  const grid = useRef<HTMLDivElement>(null);

  useEffect(() => { void api().libLoad().then(setData); }, []);
  const update = (fn: (d: LibraryData) => LibraryData) => {
    setData((d) => {
      if (!d) return d;
      const n = fn(d);
      clearTimeout(saveT.current);
      saveT.current = window.setTimeout(() => void api().libSave(n), 400);
      return n;
    });
  };
  // bestanden van de gekozen bron
  useEffect(() => {
    if (!data) return;
    let stop = false;
    (async () => {
      let list: { path: string; mtime: number }[] = [];
      if (source.kind === 'collection') list = (data.collections.find((c) => c.id === source.id)?.paths ?? []).map((p) => ({ path: p, mtime: 0 }));
      else for (const f of source.kind === 'folder' ? [source.path] : data.folders) list.push(...(await api().libScan(f)));
      if (!stop) setFiles(list);
    })();
    return () => { stop = true; };
  }, [source, data?.folders.join('|'), source.kind === 'collection' ? data?.collections : null]);
  // miniaturen op de achtergrond laden, twee tegelijk
  useEffect(() => {
    let stop = false;
    const todo = files.map((f) => f.path).filter((p) => !thumbs.has(p));
    const worker = async () => {
      while (!stop && todo.length) {
        const p = todo.shift()!;
        try {
          const t = await api().libThumb(p, 320);
          thumbs.set(p, { url: URL.createObjectURL(new Blob([t.jpeg as BlobPart], { type: 'image/jpeg' })), info: t.info });
        } catch {
          thumbs.set(p, { url: '', info: { w: 0, h: 0 } });
        }
        bump((n) => n + 1);
      }
    };
    void Promise.all([worker(), worker()]);
    return () => { stop = true; };
  }, [files]);

  const item = (p: string) => data?.items[p] ?? blank();
  const shown = useMemo(() => {
    const q = text.trim().toLowerCase();
    const out = files.filter(({ path: p }) => {
      const it = item(p);
      if (it.rating < minRating) return false;
      if (flag === 'pick' && it.flag !== 'pick') return false;
      if (flag === 'reject' && it.flag !== 'reject') return false;
      if (flag === 'unflagged' && it.flag) return false;
      if (label !== 'all' && it.label !== label) return false;
      if (cull && cullFilter !== 'all') {
        const c = cull.get(p);
        if (!c || (cullFilter === 'issues' ? !c.issues.length : !c.best)) return false;
      }
      if (q) {
        const inf = thumbs.get(p)?.info;
        const hay = [base(p), ...it.keywords, inf?.model, inf?.lens, ...(inf?.keywords ?? [])].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const date = (p: string) => thumbs.get(p)?.info.date ?? '';
    out.sort((a, b) => sort === 'name' ? base(a.path).localeCompare(base(b.path), undefined, { numeric: true }) : sort === 'rating' ? item(b.path).rating - item(a.path).rating : date(a.path).localeCompare(date(b.path)) || a.path.localeCompare(b.path));
    return out.map((f) => f.path);
  }, [files, data, minRating, flag, label, text, sort, thumbs.size, cull, cullFilter]);

  const targets = () => (sel.length ? sel : focus ? [focus] : []);
  const setItems = (p: Partial<LibraryItem>, list = targets()) => update((d) => ({ ...d, items: { ...d.items, ...Object.fromEntries(list.map((k) => [k, { ...(d.items[k] ?? blank()), ...p }])) } }));
  const open = (list = targets()) => {
    if (!list.length) return;
    setUi({ view: 'edit' });
    void openFiles(list);
  };
  const click = (p: string, e: React.MouseEvent) => {
    setFocus(p);
    if (e.ctrlKey || e.metaKey) setSel((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p]));
    else if (e.shiftKey && focus) {
      const a = shown.indexOf(focus), b = shown.indexOf(p);
      setSel(shown.slice(Math.min(a, b), Math.max(a, b) + 1));
    } else setSel([p]);
  };
  // sneltoetsen zoals in Lightroom
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select')) return;
      const k = e.key.toLowerCase();
      let done = true;
      if (/^[0-5]$/.test(k) && !e.ctrlKey) setItems({ rating: Number(k) });
      else if (k === 'p') setItems({ flag: 'pick' });
      else if (k === 'x') setItems({ flag: 'reject' });
      else if (k === 'u') setItems({ flag: null });
      else if (LABELS.some((l) => l.key === k)) { const l = LABELS.find((x) => x.key === k)!; setItems({ label: item(focus ?? '').label === l.id ? null : l.id }); }
      else if (k === 'enter') open();
      else if (k === 'a' && e.ctrlKey) setSel(shown);
      else if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(k)) {
        const cols = Math.max(1, Math.floor((grid.current?.clientWidth ?? 800) / (size + 12)));
        const i = Math.max(0, shown.indexOf(focus ?? ''));
        const n = Math.min(shown.length - 1, Math.max(0, i + ({ arrowleft: -1, arrowright: 1, arrowup: -cols, arrowdown: cols } as Record<string, number>)[k]));
        if (shown[n]) { setFocus(shown[n]); setSel([shown[n]]); grid.current?.querySelector(`[data-i="${n}"]`)?.scrollIntoView({ block: 'nearest' }); }
      } else done = false;
      if (done) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  // grote voorvertoning van de gekozen foto
  useEffect(() => {
    if (!focus || big.has(focus)) return;
    void api().libThumb(focus, 1024).then((t) => { big.set(focus, URL.createObjectURL(new Blob([t.jpeg as BlobPart], { type: 'image/jpeg' }))); bump((n) => n + 1); }).catch(() => {});
  }, [focus]);

  if (!data) return <div className="library"><p className="hint">Bibliotheek wordt geladen…</p></div>;
  const addFolder = async () => {
    const f = await api().openFolderDialog('Map aan de bibliotheek toevoegen');
    if (f && !data.folders.includes(f)) { update((d) => ({ ...d, folders: [...d.folders, f] })); setSource({ kind: 'folder', path: f }); }
  };
  const newCollection = () => {
    const name = `Verzameling ${data.collections.length + 1}`;
    const id = Math.random().toString(36).slice(2, 10);
    update((d) => ({ ...d, collections: [...d.collections, { id, name, paths: targets() }] }));
    setRenaming(id);
    toast(`Verzameling met ${targets().length} foto's gemaakt. Typ een naam en druk op Enter.`, 'info');
  };
  const addToCollection = (id: string) => update((d) => ({ ...d, collections: d.collections.map((c) => (c.id === id ? { ...c, paths: [...new Set([...c.paths, ...targets()])] } : c)) }));
  // selectiehulp: alle getoonde foto's meten (voorvertoning), dan reeksen en problemen
  const runCull = async () => {
    const list = [...shown].sort((a, b) => (thumbs.get(a)?.info.date ?? '').localeCompare(thumbs.get(b)?.info.date ?? '') || a.localeCompare(b, undefined, { numeric: true }));
    if (!list.length) return;
    const got = await runTask(`Selectiehulp: ${list.length} foto's meten`, async (progress, signal) => {
      const out: { path: string; info: CullInfo }[] = [];
      let i = 0;
      const worker = async () => {
        while (i < list.length) {
          if (signal.aborted) throw new DOMException('geannuleerd', 'AbortError');
          const p = list[i++];
          try { out.push({ path: p, info: await api().libCull(p) }); } catch { /* onleesbaar bestand: overslaan */ }
          progress(out.length / list.length);
        }
      };
      await Promise.all([worker(), worker()]);
      const order = new Map(list.map((p, k) => [p, k]));
      return out.sort((a, b) => order.get(a.path)! - order.get(b.path)!);
    });
    if (!got) return;
    const res = analyzeCull(got);
    setCull(res);
    const groups = new Set([...res.values()].filter((r) => r.size > 1).map((r) => r.group)).size;
    const bad = [...res.values()].filter((r) => r.issues.length).length;
    toast(`${got.length} foto's gemeten: ${groups} reeksen van bijna-gelijke foto's, ${bad} met een probleem. Kijk na en klik op "Voorstel toepassen".`, 'info');
  };
  // trefwoorden voorstellen: alles op deze computer, per foto de best passende woorden
  const runTags = async () => {
    const list = targets().filter((p) => !tags.has(p));
    const got = await runTask(list.length === 1 ? 'Trefwoorden zoeken' : `Trefwoorden zoeken in ${list.length} foto's`, async (progress, signal) => {
      const model = await ensureModel('siglip2-b32');
      if (!model) return null;
      const out = new Map(tags);
      for (let i = 0; i < list.length; i++) {
        if (signal.aborted) throw new DOMException('geannuleerd', 'AbortError');
        try { out.set(list[i], pickTags((await api().engineCall('ai_tags', { path: list[i], model }, new ArrayBuffer(0))).head.words)); } catch (e) { if (list.length === 1) throw e; /* onleesbaar bestand: overslaan */ }
        progress((i + 1) / list.length);
      }
      return out;
    });
    if (got) setTags(got);
  };
  /** voorgestelde woorden voor de gekozen foto's die ze nog niet hebben, meest voorkomend eerst */
  const tagChips = () => {
    const m = new Map<string, string[]>();
    for (const p of targets()) for (const w of tags.get(p) ?? []) if (!item(p).keywords.includes(w)) m.set(w, [...(m.get(w) ?? []), p]);
    return [...m].sort((a, b) => b[1].length - a[1].length).slice(0, 24);
  };
  const addTags = (list: [string, string[]][]) => {
    update((d) => {
      const items = { ...d.items };
      for (const [w, paths] of list) for (const p of paths) { const it = items[p] ?? blank(); if (!it.keywords.includes(w)) items[p] = { ...it, keywords: [...it.keywords, w] }; }
      return { ...d, items };
    });
  };
  const applyCull = () => {
    if (!cull) return;
    const { pick, reject } = proposal(cull);
    const free = (l: string[]) => l.filter((p) => !item(p).flag);
    const pk = free(pick), rj = free(reject);
    setItems({ flag: 'pick' }, pk);
    setItems({ flag: 'reject' }, rj);
    toast(`${pk.length} foto's gekozen en ${rj.length} afgewezen. Foto's die al een vlag hadden bleven ongewijzigd; bestanden worden nooit gewist.`, 'info');
  };
  // keuzebestand van de klant: vlaggen en opmerkingen zetten (gezocht in alle mappen van de bibliotheek)
  const readChoice = async () => {
    try {
      const f = await api().openTextFile('Keuze van de klant inlezen', 'Keuzebestand', ['json']);
      if (!f) return;
      const c = parseChoice(f.text);
      const all: string[] = [];
      for (const dir of data.folders) all.push(...(await api().libScan(dir)).map((x) => x.path));
      const r = applyChoice(data, all, c);
      update(() => r.data);
      setFlag('pick');
      toast(`Keuze${c.client ? ` van ${c.client}` : ''}: ${r.picked} foto's gekozen (trefwoord "klantkeuze"), ${r.notes} ${r.notes === 1 ? 'opmerking' : 'opmerkingen'}.${r.missing.length ? ` Niet gevonden in de bibliotheek: ${r.missing.slice(0, 5).join(', ')}${r.missing.length > 5 ? '…' : ''}.` : ''}`, r.missing.length ? 'warning' : 'info');
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    }
  };
  const fi = focus ? thumbs.get(focus)?.info : undefined;
  const fit = focus ? item(focus) : null;
  const isSrc = (s: Source) => JSON.stringify(s) === JSON.stringify(source);
  return (
    <div className="library">
      <aside className="lib-side">
        <h3 title="Library">Bibliotheek</h3>
        <button className={'lib-src' + (isSrc({ kind: 'all' }) ? ' on' : '')} onClick={() => setSource({ kind: 'all' })}>Alle foto's</button>
        <h4 title="Folders">Mappen</h4>
        {data.folders.map((f) => (
          <div key={f} className={'lib-src' + (isSrc({ kind: 'folder', path: f }) ? ' on' : '')} onClick={() => setSource({ kind: 'folder', path: f })} title={f}>
            <span>{base(f)}</span>
            <button className="icon-btn" title="Uit de bibliotheek halen (de map en foto's blijven staan)" onClick={(e) => { e.stopPropagation(); update((d) => ({ ...d, folders: d.folders.filter((x) => x !== f) })); setSource({ kind: 'all' }); }}>×</button>
          </div>
        ))}
        <button onClick={() => void addFolder()} title="Add Folder">+ Map toevoegen</button>
        <h4 title="Collections">Verzamelingen</h4>
        {data.collections.map((c) => (
          <div key={c.id} className={'lib-src' + (isSrc({ kind: 'collection', id: c.id }) ? ' on' : '')} onClick={() => setSource({ kind: 'collection', id: c.id })}>
            {renaming === c.id ? (
              <input
                autoFocus
                defaultValue={c.name}
                onFocus={(e) => e.target.select()}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
                onBlur={(e) => { const v = e.target.value.trim(); if (v) update((d) => ({ ...d, collections: d.collections.map((x) => (x.id === c.id ? { ...x, name: v } : x)) })); setRenaming(null); }}
              />
            ) : <span onDoubleClick={() => setRenaming(c.id)} title="Dubbelklik om de naam te wijzigen">{c.name} ({c.paths.length})</span>}
            <button className="icon-btn" title="Selectie toevoegen (Add to Collection)" onClick={(e) => { e.stopPropagation(); addToCollection(c.id); }}>+</button>
            <button className="icon-btn" title="Verzameling verwijderen (de foto's blijven)" onClick={(e) => { e.stopPropagation(); update((d) => ({ ...d, collections: d.collections.filter((x) => x.id !== c.id) })); setSource({ kind: 'all' }); }}>×</button>
          </div>
        ))}
        <button onClick={newCollection} disabled={!targets().length} title="New Collection from selection">+ Verzameling van selectie</button>
      </aside>
      <div className="lib-main">
        <div className="lib-bar">
          <label title="Minimum rating">Sterren ≥ <select value={minRating} onChange={(e) => setMinRating(+e.target.value)}>{[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
          <label title="Flag filter">Vlag <select value={flag} onChange={(e) => setFlag(e.target.value as typeof flag)}><option value="all">Alle</option><option value="pick">Gekozen</option><option value="unflagged">Zonder vlag</option><option value="reject">Afgewezen</option></select></label>
          <label title="Color label filter">Label <select value={label ?? 'all'} onChange={(e) => setLabel(e.target.value as typeof label)}><option value="all">Alle</option>{LABELS.map((l) => <option key={l.id} value={l.id}>{l.nl}</option>)}</select></label>
          <input type="search" placeholder="Zoeken: naam, trefwoord, camera, lens" value={text} onChange={(e) => setText(e.target.value)} title="Search" />
          <label title="Sort">Sorteren <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="date">Opnamedatum</option><option value="name">Bestandsnaam</option><option value="rating">Sterren</option></select></label>
          <input type="range" min={100} max={320} value={size} onChange={(e) => setSize(+e.target.value)} title="Thumbnail size. Dubbelklik om terug te zetten." onDoubleClick={() => setSize(170)} />
          <span className="lib-count">{shown.length} foto's{sel.length > 1 ? ` · ${sel.length} gekozen` : ''}</span>
          <button onClick={() => void runCull()} disabled={!shown.length} title="Culling Assistant: sharpness, exposure and near-duplicates">Selectiehulp</button>
          {cull && (
            <>
              <label title="Culling filter">Toon <select className="cull-filter" value={cullFilter} onChange={(e) => setCullFilter(e.target.value as typeof cullFilter)}><option value="all">Alle</option><option value="issues">Met probleem</option><option value="best">Beste per reeks</option></select></label>
              <button className="cull-apply" onClick={applyCull} title="Apply suggestion: pick best, reject problems">Voorstel toepassen</button>
            </>
          )}
          <button className="primary" disabled={!targets().length} onClick={() => open()} title="Open in Editor (Enter)">Openen</button>
          <button disabled={!targets().length} onClick={() => setUi({ view: 'edit', batchFiles: targets(), dialog: 'batch' })} title="Export / Batch">Exporteren…</button>
          <button disabled={!targets().length} onClick={() => setUi({ view: 'edit', batchFiles: targets(), dialog: 'gallery' })} title="Client Gallery">Klantgalerij…</button>
          <button disabled={!targets().length} onClick={() => setUi({ view: 'edit', batchFiles: targets(), dialog: 'sheet' })} title="Contact Sheet">Contactblad…</button>
          <button onClick={() => void readChoice()} title="Import client selection">Klantkeuze inlezen…</button>
        </div>
        <div className="lib-grid" ref={grid} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
          {!data.folders.length && <p className="hint">Voeg een map met foto's toe om te beginnen. De foto's blijven waar ze staan.</p>}
          {shown.map((p, i) => {
            const t = thumbs.get(p), it = item(p), lb = LABELS.find((l) => l.id === it.label), cr = cull?.get(p);
            return (
              <div key={p} data-i={i} className={'lib-cell' + (sel.includes(p) ? ' sel' : '') + (focus === p ? ' focus' : '') + (it.flag === 'reject' ? ' rejected' : '')} style={{ height: size }} onClick={(e) => click(p, e)} onDoubleClick={() => open([p])} title={base(p)}>
                {t?.url ? <img src={t.url} alt="" draggable={false} /> : <div className="lib-wait" />}
                {cr && (
                  <div className="cull-badges">
                    {cr.size > 1 && <span className="cull-group" style={{ background: `hsl(${(cr.group * 67) % 360} 45% 35%)` }} title="Reeks van bijna-gelijke foto's (Similar group)">Reeks {cr.pos}/{cr.size}</span>}
                    {cr.best && <span className="cull-best" title="Beste (Best)">Beste</span>}
                    {cr.issues.map((x) => <span key={x} className="cull-issue" title={ISSUE_NL[x]}>{ISSUE_NL[x].split(' ')[0]}</span>)}
                  </div>
                )}
                <div className="lib-meta" style={lb ? { borderBottomColor: lb.color } : undefined}>
                  <span className="lib-stars">{'★'.repeat(it.rating)}</span>
                  {it.flag === 'pick' && <span className="lib-flag pick" title="Gekozen (Pick)">⚑</span>}
                  {it.flag === 'reject' && <span className="lib-flag reject" title="Afgewezen (Reject)">✕</span>}
                  <span className="lib-name">{base(p)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <aside className="lib-info">
        {focus && fit ? (
          <>
            {big.get(focus) || thumbs.get(focus)?.url ? <img className="lib-big" src={big.get(focus) ?? thumbs.get(focus)!.url} alt="" /> : null}
            <h4 title={focus}>{base(focus)}</h4>
            <div className="lib-rate" title="Rating (0-5)">
              {[1, 2, 3, 4, 5].map((n) => <button key={n} className={n <= fit.rating ? 'on' : ''} onClick={() => setItems({ rating: fit.rating === n ? 0 : n })}>★</button>)}
            </div>
            <div className="lib-flags">
              <button className={fit.flag === 'pick' ? 'on' : ''} onClick={() => setItems({ flag: fit.flag === 'pick' ? null : 'pick' })} title="Pick (P)">Kiezen</button>
              <button className={fit.flag === 'reject' ? 'on' : ''} onClick={() => setItems({ flag: fit.flag === 'reject' ? null : 'reject' })} title="Reject (X)">Afwijzen</button>
            </div>
            <div className="lib-labels">
              {LABELS.map((l) => <button key={l.id} className={fit.label === l.id ? 'on' : ''} style={{ background: l.color }} title={`${l.nl} (${l.en})${l.key ? ` – ${l.key}` : ''}`} onClick={() => setItems({ label: fit.label === l.id ? null : l.id })} />)}
            </div>
            <label className="lib-note" title="Note">Opmerking
              <textarea key={focus} rows={2} defaultValue={fit.note ?? ''} onBlur={(e) => setItems({ note: e.target.value.trim() || undefined })} />
            </label>
            <label className="lib-kw" title="Keywords, separated by commas">Trefwoorden
              <input key={`${focus}:${fit.keywords.join()}`} defaultValue={fit.keywords.join(', ')} onBlur={(e) => setItems({ keywords: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />
            </label>
            <div className="lib-tags">
              {targets().every((p) => tags.has(p)) && tagChips().length ? (
                <>
                  {tagChips().map(([w, ps]) => <button key={w} onClick={() => addTags([[w, ps]])} title={targets().length > 1 ? `Toevoegen aan ${ps.length} van de ${targets().length} foto's` : 'Toevoegen (Add Keyword)'}>+ {w}{targets().length > 1 ? ` (${ps.length})` : ''}</button>)}
                  <button className="link" onClick={() => addTags(tagChips())} title="Add All">Alles toevoegen</button>
                </>
              ) : targets().every((p) => tags.has(p)) ? <span className="hint">Geen andere voorstellen.</span> : (
                <button className="lib-suggest" onClick={() => void runTags()} title="Kijkt op deze computer wat er op de foto staat (Suggest Keywords, AI)">
                  Trefwoorden voorstellen{targets().length > 1 ? ` voor ${targets().length} foto's` : ''}
                </button>
              )}
            </div>
            {fi && (
              <dl className="lib-exif">
                {fi.date && <><dt>Datum</dt><dd>{fi.date.replace('T', ' ')}</dd></>}
                {fi.model && <><dt>Camera</dt><dd>{fi.make} {fi.model}</dd></>}
                {fi.lens && <><dt>Lens</dt><dd>{fi.lens}</dd></>}
                {fi.focal && <><dt>Brandpunt</dt><dd>{Math.round(fi.focal)} mm</dd></>}
                {fi.fNumber && <><dt>Diafragma</dt><dd>f/{fi.fNumber.toFixed(1)}</dd></>}
                {fi.exposure && <><dt>Sluitertijd</dt><dd>{fi.exposure >= 1 ? `${fi.exposure} s` : `1/${Math.round(1 / fi.exposure)} s`}</dd></>}
                {fi.iso && <><dt>ISO</dt><dd>{fi.iso}</dd></>}
                {fi.width && <><dt>Formaat</dt><dd>{fi.width} × {fi.height}</dd></>}
                {cull?.get(focus) && <><dt>Selectiehulp</dt><dd>{[cull.get(focus)!.best ? 'beste' : '', ...cull.get(focus)!.issues.map((x) => ISSUE_NL[x].toLowerCase())].filter(Boolean).join(', ') || 'geen problemen'}</dd></>}
              </dl>
            )}
            <button onClick={() => void api().showInFolder(focus)} title="Show in Explorer">Toon in map</button>
          </>
        ) : <p className="hint">Kies een foto. Sneltoetsen: 0–5 sterren, P kiezen, X afwijzen, U vlag weg, 6–9 kleurlabel, Enter openen.</p>}
      </aside>
    </div>
  );
}
