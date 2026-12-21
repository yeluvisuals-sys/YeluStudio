// Extra panelen van het RAW-venster: tooncurve, kleurmixer, puntkleur, kleurgradatie, effecten en
// kalibratie. Alle waarden gaan naar de beeldmotor; deze onderdelen tekenen alleen de bediening.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { POINT_COLOR_DEFAULTS, RAW_DEFAULTS, type GradeWheel, type PointColor, type RawSettings } from '../../shared/api';
import { CurveBox, NumSlider } from '../panels/AdjustProps';
import type { Channel, Pt } from '../../core/adjust';

type Set = (patch: Partial<RawSettings>) => void;

/** Inklapbaar onderdeel van het RAW-venster. */
export function Fold({ title, en, open: start = false, children, changed }: { title: string; en: string; open?: boolean; children: ReactNode; changed?: boolean }) {
  const [open, setOpen] = useState(start);
  // later openzetten kan (bv. als er iets gevonden wordt), dichtklappen blijft aan de gebruiker
  useEffect(() => {
    if (start) setOpen(true);
  }, [start]);
  return (
    <section className={'fold' + (open ? ' open' : '')}>
      <h3>
        <button type="button" className="fold-head" aria-expanded={open} title={en} onClick={() => setOpen((v) => !v)}>
          <span className="fold-arrow">{open ? '▾' : '▸'}</span>
          {title}
          {changed && <span className="fold-dot" title="Aangepast (Modified)" />}
        </button>
      </h3>
      {open && children}
    </section>
  );
}

const eqArr = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const changedKeys = (s: RawSettings, keys: (keyof RawSettings)[]) => keys.some((k) => !eqArr(s[k], RAW_DEFAULTS[k]));

// ---------- tooncurve ----------

const CURVE_KEYS: Record<Channel, 'pointCurve' | 'pointCurveRed' | 'pointCurveGreen' | 'pointCurveBlue'> = { rgb: 'pointCurve', r: 'pointCurveRed', g: 'pointCurveGreen', b: 'pointCurveBlue' };
const toUnit = (c: [number, number][]): Pt[] => (c.length >= 2 ? c.map(([x, y]) => [x / 255, y / 255] as Pt) : [[0, 0], [1, 1]]);
const fromUnit = (c: Pt[]): [number, number][] => {
  const out: [number, number][] = [];
  for (const [x, y] of c) {
    const px = Math.round(x * 255);
    if (out.length && px - out[out.length - 1][0] < 1) continue; // de beeldmotor wil oplopende invoer
    out.push([px, Math.round(Math.min(1, Math.max(0, y)) * 2550) / 10]);
  }
  const ident = out.length === 2 && out[0][0] === 0 && out[0][1] === 0 && out[1][0] === 255 && out[1][1] === 255;
  return ident ? [] : out.slice(0, 16);
};

