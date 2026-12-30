// Bijsnijden en rechtzetten: kader slepen over de foto, hoek instellen (of een lijn trekken), of het voorstel nemen.
import { useEffect, useRef, useState } from 'react';
import { activeDoc, runTask, setUi, toast, ui, useUi } from '../app/store';
import { convertColor, hexToRgb } from '../../core/color';
import { resetOn } from '../panels/NumSlider';
import { docPreview, findFocus, levelAngle, suggest } from '../app/crop';
import { recordStep } from '../app/automation';
import { cropDocument } from '../doc/cropOps';
import { largest, roundRect, shrinkToFit, toward, type Focus, type Rect } from '../../core/crop';
import { Icon } from './icons';

const RATIOS: { id: string; nl: string; en: string; r: number | null }[] = [
  { id: 'orig', nl: 'Zoals de foto', en: 'Original Ratio', r: 0 },
  { id: 'px', nl: 'Vaste maat in pixels', en: 'W × H × Resolution', r: 0 },
  { id: 'free', nl: 'Vrij', en: 'Unconstrained', r: null },
  { id: '1:1', nl: '1:1 (vierkant)', en: 'Square', r: 1 },
  { id: '3:2', nl: '3:2', en: '3:2', r: 3 / 2 },
  { id: '4:3', nl: '4:3', en: '4:3', r: 4 / 3 },
  { id: '5:4', nl: '5:4', en: '5:4', r: 5 / 4 },
  { id: '16:9', nl: '16:9', en: '16:9', r: 16 / 9 },
  { id: '7:5', nl: '7:5 (13×18)', en: '7:5', r: 7 / 5 },
];
const GRIP = 14;
type Drag = { kind: 'move' | 'size' | 'line'; ex: number; ey: number; start: Rect; px: number; py: number; line?: [number, number, number, number] };

