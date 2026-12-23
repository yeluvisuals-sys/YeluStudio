// Vensters voor voorwerpen en licht: samenstelling gelijktrekken, eigen lampen, storende dingen zoeken
// en kiezen tussen varianten van generatief vullen.
import { useEffect, useMemo, useRef, useState } from 'react';
import { activeDoc, runTask, setUi, toast, useUi } from '../app/store';
import { applyLight, applyMatch, lightPreview, lightSource, matchPreview, matchSource, smallImage, type LightSource, type MatchParams, type MatchSource } from '../doc/sceneOps';
import { lensSource } from '../doc/lensBlur';
import { findDistractions, removeFindings, selectFindings, type Finding } from '../app/distractions';
import { chooseVariant, keepVariant, variantThumbs, type VariantThumb } from '../app/genfill';
import { fromHalf } from '../../core/half';
import type { Small } from '../doc/sceneOps';
import type { Lamp } from '../../core/relight';
import { Modal } from './Dialogs';
import { Slider } from './SelectionDialogs';

const close = () => setUi({ dialog: null });
const fail = (e: unknown) => toast(String((e as Error)?.message ?? e), 'error');

/** Grootte waarmee een beeld in het venster past. */
const fit = (w: number, h: number, W = 560, H = 440) => {
  const k = Math.min(W / w, H / h);
  return { width: Math.round(w * k), height: Math.round(h * k) };
};

/** Tekent een voorbeeld opnieuw als de instellingen veranderen, hoogstens één keer per beeldje. */
function usePaint(canvas: React.RefObject<HTMLCanvasElement | null>, make: (() => ImageData | null) | null, deps: unknown[]) {
  useEffect(() => {
    if (!make) return;
    const t = setTimeout(() => {
      try {
        const img = make(), c = canvas.current;
        if (!img || !c) return;
        c.width = img.width;
        c.height = img.height;
        c.getContext('2d')!.putImageData(img, 0, 0);
      } catch (e) {
        fail(e);
      }
    }, 25);
    return () => clearTimeout(t);
  }, deps);
}

// ---------- samenstelling gelijktrekken ----------

export function MatchDialog() {
  const d = activeDoc();
  const [src, setSrc] = useState<MatchSource | null>(null);
  const [color, setColor] = useState(70);
  const [tone, setTone] = useState(60);
  const [shadow, setShadow] = useState(true);
  const [angle, setAngle] = useState(135);
  const [length, setLength] = useState(35);
  const [soft, setSoft] = useState(100);
  const [opacity, setOpacity] = useState(50);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!d) return;
    let live = true;
    runTask('Voorwerp en foto vergelijken', (p, signal) => matchSource(d, p, signal))
      .then((s) => {
        if (!live) return;
        if (!s || typeof s === 'string') {
          if (s) toast(s, 'warning');
          return close();
        }
        setSrc(s);
      })
      .catch((e) => {
        fail(e);
        close();
      });
    return () => {
      live = false;
    };
  }, []);

  const params: MatchParams = { color: color / 100, tone: tone / 100, shadow: shadow ? { angle, length: length / 100, soft: soft / 100, opacity: opacity / 100 } : null };
  usePaint(canvas, d && src ? () => matchPreview(d, src, params) : null, [src, color, tone, shadow, angle, length, soft, opacity]);
  if (!d) return null;
  const apply = () => {
    close();
    try {
      if (src && !applyMatch(d, src, params)) toast('Er is niets aan te passen met deze instellingen.', 'info');
    } catch (e) {
      fail(e);
    }
  };
  return (
    <Modal title="Samenstelling gelijktrekken" en="Harmonize (local)" onClose={close} wide>
      <div className="form scene-dialog">
        <div className="scene-cols">
          <div className="scene-view" style={fit(d.state.width, d.state.height)}><canvas ref={canvas} /></div>
          <div className="scene-side">
            <h3>Voorwerp</h3>
            <Slider label="Kleur" en="Color Match" value={color} def={70} min={0} max={100} unit="%" onChange={setColor} />
            <Slider label="Licht" en="Tone Match" value={tone} def={60} min={0} max={100} unit="%" onChange={setTone} />
            <label className="check" title="Drop shadow on the ground"><input type="checkbox" checked={shadow} onChange={(e) => setShadow(e.target.checked)} />Schaduw op de grond</label>
            {shadow && (
              <>
                <Slider label="Richting" en="Direction" value={angle} def={135} min={0} max={359} unit="°" onChange={setAngle} />
                <Slider label="Lengte" en="Length" value={length} def={35} min={0} max={150} unit="%" onChange={setLength} />
                <Slider label="Zachtheid" en="Softness" value={soft} def={100} min={20} max={300} unit="%" onChange={setSoft} />
                <Slider label="Sterkte" en="Opacity" value={opacity} def={50} min={0} max={100} unit="%" onChange={setOpacity} />
                <p className="hint">Richting: 0° naar rechts, 90° naar jou toe, 180° naar links, 270° naar achter. Kijk hoe andere schaduwen op de foto vallen.</p>
              </>
            )}
          </div>
        </div>
        <p className="hint">{src ? 'De kleur komt op een curvenlaag boven het voorwerp, de schaduw op een eigen laag eronder. Allebei kun je later nog bijstellen of verbergen.' : 'Voorwerp en foto worden vergeleken…'}</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!src} onClick={apply}>Toepassen</button>
        </footer>
      </div>
    </Modal>
  );
}

