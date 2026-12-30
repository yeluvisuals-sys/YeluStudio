// Venster Uitvloeien (Liquify): penseelgereedschappen die de pixels verschuiven, met een snel
// voorbeeld. Toepassen verandert de pixels van de laag (Ctrl+Z zet het terug).
import { useEffect, useRef, useState } from 'react';
import { activeDoc, runTask, setUi, toast } from '../app/store';
import { findFaces } from '../app/ai';
import { FACE_SLIDERS, faceChanged, liquifyFaces, type LiquifyFace } from '../doc/liquifyOps';
import { liquifyApply, liquifyBegin, liquifyEnd, liquifyGlobal, liquifyStroke, liquifyUndo, toDocPoint, type LiquifyBrush, type LiquifySession, type LiquifyToolId } from '../doc/liquifyOps';
import { Slider } from './SelectionDialogs';
import { Icon } from './icons';
import { isTyping } from './CanvasView';

const TOOLS: { id: LiquifyToolId; nl: string; en: string; key: string; hint: string }[] = [
  { id: 'forwardWarp', nl: 'Vooruit verdraaien', en: 'Forward Warp Tool', key: 'W', hint: 'Duwt de pixels mee in de richting waarin je sleept.' },
  { id: 'reconstruct', nl: 'Reconstrueren', en: 'Reconstruct Tool', key: 'R', hint: 'Zet geleidelijk terug naar het origineel waar je schildert.' },
  { id: 'smooth', nl: 'Vloeiend maken', en: 'Smooth Tool', key: 'E', hint: 'Strijkt hobbels in de vervorming glad.' },
  { id: 'twirlCw', nl: 'Rechtsom draaien', en: 'Twirl Clockwise Tool', key: 'C', hint: 'Draait de pixels rond het penseel. Alt = linksom.' },
  { id: 'pucker', nl: 'Samentrekken', en: 'Pucker Tool', key: 'S', hint: 'Trekt de pixels naar het midden van het penseel (kleiner maken).' },
  { id: 'bloat', nl: 'Opblazen', en: 'Bloat Tool', key: 'B', hint: 'Duwt de pixels weg van het midden (groter maken).' },
  { id: 'pushLeft', nl: 'Links duwen', en: 'Push Left Tool', key: 'O', hint: 'Schuift pixels zijwaarts: naar links als je omhoog sleept.' },
  { id: 'freeze', nl: 'Masker bevriezen', en: 'Freeze Mask Tool', key: 'F', hint: 'Beschermt een deel (rood) zodat het niet vervormt.' },
  { id: 'thaw', nl: 'Masker ontdooien', en: 'Thaw Mask Tool', key: 'D', hint: 'Haalt de bescherming weer weg.' },
];
const STATIONARY = new Set<LiquifyToolId>(['reconstruct', 'smooth', 'twirlCw', 'pucker', 'bloat', 'freeze', 'thaw']);

// laatste instellingen onthouden zolang de app open is
let lastTool: LiquifyToolId = 'forwardWarp';
const START_BRUSH: LiquifyBrush = { size: 200, density: 50, pressure: 100, rate: 80 };
let lastBrush = START_BRUSH;

