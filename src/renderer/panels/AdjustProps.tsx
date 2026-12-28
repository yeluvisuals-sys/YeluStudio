// Instellingen van een aanpassingslaag in het Eigenschappenpaneel. Elke wijziging is meteen
// zichtbaar op de foto; één sleepbeweging wordt één stap in de geschiedenis.
import { loadCurves, saveCurves } from '../app/psFiles';
import { useMemo, useRef, useState } from 'react';
import type { DocSession } from '../doc/session';
import type { AdjustLayer } from '../../core/document';
import { ADJUST_INFO, isFill, BW_NAMES, BW_NAMES_EN, HSL_BANDS, HSL_BANDS_EN, curveFn, defaultAdjustment, resetCurvePoint, type Adjustment, type Channel, type Levels, type Pt } from '../../core/adjust';
import { loadCube } from '../app/actions';
import { AdjustIcon } from '../components/icons';
import { NumSlider } from './NumSlider';
import { TonePick } from './TonePick';
import { curveX, pickCurves, pickLevels, putPoint } from '../../core/tonePick';
import { AdjustEditor, AdjustPresets } from './AdjustEditors';
import { autoExisting } from '../doc/autoColor';
import { runTask, toast } from '../app/store';
import { useHistogram } from './HistogramPanel';
import type { Histogram } from '../components/RawDialog';

export { NumSlider };

type Of<T extends Adjustment['type']> = Extract<Adjustment, { type: T }>;

let gesture = 0;

const CHANNELS: { id: Channel; nl: string; en: string }[] = [
  { id: 'rgb', nl: 'RGB', en: 'RGB' },
  { id: 'r', nl: 'Rood', en: 'Red' },
  { id: 'g', nl: 'Groen', en: 'Green' },
  { id: 'b', nl: 'Blauw', en: 'Blue' },
];
const CH_COLOR: Record<Channel, string> = { rgb: '#d8d8d8', r: '#ff5d5d', g: '#5dd35d', b: '#6a8dff' };

/** Kleurverloop van elk kanaal: van de tegenkleur naar de kanaalkleur (zoals de assen in Lightroom Classic). */
const CH_RAMP: Record<Channel, [string, string]> = { rgb: ['#000000', '#ffffff'], r: ['#00ffff', '#ff0000'], g: ['#ff00ff', '#00ff00'], b: ['#ffff00', '#0000ff'] };

/** Een kanaal van de curve-editor: naam, kleur van de lijn en het verloop langs de assen. */
export interface CurveChannel { id: string; nl: string; en: string; color: string; ramp: [string, string] }
const RGB_CURVES: CurveChannel[] = CHANNELS.map((c) => ({ ...c, color: CH_COLOR[c.id], ramp: CH_RAMP[c.id] }));

