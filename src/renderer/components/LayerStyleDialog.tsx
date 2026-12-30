// Venster Laagstijl, ingedeeld zoals in Photoshop: links de effecten met vinkjes (sommige meer dan één keer),
// in het midden de instellingen van wat gekozen is, rechts de knoppen en een voorbeeld. Alles is meteen te zien
// op de foto; Toepassen legt het vast als één geschiedenisstap. `mini` = klein venster om op de foto te slepen.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { activeDoc, setUi, toast, ui, useUi } from '../app/store';
import { find, mapLayer, newId, updateLayer, type Layer, type LayerStyle } from '../../core/document';
import { BLEND_GROUPS, type BlendMode } from '../../core/blend';
import { cleanBlendIf, type BlendIf } from '../../core/blendIf';
import type { Contour } from '../../core/contour';
import { builtinPattern } from '../../core/pattern';
import type { PatternRef } from '../../core/adjust';
import type { GradientStop } from '../../core/gradient';
import { FX_LIST, canStyle, cleanStyle, defaultEffect, effectCount, isMulti, ownDefaults, type FxKey } from '../doc/layerStyles';
import type { StylePreset } from '../doc/stylePresets';
import { saveFxDefault, saveStyles } from '../app/library';
import { loadPatterns } from '../app/psFiles';
import { PatternGrid } from '../panels/AdjustEditors';
import { BlendIfEditor } from './BlendIfEditor';
import { ContourField, LightWheel } from './FxControls';
import { GradientField } from './GradientEditor';
import { Icon } from './icons';
import { Floating, Slider } from './SelectionDialogs';
import { StyleGrid, StyleSwatch } from './StyleGrid';
import { shareLight } from '../doc/layerTools';
import { aimFx, fitPreset, fxList, getFx, patchFx, putFx, setFxList, styleSize, type AnyFx } from '../doc/styleLive';

type FxSel = { k: FxKey; i: number; sub?: 'contour' | 'texture' };
type Sel = FxSel | { k: 'blend' | 'styles'; i: 0 };
type Vals = Record<string, any>;
type Opt = [string, string, string];

const SHAPES: Opt[] = [['linear', 'Lineair', 'Linear'], ['radial', 'Radiaal', 'Radial'], ['angle', 'Hoek', 'Angle'], ['reflected', 'Gespiegeld', 'Reflected'], ['diamond', 'Ruit', 'Diamond']];
const KINDS: Opt[] = [['outer', 'Buiten de vorm', 'Outer Bevel'], ['inner', 'Binnen de vorm', 'Inner Bevel'], ['emboss', 'Reliëf', 'Emboss'], ['pillow', 'Kussen', 'Pillow Emboss'], ['stroke', 'Op de lijn', 'Stroke Emboss']];
const oops = (e: any) => toast(String(e?.message ?? e), 'error');

function Select({ label, en, value, options, onChange }: { label: string; en: string; value: string; options: Opt[]; onChange: (v: string) => void }) {
  return (
    <label className="fx-line" title={`${label} (${en})`}>
      <span className="slider-label">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([id, nl, e]) => <option key={id} value={id} title={e}>{nl}</option>)}</select>
    </label>
  );
}
const Check = ({ label, en, value, onChange }: { label: string; en: string; value: boolean; onChange: (v: boolean) => void }) => (
  <label className="check" title={en}><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />{label}</label>
);
const Section = ({ nl, en, children }: { nl: string; en: string; children: ReactNode }) => <fieldset className="fx-section"><legend title={en}>{nl}</legend>{children}</fieldset>;

/** Overvloeimodus met de kleur ernaast, zoals in Photoshop. */
function Mode({ label = 'Overvloeien', en = 'Blend Mode', value, onChange, color, onColor, pass }: { label?: string; en?: string; value: string; onChange: (m: BlendMode) => void; color?: string; onColor?: (c: string) => void; pass?: boolean }) {
  return (
    <div className="fx-line" title={`${label} (${en})`}>
      <span className="slider-label">{label}</span>
      <select aria-label={`${label}: modus`} value={value} onChange={(e) => onChange(e.target.value as BlendMode)}>
        {pass && <option value="passThrough">Doorlaten</option>}
        {BLEND_GROUPS.map((g, i) => <optgroup key={i} label="──────────">{g.map((b) => <option key={b.id} value={b.id} title={b.en}>{b.nl}</option>)}</optgroup>)}
      </select>
      {color !== undefined && <input type="color" aria-label={`${label}: kleur`} title="Kleur (Color)" value={color} onChange={(e) => onColor!(e.target.value)} />}
    </div>
  );
}

/** Patroon kiezen, met zijn schaal en verschuiving. */
function Pattern({ value, onPick }: { value: PatternRef; onPick: (p: PatternRef) => void }) {
  return (
    <>
      <PatternGrid cur={value} onPick={onPick} />
      <div className="btn-row"><button type="button" title="Patronen uit Photoshop laden, .pat (Import Patterns)" onClick={() => void loadPatterns().then((l) => l[0] && onPick(l[0]), oops)}>Patronen laden…</button></div>
    </>
  );
}

