// Venster Laagstijl: links de overvloeiopties en de effecten (sommige meer dan één keer), rechts de instellingen
// van wat gekozen is, met voorvertoning op het canvas. Toepassen legt het vast als één geschiedenisstap.
import { useEffect, useState } from 'react';
import { activeDoc, setUi, toast, useUi } from '../app/store';
import { find, mapLayer, updateLayer, type Layer, type LayerStyle, type PixelLayer } from '../../core/document';
import { BLEND_MODES, type BlendMode } from '../../core/blend';
import { cleanBlendIf, type BlendIf } from '../../core/blendIf';
import { CONTOURS, contourTable, CONTOUR_N } from '../../core/contour';
import type { FillShape, PatternRef } from '../../core/adjust';
import type { GradientStop } from '../../core/gradient';
import { FX_LIST, cleanStyle, defaultEffect, effectCount, isMulti, type FxKey } from '../doc/layerStyles';
import { BUILTIN_STYLES, type StylePreset } from '../doc/stylePresets';
import { saveStyles } from '../app/library';
import { PatternGrid } from '../panels/AdjustEditors';
import { StopsEditor } from './OptionsBar';
import { BlendIfEditor } from './BlendIfEditor';
import { Icon } from './icons';
import { Floating, Slider } from './SelectionDialogs';
import { lightStyle, shareLight } from '../doc/layerTools';

type Sel = { k: FxKey; i: number } | { k: 'blend'; i: 0 };
type Any = Record<string, unknown>;

/** Het effect op plaats i: 0 = het gewone, daarna de extra's. */
const getFx = (s: LayerStyle, k: FxKey, i: number): Any | undefined => (i === 0 ? s[k] : isMulti(k) ? s.more?.[k]?.[i - 1] : undefined) as Any | undefined;
function putFx(s: LayerStyle, k: FxKey, i: number, v: Any): LayerStyle {
  if (i === 0) return { ...s, [k]: v };
  const list = [...((s.more as Record<string, Any[]> | undefined)?.[k] ?? [])];
  list[i - 1] = v;
  return { ...s, more: { ...s.more, [k]: list } };
}

function ContourSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const t = contourTable(value);
  const pts = Array.from({ length: 33 }, (_, i) => `${i},${(32 - 32 * (t ? t[Math.round((i / 32) * CONTOUR_N)] : i / 32)).toFixed(1)}`).join(' ');
  return (
    <label className="slider contour" title="Contour (Contour): hoe het effect van rand tot rand verloopt">
      <span className="slider-label">Contour</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {CONTOURS.map((c) => <option key={c.id} value={c.id} title={c.en}>{c.nl}</option>)}
      </select>
      <svg viewBox="-1 -1 34 34" width={26} height={26} aria-hidden="true"><polyline points={pts} fill="none" stroke="currentColor" strokeWidth={2} /></svg>
    </label>
  );
}

const SHAPES: [FillShape, string, string][] = [['linear', 'Recht', 'Linear'], ['radial', 'Rond', 'Radial'], ['angle', 'Hoek', 'Angle'], ['reflected', 'Gespiegeld', 'Reflected'], ['diamond', 'Ruit', 'Diamond']];
const KINDS: [string, string, string][] = [['inner', 'Binnen de vorm', 'Inner Bevel'], ['outer', 'Buiten de vorm', 'Outer Bevel'], ['emboss', 'Reliëf', 'Emboss'], ['pillow', 'Kussen', 'Pillow Emboss']];

