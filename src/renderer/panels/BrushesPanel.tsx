// Penselen: sets om uit te kiezen, en alles wat een penseelpunt doet (vorm, variatie, spreiding, textuur, symmetrie).
import { useEffect, useRef, useState } from 'react';
import { BUILTIN_BRUSHES, tipThumb, type BrushPreset, type OwnTip } from '../../core/brushPresets';
import { BUILTIN_TIPS, NO_DYN, dabsAt, rng, type BrushDyn, type Dab, type SymmetryType } from '../../core/brushDabs';
import { builtinPattern, patternPixels } from '../../core/pattern';
import type { BrushSettings } from '../gpu/brush';
import { applyBrush, brushKey, defineBrush, deleteBrush, deleteSet, exportSet, loadBrushFiles, renameBrush, renameSet, saveBrush, setBrush, SYMMETRY_TOOLS, tipTool } from '../app/brushes';
import { TOOL_BY_ID } from '../app/tools';
import { activeDoc, confirmDialog, runTask, setUi, toast, ui, useUi } from '../app/store';
import { Icon } from '../components/icons';
import { NumSlider } from './NumSlider';
import { PatternGrid } from './AdjustEditors';

const tints = new Map<string, OffscreenCanvas>();
/** De penseelpunt als licht beeld op doorzichtig, voor voorbeelden. */
function tipImage(t: OwnTip): OffscreenCanvas | null {
  const hit = tints.get(t.id);
  if (hit) return hit;
  const s = tipThumb(t);
  if (!s) return null;
  const px = new Uint8ClampedArray(s.w * s.h * 4);
  for (let i = 0; i < s.px.length; i++) px.set([222, 222, 222, s.px[i]], i * 4);
  const c = new OffscreenCanvas(s.w, s.h);
  c.getContext('2d')!.putImageData(new ImageData(px, s.w, s.h), 0, 0);
  tints.set(t.id, c);
  return c;
}

/** Tekent één stempel (benadering van wat de videokaart doet, voor de voorbeelden). */
function drawDab(g: CanvasRenderingContext2D, d: Dab, tip: OwnTip | null, hardness: number) {
  g.save();
  g.translate(d.x, d.y);
  g.rotate(d.angle);
  g.scale(d.fx ? -1 : 1, (d.fy ? -1 : 1) * d.round);
  g.globalAlpha = d.flow;
  const im = tip && tipImage(tip);
  if (im) {
    const k = (2 * d.r) / Math.max(im.width, im.height);
    g.drawImage(im, (-im.width * k) / 2, (-im.height * k) / 2, im.width * k, im.height * k);
  } else {
    const r = Math.max(0.5, d.r);
    const f = g.createRadialGradient(0, 0, 0, 0, 0, r);
    f.addColorStop(0, 'rgb(222,222,222)');
    f.addColorStop(Math.min(0.98, hardness), 'rgb(222,222,222)');
    f.addColorStop(Math.min(0.99, hardness + (1 - hardness) / 2), 'rgba(222,222,222,0.5)');
    f.addColorStop(1, 'rgba(222,222,222,0)');
    g.fillStyle = f;
    g.fillRect(-r, -r, 2 * r, 2 * r);
  }
  g.restore();
}