// ---------- eigen lampen ----------

const TINTS = [['Warm', '#ffb468'], ['Neutraal', '#ffffff'], ['Koel', '#9cc4ff']] as const;

export function LampsDialog() {
  const d = activeDoc();
  const [src, setSrc] = useState<LightSource | null>(null);
  const [lamps, setLamps] = useState<Lamp[]>([{ x: 0.3, y: 0.3, z: 0.5, power: 2, reach: 0.45, color: '#ffd9a8' }]);
  const [cur, setCur] = useState(0);
  const [ambient, setAmbient] = useState(70);
  const [relief, setRelief] = useState(100);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);

  useEffect(() => {
    if (!d) return;
    let live = true;
    runTask('Dieptekaart maken', async (p, signal) => {
      const s = await lensSource(d, p, signal);
      return s && lightSource(s.layer, s.R, s.px, s.depth);
    })
      .then((s) => {
        if (!live) return;
        if (!s) return close();
        setSrc(s);
      })
      .catch((e) => {
        fail(e);
        close();
      });
    return () => {
      live = false;
    };
  }, []);

  const params = { lamps, ambient: ambient / 100, relief: relief / 100 };
  usePaint(canvas, d && src ? () => lightPreview(d, src, params) : null, [src, lamps, ambient, relief]);
  if (!d) return null;
  const l = lamps[cur];
  const set = (v: Partial<Lamp>, i = cur) => setLamps((a) => a.map((q, k) => (k === i ? { ...q, ...v } : q)));
  const move = (e: React.PointerEvent) => {
    if (drag.current === null || !view.current) return;
    const r = view.current.getBoundingClientRect();
    set({ x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }, drag.current);
  };
  const add = () => {
    const n = lamps.length;
    setLamps([...lamps, { x: 0.7 - 0.12 * (n % 4), y: 0.3 + 0.12 * (n % 4), z: 0.5, power: 2, reach: 0.45, color: TINTS[n % 3][1] }]);
    setCur(n);
  };
  const drop = () => {
    setLamps(lamps.filter((_, i) => i !== cur));
    setCur(Math.max(0, cur - 1));
  };
  const apply = async () => {
    if (!src) return;
    close();
    try {
      await runTask('Licht berekenen', (p, signal) => applyLight(d, src, params, p, signal));
    } catch (e) {
      fail(e);
    }
  };
  return (
    <Modal title="Eigen lampen" en="Relight with your own lights (local)" onClose={close} wide>
      <div className="form scene-dialog">
        <div className="scene-cols">
          <div className="scene-view" ref={view} style={fit(d.state.width, d.state.height)} onPointerMove={move} onPointerUp={() => (drag.current = null)}>
            <canvas ref={canvas} />
            {lamps.map((q, i) => (
              <button
                key={i}
                type="button"
                className={`lamp${i === cur ? ' sel' : ''}`}
                aria-label={`Lamp ${i + 1}`}
                title={`Lamp ${i + 1}: sleep om te verplaatsen (Drag to move)`}
                style={{ left: `${q.x * 100}%`, top: `${q.y * 100}%`, background: q.color }}
                onPointerDown={(e) => {
                  setCur(i);
                  drag.current = i;
                  view.current?.setPointerCapture(e.pointerId);
                }}
                onKeyDown={(e) => {
                  const s = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key];
                  if (!s) return;
                  e.preventDefault();
                  set({ x: Math.min(1, Math.max(0, q.x + s[0])), y: Math.min(1, Math.max(0, q.y + s[1])) }, i);
                }}
              >{i + 1}</button>
            ))}
          </div>
          <div className="scene-side">
            <div className="scene-row">
              <h3>{l ? `Lamp ${cur + 1}` : 'Geen lampen'}</h3>
              <button type="button" onClick={add} disabled={lamps.length >= 6} title="Add Light">Lamp erbij</button>
              <button type="button" onClick={drop} disabled={!l} title="Delete Light">Lamp weg</button>
            </div>
            {l && (
              <>
                <div className="scene-row">
                  <span>Kleur</span>
                  {TINTS.map(([n, c]) => <button key={n} type="button" className={l.color === c ? 'on' : ''} onClick={() => set({ color: c })}>{n}</button>)}
                  <input type="color" aria-label="Eigen kleur" title="Custom color" value={l.color} onChange={(e) => set({ color: e.target.value })} />
                </div>
                <Slider label="Sterkte" en="Intensity" value={Math.round(l.power * 20)} def={40} min={0} max={100} unit="%" onChange={(v) => set({ power: v / 20 })} />
                <Slider label="Bereik" en="Reach" value={Math.round(l.reach * 100)} def={45} min={5} max={150} unit="%" onChange={(v) => set({ reach: v / 100 })} />
                <Slider label="Afstand" en="Height above the scene" value={Math.round(l.z * 100)} def={50} min={0} max={100} unit="%" onChange={(v) => set({ z: v / 100 })} />
              </>
            )}
            <h3>Foto</h3>
            <Slider label="Gewoon licht" en="Ambient" value={ambient} def={70} min={0} max={150} unit="%" onChange={setAmbient} />
            <Slider label="Reliëf" en="Relief" value={relief} def={100} min={20} max={200} unit="%" onChange={setRelief} />
          </div>
        </div>
        <p className="hint">{src ? 'Sleep de lampen in het beeld. Afstand 0% zet een lamp tussen de dingen op de foto, 100% ver ervoor. Zet Gewoon licht lager voor een avondsfeer. Het resultaat komt op een nieuwe laag. Echte schaduwen van voorwerpen op elkaar worden niet nagemaakt.' : 'Dieptekaart wordt gemaakt…'}</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!src || !lamps.length} onClick={() => void apply()}>Toepassen</button>
        </footer>
      </div>
    </Modal>
  );
}