export function ToneCurvePanel({ s, set }: { s: RawSettings; set: Set }) {
  const [mode, setMode] = useState<'regions' | 'points'>('regions');
  const curves = { rgb: toUnit(s.pointCurve), r: toUnit(s.pointCurveRed), g: toUnit(s.pointCurveGreen), b: toUnit(s.pointCurveBlue) };
  const split = (i: number, v: number) => {
    const n = [...s.curveSplits] as [number, number, number];
    n[i] = v;
    if (n[0] > n[1] - 5) n[i === 0 ? 0 : 1] = i === 0 ? n[1] - 5 : n[0] + 5;
    if (n[1] > n[2] - 5) n[i === 2 ? 2 : 1] = i === 2 ? n[1] + 5 : n[2] - 5;
    set({ curveSplits: n });
  };
  return (
    <Fold title="Tooncurve" en="Tone Curve" changed={changedKeys(s, ['curveHighlights', 'curveLights', 'curveDarks', 'curveShadows', 'curveSplits', 'pointCurve', 'pointCurveRed', 'pointCurveGreen', 'pointCurveBlue'])}>
      <div className="seg-buttons" role="radiogroup" aria-label="Soort tooncurve">
        <button role="radio" aria-checked={mode === 'regions'} className={mode === 'regions' ? 'on' : ''} title="Parametrische curve (Parametric Curve)" onClick={() => setMode('regions')}>
          Gebieden
        </button>
        <button role="radio" aria-checked={mode === 'points'} className={mode === 'points' ? 'on' : ''} title="Puntcurve per kanaal (Point Curve)" onClick={() => setMode('points')}>
          Punten
        </button>
      </div>
      {mode === 'regions' ? (
        <>
          <NumSlider label="Hooglichten" en="Highlights" min={-100} max={100} value={s.curveHighlights} def={0} onChange={(v) => set({ curveHighlights: v })} />
          <NumSlider label="Lichte tinten" en="Lights" min={-100} max={100} value={s.curveLights} def={0} onChange={(v) => set({ curveLights: v })} />
          <NumSlider label="Donkere tinten" en="Darks" min={-100} max={100} value={s.curveDarks} def={0} onChange={(v) => set({ curveDarks: v })} />
          <NumSlider label="Schaduwen" en="Shadows" min={-100} max={100} value={s.curveShadows} def={0} onChange={(v) => set({ curveShadows: v })} />
          <NumSlider label="Grens donker" en="Shadow split" min={10} max={45} value={s.curveSplits[0]} def={25} onChange={(v) => split(0, v)} />
          <NumSlider label="Grens midden" en="Midtone split" min={30} max={70} value={s.curveSplits[1]} def={50} onChange={(v) => split(1, v)} />
          <NumSlider label="Grens licht" en="Highlight split" min={55} max={90} value={s.curveSplits[2]} def={75} onChange={(v) => split(2, v)} />
        </>
      ) : (
        <CurveBox curves={curves} onChange={(c) => set(Object.fromEntries((Object.keys(CURVE_KEYS) as Channel[]).filter((ch) => c[ch] !== curves[ch]).map((ch) => [CURVE_KEYS[ch], fromUnit(c[ch])])))} />
      )}
    </Fold>
  );
}

// ---------- kleurmixer ----------

export const BANDS = [
  { nl: 'Rood', en: 'Red', hue: 0 },
  { nl: 'Oranje', en: 'Orange', hue: 30 },
  { nl: 'Geel', en: 'Yellow', hue: 60 },
  { nl: 'Groen', en: 'Green', hue: 120 },
  { nl: 'Aqua', en: 'Aqua', hue: 180 },
  { nl: 'Blauw', en: 'Blue', hue: 225 },
  { nl: 'Paars', en: 'Purple', hue: 275 },
  { nl: 'Magenta', en: 'Magenta', hue: 315 },
];
const hsl = (h: number, s = 80, l = 50) => `hsl(${((h % 360) + 360) % 360} ${s}% ${l}%)`;

export function MixerPanel({ s, set }: { s: RawSettings; set: Set }) {
  const [mode, setMode] = useState<'hslHue' | 'hslSat' | 'hslLum'>('hslHue');
  const modes = [
    { id: 'hslHue' as const, nl: 'Kleurtoon', en: 'Hue' },
    { id: 'hslSat' as const, nl: 'Verzadiging', en: 'Saturation' },
    { id: 'hslLum' as const, nl: 'Luminantie', en: 'Luminance' },
  ];
  const track = (b: (typeof BANDS)[number]) =>
    mode === 'hslHue'
      ? `linear-gradient(90deg, ${hsl(b.hue - 30)}, ${hsl(b.hue)}, ${hsl(b.hue + 30)})`
      : mode === 'hslSat'
        ? `linear-gradient(90deg, ${hsl(b.hue, 0)}, ${hsl(b.hue, 100)})`
        : `linear-gradient(90deg, ${hsl(b.hue, 70, 15)}, ${hsl(b.hue, 70, 50)}, ${hsl(b.hue, 70, 85)})`;
  return (
    <Fold title="Kleurmixer" en="Color Mixer (HSL)" changed={changedKeys(s, ['hslHue', 'hslSat', 'hslLum'])}>
      <div className="seg-buttons" role="radiogroup" aria-label="Kleurmixer">
        {modes.map((m) => (
          <button key={m.id} role="radio" aria-checked={mode === m.id} className={mode === m.id ? 'on' : ''} title={m.en} onClick={() => setMode(m.id)}>
            {m.nl}
          </button>
        ))}
      </div>
      {BANDS.map((b, i) => (
        <NumSlider
          key={b.en}
          label={b.nl}
          en={`${b.en} ${modes.find((m) => m.id === mode)!.en}`}
          min={-100}
          max={100}
          value={s[mode][i]}
          def={0}
          track={track(b)}
          onChange={(v) => {
            const n = [...s[mode]];
            n[i] = v;
            set({ [mode]: n });
          }}
        />
      ))}
    </Fold>
  );
}

