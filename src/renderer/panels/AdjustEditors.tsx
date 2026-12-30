// Instellingen van de aanpassings- en vullagen uit fase 10, en de eigen voorinstellingen per soort.
import { useEffect, useRef, useState } from 'react';
import { defaultAdjustment, inkCurves, type Adjustment, type FillShape, type PatternRef } from '../../core/adjust';
import { INK_CURVES, inkTable } from '../../core/inks';
import { SELECTIVE_RANGES, SELECTIVE_RANGES_EN } from '../../core/adjustColor';
import { BUILTIN_PATTERNS, builtinPattern, patternPixels } from '../../core/pattern';
import type { AdjustLayer } from '../../core/document';
import type { DocSession } from '../doc/session';
import { matchToDoc, matchToFile, withTarget } from '../doc/autoColor';
import { definePattern, saveAdjustPresets, savePatterns } from '../app/library';
import { runTask, toast, ui, useUi } from '../app/store';
import { StopsEditor } from '../components/OptionsBar';
import { Icon } from '../components/icons';
import { NumSlider } from './NumSlider';
import { ArtControls } from './ArtPanel';
import { CurveBox } from './AdjustProps';

type Of<T extends Adjustment['type']> = Extract<Adjustment, { type: T }>;
type Set = (a: Adjustment) => void;
interface Props<T extends Adjustment['type']> { a: Of<T>; set: Set }