export function LiquifyDialog() {
  const doc = activeDoc();
  const canvas = useRef<HTMLCanvasElement>(null);
  const cursor = useRef<HTMLCanvasElement>(null);
  const [sess, setSess] = useState<LiquifySession | null>(null);
  const [tool, setTool] = useState<LiquifyToolId>(lastTool);
  const [brush, setBrush] = useState<LiquifyBrush>(lastBrush);
  const [strokes, setStrokes] = useState(0);
  const [restore, setRestore] = useState(100);
  const [faces, setFaces] = useState<LiquifyFace[] | null>(null);
  const [face, setFace] = useState(0);
  const facesRef = useRef<LiquifyFace[]>([]);
  const faceBusy = useRef(false);
  const sessRef = useRef<LiquifySession | null>(null);
  sessRef.current = sess;
  const drag = useRef<{ last: number; cur: [number, number]; pending: { x: number; y: number; ms: number } | null; sending: boolean } | null>(null);
  const done = useRef(false);
  lastTool = tool;
  lastBrush = brush;
  const setB = (p: Partial<LiquifyBrush>) => setBrush((b) => ({ ...b, ...p }));

  useEffect(() => {
    if (!doc) return;
    const c = canvas.current!;
    runTask('Uitvloeien voorbereiden', (_p, signal) => liquifyBegin(doc, c, signal)).then((s) => {
      if (s) setSess(s);
      else setUi({ dialog: null });
    });
    return () => {
      if (!done.current) void liquifyEnd(doc);
    };
  }, []);

  const close = () => {
    done.current = true;
    if (doc) void liquifyEnd(doc);
    setUi({ dialog: null });
  };
  const apply = async () => {
    const s = sessRef.current;
    if (!s) return;
    done.current = true;
    setUi({ dialog: null });
    if (!s.strokes && !faceChanged(facesRef.current)) {
      void liquifyEnd(s.doc);
      return;
    }
    await runTask('Uitvloeien', (pr, signal) => liquifyApply(s, pr, signal));
  };
  const undo = async () => {
    const s = sessRef.current;
    if (!s) return;
    await liquifyUndo(s);
    setStrokes(s.strokes);
  };

  // gezichten zoeken zodra het voorbeeld er staat; zonder gezicht verschijnt het blok niet
  useEffect(() => {
    if (!sess) return;
    let stop = false;
    findFaces(sess.doc).then((f) => { if (!stop) setFaces(f.map((x) => ({ box: x.box, pts: x.pts, v: {} }))); }).catch(() => { if (!stop) setFaces([]); });
    return () => { stop = true; };
  }, [sess]);
  /** Schuiven sneller dan het voorbeeld: alleen de laatste stand telt. */
  const setFaceValue = async (next: LiquifyFace[]) => {
    setFaces(next);
    facesRef.current = next;
    const s = sessRef.current;
    if (!s || faceBusy.current) return;
    faceBusy.current = true;
    try {
      let shown: LiquifyFace[] | null = null;
      while (shown !== facesRef.current) {
        shown = facesRef.current;
        await liquifyFaces(s, shown);
      }
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    } finally {
      faceBusy.current = false;
    }
  };

  // toetsen: gereedschappen, [ ] = penseelgrootte, Ctrl+Z, Enter, Esc
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      let used = true;
      if (e.key === 'Escape') close();
      else if (e.key === 'Enter') void apply();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') void undo();
      else if (e.key === '[') setBrush((b) => ({ ...b, size: Math.max(1, Math.round(b.size / 1.15)) }));
      else if (e.key === ']') setBrush((b) => ({ ...b, size: Math.min(15000, Math.round(b.size * 1.15) + 1) }));
      else {
        const t = !e.ctrlKey && !e.altKey && !e.metaKey && TOOLS.find((x) => x.key === e.key.toUpperCase());
        if (t) setTool(t.id);
        else used = false;
      }
      if (used) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  const local = (e: { clientX: number; clientY: number }): [number, number] => {
    const c = canvas.current!;
    const r = c.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height];
  };
  const drawCursor = (p: [number, number] | null) => {
    const c = cursor.current, s = sessRef.current;
    if (!c || !s) return;
    if (c.width !== s.pw || c.height !== s.ph) {
      c.width = s.pw;
      c.height = s.ph;
    }
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    const fb = facesRef.current.length ? facesRef.current : (faces ?? []);
    if (fb.length > 1) {
      // hoekjes rond elk gezicht, het gekozen gezicht feller
      fb.forEach((f, i) => {
        const [x0, y0, x1, y1] = f.box.map((v, k) => (v - (k % 2 ? s.R.y : s.R.x)) / s.scale);
        g.strokeStyle = i === face ? 'rgba(120,180,255,0.95)' : 'rgba(255,255,255,0.4)';
        g.lineWidth = 2 * (s.pw / (canvas.current?.getBoundingClientRect().width || s.pw));
        g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      });
    }
    if (!p) return;
    const r = brush.size / 2 / s.scale;
    const lw = s.pw / (canvas.current?.getBoundingClientRect().width || s.pw);
    for (const [col, w] of [['rgba(0,0,0,0.7)', 3], ['rgba(255,255,255,0.9)', 1]] as const) {
      g.strokeStyle = col;
      g.lineWidth = w * lw;
      g.beginPath();
      g.arc(p[0], p[1], Math.max(r, 1), 0, Math.PI * 2);
      g.stroke();
    }
    // dichtheid: binnenste cirkel waar het volle effect zit
    g.strokeStyle = 'rgba(255,255,255,0.45)';
    g.lineWidth = lw;
    g.beginPath();
    g.arc(p[0], p[1], Math.max(r * (0.15 + 0.85 * (brush.density / 100)) * 0.9, 1), 0, Math.PI * 2);
    g.stroke();
  };

  const pump = async () => {
    const s = sessRef.current, d = drag.current;
    if (!s || !d || d.sending) return;
    d.sending = true;
    while (d.pending) {
      const p = d.pending;
      d.pending = null;
      const [x, y] = toDocPoint(s, p.x, p.y);
      await liquifyStroke(s, { phase: 'move', x, y, ms: p.ms });
    }
    d.sending = false;
  };

  const onDown = async (e: React.PointerEvent) => {
    const s = sessRef.current;
    if (!s || e.button !== 0) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = local(e);
    const [x, y] = toDocPoint(s, p[0], p[1]);
    const t = e.altKey && tool === 'twirlCw' ? 'twirlCcw' : tool;
    drag.current = { last: performance.now(), cur: p, pending: null, sending: false };
    await liquifyStroke(s, { phase: 'begin', tool: t, size: brush.size, density: brush.density, brushPressure: brush.pressure, rate: brush.rate, x, y });
    // stilstaande gereedschappen werken door zolang de knop ingedrukt blijft
    if (STATIONARY.has(tool)) {
      const hold = async () => {
        const d = drag.current;
        if (!d) return;
        if (!d.pending && !d.sending) {
          const now = performance.now();
          d.pending = { x: d.cur[0], y: d.cur[1], ms: Math.min(250, now - d.last) };
          d.last = now;
          await pump();
        }
        if (drag.current === d) requestAnimationFrame(hold);
      };
      requestAnimationFrame(hold);
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const p = local(e);
    drawCursor(p);
    const d = drag.current;
    if (!d) return;
    d.cur = p;
    const now = performance.now();
    const ms = Math.min(250, now - d.last + (d.pending?.ms ?? 0));
    d.last = now;
    d.pending = { x: p[0], y: p[1], ms };
    void pump();
  };
  const onUp = async () => {
    const s = sessRef.current, d = drag.current;
    if (!s || !d) return;
    drag.current = null;
    while (d.sending) await new Promise((r) => setTimeout(r, 5));
    if (d.pending) {
      const [x, y] = toDocPoint(s, d.pending.x, d.pending.y);
      await liquifyStroke(s, { phase: 'move', x, y, ms: d.pending.ms });
    }
    await liquifyStroke(s, { phase: 'end' });
    setStrokes(s.strokes);
  };

  const global = async (t: 'reconstructAll' | 'freezeAll' | 'thawAll' | 'invertFreeze', amount?: number) => {
    const s = sessRef.current;
    if (!s) return;
    try {
      await liquifyGlobal(s, t, amount);
      setStrokes(s.strokes);
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    }
  };

  useEffect(() => { drawCursor(null); }, [faces, face, sess]);
  const cur = TOOLS.find((t) => t.id === tool)!;
  return (
    <div className="modal-back">
      <div className="modal raw-dialog liquify-dialog" role="dialog" aria-modal aria-label="Uitvloeien">
        <header title="Liquify">
          <h2>
            Uitvloeien <span className="dim">— {doc?.activeLayer?.name}</span>
          </h2>
          <button className="icon-btn" onClick={close} title="Sluiten (Close)">
            <Icon.close size={16} />
          </button>
        </header>
        <div className="raw-body">
          <div className="liquify-tools" role="toolbar" aria-label="Gereedschappen">
            {TOOLS.map((t) => (
              <button key={t.id} className={t.id === tool ? 'active' : ''} title={`${t.nl} (${t.en}) — ${t.key}`} onClick={() => setTool(t.id)}>
                {t.nl}
              </button>
            ))}
          </div>
          <div className="raw-preview">
            <div className="preview-stack" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => drawCursor(null)} style={{ cursor: 'none' }}>
              <canvas ref={canvas} className="liquify-canvas" />
              <canvas ref={cursor} className="liquify-cursor" />
            </div>
            {!sess && <p className="hint">Voorbeeld wordt gemaakt…</p>}
          </div>
          <aside className="raw-side">
            <div className="raw-controls">
              <h3 title={cur.en}>{cur.nl}</h3>
              <p className="hint">{cur.hint}</p>
              <Slider label="Grootte" en="Brush Size" value={brush.size} def={START_BRUSH.size} min={1} max={3000} unit="px" onChange={(v) => setB({ size: v })} />
              <Slider label="Dichtheid" en="Brush Density" value={brush.density} def={START_BRUSH.density} min={0} max={100} unit="" onChange={(v) => setB({ density: v })} />
              <Slider label="Druk" en="Brush Pressure" value={brush.pressure} def={START_BRUSH.pressure} min={1} max={100} unit="" onChange={(v) => setB({ pressure: v })} />
              {STATIONARY.has(tool) && <Slider label="Snelheid" en="Brush Rate" value={brush.rate} def={START_BRUSH.rate} min={0} max={100} unit="" onChange={(v) => setB({ rate: v })} />}
              {!!faces?.length && (
                <div className="liquify-face">
                  <h3 title="Face-Aware Liquify">Gezicht</h3>
                  {faces.length > 1 && (
                    <div className="row-buttons">
                      {faces.map((_, i) => <button key={i} className={i === face ? 'active' : ''} title={`Gezicht ${i + 1} (Select Face)`} onClick={() => setFace(i)}>{i + 1}</button>)}
                    </div>
                  )}
                  {FACE_SLIDERS.map((f) => (
                    <Slider key={f.key} label={f.nl} en={f.en} value={faces[face]?.v[f.key] ?? 0} def={0} min={-100} max={100} unit="" onChange={(v) => void setFaceValue(faces.map((x, i) => (i === face ? { ...x, v: { ...x.v, [f.key]: v } } : x)))} />
                  ))}
                  <div className="row-buttons">
                    <button disabled={!faceChanged(faces)} title="Alle gezichtsschuiven terug op nul (Reset)" onClick={() => void setFaceValue(faces.map((x) => ({ ...x, v: {} })))}>Gezicht terugzetten</button>
                  </div>
                </div>
              )}
              <h3 title="Reconstruct Options">Herstellen</h3>
              <Slider label="Hoeveel" en="Amount" value={restore} def={100} min={0} max={100} unit="%" onChange={setRestore} />
              <div className="row-buttons">
                <button title="Zet de hele vervorming (deels) terug (Reconstruct)" onClick={() => global('reconstructAll', restore)}>
                  Herstellen
                </button>
                <button title="Ongedaan maken (Undo), Ctrl+Z" disabled={!strokes} onClick={undo}>
                  Ongedaan maken
                </button>
              </div>
              <h3 title="Mask Options">Masker</h3>
              <div className="row-buttons">
                <button title="Alles bevriezen (Mask All)" onClick={() => global('freezeAll')}>Alles</button>
                <button title="Niets bevriezen (Mask None)" onClick={() => global('thawAll')}>Geen</button>
                <button title="Masker omkeren (Invert All)" onClick={() => global('invertFreeze')}>Omkeren</button>
              </div>
            </div>
            <p className="hint">[ en ] maken het penseel kleiner en groter. Dit verandert de pixels van deze laag (Ctrl+Z zet het terug). Met een selectie verandert alleen wat binnen de selectie valt.</p>
          </aside>
        </div>
        <footer className="raw-footer">
          <span className="dim">{strokes ? `${strokes} ${strokes === 1 ? 'bewerking' : 'bewerkingen'}` : faces && faceChanged(faces) ? 'Gezicht aangepast' : 'Nog niets veranderd'}</span>
          <span className="spacer" />
          <button type="button" onClick={close}>
            Annuleren
          </button>
          <button className="primary" disabled={!sess} onClick={apply}>
            Toepassen
          </button>
        </footer>
      </div>
    </div>
  );
}