/** Kiezen, bewaren en verwijderen van hele laagstijlen. */
function StylePresets({ style, fill, onPick }: { style: LayerStyle; fill: number; onPick: (p: StylePreset) => void }) {
  const own = useUi((s) => s.styles);
  const [name, setName] = useState<string | null>(null);
  const [picked, setPicked] = useState('');
  const cur = own.find((p) => p.id === picked);
  const save = async () => {
    const n = name!.trim().slice(0, 80);
    setName(null);
    const clean = cleanStyle(style);
    if (!n || !clean) return;
    const old = own.find((p) => p.name.toLowerCase() === n.toLowerCase());
    const p: StylePreset = { id: old?.id ?? crypto.randomUUID(), name: n, style: structuredClone(clean), fillOpacity: fill };
    try {
      await saveStyles(old ? own.map((x) => (x.id === p.id ? p : x)) : [...own, p]);
      setPicked(p.id);
    } catch (e: any) {
      toast('De laagstijl kon niet bewaard worden: ' + (e?.message ?? e), 'error');
    }
  };
  if (name !== null)
    return (
      <form className="btn-row fx-presets" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input autoFocus placeholder="Naam" aria-label="Naam van de laagstijl" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setName(null); } }} />
        <button type="submit">Laagstijl bewaren</button>
      </form>
    );
  return (
    <div className="btn-row fx-presets">
      <select
        value={picked}
        aria-label="Kant-en-klare laagstijl"
        title="Kant-en-klare laagstijlen (Styles)"
        onChange={(e) => {
          const p = [...BUILTIN_STYLES, ...own].find((x) => x.id === e.target.value);
          setPicked(e.target.value);
          if (p) onPick(p);
        }}
      >
        <option value="">Kant-en-klare stijl…</option>
        <optgroup label="Meegeleverd">{BUILTIN_STYLES.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
        {own.length > 0 && <optgroup label="Eigen stijlen">{own.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
      </select>
      <button type="button" disabled={!effectCount(style)} title="Deze combinatie bewaren om op andere lagen te gebruiken (New Style)" onClick={() => setName(cur?.name ?? '')}>Bewaren…</button>
      {cur && <button type="button" className="icon-btn" title="Eigen laagstijl verwijderen (Delete Style)" onClick={() => { setPicked(''); void saveStyles(own.filter((p) => p.id !== cur.id)); }}><Icon.trash size={14} /></button>}
    </div>
  );
}

export function LayerStyleDialog() {
  const doc = activeDoc();
  const req = useUi((s) => s.styleDialog);
  const layerId = req?.layerId ?? doc?.activeLayer?.id ?? '';
  const orig = (() => {
    const f = doc && find(doc.history.current.layers, layerId);
    return f ? f.layer : null;
  })();
  const pixel = orig?.kind === 'pixel' ? orig : null;
  const [style, setStyle] = useState<LayerStyle>(() => structuredClone(pixel?.style ?? {}));
  const [fill, setFill] = useState(orig?.fillOpacity ?? 1);
  const [range, setRange] = useState<BlendIf>(orig?.blendIf ?? {});
  const [sel, setSel] = useState<Sel>(() => {
    if (!pixel || req?.focus === 'blend') return { k: 'blend', i: 0 };
    return { k: req?.focus ?? FX_LIST.find((f) => pixel.style?.[f.id]?.enabled)?.id ?? 'dropShadow', i: 0 };
  });

  const patch = () => ({ fillOpacity: fill < 1 ? fill : undefined, blendIf: cleanBlendIf(range) });
  // voorvertoning: de laag met deze stijl, zonder geschiedenisstap
  useEffect(() => {
    if (!doc || !orig) return;
    const t = setTimeout(() => {
      doc.previewLayers = mapLayer(doc.history.current.layers, layerId, (l) => ({ ...l, ...(pixel ? { style } : {}), ...patch() }) as Layer);
      doc.emit();
    }, 60);
    return () => clearTimeout(t);
  }, [style, fill, range]);
  useEffect(
    () => () => {
      if (doc) {
        doc.previewLayers = null;
        doc.emit();
      }
    },
    [],
  );

  if (!doc || !orig) return null;
  const close = () => setUi({ dialog: null, styleDialog: null });
  const apply = () => {
    doc.previewLayers = null;
    const next = pixel ? cleanStyle(style) : undefined;
    const p = patch();
    const before = JSON.stringify([pixel?.style ?? null, orig.fillOpacity ?? 1, cleanBlendIf(orig.blendIf) ?? null]);
    if (JSON.stringify([next ?? null, p.fillOpacity ?? 1, p.blendIf ?? null]) !== before)
      doc.commit(shareLight(updateLayer(doc.history.current, layerId, { ...(pixel ? { style: next } : {}), ...p } as Partial<PixelLayer>), next), !pixel ? 'Overvloeiopties' : !next && pixel.style ? 'Laagstijl wissen' : 'Laagstijl');
    else doc.emit();
    close();
  };
  const k = sel.k;
  const def = (k === 'blend' ? {} : defaultEffect(k)) as unknown as Any;
  const fx = k === 'blend' ? undefined : getFx(style, k, sel.i);
  const toggle = (id: FxKey, i: number, on: boolean) => {
    setStyle((s) => putFx(s, id, i, { ...(getFx(s, id, i) ?? (defaultEffect(id) as unknown as Any)), enabled: on }));
    setSel({ k: id, i });
  };
  const add = (id: FxKey) => {
    const i = (isMulti(id) ? (style.more?.[id]?.length ?? 0) : 0) + 1;
    setStyle((s) => putFx(s, id, i, { ...(getFx(s, id, i - 1) ?? (defaultEffect(id) as unknown as Any)), enabled: true }));
    setSel({ k: id, i });
  };
  const remove = (id: FxKey, i: number) => {
    if (!isMulti(id)) return;
    setStyle((s) => ({ ...s, more: { ...s.more, [id]: (s.more?.[id] as unknown[]).filter((_, j) => j !== i - 1) } }));
    setSel({ k: id, i: 0 });
  };
  const set = (key: string, v: unknown) => k !== 'blend' && setStyle((s) => putFx(s, k, sel.i, { ...(getFx(s, k, sel.i) ?? def), enabled: true, [key]: v }));
  /** Met 'zelfde licht' draait elke hoek in deze stijl mee; bij Toepassen ook die van de andere lagen. */
  const setAngle = (v: number) => (fx?.global ? k !== 'blend' && setStyle((s) => lightStyle(putFx(s, k, sel.i, { ...getFx(s, k, sel.i)!, angle: v }), v)) : set('angle', v));
  const setGlobal = (on: boolean) => {
    if (k === 'blend') return;
    const angle = doc.state.lightAngle ?? num('angle');
    setStyle((s) => { const n = putFx(s, k, sel.i, { ...(getFx(s, k, sel.i) ?? def), enabled: true, global: on || undefined, ...(on ? { angle } : {}) }); return on ? lightStyle(n, angle) : n; });
  };
  const num = (key: string) => Number(fx?.[key] ?? def[key]);
  const val = (key: string) => (fx?.[key] ?? def[key]) as string | boolean;
  const has = (key: string) => key in def;
  // oude laagstijlen kennen alleen een begin- en eindkleur
  const stops = (fx?.stops ?? (fx?.from ? [{ pos: 0, hex: fx.from, alpha: 1 }, { pos: 1, hex: fx.to, alpha: 1 }] : def.stops)) as GradientStop[];
  const info = k === 'blend' ? { nl: 'Overvloeiopties', en: 'Blending Options' } : FX_LIST.find((f) => f.id === k)!;
  return (
    <Floating title={pixel ? 'Laagstijl' : 'Overvloeiopties'} en={pixel ? 'Layer Style' : 'Blending Options'} onClose={close}>
      <div className="form">
      {pixel && <StylePresets style={style} fill={fill} onPick={(p) => { setStyle(structuredClone(p.style)); setFill(p.fillOpacity ?? 1); const f = FX_LIST.find((x) => p.style[x.id]); if (f) setSel({ k: f.id, i: 0 }); }} />}
      <div className={pixel ? 'fx-dialog' : 'fx-dialog only-blend'}>
        {pixel && (
        <ul className="fx-list" role="listbox" aria-label="Effecten">
          <li className={`fx-blend ${k === 'blend' ? 'active' : ''}`} title="Blending Options" onClick={() => setSel({ k: 'blend', i: 0 })}>
            <span>Overvloeiopties</span>
          </li>
          {FX_LIST.flatMap((f) =>
            [0, ...((isMulti(f.id) && style.more?.[f.id]) || []).map((_, j) => j + 1)].map((i) => (
              <li key={`${f.id}${i}`} className={k === f.id && sel.i === i ? 'active' : ''} title={f.en} onClick={() => setSel({ k: f.id, i })}>
                <input type="checkbox" checked={!!getFx(style, f.id, i)?.enabled} onClick={(e) => e.stopPropagation()} onChange={(e) => toggle(f.id, i, e.target.checked)} aria-label={i ? `${f.nl} ${i + 1}` : f.nl} />
                <span>{f.nl}{i ? ` ${i + 1}` : ''}</span>
                {isMulti(f.id) && (i === 0 ? (
                  <button type="button" className="icon-btn" title={`Nog een: ${f.nl.toLowerCase()} (Add)`} onClick={(e) => { e.stopPropagation(); add(f.id); }}><Icon.plus size={12} /></button>
                ) : (
                  <button type="button" className="icon-btn" title="Weghalen (Remove)" onClick={(e) => { e.stopPropagation(); remove(f.id, i); }}><Icon.trash size={12} /></button>
                ))}
              </li>
            )),
          )}
        </ul>
        )}
        <div className="fx-form">
          <h3 title={info.en}>{info.nl}{sel.i ? ` ${sel.i + 1}` : ''}</h3>
          {k === 'blend' && (
            <>
              {orig.kind !== 'group' && <Slider label="Vuldekking" en="Fill Opacity" value={Math.round(fill * 100)} def={100} min={0} max={100} unit="%" onChange={(v) => setFill(v / 100)} />}
              {pixel && <p className="hint">Vuldekking maakt alleen de laag zelf doorzichtig; de effecten blijven staan.</p>}
              <h4 title="Blend If">Overvloeien op helderheid</h4>
              <BlendIfEditor value={range} onChange={setRange} />
            </>
          )}
          {has('kind') && (
            <>
              <label className="slider" title="Soort (Style)">
                <span className="slider-label">Soort</span>
                <select value={String(val('kind'))} onChange={(e) => set('kind', e.target.value)}>{KINDS.map(([id, nl, en]) => <option key={id} value={id} title={en}>{nl}</option>)}</select>
              </label>
              <label className="slider" title="Afwerking (Technique)">
                <span className="slider-label">Afwerking</span>
                <select value={String(val('technique'))} onChange={(e) => set('technique', e.target.value)}>
                  <option value="smooth" title="Smooth">Zacht afgerond</option>
                  <option value="chisel" title="Chisel Hard">Strak gebeiteld</option>
                </select>
              </label>
            </>
          )}
          {has('pattern') && <PatternGrid cur={(fx?.pattern ?? def.pattern) as PatternRef} onPick={(p) => set('pattern', p)} />}
          {has('color') && (
            <label className="slider" title="Kleur (Color)">
              <span className="slider-label">Kleur</span>
              <input type="color" value={String(val('color'))} onChange={(e) => set('color', e.target.value)} />
            </label>
          )}
          {has('stops') && (
            <>
              <div className="fx-stops"><StopsEditor stops={stops} onChange={(v) => set('stops', v)} /></div>
              <label className="slider" title="Vorm van het verloop (Style)">
                <span className="slider-label">Vorm</span>
                <select value={String(val('shape'))} onChange={(e) => set('shape', e.target.value)}>{SHAPES.map(([id, nl, en]) => <option key={id} value={id} title={en}>{nl}</option>)}</select>
              </label>
            </>
          )}
          {has('blend') && (
            <label className="slider" title="Overvloeimodus (Blend Mode)">
              <span className="slider-label">Overvloeien</span>
              <select value={String(val('blend'))} onChange={(e) => set('blend', e.target.value as BlendMode)}>
                {BLEND_MODES.map((b) => (
                  <option key={b.id} value={b.id} title={b.en}>
                    {b.nl}
                  </option>
                ))}
              </select>
            </label>
          )}
          {has('opacity') && <Slider label="Dekking" en="Opacity" value={Math.round(num('opacity') * 100)} def={Math.round(Number(def.opacity) * 100)} min={0} max={100} unit="%" onChange={(v) => set('opacity', v / 100)} />}
          {has('position') && (
            <label className="slider" title="Positie (Position)">
              <span className="slider-label">Positie</span>
              <select value={String(val('position'))} onChange={(e) => set('position', e.target.value)}>
                <option value="outside" title="Outside">Buiten</option>
                <option value="inside" title="Inside">Binnen</option>
                <option value="center" title="Center">Midden</option>
              </select>
            </label>
          )}
          {has('angle') && <Slider label="Hoek" en="Angle" value={num('angle')} def={Number(def.angle)} min={-180} max={180} unit="°" onChange={setAngle} />}
          {(k === 'dropShadow' || k === 'innerShadow' || k === 'bevel') && (
            <label className="check" title="Use Global Light"><input type="checkbox" checked={!!fx?.global} onChange={(e) => setGlobal(e.target.checked)} />Zelfde lichthoek voor alle lagen</label>
          )}
          {has('scale') && <Slider label="Schaal" en="Scale" value={num('scale')} def={Number(def.scale)} min={k === 'patternOverlay' ? 5 : 10} max={k === 'patternOverlay' ? 1000 : 150} unit="%" onChange={(v) => set('scale', v)} />}
          {has('altitude') && <Slider label="Hoogte" en="Altitude" value={num('altitude')} def={Number(def.altitude)} min={0} max={90} unit="°" onChange={(v) => set('altitude', v)} />}
          {has('distance') && <Slider label="Afstand" en="Distance" value={num('distance')} def={Number(def.distance)} min={0} max={500} unit="px" onChange={(v) => set('distance', v)} />}
          {has('spread') && <Slider label={k.startsWith('inner') ? 'Smoren' : 'Spreiden'} en={k.startsWith('inner') ? 'Choke' : 'Spread'} value={Math.round(num('spread') * 100)} def={Math.round(Number(def.spread) * 100)} min={0} max={100} unit="%" onChange={(v) => set('spread', v / 100)} />}
          {has('depth') && <Slider label="Diepte" en="Depth" value={num('depth')} def={Number(def.depth)} min={1} max={1000} unit="%" onChange={(v) => set('depth', v)} />}
          {has('size') && <Slider label="Grootte" en="Size" value={num('size')} def={Number(def.size)} min={k === 'stroke' ? 1 : 0} max={250} unit="px" onChange={(v) => set('size', v)} />}
          {has('soften') && <Slider label="Verzachten" en="Soften" value={num('soften')} def={Number(def.soften)} min={0} max={16} unit="px" onChange={(v) => set('soften', v)} />}
          {has('highlight') && <Slider label="Licht" en="Highlight Opacity" value={Math.round(num('highlight') * 100)} def={Math.round(Number(def.highlight) * 100)} min={0} max={100} unit="%" onChange={(v) => set('highlight', v / 100)} />}
          {has('shadow') && <Slider label="Schaduw" en="Shadow Opacity" value={Math.round(num('shadow') * 100)} def={Math.round(Number(def.shadow) * 100)} min={0} max={100} unit="%" onChange={(v) => set('shadow', v / 100)} />}
          {has('hiColor') && (
            <label className="slider" title="Kleur van het licht en van de schaduw (Highlight / Shadow Color)">
              <span className="slider-label">Licht, schaduw</span>
              <span className="fx-colors">
                <input type="color" aria-label="Kleur van het licht" value={String(val('hiColor'))} onChange={(e) => set('hiColor', e.target.value)} />
                <input type="color" aria-label="Kleur van de schaduw" value={String(val('loColor'))} onChange={(e) => set('loColor', e.target.value)} />
              </span>
            </label>
          )}
          {has('contour') && <ContourSelect value={String(val('contour'))} onChange={(v) => set('contour', v)} />}
          {has('invert') && (
            <label className="check" title="Omkeren (Invert)">
              <input type="checkbox" checked={!!val('invert')} onChange={(e) => set('invert', e.target.checked)} />
              Omkeren
            </label>
          )}
          {has('down') && (
            <label className="check" title="Richting omlaag (Direction Down)">
              <input type="checkbox" checked={!!val('down')} onChange={(e) => set('down', e.target.checked)} />
              Ingedrukt (omlaag)
            </label>
          )}
          {has('reverse') && (
            <label className="check" title="Omkeren (Reverse)">
              <input type="checkbox" checked={!!val('reverse')} onChange={(e) => set('reverse', e.target.checked)} />
              Omkeren
            </label>
          )}
        </div>
      </div>
      {pixel && <p className="hint">{effectCount(style)} effect{effectCount(style) === 1 ? '' : 'en'} aan. De effecten volgen de vorm van de laag en blijven altijd aan te passen.</p>}
      <footer>
        <button type="button" onClick={() => { if (k === 'blend') { setFill(1); setRange({}); } else setStyle((s) => putFx(s, k, sel.i, defaultEffect(k) as unknown as Any)); }} title={k === 'blend' ? 'Alles weer normaal (Reset)' : 'Standaardwaarden van dit effect (Reset)'}>
          Standaard
        </button>
        <span className="spacer" />
        <button type="button" onClick={close}>
          Annuleren
        </button>
        <button type="button" className="primary" onClick={apply}>
          Toepassen
        </button>
      </footer>
      </div>
    </Floating>
  );
}
