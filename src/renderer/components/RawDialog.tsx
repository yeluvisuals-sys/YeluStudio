// RAW ontwikkelen: een groot venster met voorvertoning, histogram en de schuifregelaars die
// fotografen kennen. Bij openen maakt het een document met een RAW-laag; bij bewerken
// ontwikkelt het de RAW-laag opnieuw. Het originele RAW-bestand wordt nooit gewijzigd.
import { recordStep } from '../app/automation';
import { ensureRawClean, makeRawClean, rawCleanReady } from '../app/rawAi';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LocalOverlay, LocalPanel, frameOf, type BrushState, BRUSH_START } from './LocalPanel';
import { activeDoc, runTask, setUi, toast, ui, useUi } from '../app/store';
import { resetOn, fillVars } from '../panels/NumSlider';
import { addDoc } from '../app/actions';
import { DocSession } from '../doc/session';
import { find } from '../../core/document';
import { fromHalf } from '../../core/half';
import { RAW_DEFAULTS, type GeometrySettings, type GeometrySummary, type RawInfo, type RawRender, type RawSettings } from '../../shared/api';
import { GeometryControls, GuideOverlay } from './GeometryPanel';
import { CalibrationPanel, EffectsPanel, GradingPanel, MixerPanel, PointColorPanel, ToneCurvePanel } from './RawLook';
import { Icon } from './icons';
import { PresetsPanel } from './RawPresets';
import { neutralAt } from '../app/wbPick';

const api = () => window.yelu;

export type RawJob = { mode: 'open'; path: string } | { mode: 'edit'; docId: string; layerId: string };

/** half float (bits) → 0…255 in één opzoektabel */
let TO_BYTE: Uint8Array | null = null;
function toByteTable() {
  if (!TO_BYTE) {
    TO_BYTE = new Uint8Array(65536);
    for (let h = 0; h < 65536; h++) {
      const v = fromHalf(h);
      TO_BYTE[h] = Number.isFinite(v) ? Math.max(0, Math.min(255, Math.round(v * 255))) : 0;
    }
  }
  return TO_BYTE;
}

/** Van ontwikkelde pixels (half float) naar 8-bit RGBA voor het scherm. */
export function toImageData(r: RawRender): ImageData {
  const t = toByteTable();
  const src = new Uint16Array(r.pixels);
  const out = new ImageData(r.w, r.h);
  const d = out.data;
  for (let i = 0; i < src.length; i += 4) {
    d[i] = t[src[i]];
    d[i + 1] = t[src[i + 1]];
    d[i + 2] = t[src[i + 2]];
    d[i + 3] = 255;
  }
  return out;
}

export interface Histogram {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  /** aandeel pixels met een kanaal op 255 / alle kanalen op 0 */
  highClip: number;
  lowClip: number;
}

export function histogram(img: ImageData): Histogram {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const d = img.data;
  let hi = 0;
  let lo = 0;
  for (let i = 0; i < d.length; i += 4) {
    r[d[i]]++;
    g[d[i + 1]]++;
    b[d[i + 2]]++;
    if (d[i] === 255 || d[i + 1] === 255 || d[i + 2] === 255) hi++;
    else if (d[i] === 0 && d[i + 1] === 0 && d[i + 2] === 0) lo++;
  }
  const n = d.length / 4 || 1;
  return { r, g, b, highClip: hi / n, lowClip: lo / n };
}

export function HistogramView({ h, height = 96 }: { h: Histogram | null; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    const W = c.width;
    const H = c.height;
    ctx.clearRect(0, 0, W, H);
    if (!h) return;
    // de hoogste piek bepaalt de schaal, maar de uiterste vakjes (clipping) tellen niet mee
    let max = 1;
    for (const ch of [h.r, h.g, h.b]) for (let i = 1; i < 255; i++) max = Math.max(max, ch[i]);
    ctx.globalCompositeOperation = 'lighter';
    const draw = (ch: Uint32Array, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let i = 0; i < 256; i++) ctx.lineTo((i / 255) * W, H - Math.min(1, Math.sqrt(ch[i] / max)) * (H - 2));
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fill();
    };
    draw(h.r, 'rgba(200,70,70,0.75)');
    draw(h.g, 'rgba(70,180,90,0.75)');
    draw(h.b, 'rgba(80,110,220,0.75)');
    ctx.globalCompositeOperation = 'source-over';
  }, [h]);
  return <canvas ref={ref} className="histogram" width={256} height={height} />;
}

