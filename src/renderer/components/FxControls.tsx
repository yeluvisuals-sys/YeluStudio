// Onderdelen van het venster Laagstijl: contour kiezen en tekenen, en het wiel voor de lichtrichting.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CONTOURS, contourAt, contourName, contourPoints, curveTable, type Contour, type ContourPt, type CustomContour } from '../../core/contour';
import { newId } from '../../core/document';
import { exportContours, loadContours } from '../app/psFiles';
import { saveContours, type OwnContour } from '../app/library';
import { runTask, toast, useUi } from '../app/store';
import { turn } from '../doc/styleLive';
import { Icon } from './icons';
import { Floating, Slider } from './SelectionDialogs';

const oops = (e: any) => toast(String(e?.message ?? e), 'error');
const copy = (p: ContourPt[]): ContourPt[] => p.map((q) => (q[2] ? [q[0], q[1], true] : [q[0], q[1]]));
const same = (a: ContourPt[], b: ContourPt[]) => JSON.stringify(copy(a)) === JSON.stringify(copy(b));

function line(pts: ContourPt[], n: number, size: number) {
  const t = curveTable(pts);
  return Array.from({ length: n + 1 }, (_, i) => `${((i / n) * size).toFixed(1)},${(size - size * contourAt(t, i / n)).toFixed(1)}`).join(' ');
}
export function ContourIcon({ value, size = 30 }: { value: Contour; size?: number }) {
  const pts = contourPoints(value), p = line(pts, 40, 32);
  return (
    <svg className="contour-icon" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <polygon points={`0,32 ${p} 32,32`} fill="currentColor" fillOpacity={0.28} />
      <polyline points={p} fill="none" stroke="currentColor" strokeWidth={1.5} />
    </svg>
  );
}

/** Contour kiezen: klik op het vakje om hem te bewerken, op de naam voor de lijst. */
export function ContourField({ label = 'Contour', en = 'Contour', value, onChange, children }: { label?: string; en?: string; value: Contour | undefined; onChange: (c: Contour) => void; children?: React.ReactNode }) {
  const [list, setList] = useState(false);
  const [edit, setEdit] = useState<Contour | null>(null);
  const own = useUi((s) => s.contours);
  const cur = value ?? 'linear', pts = contourPoints(cur);
  const cell = (key: string, name: string, c: Contour, tip = name) => (
    <button key={key} type="button" role="option" aria-selected={same(contourPoints(c), pts)} className={same(contourPoints(c), pts) ? 'on' : ''} title={tip} onClick={() => { onChange(c); setList(false); }}>
      <ContourIcon value={c} size={34} />
    </button>
  );
  return (
    <div className="contour-field">
      <div className="fx-line" title={`${label} (${en}): hoe het effect van rand tot rand verloopt`}>
        <span className="slider-label">{label}</span>
        <button type="button" className="contour-open" title="Contour bewerken (Contour Editor)" aria-label={`${label} bewerken`} onClick={() => setEdit(cur)}><ContourIcon value={cur} /></button>
        <button type="button" className="contour-name" aria-expanded={list} onClick={() => setList(!list)}><span>{contourName(cur)}</span><Icon.chevronDown size={12} /></button>
        {children}
      </div>
      {list && (
        <div className="contour-list">
          <div className="contour-cells" role="listbox" aria-label="Contouren">
            {CONTOURS.map((c) => cell(c.id, c.nl, c.id, `${c.nl} (${c.en})`))}
            {own.map((c) => cell(c.id, c.name, { name: c.name, pts: c.pts }))}
          </div>
          <div className="btn-row">
            <button type="button" title="Contouren uit Photoshop laden, .shc (Load Contours)" onClick={() => void loadContours().catch(oops)}>Laden…</button>
            {own.length > 0 && <button type="button" title="Al je eigen contouren als .shc bewaren (Save Contours)" onClick={() => void exportContours(own, 'Mijn contouren').catch(oops)}>Bewaren…</button>}
          </div>
        </div>
      )}
      {edit && createPortal(<ContourEditor value={edit} onChange={onChange} onClose={(ok) => { if (!ok) onChange(edit); setEdit(null); }} />, document.body)}
    </div>
  );
}

const SZ = 256;