/** De instellingen van één effect. `f` zijn de waarden, aangevuld met de standaard. */
function EffectForm({ k, sub, f, d, set, aim, toggleGlobal }: { k: FxKey; sub?: 'contour' | 'texture'; f: Vals; d: Vals; set: (p: Vals) => void; aim: (angle: number, altitude?: number) => void; toggleGlobal: (on: boolean) => void }) {
  const pct = (key: string, label: string, en: string) => <Slider label={label} en={en} value={Math.round(f[key] * 100)} def={Math.round(d[key] * 100)} min={0} max={100} unit="%" onChange={(v) => set({ [key]: v / 100 })} />;
  const px = (key: string, label: string, en: string, max = 250, min = 0, step = 1) => <Slider label={label} en={en} value={Math.round(f[key] * 10) / 10} def={d[key]} min={min} max={Math.max(max, Math.ceil(f[key]))} step={step} unit="px" onChange={(v) => set({ [key]: v })} />;
  const mode = <Mode value={f.blend} onChange={(blend) => set({ blend })} {...('color' in f && !['innerGlow', 'outerGlow', 'stroke'].includes(k) ? { color: f.color, onColor: (color: string) => set({ color }) } : {})} />;
  const quality = (flag: string, contour: string, label = 'Contour', en = 'Contour') => (
    <ContourField label={label} en={en} value={f[contour] as Contour} onChange={(c) => set({ [contour]: c })}>
      <Check label="Glad" en="Anti-aliased: gladde randen in de contour" value={!!f[flag]} onChange={(v) => set({ [flag]: v })} />
    </ContourField>
  );
  const global = <Check label="Globale belichting" en="Use Global Light: hetzelfde licht voor alle lagen" value={!!f.global} onChange={toggleGlobal} />;
  /** verloop: kleuren, vorm, hoek, schaal en plaats */
  const gradient = (g: Vals, put: (p: Vals) => void, burst = false) => (
    <>
      <GradientField stops={g.stops as GradientStop[]} smooth={g.smooth} reverse={g.reverse} onChange={(stops, smooth) => put({ stops, smooth })} />
      <Select label="Stijl" en="Style" value={g.shape} options={burst ? [...SHAPES, ['burst', 'Langs de rand', 'Shape Burst']] : SHAPES} onChange={(shape) => put({ shape })} />
      {g.shape !== 'burst' && <LightWheel angle={g.angle} defAngle={90} onChange={(angle) => put({ angle })} />}
      <Slider label="Schaal" en="Scale" value={Math.round(g.scale)} def={100} min={10} max={150} unit="%" onChange={(scale) => put({ scale })} />
      <div className="fx-checks">
        <Check label="Omkeren" en="Reverse" value={!!g.reverse} onChange={(reverse) => put({ reverse })} />
        <Check label="Ruis tegen strepen" en="Dither" value={!!g.dither} onChange={(dither) => put({ dither })} />
        <Check label="Uitlijnen met de laag" en="Align with Layer" value={g.align !== false} onChange={(align) => put({ align })} />
      </div>
      {(g.x || g.y) ? <button type="button" title="Het verloop weer in het midden (Reset Alignment)" onClick={() => put({ x: 0, y: 0 })}>Terug naar het midden</button> : null}
    </>
  );
  /** patroon: schaal, hoek en vast aan de laag */
  const pattern = (p: Vals, put: (p: Vals) => void, angle: boolean) => (
    <>
      <Pattern value={p.pattern} onPick={(x) => put({ pattern: x })} />
      {angle && <LightWheel angle={p.angle} defAngle={0} onChange={(a) => put({ angle: a })} />}
      <Slider label="Schaal" en="Scale" value={Math.round(p.scale)} def={100} min={1} max={1000} unit="%" onChange={(scale) => put({ scale })} />
    </>
  );
  const link = (p: Vals, put: (p: Vals) => void) => (
    <>
      <Check label="Vast aan de laag" en="Link with Layer" value={p.link !== false} onChange={(v) => put({ link: v })} />
      {(p.x || p.y) ? <button type="button" title="Het patroon weer op zijn beginplaats (Snap to Origin)" onClick={() => put({ x: 0, y: 0 })}>Terug naar het begin</button> : null}
    </>
  );

  if (k === 'bevel' && sub === 'contour')
    return (
      <Section nl="Elementen" en="Elements">
        {quality('contourAa', 'contour')}
        {pct('range', 'Bereik', 'Range')}
        <p className="hint">Deze contour is het profiel van de schuine rand zelf: recht, hol, bol of met ribbels.</p>
      </Section>
    );
  if (k === 'bevel' && sub === 'texture') {
    const t = f.texture as Vals, put = (p: Vals) => set({ texture: { ...t, on: true, ...p } });
    return (
      <Section nl="Elementen" en="Elements">
        {pattern(t, put, false)}
        <Slider label="Diepte" en="Depth" value={Math.round(t.depth)} def={100} min={-1000} max={1000} unit="%" onChange={(depth) => put({ depth })} />
        <div className="fx-checks">
          <Check label="Omkeren" en="Invert" value={!!t.invert} onChange={(invert) => put({ invert })} />
          {link(t, put)}
        </div>
      </Section>
    );
  }
  if (k === 'bevel')
    return (
      <>
        <Section nl="Structuur" en="Structure">
          <Select label="Stijl" en="Style" value={f.kind} options={KINDS} onChange={(kind) => set({ kind })} />
          <Select label="Techniek" en="Technique" value={f.technique} options={[['smooth', 'Vloeiend', 'Smooth'], ['chisel', 'Gebeiteld, hard', 'Chisel Hard'], ['chiselSoft', 'Gebeiteld, zacht', 'Chisel Soft']]} onChange={(technique) => set({ technique })} />
          <Slider label="Diepte" en="Depth" value={Math.round(f.depth)} def={d.depth} min={1} max={1000} unit="%" onChange={(depth) => set({ depth })} />
          <div className="fx-line" role="radiogroup" aria-label="Richting" title="Richting (Direction)">
            <span className="slider-label">Richting</span>
            <div className="seg">
              <button type="button" role="radio" aria-checked={!f.down} className={f.down ? '' : 'active'} title="Up" onClick={() => set({ down: false })}>Omhoog</button>
              <button type="button" role="radio" aria-checked={!!f.down} className={f.down ? 'active' : ''} title="Down" onClick={() => set({ down: true })}>Omlaag</button>
            </div>
          </div>
          {px('size', 'Grootte', 'Size')}
          {px('soften', 'Verzachten', 'Soften', 16, 0, 0.5)}
        </Section>
        <Section nl="Belichting" en="Shading">
          <LightWheel angle={f.angle} altitude={f.altitude} defAngle={d.angle} defAltitude={d.altitude} onChange={aim}>{global}</LightWheel>
          {quality('glossAa', 'gloss', 'Glanscontour', 'Gloss Contour')}
          <Mode label="Hooglicht" en="Highlight Mode" value={f.hiBlend} onChange={(hiBlend) => set({ hiBlend })} color={f.hiColor} onColor={(hiColor) => set({ hiColor })} />
          {pct('highlight', 'Licht', 'Highlight Opacity')}
          <Mode label="Schaduw" en="Shadow Mode" value={f.loBlend} onChange={(loBlend) => set({ loBlend })} color={f.loColor} onColor={(loColor) => set({ loColor })} />
          {pct('shadow', 'Donker', 'Shadow Opacity')}
        </Section>
      </>
    );
  if (k === 'dropShadow' || k === 'innerShadow')
    return (
      <>
        <Section nl="Structuur" en="Structure">
          {mode}
          {pct('opacity', 'Dekking', 'Opacity')}
          <LightWheel angle={f.angle} defAngle={d.angle} onChange={aim}>{global}</LightWheel>
          {px('distance', 'Afstand', 'Distance', 500)}
          {k === 'dropShadow' ? pct('spread', 'Spreiden', 'Spread') : pct('spread', 'Smoren', 'Choke')}
          {px('size', 'Grootte', 'Size')}
        </Section>
        <Section nl="Kwaliteit" en="Quality">
          {quality('aa', 'contour')}
          {pct('noise', 'Ruis', 'Noise')}
          {k === 'dropShadow' && <Check label="Laag spaart de schaduw uit" en="Layer Knocks Out Drop Shadow" value={f.knock !== false} onChange={(knock) => set({ knock })} />}
        </Section>
      </>
    );
  if (k === 'outerGlow' || k === 'innerGlow')
    return (
      <>
        <Section nl="Structuur" en="Structure">
          {mode}
          {pct('opacity', 'Dekking', 'Opacity')}
          {pct('noise', 'Ruis', 'Noise')}
          <div className="fx-line" title="Eén kleur of een verloop (Color, Gradient)">
            <span className="slider-label">Vulling</span>
            <div className="seg">
              <button type="button" className={f.stops ? '' : 'active'} onClick={() => set({ stops: undefined })}>Kleur</button>
              <button type="button" className={f.stops ? 'active' : ''} onClick={() => set({ stops: [{ pos: 0, hex: f.color, alpha: 1 }, { pos: 1, hex: f.color, alpha: 0 }], smooth: 1 })}>Verloop</button>
            </div>
            {!f.stops && <input type="color" aria-label="Kleur van de gloed" value={f.color} onChange={(e) => set({ color: e.target.value })} />}
          </div>
          {f.stops && <GradientField stops={f.stops} smooth={f.smooth} onChange={(stops, smooth) => set({ stops, smooth })} />}
        </Section>
        <Section nl="Elementen" en="Elements">
          <Select label="Techniek" en="Technique" value={f.technique} options={[['softer', 'Zachter', 'Softer'], ['precise', 'Precies', 'Precise']]} onChange={(technique) => set({ technique })} />
          {k === 'innerGlow' && <Select label="Bron" en="Source" value={f.source} options={[['center', 'Midden', 'Center'], ['edge', 'Rand', 'Edge']]} onChange={(source) => set({ source })} />}
          {k === 'outerGlow' ? pct('spread', 'Spreiden', 'Spread') : pct('spread', 'Smoren', 'Choke')}
          {px('size', 'Grootte', 'Size')}
        </Section>
        <Section nl="Kwaliteit" en="Quality">
          {quality('aa', 'contour')}
          {pct('range', 'Bereik', 'Range')}
          {f.stops && pct('jitter', 'Variatie', 'Jitter')}
        </Section>
      </>
    );
  if (k === 'satin')
    return (
      <Section nl="Structuur" en="Structure">
        {mode}
        {pct('opacity', 'Dekking', 'Opacity')}
        <LightWheel angle={f.angle} defAngle={d.angle} onChange={(angle) => set({ angle })} />
        {px('distance', 'Afstand', 'Distance', 250, 1)}
        {px('size', 'Grootte', 'Size')}
        {quality('aa', 'contour')}
        <Check label="Omkeren" en="Invert" value={!!f.invert} onChange={(invert) => set({ invert })} />
      </Section>
    );
  if (k === 'colorOverlay') return <Section nl="Kleur" en="Color">{mode}{pct('opacity', 'Dekking', 'Opacity')}</Section>;
  if (k === 'gradientOverlay') return <Section nl="Verloop" en="Gradient">{mode}{pct('opacity', 'Dekking', 'Opacity')}{gradient(f, (p) => set(p.stops ? { ...p, from: p.stops[0].hex, to: p.stops[p.stops.length - 1].hex } : p))}</Section>;
  if (k === 'patternOverlay') return <Section nl="Patroon" en="Pattern">{mode}{pct('opacity', 'Dekking', 'Opacity')}{pattern(f, set, true)}{link(f, set)}</Section>;
  return (
    <>
      <Section nl="Structuur" en="Structure">
        {px('size', 'Grootte', 'Size', 250, 1)}
        <Select label="Positie" en="Position" value={f.position} options={[['outside', 'Buiten', 'Outside'], ['inside', 'Binnen', 'Inside'], ['center', 'Midden', 'Center']]} onChange={(position) => set({ position })} />
        {mode}
        {pct('opacity', 'Dekking', 'Opacity')}
      </Section>
      <Section nl="Vulling" en="Fill Type">
        <Select label="Soort" en="Fill Type" value={f.fill} options={[['color', 'Kleur', 'Color'], ['gradient', 'Verloop', 'Gradient'], ['pattern', 'Patroon', 'Pattern']]} onChange={(fill) => set({ fill, ...(fill === 'gradient' ? { gradient: f.gradient } : fill === 'pattern' ? { pattern: f.pattern } : {}) })} />
        {f.fill === 'color' && <label className="fx-line" title="Kleur (Color)"><span className="slider-label">Kleur</span><input type="color" value={f.color} onChange={(e) => set({ color: e.target.value })} /></label>}
        {f.fill === 'gradient' && gradient(f.gradient, (p) => set({ gradient: { ...f.gradient, ...p } }), true)}
        {f.fill === 'pattern' && <>{pattern(f.pattern, (p) => set({ pattern: { ...f.pattern, ...p } }), true)}{link(f.pattern, (p) => set({ pattern: { ...f.pattern, ...p } }))}</>}
      </Section>
    </>
  );
}