/** Voorbeeld van een streek met deze instellingen. */
function StrokePreview({ b }: { b: BrushSettings }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const g = c.getContext('2d')!;
    const W = c.width, H = c.height;
    g.clearRect(0, 0, W, H);
    const dyn = { ...NO_DYN, ...b.dyn };
    const size = Math.max(2, Math.min(b.size, dyn.scatter > 1 ? 24 : 52));
    const rnd = rng(5);
    const dabs: Dab[] = [];
    const at = (t: number): [number, number] => [34 + (W - 68) * t, H / 2 - Math.sin(t * Math.PI * 2) * (H / 2 - 34)];
    let last = at(0), acc = Infinity;
    const step = Math.max(1, size * b.spacing);
    for (let i = 0; i <= 600; i++) {
      const p = at(i / 600), len = Math.hypot(p[0] - last[0], p[1] - last[1]);
      acc += len;
      if (acc >= step) {
        const q = at(i / 600 + 0.002);
        dabsAt(p[0], p[1], Math.atan2(q[1] - p[1], q[0] - p[0]), size, b.flow, dyn, rnd, dabs);
        acc = 0;
      }
      last = p;
    }
    for (const d of dabs.slice(0, 1500)) drawDab(g, d, (b.tip as OwnTip) ?? null, b.hardness);
    if (dyn.texture) {
      // textuur erover: donkere stukken van het patroon nemen verf weg
      const { w, h, px } = patternPixels(dyn.texture.pattern);
      const im = g.getImageData(0, 0, W, H);
      const s = Math.max(0.01, dyn.texture.scale);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = ((Math.floor(y / s) % h) * w + (Math.floor(x / s) % w)) * 4;
        const a = px[i + 3] / 255;
        let t = ((px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255) * a + 1 - a;
        if (dyn.texture.invert) t = 1 - t;
        const o = (y * W + x) * 4 + 3, v = im.data[o] / 255;
        im.data[o] = 255 * (dyn.texture.mode === 'multiply' ? v * (1 - dyn.texture.depth + t * dyn.texture.depth) : Math.max(0, v - (1 - t) * dyn.texture.depth));
      }
      g.putImageData(im, 0, 0);
    }
    if (dyn.wetEdges) {
      const im = g.getImageData(0, 0, W, H);
      for (let i = 3; i < im.data.length; i += 4) {
        const v = Math.min(1, (im.data[i] / 255) * 1.6), t = Math.min(1, Math.max(0, (v - 0.55) / 0.45));
        im.data[i] = 255 * v * (1 - 0.55 * t * t * (3 - 2 * t));
      }
      g.putImageData(im, 0, 0);
    }
  }, [b]);
  return <canvas ref={ref} className="brush-preview" width={296} height={88} aria-label="Voorbeeld van de streek" />;
}

export function BrushThumb({ tip, hardness, dyn, size = 40 }: { tip: OwnTip | null | undefined; hardness: number; dyn?: Partial<BrushDyn>; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = ref.current!.getContext('2d')!;
    g.clearRect(0, 0, size, size);
    drawDab(g, { x: size / 2, y: size / 2, r: size * 0.42, angle: (-(dyn?.angle ?? 0) * Math.PI) / 180, round: dyn?.roundness ?? 1, flow: 1, fx: false, fy: false }, tip ?? null, hardness);
  }, [tip, hardness, dyn, size]);
  return <canvas ref={ref} width={size} height={size} />;
}