// ---------- puntkleur ----------

/** OkLCh → sRGB-tekst, alleen om het staaltje te tekenen. */
export function lchToCss(l: number, c: number, hDeg: number): string {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_, -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_, -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_];
  const enc = lin.map((v) => {
    const x = Math.min(1, Math.max(0, v));
    return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));
  });
  return `rgb(${enc[0]} ${enc[1]} ${enc[2]})`;
}

export function PointColorPanel({ s, set, picking, onPick }: { s: RawSettings; set: Set; picking: boolean; onPick: (cb: ((lch: [number, number, number]) => void) | null) => void }) {
  const [sel, setSel] = useState(0);
  const pts = s.pointColors;
  const cur = pts[sel];
  const put = (p: Partial<PointColor>) => set({ pointColors: pts.map((q, i) => (i === sel ? { ...q, ...p } : q)) });
  const pick = () => {
    if (picking) return onPick(null);
    onPick(([lum, chroma, hue]) => {
      const n = [...pts, { lum, chroma, hue, ...POINT_COLOR_DEFAULTS }].slice(-8);
      set({ pointColors: n });
      setSel(n.length - 1);
      onPick(null);
    });
  };
  return (
    <Fold title="Puntkleur" en="Point Color" changed={pts.length > 0}>
      <div className="point-row">
        <button type="button" className={picking ? 'active' : ''} onClick={pick} title="Klik daarna op een kleur in de foto (Pick a color)">
          {picking ? 'Klik op de foto…' : pts.length ? '+ Kleur toevoegen' : '+ Kleur kiezen'}
        </button>
        {pts.map((p, i) => (
          <button
            key={i}
            type="button"
            className={'swatch' + (i === sel ? ' sel' : '')}
            style={{ background: lchToCss(p.lum, p.chroma, p.hue) }}
            title={`Puntkleur ${i + 1}. Alt-klik om weg te halen.`}
            aria-label={`Puntkleur ${i + 1}`}
            onClick={(e) => {
              if (e.altKey) {
                set({ pointColors: pts.filter((_, k) => k !== i) });
                setSel(0);
              } else setSel(i);
            }}
          />
        ))}
      </div>
      {!cur && <p className="hint">Kies een kleur in de foto (bijvoorbeeld een huidskleur, een lak of een gevel) en verschuif alleen die kleur. Maximaal 8 kleuren.</p>}
      {cur && (
        <>
          <div className="point-current">
            <span className="big" style={{ background: lchToCss(cur.lum, cur.chroma, cur.hue) }} />
            <span>
              Kleur {sel + 1} van {pts.length}
              {pts.length < 8 && <span className="dim"> · klik op een vakje om te wisselen</span>}
            </span>
          </div>
          <NumSlider label="Kleurtoon" en="Hue Shift" min={-100} max={100} value={cur.hueShift} def={0} onChange={(v) => put({ hueShift: v })} />
          <NumSlider label="Verzadiging" en="Saturation Shift" min={-100} max={100} value={cur.satShift} def={0} onChange={(v) => put({ satShift: v })} />
          <NumSlider label="Luminantie" en="Luminance Shift" min={-100} max={100} value={cur.lumShift} def={0} onChange={(v) => put({ lumShift: v })} />
          <NumSlider label="Variatie" en="Variance: − maakt de kleur gelijkmatiger" min={-100} max={100} value={cur.variance} def={0} onChange={(v) => put({ variance: v })} />
          <NumSlider label="Bereik" en="Range" min={0} max={100} value={cur.range} def={50} onChange={(v) => put({ range: v })} />
          <button type="button" className="link" onClick={() => { set({ pointColors: pts.filter((_, k) => k !== sel) }); setSel(0); }}>
            Deze kleur weghalen
          </button>
        </>
      )}
    </Fold>
  );
}