/** De contour zelf tekenen: punten zetten, verslepen en hoeken maken. */
export function ContourEditor({ value, onChange, onClose }: { value: Contour; onChange: (c: Contour) => void; onClose: (ok: boolean) => void }) {
  const own = useUi((s) => s.contours);
  const [pts, setPts] = useState<ContourPt[]>(() => copy(contourPoints(value)));
  const [name, setName] = useState(() => contourName(value));
  const [sel, setSel] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const preset = CONTOURS.find((c) => same(c.pts, pts));
    onChange(preset ? preset.id : { name, pts });
  }, [pts]);
  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svg.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height];
  };
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const snap = (v: number) => Math.round(clamp(v) * 1000) / 1000;
  const drag = (i: number, e: React.PointerEvent, start: ContourPt[]) => {
    e.preventDefault();
    e.stopPropagation();
    setSel(i);
    const el = svg.current!;
    el.focus({ preventScroll: true });
    el.setPointerCapture(e.pointerId);
    let gone = false;
    const move = (m: PointerEvent) => {
      const [x, y] = at(m), last = start.length - 1, mid = i > 0 && i < last;
      gone = mid && (x < -0.1 || x > 1.1 || y < -0.1 || y > 1.1);
      const np = copy(start);
      const px = i === 0 ? 0 : i === last ? 1 : Math.min(start[i + 1][0] - 0.004, Math.max(start[i - 1][0] + 0.004, x));
      np[i] = np[i][2] ? [snap(px), snap(y), true] : [snap(px), snap(y)];
      setPts(gone ? np.filter((_, k) => k !== i) : np);
      setSel(gone ? null : i);
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const add = (e: React.PointerEvent) => {
    if (e.button) return;
    const [x, y] = at(e);
    const near = pts.findIndex((p) => Math.abs(p[0] - x) < 0.02);
    if (near >= 0) return drag(near, e, copy(pts));
    const np = [...copy(pts), [snap(x), snap(y)] as ContourPt].sort((a, b) => a[0] - b[0]);
    setPts(np);
    drag(np.findIndex((p) => p[0] === snap(x)), e, np);
  };
  const cur = sel !== null ? pts[sel] : null;
  const patch = (p: Partial<{ x: number; y: number; corner: boolean }>) => {
    const i = sel!, q = pts[i], end = i === 0 || i === pts.length - 1;
    const x = end || p.x === undefined ? q[0] : Math.min(pts[i + 1][0] - 0.004, Math.max(pts[i - 1][0] + 0.004, p.x)), y = clamp(p.y ?? q[1]), c = p.corner ?? !!q[2];
    setPts(pts.map((o, k) => (k === i ? (c ? [x, y, true] : [x, y]) : o)));
  };
  const save = async () => {
    const n = name.trim().slice(0, 80) || 'Eigen contour', old = own.find((c) => c.name.toLowerCase() === n.toLowerCase());
    const c: OwnContour = { id: old?.id ?? newId('co'), name: n, pts: copy(pts) };
    await saveContours(old ? own.map((x) => (x.id === c.id ? c : x)) : [...own, c]);
    toast(`Contour ${n} staat in je lijst.`);
  };
  const mine = own.find((c) => same(c.pts, pts));
  return (
    <Floating title="Contour bewerken" en="Contour Editor" place="contour" className="contour-editor" onClose={() => onClose(false)}>
      <div className="form">
        <div className="fx-line">
          <span className="slider-label">Voorinstelling</span>
          <select
            aria-label="Voorinstelling"
            title="Preset"
            value={CONTOURS.find((c) => same(c.pts, pts))?.id ?? mine?.id ?? ''}
            onChange={(e) => {
              const c = CONTOURS.find((x) => x.id === e.target.value), o = own.find((x) => x.id === e.target.value);
              if (c || o) { setName(c?.nl ?? o!.name); setPts(copy(c?.pts ?? o!.pts)); setSel(null); }
            }}
          >
            <option value="">Aangepast</option>
            <optgroup label="Meegeleverd">{CONTOURS.map((c) => <option key={c.id} value={c.id} title={c.en}>{c.nl}</option>)}</optgroup>
            {own.length > 0 && <optgroup label="Eigen contouren">{own.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>}
          </select>
        </div>
        <svg
          ref={svg}
          className="curves contour-canvas"
          viewBox={`0 0 ${SZ} ${SZ}`}
          tabIndex={0}
          role="application"
          aria-label="Contour: klik om een punt te zetten, sleep om te vervormen"
          onPointerDown={add}
          onKeyDown={(e) => {
            if (sel === null) return;
            const step = e.shiftKey ? 0.1 : 0.01, k = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
            if (k) { e.preventDefault(); patch({ x: pts[sel][0] + k[0], y: pts[sel][1] + k[1] }); }
            if ((e.key === 'Delete' || e.key === 'Backspace') && sel > 0 && sel < pts.length - 1) { setPts(pts.filter((_, i) => i !== sel)); setSel(null); }
          }}
        >
          <g className="grid">{[1, 2, 3].map((k) => <g key={k}><line x1={(k * SZ) / 4} x2={(k * SZ) / 4} y1={0} y2={SZ} /><line y1={(k * SZ) / 4} y2={(k * SZ) / 4} x1={0} x2={SZ} /></g>)}</g>
          <polyline points={line(pts, 128, SZ)} fill="none" stroke="currentColor" strokeWidth={1.8} />
          {pts.map((p, i) => (p[2] ? (
            <rect key={i} className={'pt' + (i === sel ? ' sel' : '')} x={p[0] * SZ - 4.5} y={(1 - p[1]) * SZ - 4.5} width={9} height={9} onPointerDown={(e) => drag(i, e, copy(pts))} />
          ) : (
            <circle key={i} className={'pt' + (i === sel ? ' sel' : '')} cx={p[0] * SZ} cy={(1 - p[1]) * SZ} r={5} onPointerDown={(e) => drag(i, e, copy(pts))} />
          )))}
        </svg>
        <div className="contour-io">
          <label title="Input">Invoer <input type="number" min={0} max={100} step={0.1} disabled={!cur || sel === 0 || sel === pts.length - 1} value={cur ? Math.round(cur[0] * 1000) / 10 : ''} onChange={(e) => patch({ x: Number(e.target.value) / 100 })} /> %</label>
          <label title="Output">Uitvoer <input type="number" min={0} max={100} step={0.1} disabled={!cur} value={cur ? Math.round(cur[1] * 1000) / 10 : ''} onChange={(e) => patch({ y: Number(e.target.value) / 100 })} /> %</label>
          <label className="check" title="Een scherpe hoek in plaats van een vloeiende bocht (Corner)"><input type="checkbox" disabled={!cur || sel === 0 || sel === pts.length - 1} checked={!!cur?.[2]} onChange={(e) => patch({ corner: e.target.checked })} /> Hoek</label>
        </div>
        <p className="hint">Klik om een punt te zetten. Sleep een punt uit het vak, of druk op Delete, om het weg te halen.</p>
        <div className="fx-line">
          <span className="slider-label">Naam</span>
          <input aria-label="Naam van de contour" value={name} onChange={(e) => setName(e.target.value)} />
          <button type="button" title="In je lijst zetten (New)" onClick={() => void save().catch(oops)}>Toevoegen</button>
        </div>
        <div className="btn-row">
          <button type="button" title="Contouren uit Photoshop, .shc (Load)" onClick={() => void loadContours().then((l) => { if (l[0]) { setName(l[0].name); setPts(copy(l[0].pts)); setSel(null); } }, oops)}>Laden…</button>
          <button type="button" title="Deze contour als .shc bewaren (Save)" onClick={() => void exportContours([{ name, pts }], name).catch(oops)}>Bewaren…</button>
          {mine && <button type="button" title="Uit je lijst halen (Delete)" onClick={() => void runTask('Contour verwijderen', () => saveContours(own.filter((c) => c.id !== mine.id)))}>Verwijderen</button>}
        </div>
        <footer>
          <button type="button" onClick={() => onClose(false)}>Annuleren</button>
          <button type="button" className="primary" onClick={() => { const c: CustomContour = { name: name.trim() || 'Eigen contour', pts }; if (!CONTOURS.some((x) => same(x.pts, pts))) onChange(c); onClose(true); }}>Klaar</button>
        </footer>
      </div>
    </Floating>
  );
}

/** Lichtrichting met een wiel. Met `altitude` geeft de afstand tot het midden de hoogte van het licht. */
export function LightWheel({ angle, altitude, defAngle, defAltitude, onChange, children }: { angle: number; altitude?: number; defAngle: number; defAltitude?: number; onChange: (angle: number, altitude?: number) => void; children?: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const ball = altitude !== undefined, r = ball ? 1 - altitude / 90 : 0.72, a = (angle * Math.PI) / 180;
  const aim = (e: { clientX: number; clientY: number; shiftKey: boolean }) => {
    const b = ref.current!.getBoundingClientRect(), R = b.width / 2, dx = (e.clientX - b.left - R) / R, dy = -(e.clientY - b.top - R) / R;
    let g = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (e.shiftKey) g = Math.round(g / 15) * 15;
    onChange(turn(g), ball ? Math.round(90 * (1 - Math.min(1, Math.hypot(dx, dy)))) : undefined);
  };
  return (
    <div className="light-row">
      <div
        ref={ref}
        className={'light-wheel' + (ball ? ' ball' : '')}
        role="slider"
        tabIndex={0}
        aria-label={ball ? 'Lichtrichting en hoogte' : 'Hoek'}
        aria-valuenow={angle}
        aria-valuemin={-180}
        aria-valuemax={180}
        title={`${ball ? 'Sleep de lamp: de richting is de hoek, dichter bij het midden is hoger (Angle, Altitude)' : 'Sleep om te draaien (Angle)'}. Shift: per 15°`}
        onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); aim(e); }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && aim(e)}
        onKeyDown={(e) => { const s = { ArrowLeft: 1, ArrowUp: 1, ArrowRight: -1, ArrowDown: -1 }[e.key]; if (s) { e.preventDefault(); onChange(turn(angle + s * (e.shiftKey ? 15 : 1)), altitude); } }}
      >
        <i style={{ left: `${50 + 50 * r * Math.cos(a)}%`, top: `${50 - 50 * r * Math.sin(a)}%` }} />
        {!ball && <b style={{ transform: `rotate(${-angle}deg)` }} />}
      </div>
      <div className="light-fields">
        <Slider label="Hoek" en="Angle" value={angle} def={defAngle} min={-180} max={180} unit="°" onChange={(v) => onChange(v, altitude)} />
        {ball && <Slider label="Hoogte" en="Altitude" value={altitude} def={defAltitude ?? 30} min={0} max={90} unit="°" onChange={(v) => onChange(angle, v)} />}
        {children}
      </div>
    </div>
  );
}