const Check = ({ label, en, value, onChange, disabled }: { label: string; en: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) => (
  <label className="adj-check" title={en}>
    <input type="checkbox" checked={value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /> {label}
  </label>
);

const SYMS: [SymmetryType, string, string][] = [
  ['vertical', 'Links en rechts', 'Vertical'], ['horizontal', 'Boven en onder', 'Horizontal'], ['both', 'Vier kwarten', 'Dual Axis'], ['diagonal', 'Diagonaal', 'Diagonal'],
  ['radial', 'Rondom (radiaal)', 'Radial'], ['mandala', 'Mandala', 'Mandala'],
];

export function BrushesPanel() {
  const tool = useUi((s) => s.tool);
  const key = brushKey();
  const b = useUi((s) => s[key]);
  const own = useUi((s) => s.brushes);
  const sym = useUi((s) => s.symmetry);
  const picking = useUi((s) => !!s.pickHandler);
  const [sel, setSel] = useState<string | null>(null);
  const [naming, setNaming] = useState<{ what: 'new' | 'brush' | 'set'; id: string; value: string } | null>(null);
  const [sect, setSect] = useState<Record<string, boolean>>({ shape: true });
  const dyn = { ...NO_DYN, ...b.dyn };
  const setDyn = (p: Partial<BrushDyn>) => setBrush({ dyn: { ...b.dyn, ...p } });
  const all = [...BUILTIN_BRUSHES, ...own];
  const groups = [...new Set(all.map((x) => x.group))];
  const cur = own.find((x) => x.id === sel) ?? null;
  const builtin = (g: string) => BUILTIN_BRUSHES.some((x) => x.group === g);
  const works = tipTool(tool) || !(tool in TOOL_BY_ID);
  const pick = (p: BrushPreset) => { setSel(p.id); applyBrush(p); };
  const commitName = async () => {
    if (!naming) return;
    const v = naming.value.trim().slice(0, 80);
    setNaming(null);
    if (!v) return;
    if (naming.what === 'new') setSel((await saveBrush(v, 'Eigen penselen')).id);
    else if (naming.what === 'brush') await renameBrush(naming.id, v);
    else await renameSet(naming.id, v);
  };
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e), 'error');
  const removeSet = async (g: string) => {
    const n = own.filter((x) => x.group === g).length;
    const v = await confirmDialog({ title: 'Penseelset verwijderen', text: `De set "${g}" met ${n} ${n === 1 ? 'penseel' : 'penselen'} verwijderen? Dit kun je niet ongedaan maken.`, buttons: [{ label: 'Annuleren', value: 'no' }, { label: 'Verwijderen', value: 'yes', danger: true }] });
    if (v === 'yes') await deleteSet(g);
  };
  const section = (id: string, nl: string, en: string, on: boolean, body: React.ReactNode) => (
    <details open={!!sect[id]} onToggle={(e) => { const open = (e.target as HTMLDetailsElement).open; setSect((s) => (!!s[id] === open ? s : { ...s, [id]: open })); }}>
      <summary title={en}>{nl}{on && <span className="dot" title="Aangepast" />}</summary>
      {sect[id] && <div className="brush-sect">{body}</div>}
    </details>
  );
  const pct = (label: string, en: string, k: keyof BrushDyn, max = 100) => <NumSlider label={label} en={en} min={0} max={max} value={Math.round((dyn[k] as number) * 100)} def={Math.round((NO_DYN[k] as number) * 100)} unit="%" onChange={(v) => setDyn({ [k]: v / 100 })} />;

  return (
    <div className="brushes-panel">
      <StrokePreview b={b} />
      <div className="brush-for">{works ? <>Voor: <b>{tipTool(tool) ? TOOL_BY_ID[tool].nl : 'Penseel'}</b></> : <>Een penseel kiezen schakelt over naar het gereedschap <b>Penseel</b>.</>}</div>
      <div className="brush-list" role="listbox" aria-label="Penselen">
        {groups.map((g) => (
          <div key={g} className="brush-group">
            <div className="brush-group-head">
              {naming?.what === 'set' && naming.id === g ? (
                <input autoFocus value={naming.value} aria-label="Naam van de set" onChange={(e) => setNaming({ ...naming, value: e.target.value })} onBlur={() => void commitName().catch(fail)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') void commitName().catch(fail); else if (e.key === 'Escape') setNaming(null); }} />
              ) : (
                <span title={builtin(g) ? undefined : 'Dubbelklik om de set te hernoemen'} onDoubleClick={() => !builtin(g) && setNaming({ what: 'set', id: g, value: g })}>{g}</span>
              )}
              {!builtin(g) && (
                <>
                  <button className="icon-btn" title={`De set "${g}" als bestand bewaren (Export Selected Brushes)`} onClick={() => void exportSet(g).catch(fail)}><Icon.exportFile size={14} /></button>
                  <button className="icon-btn" title={`De set "${g}" verwijderen (Delete Group)`} onClick={() => void removeSet(g).catch(fail)}><Icon.trash size={14} /></button>
                </>
              )}
            </div>
            <div className="brush-grid">
              {all.filter((x) => x.group === g).map((p) => (
                <button key={p.id} role="option" aria-selected={p.id === sel} className={p.id === sel ? 'on' : ''} title={`${p.name} (${p.size} px)`} onClick={() => pick(p)}>
                  <BrushThumb tip={p.tip} hardness={p.hardness} dyn={p.dyn} />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {naming && naming.what !== 'set' ? (
        <form className="btn-row brush-actions" onSubmit={(e) => { e.preventDefault(); void commitName().catch(fail); }}>
          <input autoFocus value={naming.value} aria-label="Naam van het penseel" onChange={(e) => setNaming({ ...naming, value: e.target.value })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setNaming(null); }} />
          <button type="submit">Bewaren</button>
        </form>
      ) : (
        <div className="btn-row brush-actions">
          <button className="icon-btn" title="Dit penseel met zijn instellingen bewaren (New Brush Preset)" onClick={() => setNaming({ what: 'new', id: '', value: 'Mijn penseel' })}><Icon.plus /></button>
          <button className="icon-btn" disabled={!cur} title="Naam wijzigen (Rename Brush)" onClick={() => cur && setNaming({ what: 'brush', id: cur.id, value: cur.name })}><Icon.pencil /></button>
          <button className="icon-btn" disabled={!cur} title="Penseel verwijderen (Delete Brush)" onClick={() => { if (cur) { void deleteBrush(cur.id).catch(fail); setSel(null); } }}><Icon.trash /></button>
          <button title="Maakt een penseelpunt van de selectie of de hele foto: donker wordt verf (Define Brush Preset)" onClick={() => { const d = activeDoc(); if (!d) return toast('Open eerst een foto.', 'info'); void runTask('Penseel maken', () => defineBrush(d)); }}>Uit selectie</button>
          <button title="Penselen van Photoshop (.abr) of een bewaarde set laden (Import Brushes)" onClick={() => void loadBrushFiles().catch(fail)}>Laden…</button>
        </div>
      )}
      <div className="brush-settings">
        {section('shape', 'Penseelpunt', 'Brush Tip Shape', false, <>
          <div className="tip-grid" role="listbox" aria-label="Vorm van de punt">
            <button role="option" aria-selected={!b.tip} className={!b.tip ? 'on' : ''} title="Rond (Round)" onClick={() => setBrush({ tip: null })}><BrushThumb tip={null} hardness={b.hardness} size={28} /></button>
            {[...BUILTIN_TIPS, ...[...new Map(own.filter((x) => x.tip && !x.tip.id.startsWith('in-')).map((x) => [x.tip!.id, x.tip!])).values()]].map((t) => (
              <button key={t.id} role="option" aria-selected={b.tip?.id === t.id} className={b.tip?.id === t.id ? 'on' : ''} title={t.name + ('en' in t ? ` (${t.en})` : '')} onClick={() => setBrush({ tip: { id: t.id, name: t.name, w: t.w, h: t.h, ...('thumb' in t ? { thumb: t.thumb } : {}) } as OwnTip })}><BrushThumb tip={t} hardness={1} size={28} /></button>
            ))}
          </div>
          <NumSlider label="Grootte" en="Size" min={1} max={2500} value={b.size} def={60} unit="px" onChange={(v) => setBrush({ size: v })} />
          {!b.tip && !b.aliased && <NumSlider label="Hardheid" en="Hardness" min={0} max={100} value={Math.round(b.hardness * 100)} def={80} unit="%" onChange={(v) => setBrush({ hardness: v / 100 })} />}
          <NumSlider label="Tussenruimte" en="Spacing" min={1} max={1000} value={Math.round(b.spacing * 100)} def={10} unit="%" onChange={(v) => setBrush({ spacing: v / 100 })} />
          <NumSlider label="Vloeiing" en="Smoothing: vlakt een bibberende hand uit" min={0} max={100} value={Math.round((b.smoothing ?? 0) * 100)} def={10} unit="%" onChange={(v) => setBrush({ smoothing: v / 100 })} />
          <NumSlider label="Hoek" en="Angle" min={-180} max={180} value={dyn.angle} def={0} unit="°" onChange={(v) => setDyn({ angle: v })} />
          <NumSlider label="Rondheid" en="Roundness" min={1} max={100} value={Math.round(dyn.roundness * 100)} def={100} unit="%" onChange={(v) => setDyn({ roundness: v / 100 })} />
          <Check label="Draait mee met de streek" en="Angle Control: Direction" value={dyn.followDirection} onChange={(v) => setDyn({ followDirection: v })} />
          <Check label="Aquarelrand" en="Wet Edges" value={dyn.wetEdges} onChange={(v) => setDyn({ wetEdges: v })} />
        </>)}
        {section('vary', 'Variatie', 'Shape Dynamics, Transfer', dyn.sizeJitter + dyn.angleJitter + dyn.roundJitter + dyn.flowJitter > 0 || dyn.flipX || dyn.flipY, <>
          {pct('Grootte', 'Size Jitter', 'sizeJitter')}
          {pct('Kleinste', 'Minimum Diameter', 'minSize')}
          {pct('Hoek', 'Angle Jitter', 'angleJitter')}
          {pct('Rondheid', 'Roundness Jitter', 'roundJitter')}
          {pct('Dekking', 'Opacity Jitter', 'flowJitter')}
          <Check label="Soms horizontaal spiegelen" en="Flip X Jitter" value={dyn.flipX} onChange={(v) => setDyn({ flipX: v })} />
          <Check label="Soms verticaal spiegelen" en="Flip Y Jitter" value={dyn.flipY} onChange={(v) => setDyn({ flipY: v })} />
        </>)}
        {section('scatter', 'Spreiding', 'Scattering', dyn.scatter > 0 || dyn.count > 1, <>
          {pct('Spreiding', 'Scatter', 'scatter', 1000)}
          <Check label="Ook langs de streek" en="Both Axes" value={dyn.bothAxes} onChange={(v) => setDyn({ bothAxes: v })} />
          <NumSlider label="Aantal" en="Count" min={1} max={16} value={dyn.count} def={1} onChange={(v) => setDyn({ count: v })} />
          {pct('Aantal varieert', 'Count Jitter', 'countJitter')}
        </>)}
        {section('texture', 'Textuur', 'Texture', !!dyn.texture, <>
          <Check label="Textuur in de streek" en="Texture" value={!!dyn.texture} onChange={(v) => setDyn({ texture: v ? { pattern: builtinPattern('paper'), scale: 1, depth: 0.6, mode: 'subtract', invert: false } : null })} />
          {dyn.texture && <>
            <PatternGrid cur={dyn.texture.pattern} onPick={(p) => setDyn({ texture: { ...dyn.texture!, pattern: p } })} />
            <NumSlider label="Schaal" en="Scale" min={5} max={1000} value={Math.round(dyn.texture.scale * 100)} def={100} unit="%" onChange={(v) => setDyn({ texture: { ...dyn.texture!, scale: v / 100 } })} />
            <NumSlider label="Diepte" en="Depth" min={0} max={100} value={Math.round(dyn.texture.depth * 100)} def={60} unit="%" onChange={(v) => setDyn({ texture: { ...dyn.texture!, depth: v / 100 } })} />
            <label className="opt" title="Mode"><span>Modus</span>
              <select value={dyn.texture.mode} onChange={(e) => setDyn({ texture: { ...dyn.texture!, mode: e.target.value as 'multiply' | 'subtract' } })}>
                <option value="subtract">Aftrekken (Subtract)</option>
                <option value="multiply">Vermenigvuldigen (Multiply)</option>
              </select>
            </label>
            <Check label="Textuur omkeren" en="Invert" value={dyn.texture.invert} onChange={(v) => setDyn({ texture: { ...dyn.texture!, invert: v } })} />
          </>}
        </>)}
        {section('symmetry', 'Symmetrie', 'Paint Symmetry', !!sym.type, <>
          <label className="opt" title="Paint Symmetry"><span>Spiegelen</span>
            <select value={sym.type ?? ''} onChange={(e) => setUi({ symmetry: { ...sym, type: (e.target.value || null) as SymmetryType | null } })}>
              <option value="">Uit</option>
              {SYMS.map(([id, nl, en]) => <option key={id} value={id}>{nl} ({en})</option>)}
            </select>
          </label>
          {(sym.type === 'radial' || sym.type === 'mandala') && <NumSlider label="Delen" en="Segment Count" min={2} max={24} value={sym.n} def={6} onChange={(v) => setUi({ symmetry: { ...sym, n: v } })} />}
          {sym.type && (
            <div className="btn-row">
              <button className={picking ? 'active' : ''} title="Klik daarna in de foto waar het midden komt" onClick={() => {
                if (ui().pickHandler) return setUi({ pickHandler: null });
                const d = activeDoc();
                if (!d) return;
                toast('Klik in de foto waar het midden van de symmetrie komt.', 'info');
                setUi({ pickHandler: (x, y) => { setUi({ pickHandler: null, symmetry: { ...ui().symmetry, center: { docId: d.id, x, y } } }); } });
              }}>Midden aanwijzen</button>
              <button disabled={!sym.center} title="Midden van de foto" onClick={() => setUi({ symmetry: { ...sym, center: null } })}>Midden van de foto</button>
            </div>
          )}
          {sym.type && !SYMMETRY_TOOLS.includes(tool) && <div className="hint">Werkt met penseel, potlood, gum en de andere schilderpenselen; niet met klonen en retoucheren.</div>}
        </>)}
      </div>
    </div>
  );
}