type NumKey = { [K in keyof RawSettings]-?: RawSettings[K] extends number ? K : never }[keyof RawSettings];

interface SliderDef {
  key: NumKey;
  label: string;
  en: string;
  min: number;
  max: number;
  step?: number;
  unit?: string;
}

const GROUPS: { title: string; en: string; sliders: SliderDef[] }[] = [
  {
    title: 'Licht',
    en: 'Light',
    sliders: [
      { key: 'exposure', label: 'Belichting', en: 'Exposure', min: -5, max: 5, step: 0.05, unit: 'EV' },
      { key: 'contrast', label: 'Contrast', en: 'Contrast', min: -100, max: 100 },
      { key: 'highlights', label: 'Hooglichten', en: 'Highlights', min: -100, max: 100 },
      { key: 'shadows', label: 'Schaduwen', en: 'Shadows', min: -100, max: 100 },
      { key: 'whites', label: 'Witten', en: 'Whites', min: -100, max: 100 },
      { key: 'blacks', label: 'Zwarten', en: 'Blacks', min: -100, max: 100 },
    ],
  },
  {
    title: 'Uitstraling',
    en: 'Presence',
    sliders: [
      { key: 'texture', label: 'Textuur', en: 'Texture', min: -100, max: 100 },
      { key: 'clarity', label: 'Helderheid', en: 'Clarity', min: -100, max: 100 },
      { key: 'dehaze', label: 'Nevel verwijderen', en: 'Dehaze', min: -100, max: 100 },
      { key: 'vibrance', label: 'Levendigheid', en: 'Vibrance', min: -100, max: 100 },
      { key: 'saturation', label: 'Verzadiging', en: 'Saturation', min: -100, max: 100 },
    ],
  },
  {
    title: 'Verscherpen',
    en: 'Sharpening',
    sliders: [
      { key: 'sharpenAmount', label: 'Hoeveelheid', en: 'Amount', min: 0, max: 150 },
      { key: 'sharpenRadius', label: 'Straal', en: 'Radius', min: 0.5, max: 3, step: 0.1, unit: 'px' },
      { key: 'sharpenDetail', label: 'Detail', en: 'Detail', min: 0, max: 100 },
      { key: 'sharpenMasking', label: 'Maskeren', en: 'Masking', min: 0, max: 100 },
    ],
  },
  {
    title: 'Ruisreductie',
    en: 'Noise Reduction',
    sliders: [
      { key: 'denoise', label: 'Ruis verwijderen', en: 'Denoise (measures the noise level itself)', min: 0, max: 100 },
      { key: 'noiseLuminance', label: 'Luminantie', en: 'Luminance', min: 0, max: 100 },
      { key: 'noiseLuminanceDetail', label: 'Detail luminantie', en: 'Luminance Detail', min: 0, max: 100 },
      { key: 'noiseColor', label: 'Kleur', en: 'Color', min: 0, max: 100 },
      { key: 'noiseColorDetail', label: 'Detail kleur', en: 'Color Detail', min: 0, max: 100 },
    ],
  },
];

const WB_PRESETS: { id: string; label: string; en: string; t: number; tint: number }[] = [
  { id: 'shot', label: 'Zoals opgenomen', en: 'As Shot', t: 0, tint: 0 },
  { id: 'daylight', label: 'Daglicht', en: 'Daylight', t: 5500, tint: 10 },
  { id: 'cloudy', label: 'Bewolkt', en: 'Cloudy', t: 6500, tint: 10 },
  { id: 'shade', label: 'Schaduw', en: 'Shade', t: 7500, tint: 10 },
  { id: 'tungsten', label: 'Gloeilamp', en: 'Tungsten', t: 2850, tint: 0 },
  { id: 'fluorescent', label: 'TL-licht', en: 'Fluorescent', t: 3800, tint: 21 },
  { id: 'flash', label: 'Flits', en: 'Flash', t: 5500, tint: 0 },
];

function RawSlider({ d, value, onChange }: { d: SliderDef; value: number; onChange: (v: number) => void }) {
  const def = RAW_DEFAULTS[d.key];
  const step = d.step ?? 1;
  return (
    <label className="slider raw-slider" style={fillVars(d.min, d.max, value)} title={`${d.label} (${d.en}). Dubbelklik om terug te zetten.`} onDoubleClick={resetOn(() => onChange(def))}>
      <span className="slider-label">{d.label}</span>
      <input type="range" min={d.min} max={d.max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <input
        type="number"
        min={d.min}
        max={d.max}
        step={step}
        value={Number(value.toFixed(step < 1 ? 2 : 0))}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(Math.max(d.min, Math.min(d.max, v)));
        }}
      />
      <span className="unit">{d.unit ?? ''}</span>
    </label>
  );
}