function Check({ label, en, value, onChange }: { label: string; en: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="adj-check" title={en}>
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

/** Curven per inkt (CMYK) of per Lab-kanaal. */
function ModelCurves({ a, set, doc }: Props<'modelCurves'> & { doc: DocSession }) {
  const channels = INK_CURVES[a.model];
  useUi((s) => s.proofRev);
  const ready = a.model === 'lab' || !!inkTable(doc.state.space, a.profile);
  return (
    <>
      <label className="adj-row" title="Color Model">
        <span>Werken in</span>
        <select value={a.model} onChange={(e) => set(inkCurves(e.target.value as 'cmyk' | 'lab', e.target.value === 'cmyk' ? doc.state.inkProfile : undefined))}>
          <option value="cmyk">CMYK (inkten)</option>
          <option value="lab">Lab (helderheid en kleur)</option>
        </select>
      </label>
      {!ready && <p className="hint">De inkttabel wordt geladen…</p>}
      <CurveBox key={a.model} channels={channels} unit={a.model === 'cmyk' ? 100 : 255} curves={a.curves} onChange={(curves) => set({ ...a, curves })} />
      <button title="Reset" onClick={() => set(inkCurves(a.model, a.profile))}>Standaard</button>
      <p className="hint">{a.model === 'cmyk' ? 'Lijn omhoog = meer inkt, dus donkerder. De omrekening gebeurt met het CMYK-profiel van het document.' : 'Helderheid staat los van kleur: met L maak je de foto lichter zonder dat kleuren verschuiven. Maak a en b steiler voor meer kleur.'}</p>
    </>
  );
}

const FILTERS: [string, string, string][] = [
  ['Warm (85)', 'Warming Filter (85)', '#ec8a00'],
  ['Warm (LBA)', 'Warming Filter (LBA)', '#fa9600'],
  ['Warm (81)', 'Warming Filter (81)', '#ebb113'],
  ['Koel (80)', 'Cooling Filter (80)', '#006dff'],
  ['Koel (LBB)', 'Cooling Filter (LBB)', '#005dff'],
  ['Koel (82)', 'Cooling Filter (82)', '#00b5ff'],
  ['Sepia', 'Sepia', '#ac7a33'],
  ['Onderwater', 'Underwater', '#00c2b1'],
];

function PhotoFilter({ a, set }: Props<'photoFilter'>) {
  const i = FILTERS.findIndex((f) => f[2] === a.color);
  return (
    <>
      <label className="adj-row" title="Filter">
        <span>Filter</span>
        <select value={i} onChange={(e) => +e.target.value >= 0 && set({ ...a, color: FILTERS[+e.target.value][2] })}>
          {i < 0 && <option value={-1}>Eigen kleur</option>}
          {FILTERS.map((f, k) => <option key={f[0]} value={k} title={f[1]}>{f[0]}</option>)}
        </select>
      </label>
      <label className="adj-row" title="Color">
        <span>Kleur</span>
        <input type="color" value={a.color} onChange={(e) => set({ ...a, color: e.target.value })} />
      </label>
      <NumSlider label="Dichtheid" en="Density" min={0} max={100} value={a.density} def={25} unit="%" onChange={(v) => set({ ...a, density: v })} />
      <Check label="Helderheid behouden" en="Preserve Luminosity" value={a.preserveLum} onChange={(v) => set({ ...a, preserveLum: v })} />
    </>
  );
}

const OUT = [['Rood', 'Red'], ['Groen', 'Green'], ['Blauw', 'Blue']];

function ChannelMixer({ a, set }: Props<'channelMixer'>) {
  const [out, setOut] = useState(0);
  const row = a.mono ? a.gray : a.rows[out];
  const def = (defaultAdjustment('channelMixer') as Of<'channelMixer'>);
  const d = a.mono ? def.gray : def.rows[out];
  const put = (k: number, v: number) => {
    const n = [...row] as Of<'channelMixer'>['gray'];
    n[k] = v;
    set(a.mono ? { ...a, gray: n } : { ...a, rows: a.rows.map((r, i) => (i === out ? n : r)) });
  };
  const sum = Math.round(row[0] + row[1] + row[2]);
  return (
    <>
      {!a.mono && (
        <label className="adj-row" title="Output Channel">
          <span>Uitvoerkanaal</span>
          <select value={out} onChange={(e) => setOut(+e.target.value)}>
            {OUT.map((o, i) => <option key={o[0]} value={i} title={o[1]}>{o[0]}</option>)}
          </select>
        </label>
      )}
      {OUT.map((o, i) => <NumSlider key={o[0]} label={o[0]} en={`${o[1]} Source`} min={-200} max={200} value={row[i]} def={d[i]} unit="%" onChange={(v) => put(i, v)} />)}
      <p className={'hint' + (sum > 100 ? ' warn' : '')} title="Total">Samen {sum}%{sum > 100 ? ': lichte delen kunnen uitbijten' : ''}</p>
      <NumSlider label="Vaste waarde" en="Constant" min={-200} max={200} value={row[3]} def={0} unit="%" onChange={(v) => put(3, v)} />
      <Check label="Zwart-wit" en="Monochrome" value={a.mono} onChange={(v) => set({ ...a, mono: v })} />
    </>
  );
}

const INKS = [
  ['Cyaan', 'Cyan', 'linear-gradient(to right, #e04040, #808080, #20c0c0)'],
  ['Magenta', 'Magenta', 'linear-gradient(to right, #40c040, #808080, #d040d0)'],
  ['Geel', 'Yellow', 'linear-gradient(to right, #4060e0, #808080, #d0c020)'],
  ['Zwart', 'Black', 'linear-gradient(to right, #fff, #808080, #000)'],
];
const RANGE_CSS = ['#e03030', '#e0d020', '#30b040', '#20c0c0', '#3050e0', '#d030c0', '#ffffff', '#808080', '#000000'];

function SelectiveColor({ a, set }: Props<'selectiveColor'>) {
  const [r, setR] = useState(0);
  return (
    <>
      <div className="band-chips" role="tablist">
        {SELECTIVE_RANGES.map((n, i) => (
          <button key={n} className={r === i ? 'on' : ''} onClick={() => setR(i)} title={`${n} (${SELECTIVE_RANGES_EN[i]})`}>
            <span className="chip" style={{ background: RANGE_CSS[i] }} />
          </button>
        ))}
      </div>
      <h4>{SELECTIVE_RANGES[r]}</h4>
      {INKS.map((k, i) => (
        <NumSlider key={k[0]} label={k[0]} en={k[1]} min={-100} max={100} value={a.values[r][i]} def={0} unit="%" track={k[2]} onChange={(v) => set({ ...a, values: a.values.map((row, j) => (j === r ? row.map((x, m) => (m === i ? v : x)) : row)) })} />
      ))}
      <label className="adj-row" title="Method">
        <span>Methode</span>
        <select value={a.relative ? 'r' : 'a'} onChange={(e) => set({ ...a, relative: e.target.value === 'r' })}>
          <option value="r" title="Relative">Relatief (zacht)</option>
          <option value="a" title="Absolute">Absoluut (sterk)</option>
        </select>
      </label>
    </>
  );
}

function MatchColor({ a, set, doc, id }: Props<'matchColor'> & { doc: DocSession; id: string }) {
  const docs = useUi((s) => s.docs).filter((d) => d !== doc);
  return (
    <>
      <dl>
        <dt title="Source">Voorbeeld</dt>
        <dd>{a.sourceName || 'nog niet gekozen'}</dd>
      </dl>
      <div className="btn-row">
        {docs.length > 0 && (
          <select value="" title="Een geopende foto als voorbeeld (Source)" onChange={(e) => { const s = docs.find((d) => d.id === e.target.value); if (s) void runTask('Kleuren overnemen', () => matchToDoc(doc, id, s)); }}>
            <option value="">Geopende foto…</option>
            {docs.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
          </select>
        )}
        <button
          title="Load Source Image"
          onClick={async () => {
            const p = (await window.yelu.openImageDialog())?.[0];
            if (p) void runTask('Kleuren overnemen', () => matchToFile(doc, id, p));
          }}
        >
          Foto kiezen…
        </button>
      </div>
      {a.source ? (
        <>
          <NumSlider label="Sterkte" en="Amount" min={0} max={100} value={a.amount} def={100} unit="%" onChange={(v) => set({ ...a, amount: v })} />
          <NumSlider label="Helderheid" en="Luminance" min={0} max={100} value={a.luminance} def={100} unit="%" onChange={(v) => set({ ...a, luminance: v })} />
          <NumSlider label="Kleurkracht" en="Color Intensity" min={0} max={200} value={a.intensity} def={100} unit="%" onChange={(v) => set({ ...a, intensity: v })} />
          <div className="btn-row">
            <button title="Meet deze foto opnieuw, bijvoorbeeld nadat je de lagen eronder hebt gewijzigd" onClick={() => void runTask('Kleuren meten', () => withTarget(doc, id))}>Opnieuw meten</button>
          </div>
        </>
      ) : (
        <p className="hint">Kies een foto waarvan je de sfeer wilt overnemen. Die foto zelf verandert niet.</p>
      )}
    </>
  );
}

const SHAPES: [FillShape, string, string][] = [['linear', 'Lineair', 'Linear'], ['radial', 'Radiaal', 'Radial'], ['angle', 'Hoek', 'Angle'], ['reflected', 'Gespiegeld', 'Reflected'], ['diamond', 'Ruit', 'Diamond']];

function FillGradient({ a, set }: Props<'fillGradient'>) {
  return (
    <>
      <div className="adj-stops"><StopsEditor stops={a.stops} onChange={(stops) => set({ ...a, stops })} /></div>
      <label className="adj-row" title="Style">
        <span>Vorm</span>
        <select value={a.shape} onChange={(e) => set({ ...a, shape: e.target.value as FillShape })}>
          {SHAPES.map((s) => <option key={s[0]} value={s[0]} title={s[2]}>{s[1]}</option>)}
        </select>
      </label>
      <NumSlider label="Hoek" en="Angle" min={-180} max={180} value={a.angle} def={90} unit="°" onChange={(v) => set({ ...a, angle: v })} />
      <NumSlider label="Schaal" en="Scale" min={5} max={300} value={a.scale} def={100} unit="%" onChange={(v) => set({ ...a, scale: v })} />
      <NumSlider label="Midden X" en="Center X" min={-50} max={150} value={a.x} def={50} unit="%" onChange={(v) => set({ ...a, x: v })} />
      <NumSlider label="Midden Y" en="Center Y" min={-50} max={150} value={a.y} def={50} unit="%" onChange={(v) => set({ ...a, y: v })} />
      <Check label="Omkeren" en="Reverse" value={a.reverse} onChange={(v) => set({ ...a, reverse: v })} />
      <Check label="Ruis tegen strepen" en="Dither" value={a.dither} onChange={(v) => set({ ...a, dither: v })} />
    </>
  );
}

/** Klein voorbeeld van een patroon. */
function PatternThumb({ p }: { p: PatternRef }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const g = c.getContext('2d')!;
    const { w, h, px } = patternPixels(p);
    const src = new OffscreenCanvas(w, h);
    src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
    g.fillStyle = '#c8c8c8';
    g.fillRect(0, 0, 44, 44);
    // kleine patronen herhaald, grote passend verkleind
    const k = Math.min(1, (p.data ? 44 : 22) / Math.min(w, h));
    for (let y = 0; y < 44; y += h * k) for (let x = 0; x < 44; x += w * k) g.drawImage(src, x, y, w * k, h * k);
  }, [p]);
  return <canvas ref={ref} width={44} height={44} />;
}

/** Alle patronen om uit te kiezen: ingebouwde en eigen. */
export function PatternGrid({ cur, onPick }: { cur: PatternRef; onPick: (p: PatternRef) => void }) {
  const own = useUi((s) => s.patterns);
  // een patroon uit een document dat (nog) niet in de eigen verzameling zit, blijft gewoon werken
  const list = [...BUILTIN_PATTERNS.map((p) => builtinPattern(p.id)), ...own, ...(cur.data && !own.some((p) => p.id === cur.id) ? [cur] : [])];
  return (
    <div className="pattern-grid" role="listbox" aria-label="Patroon">
      {list.map((p) => (
        <button key={p.id} role="option" aria-selected={p.id === cur.id} className={p.id === cur.id ? 'on' : ''} title={`${p.name}${p.data ? '' : ` (${BUILTIN_PATTERNS.find((b) => b.id === p.id)!.en})`}`} onClick={() => onPick(p)}>
          <PatternThumb p={p} />
        </button>
      ))}
    </div>
  );
}

function FillPattern({ a, set, doc, id }: Props<'fillPattern'> & { doc: DocSession; id: string }) {
  const own = useUi((s) => s.patterns);
  const cur = a.pattern;
  const [name, setName] = useState<string | null>(null);
  const saved = own.find((p) => p.id === cur.id);
  return (
    <>
      <PatternGrid cur={cur} onPick={(p) => set({ ...a, pattern: p })} />
      <div className="btn-row">
        <button title="Maakt een patroon van de selectie, of van de hele foto (Define Pattern)" onClick={() => void runTask('Patroon maken', async () => set({ ...a, pattern: await definePattern(doc, id) }))}>Nieuw uit foto</button>
        {saved && name === null && <button title="Rename" onClick={() => setName(saved.name)}>Naam…</button>}
        {saved && name === null && <button title="Delete Pattern" onClick={() => void savePatterns(own.filter((p) => p.id !== saved.id))}>Verwijderen</button>}
      </div>
      {saved && name !== null && (
        <form className="btn-row" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void savePatterns(own.map((p) => (p.id === saved.id ? { ...p, name: name.trim().slice(0, 80) } : p))); setName(null); }}>
          <input autoFocus value={name} aria-label="Naam van het patroon" onChange={(e) => setName(e.target.value)} />
          <button type="submit">Naam bewaren</button>
        </form>
      )}
      <NumSlider label="Schaal" en="Scale" min={5} max={1000} value={a.scale} def={100} unit="%" onChange={(v) => set({ ...a, scale: v })} />
      <NumSlider label="Hoek" en="Angle" min={-180} max={180} value={a.angle} def={0} unit="°" onChange={(v) => set({ ...a, angle: v })} />
    </>
  );
}

