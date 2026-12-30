// Paneel Design: papier, 3D, druk, neon, vloeibaar en glitch. Eén klik zet de stijl op de gekozen laag;
// daarna blijft alles aan te passen, ook de tekst zelf.
import { useEffect, useMemo, useRef, useState } from 'react';
import { DESIGN, designName, familyOf, newDesign, paramsFor, styleOf, type DesignFamily, type DesignParams } from '../../core/design';
import { ensureModel } from '../app/ai';
import { run } from '../app/actions';
import { runTask, setUi, toast, useActiveDoc, useUi } from '../app/store';
import { FilterLive } from '../doc/filterLive';
import type { FilterParams } from '../doc/filterOps';
import { addBackdrop, addDesignWord, applyDesign, designFilter, designOf, designTarget, photoShape, removeDesign, updateDesign, type PhotoShape } from '../doc/designOps';
import type { DocSession } from '../doc/session';
import { designThumb, layerSample, letterSample, THUMB_H, THUMB_W, type Sample } from '../gpu/designThumb';
import type { Gpu } from '../gpu/gpu';
import { NumSlider } from './NumSlider';

// voorbeelden één voor één, zodat schuiven op de foto voorgaat
let line: Promise<unknown> = Promise.resolve();

function Thumb({ gpu, sample, family, style }: { gpu: Gpu | null; sample: Sample | null; family: DesignFamily; style: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!gpu || !sample) return;
    let alive = true;
    line = line.then(async () => {
      if (!alive) return;
      try {
        const img = await designThumb(gpu, sample, family, style);
        if (alive) ref.current?.getContext('2d')?.putImageData(img, 0, 0);
      } catch (e) {
        console.warn('voorbeeld van een designstijl mislukt', e);
      }
    });
    return () => { alive = false; };
  }, [gpu, sample, family, style]);
  return <span className="style-thumb" style={{ background: styleOf(family, style).bg }}><canvas ref={ref} width={THUMB_W} height={THUMB_H} /></span>;
}

/** Schuiven toont meteen een voorbeeld; bij het loslaten (of even wachten) komt het in de geschiedenis. */
class Drag {
  private live: FilterLive;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private p: DesignParams | null = null;
  over = false;
  constructor(private d: DocSession, readonly id: string, private filterId: string, private merge: string, private done: (x: Drag) => void) {
    this.live = new FilterLive(d, id, { busy: () => undefined, error: (e) => e && console.warn('voorbeeld designstijl', e) });
  }
  show(p: DesignParams) {
    this.p = p;
    this.live.show({ key: JSON.stringify(p), params: p as unknown as FilterParams, meta: {}, name: designName(p), filterId: this.filterId });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.commit(), 700);
  }
  async commit() {
    if (this.over) return;
    this.over = true;
    clearTimeout(this.timer);
    const p = this.p!, full = this.live.full?.key === JSON.stringify(p) ? this.live.full.patch : null;
    this.live.close(true);
    try {
      await runTask(`${designName(p)} aanpassen`, (progress, signal) => updateDesign(this.d, this.id, p, { merge: this.merge, done: full, progress, signal }));
    } finally {
      this.d.previewLayerTiles(this.id, undefined);
      this.done(this);
    }
  }
}

let gesture = 0;

