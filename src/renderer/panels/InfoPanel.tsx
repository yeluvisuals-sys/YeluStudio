// Info: de kleur en plaats onder de muis, tot vier vaste meetpunten en de meetlat.
import { useEffect, useRef, useState } from 'react';
import { ui, useActiveDoc, useUi } from '../app/store';
import { spaceName } from '../app/actions';
import { inkName } from '../app/inks';
import { convertColor, rgbToHex } from '../../core/color';
import { inkTable, labFn, rgbToInk } from '../../core/inks';
import { cm, measure, rgbToHsb } from '../../core/measure';
import type { DocSession } from '../doc/session';
import { removeSampler } from '../doc/marks';

type RGBA = [number, number, number, number];
const n1 = (v: number) => v.toFixed(1).replace('.', ',');

/** Leest hoogstens één kleur tegelijk; tussendoor telt alleen de laatste plek. */
function useSample(doc: DocSession | null): RGBA | null {
  const at = useUi((s) => s.cursorDoc);
  const [c, setC] = useState<RGBA | null>(null);
  const busy = useRef(false), next = useRef<[number, number] | null>(null);
  useEffect(() => {
    if (!doc || !at || at[0] < 0 || at[1] < 0 || at[0] >= doc.state.width || at[1] >= doc.state.height) {
      next.current = null;
      setC(null);
      return;
    }
    next.current = at;
    if (busy.current) return;
    const loop = async () => {
      busy.current = true;
      try {
        while (next.current) {
          const p = next.current;
          next.current = null;
          // tijdens het schilderen de videokaart niet extra belasten
          if (doc.painting) continue;
          const v = await doc.compositor.samplePixel(doc.program, p[0], p[1]);
          if (ui().cursorDoc) setC(v);
          await new Promise((r) => setTimeout(r, 40));
        }
      } catch {
        /* document net gesloten */
      } finally {
        busy.current = false;
      }
    };
    void loop();
  }, [doc, at]);
  return c;
}

function Values({ c, doc }: { c: RGBA | null; doc: DocSession }) {
  useUi((s) => s.proofRev);
  const st = doc.state, rgb = c && c[3] > 0.001 ? (c.slice(0, 3).map((v) => Math.max(0, Math.min(1, v))) as [number, number, number]) : null;
  const hsb = rgb && rgbToHsb(rgb);
  const lab = rgb && labFn(st.space).to(rgb);
  const table = rgb && inkTable(st.space, st.inkProfile);
  const ink = rgb && table && rgbToInk(table, rgb);
  const cell = (k: string, v: string, title: string) => <div key={k} title={title}><span>{k}</span><b>{v}</b></div>;
  const z = (f: (r: [number, number, number]) => string) => (rgb ? f(rgb) : '–');
  return (
    <div className="info-grid">
      <div>{['R', 'G', 'B'].map((k, i) => cell(k, z((r) => String(Math.round(r[i] * 255))), `RGB 0–255 in ${spaceName(st.space)}`))}</div>
      <div>{cell('T', hsb ? `${Math.round(hsb[0])}°` : '–', 'Tint (Hue)')}{cell('V', hsb ? `${Math.round(hsb[1])} %` : '–', 'Verzadiging (Saturation)')}{cell('H', hsb ? `${Math.round(hsb[2])} %` : '–', 'Helderheid (Brightness)')}</div>
      <div>{['L', 'a', 'b'].map((k, i) => cell(k, lab ? String(Math.round(lab[i])) : '–', 'CIE Lab (D50)'))}</div>
      <div>{['C', 'M', 'Y', 'K'].map((k, i) => cell(k, ink ? `${Math.round(ink[i] * 100)} %` : '–', `CMYK met ${inkName(st.inkProfile)}`))}</div>
    </div>
  );
}

export function InfoPanel() {
  const doc = useActiveDoc();
  useUi((s) => s.rev);
  const at = useUi((s) => s.cursorDoc);
  const c = useSample(doc);
  const m = useUi((s) => s.measure);
  if (!doc) return <div className="panel-empty">Geen document geopend.</div>;
  const st = doc.state, ppi = st.ppi ?? 300;
  const line = m && m.docId === doc.id ? measure(m.a, m.b) : null;
  const hex = c && c[3] > 0.001 ? rgbToHex(convertColor([c[0], c[1], c[2]], st.space, 'srgb')) : null;
  return (
    <div className="info-panel">
      <div className="info-head">
        <span className="info-chip" style={{ background: hex ?? 'transparent' }} />
        <span title="sRGB, zoals in de kleurkiezer (Hex)">{hex ?? 'Beweeg over de foto'}</span>
        <span className="grow" />
        <span title="Plaats van de muis (Position)">{at ? `x ${Math.floor(at[0])}  y ${Math.floor(at[1])}` : ''}</span>
      </div>
      <Values c={c} doc={doc} />
      {line && (
        <>
          <h3 title="Ruler">Meetlat</h3>
          <div className="info-line">{n1(line.length)} px · {n1(cm(line.length, ppi))} cm · {n1(line.angle)}°</div>
          <div className="info-line dim">breedte {n1(Math.abs(line.w))} px, hoogte {n1(Math.abs(line.h))} px</div>
        </>
      )}
      <h3 title="Color Samplers">Meetpunten</h3>
      {!st.samplers?.length && <p className="hint">Shift+klik met de pipet zet een vast meetpunt (hoogstens vier). Zo zie je wat een aanpassing met die plek doet.</p>}
      {st.samplers?.map((p, i) => <SamplerRow key={`${p.x},${p.y}`} doc={doc} i={i} x={p.x} y={p.y} />)}
    </div>
  );
}

function SamplerRow({ doc, i, x, y }: { doc: DocSession; i: number; x: number; y: number }) {
  const [c, setC] = useState<RGBA | null>(null);
  useEffect(() => {
    let alive = true, timer = 0;
    let last: unknown = null;
    const look = () => {
      if (doc.state.layers === last) return;
      last = doc.state.layers;
      clearTimeout(timer);
      timer = window.setTimeout(() => void doc.compositor.samplePixel(doc.program, x, y).then((v) => alive && setC(v), () => undefined), 200);
    };
    look();
    const off = doc.subscribe(look);
    return () => {
      alive = false;
      clearTimeout(timer);
      off();
    };
  }, [doc, x, y]);
  return (
    <div className="info-sampler" data-sampler={i + 1}>
      <div className="info-line">
        <b>{i + 1}</b> <span className="dim">x {Math.floor(x)}, y {Math.floor(y)}</span>
        <span className="grow" />
        <button className="icon-btn" title="Meetpunt weghalen" onClick={() => removeSampler(doc, i)}>×</button>
      </div>
      <Values c={c} doc={doc} />
    </div>
  );
}
