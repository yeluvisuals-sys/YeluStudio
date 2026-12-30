import { useEffect, useRef, useState } from 'react';
import { activeDoc, runTask, setUi, toast, ui } from '../app/store';
import type { DocSession } from '../doc/session';
import { gatherMask } from '../doc/region';
import { Floating, Slider } from './SelectionDialogs';
import { applyTransform, beginTransform, previewBitmap, type FloatSource } from '../doc/transformOps';
import { Icon } from './icons';
import { isTyping } from './CanvasView';

type Pin = { p: [number, number]; q: [number, number] };

/** Starre "moving least squares", zelfde formule als de beeldmotor (xform.rs). */
export function mlsRigid(pins: Pin[], x: number, y: number): [number, number] {
  let sw = 0, px = 0, py = 0, qx = 0, qy = 0;
  const ws: number[] = [];
  for (const k of pins) {
    const d2 = (k.p[0] - x) ** 2 + (k.p[1] - y) ** 2;
    if (d2 < 1e-9) return [k.q[0], k.q[1]];
    const w = 1 / d2;
    ws.push(w);
    sw += w;
    px += w * k.p[0];
    py += w * k.p[1];
    qx += w * k.q[0];
    qy += w * k.q[1];
  }
  px /= sw; py /= sw; qx /= sw; qy /= sw;
  let rr = 0, ri = 0;
  pins.forEach((k, i) => {
    const ax = k.p[0] - px, ay = k.p[1] - py, bx = k.q[0] - qx, by = k.q[1] - qy;
    rr += ws[i] * (bx * ax + by * ay);
    ri += ws[i] * (by * ax - bx * ay);
  });
  const n = Math.hypot(rr, ri);
  const c = n > 1e-12 ? rr / n : 1, s = n > 1e-12 ? ri / n : 0;
  const dx = x - px, dy = y - py;
  return [qx + c * dx - s * dy, qy + s * dx + c * dy];
}

const PAD = 0.25;

