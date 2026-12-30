// Vensters Beeldgrootte en Canvasgrootte.
import { useState } from 'react';
import { activeDoc, runTask, setUi, ui } from '../app/store';
import { recordStep } from '../app/automation';
import { INTERPS, MAX_SIDE, canvasTarget, runCanvas, runResize, type CanvasStep, type ResizeStep } from '../app/resize';
import { Floating } from './SelectionDialogs';

type Unit = 'px' | '%' | 'cm' | 'mm' | 'in';
const UNITS: { id: Unit; nl: string }[] = [{ id: 'px', nl: 'pixels' }, { id: '%', nl: 'procent' }, { id: 'cm', nl: 'cm' }, { id: 'mm', nl: 'mm' }, { id: 'in', nl: 'inch' }];
const close = () => setUi({ dialog: null });
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/** pixels → de gekozen eenheid */
function show(px: number, unit: Unit, base: number, ppi: number) {
  if (unit === 'px') return Math.round(px);
  if (unit === '%') return round((px / base) * 100, 2);
  return round((px / ppi) * (unit === 'cm' ? 2.54 : unit === 'mm' ? 25.4 : 1), 2);
}
function toPx(v: number, unit: Unit, base: number, ppi: number) {
  if (unit === 'px') return v;
  if (unit === '%') return (v / 100) * base;
  return (v / (unit === 'cm' ? 2.54 : unit === 'mm' ? 25.4 : 1)) * ppi;
}

/** Getalveld dat tijdens het typen met rust gelaten wordt. */
function Field({ label, en, value, onChange, min }: { label: string; en: string; value: number; min?: number; onChange: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <label title={en}>
      {label}
      <input
        type="number"
        step="any"
        min={min}
        value={text ?? value}
        onChange={(e) => {
          setText(e.target.value);
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v)) onChange(v);
        }}
        onBlur={() => setText(null)}
      />
    </label>
  );
}

function UnitSelect({ unit, set }: { unit: Unit; set: (u: Unit) => void }) {
  return (
    <label title="Units">
      Eenheid
      <select value={unit} onChange={(e) => set(e.target.value as Unit)}>
        {UNITS.map((u) => <option key={u.id} value={u.id}>{u.nl}</option>)}
      </select>
    </label>
  );
}

const cm = (px: number, ppi: number) => ((px / ppi) * 2.54).toFixed(1).replace('.', ',');