// ---------- storende dingen ----------

/** Doorzichtig beeldje van een persoon, om over het voorbeeld te leggen. */
function tint(f: Finding, s: Small): HTMLCanvasElement | null {
  if (!f.R || !f.mask) return null;
  const w = Math.max(1, Math.round(f.R.w / s.k)), h = Math.max(1, Math.round(f.R.h / s.k)), c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const img = new ImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = fromHalf(f.mask[Math.min(f.R.h - 1, Math.floor((y + 0.5) * s.k)) * f.R.w + Math.min(f.R.w - 1, Math.floor((x + 0.5) * s.k))]);
    img.data.set([255, 60, 70, v > 0.5 ? 150 : 0], (y * w + x) * 4);
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c;
}

export function DistractionsDialog() {
  const d = activeDoc();
  const [wires, setWires] = useState(true);
  const [people, setPeople] = useState(true);
  const [shadows, setShadows] = useState(true);
  const [res, setRes] = useState<{ found: Finding[]; view: Small } | null>(null);
  const [on, setOn] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layers = useMemo(() => new Map(res?.found.map((f) => [f.id, tint(f, res.view)])), [res]);
  const photo = useMemo(() => (d && res ? smallImage(d, res.view) : null), [res]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !res || !photo) return;
    c.width = photo.width;
    c.height = photo.height;
    const g = c.getContext('2d')!, k = res.view.k;
    g.putImageData(photo, 0, 0);
    for (const f of res.found) {
      const yes = on.has(f.id), t = layers.get(f.id);
      if (f.points) {
        g.beginPath();
        f.points.forEach(([x, y], i) => (i ? g.lineTo(x / k, y / k) : g.moveTo(x / k, y / k)));
        g.lineWidth = yes ? 3 : 1.5;
        g.setLineDash(yes ? [] : [4, 4]);
        g.strokeStyle = yes ? 'rgb(255 60 70)' : 'rgb(255 255 255 / .8)';
        g.stroke();
        g.setLineDash([]);
      } else {
        if (yes && t) g.drawImage(t, f.R!.x / k, f.R!.y / k);
        g.lineWidth = 1.5;
        g.setLineDash(yes ? [] : [4, 4]);
        g.strokeStyle = yes ? 'rgb(255 60 70)' : 'rgb(255 255 255 / .8)';
        g.strokeRect(f.box[0] / k, f.box[1] / k, (f.box[2] - f.box[0]) / k, (f.box[3] - f.box[1]) / k);
        g.setLineDash([]);
      }
    }
  }, [res, on, photo]);

  if (!d) return null;
  const search = async () => {
    setBusy(true);
    try {
      const r = await runTask('Storende dingen zoeken (AI)', (p, signal) => findDistractions(d, { people, wires }, p, signal));
      if (r) {
        setRes(r);
        setOn(new Set(r.found.filter((f) => f.on).map((f) => f.id)));
      }
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };
  const toggle = (id: number) => setOn((s) => {
    const n = new Set(s);
    if (!n.delete(id)) n.add(id);
    return n;
  });
  const click = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!res) return;
    const r = e.currentTarget.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * d.state.width, y = ((e.clientY - r.top) / r.height) * d.state.height;
    let best: Finding | null = null, dist = 12 * (d.state.width / r.width);
    for (const f of res.found) {
      let q = Infinity;
      if (f.points) for (let i = 1; i < f.points.length; i++) {
        const [ax, ay] = f.points[i - 1], [bx, by] = f.points[i], dx = bx - ax, dy = by - ay, t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        q = Math.min(q, Math.hypot(x - ax - t * dx, y - ay - t * dy));
      }
      else if (x >= f.box[0] && x <= f.box[2] && y >= f.box[1] && y <= f.box[3]) q = 1;
      if (q < dist) {
        dist = q;
        best = f;
      }
    }
    if (best) toggle(best.id);
  };
  const list = res?.found.filter((f) => on.has(f.id)) ?? [];
  const go = async () => {
    close();
    try {
      const done = await runTask('Storende dingen verwijderen (AI)', (p, signal) => removeFindings(d, list, shadows, p, signal));
      if (done) toast('Klaar: het opgevulde stuk staat op de laag "Opgeruimd". Je foto zelf is niet veranderd.', 'info');
    } catch (e) {
      fail(e);
    }
  };
  const select = () => {
    close();
    selectFindings(d, list);
  };
  return (
    <Modal title="Storende dingen zoeken" en="Find Distractions (local)" onClose={close} wide={!!res}>
      <div className="form scene-dialog">
        {!res ? (
          <>
            <label className="check" title="Wires and Cables"><input type="checkbox" checked={wires} onChange={(e) => setWires(e.target.checked)} />Kabels en draden tegen de lucht</label>
            <label className="check" title="People"><input type="checkbox" checked={people} onChange={(e) => setPeople(e.target.checked)} />Voorbijgangers</label>
            <p className="hint">Je krijgt eerst te zien wat er gevonden is; er verandert nog niets. Alles wordt op deze computer berekend.</p>
          </>
        ) : (
          <div className="scene-cols">
            <div className="scene-view" style={fit(d.state.width, d.state.height)}><canvas ref={canvas} onClick={click} style={{ cursor: 'pointer' }} /></div>
            <div className="scene-side">
              <h3>{res.found.length ? `${res.found.length} gevonden` : 'Niets gevonden'}</h3>
              <div className="scene-list">
                {res.found.map((f) => <label key={f.id} className="check"><input type="checkbox" checked={on.has(f.id)} onChange={() => toggle(f.id)} />{f.name}</label>)}
              </div>
              {res.found.some((f) => f.kind === 'person') && <label className="check" title="Remove shadows too"><input type="checkbox" checked={shadows} onChange={(e) => setShadows(e.target.checked)} />Schaduw van personen mee weghalen</label>}
              <p className="hint">{res.found.length ? `Klik in het beeld of in de lijst om iets aan of uit te zetten. Rood gaat weg, gestippeld blijft staan.${res.found.some((f) => f.kind === 'person' && !f.on) ? ' Grote personen staan uit: dat is meestal je onderwerp.' : ''}` : 'Kabels worden alleen tegen een lucht gezocht, personen vanaf een zekere grootte. Zelf aanduiden kan altijd met het verwijderpenseel.'}</p>
            </div>
          </div>
        )}
        <footer>
          <button type="button" onClick={close}>{res && !res.found.length ? 'Sluiten' : 'Annuleren'}</button>
          {!res && <button className="primary" disabled={busy || (!wires && !people)} onClick={() => void search()}>Zoeken</button>}
          {!!res?.found.length && <button type="button" disabled={!list.length} onClick={select} title="Make a selection instead">Alleen selecteren</button>}
          {!!res?.found.length && <button className="primary" disabled={!list.length} onClick={() => void go()}>Verwijderen</button>}
        </footer>
      </div>
    </Modal>
  );
}