export function AdjustEditor({ doc, layer, set }: { doc: DocSession; layer: AdjustLayer; set: Set }) {
  const a = layer.adjust;
  switch (a.type) {
    case 'brightnessContrast':
      return (
        <>
          <NumSlider label="Helderheid" en="Brightness" min={-100} max={100} value={a.brightness} def={0} onChange={(v) => set({ ...a, brightness: v })} />
          <NumSlider label="Contrast" en="Contrast" min={-100} max={100} value={a.contrast} def={0} onChange={(v) => set({ ...a, contrast: v })} />
        </>
      );
    case 'vibrance':
      return (
        <>
          <NumSlider label="Levendigheid" en="Vibrance" min={-100} max={100} value={a.vibrance} def={0} track="linear-gradient(to right, #888, #b0705a, #ff5a20)" onChange={(v) => set({ ...a, vibrance: v })} />
          <NumSlider label="Verzadiging" en="Saturation" min={-100} max={100} value={a.saturation} def={0} track="linear-gradient(to right, #888, #b0705a, #ff5a20)" onChange={(v) => set({ ...a, saturation: v })} />
        </>
      );
    case 'photoFilter': return <PhotoFilter a={a} set={set} />;
    case 'channelMixer': return <ChannelMixer key={layer.id} a={a} set={set} />;
    case 'selectiveColor': return <SelectiveColor key={layer.id} a={a} set={set} />;
    case 'matchColor': return <MatchColor a={a} set={set} doc={doc} id={layer.id} />;
    case 'modelCurves': return <ModelCurves a={a} set={set} doc={doc} />;
    case 'invert': return <p className="hint">Maakt een negatief van alles eronder. Er valt niets in te stellen; met de dekking verzwak je het effect.</p>;
    case 'posterize': return <NumSlider label="Niveaus" en="Levels" min={2} max={255} value={a.levels} def={4} onChange={(v) => set({ ...a, levels: Math.round(v) })} />;
    case 'threshold': return <NumSlider label="Grens" en="Threshold Level" min={1} max={255} value={Math.round(a.level * 255)} def={128} track="linear-gradient(to right, #000, #fff)" onChange={(v) => set({ ...a, level: v / 255 })} />;
    case 'gradientMap':
      return (
        <>
          <div className="adj-stops"><StopsEditor stops={a.stops} onChange={(stops) => set({ ...a, stops })} /></div>
          <p className="hint">Links komt in de donkere delen, rechts in de lichte.</p>
          <Check label="Omkeren" en="Reverse" value={a.reverse} onChange={(v) => set({ ...a, reverse: v })} />
          <Check label="Ruis tegen strepen" en="Dither" value={a.dither} onChange={(v) => set({ ...a, dither: v })} />
        </>
      );
    case 'clarity':
      return (
        <>
          <NumSlider label="Sterkte" en="Clarity" min={-100} max={100} value={a.amount} def={30} onChange={(v) => set({ ...a, amount: v })} />
          <NumSlider label="Straal" en="Radius" min={0.3} max={8} step={0.1} value={a.radius} def={2} unit="%" onChange={(v) => set({ ...a, radius: v })} />
        </>
      );
    case 'dehaze': return <NumSlider label="Sterkte" en="Dehaze" min={-100} max={100} value={a.amount} def={30} onChange={(v) => set({ ...a, amount: v })} />;
    case 'shadowsHighlights':
      return (
        <>
          <h4 title="Shadows">Schaduwen</h4>
          <NumSlider label="Ophalen" en="Shadows Amount" min={0} max={100} value={a.shadows} def={35} unit="%" onChange={(v) => set({ ...a, shadows: v })} />
          <NumSlider label="Toonbereik" en="Tone" min={0} max={100} value={a.shadowTone} def={50} unit="%" onChange={(v) => set({ ...a, shadowTone: v })} />
          <h4 title="Highlights">Hooglichten</h4>
          <NumSlider label="Terughalen" en="Highlights Amount" min={0} max={100} value={a.highlights} def={0} unit="%" onChange={(v) => set({ ...a, highlights: v })} />
          <NumSlider label="Toonbereik" en="Tone" min={0} max={100} value={a.highlightTone} def={50} unit="%" onChange={(v) => set({ ...a, highlightTone: v })} />
          <h4 title="Adjustments">Afwerking</h4>
          <NumSlider label="Straal" en="Radius" min={0.3} max={8} step={0.1} value={a.radius} def={2} unit="%" onChange={(v) => set({ ...a, radius: v })} />
          <NumSlider label="Kleur" en="Color" min={-100} max={100} value={a.color} def={20} onChange={(v) => set({ ...a, color: v })} />
          <NumSlider label="Middentonen" en="Midtone Contrast" min={-100} max={100} value={a.midtone} def={0} onChange={(v) => set({ ...a, midtone: v })} />
        </>
      );
    case 'grain':
      return (
        <>
          <NumSlider label="Hoeveelheid" en="Amount" min={0} max={100} value={a.amount} def={25} onChange={(v) => set({ ...a, amount: v })} />
          <NumSlider label="Grootte" en="Size" min={0} max={100} value={a.size} def={25} onChange={(v) => set({ ...a, size: v })} />
          <NumSlider label="Ruwheid" en="Roughness" min={0} max={100} value={a.roughness} def={50} onChange={(v) => set({ ...a, roughness: v })} />
          <Check label="Gekleurde korrel" en="Color Grain" value={a.color} onChange={(v) => set({ ...a, color: v })} />
          <p className="hint">Beoordeel korrel op 100% zoom: uitgezoomd middelt ze uit.</p>
        </>
      );
    case 'fillColor':
      return (
        <label className="adj-row" title="Color">
          <span>Kleur</span>
          <input type="color" value={a.color} onChange={(e) => set({ ...a, color: e.target.value })} />
          <button title="Use Foreground Color" onClick={() => set({ ...a, color: ui().fg })}>Voorgrondkleur</button>
        </label>
      );
    case 'fillGradient': return <FillGradient a={a} set={set} />;
    case 'fillArt': return <ArtControls compact a={a} doc={doc} set={(n, step) => (step ? doc.setAdjust(layer.id, n, null) : set(n))} />;
    case 'fillPattern': return <FillPattern a={a} set={set} doc={doc} id={layer.id} />;
    default: return null;
  }
}

