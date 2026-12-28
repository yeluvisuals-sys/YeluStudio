// Lokale aanpassingen in het RAW-venster: maskers (verloop, radiaal, penseel, AI) met eigen schuifregelaars.
import { useRef, useState } from 'react';
import type { GeometrySummary, LocalAdjust, LocalFrame, LocalKind, RawSettings } from '../../shared/api';
import { frameMap } from '../../core/frame';
import { toHalf } from '../../core/half';
import { ensureModel } from '../app/ai';
import { runTask, toast } from '../app/store';
import { resetOn, fillVars } from '../panels/NumSlider';

const api = () => window.yelu;
const KINDS: { kind: LocalKind; nl: string; en: string }[] = [
  { kind: 'linear', nl: 'Lineair verloop', en: 'Linear Gradient' },
  { kind: 'radial', nl: 'Radiaal verloop', en: 'Radial Gradient' },
  { kind: 'brush', nl: 'Penseel', en: 'Brush' },
  { kind: 'subject', nl: 'Onderwerp (AI)', en: 'Select Subject' },
  { kind: 'sky', nl: 'Lucht (AI)', en: 'Select Sky' },
];
const SLIDERS: { key: keyof LocalAdjust; nl: string; en: string; min: number; max: number; step?: number }[] = [
  { key: 'exposure', nl: 'Belichting', en: 'Exposure', min: -4, max: 4, step: 0.05 },
  { key: 'contrast', nl: 'Contrast', en: 'Contrast', min: -100, max: 100 },
  { key: 'highlights', nl: 'Hooglichten', en: 'Highlights', min: -100, max: 100 },
  { key: 'shadows', nl: 'Schaduwen', en: 'Shadows', min: -100, max: 100 },
  { key: 'temperature', nl: 'Temperatuur', en: 'Temperature', min: -100, max: 100 },
  { key: 'tint', nl: 'Tint', en: 'Tint', min: -100, max: 100 },
  { key: 'saturation', nl: 'Verzadiging', en: 'Saturation', min: -100, max: 100 },
  { key: 'clarity', nl: 'Helderheid', en: 'Clarity', min: -100, max: 100 },
];

export interface BrushState { radius: number; feather: number; flow: number; erase: boolean }
export const BRUSH_START: BrushState = { radius: 0.05, feather: 0.5, flow: 1, erase: false };

export const frameOf = (g: GeometrySummary | null | undefined): LocalFrame | null => (g ? { h: g.h, zoom: g.zoom, center: g.center, aspect: g.aspect, k: g.k, lens: g.lens } : null);

export function newLocal(kind: LocalKind, n: number): LocalAdjust {
  const k = KINDS.find((x) => x.kind === kind)!;
  return {
    id: Math.random().toString(36).slice(2, 10), name: `${k.nl} ${n}`, kind, enabled: true, invert: false,
    geom: kind === 'linear' ? [0.5, 0.1, 0.5, 0.5] : [0.5, 0.5, 0.25, 0.25], feather: 0.5, strokes: [], mask: '', maskW: 0, maskH: 0,
    exposure: 0, contrast: 0, highlights: 0, shadows: 0, temperature: 0, tint: 0, saturation: 0, clarity: 0,
  };
}

/** AI-masker berekenen op de voorvertoning (onderwerp of lucht). */
async function aiMask(kind: 'subject' | 'sky', img: ImageData): Promise<Pick<LocalAdjust, 'mask' | 'maskW' | 'maskH'> | null> {
  const dir = await ensureModel(kind === 'sky' ? 'skyseg' : 'birefnet-lite');
  if (!dir) return null;
  const px = new Uint16Array(img.width * img.height * 4);
  const lut = new Uint16Array(256).map((_, i) => toHalf(i / 255));
  for (let i = 0; i < px.length; i++) px[i] = lut[img.data[i]];
  return runTask(kind === 'sky' ? 'Lucht zoeken' : 'Onderwerp zoeken', async () => {
    const res = await api().engineOp('ai_prob', { w: img.width, h: img.height, kind, model: dir }, px.buffer as ArrayBuffer);
    const b = new Uint8Array(res);
    const S = Math.round(Math.sqrt(b.length));
    let bin = '';
    for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return { mask: btoa(bin), maskW: S, maskH: S };
  }, false);
}