/** Grootte van de voorvertoning: de lange zijde, scherp genoeg voor het venster maar snel. */
const PREVIEW_LONG = 1600;
/** Tussenversie tijdens slepen: een kwart van de pixels, dus ongeveer vier keer sneller. */
const PREVIEW_DRAFT = 800;
/** Zo lang moet het stil zijn (ms) voor de scherpe voorvertoning volgt. */
const SETTLE_MS = 180;

export function RawDialog() {
  const job = useUi((s) => s.rawJob);
  const [path, setPath] = useState<string | null>(null);
  const [info, setInfo] = useState<RawInfo | null>(null);
  const [settings, setSettings] = useState<RawSettings>(RAW_DEFAULTS);
  const [img, setImg] = useState<ImageData | null>(null);
  const [before, setBefore] = useState<ImageData | null>(null);
  const [showBefore, setShowBefore] = useState(false);
  const [clipping, setClipping] = useState(false);
  const [grid, setGrid] = useState(false);
  const [summary, setSummary] = useState<GeometrySummary | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const seq = useRef(0);
  const [localSel, setLocalSel] = useState<string | null>(null);
  const [localPart, setLocalPart] = useState<string | null>(null);
  // ingebouwde voorvertoning van de camera, getoond tot de eerste eigen ontwikkeling klaar is
  const [camera, setCamera] = useState<string | null>(null);
  // AI-ruis: staat de ruisvrije versie klaar, of hoe ver is ze (0…1)
  const [clean, setClean] = useState<boolean | number>(false);
  const cleanFrom = useRef({ t: 0, f: 0 });
  const cleanStop = useRef<AbortController | null>(null);
  useEffect(() => () => cleanStop.current?.abort(), []);
  const [brush, setBrush] = useState<BrushState>(BRUSH_START);
  const localBase = (settings.local ?? []).find((l) => l.id === localSel) ?? null;
  const localCur = localBase?.parts?.find((p) => p.id === localPart) ?? localBase;
  const [picker, setPicker] = useState<((lch: [number, number, number]) => void) | null>(null);
  // pipet voor de witbalans: klik op iets dat grijs of wit hoort te zijn
  const [wbPick, setWbPick] = useState(false);
  const pickRef = useRef(false);
  const onPick = (cb: ((lch: [number, number, number]) => void) | null) => {
    setWbPick(false);
    pickRef.current = !!cb;
    setPicker(() => cb);
  };
  /** klik op de voorvertoning tijdens 'Kleur kiezen': gemiddelde van 5×5 pixels, als OkLCh */
  const pickAt = async (e: React.PointerEvent<HTMLDivElement>) => {
    const c = canvas.current;
    if (!c || !img || !(picker || wbPick)) return;
    const r = c.getBoundingClientRect();
    const x = Math.round(((e.clientX - r.left) / r.width) * img.width);
    const y = Math.round(((e.clientY - r.top) / r.height) * img.height);
    if (wbPick) {
      if (!path) return;
      setWbPick(false);
      pickRef.current = false;
      const r = await runTask('Witbalans meten', () => neutralAt(path, latest.current, temp, tint, x / img.width, y / img.height));
      if (r) set({ temperature: r.temperature, tint: r.tint });
      else if (r === null) toast('Die plek is te licht of te donker om te meten. Klik op iets grijs of wits dat niet uitgebeten is.', 'warning');
      return;
    }
    if (!picker) return;
    const acc = [0, 0, 0];
    let n = 0;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const px = Math.min(img.width - 1, Math.max(0, x + dx));
        const py = Math.min(img.height - 1, Math.max(0, y + dy));
        const i = (py * img.width + px) * 4;
        for (let k = 0; k < 3; k++) acc[k] += img.data[i + k];
        n++;
      }
    const out = await api().engineOp('oklch', { space: 'srgb', r: acc[0] / n / 255, g: acc[1] / n / 255, b: acc[2] / n / 255 }, new ArrayBuffer(0));
    const f = new Float32Array(out);
    picker([f[0], f[1], f[2]]);
  };

  const close = () => setUi({ dialog: null, rawJob: null });

  // 1. bestand bepalen en inlezen
  useEffect(() => {
    if (!job) return;
    (async () => {
      let p: string | null = null;
      let start = RAW_DEFAULTS;
      if (job.mode === 'open') p = job.path;
      else {
        const d = ui().docs.find((x) => x.id === job.docId);
        const f = d && find(d.state.layers, job.layerId);
        if (!d || !f || f.layer.kind !== 'pixel' || !f.layer.raw) return close();
        start = { ...RAW_DEFAULTS, ...f.layer.raw.settings, geometry: { ...RAW_DEFAULTS.geometry, ...f.layer.raw.settings.geometry } };
        p = await api().sessionSourcePath(d.id);
        if (!p) {
          toast('Het originele RAW-bestand is niet meer bij dit document bewaard.', 'error');
          return close();
        }
      }
      void api().rawPreview(p).then((j) => {
        if (j) setCamera(URL.createObjectURL(new Blob([j as BlobPart], { type: 'image/jpeg' })));
      }).catch(() => undefined);
      const i = await runTask('RAW-bestand inlezen', () => api().rawOpen(p!), false);
      if (!i) return close();
      setClean(await rawCleanReady(p).catch(() => false));
      setSettings(start);
      setInfo(i);
      setPath(p);
    })();
  }, [job]);

  // 2. voorvertoning na elke wijziging. Er loopt hooguit één berekening tegelijk: verandert er iets
  // terwijl ze loopt, dan volgt daarna één nieuwe met de laatste instellingen. Zo stapelen
  // verzoeken zich niet op bij slepen (kleurwielen, schuiven) en blijft het beeld meteen volgen.
  // Tijdens slepen rekenen we een kleinere tussenversie (snel), en zodra het even stil is de scherpe.
  const latest = useRef(settings);
  latest.current = settings;
  const inFlight = useRef(false);
  const again = useRef(false);
  const lastChange = useRef(0);
  const changeGap = useRef(Infinity);
  const wake = useRef<(() => void) | null>(null);
  const renderPreview = useRef<() => void>(() => {});
  renderPreview.current = async () => {
    if (!path) return;
    if (inFlight.current) {
      again.current = true;
      return;
    }
    inFlight.current = true;
    setBusy(true);
    const my = seq.current;
    try {
      let sharp = false;
      do {
        again.current = false;
        const dragging = changeGap.current < SETTLE_MS && performance.now() - lastChange.current < SETTLE_MS;
        try {
          const r = await api().rawRender(path, latest.current, 'srgb', dragging ? PREVIEW_DRAFT : PREVIEW_LONG);
          if (my !== seq.current) return;
          setImg(toImageData(r));
          setSummary(r.geometry);
          setError(null);
          sharp = !dragging;
        } catch (e: any) {
          if (my === seq.current && !again.current) setError(e?.message ?? String(e));
          sharp = true;
        }
        // tussenversie getoond en niets nieuws: wacht tot het stil is en reken dan de scherpe
        if (!again.current && !sharp && my === seq.current) {
          const wait = SETTLE_MS - (performance.now() - lastChange.current);
          if (wait > 0 && changeGap.current < SETTLE_MS)
            await new Promise<void>((r) => {
              const t = setTimeout(() => { wake.current = null; r(); }, wait);
              wake.current = () => { clearTimeout(t); wake.current = null; r(); };
            });
          again.current = true;
        }
      } while (again.current && my === seq.current);
    } finally {
      inFlight.current = false;
      if (my === seq.current) setBusy(false);
    }
  };
  useEffect(() => {
    if (!path || !info) return;
    const now = performance.now();
    changeGap.current = now - lastChange.current;
    lastChange.current = now;
    const t = setTimeout(() => renderPreview.current(), inFlight.current ? 0 : 30);
    return () => clearTimeout(t);
  }, [path, info, settings]);
  // muis losgelaten: niet wachten op de stilte, meteen de scherpe voorvertoning
  useEffect(() => {
    const up = () => {
      changeGap.current = Infinity;
      wake.current?.();
    };
    window.addEventListener('pointerup', up, true);
    return () => window.removeEventListener('pointerup', up, true);
  }, []);
  useEffect(() => {
    seq.current++;
  }, [path]);
  useEffect(() => () => { if (camera) URL.revokeObjectURL(camera); }, [camera]);

  // "voor" = standaardinstellingen, één keer
  useEffect(() => {
    if (!path || !info || before) return;
    api()
      .rawRender(path, RAW_DEFAULTS, 'srgb', PREVIEW_LONG)
      .then((r) => setBefore(toImageData(r)))
      .catch(() => undefined);
  }, [path, info]);

  const hist = useMemo(() => (img ? histogram(img) : null), [img]);

  // tekenen (met clippingwaarschuwing: rood = uitgebeten licht, blauw = dichtgelopen zwart)
  useEffect(() => {
    const c = canvas.current;
    const src = showBefore && before ? before : img;
    if (!c || !src) return;
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    if (clipping && !showBefore) {
      const copy = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
      const d = copy.data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] >= 254 || d[i + 1] >= 254 || d[i + 2] >= 254) {
          d[i] = 255;
          d[i + 1] = 40;
          d[i + 2] = 40;
        } else if (d[i] <= 1 && d[i + 1] <= 1 && d[i + 2] <= 1) {
          d[i] = 40;
          d[i + 1] = 90;
          d[i + 2] = 255;
        }
      }
      ctx.putImageData(copy, 0, 0);
    } else ctx.putImageData(src, 0, 0);
  }, [img, before, showBefore, clipping]);

  // sneltoetsen in het venster: \ = voor/na, J = clipping, Esc = annuleren
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' && (e.target as HTMLInputElement).type === 'number') return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (pickRef.current) {
          pickRef.current = false;
          setPicker(null);
          setWbPick(false);
        } else close();
      } else if (e.key === '\\') {
        e.preventDefault();
        setShowBefore((v) => !v);
      } else if (e.key.toLowerCase() === 'j' && !e.ctrlKey) {
        e.preventDefault();
        setClipping((v) => !v);
      } else if (e.key.toLowerCase() === 'g' && !e.ctrlKey) {
        e.preventDefault();
        setGrid((v) => !v);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  if (!job) return null;
  const set = (patch: Partial<RawSettings>) => setSettings((s) => ({ ...s, ...patch }));
  const setGeo = (patch: Partial<GeometrySettings>) => setSettings((s) => ({ ...s, geometry: { ...s.geometry, ...patch } }));
  const temp = settings.temperature || info?.asShotTemperature || 5500;
  const tint = settings.temperature ? settings.tint : (info?.asShotTint ?? 0);
  const preset =
    settings.temperature === 0 ? 'shot' : (WB_PRESETS.find((p) => p.t === settings.temperature && p.tint === settings.tint)?.id ?? 'custom');

  // één keer rekenen, daarna is de sterkte vrij te kiezen
  const startClean = async () => {
    if (!path || typeof clean === 'number') return;
    const ctl = new AbortController();
    cleanStop.current = ctl;
    setClean(0);
    try {
      cleanFrom.current = { t: 0, f: 0 };
      const ok = await makeRawClean(path, (f) => {
        if (!cleanFrom.current.t) cleanFrom.current = { t: performance.now(), f };
        setClean(f);
      }, ctl.signal);
      setClean(ok);
      if (ok) setSettings((s) => ({ ...s, aiDenoise: s.aiDenoise || 80 }));
    } catch (e: any) {
      setClean(false);
      if (e?.name !== 'AbortError') toast(`Ruis verwijderen met AI is niet gelukt: ${e?.message ?? e}`, 'error');
    }
  };
  // resterende tijd, zodra er genoeg gemeten is
  const c0 = cleanFrom.current;
  const left = typeof clean === 'number' && c0.t && clean > c0.f + 0.01 ? (((performance.now() - c0.t) / (clean - c0.f)) * (1 - clean)) / 60000 : 0;
  const cleanLeft = left > 0 ? `, nog ${left < 1 ? 'minder dan een minuut' : `${Math.ceil(left)} min`}` : '';
  const aiNoise =
    clean === true ? (
      <RawSlider d={{ key: 'aiDenoise', label: 'AI-sterkte', en: 'AI Denoise Amount', min: 0, max: 100 }} value={settings.aiDenoise} onChange={(v) => set({ aiDenoise: v })} />
    ) : clean === false ? (
      <button type="button" className="ai-noise" onClick={startClean} title="Haalt ruis weg uit het RAW-beeld zelf, met een AI-model op deze computer (AI Denoise). Eén keer rekenen, daarna kies je de sterkte.">
        Ruis verwijderen met AI
      </button>
    ) : (
      <div className="ai-noise busy">
        <progress value={clean} max={1} />
        <span>
          {Math.round(clean * 100)}%{cleanLeft}
        </span>
        <button type="button" onClick={() => cleanStop.current?.abort()} title="Stopt; wat al berekend is blijft staan (Cancel)">
          Stoppen
        </button>
      </div>
    );

  const apply = async () => {
    if (!path || !info) return;
    const s = settings;
    close();
    if (job.mode === 'open') {
      const space = ui().prefs.defaultSpace;
      const gpu = ui().gpu;
      if (!gpu) return;
      const d = await runTask('RAW ontwikkelen', async (_p, signal) => {
        await ensureRawClean(path, s, _p, signal);
        const r = await api().rawRender(path, s, space, null);
        if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
        return DocSession.fromRaw(gpu, api(), path, r, space, s);
      });
      if (d) addDoc(d);
    } else {
      const d = ui().docs.find((x) => x.id === job.docId);
      if (!d) return;
      recordStep({ type: 'raw', nl: 'RAW-instellingen', settings: structuredClone(s) });
      await runTask('RAW opnieuw ontwikkelen', async (_p, signal) => {
        await ensureRawClean(path, s, _p, signal);
        const r = await api().rawRender(path, s, d.state.space, null);
        if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
        await d.applyRaw(job.layerId, r, s, signal);
      });
    }
  };

  const name = job.mode === 'open' ? job.path.split(/[\\/]/).pop() : (activeDoc()?.title ?? '');
  return (
    <div className="modal-back">
      <div className="modal raw-dialog" role="dialog" aria-modal aria-label="RAW ontwikkelen">
        <header title="Develop RAW">
          <h2>
            RAW ontwikkelen <span className="dim">— {name}</span>
          </h2>
          <button className="icon-btn" onClick={close} title="Sluiten (Close)">
            <Icon.close size={16} />
          </button>
        </header>
        <div className="raw-body">
          <div className="raw-preview">
            {img ? (
              <div className="preview-stack">
                <canvas ref={canvas} />
                {!showBefore && localCur && localCur.kind !== 'subject' && localCur.kind !== 'sky' && (
                  <LocalOverlay w={img.width} h={img.height} l={localCur} frame={frameOf(summary)} brush={brush} onChange={(p) => set({ local: (settings.local ?? []).map((l) => (l.id === localCur.id ? { ...l, ...p } : { ...l, parts: l.parts?.map((x) => (x.id === localCur.id ? { ...x, ...p } : x)) })) })} />
                )}
                {!showBefore && !localCur && <GuideOverlay w={img.width} h={img.height} g={settings.geometry} summary={summary} grid={grid} onGuides={(guides) => setGeo({ guides })} />}
                {(picker || wbPick) && <div className="pick-overlay" title={wbPick ? 'Klik op iets dat grijs of wit hoort te zijn (Esc om te stoppen)' : 'Klik op de kleur die je wilt aanpassen (Esc om te stoppen)'} onPointerDown={pickAt} />}
              </div>
            ) : camera ? (
              <div className="preview-stack camera-preview" title="Voorvertoning van de camera; de eigen ontwikkeling volgt meteen (Embedded preview)">
                <img src={camera} alt="" />
                <span className="badge">Voorvertoning van de camera</span>
              </div>
            ) : <p className="hint">{info ? 'Voorvertoning wordt gemaakt…' : 'RAW-bestand wordt ingelezen…'}</p>}
            <div className="raw-badges">
              {showBefore && <span className="badge">Voor</span>}
              {busy && <span className="badge">Bezig…</span>}
            </div>
          </div>
          <aside className="raw-side">
            <HistogramView h={hist} />
            <div className="raw-clip">
              <span title="Dichtgelopen zwart (Shadow clipping)" className={hist && hist.lowClip > 0.001 ? 'warn' : ''}>
                Zwart {hist ? (hist.lowClip * 100).toFixed(1) : '0.0'} %
              </span>
              <span title="Uitgebeten licht (Highlight clipping)" className={hist && hist.highClip > 0.001 ? 'warn' : ''}>
                Wit {hist ? (hist.highClip * 100).toFixed(1) : '0.0'} %
              </span>
            </div>
            {info && (
              <p className="hint raw-camera">
                {info.make} {info.model} · {info.width} × {info.height}
                {info.genericColor ? ' · geen kleurprofiel voor deze camera: kleuren benaderd' : ''}
              </p>
            )}
            <div className="raw-controls">
              <PresetsPanel s={settings} setAll={setSettings} rawPath={path} />
              <section>
                <h3 title="White Balance">
                  Witbalans
                  <button
                    className={'wb-pick' + (wbPick ? ' on' : '')}
                    aria-pressed={wbPick}
                    title="Pipet (White Balance Selector): klik in de foto op iets dat grijs of wit hoort te zijn"
                    onClick={() => {
                      setPicker(null);
                      pickRef.current = !wbPick;
                      setWbPick(!wbPick);
                    }}
                  >
                    <Icon.eyedropper /> Pipet
                  </button>
                </h3>
                <label className="slider raw-slider" title="Voorinstelling witbalans (White Balance preset)">
                  <span className="slider-label">Voorinstelling</span>
                  <select
                    value={preset}
                    onChange={(e) => {
                      const p = WB_PRESETS.find((x) => x.id === e.target.value);
                      if (p) set({ temperature: p.t, tint: p.tint });
                    }}
                  >
                    {WB_PRESETS.map((p) => (
                      <option key={p.id} value={p.id} title={p.en}>
                        {p.label}
                      </option>
                    ))}
                    {preset === 'custom' && <option value="custom">Aangepast</option>}
                  </select>
                </label>
                <RawSlider
                  d={{ key: 'temperature', label: 'Temperatuur', en: 'Temperature', min: 2000, max: 12000, step: 50, unit: 'K' }}
                  value={temp}
                  onChange={(v) => set({ temperature: v === RAW_DEFAULTS.temperature ? 0 : v, tint })}
                />
                <RawSlider
                  d={{ key: 'tint', label: 'Tint', en: 'Tint', min: -150, max: 150 }}
                  value={tint}
                  onChange={(v) => set({ temperature: temp, tint: v })}
                />
              </section>
              {GROUPS.map((g) => (
                <section key={g.title}>
                  <h3 title={g.en}>{g.title}</h3>
                  {g.sliders.map((d) => (
                    <RawSlider key={d.key} d={d} value={settings[d.key]} onChange={(v) => set({ [d.key]: v })} />
                  ))}
                  {g.title === 'Ruisreductie' && aiNoise}
                </section>
              ))}
              <LocalPanel s={settings} set={set} sel={localSel} setSel={setLocalSel} part={localPart} setPart={setLocalPart} frame={frameOf(summary)} img={img} brush={brush} setBrush={setBrush} />
              <ToneCurvePanel s={settings} set={set} />
              <MixerPanel s={settings} set={set} />
              <PointColorPanel s={settings} set={set} picking={!!picker} onPick={onPick} />
              <GradingPanel s={settings} set={set} />
              <EffectsPanel s={settings} set={set} />
              <CalibrationPanel s={settings} set={set} />
              <GeometryControls g={settings.geometry} set={setGeo} lensProfile={info?.lensProfile ?? false} summary={summary} />
            </div>
            {job.mode === 'edit' && (
              <p className="hint">Opnieuw ontwikkelen vervangt de pixels van deze RAW-laag. Retoucheer daarom op een eigen laag erboven.</p>
            )}
            {error && <p className="hint error">Voorvertoning niet gelukt: {error}</p>}
          </aside>
        </div>
        <footer className="raw-footer">
          <button type="button" className={showBefore ? 'active' : ''} onClick={() => setShowBefore((v) => !v)} title="Voor en na vergelijken (Before/After) — \\">
            Voor / na
          </button>
          <button type="button" className={clipping ? 'active' : ''} onClick={() => setClipping((v) => !v)} title="Clippingwaarschuwing (Clipping warning) — J">
            Clipping tonen
          </button>
          <button type="button" className={grid ? 'active' : ''} onClick={() => setGrid((v) => !v)} title="Raster om rechte lijnen te controleren (Grid) — G">
            Raster
          </button>
          <span className="spacer" />
          <button type="button" onClick={() => setSettings(RAW_DEFAULTS)} title="Alle instellingen terugzetten (Reset)">
            Standaard
          </button>
          <button type="button" onClick={close}>
            Annuleren
          </button>
          <button className="primary" disabled={!info} onClick={apply}>
            {job.mode === 'open' ? 'Openen' : 'Toepassen'}
          </button>
        </footer>
      </div>
    </div>
  );
}