export function ImageSizeDialog() {
  const d = activeDoc();
  const W = d?.state.width ?? 1, H = d?.state.height ?? 1;
  const [w, setW] = useState(W);
  const [h, setH] = useState(H);
  const [ppi, setPpi] = useState(d?.state.ppi ?? 300);
  const [unit, setUnit] = useState<Unit>('px');
  const [link, setLink] = useState(true);
  const [resample, setResample] = useState(true);
  const [interp, setInterp] = useState('auto');
  if (!d) return null;
  const pw = Math.round(w), ph = Math.round(h);
  const valid = pw >= 1 && ph >= 1 && pw <= MAX_SIDE && ph <= MAX_SIDE && ppi >= 1 && ppi <= 9600;
  const same = pw === W && ph === H && ppi === (d.state.ppi ?? 300);
  const change = (axis: 'w' | 'h', v: number) => {
    if (!resample) {
      // zonder herberekenen blijven de pixels gelijk: een andere afdrukmaat is een andere resolutie
      const inch = v / (unit === 'cm' ? 2.54 : unit === 'mm' ? 25.4 : 1);
      if (inch > 0) setPpi(round((axis === 'w' ? W : H) / inch, 3));
      return;
    }
    const px = toPx(v, unit, axis === 'w' ? W : H, ppi);
    if (axis === 'w') {
      setW(px);
      if (link) setH((px * H) / W);
    } else {
      setH(px);
      if (link) setW((px * W) / H);
    }
  };
  const changePpi = (v: number) => {
    if (v <= 0) return;
    // in cm of inch blijft de afdrukmaat staan en verandert het aantal pixels
    if (resample && unit !== 'px' && unit !== '%') {
      setW((w * v) / ppi);
      setH((h * v) / ppi);
    }
    setPpi(v);
  };
  const apply = async () => {
    if (!valid || same) return close();
    const step: ResizeStep = {
      type: 'resize', nl: `Beeldgrootte: ${pw} × ${ph} px`, interp, ppi,
      ...(unit === '%' ? { percent: [(w / W) * 100, (h / H) * 100] as [number, number] } : link ? { long: Math.max(pw, ph) } : { size: [pw, ph] as [number, number] }),
    };
    close();
    // in dit document precies de getoonde maat
    const done = await runTask('Beeldgrootte', (p, signal) => runResize(d, { ...step, percent: undefined, long: undefined, size: [pw, ph] }, p, signal));
    if (done) recordStep(step);
  };
  const pick = (u: Unit) => setUnit(u);
  return (
    <Floating title="Beeldgrootte" en="Image Size" onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void apply(); }}>
        <p className="hint">Nu: {W} × {H} px. Wordt: <b data-testid="size-result">{pw} × {ph} px</b>, afgedrukt {cm(pw, ppi)} × {cm(ph, ppi)} cm.</p>
        <div className="row2">
          <Field label="Breedte" en="Width" value={show(w, unit, W, ppi)} onChange={(v) => change('w', v)} />
          <Field label="Hoogte" en="Height" value={show(h, unit, H, ppi)} onChange={(v) => change('h', v)} />
          <UnitSelect unit={unit} set={(u) => pick(!resample && (u === 'px' || u === '%') ? 'cm' : u)} />
        </div>
        <Field label="Resolutie (pixels per inch)" en="Resolution" value={ppi} min={1} onChange={changePpi} />
        <label className="check" title="Constrain Proportions">
          <input type="checkbox" checked={link || !resample} disabled={!resample} onChange={(e) => { setLink(e.target.checked); if (e.target.checked) setH((w * H) / W); }} /> Verhouding behouden
        </label>
        <label className="check" title="Resample">
          <input
            type="checkbox"
            checked={resample}
            onChange={(e) => {
              setResample(e.target.checked);
              if (!e.target.checked) {
                setW(W);
                setH(H);
                if (unit === 'px' || unit === '%') setUnit('cm');
              }
            }}
          /> Pixels herberekenen (uit = alleen de afdrukmaat wijzigen)
        </label>
        {resample && (
          <label title="Resample Method">
            Methode
            <select value={interp} onChange={(e) => setInterp(e.target.value)}>
              {INTERPS.map((i) => <option key={i.id} value={i.id} title={i.en}>{i.nl}</option>)}
            </select>
          </label>
        )}
        {resample && pw * ph > W * H * 2 && <p className="hint">Voor sterk vergroten geeft Afbeelding &gt; Vergroten met AI meer detail.</p>}
        {!valid && <p className="error">Breedte en hoogte moeten tussen 1 en {MAX_SIDE} pixels liggen, de resolutie tussen 1 en 9600.</p>}
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!valid}>Toepassen</button>
        </footer>
      </form>
    </Floating>
  );
}