const MODES: { mode: NonNullable<LocalAdjust['mode']>; nl: string; en: string; sign: string }[] = [
  { mode: 'add', nl: 'Optellen', en: 'Add', sign: '+' },
  { mode: 'subtract', nl: 'Aftrekken', en: 'Subtract', sign: '−' },
  { mode: 'intersect', nl: 'Alleen de overlap', en: 'Intersect', sign: '∩' },
];

export function LocalPanel({ s, set, sel, setSel, part, setPart, frame, img, brush, setBrush }: {
  s: RawSettings; set: (p: Partial<RawSettings>) => void; sel: string | null; setSel: (id: string | null) => void;
  /** gekozen onderdeel van het masker (null = het basismasker) en de huidige plaatsing van de foto */
  part: string | null; setPart: (id: string | null) => void; frame: LocalFrame | null;
  img: ImageData | null; brush: BrushState; setBrush: (b: BrushState) => void;
}) {
  const list = s.local ?? [];
  const cur = list.find((l) => l.id === sel) ?? null;
  const upd = (id: string, p: Partial<LocalAdjust>) => set({ local: list.map((l) => (l.id === id ? { ...l, ...p } : l)) });
  const make = async (kind: LocalKind, n: number) => {
    const l: LocalAdjust = { ...newLocal(kind, n), frame };
    if (kind === 'subject' || kind === 'sky') {
      if (!img) return null;
      const m = await aiMask(kind, img).catch((e) => { toast(String(e?.message ?? e), 'error'); return null; });
      if (!m) return null;
      Object.assign(l, m);
    }
    return l;
  };
  // na het wachten op AI kan de lijst veranderd zijn: altijd van de laatste instellingen vertrekken
  const latest = useRef(list);
  latest.current = list;
  const add = async (kind: LocalKind) => {
    const l = await make(kind, list.filter((x) => x.kind === kind).length + 1);
    if (!l) return;
    set({ local: [...latest.current, l] });
    setSel(l.id);
    setPart(null);
  };
  const addPart = async (kind: LocalKind) => {
    if (!cur) return;
    const id = cur.id;
    const p = await make(kind, (cur.parts?.length ?? 0) + 2);
    if (!p) return;
    p.mode = mode;
    p.name = KINDS.find((k) => k.kind === kind)!.nl;
    set({ local: latest.current.map((l) => (l.id === id ? { ...l, parts: [...(l.parts ?? []), p] } : l)) });
    setPart(p.id);
  };
  const [mode, setMode] = useState<NonNullable<LocalAdjust['mode']>>('add');
  const leaf = cur?.parts?.find((p) => p.id === part) ?? cur;
  const updLeaf = (p: Partial<LocalAdjust>) => {
    if (!cur || !leaf) return;
    upd(cur.id, leaf === cur ? p : { parts: cur.parts!.map((x) => (x.id === leaf.id ? { ...x, ...p } : x)) });
  };
  return (
    <section className="local-panel">
      <h3 title="Local Adjustments / Masks">Lokale aanpassingen</h3>
      <div className="local-add">
        {KINDS.map((k) => <button key={k.kind} title={`${k.nl} toevoegen (${k.en})`} onClick={() => void add(k.kind)}>{k.nl}</button>)}
      </div>
      {list.map((l) => (
        <div key={l.id} className={'local-row' + (l.id === sel ? ' active' : '')} onClick={() => { setSel(l.id === sel ? null : l.id); setPart(null); }}>
          <input type="checkbox" title="Aan/uit (Show)" checked={l.enabled} onClick={(e) => e.stopPropagation()} onChange={(e) => upd(l.id, { enabled: e.target.checked })} />
          <span>{l.name}</span>
          <button className="icon-btn" title="Verwijderen (Delete)" onClick={(e) => { e.stopPropagation(); set({ local: list.filter((x) => x.id !== l.id) }); if (sel === l.id) setSel(null); }}>×</button>
        </div>
      ))}
      {cur && leaf && (
        <div className="local-edit">
          <div className="local-parts" title="Mask components">
            <button className={leaf === cur ? 'active' : ''} onClick={() => setPart(null)} title="Basismasker (Base mask)">{KINDS.find((k) => k.kind === cur.kind)?.nl}</button>
            {(cur.parts ?? []).map((p) => (
              <span key={p.id} className={'local-part' + (p.id === leaf.id ? ' active' : '')}>
                <button onClick={() => setPart(p.id)} title={`${MODES.find((m) => m.mode === p.mode)?.nl} (${MODES.find((m) => m.mode === p.mode)?.en})`}>{MODES.find((m) => m.mode === p.mode)?.sign} {p.name}</button>
                <button className="icon-btn" title="Uit het masker halen (Delete)" onClick={() => { upd(cur.id, { parts: cur.parts!.filter((x) => x.id !== p.id) }); setPart(null); }}>×</button>
              </span>
            ))}
          </div>
          <div className="local-combine">
            <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} title="Hoe het volgende masker met dit masker samengaat (Add / Subtract / Intersect)">
              {MODES.map((m) => <option key={m.mode} value={m.mode}>{m.nl}</option>)}
            </select>
            <select value="" onChange={(e) => { const k = e.target.value as LocalKind; if (k) void addPart(k); }} title="Masker toevoegen aan dit masker (Add mask component)">
              <option value="">met…</option>
              {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.nl}</option>)}
            </select>
          </div>
          <p className="hint">
            {leaf.kind === 'linear' && 'Sleep in het beeld van waar het effect volledig is naar waar het ophoudt.'}
            {leaf.kind === 'radial' && 'Sleep in het beeld van het midden naar de rand.'}
            {leaf.kind === 'brush' && 'Schilder in het beeld. Gum: wegvegen.'}
            {(leaf.kind === 'subject' || leaf.kind === 'sky') && 'Masker berekend met lokale AI. Het schuift mee als je de foto daarna rechtzet of bijsnijdt.'}
          </p>
          <label className="check" title="Invert">
            <input type="checkbox" checked={leaf.invert} onChange={(e) => updLeaf({ invert: e.target.checked })} /> Omkeren
          </label>
          {leaf.kind === 'radial' && <Slide nl="Zachte rand" en="Feather" def={50} min={0} max={100} value={Math.round(leaf.feather * 100)} onChange={(v) => updLeaf({ feather: v / 100 })} />}
          {leaf.kind === 'brush' && (
            <>
              <Slide nl="Grootte" en="Size" def={BRUSH_START.radius * 100} min={1} max={30} value={Math.round(brush.radius * 100)} onChange={(v) => setBrush({ ...brush, radius: v / 100 })} />
              <Slide nl="Zachte rand" en="Feather" def={BRUSH_START.feather * 100} min={0} max={100} value={Math.round(brush.feather * 100)} onChange={(v) => setBrush({ ...brush, feather: v / 100 })} />
              <Slide nl="Doorvloei" en="Flow" def={BRUSH_START.flow * 100} min={1} max={100} value={Math.round(brush.flow * 100)} onChange={(v) => setBrush({ ...brush, flow: v / 100 })} />
              <label className="check" title="Erase">
                <input type="checkbox" checked={brush.erase} onChange={(e) => setBrush({ ...brush, erase: e.target.checked })} /> Gum
              </label>
            </>
          )}
          {SLIDERS.map((d) => (
            <Slide key={d.key} nl={d.nl} en={d.en} min={d.min} max={d.max} step={d.step} value={cur[d.key] as number} onChange={(v) => upd(cur.id, { [d.key]: v })} />
          ))}
        </div>
      )}
    </section>
  );
}

