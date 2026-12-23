// Onderdelen van het filtervenster: merktekens, filtergalerie en eigen gewichten.
import { useState } from 'react';
import { GALLERY, GALLERY_BY_ID, GALLERY_GROUPS, newEffect, type GalleryEffect } from '../../core/galleryEffects';
import { MARKS, readMarks, type Mark, type MarkKind } from '../app/filtersMore';
import { ui } from '../app/store';
import { Slider } from './SelectionDialogs';

export function MarksEditor({ kind, value, sel, onChange, onSelect }: { kind: Exclude<MarkKind, 'point'>; value: string; sel: number; onChange: (v: string, sel?: number) => void; onSelect: (i: number) => void }) {
  const items = readMarks(value), def = MARKS[kind], i = Math.min(sel, items.length - 1), cur = items[i];
  const put = (p: Mark) => onChange(JSON.stringify(items.map((m, k) => (k === i ? { ...m, ...p } : m))));
  return (
    <>
      <div className="btn-row">
        {items.map((_, k) => <button key={k} type="button" className={k === i ? 'active' : ''} onClick={() => onSelect(k)}>{def.nl} {k + 1}</button>)}
        <button type="button" title="Toevoegen in het midden; of klik in de foto (Add Pin)" onClick={() => onChange(JSON.stringify([...items, def.fresh(0.5, 0.5)]), items.length)}>+</button>
        <button type="button" disabled={items.length < 2} title="Dit weghalen (Remove Pin)" onClick={() => onChange(JSON.stringify(items.filter((_, k) => k !== i)), 0)}>✕</button>
      </div>
      {cur && kind === 'light' && (
        <>
          <label className="slider"><span className="slider-label" title="Light Type">Soort lamp</span>
            <select value={String(cur.kind)} onChange={(e) => put({ kind: e.target.value })}>
              <option value="spot" title="Spot">Spot</option>
              <option value="point" title="Point">Lamp rondom</option>
              <option value="infinite" title="Infinite">Zon (evenwijdig)</option>
            </select>
          </label>
          <label className="slider"><span className="slider-label" title="Color">Kleur</span><input type="color" value={String(cur.color)} onChange={(e) => put({ color: e.target.value })} /></label>
        </>
      )}
      {cur && def.params(cur).map((p) => <Slider key={p.key} label={p.nl} en={p.en} value={Math.round(Number(cur[p.key]) / (p.k ?? 1))} def={Math.round(Number(def.fresh(0.5, 0.5)[p.key]) / (p.k ?? 1))} min={p.min} max={p.max} step={1} unit={p.unit} onChange={(v) => put({ [p.key]: v * (p.k ?? 1) })} />)}
      <p className="hint">Versleep de tekens op de foto, of klik in de foto om er een bij te zetten.</p>
    </>
  );
}

export function KernelEditor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const k: number[] = JSON.parse(value);
  return (
    <div className="kernel" role="group" aria-label="Gewichten van de buurpixels" title="Kernel">
      {k.map((v, i) => <input key={i} type="number" aria-label={`Rij ${Math.floor(i / 5) + 1}, kolom ${(i % 5) + 1}`} value={v} min={-999} max={999} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) onChange(JSON.stringify(k.map((o, j) => (j === i ? n : o)))); }} />)}
    </div>
  );
}