export function CropDialog() {
  const d = activeDoc();
  const W = d?.state.width ?? 1, H = d?.state.height ?? 1;
  const [img, setImg] = useState<HTMLCanvasElement | null>(null);
  const data = useRef<ImageData | null>(null);
  const focus = useRef<Focus[] | null>(null);
  const [angle, setAngle] = useState(0);
  // het kader zoals gekozen; past het door draaien niet, dan wordt alleen het getoonde kader kleiner
  const [want, setWant] = useState<Rect>({ x: 0, y: 0, w: W, h: H });
  const [rid, setRid] = useState('orig');
  const [tall, setTall] = useState(H > W);
  const [ruler, setRuler] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const [line, setLine] = useState<[number, number, number, number] | null>(null);
  const close = () => setUi({ dialog: null });
  // mag het kader buiten de foto steken, en wat komt daar dan?
  const [free, setFree] = useState(false);
  const [fill, setFill] = useState(false);
  const keep = useUi((s) => s.cropKeep);
  const [size, setSize] = useState<[number, number]>([1920, 1080]);
  const rect = free ? want : shrinkToFit(W, H, angle, want);

  const ratioOf = (id: string, t: boolean, sz = size): number | null => {
    if (id === 'px') return sz[0] / sz[1];
    const r = RATIOS.find((x) => x.id === id)!.r;
    if (r === null) return null;
    if (r === 0) return t === H > W ? W / H : H / W;
    return t ? 1 / r : r;
  };
  const ratio = ratioOf(rid, tall);

  useEffect(() => {
    if (!d) return close();
    let live = true;
    runTask('Voorbeeld maken', () => docPreview(d), false).then((i) => {
      if (!live) return;
      if (!i) return close();
      data.current = i;
      const c = document.createElement('canvas');
      c.width = i.width;
      c.height = i.height;
      c.getContext('2d')!.putImageData(i, 0, 0);
      setImg(c);
    });
    return () => {
      live = false;
    };
  }, []);

  // de foto draait rond het midden van het venster; het document past er altijd in
  const pad = free ? 1.7 : 1.06;
  const k = img ? img.width / W : 1;
  const cw = img ? Math.round(img.width * pad) : 1, ch = img ? Math.round(img.height * pad) : 1;
  const off = [(cw - W * k) / 2, (ch - H * k) / 2];

  useEffect(() => {
    const c = canvas.current;
    if (!c || !img) return;
    c.width = cw;
    c.height = ch;
    const g = c.getContext('2d')!;
    g.save();
    g.translate(cw / 2, ch / 2);
    g.rotate((angle * Math.PI) / 180);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, -img.width / 2, -img.height / 2);
    g.restore();
    const x = off[0] + rect.x * k, y = off[1] + rect.y * k, w = rect.w * k, h = rect.h * k;
    g.fillStyle = 'rgba(12,12,14,0.66)';
    g.beginPath();
    g.rect(0, 0, cw, ch);
    g.rect(x, y, w, h);
    g.fill('evenodd');
    const s = cw / Math.max(1, c.clientWidth);
    g.lineWidth = s;
    g.strokeStyle = 'rgba(255,255,255,0.45)';
    g.beginPath();
    for (const t of [1 / 3, 2 / 3]) {
      g.moveTo(x + w * t, y);
      g.lineTo(x + w * t, y + h);
      g.moveTo(x, y + h * t);
      g.lineTo(x + w, y + h * t);
    }
    g.stroke();
    g.strokeStyle = '#fff';
    g.lineWidth = 1.5 * s;
    g.strokeRect(x, y, w, h);
    g.lineWidth = 4 * s;
    const L = Math.min(18 * s, w / 3, h / 3);
    g.beginPath();
    for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]]) {
      g.moveTo(cx + sx * L, cy);
      g.lineTo(cx, cy);
      g.lineTo(cx, cy + sy * L);
    }
    g.stroke();
    if (line) {
      g.strokeStyle = '#4cc2ff';
      g.lineWidth = 2 * s;
      g.beginPath();
      g.moveTo(off[0] + line[0] * k, off[1] + line[1] * k);
      g.lineTo(off[0] + line[2] * k, off[1] + line[3] * k);
      g.stroke();
    }
  });

  const at = (e: React.PointerEvent): [number, number, number] => {
    const b = canvas.current!.getBoundingClientRect();
    const s = cw / b.width;
    return [((e.clientX - b.left) * s - off[0]) / k, ((e.clientY - b.top) * s - off[1]) / k, (GRIP * s) / k];
  };
  const hit = (px: number, py: number, m: number) => {
    const near = (v: number, a: number, b: number) => (Math.abs(v - a) < m ? -1 : Math.abs(v - b) < m ? 1 : 0);
    const inX = px > rect.x - m && px < rect.x + rect.w + m, inY = py > rect.y - m && py < rect.y + rect.h + m;
    return { ex: inY ? near(px, rect.x, rect.x + rect.w) : 0, ey: inX ? near(py, rect.y, rect.y + rect.h) : 0, in: inX && inY };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!img || e.button !== 0) return;
    const [px, py, m] = at(e);
    const z = hit(px, py, m);
    if (ruler) drag.current = { kind: 'line', ex: 0, ey: 0, start: rect, px, py };
    else if (z.ex || z.ey) drag.current = { kind: 'size', ex: z.ex, ey: z.ey, start: rect, px, py };
    else if (z.in) drag.current = { kind: 'move', ex: 0, ey: 0, start: rect, px, py };
    else return;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveTo = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [px, py, m] = at(e);
    const g = drag.current;
    if (!g) {
      const z = hit(px, py, m);
      const c = z.ex && z.ey ? (z.ex === z.ey ? 'nwse-resize' : 'nesw-resize') : z.ex ? 'ew-resize' : z.ey ? 'ns-resize' : z.in ? 'move' : 'default';
      e.currentTarget.style.cursor = ruler ? 'crosshair' : c;
      return;
    }
    if (g.kind === 'line') return setLine((g.line = [g.px, g.py, px, py]));
    const dx = px - g.px, dy = py - g.py, s = g.start;
    if (g.kind === 'move') {
      // per as, zodat het kader langs de rand blijft schuiven
      if (free) return setWant({ ...s, x: s.x + dx, y: s.y + dy });
      const a = toward(W, H, angle, s, { ...s, x: s.x + dx });
      return setWant(toward(W, H, angle, a, { ...a, y: s.y + dy }));
    }
    const min = Math.max(16, Math.min(W, H) * 0.02);
    let w = g.ex ? Math.max(min, s.w + dx * g.ex) : s.w, h = g.ey ? Math.max(min, s.h + dy * g.ey) : s.h;
    const r = ratio ?? (e.shiftKey ? s.w / s.h : null);
    if (r) {
      if (g.ex && (!g.ey || w / h > r)) h = w / r;
      else w = h * r;
    }
    // de overkant blijft staan; bij een rand in het midden groeit de andere maat naar twee kanten
    const x = g.ex < 0 ? s.x + s.w - w : g.ex > 0 ? s.x : s.x + (s.w - w) / 2;
    const y = g.ey < 0 ? s.y + s.h - h : g.ey > 0 ? s.y : s.y + (s.h - h) / 2;
    const to = { x, y, w, h };
    setWant(free ? to : toward(W, H, angle, s, to));
  };
  const up = () => {
    const g = drag.current;
    drag.current = null;
    if (g?.kind !== 'line') return;
    setLine(null);
    setRuler(false);
    if (!g.line) return;
    const [x0, y0, x1, y1] = g.line;
    if (Math.hypot(x1 - x0, y1 - y0) < Math.min(W, H) * 0.02) return;
    // afwijking van de dichtstbijzijnde as: horizontaal of verticaal
    let a = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
    a -= Math.round(a / 90) * 90;
    turn(angle - a);
  };

  const turn = (a: number) => {
    const v = Math.max(-45, Math.min(45, Math.round(a * 100) / 100));
    setAngle(v);
    setNote('');
  };
  const pickRatio = (id: string, t: boolean, sz = size) => {
    setRid(id);
    setTall(id === 'px' ? sz[1] > sz[0] : t);
    const r = ratioOf(id, t, sz);
    if (!r) return;
    // zo groot mogelijk rond het huidige midden
    const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
    const w = Math.max(rect.w, rect.h * r), h = w / r;
    const next = shrinkToFit(W, H, angle, { x: cx - w / 2, y: cy - h / 2, w, h });
    setWant(next.w * next.h < rect.w * rect.h * 0.5 ? largest(W, H, angle, r) : next);
  };
  const level = async (): Promise<number> => {
    const a = await levelAngle(d!, data.current!);
    if (a === null) setNote('Geen duidelijke rechte lijnen gevonden. Trek zelf een lijn langs iets dat recht hoort te zijn.');
    else {
      turn(a);
      setNote(Math.abs(a) < 0.1 ? 'De foto staat al recht.' : `Rechtgezet: ${a.toLocaleString('nl-BE')}°.`);
    }
    return a ?? angle;
  };
  const doLevel = async () => {
    setBusy('Lijnen zoeken…');
    try {
      await level();
    } catch (e: any) {
      toast(`Rechtzetten is niet gelukt: ${e?.message ?? e}`, 'error');
    }
    setBusy(null);
  };
  const doSuggest = async () => {
    setBusy('Foto bekijken…');
    try {
      const a = angle || (await level());
      focus.current ??= await findFocus(d!, data.current!);
      const n = focus.current.filter((f) => f.face).length;
      setWant(suggest(W, H, a, ratio ?? W / H, focus.current));
      setNote(n ? `Voorstel rond ${n === 1 ? 'het gezicht' : `${n} gezichten`}. Je kunt het kader nog verslepen.` : focus.current.length ? 'Voorstel rond het onderwerp. Je kunt het kader nog verslepen.' : 'Geen duidelijk onderwerp gevonden: de hele foto blijft in beeld.');
    } catch (e: any) {
      toast(`Voorstel maken is niet gelukt: ${e?.message ?? e}`, 'error');
    }
    setBusy(null);
  };

  const px = rid === 'px' ? { w: size[0], h: size[1] } : free ? { w: Math.round(rect.w), h: Math.round(rect.h) } : roundRect(W, H, angle, rect);
  const enlarged = rid === 'px' && (size[0] > rect.w * 1.02 || size[1] > rect.h * 1.02);
  const apply = async () => {
    if (!d) return;
    close();
    const c = { angle, ...rect };
    const bg = free && fill ? ui().bg : null;
    const opts = { free, keep, ...(rid === 'px' ? { size } : {}) };
    recordStep({ type: 'crop', nl: 'Bijsnijden', angle, x: rect.x / W, y: rect.y / H, w: rect.w / W, h: rect.h / H, ratio, ...opts, fill: bg });
    await runTask('Bijsnijden', (p, signal) => cropDocument(d, c, angle ? 'Bijsnijden en rechtzetten' : 'Bijsnijden', p, signal, { ...opts, fill: bg ? convertColor(hexToRgb(bg), 'srgb', d.state.space) : null }));
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      } else if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName !== 'BUTTON') {
        e.preventDefault();
        document.querySelector<HTMLButtonElement>('.crop-dialog .primary')?.click();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  if (!d) return null;
  return (
    <div className="modal-back">
      <div className="modal raw-dialog crop-dialog" role="dialog" aria-modal aria-label="Bijsnijden en rechtzetten">
        <header title="Crop and Straighten">
          <h2>
            Bijsnijden en rechtzetten <span className="dim">— {d.title}</span>
          </h2>
          <button className="icon-btn" onClick={close} title="Sluiten (Close)">
            <Icon.close size={16} />
          </button>
        </header>
        <div className="raw-body">
          <div className="raw-preview">
            {img ? <canvas ref={canvas} className="crop-canvas" onPointerDown={down} onPointerMove={moveTo} onPointerUp={up} onPointerCancel={up} /> : <p className="hint">Voorbeeld wordt gemaakt…</p>}
            <div className="raw-badges">{busy && <span className="badge">{busy}</span>}</div>
          </div>
          <aside className="raw-side">
            <div className="raw-controls">
              <section>
                <h3 title="Auto">Automatisch</h3>
                <button type="button" className="ai-noise" disabled={!img || !!busy} onClick={doSuggest} title="Zet de foto recht en kiest een uitsnede rond de gezichten of het onderwerp (Crop Suggestion)">
                  Voorstel maken
                </button>
                <button type="button" className="ai-noise" disabled={!img || !!busy} onClick={doLevel} title="Zoekt horizon, muren en andere rechte lijnen (Auto Straighten)">
                  Alleen rechtzetten
                </button>
                {note && <p className="hint">{note}</p>}
              </section>
              <section>
                <h3 title="Straighten">Rechtzetten</h3>
                <label className="slider raw-slider" title="Hoek (Angle). Dubbelklik om terug te zetten." onDoubleClick={resetOn(() => turn(0))}>
                  <span className="slider-label">Hoek</span>
                  <input type="range" min={-15} max={15} step={0.05} value={angle} onChange={(e) => turn(Number(e.target.value))} />
                  <input type="number" min={-45} max={45} step={0.1} value={angle} onChange={(e) => Number.isFinite(e.target.valueAsNumber) && turn(e.target.valueAsNumber)} />
                  <span className="unit">°</span>
                </label>
                <button type="button" className={`ai-noise ${ruler ? 'active' : ''}`} disabled={!img} onClick={() => setRuler((v) => !v)} title="Sleep in de foto een lijn langs iets dat recht hoort te zijn (Ruler / Straighten)">
                  Lijn trekken in de foto
                </button>
              </section>
              <section>
                <h3 title="Aspect Ratio">Verhouding</h3>
                <div className="crop-ratio">
                  <select value={rid} onChange={(e) => pickRatio(e.target.value, tall)} title="Verhouding (Aspect Ratio)" aria-label="Verhouding">
                    {RATIOS.map((r) => (
                      <option key={r.id} value={r.id} title={r.en}>
                        {r.nl}
                      </option>
                    ))}
                  </select>
                  <button type="button" disabled={ratio === null || ratio === 1} onClick={() => { const z: [number, number] = [size[1], size[0]]; if (rid === 'px') setSize(z); pickRatio(rid, !tall, rid === 'px' ? z : size); }} title="Liggend of staand (Swap Orientation)">
                    {tall ? 'Staand' : 'Liggend'}
                  </button>
                </div>
                {rid === 'px' && (
                  <div className="crop-size">
                    {([0, 1] as const).map((i) => (
                      <label key={i} title={i ? 'Height' : 'Width'}>
                        {i ? 'Hoogte' : 'Breedte'}
                        <input
                          type="number"
                          min={1}
                          max={30000}
                          value={size[i]}
                          onChange={(e) => {
                            const v = Math.round(e.target.valueAsNumber);
                            if (!(v >= 1 && v <= 30000)) return;
                            const z: [number, number] = i ? [size[0], v] : [v, size[1]];
                            setSize(z);
                            pickRatio('px', tall, z);
                          }}
                        />
                      </label>
                    ))}
                  </div>
                )}
                {enlarged && <p className="hint warn">Dit stuk van de foto is kleiner dan die maat en wordt dus vergroot.</p>}
                <label className="check" title="Het kader mag buiten de foto komen; daar komt extra canvas">
                  <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} /> Kader mag buiten de foto
                </label>
                {free && (
                  <label className="check" title="Anders blijft de nieuwe rand doorzichtig">
                    <input type="checkbox" checked={fill} onChange={(e) => setFill(e.target.checked)} /> Nieuwe rand vullen met de achtergrondkleur
                  </label>
                )}
                <label className="check" title="Uit = Delete Cropped Pixels. Aan: later terug te halen met Afbeelding > Alles tonen">
                  <input type="checkbox" checked={keep} onChange={(e) => setUi({ cropKeep: e.target.checked })} /> Weggesneden delen bewaren
                </label>
                <p className="hint">
                  Nieuw formaat: {px.w} × {px.h} px
                </p>
              </section>
            </div>
            <p className="hint">Alle lagen gaan mee. Tekst, vormen en slimme objecten houden hun volledige bron, en een RAW-foto blijft opnieuw te ontwikkelen. Ctrl+Z zet het terug.</p>
          </aside>
        </div>
        <footer className="raw-footer">
          <span className="spacer" />
          <button type="button" onClick={() => { setAngle(0); setRid('orig'); setFree(false); setTall(H > W); setWant({ x: 0, y: 0, w: W, h: H }); setNote(''); }} title="Alles terugzetten (Reset)">
            Terugzetten
          </button>
          <button type="button" onClick={close}>
            Annuleren
          </button>
          <button className="primary" disabled={!img || !!busy} onClick={apply} title="Enter">
            Bijsnijden
          </button>
        </footer>
      </div>
    </div>
  );
}