// ---------- kleurgradatie ----------

const WHEELS = [
  { key: 'gradeShadows' as const, nl: 'Schaduwen', en: 'Shadows' },
  { key: 'gradeMidtones' as const, nl: 'Middentonen', en: 'Midtones' },
  { key: 'gradeHighlights' as const, nl: 'Hooglichten', en: 'Highlights' },
  { key: 'gradeGlobal' as const, nl: 'Algemeen', en: 'Global' },
];

/** Kleurwiel: hoek = kleurtoon, afstand tot het midden = verzadiging. */
export function ColorWheel({ w, onChange, size = 150, label }: { w: GradeWheel; onChange: (w: GradeWheel) => void; size?: number; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const at = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = -(e.clientY - (r.top + r.height / 2));
    const sat = Math.min(100, (Math.hypot(dx, dy) / (r.width / 2)) * 100);
    const hue = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    onChange({ ...w, hue: Math.round(hue), sat: Math.round(sat) });
  };
  const rad = ((w.hue * Math.PI) / 180) as number;
  const x = 50 + (w.sat / 100) * 50 * Math.cos(rad);
  const y = 50 - (w.sat / 100) * 50 * Math.sin(rad);
  return (
    <div
      ref={ref}
      className="color-wheel"
      style={{ width: size, height: size }}
      role="slider"
      aria-label={label}
      aria-valuetext={`kleurtoon ${w.hue}°, verzadiging ${w.sat}`}
      tabIndex={0}
      title={`${label}: sleep voor kleurtoon en verzadiging, dubbelklik om terug te zetten`}
      onDoubleClick={() => onChange({ ...w, hue: 0, sat: 0 })}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        at(e);
      }}
      onPointerMove={(e) => e.buttons & 1 && at(e)}
      onKeyDown={(e) => {
        const d = e.shiftKey ? 10 : 1;
        if (e.key === 'ArrowLeft') onChange({ ...w, hue: (w.hue + 360 - d) % 360 });
        else if (e.key === 'ArrowRight') onChange({ ...w, hue: (w.hue + d) % 360 });
        else if (e.key === 'ArrowUp') onChange({ ...w, sat: Math.min(100, w.sat + d) });
        else if (e.key === 'ArrowDown') onChange({ ...w, sat: Math.max(0, w.sat - d) });
        else return;
        e.preventDefault();
      }}
    >
      <span className="wheel-dot" style={{ left: `${x}%`, top: `${y}%` }} />
    </div>
  );
}

export function GradingPanel({ s, set }: { s: RawSettings; set: Set }) {
  const [which, setWhich] = useState<(typeof WHEELS)[number]['key']>('gradeMidtones');
  const W = WHEELS.find((x) => x.key === which)!;
  const w = s[which];
  return (
    <Fold title="Kleurgradatie" en="Color Grading" changed={changedKeys(s, ['gradeShadows', 'gradeMidtones', 'gradeHighlights', 'gradeGlobal', 'gradeBalance', 'gradeBlending'])}>
      <div className="seg-buttons" role="radiogroup" aria-label="Kleurgradatie">
        {WHEELS.map((x) => (
          <button key={x.key} role="radio" aria-checked={which === x.key} className={which === x.key ? 'on' : ''} title={x.en} onClick={() => setWhich(x.key)}>
            {x.nl}
            {(s[x.key].sat !== 0 || s[x.key].lum !== 0) && <span className="fold-dot" />}
          </button>
        ))}
      </div>
      <div className="wheel-wrap">
        <ColorWheel w={w} label={W.nl} onChange={(n) => set({ [which]: n })} />
      </div>
      <NumSlider label="Kleurtoon" en="Hue" min={0} max={359} value={w.hue} def={0} unit="°" onChange={(v) => set({ [which]: { ...w, hue: v } })} />
      <NumSlider label="Verzadiging" en="Saturation" min={0} max={100} value={w.sat} def={0} onChange={(v) => set({ [which]: { ...w, sat: v } })} />
      <NumSlider label="Luminantie" en="Luminance" min={-100} max={100} value={w.lum} def={0} onChange={(v) => set({ [which]: { ...w, lum: v } })} />
      <NumSlider label="Overvloeien" en="Blending" min={0} max={100} value={s.gradeBlending} def={50} onChange={(v) => set({ gradeBlending: v })} />
      <NumSlider label="Balans" en="Balance" min={-100} max={100} value={s.gradeBalance} def={0} onChange={(v) => set({ gradeBalance: v })} />
    </Fold>
  );
}