export function GalleryEditor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const list: GalleryEffect[] = value ? JSON.parse(value) : [];
  const [sel, setSel] = useState(0);
  const [group, setGroup] = useState(() => GALLERY_BY_ID[list[0]?.filter]?.group ?? GALLERY_GROUPS[0]);
  const cur = list[Math.min(sel, list.length - 1)], def = cur && GALLERY_BY_ID[cur.filter];
  const save = (l: GalleryEffect[]) => onChange(JSON.stringify(l));
  const put = (p: Partial<GalleryEffect>) => save(list.map((e) => (e === cur ? { ...e, ...p } : e)));
  const choose = (id: string) => {
    const e = newEffect(id, ui().fg, ui().bg);
    save(cur ? list.map((x) => (x === cur ? e : x)) : [e]);
  };
  const step = (d: number) => {
    const i = list.indexOf(cur), l = [...list];
    [l[i], l[i + d]] = [l[i + d], l[i]];
    save(l);
    setSel(i + d);
  };
  return (
    <div className="gallery-edit">
      <div className="btn-row">{GALLERY_GROUPS.map((g) => <button key={g} type="button" className={g === group ? 'active' : ''} onClick={() => setGroup(g)}>{g}</button>)}</div>
      <div className="gallery-list" role="listbox" aria-label="Effecten">
        {GALLERY.filter((g) => g.group === group).map((g) => <button key={g.id} type="button" role="option" aria-selected={cur?.filter === g.id} className={cur?.filter === g.id ? 'active' : ''} title={g.en} onClick={() => choose(g.id)}>{g.nl}</button>)}
      </div>
      {def?.params.map(([k, nl, en, t]) =>
        t === 'bool' ? (
          <label key={k} className="check" title={en}><input type="checkbox" checked={!!cur.values[k]} onChange={(e) => put({ values: { ...cur.values, [k]: e.target.checked ? 1 : 0 } })} /> {nl}</label>
        ) : typeof t[0] === 'string' ? (
          <label key={k} className="slider" title={en}><span className="slider-label">{nl}</span>
            <select value={cur.values[k] ?? 0} onChange={(e) => put({ values: { ...cur.values, [k]: Number(e.target.value) } })}>{(t as string[]).map((o, i) => <option key={o} value={i}>{o}</option>)}</select>
          </label>
        ) : <Slider key={k} label={nl} en={en} value={cur.values[k] ?? (t[2] as number)} def={t[2] as number} min={t[0] as number} max={t[1] as number} step={1} unit="" onChange={(v) => put({ values: { ...cur.values, [k]: v } })} />,
      )}
      {def?.colors && (
        <div className="btn-row">
          {cur.fg && <label title="Foreground Color">Kleur 1 <input type="color" value={cur.fg} onChange={(e) => put({ fg: e.target.value })} /></label>}
          {cur.bg && <label title="Background Color">Kleur 2 <input type="color" value={cur.bg} onChange={(e) => put({ bg: e.target.value })} /></label>}
          {cur.glow && <label title="Glow Color">Gloed <input type="color" value={cur.glow} onChange={(e) => put({ glow: e.target.value })} /></label>}
        </div>
      )}
      <div className="gallery-stack" aria-label="Stapel effecten">
        {list.map((e, i) => (
          <div key={i} className={e === cur ? 'on' : ''}>
            <input type="checkbox" aria-label="Effect tonen" checked={!e.off} onChange={(x) => save(list.map((o, k) => (k === i ? { ...o, off: !x.target.checked } : o)))} />
            <button type="button" className="link" onClick={() => { setSel(i); setGroup(GALLERY_BY_ID[e.filter].group); }}>{GALLERY_BY_ID[e.filter].nl}</button>
          </div>
        ))}
      </div>
      <div className="btn-row">
        <button type="button" title="Nog een effect erbovenop (New Effect Layer)" onClick={() => { save([cur ? structuredClone(cur) : newEffect('coloredPencil', ui().fg, ui().bg), ...list]); setSel(0); }}>+ Effect</button>
        <button type="button" disabled={!cur || list.indexOf(cur) === 0} title="Hoger in de stapel" onClick={() => step(-1)}>▲</button>
        <button type="button" disabled={!cur || list.indexOf(cur) === list.length - 1} title="Lager in de stapel" onClick={() => step(1)}>▼</button>
        <button type="button" disabled={list.length < 2} title="Effect weghalen (Delete Effect Layer)" onClick={() => { save(list.filter((e) => e !== cur)); setSel(0); }}>✕</button>
      </div>
    </div>
  );
}