export function CanvasSizeDialog() {
  const d = activeDoc();
  const W = d?.state.width ?? 1, H = d?.state.height ?? 1;
  const ppi = d?.state.ppi ?? 300;
  const [w, setW] = useState(W);
  const [h, setH] = useState(H);
  const [unit, setUnit] = useState<Unit>('px');
  const [rel, setRel] = useState(false);
  const [ax, setAx] = useState(0.5);
  const [ay, setAy] = useState(0.5);
  const [fill, setFill] = useState<'none' | 'white' | 'black' | 'bg' | 'custom'>('none');
  const [custom, setCustom] = useState('#ffffff');
  if (!d) return null;
  const pw = Math.round(w), ph = Math.round(h);
  const valid = pw >= 1 && ph >= 1 && pw <= MAX_SIDE && ph <= MAX_SIDE;
  const grows = pw > W || ph > H;
  const color = fill === 'none' ? null : fill === 'white' ? '#ffffff' : fill === 'black' ? '#000000' : fill === 'bg' ? ui().bg : custom;
  const apply = async () => {
    if (!valid) return;
    close();
    const t = canvasTarget({ size: [pw, ph], anchor: [ax, ay] }, W, H);
    const step: CanvasStep = {
      type: 'canvas', nl: `Canvasgrootte: ${pw} × ${ph} px`, anchor: [ax, ay], color,
      // "erbij" ingevuld: ook op een foto met andere maten dezelfde rand
      ...(rel ? { pad: [t.ox, t.oy, pw - W - t.ox, ph - H - t.oy] as [number, number, number, number] } : { size: [pw, ph] as [number, number] }),
    };
    const done = await runTask('Canvasgrootte', (p, signal) => runCanvas(d, t, color, p, signal));
    if (done) recordStep(step);
  };
  const val = (px: number, base: number) => show(rel ? px - base : px, unit, base, ppi);
  const set = (v: number, base: number) => toPx(v, unit, base, ppi) + (rel ? base : 0);
  const NAMES = [['linksboven', 'boven', 'rechtsboven'], ['links', 'midden', 'rechts'], ['linksonder', 'onder', 'rechtsonder']];
  return (
    <Floating title="Canvasgrootte" en="Canvas Size" onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void apply(); }}>
        <p className="hint">Nu: {W} × {H} px. Wordt: <b data-testid="size-result">{pw} × {ph} px</b>. De foto zelf wordt niet vergroot of verkleind.</p>
        <div className="row2">
          <Field label={rel ? 'Breedte erbij' : 'Breedte'} en="Width" value={val(w, W)} onChange={(v) => setW(set(v, W))} />
          <Field label={rel ? 'Hoogte erbij' : 'Hoogte'} en="Height" value={val(h, H)} onChange={(v) => setH(set(v, H))} />
          <UnitSelect unit={unit} set={setUnit} />
        </div>
        <label className="check" title="Relative">
          <input type="checkbox" checked={rel} onChange={(e) => setRel(e.target.checked)} /> Invullen wat erbij komt (min = eraf)
        </label>
        <div title="Anchor">
          Waar blijft de foto staan?
          <div className="anchor-grid" role="radiogroup" aria-label="Ankerpunt">
            {NAMES.flatMap((row, j) => row.map((n, i) => (
              <button type="button" key={n} role="radio" aria-checked={ax === i / 2 && ay === j / 2} aria-label={n} title={n} className={ax === i / 2 && ay === j / 2 ? 'active' : ''} onClick={() => { setAx(i / 2); setAy(j / 2); }} />
            )))}
          </div>
        </div>
        {grows && (
          <label title="Canvas Extension Color">
            Kleur van de rand
            <span className="row2">
              <select value={fill} onChange={(e) => setFill(e.target.value as typeof fill)}>
                <option value="none">Doorzichtig</option>
                <option value="white">Wit</option>
                <option value="black">Zwart</option>
                <option value="bg">Achtergrondkleur</option>
                <option value="custom">Andere kleur…</option>
              </select>
              {fill === 'custom' && <input type="color" value={custom} onChange={(e) => setCustom(e.target.value)} />}
            </span>
          </label>
        )}
        {grows && fill !== 'none' && <p className="hint">De rand komt op een eigen laag onderaan, zodat je de kleur later nog kunt wijzigen.</p>}
        {(pw < W || ph < H) && <p className="hint">Wat buiten het nieuwe canvas valt, wordt afgesneden. Ongedaan maken brengt het terug.</p>}
        {!valid && <p className="error">Breedte en hoogte moeten tussen 1 en {MAX_SIDE} pixels liggen.</p>}
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!valid}>Toepassen</button>
        </footer>
      </form>
    </Floating>
  );
}

/** Afstand tussen de rasterlijnen. */
export function GridDialog() {
  const [size, setSize] = useState(ui().gridSize);
  const close = () => setUi({ dialog: null });
  const ok = Number.isFinite(size) && size >= 2;
  return (
    <Floating title="Raster" en="Grid" onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (ok) setUi({ gridSize: Math.round(size), showGrid: true, dialog: null }); }}>
        <label title="Gridline Every">
          Een lijn om de zoveel pixels
          <input type="number" min={2} autoFocus value={size} onChange={(e) => setSize(Number(e.target.value))} />
        </label>
        <p className="hint">Elke vijfde lijn is duidelijker. Zolang magnetisch uitlijnen aan staat, klikken lagen en selecties op het raster vast.</p>
        {!ok && <p className="error">Vul minstens 2 pixels in.</p>}
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!ok}>Raster tonen</button>
        </footer>
      </form>
    </Floating>
  );
}