export function PuppetDialog() {
  const doc = activeDoc();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [prep, setPrep] = useState<{ src: FloatSource; bitmap: ImageBitmap; scale: number } | null>(null);
  const [pins, setPins] = useState<Pin[]>([]);
  const [showMesh, setShowMesh] = useState(true);
  const drag = useRef<number | null>(null);

  useEffect(() => {
    if (!doc) return;
    runTask('Marionet voorbereiden', async (_p, signal) => {
      const src = await beginTransform(doc, signal);
      const { bitmap, scale } = await previewBitmap(doc, src, 1200);
      return { src, bitmap, scale };
    }).then((r) => (r ? setPrep(r) : setUi({ dialog: null })));
  }, []);

  // tekenen: driehoeken van een raster, elk met zijn eigen affiene afbeelding
  useEffect(() => {
    const c = canvas.current;
    if (!c || !prep) return;
    const { bitmap } = prep;
    const W = bitmap.width, H = bitmap.height;
    const ox = Math.round(W * PAD), oy = Math.round(H * PAD);
    c.width = W + 2 * ox;
    c.height = H + 2 * oy;
    const g = c.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    const n = Math.max(4, Math.round(20 * Math.max(W, H) / 1200));
    const nx = W >= H ? n : Math.max(2, Math.round((n * W) / H));
    const ny = H > W ? n : Math.max(2, Math.round((n * H) / W));
    const S: [number, number][] = [], D: [number, number][] = [];
    for (let j = 0; j <= ny; j++)
      for (let i = 0; i <= nx; i++) {
        const s: [number, number] = [(i * W) / nx, (j * H) / ny];
        S.push(s);
        D.push(pins.length ? mlsRigid(pins, s[0], s[1]) : s);
      }
    const tri = (a: number, b: number, e: number) => {
      const [s0, s1, s2] = [S[a], S[b], S[e]], [d0, d1, d2] = [D[a], D[b], D[e]];
      const den = (s1[0] - s0[0]) * (s2[1] - s0[1]) - (s2[0] - s0[0]) * (s1[1] - s0[1]);
      if (Math.abs(den) < 1e-9) return;
      const ma = ((d1[0] - d0[0]) * (s2[1] - s0[1]) - (d2[0] - d0[0]) * (s1[1] - s0[1])) / den;
      const mc = ((d2[0] - d0[0]) * (s1[0] - s0[0]) - (d1[0] - d0[0]) * (s2[0] - s0[0])) / den;
      const mb = ((d1[1] - d0[1]) * (s2[1] - s0[1]) - (d2[1] - d0[1]) * (s1[1] - s0[1])) / den;
      const md = ((d2[1] - d0[1]) * (s1[0] - s0[0]) - (d1[1] - d0[1]) * (s2[0] - s0[0])) / den;
      const me = d0[0] - ma * s0[0] - mc * s0[1], mf = d0[1] - mb * s0[0] - md * s0[1];
      // iets ruimer knippen tegen naden
      const cx = (d0[0] + d1[0] + d2[0]) / 3, cy = (d0[1] + d1[1] + d2[1]) / 3;
      const grow = (p: [number, number]) => {
        const vx = p[0] - cx, vy = p[1] - cy, l = Math.hypot(vx, vy) || 1;
        return [ox + p[0] + (vx / l) * 0.7, oy + p[1] + (vy / l) * 0.7];
      };
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.beginPath();
      const [g0, g1, g2] = [grow(d0), grow(d1), grow(d2)];
      g.moveTo(g0[0], g0[1]);
      g.lineTo(g1[0], g1[1]);
      g.lineTo(g2[0], g2[1]);
      g.closePath();
      g.clip();
      g.setTransform(ma, mb, mc, md, me + ox, mf + oy);
      g.drawImage(bitmap, 0, 0);
      g.restore();
    };
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i, b = a + 1, cc = a + nx + 1, dd = cc + 1;
        tri(a, b, dd);
        tri(a, dd, cc);
      }
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (showMesh) {
      g.strokeStyle = 'rgba(255,255,255,0.25)';
      g.lineWidth = 1;
      g.beginPath();
      for (let j = 0; j <= ny; j++)
        for (let i = 0; i <= nx; i++) {
          const a = D[j * (nx + 1) + i];
          if (i < nx) {
            const b = D[j * (nx + 1) + i + 1];
            g.moveTo(ox + a[0], oy + a[1]);
            g.lineTo(ox + b[0], oy + b[1]);
          }
          if (j < ny) {
            const b = D[(j + 1) * (nx + 1) + i];
            g.moveTo(ox + a[0], oy + a[1]);
            g.lineTo(ox + b[0], oy + b[1]);
          }
        }
      g.stroke();
    }
    const r = Math.max(5, c.width / 160);
    for (const k of pins) {
      g.beginPath();
      g.arc(ox + k.q[0], oy + k.q[1], r, 0, Math.PI * 2);
      g.fillStyle = '#ffd400';
      g.fill();
      g.strokeStyle = '#000';
      g.lineWidth = 1.5;
      g.stroke();
    }
  }, [prep, pins, showMesh]);

  const toLocal = (e: React.PointerEvent): [number, number] => {
    const c = canvas.current!;
    const b = c.getBoundingClientRect();
    const k = c.width / b.width;
    const ox = Math.round((prep?.bitmap.width ?? 0) * PAD), oy = Math.round((prep?.bitmap.height ?? 0) * PAD);
    return [(e.clientX - b.left) * k - ox, (e.clientY - b.top) * k - oy];
  };
  const hit = (pt: [number, number]) => {
    const c = canvas.current!;
    const r = (Math.max(5, c.width / 160) + 4) * 1.2;
    return pins.findIndex((k) => Math.hypot(k.q[0] - pt[0], k.q[1] - pt[1]) <= r);
  };
  const onDown = (e: React.PointerEvent) => {
    if (!prep) return;
    const pt = toLocal(e);
    const i = hit(pt);
    if (i >= 0 && (e.altKey || e.button === 2)) {
      setPins((ps) => ps.filter((_, j) => j !== i));
      return;
    }
    if (e.button !== 0) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    if (i >= 0) drag.current = i;
    else {
      // nieuwe speld: het bronpunt is waar dit punt nu vandaan komt (zonder spelden: hetzelfde)
      const p = pins.length ? inverse(pins, pt) : pt;
      setPins((ps) => [...ps, { p, q: pt }]);
      drag.current = pins.length;
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const i = drag.current;
    if (i === null) return;
    const pt = toLocal(e);
    setPins((ps) => ps.map((k, j) => (j === i ? { ...k, q: pt } : k)));
  };
  const onUp = () => {
    drag.current = null;
  };

  const close = () => {
    prep?.src.free?.(false);
    setUi({ dialog: null });
  };
  const apply = async () => {
    if (!prep || !doc) return;
    if (!pins.length || pins.every((k) => k.p[0] === k.q[0] && k.p[1] === k.q[1])) return close();
    setUi({ dialog: null });
    const at = doc.history.current;
    const b = prep.src.bounds, s = prep.scale;
    const map = { pins: pins.map((k) => [b.x + k.p[0] / s, b.y + k.p[1] / s, b.x + k.q[0] / s, b.y + k.q[1] / s]) };
    try {
      await runTask('Marionet verdraaien', (pr, signal) => applyTransform(doc, prep.src, map, 'bicubic', 'Marionet verdraaien', pr, signal));
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    } finally {
      prep.src.free?.(doc.history.current !== at);
    }
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      let used = true;
      if (e.key === 'Escape') close();
      else if (e.key === 'Enter') void apply();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') setPins((ps) => ps.slice(0, -1));
      else used = false;
      if (used) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  return (
    <div className="modal-back">
      <div className="modal raw-dialog liquify-dialog" role="dialog" aria-modal aria-label="Marionet verdraaien">
        <header title="Puppet Warp">
          <h2>
            Marionet verdraaien <span className="dim">— {doc?.activeLayer?.name}</span>
          </h2>
          <button className="icon-btn" onClick={close} title="Sluiten (Close)">
            <Icon.close size={16} />
          </button>
        </header>
        <div className="raw-body">
          <div className="raw-preview">
            <div className="preview-stack" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onContextMenu={(e) => e.preventDefault()} style={{ cursor: 'crosshair' }}>
              <canvas ref={canvas} className="puppet-canvas" />
            </div>
            {!prep && <p className="hint">Voorbeeld wordt gemaakt…</p>}
          </div>
          <aside className="raw-side">
            <div className="raw-controls">
              <h3 title="Pins">Spelden</h3>
              <p className="hint">Klik om een speld te zetten. Sleep een speld om het beeld mee te trekken; de andere spelden houden hun plek vast. Alt-klik of rechtsklik haalt een speld weg.</p>
              <label className="check" title="Show Mesh">
                <input type="checkbox" checked={showMesh} onChange={(e) => setShowMesh(e.target.checked)} /> Raster tonen
              </label>
              <div className="row-buttons">
                <button title="Laatste speld weg (Undo), Ctrl+Z" disabled={!pins.length} onClick={() => setPins((ps) => ps.slice(0, -1))}>
                  Laatste weg
                </button>
                <button title="Alle spelden weg (Remove All Pins)" disabled={!pins.length} onClick={() => setPins([])}>
                  Alles weg
                </button>
              </div>
            </div>
            <p className="hint">Werkt op de actieve laag of op de selectie. Zet een object eerst op een eigen laag voor het beste resultaat.</p>
          </aside>
        </div>
        <footer className="raw-footer">
          <span className="dim">{pins.length ? `${pins.length} ${pins.length === 1 ? 'speld' : 'spelden'}` : 'Nog geen spelden'}</span>
          <span className="spacer" />
          <button type="button" onClick={close}>
            Annuleren
          </button>
          <button className="primary" disabled={!prep} onClick={apply}>
            Toepassen
          </button>
        </footer>
      </div>
    </div>
  );
}

/** Bronpunt zoeken dat naar `t` gaat (een paar Newton-achtige stappen). */
function inverse(pins: Pin[], t: [number, number]): [number, number] {
  let x = t[0], y = t[1];
  for (let it = 0; it < 30; it++) {
    const [fx, fy] = mlsRigid(pins, x, y);
    const ex = t[0] - fx, ey = t[1] - fy;
    if (Math.hypot(ex, ey) < 0.05) break;
    x += ex;
    y += ey;
  }
  return [x, y];
}

// ---------- inhoudbewust schalen ----------

export function CaScaleDialog() {
  const doc = activeDoc();
  const st = doc?.history.current;
  const [pw, setPw] = useState(70);
  const [ph, setPh] = useState(100);
  const [protect, setProtect] = useState(true);
  if (!doc || !st) return null;
  const hasSel = !!st.selection;
  const nw = Math.max(1, Math.round((st.width * pw) / 100));
  const nh = Math.max(1, Math.round((st.height * ph) / 100));
  const close = () => setUi({ dialog: null });
  const apply = async () => {
    setUi({ dialog: null });
    if (nw === st.width && nh === st.height) return;
    await contentAwareScale(doc, nw, nh, protect && hasSel);
  };
  return (
    <Floating title="Inhoudbewust schalen" en="Content-Aware Scale" onClose={close}>
      <div className="form">
        <Slider label="Breedte" en="Width" value={pw} def={70} min={30} max={190} unit="%" onChange={setPw} />
        <Slider label="Hoogte" en="Height" value={ph} def={100} min={30} max={190} unit="%" onChange={setPh} />
        <p className="hint">
          {st.width} × {st.height} → {nw} × {nh} px. Effen stukken (lucht, muur, weg) worden gekrompen of uitgerekt, details blijven zoals ze zijn.
        </p>
        <label className="check" title="Protect selection">
          <input type="checkbox" checked={protect && hasSel} disabled={!hasSel} onChange={(e) => setProtect(e.target.checked)} /> Selectie beschermen
        </label>
        {!hasSel && <p className="hint">Tip: selecteer eerst wat niet mag vervormen (bv. Selecteren &gt; Onderwerp).</p>}
        <p className="hint">Het resultaat komt in een nieuw document; het origineel blijft ongewijzigd.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={apply}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}

export async function contentAwareScale(d: DocSession, nw: number, nh: number, protect: boolean) {
  const st = d.history.current;
  const W = st.width, H = st.height;
  const gpu = ui().gpu;
  if (!gpu) return;
  const out = await runTask('Inhoudbewust schalen', async (progress, signal) => {
    const px = new Uint16Array(await d.compositePixels((f) => progress(f * 0.3), signal));
    let buf: ArrayBuffer = px.buffer as ArrayBuffer;
    if (protect && st.selection) {
      const m = await gatherMask(d, st.selection.tiles, 0, { x: 0, y: 0, w: W, h: H }, signal);
      const all = new Uint8Array(px.byteLength + m.byteLength);
      all.set(new Uint8Array(px.buffer, px.byteOffset, px.byteLength), 0);
      all.set(new Uint8Array(m.buffer, m.byteOffset, m.byteLength), px.byteLength);
      buf = all.buffer;
    }
    progress(0.4);
    const res = await d.api.engineOp('ca_scale', { w: W, h: H, newW: nw, newH: nh }, buf);
    if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    return res;
  });
  if (!out) return;
  const { DocSession: DS } = await import('../doc/session');
  const { addDoc } = await import('../app/actions');
  const title = `${st.title.replace(/\.[^.]+$/, '')} (inhoudbewust)`;
  const nd = await runTask('Nieuw document maken', () => DS.fromLayers(gpu, d.api, { title, width: nw, height: nh, space: st.space }, [{ name: 'Inhoudbewust geschaald', pixels: out }], 'Inhoudbewust schalen'), false);
  if (nd) addDoc(nd);
}