/** Oude laagstijlen kennen niet alle velden: aanvullen met wat ze toen betekenden. */
function complete(k: FxKey, v: AnyFx | undefined, d: Vals): Vals {
  if (!v) return d;
  const f: Vals = { ...d, ...v, global: v.global };
  if (k === 'gradientOverlay' && !v.stops) f.stops = [{ pos: 0, hex: v.from, alpha: 1 }, { pos: 1, hex: v.to, alpha: 1 }];
  if (['gradientOverlay', 'innerGlow', 'outerGlow'].includes(k)) f.smooth = v.smooth ?? 0;
  if (k === 'innerGlow' || k === 'outerGlow') { f.range = v.range ?? 1; f.stops = v.stops; }
  if (k === 'dropShadow') f.knock = v.knock;
  if (k === 'bevel') {
    for (const [a, b] of [['gloss', 'linear'], ['contour', 'linear'], ['range', 0.5], ['glossAa', false], ['contourAa', false]] as const) f[a] = v[a] ?? b;
    f.texture = v.texture ?? { ...d.texture, on: false, pattern: builtinPattern('canvas') };
  }
  return f;
}

export function LayerStyleDialog() {
  const doc = activeDoc();
  const req = useUi((s) => s.styleDialog);
  const own = useUi((s) => s.styles);
  const [layerId] = useState(() => req?.layerId ?? doc?.activeLayer?.id ?? '');
  const orig = (() => {
    const f = doc && find(doc.history.current.layers, layerId);
    return f ? f.layer : null;
  })();
  const able: boolean = canStyle(orig);
  const [style, setStyle] = useState<LayerStyle>(() => ({ ...structuredClone(able ? (orig!.style ?? {}) : {}), off: undefined }));
  const [fill, setFill] = useState(orig?.fillOpacity ?? 1);
  const [base, setBase] = useState({ blend: orig?.blend ?? 'normal', opacity: orig?.opacity ?? 1, fxGroup: !!orig?.fxGroup });
  const [range, setRange] = useState<BlendIf>(orig?.blendIf ?? {});
  const [mini, setMini] = useState(!!req?.mini);
  const [shown, setShown] = useState(true);
  const [picked, setPicked] = useState('');
  const [naming, setNaming] = useState(false);
  const [menu, setMenu] = useState(false);
  const [, bump] = useState(0);
  const [sel, setSel] = useState<Sel>(() => {
    if (!able || req?.focus === 'blend') return { k: 'blend', i: 0 };
    if (req?.focus === 'styles') return { k: 'styles', i: 0 };
    return { k: req?.focus ?? FX_LIST.find((f) => orig!.style?.[f.id]?.enabled)?.id ?? 'blend', i: req?.i ?? 0 } as Sel;
  });

  const patch = () => ({ fillOpacity: fill < 1 ? fill : undefined, blendIf: cleanBlendIf(range), blend: base.blend, opacity: base.opacity, fxGroup: base.fxGroup || undefined });
  // voorvertoning: de laag met deze stijl, zonder geschiedenisstap
  useEffect(() => {
    if (!doc || !orig) return;
    const t = setTimeout(() => {
      doc.previewLayers = shown ? mapLayer(doc.history.current.layers, layerId, (l) => ({ ...l, ...(able ? { style } : {}), ...patch() }) as Layer) : null;
      doc.emit();
    }, 8);
    return () => clearTimeout(t);
  }, [style, fill, range, base, shown]);
  // de handgrepen op de foto volgen het gekozen effect
  useEffect(() => {
    if (doc && able) setUi({ styleLive: { docId: doc.id, layerId, style, sel: mini || sel.k === 'blend' || sel.k === 'styles' ? null : { k: sel.k, i: sel.i }, change: setStyle } });
  }, [style, sel, mini]);
  useEffect(
    () => () => {
      setUi({ styleLive: null });
      if (doc) {
        doc.previewLayers = null;
        doc.emit();
      }
    },
    [],
  );
  const light = { angle: doc?.state.lightAngle ?? 120, altitude: doc?.state.lightAltitude ?? 30 };
  /** beginwaarden van een effect, met het licht van dit document */
  const fresh = (k: FxKey): AnyFx => {
    const d = defaultEffect(k) as unknown as AnyFx;
    return d.global ? { ...d, angle: light.angle, ...(k === 'bevel' ? { altitude: light.altitude } : {}) } : d;
  };
  const count = useMemo(() => effectCount(style), [style]);

  if (!doc || !orig) return null;
  const close = () => setUi({ dialog: null, styleDialog: null });
  const apply = () => {
    doc.previewLayers = null;
    // uitgezette effecten blijven bewaard als er iets aan ingesteld was
    let keep = style;
    for (const { id } of FX_LIST) keep = setFxList(keep, id, fxList(style, id).filter((f) => f.enabled || JSON.stringify({ ...f, enabled: true }) !== JSON.stringify(fresh(id))));
    const next = able ? cleanStyle({ ...keep, off: undefined }, true) : undefined;
    const p = patch(), sig = (l: any) => JSON.stringify([l.style ?? null, l.fillOpacity ?? 1, cleanBlendIf(l.blendIf) ?? null, l.blend, l.opacity, !!l.fxGroup]);
    if (sig({ style: next, ...p }) !== sig(orig))
      doc.commit(shareLight(updateLayer(doc.history.current, layerId, { ...(able ? { style: next } : {}), ...p } as Partial<Layer>), next), !able || (JSON.stringify(next) === JSON.stringify(orig.style)) ? 'Overvloeiopties' : !next && orig.style ? 'Laagstijl wissen' : 'Laagstijl');
    else doc.emit();
    close();
  };
  const fxSel = sel.k === 'blend' || sel.k === 'styles' ? null : (sel as FxSel);
  const k = fxSel?.k, def = k ? fresh(k) : null;
  const list = k ? fxList(style, k) : [];
  const fx = fxSel ? list[fxSel.i] : undefined;
  const set = (p: Vals) => fxSel && setStyle((s) => patchFx(getFx(s, fxSel.k, fxSel.i) ? s : putFx(s, fxSel.k, fxSel.i, fresh(fxSel.k)), fxSel.k, fxSel.i, { enabled: true, ...(fxSel.sub === 'contour' ? { contourOn: true } : {}), ...p }));
  const aim = (angle: number, altitude?: number) => fxSel && setStyle((s) => aimFx(patchFx(getFx(s, fxSel.k, fxSel.i) ? s : putFx(s, fxSel.k, fxSel.i, fresh(fxSel.k)), fxSel.k, fxSel.i, { enabled: true }), fxSel.k, fxSel.i, angle, altitude));
  const toggleGlobal = (on: boolean) => {
    if (!fxSel) return;
    if (!on) return set({ global: undefined });
    // het licht dat er al is: van een ander effect in deze stijl, anders van het document
    const other = (['bevel', 'dropShadow', 'innerShadow'] as FxKey[]).flatMap((x) => fxList(style, x)).find((x) => x.global && x.enabled) as Vals | undefined;
    const a = { angle: other?.angle ?? light.angle, altitude: other?.altitude ?? light.altitude };
    set({ global: true, angle: a.angle, ...(fxSel.k === 'bevel' ? { altitude: a.altitude } : {}) });
  };
  const toggle = (id: FxKey, i: number, on: boolean) => {
    setStyle((s) => putFx(s, id, i, { ...(getFx(s, id, i) ?? fresh(id)), enabled: on }));
    setSel({ k: id, i });
  };
  const toggleSub = (sub: 'contour' | 'texture', on: boolean) => {
    setStyle((s) => {
      const b = (getFx(s, 'bevel', 0) ?? fresh('bevel')) as Vals;
      return putFx(s, 'bevel', 0, { ...b, ...(on ? { enabled: true } : {}), ...(sub === 'contour' ? { contourOn: on } : { texture: { ...complete('bevel', b as AnyFx, fresh('bevel')).texture, on } }) } as AnyFx);
    });
    setSel({ k: 'bevel', i: 0, sub });
  };
  const add = (id: FxKey) => {
    const l = fxList(style, id), i = l.length;
    setMenu(false);
    setStyle((s) => putFx(s, id, i, { ...(l[i - 1] ? structuredClone(l[i - 1]) : fresh(id)), enabled: true }));
    setSel({ k: id, i });
  };
  const remove = () => {
    if (!fxSel || !fx) return;
    setStyle((s) => setFxList(s, fxSel.k, fxList(s, fxSel.k).filter((_, j) => j !== fxSel.i)));
    setSel({ k: fxSel.k, i: Math.max(0, fxSel.i - 1) });
  };
  const shift = (by: -1 | 1) => {
    if (!fxSel) return;
    const l = [...list], to = fxSel.i + by;
    [l[fxSel.i], l[to]] = [l[to], l[fxSel.i]];
    setStyle((s) => setFxList(s, fxSel.k, l));
    setSel({ k: fxSel.k, i: to });
  };
  const pick = async (p: StylePreset) => {
    setPicked(p.id);
    const s = fitPreset(p, await styleSize(doc, orig), ui().styleFit);
    setStyle(s);
    setFill(p.fillOpacity ?? 1);
  };
  const saveNew = async (name: string) => {
    setNaming(false);
    const clean = cleanStyle(style), n = name.trim().slice(0, 80);
    if (!clean || !n) return;
    const old = own.find((p) => !p.group && p.name.toLowerCase() === n.toLowerCase());
    const p: StylePreset = { id: old?.id ?? newId('st'), name: n, style: structuredClone(clean), ...(fill < 1 ? { fillOpacity: fill } : {}), ref: (await styleSize(doc, orig)) ?? undefined };
    await saveStyles(old ? own.map((x) => (x.id === p.id ? p : x)) : [...own, p]);
    setPicked(p.id);
    toast(`Stijl ${n} staat bij je eigen stijlen.`);
  };
  const makeDefault = () => {
    if (!k || !fx) return;
    const { enabled: _e, ...v } = fx;
    void saveFxDefault(k, v).then(() => { bump((n) => n + 1); toast('Nieuwe effecten van deze soort beginnen voortaan zo.'); }, oops);
  };
  const resetDefault = async (factory: boolean) => {
    if (!fxSel) return;
    if (factory) await saveFxDefault(fxSel.k, null).catch(oops);
    setStyle((s) => putFx(s, fxSel.k, fxSel.i, fresh(fxSel.k)));
    bump((n) => n + 1);
  };
  const hasOwn = !!k && ownDefaults().some((d) => d.k === k);
  const title = able ? 'Laagstijl' : 'Overvloeiopties', en = able ? 'Layer Style' : 'Blending Options';
  const buttons = (
    <>
      <button type="button" className="primary" onClick={apply}>Toepassen</button>
      <button type="button" onClick={close}>Annuleren</button>
    </>
  );
  if (mini)
    return (
      <Floating title="Licht en schaduw" en="Layer Style" place="style-mini" className="style-mini" onClose={close}>
        <div className="form">
          <p className="hint">Sleep de lamp om het licht te draaien, dichter bij het midden is hoger. Sleep de punt van een lijn om de schaduw te verplaatsen.</p>
          {!fxList(style, 'dropShadow').some((f) => f.enabled) && <button type="button" onClick={() => toggle('dropShadow', 0, true)}><Icon.plus size={14} /> Slagschaduw toevoegen</button>}
          <footer>
            <button type="button" title="Alle instellingen tonen (Layer Style)" onClick={() => setMini(false)}>Alle instellingen</button>
            <span className="spacer" />
            <button type="button" onClick={close}>Annuleren</button>
            <button type="button" className="primary" onClick={apply}>Toepassen</button>
          </footer>
        </div>
      </Floating>
    );
  const row = (id: FxKey, i: number) => {
    const f = FX_LIST.find((x) => x.id === id)!, on = !!getFx(style, id, i)?.enabled;
    return (
      <li key={`${id}${i}`} role="option" tabIndex={0} aria-selected={k === id && fxSel!.i === i && !fxSel!.sub} className={k === id && fxSel!.i === i && !fxSel!.sub ? 'active' : ''} title={f.en} data-fx={id} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.key === ' ' ? toggle(id, i, !on) : setSel({ k: id, i }); } }} onClick={() => setSel({ k: id, i })}>
        <input type="checkbox" tabIndex={-1} checked={on} onClick={(e) => e.stopPropagation()} onChange={(e) => toggle(id, i, e.target.checked)} aria-label={i ? `${f.nl} ${i + 1}` : f.nl} />
        <span>{f.nl}{i ? ` ${i + 1}` : ''}</span>
        {isMulti(id) && <button type="button" className="icon-btn" title={`Nog een: ${f.nl.toLowerCase()} (Add)`} onClick={(e) => { e.stopPropagation(); add(id); }}><Icon.plus size={12} /></button>}
      </li>
    );
  };
  const bevel = complete('bevel', getFx(style, 'bevel', 0), fresh('bevel'));
  const subRow = (sub: 'contour' | 'texture', nl: string, e2: string, on: boolean) => (
    <li key={sub} role="option" tabIndex={0} aria-selected={k === 'bevel' && fxSel!.sub === sub} className={`sub ${k === 'bevel' && fxSel!.sub === sub ? 'active' : ''}`} title={e2} data-fx={sub} onKeyDown={(e) => { if (e.key === 'Enter') setSel({ k: 'bevel', i: 0, sub }); }} onClick={() => setSel({ k: 'bevel', i: 0, sub })}>
      <input type="checkbox" tabIndex={-1} checked={on} onClick={(e) => e.stopPropagation()} onChange={(e) => toggleSub(sub, e.target.checked)} aria-label={nl} />
      <span>{nl}</span>
    </li>
  );
  const page = (id: 'styles' | 'blend', nl: string, e2: string) => <li key={id} role="option" tabIndex={0} aria-selected={sel.k === id} className={`fx-page ${sel.k === id ? 'active' : ''}`} title={e2} data-fx={id} onKeyDown={(e) => { if (e.key === 'Enter') setSel({ k: id, i: 0 }); }} onClick={() => setSel({ k: id, i: 0 })}><span>{nl}</span></li>;
  const info = sel.k === 'blend' ? { nl: 'Overvloeiopties', en: 'Blending Options' } : sel.k === 'styles' ? { nl: 'Stijlen', en: 'Styles' } : fxSel!.sub === 'contour' ? { nl: 'Contour', en: 'Contour' } : fxSel!.sub === 'texture' ? { nl: 'Structuur', en: 'Texture' } : FX_LIST.find((f) => f.id === k)!;
  const vals = k ? complete(k, fx, def!) : null;
  return (
    <Floating title={title} en={en} place={able ? 'style' : 'blend'} className={able ? 'style-dialog' : ''} onClose={close} extra={able && <button type="button" className="icon-btn" title="Kleiner venster, om licht en schaduw op de foto te verslepen" onClick={() => setMini(true)}><Icon.move size={15} /></button>}>
      <div className={able ? 'fx-dialog' : 'fx-dialog only-blend'}>
        {able && (
          <div className="fx-side">
            <ul className="fx-list" role="listbox" aria-label="Effecten">
              {page('styles', 'Stijlen', 'Styles')}
              {page('blend', 'Overvloeiopties', 'Blending Options')}
              {FX_LIST.flatMap((f) => [
                ...Array.from({ length: Math.max(1, fxList(style, f.id).length) }, (_, i) => row(f.id, i)),
                ...(f.id === 'bevel' ? [subRow('contour', 'Contour', 'Contour', !!getFx(style, 'bevel', 0) && (bevel.contourOn ?? (bevel.contour !== 'linear'))), subRow('texture', 'Structuur', 'Texture', !!bevel.texture.on)] : []),
              ])}
            </ul>
            <div className="fx-foot">
              <button type="button" className="icon-btn" aria-expanded={menu} title="Effect toevoegen of opruimen (Effects)" onClick={() => setMenu(!menu)}><i>fx</i></button>
              <button type="button" className="icon-btn" disabled={!fxSel || !fx || fxSel.i === 0} title="Omhoog: ligt boven de andere van dezelfde soort (Move Effect Up)" onClick={() => shift(-1)}><span className="flip"><Icon.chevronDown size={14} /></span></button>
              <button type="button" className="icon-btn" disabled={!fxSel || !fx || fxSel.i >= list.length - 1} title="Omlaag (Move Effect Down)" onClick={() => shift(1)}><Icon.chevronDown size={14} /></button>
              <button type="button" className="icon-btn" disabled={!fx} title="Effect weghalen (Delete Effect)" onClick={remove}><Icon.trash size={14} /></button>
              {menu && (
                <div className="fx-menu" role="menu">
                  {FX_LIST.filter((f) => isMulti(f.id)).map((f) => <button key={f.id} type="button" role="menuitem" title={f.en} onClick={() => add(f.id)}>{f.nl} toevoegen</button>)}
                  <hr />
                  <button type="button" role="menuitem" title="Delete Hidden Effects" onClick={() => { setMenu(false); setStyle((s) => cleanStyle(s) ?? {}); if (fxSel) setSel({ k: fxSel.k, i: 0 }); }}>Uitgezette effecten weghalen</button>
                  <button type="button" role="menuitem" title="Clear Layer Style" onClick={() => { setMenu(false); setStyle({}); if (fxSel) setSel({ k: fxSel.k, i: 0 }); }}>Alle effecten weghalen</button>
                </div>
              )}
            </div>
          </div>
        )}
        <div className="fx-form">
          <h3 title={info.en}>{info.nl}{fxSel?.i ? ` ${fxSel.i + 1}` : ''}</h3>
          {sel.k === 'styles' && (
            <>
              <FitCheck />
              <StyleGrid onPick={(p) => void pick(p).catch(oops)} current={picked} />
            </>
          )}
          {sel.k === 'blend' && (
            <>
              <Section nl="Algemeen" en="General Blending">
                <Mode label="Modus" value={base.blend} pass={orig.kind === 'group'} onChange={(blend) => setBase({ ...base, blend })} />
                <Slider label="Dekking" en="Opacity" value={Math.round(base.opacity * 100)} def={100} min={0} max={100} unit="%" onChange={(v) => setBase({ ...base, opacity: v / 100 })} />
              </Section>
              <Section nl="Geavanceerd" en="Advanced Blending">
                {able && <Slider label="Vuldekking" en="Fill Opacity" value={Math.round(fill * 100)} def={100} min={0} max={100} unit="%" onChange={(v) => setFill(v / 100)} />}
                {able && <p className="hint">Vuldekking maakt alleen de laag zelf doorzichtig; de effecten blijven staan.</p>}
                {able && <Check label="Effecten binnen de laag samen mengen" en="Blend Interior Effects as Group" value={base.fxGroup} onChange={(fxGroup) => setBase({ ...base, fxGroup })} />}
              </Section>
              <Section nl="Overvloeien op helderheid" en="Blend If">
                <BlendIfEditor value={range} onChange={setRange} />
              </Section>
            </>
          )}
          {k && (
            <>
              <EffectForm key={`${k}${fxSel!.i}${fxSel!.sub ?? ''}`} k={k} sub={fxSel!.sub} f={vals!} d={def!} set={set} aim={aim} toggleGlobal={toggleGlobal} />
              {!fxSel!.sub && (
                <div className="btn-row fx-defaults">
                  <button type="button" disabled={!fx} title="Nieuwe effecten van deze soort beginnen voortaan met deze waarden (Make Default)" onClick={makeDefault}>Standaard maken</button>
                  <button type="button" title="Terug naar de standaardwaarden (Reset to Default)" onClick={() => void resetDefault(false)}>Standaard herstellen</button>
                  {hasOwn && <button type="button" title="Je eigen standaard vergeten en de waarden van YeluStudio terugzetten" onClick={() => void resetDefault(true)}>Beginwaarden</button>}
                </div>
              )}
            </>
          )}
        </div>
        <div className="fx-actions">
          {buttons}
          {!able && <button type="button" title="Alles weer normaal (Reset)" onClick={() => { setRange({}); setFill(1); setBase({ blend: orig.kind === 'group' ? 'passThrough' : 'normal', opacity: 1, fxGroup: false }); }}>Standaard</button>}
          {able && (naming ? (
            <form className="fx-new" onSubmit={(e) => { e.preventDefault(); void saveNew(new FormData(e.currentTarget).get('n')!.toString()).catch(oops); }}>
              <input name="n" data-esc autoFocus placeholder="Naam" aria-label="Naam van de stijl" defaultValue={own.find((p) => p.id === picked)?.name ?? ''} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setNaming(false); } }} />
              <button type="submit">Stijl bewaren</button>
            </form>
          ) : (
            <button type="button" disabled={!count} title="Bewaart deze combinatie bij je eigen stijlen (New Style)" onClick={() => setNaming(true)}>Nieuwe stijl…</button>
          ))}
          <Check label="Voorbeeld" en="Preview: aan of uit op de foto" value={shown} onChange={setShown} />
          {able && <StyleSwatch style={style} fill={fill} />}
          {able && <p className="hint">{count} effect{count === 1 ? '' : 'en'} aan</p>}
        </div>
      </div>
    </Floating>
  );
}

/** Meeschalen: een stijl past dan op een klein logo even goed als op een grote foto. */
export function FitCheck() {
  const on = useUi((s) => s.styleFit);
  return <Check label="Meeschalen met de laag" en="Past de maten van een stijl aan de grootte van de laag aan (Scale Styles)" value={on} onChange={(styleFit) => setUi({ styleFit })} />;
}
