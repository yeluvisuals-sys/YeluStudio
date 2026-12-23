// Een hulplijn op een precieze plaats, en een indeling in kolommen en rijen.
import { useState } from 'react';
import { guideSplit, pxPer, UNIT_NAMES, type Unit } from '../../core/units';
import { activeDoc, setUi, ui } from '../app/store';
import { Floating } from './SelectionDialogs';

const close = () => setUi({ dialog: null });
const UNITS: Unit[] = ['px', 'cm', 'mm', 'in', 'pct'];

function UnitSelect({ value, onChange }: { value: Unit; onChange: (u: Unit) => void }) {
  return (
    <label title="Units">
      Eenheid
      <select value={value} onChange={(e) => onChange(e.target.value as Unit)}>{UNITS.map((u) => <option key={u} value={u} title={UNIT_NAMES[u][1]}>{UNIT_NAMES[u][0]}</option>)}</select>
    </label>
  );
}

export function GuideDialog() {
  const d = activeDoc();
  const [axis, setAxis] = useState<'v' | 'h'>('v');
  const [at, setAt] = useState(0);
  const [unit, setUnit] = useState<Unit>(ui().rulerUnit);
  if (!d) return null;
  const st = d.state, size = axis === 'v' ? st.width : st.height;
  const px = at * pxPer(unit, st.ppi ?? 300, size), ok = px >= 0 && px <= size;
  const add = () => {
    const g = st.guides ?? { h: [], v: [] };
    d.setGuides(axis === 'h' ? [...g.h, px] : g.h, axis === 'v' ? [...g.v, px] : g.v, 'Hulplijn plaatsen');
    setUi({ showGuides: true, dialog: null });
  };
  return (
    <Floating title="Hulplijn op plaats" en="New Guide" onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (ok) add(); }}>
        <label title="Orientation">
          Richting
          <select value={axis} onChange={(e) => setAxis(e.target.value as 'h' | 'v')}><option value="v">Verticaal, vanaf links</option><option value="h">Horizontaal, vanaf boven</option></select>
        </label>
        <label title="Position">Plaats<input type="number" step="any" autoFocus value={at} onChange={(e) => setAt(Number(e.target.value))} /></label>
        <UnitSelect value={unit} onChange={setUnit} />
        {!ok && <p className="error">Dat valt buiten de foto ({Math.round(size)} px).</p>}
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!ok}>Plaatsen</button>
        </footer>
      </form>
    </Floating>
  );
}

let last = { cols: 3, rows: 3, gapX: 0, gapY: 0, margin: 0, unit: 'px' as Unit, clear: true };

export function GuideLayoutDialog() {
  const d = activeDoc();
  const [v, setV] = useState(last);
  if (!d) return null;
  const st = d.state, ppi = st.ppi ?? 300;
  const px = (n: number, size: number) => n * pxPer(v.unit, ppi, size);
  const xs = guideSplit(st.width, v.cols, px(v.gapX, st.width), px(v.margin, st.width)), ys = guideSplit(st.height, v.rows, px(v.gapY, st.height), px(v.margin, st.height));
  const num = (key: 'cols' | 'rows' | 'gapX' | 'gapY' | 'margin', label: string, en: string, whole = false) => (
    <label title={en}>{label}<input type="number" min={0} step={whole ? 1 : 'any'} value={v[key]} onChange={(e) => setV({ ...v, [key]: Math.max(0, whole ? Math.min(100, Math.round(Number(e.target.value))) : Number(e.target.value)) })} /></label>
  );
  const add = () => {
    last = v;
    const g = v.clear ? { h: [], v: [] } : (st.guides ?? { h: [], v: [] });
    d.setGuides([...new Set([...g.h, ...ys])], [...new Set([...g.v, ...xs])], 'Hulplijnen indelen');
    setUi({ showGuides: true, dialog: null });
  };
  return (
    <Floating title="Hulplijnen indelen" en="New Guide Layout" onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <div className="row2">{num('cols', 'Kolommen', 'Columns', true)}{num('gapX', 'Tussenruimte', 'Gutter')}</div>
        <div className="row2">{num('rows', 'Rijen', 'Rows', true)}{num('gapY', 'Tussenruimte', 'Gutter')}</div>
        <div className="row2">{num('margin', 'Marge rondom', 'Margin')}<UnitSelect value={v.unit} onChange={(unit) => setV({ ...v, unit })} /></div>
        <label className="check" title="Clear Existing Guides"><input type="checkbox" checked={v.clear} onChange={(e) => setV({ ...v, clear: e.target.checked })} /> Bestaande hulplijnen wissen</label>
        <p className="hint">Geeft {xs.length} verticale en {ys.length} horizontale lijnen.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!xs.length && !ys.length}>Plaatsen</button>
        </footer>
      </form>
    </Floating>
  );
}