function Slide({ nl, en, def = 0, min, max, step = 1, value, onChange }: { nl: string; en: string; def?: number; min: number; max: number; step?: number; value: number; onChange: (v: number) => void }) {
  return (
    <label className="slider raw-slider" style={fillVars(min, max, value)} title={`${nl} (${en}). Dubbelklik om terug te zetten.`} onDoubleClick={resetOn(() => onChange(def))}>
      <span className="slider-label">{nl}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <input type="number" min={min} max={max} step={step} value={Number(value.toFixed(step < 1 ? 2 : 0))} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v))); }} />
    </label>
  );
}

/** Tekent en bewerkt het gekozen masker op de voorvertoning. */
export function LocalOverlay({ w, h, l: stored, frame, brush, onChange }: { w: number; h: number; l: LocalAdjust; frame: LocalFrame | null; brush: BrushState; onChange: (p: Partial<LocalAdjust>) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  // tonen in de huidige plaatsing van de foto, ook als het masker onder een andere getekend is
  const here = frameMap(stored.frame, frame, w, h), back = frameMap(frame, stored.frame, w, h);
  const scale = (() => { const a = here([0.5, 0.5]), b = here([0.51, 0.5]); return Math.hypot((b[0] - a[0]) * w, (b[1] - a[1]) * h) / (0.01 * w); })();
  const l: LocalAdjust = (() => {
    const [a, b, c, d] = stored.geom;
    const p = here([a, b]);
    if (stored.kind === 'linear') return { ...stored, geom: [...p, ...here([c, d])] };
    if (stored.kind === 'radial') return { ...stored, geom: [...p, c * scale, d * scale] };
    return { ...stored, strokes: stored.strokes.map((s) => ({ ...s, radius: s.radius * scale, pts: s.pts.map(here) })) };
  })();
  const [drag, setDrag] = useState<[number, number][] | null>(null);
  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svg.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const finish = (pts: [number, number][]) => {
    const a = pts[0], b = pts[pts.length - 1];
    if (l.kind === 'linear' && pts.length > 1) onChange({ geom: [a[0], a[1], b[0], b[1]], frame });
    else if (l.kind === 'radial' && pts.length > 1) {
      const rx = Math.max(0.01, Math.abs(b[0] - a[0]) * Math.SQRT2), ry = Math.max(0.01, Math.abs(b[1] - a[1]) * Math.SQRT2);
      const r = Math.max(rx * w, ry * h);
      onChange({ geom: [a[0], a[1], e2(rx, r / w), e2(ry, r / h)], frame });
    } else if (l.kind === 'brush') onChange({ strokes: [...stored.strokes, { pts: pts.map(back), radius: brush.radius / scale, feather: brush.feather, flow: brush.flow, erase: brush.erase }] });
  };
  // radiaal: zonder Shift een cirkel, met Shift (bij loslaten bepaald door de sleephoek) een ellips
  const e2 = (v: number, round: number) => (shift.current ? v : round);
  const shift = useRef(false);
  const sw = Math.max(w, h) / 500;
  const P = (p: number[], i: number) => [p[i] * w, p[i + 1] * h] as const;
  const live = drag && drag.length > 1 ? drag : null;
  const g = l.kind === 'linear' && live ? [live[0][0], live[0][1], live[live.length - 1][0], live[live.length - 1][1]] : l.geom;
  return (
    <svg
      ref={svg}
      className="local-overlay"
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      onPointerDown={(e) => { if (e.button !== 0) return; svg.current!.setPointerCapture(e.pointerId); shift.current = e.shiftKey; setDrag([at(e)]); }}
      onPointerMove={(e) => { if (drag) setDrag([...drag, at(e)]); }}
      onPointerUp={() => { if (drag) finish(drag); setDrag(null); }}
    >
      {l.kind === 'linear' && (() => {
        const [x0, y0] = P(g, 0), [x1, y1] = P(g, 2);
        const dx = x1 - x0, dy = y1 - y0, n = Math.hypot(dx, dy) || 1, px = (-dy / n) * Math.max(w, h), py = (dx / n) * Math.max(w, h);
        return (
          <g className="local-shape">
            <line x1={x0 - px} y1={y0 - py} x2={x0 + px} y2={y0 + py} strokeWidth={sw} />
            <line x1={x1 - px} y1={y1 - py} x2={x1 + px} y2={y1 + py} strokeWidth={sw} strokeDasharray={`${sw * 4} ${sw * 3}`} />
            <line x1={x0} y1={y0} x2={x1} y2={y1} strokeWidth={sw} />
          </g>
        );
      })()}
      {l.kind === 'radial' && !live && (
        <g className="local-shape">
          <ellipse cx={l.geom[0] * w} cy={l.geom[1] * h} rx={l.geom[2] * w} ry={l.geom[3] * h} strokeWidth={sw} />
          <ellipse cx={l.geom[0] * w} cy={l.geom[1] * h} rx={l.geom[2] * w * (1 - l.feather)} ry={l.geom[3] * h * (1 - l.feather)} strokeWidth={sw} strokeDasharray={`${sw * 4} ${sw * 3}`} />
        </g>
      )}
      {l.kind === 'radial' && live && <line className="local-shape" x1={live[0][0] * w} y1={live[0][1] * h} x2={live[live.length - 1][0] * w} y2={live[live.length - 1][1] * h} strokeWidth={sw} />}
      {l.kind === 'brush' && [...l.strokes, ...(live ? [{ pts: live, radius: brush.radius, erase: brush.erase }] : [])].map((st, i) => (
        <polyline key={i} className={'local-stroke' + (st.erase ? ' erase' : '')} points={st.pts.map((p) => `${p[0] * w},${p[1] * h}`).join(' ')} strokeWidth={st.radius * 2 * Math.max(w, h)} />
      ))}
    </svg>
  );
}
