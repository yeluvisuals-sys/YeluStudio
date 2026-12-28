// Verloopeditor: mappen met voorinstellingen, kleurpunten onder de balk, dekkingspunten erboven en
// middelpunten ertussen. Wordt gebruikt door de laagstijlen, de verlooplagen en het verloopgereedschap.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { newId } from '../../core/document';
import { gradientAt, gradientCss, joinStops, noiseGradient, splitStops, type GradientDef, type GradientStop } from '../../core/gradient';
import { exportGradients, loadGradients } from '../app/psFiles';
import { saveGradients } from '../app/library';
import { toast, useUi } from '../app/store';
import { GRADIENT_GROUPS } from '../doc/gradientPresets';
import { Icon } from './icons';
import { Floating, Slider } from './SelectionDialogs';

const oops = (e: any) => toast(String(e?.message ?? e), 'error');
const CHECK = 'repeating-conic-gradient(#888 0 25%, #555 0 50%) 0 0 / 8px 8px';
export const gradientBg = (stops: GradientStop[], smooth = 0, reverse = false) => `${gradientCss(stops, 90, reverse, smooth)}, ${CHECK}`;
type Row = 'c' | 'o';
type Pick = { row: Row; i: number; mid?: boolean };

export function GradientEditor({ value, onChange, onClose, smoothable = false }: { value: GradientDef; onChange: (g: GradientDef) => void; onClose: (ok: boolean) => void; /** kent wat bewerkt wordt een vloeiendheid? */ smoothable?: boolean }) {
  const own = useUi((s) => s.gradients);
  const [name, setName] = useState(value.name);
  const [rows, setRows] = useState(() => { const s = splitStops(value.stops); return { c: s.colors, o: s.alphas }; });
  const [smooth, setSmooth] = useState(value.smooth ?? 0);
  const [sel, setSel] = useState<Pick>({ row: 'c', i: 0 });
  const [noise, setNoise] = useState<{ seed: number; rough: number; alpha: boolean } | null>(null);
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const bar = useRef<HTMLDivElement>(null);
  const stops = useMemo(() => joinStops(rows.c, rows.o), [rows]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    onChange({ name, stops, smooth });
  }, [stops, smooth]);
  const load = (g: GradientDef) => {
    const s = splitStops(g.stops);
    setRows({ c: s.colors, o: s.alphas });
    setSmooth(smoothable ? (g.smooth ?? 0) : 0);
    setName(g.name);
    setSel({ row: 'c', i: 0 });
  };
  const list = rows[sel.row], cur = list[Math.min(sel.i, list.length - 1)];
  const next = list[sel.i + 1];
  const put = (row: Row, l: GradientStop[]) => { setNoise(null); setRows((r) => ({ ...r, [row]: l })); };
  const upd = (p: Partial<GradientStop>) => put(sel.row, list.map((s, i) => (i === sel.i ? { ...s, ...p } : s)));
  const at = (e: { clientX: number }) => { const r = bar.current!.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  /** punt op een nieuwe plaats; de lijst blijft gesorteerd en de keuze gaat mee */
  const place = (row: Row, l: GradientStop[], i: number, pos: number) => {
    const s = { ...l[i], pos: Math.round(pos * 1000) / 1000 }, out = [...l.filter((_, k) => k !== i), s].sort((a, b) => a.pos - b.pos);
    put(row, out);
    setSel({ row, i: out.indexOf(s) });
  };
  const track = (e: React.PointerEvent, move: (m: PointerEvent) => void) => {
    const el = bar.current!;
    el.setPointerCapture(e.pointerId);
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const grab = (row: Row, i: number, e: React.PointerEvent, start = rows[row]) => {
    e.stopPropagation();
    e.preventDefault();
    setSel({ row, i });
    const r = bar.current!.getBoundingClientRect();
    track(e, (m) => {
      const off = start.length > 2 && (m.clientY < r.top - 50 || m.clientY > r.bottom + 50);
      if (off) { put(row, start.filter((_, k) => k !== i)); setSel({ row, i: 0 }); } else place(row, start, i, at(m));
    });
  };
  const add = (row: Row, e: React.PointerEvent) => {
    if (e.button) return;
    const pos = Math.round(at(e) * 1000) / 1000, v = gradientAt(stops, pos, smooth);
    const s: GradientStop = { pos, hex: row === 'c' ? v.hex : '#000000', alpha: row === 'o' ? v.alpha : 1, k: row }, out = [...rows[row], s].sort((a, b) => a.pos - b.pos);
    put(row, out);
    grab(row, out.indexOf(s), e, out);
  };
  const remove = () => { if (list.length > 2) { put(sel.row, list.filter((_, i) => i !== sel.i)); setSel({ row: sel.row, i: 0 }); } };
  const stop = (row: Row) => rows[row].map((s, i) => {
    const on = sel.row === row && sel.i === i && !sel.mid, n = rows[row][i + 1], near = sel.row === row && (sel.i === i || sel.i === i + 1);
    return (
      <span key={i}>
        <button type="button" className={`ge-stop ${row}${on ? ' on' : ''}`} aria-label={row === 'c' ? `Kleurpunt op ${Math.round(s.pos * 100)} %` : `Dekkingspunt op ${Math.round(s.pos * 100)} %`} style={{ left: `${s.pos * 100}%`, ['--c' as any]: row === 'c' ? s.hex : `rgb(${Array(3).fill(Math.round(255 * (1 - s.alpha)))})` }} onFocus={() => !on && setSel({ row, i })} onPointerDown={(e) => !e.button && grab(row, i, e)} />
        {n && near && n.pos - s.pos > 0.02 && (
          <button type="button" className={`ge-mid ${row}${sel.mid && sel.row === row && sel.i === i ? ' on' : ''}`} aria-label="Middelpunt" title="Middelpunt: waar de overgang halverwege is (Midpoint)" style={{ left: `${(s.pos + (n.pos - s.pos) * (s.mid ?? 0.5)) * 100}%` }}
            onPointerDown={(e) => {
              if (e.button) return;
              e.stopPropagation();
              e.preventDefault();
              setSel({ row, i, mid: true });
              const l = rows[row];
              track(e, (m) => put(row, l.map((o, k) => (k === i ? { ...o, mid: Math.min(0.95, Math.max(0.05, Math.round(((at(m) - s.pos) / (n.pos - s.pos)) * 100) / 100)) } : o))));
            }} />
        )}
      </span>
    );
  });
  const groups = useMemo(() => {
    const m = new Map<string, (GradientDef & { id?: string })[]>();
    for (const g of own) m.set(g.folder || 'Eigen verlopen', [...(m.get(g.folder || 'Eigen verlopen') ?? []), g]);
    return [...[...m].map(([nl, l]) => ({ nl, en: 'My Gradients', list: l, mine: true })), ...GRADIENT_GROUPS.map((g) => ({ ...g, mine: false }))];
  }, [own]);
  const save = async () => {
    const n = name.trim().slice(0, 80) || 'Eigen verloop', old = own.find((g) => !g.folder && g.name.toLowerCase() === n.toLowerCase());
    const g = { id: old?.id ?? newId('gr'), name: n, stops, smooth };
    await saveGradients(old ? own.map((x) => (x.id === g.id ? g : x)) : [...own, g]);
    toast(`Verloop ${n} staat in je lijst.`);
  };
  const mine = own.find((g) => g.name === name && JSON.stringify(g.stops) === JSON.stringify(stops));
  const roll = (n: NonNullable<typeof noise>) => { const s = splitStops(noiseGradient(n.seed, n.rough, { alpha: n.alpha })); setRows({ c: s.colors, o: s.alphas }); setSel({ row: 'c', i: 0 }); setNoise(n); };
  return (
    <Floating title="Verloop bewerken" en="Gradient Editor" place="gradient" className="gradient-editor" onClose={() => onClose(false)}>
      <div className="form">
        <div className="ge-presets">
          {groups.map((g) => (
            <section key={(g.mine ? 'm' : '') + g.nl}>
              <h3 title={g.en}><button type="button" className="fold" aria-expanded={!shut[g.nl]} onClick={() => setShut({ ...shut, [g.nl]: !shut[g.nl] })}>{shut[g.nl] ? <Icon.chevronRight size={12} /> : <Icon.chevronDown size={12} />}{g.nl}</button></h3>
              {!shut[g.nl] && <div className="ge-cells">{g.list.map((p, i) => <button key={i} type="button" title={p.name} aria-label={p.name} style={{ background: gradientBg(p.stops, p.smooth) }} onClick={() => { setNoise(null); load(p); }} />)}</div>}
            </section>
          ))}
        </div>
        <div className="btn-row">
          <button type="button" title="Verlopen uit Photoshop laden, .grd (Import)" onClick={() => void loadGradients().then((l) => l[0] && load(l[0]), oops)}>Laden…</button>
          <button type="button" title="Al je eigen verlopen, of dit verloop als je er nog geen hebt, als .grd bewaren (Export)" onClick={() => void exportGradients(own.length ? own : [{ name, stops }], own.length ? 'Mijn verlopen' : name).catch(oops)}>Bewaren…</button>
          {mine && <button type="button" title="Uit je lijst halen (Delete Gradient)" onClick={() => void saveGradients(own.filter((g) => g.id !== mine.id)).catch(oops)}>Verwijderen</button>}
        </div>
        <div className="fx-line">
          <span className="slider-label">Naam</span>
          <input aria-label="Naam van het verloop" value={name} onChange={(e) => setName(e.target.value)} />
          <button type="button" title="In je lijst zetten (New)" onClick={() => void save().catch(oops)}>Toevoegen</button>
        </div>
        <div className="fx-line">
          <span className="slider-label">Soort</span>
          <select aria-label="Soort verloop" title="Gradient Type" value={noise ? 'noise' : 'solid'} onChange={(e) => (e.target.value === 'noise' ? roll({ seed: 1 + Math.floor(Math.random() * 1e6), rough: 0.5, alpha: false }) : setNoise(null))}>
            <option value="solid" title="Solid">Effen kleuren</option>
            <option value="noise" title="Noise">Ruis</option>
          </select>
          {noise && <button type="button" title="Een ander willekeurig verloop (Randomize)" onClick={() => roll({ ...noise, seed: 1 + Math.floor(Math.random() * 1e6) })}>Willekeurig</button>}
        </div>
        {noise ? (
          <>
            <Slider label="Ruwheid" en="Roughness" value={Math.round(noise.rough * 100)} def={50} min={0} max={100} unit="%" onChange={(v) => roll({ ...noise, rough: v / 100 })} />
            <label className="check" title="Add Transparency"><input type="checkbox" checked={noise.alpha} onChange={(e) => roll({ ...noise, alpha: e.target.checked })} />Ook doorzichtigheid</label>
          </>
        ) : smoothable && <Slider label="Vloeiendheid" en="Smoothness" value={Math.round(smooth * 100)} def={100} min={0} max={100} unit="%" onChange={(v) => setSmooth(v / 100)} />}
        <div className="ge-bar-wrap">
          <div className="ge-row o" title="Klik om een dekkingspunt te zetten (Opacity Stop)" onPointerDown={(e) => add('o', e)} />
          <div ref={bar} className="ge-bar" style={{ background: gradientBg(stops, smooth) }}>{!noise && <>{stop('o')}{stop('c')}</>}</div>
          <div className="ge-row c" title="Klik om een kleurpunt te zetten (Color Stop)" onPointerDown={(e) => add('c', e)} />
        </div>
        {!noise && cur && (
          <div className="ge-fields" onKeyDown={(e) => { if (e.key === 'Delete' && (e.target as HTMLElement).tagName === 'BUTTON') remove(); }}>
            {sel.mid && next ? (
              <Slider label="Middelpunt" en="Midpoint" value={Math.round((cur.mid ?? 0.5) * 100)} def={50} min={5} max={95} unit="%" onChange={(v) => upd({ mid: v / 100 })} />
            ) : (
              <>
                {sel.row === 'c'
                  ? <label className="fx-line" title="Stop Color"><span className="slider-label">Kleur</span><input type="color" aria-label="Kleur van het punt" value={cur.hex} onChange={(e) => upd({ hex: e.target.value })} /></label>
                  : <Slider label="Dekking" en="Opacity" value={Math.round(cur.alpha * 100)} def={100} min={0} max={100} unit="%" onChange={(v) => upd({ alpha: v / 100 })} />}
                <Slider label="Plaats" en="Location" value={Math.round(cur.pos * 1000) / 10} def={Math.round(cur.pos * 1000) / 10} min={0} max={100} step={0.1} unit="%" onChange={(v) => place(sel.row, list, sel.i, v / 100)} />
              </>
            )}
            <button type="button" disabled={list.length < 3} title="Dit punt weghalen; je kunt het ook van de balk slepen (Delete Stop)" onClick={remove}><Icon.trash size={13} /> Punt verwijderen</button>
          </div>
        )}
        <footer>
          <button type="button" onClick={() => onClose(false)}>Annuleren</button>
          <button type="button" className="primary" onClick={() => { onChange({ name: name.trim() || 'Eigen verloop', stops, smooth }); onClose(true); }}>Klaar</button>
        </footer>
      </div>
    </Floating>
  );
}

/** Balk die het verloop toont; klik om het te bewerken. */
export function GradientField({ stops, smooth, onChange, reverse, label = 'Verloop' }: { stops: GradientStop[]; smooth?: number; reverse?: boolean; label?: string; onChange: (stops: GradientStop[], smooth: number) => void }) {
  const [edit, setEdit] = useState<GradientDef | null>(null);
  return (
    <div className="fx-line">
      <span className="slider-label">{label}</span>
      <button type="button" className="gradient-open" title="Verloop bewerken (Gradient Editor)" aria-label={`${label} bewerken`} style={{ background: gradientBg(stops, smooth, reverse) }} onClick={() => setEdit({ name: 'Eigen verloop', stops, smooth })} />
      {edit && createPortal(<GradientEditor smoothable value={edit} onChange={(g) => onChange(g.stops, g.smooth ?? 0)} onClose={(ok) => { if (!ok) onChange(edit.stops, edit.smooth ?? 0); setEdit(null); }} />, document.body)}
    </div>
  );
}