// ---------- varianten van generatief vullen ----------

function Thumb({ t, on, onPick }: { t: VariantThumb; on: boolean; onPick: () => void }) {
  const c = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    c.current!.width = t.image.width;
    c.current!.height = t.image.height;
    c.current!.getContext('2d')!.putImageData(t.image, 0, 0);
  }, [t]);
  return (
    <button type="button" className={`variant${on ? ' on' : ''}`} aria-pressed={on} onClick={onPick}>
      <canvas ref={c} />
      <span>{t.name}</span>
    </button>
  );
}

export function VariantsDialog() {
  const d = activeDoc();
  useUi((s) => s.docs);
  const [thumbs, setThumbs] = useState<VariantThumb[] | null>(null);
  const [pick, setPick] = useState('');
  useEffect(() => {
    if (!d) return;
    let live = true;
    runTask('Varianten tonen', (_p, signal) => variantThumbs(d, signal)).then((r) => {
      if (!live) return;
      if (!r) return close();
      setThumbs(r.thumbs);
      setPick(r.shown);
    }).catch((e) => {
      fail(e);
      close();
    });
    return () => {
      live = false;
    };
  }, []);
  if (!d) return null;
  return (
    <Modal title="Variant kiezen" en="Generative Fill Variations" onClose={close} wide>
      <div className="form scene-dialog">
        <div className="variants">{thumbs?.map((t) => <Thumb key={t.id} t={t} on={t.id === pick} onPick={() => setPick(t.id)} />)}</div>
        <p className="hint">Alle varianten blijven in de groep staan, tot je ze weggooit. Later wisselen kan met Bewerken &gt; Weghalen en opvullen &gt; Andere variant kiezen.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button type="button" disabled={!pick} onClick={() => { close(); keepVariant(d, pick); }} title="Keep only this one">Kiezen en andere weggooien</button>
          <button className="primary" disabled={!pick} onClick={() => { close(); chooseVariant(d, pick); }}>Kiezen</button>
        </footer>
      </div>
    </Modal>
  );
}