function ChannelSelect<T extends string>({ value, onChange, list = CHANNELS as { id: T; nl: string; en: string }[] }: { value: T; onChange: (c: T) => void; list?: { id: T; nl: string; en: string; color?: string }[] }) {
  return (
    <div className="adj-row channel-row" role="radiogroup" aria-label="Kanaal" title="Kanaal (Channel)">
      <div className="channel-chips">
        {list.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={value === c.id}
            className={'channel-chip ch-' + c.id + (value === c.id ? ' sel' : '')}
            title={`${c.nl} (${c.en})`}
            onClick={() => onChange(c.id)}
          >
            <i style={{ background: c.id === 'rgb' ? 'linear-gradient(135deg,#ff5d5d,#5dd35d,#6a8dff)' : (c.color ?? CH_COLOR[c.id as Channel]) }} />
            {c.nl}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- curven ----------

const SZ = 236;

interface EditorProps<T extends Adjustment['type']> { a: Of<T>; set: (a: Adjustment) => void; doc: DocSession; layerId: string }

function CurvesEditor({ a, set, doc, layerId }: EditorProps<'curves'>) {
  const ch = useRef<Channel>('rgb');
  const { h } = useHistogram(doc, layerId);
  return (
    <>
      <CurveBox backdrop={h} curves={a.curves} onChange={(curves) => set({ ...a, curves: curves as Record<Channel, Pt[]> })} onGestureEnd={() => gesture++} onChannel={(c) => (ch.current = c)} />
      <TonePick
        doc={doc}
        layerId={layerId}
        onPick={(k, c) => {
          gesture++;
          set({ ...a, curves: pickCurves(a.curves, k, c) });
        }}
        onDrag={(c) => {
          gesture++;
          const k = ch.current, x = curveX(a.curves, k, c), y = Math.min(1, Math.max(0, curveFn(a.curves[k])(x)));
          return { move: (dy) => set({ ...a, curves: { ...a.curves, [k]: putPoint(a.curves[k], x, y - dy / 255) } }), up: () => gesture++ };
        }}
      />
      <div className="btn-row">
        <button title="Curve uit Photoshop laden, .acv (Load Preset)" onClick={() => void loadCurves().then((c) => { if (c) { gesture++; set({ ...a, curves: { ...a.curves, ...c } }); gesture++; } }, (e) => toast(String(e?.message ?? e), 'error'))}>Laden…</button>
        <button title="Deze curve bewaren als .acv, ook voor Photoshop (Save Preset)" onClick={() => void saveCurves(a.curves).catch((e) => toast(String(e?.message ?? e), 'error'))}>Bewaren…</button>
      </div>
    </>
  );
}

/** Curve-editor met kanalen (standaard RGB, rood, groen, blauw); punten van 0…1. Ook gebruikt in het RAW-venster. */
export function CurveBox<K extends string>({ curves, onChange, onGestureEnd, onChannel, channels = RGB_CURVES, unit = 255, backdrop }: { /** histogram achter de curve */ backdrop?: Histogram | null; curves: Record<K, Pt[]>; onChange: (c: Record<K, Pt[]>) => void; onChannel?: (c: K) => void; onGestureEnd?: () => void; channels?: CurveChannel[]; unit?: number }) {
  const [ch, setCh] = useState<K>(channels[0].id as K);
  const def = channels.find((c) => c.id === ch)!;
  const tint = def.id !== 'rgb' && def.id !== 'all' && def.id !== 'l';
  const [sel, setSel] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  /** de laatste twee keer dat de muis neerging: welk punt, en of het toen pas gezet werd */
  const downs = useRef<{ i: number; added: boolean }[]>([]);
  const pts = curves[ch];
  const put = (p: Pt[]) => onChange({ ...curves, [ch]: p });
  const toPt = (e: { clientX: number; clientY: number }): Pt => {
    const r = svg.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height];
  };
  const clamp = (v: number) => Math.min(1, Math.max(0, v));

  /** Sleept punt i; `start` is de puntenlijst bij het begin (ook net na het toevoegen van een punt). */
  const drag = (i: number, e: React.PointerEvent, start: Pt[], added = false) => {
    e.stopPropagation();
    e.preventDefault();
    setSel(i);
    downs.current = [...downs.current.slice(-1), { i, added }];
    const el = svg.current!;
    el.setPointerCapture(e.pointerId);
    el.focus({ preventScroll: true });
    const cur = start;
    const move = (m: PointerEvent) => {
      const [x, y] = toPt(m);
      const lo = i > 0 ? cur[i - 1][0] + 0.01 : 0;
      const hi = i < cur.length - 1 ? cur[i + 1][0] - 0.01 : 1;
      const out = cur.length > 2 && i > 0 && i < cur.length - 1 && (y < -0.12 || y > 1.12 || x < -0.12 || x > 1.12);
      const np = cur.map((p) => [...p] as Pt);
      np[i] = [Math.min(hi, Math.max(lo, x)), clamp(y)];
      put(out ? np.filter((_, k) => k !== i) : np);
      setSel(out ? null : i);
      if (!out) cur.splice(0, cur.length, ...np);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      onGestureEnd?.();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const addAt = (e: React.PointerEvent) => {
    const [x] = toPt(e);
    if (x <= 0.005 || x >= 0.995) return;
    const near = pts.findIndex((p) => Math.abs(p[0] - x) < 0.025);
    if (near >= 0) return drag(near, e, pts.map((p) => [...p] as Pt));
    const y = clamp(curveFn(pts)(x));
    const np = [...pts.map((p) => [...p] as Pt), [x, y] as Pt].sort((p, q) => p[0] - q[0]);
    put(np);
    drag(np.findIndex((p) => p[0] === x), e, np, true);
  };

  /** Dubbelklik op een punt zet het terug. Een punt dat met de eerste klik pas gezet werd, blijft staan. */
  const resetPoint = () => {
    const [first, last] = downs.current;
    if (!last || first.added || !pts[last.i]) return;
    put(resetCurvePoint(pts, last.i));
    setSel(null);
    onGestureEnd?.();
  };

  const f = curveFn(pts);
  let d = '';
  for (let k = 0; k <= 128; k++) {
    const x = k / 128;
    d += `${k ? 'L' : 'M'}${(x * SZ).toFixed(1)} ${((1 - clamp(f(x))) * SZ).toFixed(1)}`;
  }
  const hills = useMemo(() => {
    if (!backdrop) return '';
    const { r, g, b } = backdrop;
    const v = ch === 'r' ? r : ch === 'g' ? g : ch === 'b' ? b : r.map((n, i) => (n + g[i] + b[i]) / 3);
    let max = 1; // de uiterste vakjes (clipping) bepalen de schaal niet
    for (let i = 1; i < 255; i++) max = Math.max(max, v[i]);
    let p = `M0 ${SZ}`;
    for (let i = 0; i < 256; i++) p += `L${((i / 255) * SZ).toFixed(1)} ${(SZ - Math.min(1, Math.sqrt(v[i] / max)) * SZ * 0.8).toFixed(1)}`;
    return p + `L${SZ} ${SZ}Z`;
  }, [backdrop, ch]);
  const isIdent = (q: Pt[]) => q.length === 2 && q[0][0] === 0 && q[0][1] === 0 && q[1][0] === 1 && q[1][1] === 1;
  const others = channels.filter((c, i) => c.id !== ch && (i > 0 || c.id === 'l') && !isIdent(curves[c.id as K]));
  return (
    <>
      <ChannelSelect list={channels as (CurveChannel & { id: K })[]} value={ch} onChange={(c) => { setCh(c); setSel(null); onChannel?.(c); }} />
      <div className={'curve-wrap ch-' + ch} style={{ ['--ramp-lo' as any]: def.ramp[0], ['--ramp-hi' as any]: def.ramp[1] }}>
      <div className="curve-ramp-v" title="Uitvoer (Output)" />
      <svg
        ref={svg}
        className="curves"
        width={SZ}
        height={SZ}
        viewBox={`0 0 ${SZ} ${SZ}`}
        tabIndex={0}
        onPointerDown={addAt}
        onDoubleClick={resetPoint}
        onKeyDown={(e) => {
          if ((e.key === 'Delete' || e.key === 'Backspace') && sel != null && sel > 0 && sel < pts.length - 1) {
            put(pts.filter((_, k) => k !== sel));
            setSel(null);
          }
        }}
      >
        {tint && (
          <>
            <defs>
              <linearGradient id={'cv-tint-' + ch} x1="0" y1="1" x2="1" y2="0">
                <stop offset="0" stopColor={def.ramp[0]} stopOpacity={0.1} />
                <stop offset="1" stopColor={def.ramp[1]} stopOpacity={0.14} />
              </linearGradient>
            </defs>
            <rect x={0} y={0} width={SZ} height={SZ} fill={`url(#cv-tint-${ch})`} pointerEvents="none" />
          </>
        )}
        {hills && <path className="hills" d={hills} fill={def.color} pointerEvents="none" />}
        {[1, 2, 3].map((k) => (
          <g key={k} className="grid">
            <line x1={(k * SZ) / 4} y1={0} x2={(k * SZ) / 4} y2={SZ} />
            <line x1={0} y1={(k * SZ) / 4} x2={SZ} y2={(k * SZ) / 4} />
          </g>
        ))}
        <line className="diag" x1={0} y1={SZ} x2={SZ} y2={0} />
        {others.map((c) => {
          const g = curveFn(curves[c.id as K]);
          let p = '';
          for (let k = 0; k <= 64; k++) p += `${k ? 'L' : 'M'}${((k / 64) * SZ).toFixed(1)} ${((1 - clamp(g(k / 64))) * SZ).toFixed(1)}`;
          return <path key={c.id} d={p} stroke={c.color} strokeOpacity={0.4} fill="none" />;
        })}
        <path d={d} stroke={def.color} strokeWidth={1.6} fill="none" />
        {pts.map((p, i) => (
          <rect
            key={i}
            className={'pt' + (sel === i ? ' sel' : '')}
            x={p[0] * SZ - 4.5}
            y={(1 - p[1]) * SZ - 4.5}
            width={9}
            height={9}
            onPointerDown={(e) => drag(i, e, pts.map((q) => [...q] as Pt))}
          />
        ))}
      </svg>
      <div />
      <div className="curve-ramp-h" title="Invoer (Input)" />
      </div>
      <p className="hint">Klik op de lijn om een punt te zetten en sleep het. Dubbelklik op een punt om het terug te zetten. Een punt uit het vak slepen of Delete haalt het ook weg.</p>
      {sel != null && pts[sel] && (
        <div className="adj-io">
          <span title="Input">Invoer {Math.round(pts[sel][0] * unit)}{unit === 100 ? ' %' : ''}</span>
          <span title="Output">Uitvoer {Math.round(pts[sel][1] * unit)}{unit === 100 ? ' %' : ''}</span>
        </div>
      )}
    </>
  );
}

// ---------- niveaus ----------

function LevelsEditor({ a, set, doc, layerId }: EditorProps<'levels'>) {
  const [ch, setCh] = useState<Channel>('rgb');
  const l = a.levels[ch];
  const put = (p: Partial<Levels>) => {
    const n = { ...l, ...p };
    if (n.inWhite <= n.inBlack + 2 / 255) {
      if ('inBlack' in p) n.inBlack = n.inWhite - 2 / 255;
      else n.inWhite = n.inBlack + 2 / 255;
    }
    set({ ...a, levels: { ...a.levels, [ch]: n } });
  };
  return (
    <>
      <ChannelSelect value={ch} onChange={setCh} />
      <h4 title="Input Levels">Invoer</h4>
      <NumSlider label="Zwartpunt" en="Input Black" min={0} max={253} value={Math.round(l.inBlack * 255)} def={0} onChange={(v) => put({ inBlack: v / 255 })} />
      <NumSlider label="Middentonen" en="Gamma" min={0.1} max={9.99} step={0.01} value={l.gamma} def={1} onChange={(v) => put({ gamma: v })} />
      <NumSlider label="Witpunt" en="Input White" min={2} max={255} value={Math.round(l.inWhite * 255)} def={255} onChange={(v) => put({ inWhite: v / 255 })} />
      <h4 title="Output Levels">Uitvoer</h4>
      <NumSlider label="Zwart" en="Output Black" min={0} max={255} value={Math.round(l.outBlack * 255)} def={0} onChange={(v) => put({ outBlack: v / 255 })} />
      <NumSlider label="Wit" en="Output White" min={0} max={255} value={Math.round(l.outWhite * 255)} def={255} onChange={(v) => put({ outWhite: v / 255 })} />
      <TonePick
        doc={doc}
        layerId={layerId}
        onPick={(k, c) => {
          gesture++;
          set({ ...a, levels: pickLevels(a.levels, k, c) });
        }}
      />
    </>
  );
}

// ---------- HSL ----------

const BAND_HUES = [0, 30, 60, 120, 180, 240, 270, 300];

function HslEditor({ a, set }: { a: Of<'hsl'>; set: (a: Adjustment) => void }) {
  const [band, setBand] = useState(-1);
  const arr = (k: 'hue' | 'sat' | 'lum', v: number) => {
    const n = [...a[k]];
    n[band] = v;
    set({ ...a, [k]: n });
  };
  const hueTrack = 'linear-gradient(to right, hsl(180 70% 50%), hsl(270 70% 50%), hsl(0 70% 50%), hsl(90 70% 50%), hsl(180 70% 50%))';
  const h = BAND_HUES[band] ?? 0;
  const tint = (
    <label className="adj-check" title="De hele foto in één tint (Colorize)">
      <input type="checkbox" checked={!!a.tint} onChange={(e) => set({ ...a, tint: e.target.checked ? { hue: 35, sat: 25, lum: 0 } : null })} /> Inkleuren in één tint
    </label>
  );
  if (a.tint) {
    const t = a.tint, put = (p: Partial<typeof t>) => set({ ...a, tint: { ...t, ...p } });
    return (
      <>
        {tint}
        <NumSlider label="Kleurtoon" en="Hue" min={0} max={360} value={t.hue} def={35} unit="°" track="linear-gradient(to right, hsl(0 80% 50%), hsl(60 80% 50%), hsl(120 80% 50%), hsl(180 80% 50%), hsl(240 80% 50%), hsl(300 80% 50%), hsl(360 80% 50%))" onChange={(hue) => put({ hue })} />
        <NumSlider label="Verzadiging" en="Saturation" min={0} max={100} value={t.sat} def={25} track={`linear-gradient(to right, hsl(${t.hue} 0% 50%), hsl(${t.hue} 90% 50%))`} onChange={(sat) => put({ sat })} />
        <NumSlider label="Lichtheid" en="Lightness" min={-100} max={100} value={t.lum} def={0} onChange={(lum) => put({ lum })} />
      </>
    );
  }
  return (
    <>
      {tint}
      <div className="band-chips" role="tablist">
        <button className={band < 0 ? 'on' : ''} onClick={() => setBand(-1)} title="Master">Alle</button>
        {HSL_BANDS.map((n, i) => (
          <button key={n} className={band === i ? 'on' : ''} onClick={() => setBand(i)} title={`${n} (${HSL_BANDS_EN[i]})`}>
            <span className="chip" style={{ background: `hsl(${BAND_HUES[i]} 80% 50%)` }} />
          </button>
        ))}
      </div>
      <h4>{band < 0 ? 'Alle kleuren' : HSL_BANDS[band]}</h4>
      {band < 0 ? (
        <>
          <NumSlider label="Kleurtoon" en="Hue" min={-180} max={180} value={a.master.hue} def={0} unit="°" track={hueTrack} onChange={(v) => set({ ...a, master: { ...a.master, hue: v } })} />
          <NumSlider label="Verzadiging" en="Saturation" min={-100} max={100} value={a.master.sat} def={0} onChange={(v) => set({ ...a, master: { ...a.master, sat: v } })} />
          <NumSlider label="Lichtheid" en="Lightness" min={-100} max={100} value={a.master.lum} def={0} onChange={(v) => set({ ...a, master: { ...a.master, lum: v } })} />
        </>
      ) : (
        <>
          <NumSlider label="Kleurtoon" en="Hue" min={-100} max={100} value={a.hue[band]} def={0} track={`linear-gradient(to right, hsl(${h - 30} 80% 50%), hsl(${h} 80% 50%), hsl(${h + 30} 80% 50%))`} onChange={(v) => arr('hue', v)} />
          <NumSlider label="Verzadiging" en="Saturation" min={-100} max={100} value={a.sat[band]} def={0} track={`linear-gradient(to right, hsl(${h} 0% 50%), hsl(${h} 90% 50%))`} onChange={(v) => arr('sat', v)} />
          <NumSlider label="Luminantie" en="Luminance" min={-100} max={100} value={a.lum[band]} def={0} track={`linear-gradient(to right, hsl(${h} 70% 15%), hsl(${h} 70% 50%), hsl(${h} 70% 85%))`} onChange={(v) => arr('lum', v)} />
        </>
      )}
    </>
  );
}

// ---------- kleurbalans ----------

const TONES = [
  { k: 'shadows', nl: 'Schaduwen', en: 'Shadows' },
  { k: 'midtones', nl: 'Middentonen', en: 'Midtones' },
  { k: 'highlights', nl: 'Hooglichten', en: 'Highlights' },
] as const;
const AXES = [
  { nl: 'Cyaan – Rood', en: 'Cyan – Red', track: 'linear-gradient(to right, #20c0c0, #808080, #e04040)' },
  { nl: 'Magenta – Groen', en: 'Magenta – Green', track: 'linear-gradient(to right, #d040d0, #808080, #40c040)' },
  { nl: 'Geel – Blauw', en: 'Yellow – Blue', track: 'linear-gradient(to right, #d0c020, #808080, #4060e0)' },
];

function ColorBalanceEditor({ a, set }: { a: Of<'colorBalance'>; set: (a: Adjustment) => void }) {
  const [tone, setTone] = useState<(typeof TONES)[number]['k']>('midtones');
  const v = a[tone];
  return (
    <>
      <label className="adj-row" title="Tone">
        <span>Toon</span>
        <select value={tone} onChange={(e) => setTone(e.target.value as any)}>
          {TONES.map((t) => (
            <option key={t.k} value={t.k} title={t.en}>
              {t.nl}
            </option>
          ))}
        </select>
      </label>
      {AXES.map((ax, i) => (
        <NumSlider
          key={ax.nl}
          label={ax.nl}
          en={ax.en}
          min={-100}
          max={100}
          value={v[i]}
          def={0}
          track={ax.track}
          onChange={(x) => {
            const n = [...v] as [number, number, number];
            n[i] = x;
            set({ ...a, [tone]: n });
          }}
        />
      ))}
      <label className="adj-check" title="Preserve Luminosity">
        <input type="checkbox" checked={a.preserveLum} onChange={(e) => set({ ...a, preserveLum: e.target.checked })} /> Helderheid behouden
      </label>
    </>
  );
}

// ---------- zwart-wit ----------

const BW_HUES = [0, 60, 120, 180, 240, 300];
const BW_DEF = [40, 60, 40, 60, 20, 80];

function BlackWhiteEditor({ a, set }: { a: Of<'blackWhite'>; set: (a: Adjustment) => void }) {
  return (
    <>
      {BW_NAMES.map((n, i) => (
        <NumSlider
          key={n}
          label={n}
          en={BW_NAMES_EN[i]}
          min={-200}
          max={300}
          value={a.weights[i]}
          def={BW_DEF[i]}
          unit="%"
          track={`linear-gradient(to right, #000, hsl(${BW_HUES[i]} 80% 50%), #fff)`}
          onChange={(v) => {
            const w = [...a.weights] as Of<'blackWhite'>['weights'];
            w[i] = v;
            set({ ...a, weights: w });
          }}
        />
      ))}
      <label className="adj-check" title="Tint">
        <input type="checkbox" checked={a.tint} onChange={(e) => set({ ...a, tint: e.target.checked })} /> Inkleuren
      </label>
      {a.tint && (
        <>
          <NumSlider label="Kleurtoon" en="Hue" min={0} max={360} value={a.tintHue} def={35} unit="°" track="linear-gradient(to right, hsl(0 80% 50%), hsl(60 80% 50%), hsl(120 80% 50%), hsl(180 80% 50%), hsl(240 80% 50%), hsl(300 80% 50%), hsl(360 80% 50%))" onChange={(v) => set({ ...a, tintHue: v })} />
          <NumSlider label="Verzadiging" en="Saturation" min={0} max={100} value={a.tintSat} def={25} unit="%" onChange={(v) => set({ ...a, tintSat: v })} />
        </>
      )}
    </>
  );
}

// ---------- paneel ----------

export function AdjustProps({ doc, layer }: { doc: DocSession; layer: AdjustLayer }) {
  const a = layer.adjust;
  const set = (n: Adjustment) => doc.setAdjust(layer.id, n, `adjust:${layer.id}:${gesture}`);
  const info = ADJUST_INFO[a.type];
  return (
    <section
      className="adjust-props"
      onPointerDownCapture={() => gesture++}
      onKeyDownCapture={(e) => {
        if (e.key === 'Enter' || e.key === 'Tab') gesture++;
      }}
    >
      <h3 title={info.en}>
        <AdjustIcon type={a.type} size={16} /> {info.nl}
      </h3>
      {a.type === 'curves' && <CurvesEditor key={layer.id} a={a} set={set} doc={doc} layerId={layer.id} />}
      {a.type === 'levels' && (
        <>
          <LevelsEditor key={layer.id} a={a} set={set} doc={doc} layerId={layer.id} />
          <h4 title="Auto">Automatisch</h4>
          <div className="btn-row">
            {([['tone', 'Toon', 'Auto Tone: elk kanaal apart uitrekken'], ['contrast', 'Contrast', 'Auto Contrast: alle kanalen samen, kleuren blijven'], ['color', 'Kleur', 'Auto Color: uitrekken en middentonen neutraal maken']] as const).map(([k, nl, t]) => (
              <button key={k} title={t} onClick={() => void runTask('Niveaus bepalen', () => autoExisting(doc, layer, k))}>{nl}</button>
            ))}
          </div>
        </>
      )}
      <AdjustEditor doc={doc} layer={layer} set={set} />
      {a.type === 'exposure' && (
        <>
          <NumSlider label="Belichting" en="Exposure" min={-5} max={5} step={0.05} value={a.exposure} def={0} unit="EV" onChange={(v) => set({ ...a, exposure: v })} />
          <NumSlider label="Verschuiving" en="Offset" min={-0.5} max={0.5} step={0.005} value={a.offset} def={0} onChange={(v) => set({ ...a, offset: v })} />
          <NumSlider label="Gamma" en="Gamma Correction" min={0.1} max={9.99} step={0.01} value={a.gamma} def={1} onChange={(v) => set({ ...a, gamma: v })} />
        </>
      )}
      {a.type === 'hsl' && <HslEditor key={layer.id} a={a} set={set} />}
      {a.type === 'colorBalance' && <ColorBalanceEditor key={layer.id} a={a} set={set} />}
      {a.type === 'blackWhite' && <BlackWhiteEditor a={a} set={set} />}
      {a.type === 'lut' && (
        <dl>
          <dt>Bestand</dt>
          <dd>{a.name || '–'}</dd>
          <dt title="Grid Size">Rastergrootte</dt>
          <dd>
            {a.size} × {a.size} × {a.size}
          </dd>
        </dl>
      )}
      <div className="btn-row">
        {a.type === 'lut' ? (
          <button
            title="Load 3D LUT"
            onClick={async () => {
              const n = await loadCube();
              if (n) doc.setAdjust(layer.id, n, null);
            }}
          >
            Ander LUT-bestand…
          </button>
        ) : a.type === 'invert' || a.type === 'matchColor' || a.type === 'modelCurves' ? null : (
          <button title="Reset" onClick={() => doc.setAdjust(layer.id, defaultAdjustment(a.type), null)}>
            Standaard
          </button>
        )}
      </div>
      <AdjustPresets doc={doc} layer={layer} />
      <p className="hint">{isFill(a) ? 'Een vullaag ligt over de foto heen; met dekking en overvloeimodus meng je haar. Schilder zwart in het masker om de foto te laten doorkomen.' : 'Deze laag verandert de pixels eronder niet. Schilder zwart in het masker om de aanpassing plaatselijk weg te halen.'}</p>
    </section>
  );
}