// ---------- effecten, ruis, kalibratie ----------

export function EffectsPanel({ s, set }: { s: RawSettings; set: Set }) {
  return (
    <Fold title="Effecten" en="Effects" changed={changedKeys(s, ['vignetteAmount', 'grainAmount', 'glow'])}>
      <h4 title="Post-Crop Vignetting">Vignet</h4>
      <NumSlider label="Hoeveelheid" en="Vignette Amount" min={-100} max={100} value={s.vignetteAmount} def={0} onChange={(v) => set({ vignetteAmount: v })} />
      {s.vignetteAmount !== 0 && (
        <>
          <NumSlider label="Middelpunt" en="Midpoint" min={0} max={100} value={s.vignetteMidpoint} def={50} onChange={(v) => set({ vignetteMidpoint: v })} />
          <NumSlider label="Ronding" en="Roundness" min={-100} max={100} value={s.vignetteRoundness} def={0} onChange={(v) => set({ vignetteRoundness: v })} />
          <NumSlider label="Doezelaar" en="Feather" min={0} max={100} value={s.vignetteFeather} def={50} onChange={(v) => set({ vignetteFeather: v })} />
          <NumSlider label="Hooglichten" en="Highlights" min={0} max={100} value={s.vignetteHighlights} def={0} onChange={(v) => set({ vignetteHighlights: v })} />
        </>
      )}
      <h4 title="Grain">Korrel</h4>
      <NumSlider label="Hoeveelheid" en="Grain Amount" min={0} max={100} value={s.grainAmount} def={0} onChange={(v) => set({ grainAmount: v })} />
      {s.grainAmount > 0 && (
        <>
          <NumSlider label="Grootte" en="Size" min={0} max={100} value={s.grainSize} def={25} onChange={(v) => set({ grainSize: v })} />
          <NumSlider label="Ruwheid" en="Roughness" min={0} max={100} value={s.grainRoughness} def={50} onChange={(v) => set({ grainRoughness: v })} />
        </>
      )}
      <h4 title="Glow">Gloed</h4>
      <NumSlider label="Gloed" en="Glow: lichte delen stralen zacht uit" min={0} max={100} value={s.glow} def={0} onChange={(v) => set({ glow: v })} />
    </Fold>
  );
}

export function CalibrationPanel({ s, set }: { s: RawSettings; set: Set }) {
  const names = [
    { nl: 'Rood', en: 'Red Primary' },
    { nl: 'Groen', en: 'Green Primary' },
    { nl: 'Blauw', en: 'Blue Primary' },
  ];
  const put = (k: 'calibrationHue' | 'calibrationSat', i: number, v: number) => {
    const n = [...s[k]] as [number, number, number];
    n[i] = v;
    set({ [k]: n });
  };
  return (
    <Fold title="Kalibratie" en="Calibration" changed={changedKeys(s, ['shadowTint', 'calibrationHue', 'calibrationSat'])}>
      <NumSlider label="Schaduwtint" en="Shadows Tint" min={-100} max={100} value={s.shadowTint} def={0} onChange={(v) => set({ shadowTint: v })} />
      {names.map((n, i) => (
        <div key={n.en}>
          <h4 title={n.en}>Primair {n.nl.toLowerCase()}</h4>
          <NumSlider label="Kleurtoon" en={`${n.en} Hue`} min={-100} max={100} value={s.calibrationHue[i]} def={0} onChange={(v) => put('calibrationHue', i, v)} />
          <NumSlider label="Verzadiging" en={`${n.en} Saturation`} min={-100} max={100} value={s.calibrationSat[i]} def={0} onChange={(v) => put('calibrationSat', i, v)} />
        </div>
      ))}
    </Fold>
  );
}