export function DesignPanel() {
  const doc = useActiveDoc();
  const gpu = useUi((s) => s.gpu), draft = useUi((s) => s.design), whole = useUi((s) => s.designWhole);
  const layer = doc ? designTarget(doc) : null;
  const saved = designOf(layer), drag = useRef<Drag | null>(null), busy = useRef(false);
  const [moving, setMoving] = useState<{ id: string; p: DesignParams } | null>(null);
  const on = saved ? (moving?.id === layer!.id ? moving.p : saved) : null;
  const [family, setFamily] = useState<DesignFamily>((on ?? draft).family);
  const [look, setLook] = useState<PhotoShape>({ photo: false, covers: false });
  const [sample, setSample] = useState<Sample | null>(null);
  const [word, setWord] = useState('');
  const info = familyOf(family), a = on?.family === family ? on : null;

  // een andere laag met een stijl: toon haar soort
  useEffect(() => { if (saved) setFamily(saved.family); }, [layer?.id, saved?.family]);
  useEffect(() => () => void drag.current?.commit(), []);
  const tiles = layer ? (saved ? layer.smart!.tiles : layer.tiles) : null;
  useEffect(() => {
    let alive = true;
    if (!doc || !layer) setLook({ photo: false, covers: false });
    else void photoShape(doc, layer).then((s) => alive && setLook(s), () => undefined);
    return () => { alive = false; };
  }, [doc, tiles]);
  // voorbeelden op de eigen laag; een foto die nog uitgeknipt moet worden toont letters
  const letters = !tiles || look.blank || (info.shape && look.photo);
  const ids = useMemo(() => tiles && Object.values(tiles).filter((t) => typeof t === 'string').slice(0, 40).join() + Object.keys(tiles).length, [tiles]);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      void (letters || !doc || !tiles ? letterSample() : layerSample(doc, tiles, look.photo, `${doc.id}:${ids}:${look.photo}`).then((s) => s ?? letterSample())).then((s) => alive && setSample((o) => (o?.key === s.key ? o : s)), (e) => console.warn('voorbeeld designstijl', e));
    }, 120);
    return () => { alive = false; clearTimeout(t); };
  }, [doc, ids, letters, look.photo]);

  const apply = async (p: DesignParams) => {
    setUi({ design: p });
    if (!doc) return toast('Open eerst een foto of maak een nieuw document.', 'info', 5000, { label: 'Nieuw document', run: () => run('file.new') });
    if (!layer) return toast('Kies een laag met tekst, een logo of een foto. Of typ hierboven een woord.', 'info');
    if (busy.current) return;
    busy.current = true;
    try {
      await drag.current?.commit();
      const l = designTarget(doc);
      if (!l) return;
      const s = await photoShape(doc, l);
      if (s.blank && !doc.state.selection) return void toast('Deze laag is een lege achtergrond. Typ bovenaan een woord, of kies een laag met tekst, een logo of een foto.', 'info');
      // het model voor uitknippen kan nog opgehaald moeten worden: dat vraagt eerst toestemming
      if (familyOf(p.family).shape && s.photo && !whole && !doc.state.selection && !(await ensureModel('birefnet-lite'))) return;
      await runTask(`Stijl: ${designName(p)}`, async (progress, signal) => {
        if (!(await applyDesign(doc, l, p, { whole, progress, signal }))) toast('Er is geen duidelijk onderwerp gevonden. Maak een selectie, of kies "Hele foto".', 'warning');
      });
    } finally {
      busy.current = false;
    }
  };
  const change = (p: DesignParams) => {
    setUi({ design: p });
    if (!doc || !layer || !saved) return;
    if (!drag.current || drag.current.over || drag.current.id !== layer.id)
      drag.current = new Drag(doc, layer.id, designFilter(layer)!.id, `design:${layer.id}:${gesture}`, (x) => { if (drag.current === x) { drag.current = null; setMoving(null); } });
    setMoving({ id: layer.id, p });
    drag.current.show(p);
  };
  const pick = (style: string) => { if (a?.style !== style) void apply(newDesign(family, style, a?.seed ?? 1 + Math.floor(Math.random() * 9999))); };
  const surprise = () => {
    const rest = info.styles.filter((s) => s.id !== a?.style);
    void apply(newDesign(family, rest[Math.floor(Math.random() * rest.length)].id, 1 + Math.floor(Math.random() * 9999)));
  };
  const addWord = () => {
    if (!doc || !word.trim()) return;
    const p = a ?? (draft.family === family ? draft : newDesign(family, info.styles[0].id));
    void runTask('Tekst toevoegen', async (_p, signal) => { if (await addDesignWord(doc, word, p, signal)) setWord(''); });
  };

  return (
    <section className="styles-panel art-panel design-panel" onPointerDownCapture={() => gesture++} onPointerUpCapture={() => void drag.current?.commit()} onKeyDownCapture={(e) => { if (e.key === 'Enter' || e.key === 'Tab') gesture++; }}>
      <div className="design-tabs" role="tablist" aria-label="Soort stijl">
        {DESIGN.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={f.id === family} className={f.id === family ? 'on' : ''} title={f.en} data-family={f.id} onClick={() => setFamily(f.id)}>{f.nl}</button>
        ))}
      </div>
      <p className="hint">{info.hint}</p>
      {!doc ? (
        <div className="btn-row"><button className="primary" title="New (Ctrl+N)" onClick={() => run('file.new')}>Nieuw document…</button></div>
      ) : !on && (
        <form className="design-word" onSubmit={(e) => { e.preventDefault(); addWord(); }}>
          <input type="text" value={word} maxLength={40} placeholder="Typ een woord" aria-label="Woord om toe te voegen" onChange={(e) => setWord(e.target.value)} />
          <button type="submit" disabled={!word.trim()} title="Zet dit woord groot in beeld, meteen in deze stijl (Add Text)">Zet in beeld</button>
        </form>
      )}
      {doc && info.shape && look.photo && !doc.state.selection && (
        <div className="seg" role="radiogroup" aria-label="Wat van de foto">
          {[false, true].map((v) => (
            <button key={String(v)} type="button" role="radio" aria-checked={whole === v} className={whole === v ? 'active' : ''} title={v ? 'Use Whole Photo' : 'Knipt het onderwerp vanzelf uit (Cut Out Subject)'} onClick={() => setUi({ designWhole: v })}>{v ? 'Hele foto' : 'Onderwerp uitknippen'}</button>
          ))}
        </div>
      )}
      <div className="art-controls">
        <div className="look-cells" role="listbox" aria-label="Stijl">
          {info.styles.map((s) => (
            <button key={s.id} type="button" role="option" aria-selected={a?.style === s.id} className={a?.style === s.id ? 'on' : ''} title={`${s.nl} (${s.en})`} data-design={s.id} onClick={() => pick(s.id)}>
              <Thumb gpu={gpu} sample={sample} family={family} style={s.id} />
              <span>{s.nl}</span>
            </button>
          ))}
        </div>
        <div className="btn-row">
          <button title="Een andere stijl van deze soort (Surprise me)" onClick={surprise}>Verras me</button>
          {info.random && a && <button title="Zelfde stijl, andere vorm (New Shape)" onClick={() => change({ ...a, seed: 1 + Math.floor(Math.random() * 9999) })}>Andere vorm</button>}
        </div>
        {a && doc && layer && (
          <>
            {a.colors.length > 0 && <h3 title="Colors">Kleuren</h3>}
            {a.colors.length > 0 && (
              <div className="design-colors">
                {a.colors.map((c, i) => {
                  const n = styleOf(a.family, a.style).colors[i]?.nl ?? `Kleur ${i + 1}`;
                  return <label key={i} title={n}><input type="color" value={c} aria-label={n} onChange={(e) => change({ ...a, colors: a.colors.map((x, k) => (k === i ? e.target.value : x)) })} /><span>{n}</span></label>;
                })}
              </div>
            )}
            <h3 title="Settings">Aanpassen</h3>
            {paramsFor(a).map((x) => {
              const def = styleOf(a.family, a.style).set[x.key], v = a.values[x.key] ?? def, put = (n: number) => change({ ...a, values: { ...a.values, [x.key]: n } });
              return x.bool ? (
                <label key={x.key} className="adj-check" title={x.en}><input type="checkbox" checked={v > 0.5} onChange={(e) => put(e.target.checked ? 1 : 0)} /> {x.nl}</label>
              ) : <NumSlider key={x.key} label={x.nl} en={x.en} min={x.min} max={x.max} step={x.step} unit={x.unit} value={v} def={def} onChange={put} />;
            })}
            <div className="btn-row">
              <button title="Zet de kleur die bij deze stijl past onder de laag (Add Background)" onClick={() => void Promise.resolve(drag.current?.commit()).then(() => addBackdrop(doc, layer.id))}>Achtergrond erbij</button>
              <button title="De laag zelf blijft (Remove Style)" onClick={() => void Promise.resolve(drag.current?.commit()).then(() => runTask('Stijl weghalen', (_p, s) => removeDesign(doc, layer.id, s)))}>Stijl weghalen</button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