// ---------- eigen voorinstellingen ----------

/** Bewaarde instellingen van deze soort aanpassing: kiezen, bewaren, verwijderen. */
export function AdjustPresets({ doc, layer }: { doc: DocSession; layer: AdjustLayer }) {
  const all = useUi((s) => s.adjustPresets);
  const a = layer.adjust;
  const [name, setName] = useState<string | null>(null);
  const [picked, setPicked] = useState('');
  if (a.type === 'invert') return null;
  const list = all.filter((p) => p.adjust.type === a.type);
  // bij kleur afstemmen hoort de meting van deze foto niet bij de voorinstelling
  const apply = (p: Adjustment): Adjustment => (p.type === 'matchColor' && a.type === 'matchColor' ? { ...p, target: a.target } : structuredClone(p));
  const same = (p: Adjustment) => JSON.stringify(apply(p)) === JSON.stringify(a);
  const cur = list.find((p) => p.id === picked && same(p.adjust)) ?? list.find((p) => same(p.adjust));
  const save = async () => {
    const n = name!.trim().slice(0, 80);
    setName(null);
    if (!n) return;
    const old = list.find((p) => p.name.toLowerCase() === n.toLowerCase());
    const id = old?.id ?? crypto.randomUUID();
    const p = { id, name: n, adjust: structuredClone(a) };
    try {
      await saveAdjustPresets(old ? all.map((x) => (x.id === id ? p : x)) : [...all, p]);
      setPicked(id);
    } catch (e: any) {
      toast('De voorinstelling kon niet bewaard worden: ' + (e?.message ?? e), 'error');
    }
  };
  return (
    <div className="adj-presets">
      <h4 title="Presets">Eigen voorinstellingen</h4>
      <div className="btn-row">
        <select
          value={cur?.id ?? ''}
          aria-label="Voorinstelling"
          disabled={!list.length}
          onChange={(e) => {
            const p = list.find((x) => x.id === e.target.value);
            if (!p) return;
            setPicked(p.id);
            doc.setAdjust(layer.id, apply(p.adjust), null);
          }}
        >
          <option value="">{list.length ? 'Kiezen…' : 'Nog geen bewaard'}</option>
          {list.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {name === null && <button title="Save Preset" onClick={() => setName(cur?.name ?? '')}>Bewaren…</button>}
        {cur && name === null && <button className="icon-btn" title="Voorinstelling verwijderen (Delete Preset)" onClick={() => void saveAdjustPresets(all.filter((p) => p.id !== cur.id))}><Icon.trash size={14} /></button>}
      </div>
      {name !== null && (
        <form className="btn-row" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input autoFocus placeholder="Naam" aria-label="Naam van de voorinstelling" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setName(null); } }} />
          <button type="submit">Voorinstelling bewaren</button>
        </form>
      )}
    </div>
  );
}
