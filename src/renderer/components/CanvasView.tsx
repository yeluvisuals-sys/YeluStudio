// Het canvas: tekenen via de videokaart, linialen, hulplijnen en alle muisinteractie.
import { plainStops } from '../../core/gradient';
import { viewProgram } from '../app/proof';
import { useEffect, useRef } from 'react';
import { useUi, ui, setUi, toast, activeDoc } from '../app/store';
import { bgWorking, fgWorking } from '../app/actions';
import type { DocSession } from '../doc/session';
import { docToScreen, screenToDoc, zoomAt, clampZoom } from '../../core/viewport';
import { convertColor, hexToRgb, rgbToHex } from '../../core/color';
import { ellipsePoly, rectPoly, type Pt, type SelectMode } from '../../core/selection';
import { selectShape, deselect, moveSelection, magicWand, bucketFill, magicErase, applyGradient } from '../doc/selectionOps';
import { applyH, invertH, squareToQuad } from '../../core/homography';
import { cloneMatrix } from '../../core/cloneMap';
import { convex, setCloneSlot } from '../app/cloneSource';
import { prepareRemove, removeBusy, removeReady, removeStroke } from '../app/removeBrush';
import { BLEND_TOOLS, SYMMETRY_TOOLS, symmetryFor, tipTool } from '../app/brushes';
import { symmetryAxes } from '../../core/brushDabs';
import { tipOutline } from '../../core/brushPresets';
import { compile, type DisplayTarget } from '../gpu/compositor';
import { SplitLine } from './SplitLine';
import { SELECTION_TOOLS, SHAPE_TOOLS, TOOL_BY_ID } from '../app/tools';
import { addShapeLayer, dragShape, shapePath, SHAPE_NAMES } from '../doc/shapeOps';
import type { ShapeInfo } from '../../core/document';
import { runTask, BRUSH_KEY, isBrushTool, type PickDrag } from '../app/store';
import { moveLayers } from '../doc/layerOps';
import { snapTargets } from './snapping';
import { snapPoint, type SnapTargets } from '../../core/snap';
import { historySource } from '../doc/historyBrush';
import { PulledString } from '../../core/smoothing';
import { PenController, isPenToolId } from './penTool';
import { MagneticLasso, prepareImage, quickSelect } from '../doc/smartSelect';
import { objectClick } from '../app/ai';
import { contentAwareMove, patch, redEye, selectionBounds, type Rect } from '../doc/retouchOps';
import type { Selection } from '../../core/document';
import { activeTransform, cancelTransform, commitTransform, startTransform } from './transformTool';
import { commitTextEdit, beginTextEdit, newTextAt, newTextBox, newTextOnPath } from './textTool';
import { textLayerAt } from '../doc/textOps';
import { recordWand } from '../app/automation';
import { TextBox } from './TextBox';
import { FilterMarks } from './FilterMarks';
import { StyleHandles } from './StyleHandles';
import { NoteMarks } from './NoteMarks';
import { addNote, addSampler } from '../doc/marks';
import { snap45 } from '../../core/measure';
import { pxPer, UNIT_NAMES } from '../../core/units';
import { ShapeHandles } from './ShapeHandles';
import type { GroupLayer } from '../../core/document';
import { boardsOf } from '../doc/artboards';
import { layersAt } from '../doc/pick';
import { canvasMenu, rulerMenu } from '../app/contextMenus';

const RULER = 20;
const LABEL_FONT = '11px system-ui, sans-serif';

/** Eindpunt van een verloop; met Shift in stappen van 45°. */
function gradientEnd(a: Pt, b: Pt, snap: boolean): Pt {
  if (!snap) return b;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return [a[0] + Math.cos(ang) * len, a[1] + Math.sin(ang) * len];
}
const QUICK_MSG = 'In het snelmasker werken penseel, potlood, gum, verloop en emmer. Druk op Q om het af te sluiten.';
const TEST_READBACK = new URLSearchParams(location.search).has('readback');

interface Drag {
  kind: 'pan' | 'rotate' | 'zoom' | 'paint' | 'guide' | 'marquee' | 'lasso' | 'gradient' | 'pen' | 'quick' | 'patch' | 'plane' | 'xform' | 'shape' | 'textbox' | 'selmove' | 'measure' | 'brushsize' | 'pull';
  /** slepen dat een paneel afhandelt (curve op de foto) */
  pull?: PickDrag;
  /** penseel bij het begin van Alt+rechts slepen */
  brush0?: { size: number; hardness: number };
  /** loopt nog: is er in de bestaande selectie geklikt? */
  probe?: Promise<void> | null;
  startShift?: boolean;
  startAlt?: boolean;
  bounds?: Rect;
  moveTool?: boolean;
  patchTool?: boolean;
  mode?: SelectMode;
  docStart?: Pt;
  points?: Pt[];
  moved?: boolean;
  startX: number;
  startY: number;
  view: DocSession['view'];
  guide?: { axis: 'h' | 'v'; index: number; fromRuler: boolean };
  /** meetlat: welk uiteinde versleept wordt */
  end?: 'a' | 'b';
  lastDoc?: [number, number];
  /** hoek van het kloonvlak */
  corner?: number;
}

export function CanvasView({ doc }: { doc: DocSession }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const gpuCanvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const state = useRef({ needs: true, raf: 0, ctx: null as GPUCanvasContext | null, offscreen: null as GPUTexture | null, size: [1, 1] as [number, number], dpr: 1, mouse: null as [number, number] | null, space: false, drag: null as Drag | null, lastPaint: null as [number, number] | null, guideHover: null as { axis: 'h' | 'v'; index: number } | null, poly: null as { points: Pt[]; mode: SelectMode } | null, antsPhase: 0, modifiers: { shift: false, alt: false }, cloneAnchor: null as [number, number] | null, string: null as PulledString | null, rawPaint: null as [number, number] | null, down: false, upAt: null as [number, number] | null, pending: null as [number, number][] | null, mag: null as MagneticLasso | null, patchShape: null as { sel: Selection | null | undefined; poly: Pt[] } | null, menuAt: null as [number, number] | null, copyAt: -1, snapTo: null as SnapTargets | null, snapLine: { x: null, y: null } as { x: number | null; y: number | null }, nudge: null as { dx: number; dy: number; busy: boolean } | null });
  const gpu = useUi((s) => s.gpu)!;
  const rev = useUi((s) => s.rev);
  const tool = useUi((s) => s.tool);
  const xform = useUi((s) => s.xform);
  const showRulers = useUi((s) => s.showRulers);
  const edges = useUi((s) => s.showEdges);
  const clipWarn = useUi((s) => s.clipWarn);
  const proof = useUi((s) => s.proof);
  const chan = useUi((s) => s.viewChannel);
  const proofKey = useUi((s) => `${JSON.stringify(s.proof)}|${s.proofRev}|${s.viewChannel}`);
  const showGuides = useUi((s) => s.showGuides);
  const lockGuides = useUi((s) => s.lockGuides);
  const rulerUnit = useUi((s) => s.rulerUnit);
  const grid = useUi((s) => (s.showGrid ? s.gridSize : 0));
  const picking = useUi((s) => !!s.pickHandler);
  const split = useUi((s) => s.split);
  const brushSize = useUi((s) => (isBrushTool(s.tool) ? s[BRUSH_KEY[s.tool]].size : s.tool === 'quicksel' ? s.quickSel.size : s.brush.size));
  const cloneSrc = useUi((s) => s.cloneSlots);
  const cloneAt = useUi((s) => s.cloneSlot);
  const clonePlane = useUi((s) => s.clonePlane);
  const measured = useUi((s) => s.measure);
  const cloneOpts = useUi((s) => s.clone);
  const penRef = useRef<{ doc: DocSession; pen: PenController } | null>(null);
  if (!penRef.current || penRef.current.doc !== doc) penRef.current = { doc, pen: new PenController(doc) };
  const pen = penRef.current.pen;
  const isPenTool = isPenToolId(tool);

  // ---------- tekenen ----------
  const request = () => {
    const st = state.current;
    st.needs = true;
    if (TEST_READBACK) (window as any).__yeluSettled = false;
    if (!st.raf) st.raf = requestAnimationFrame(frame);
  };

  const paint = (target: GPUTexture, t: DisplayTarget): boolean => {
    const at = ui().split;
    if (at === null || doc.beforeView) return doc.compositor.render(target, doc.state, viewProgram(doc), t, 'view', ants());
    // rechts zoals het nu is, links zonder aanpassingslagen
    const done = doc.compositor.render(target, doc.state, viewProgram(doc), t, 'view');
    doc.beforeView = true;
    try {
      return doc.compositor.render(target, doc.state, viewProgram(doc), t, 'voor', undefined, at * t.width) && done;
    } finally {
      doc.beforeView = false;
    }
  };

  const frame = () => {
    const st = state.current;
    st.raf = 0;
    if (!st.needs) return;
    st.needs = false;
    const [w, h] = st.size;
    if (w < 2 || h < 2) return;
    doc.viewport = { w, h, dpr: st.dpr };
    let complete = true;
    if (TEST_READBACK) (window as any).__yeluSettled = false;
    try {
      if (TEST_READBACK) {
        if (!st.offscreen || st.offscreen.width !== Math.round(w * st.dpr) || st.offscreen.height !== Math.round(h * st.dpr)) {
          st.offscreen?.destroy();
          st.offscreen = gpu.device.createTexture({ size: [Math.round(w * st.dpr), Math.round(h * st.dpr)], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
        }
        complete = paint(st.offscreen, { view: doc.view, width: w, height: h, dpr: st.dpr, clip: ui().clipWarn, chan: ui().viewChannel });
        const tex = st.offscreen;
        gpu.readTexture(tex, 4).then((buf) => {
          const c = gpuCanvas.current;
          if (!c) return;
          const g = c.getContext('2d');
          g?.putImageData(new ImageData(new Uint8ClampedArray(buf), tex.width, tex.height), 0, 0);
          const w = window as any;
          w.__yeluFrames = (w.__yeluFrames ?? 0) + 1;
          w.__yeluSettled = complete && !state.current.needs && !state.current.raf;
        });
      } else if (st.ctx) {
        complete = paint(st.ctx.getCurrentTexture(), { view: doc.view, width: w, height: h, dpr: st.dpr, clip: ui().clipWarn, chan: ui().viewChannel });
      }
    } catch (e) {
      console.error(e);
    }
    drawOverlay();
    if (!complete) setTimeout(request, 30);
  };

  const ants = () => {
    const { selection: sel, quickMask } = doc.state;
    const st = state.current;
    if (quickMask) return { selection: quickMask, phase: 0, quick: true };
    if (!sel || !ui().showEdges || activeTransform()?.src.selectionOnly) return undefined;
    const offset = st.drag?.kind === 'selmove' && st.mouse ? selOffset(st.drag, st.mouse) : undefined;
    return { selection: sel, phase: st.antsPhase, offset };
  };

  /** Hoever de versleepte selectie opgeschoven is; Shift = recht horizontaal of verticaal. */
  const selOffset = (d: Drag, m: [number, number]): [number, number] => {
    const p = toDoc(m), a = d.docStart!;
    const o: [number, number] = [Math.round(p[0] - a[0]), Math.round(p[1] - a[1])];
    if (state.current.modifiers.shift) o[Math.abs(o[0]) > Math.abs(o[1]) ? 1 : 0] = 0;
    return o;
  };

  /** Een punt dat magnetisch vastklikt (Ctrl ingedrukt = even niet). */
  const magnet = (p: Pt, ctrl = false): Pt => {
    const st = state.current;
    st.snapLine = { x: null, y: null };
    if (!st.snapTo || ctrl) return p;
    const s = snapPoint(p, st.snapTo, 7 / doc.view.zoom);
    st.snapLine = { x: s.x, y: s.y };
    return [p[0] + s.dx, p[1] + s.dy];
  };

  /** Selectievorm die nu getekend wordt (documentcoördinaten), of null. */
  const pendingShape = (): Pt[] | null => {
    const st = state.current;
    const d = st.drag;
    if (d?.kind === 'marquee' && d.docStart && st.mouse && d.moved) return marqueePoly(d.docStart, magnet(toDoc(st.mouse)), ui().tool === 'ellipse' || ui().tool === 'circle');
    if (d?.kind === 'textbox' && d.docStart && st.mouse) return marqueePoly(d.docStart, toDoc(st.mouse), false);
    if (d?.kind === 'lasso' && d.points) return d.points;
    if (st.poly) return st.mouse ? [...st.poly.points, toDoc(st.mouse)] : st.poly.points;
    if (st.mag) return st.mag.shape(st.mouse ? toDoc(st.mouse) : null);
    return null;
  };

  const marqueePoly = (a: Pt, b: Pt, ellipse: boolean): Pt[] => {
    let [x0, y0] = a;
    let [x1, y1] = b;
    const { shift, alt } = state.current.modifiers;
    const m = ui().marquee, fixed = ui().tool === 'marquee' || ui().tool === 'ellipse' ? m.mode : 'free';
    if (fixed === 'size') {
      // vaste grootte: het kader hangt aan de muis
      x0 = b[0];
      y0 = b[1];
      x1 = x0 + m.w;
      y1 = y0 + m.h;
    } else if (fixed === 'ratio') {
      const s = Math.max(Math.abs(x1 - x0) / m.w, Math.abs(y1 - y0) / m.h);
      x1 = x0 + Math.sign(x1 - x0 || 1) * s * m.w;
      y1 = y0 + Math.sign(y1 - y0 || 1) * s * m.h;
    } else if (shift || ui().tool === 'circle') {
      const s = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      x1 = x0 + Math.sign(x1 - x0 || 1) * s;
      y1 = y0 + Math.sign(y1 - y0 || 1) * s;
    }
    if (alt && fixed !== 'size') {
      x0 = a[0] - (x1 - a[0]);
      y0 = a[1] - (y1 - a[1]);
    }
    if (!ellipse) {
      // een rechthoekig kader valt op hele pixels
      [x0, y0, x1, y1] = [Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)];
      return rectPoly(x0, y0, x1, y1);
    }
    return ellipsePoly(x0, y0, x1, y1);
  };

  /** De vorm die je nu sleept (of null als ze nog te klein is). */
  const pendingShapeInfo = (a: Pt, b: Pt): ShapeInfo | null => {
    const kind = SHAPE_TOOLS[ui().tool];
    if (!kind) return null;
    const [p0, p1] = dragShape(kind, a, b, state.current.modifiers.shift, state.current.modifiers.alt);
    if (Math.abs(p1[0] - p0[0]) < 2 && Math.abs(p1[1] - p0[1]) < 2) return null;
    const { fillFromFg, ...style } = ui().shapeStyle;
    return { ...style, fill: style.fill === null ? null : fillFromFg ? ui().fg : style.fill, kind, a: p0, b: p1 };
  };

  /** Plaats (x, y, breedte) van het naamplaatje boven een tekengebied, in schermpunten. */
  const boardLabel = (b: GroupLayer): [number, number, number] => {
    const [w, h] = state.current.size;
    const [x, y] = docToScreen(doc.view, w, h, b.artboard!.x, b.artboard!.y);
    const g = overlay.current!.getContext('2d')!;
    g.font = LABEL_FONT;
    return [x, y - 20, g.measureText(b.name).width + 10];
  };

  const drawOverlay = () => {
    const st = state.current;
    const c = overlay.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    const [w, h] = st.size;
    g.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const v = doc.view;
    const s = doc.state;
    // documentrand
    const corners = [
      [0, 0],
      [s.width, 0],
      [s.width, s.height],
      [0, s.height],
    ].map(([x, y]) => docToScreen(v, w, h, x, y));
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.lineWidth = 1;
    g.beginPath();
    corners.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.stroke();
    // tekengebieden: kader en naam
    for (const b of boardsOf(s.layers)) {
      if (!b.visible) continue;
      const { x, y, w: bw, h: bh } = b.artboard!, on = s.activeLayerId === b.id;
      const q = [[x, y], [x + bw, y], [x + bw, y + bh], [x, y + bh]].map(([a, c]) => docToScreen(v, w, h, a, c));
      g.strokeStyle = on ? '#8aa4c8' : 'rgba(150,150,150,0.8)';
      g.beginPath();
      q.forEach(([a, c], i) => (i ? g.lineTo(a, c) : g.moveTo(a, c)));
      g.closePath();
      g.stroke();
      const [lx, ly, lw] = boardLabel(b);
      g.font = LABEL_FONT;
      g.fillStyle = 'rgba(30,30,30,0.75)';
      g.fillRect(lx, ly, lw, 17);
      g.fillStyle = on ? '#cfe0f7' : '#d0d0d0';
      g.fillText(b.name, lx + 5, ly + 12.5);
    }
    // raster: om de zoveel lijnen als ze te dicht op elkaar komen
    if (ui().showGrid) {
      let step = ui().gridSize;
      while (step * v.zoom < 6) step *= 5;
      g.lineWidth = 1;
      const rule = (n: number, end: (i: number) => [Pt, Pt]) => {
        for (let i = 1; i * step < n; i++) {
          const [a, b] = end(i * step).map(([x, y]) => docToScreen(v, w, h, x, y));
          g.strokeStyle = i % 5 ? 'rgba(128,128,128,0.35)' : 'rgba(128,128,128,0.7)';
          g.beginPath();
          g.moveTo(a[0], a[1]);
          g.lineTo(b[0], b[1]);
          g.stroke();
        }
      };
      rule(s.width, (x) => [[x, 0], [x, s.height]]);
      rule(s.height, (y) => [[0, y], [s.width, y]]);
    }
    // hulplijnen
    if (ui().showGuides) {
      g.strokeStyle = '#2bd4e6';
      g.lineWidth = 1;
      const line = (a: [number, number], b: [number, number]) => {
        g.beginPath();
        g.moveTo(a[0], a[1]);
        g.lineTo(b[0], b[1]);
        g.stroke();
      };
      for (const y of s.guides.h) line(docToScreen(v, w, h, -1e5, y), docToScreen(v, w, h, 1e5, y));
      for (const x of s.guides.v) line(docToScreen(v, w, h, x, -1e5), docToScreen(v, w, h, x, 1e5));
    }
    const d = st.drag;
    if (d?.kind === 'guide' && st.mouse) {
      g.strokeStyle = '#2bd4e6';
      g.setLineDash([4, 3]);
      const [mx, my] = screenToDoc(v, w, h, st.mouse[0], st.mouse[1]);
      if (d.guide!.axis === 'h') {
        const a = docToScreen(v, w, h, -1e5, my);
        const b = docToScreen(v, w, h, 1e5, my);
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      } else {
        const a = docToScreen(v, w, h, mx, -1e5);
        const b = docToScreen(v, w, h, mx, 1e5);
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      }
      g.setLineDash([]);
    }
    // vorm in wording
    if (st.drag?.kind === 'shape' && st.mouse) {
      const info = pendingShapeInfo(st.drag.docStart!, magnet(toDoc(st.mouse)));
      if (info) {
        const o = docToScreen(v, w, h, 0, 0), ex = docToScreen(v, w, h, 1, 0), ey = docToScreen(v, w, h, 0, 1);
        const path = shapePath(info, new DOMMatrix([ex[0] - o[0], ex[1] - o[1], ey[0] - o[0], ey[1] - o[1], o[0], o[1]]));
        const fill = info.fill ?? (info.kind === 'line' ? info.stroke : null);
        if (fill) {
          g.globalAlpha = 0.5;
          g.fillStyle = fill;
          g.fill(path, 'evenodd');
          g.globalAlpha = 1;
        }
        for (const [col, lw] of [['#000', 3], ['#fff', 1]] as const) {
          g.strokeStyle = col;
          g.lineWidth = lw;
          g.stroke(path);
        }
      }
    }
    // verloop in wording: lijn van begin naar eind
    if (st.drag?.kind === 'gradient' && st.mouse) {
      const a = st.drag.docStart!;
      const b = gradientEnd(a, toDoc(st.mouse), st.modifiers.shift);
      const [ax, ay] = docToScreen(v, w, h, a[0], a[1]);
      const [bx, by] = docToScreen(v, w, h, b[0], b[1]);
      for (const [col, lw] of [['#000', 3], ['#fff', 1]] as const) {
        g.strokeStyle = col;
        g.lineWidth = lw;
        g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
        g.beginPath(); g.arc(ax, ay, 3.5, 0, Math.PI * 2); g.stroke();
        g.beginPath(); g.arc(bx, by, 3.5, 0, Math.PI * 2); g.stroke();
      }
      g.lineWidth = 1;
    }
    // selectievorm in wording
    const shape = pendingShape();
    if (shape && shape.length > 1) {
      const pts = shape.map(([x, y]) => docToScreen(v, w, h, x, y));
      const open = !!st.poly || !!st.mag || st.drag?.kind === 'lasso';
      g.lineWidth = 1;
      for (const [col, off] of [['#000', 0], ['#fff', 4]] as const) {
        g.strokeStyle = col;
        g.setLineDash([4, 4]);
        g.lineDashOffset = off;
        g.beginPath();
        pts.forEach(([x, y], i) => (i ? g.lineTo(x + 0.5, y + 0.5) : g.moveTo(x + 0.5, y + 0.5)));
        if (!open) g.closePath();
        g.stroke();
      }
      g.setLineDash([]);
      if (st.poly) {
        const [fx, fy] = docToScreen(v, w, h, st.poly.points[0][0], st.poly.points[0][1]);
        g.strokeStyle = '#fff';
        g.strokeRect(fx - 3.5, fy - 3.5, 7, 7);
      }
      if (st.mag) {
        // vaste punten als kleine vierkantjes
        for (const [i, a] of st.mag.anchors.entries()) {
          const [ax, ay] = docToScreen(v, w, h, a.p[0], a.p[1]);
          g.fillStyle = i === 0 ? '#fff' : 'rgba(255,255,255,0.85)';
          g.strokeStyle = '#000';
          g.fillRect(ax - 2.5, ay - 2.5, 5, 5);
          g.strokeRect(ax - 2.5, ay - 2.5, 5, 5);
        }
      }
    }
    // vaste meetpunten en de meetlat
    s.samplers?.forEach((q, i) => {
      const [x, y] = docToScreen(v, w, h, q.x, q.y).map((n) => Math.round(n) + 0.5);
      for (const [col, lw] of [['rgba(0,0,0,0.7)', 3], ['#fff', 1]] as const) {
        g.strokeStyle = col;
        g.lineWidth = lw;
        g.beginPath();
        g.arc(x, y, 6, 0, Math.PI * 2);
        g.moveTo(x - 10, y); g.lineTo(x - 3, y); g.moveTo(x + 3, y); g.lineTo(x + 10, y);
        g.moveTo(x, y - 10); g.lineTo(x, y - 3); g.moveTo(x, y + 3); g.lineTo(x, y + 10);
        g.stroke();
      }
      g.font = LABEL_FONT;
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(0,0,0,0.7)';
      g.strokeText(String(i + 1), x + 8, y + 16);
      g.fillStyle = '#fff';
      g.fillText(String(i + 1), x + 8, y + 16);
      g.lineWidth = 1;
    });
    const ms = ui().measure;
    if (ms && ms.docId === doc.id && ui().tool === 'measure') {
      const a = docToScreen(v, w, h, ms.a[0], ms.a[1]), b = docToScreen(v, w, h, ms.b[0], ms.b[1]);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (-(b[1] - a[1]) / len) * 6, ny = ((b[0] - a[0]) / len) * 6;
      for (const [col, lw] of [['rgba(0,0,0,0.7)', 3], ['#fff', 1]] as const) {
        g.strokeStyle = col;
        g.lineWidth = lw;
        g.beginPath();
        g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]);
        for (const q of [a, b]) { g.moveTo(q[0] - nx, q[1] - ny); g.lineTo(q[0] + nx, q[1] + ny); }
        g.stroke();
      }
      g.lineWidth = 1;
    }
    // actief pad: met punten en handgrepen als de pen gekozen is
    const t = ui().tool;
    if (isPenToolId(t)) pen.draw(g, (q) => docToScreen(v, w, h, q[0], q[1]), st.mouse && !st.space ? st.mouse : null, t === 'pen');
    else if (doc.activePath) pen.drawLine(g, (q) => docToScreen(v, w, h, q[0], q[1]));
    // penseelcursor
    // assen van het gespiegeld schilderen
    const sym = SYMMETRY_TOOLS.includes(t) ? symmetryFor(doc) : null;
    if (sym) {
      const [cx, cy] = docToScreen(v, w, h, sym.cx, sym.cy);
      const far = w + h;
      for (const [col, lw] of [['rgba(0,0,0,0.55)', 3], ['rgba(120,190,255,0.95)', 1]] as const) {
        g.strokeStyle = col;
        g.lineWidth = lw;
        g.beginPath();
        for (const a of symmetryAxes(sym)) {
          const dx = Math.cos(a.angle + v.rotation) * far, dy = Math.sin(a.angle + v.rotation) * far;
          g.moveTo(a.half ? cx : cx - dx, a.half ? cy : cy - dy);
          g.lineTo(cx + dx, cy + dy);
        }
        g.moveTo(cx + 5, cy);
        g.arc(cx, cy, 5, 0, Math.PI * 2);
        g.stroke();
      }
      g.lineWidth = 1;
    }
    // bronpunt van kloonstempel/retoucheerpenseel: een kruisje
    const stampTool = t === 'clone' || t === 'heal';
    const plane = stampTool && ui().clone.perspective && ui().clonePlane?.docId === doc.id ? ui().clonePlane!.quad : null;
    if (plane?.length) {
      const q = plane.map((p) => docToScreen(v, w, h, p[0], p[1]));
      if (q.length < 4 && st.mouse) q.push([st.mouse[0], st.mouse[1]]);
      for (const [col, lw] of [['rgba(0,0,0,0.6)', 3], ['rgba(120,190,255,0.95)', 1]] as const) {
        g.strokeStyle = col;
        g.lineWidth = lw;
        g.beginPath();
        q.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.closePath();
        const H = plane.length === 4 ? squareToQuad(plane) : null;
        // raster in het vlak, zodat je ziet of het perspectief klopt
        if (H) for (let i = 1; i < 6; i++) for (const [a, b] of [[[i / 6, 0], [i / 6, 1]], [[0, i / 6], [1, i / 6]]] as [Pt, Pt][]) {
          const A = applyH(H, a), B = applyH(H, b);
          g.moveTo(...docToScreen(v, w, h, A[0], A[1]));
          g.lineTo(...docToScreen(v, w, h, B[0], B[1]));
        }
        g.globalAlpha = lw === 3 ? 0.35 : 0.8;
        g.stroke();
        g.globalAlpha = 1;
      }
      g.lineWidth = 1;
      for (const [x, y] of plane.map((p) => docToScreen(v, w, h, p[0], p[1]))) {
        g.fillStyle = '#fff';
        g.strokeStyle = '#1b6fc2';
        g.fillRect(x - 4, y - 4, 8, 8);
        g.strokeRect(x - 4.5, y - 4.5, 9, 9);
      }
    }
    const cs = ui().cloneSlots[ui().cloneSlot];
    if (stampTool && cs.docId === doc.id && !st.space) {
      let src: [number, number] | null = null;
      const anchor = st.drag?.kind === 'paint' ? st.cloneAnchor : ui().clone.aligned ? cs.anchor : null;
      if (anchor && st.mouse) {
        const m = cloneMatrix({ src: cs.point, dst: anchor, scale: cs.scale, angle: cs.angle, flipX: cs.flipX, flipY: cs.flipY, quad: plane?.length === 4 ? plane : null });
        src = m && applyH(m, toDoc(st.mouse));
      } else if (!anchor) src = cs.point;
      // de bron alvast in het penseel tonen, zodat je lijnen kunt laten aansluiten
      if (ui().clone.overlay && st.mouse && !plane && st.drag?.kind !== 'paint' && gpuCanvas.current) {
        const at = toDoc(st.mouse);
        const m = cloneMatrix({ src: cs.point, dst: anchor ?? at, scale: cs.scale, angle: cs.angle, flipX: cs.flipX, flipY: cs.flipY, quad: null });
        const I = m && invertH(m);
        if (I) {
          // scherm (bron) naar scherm (doel), uit drie punten
          const to = (x: number, y: number) => docToScreen(v, w, h, ...(applyH(I, toDoc([x, y])) as [number, number]));
          const o = to(0, 0), ex = to(1, 0), ey = to(0, 1);
          g.save();
          g.beginPath();
          g.arc(st.mouse[0], st.mouse[1], Math.max(2, (brushSize / 2) * v.zoom), 0, Math.PI * 2);
          g.clip();
          g.transform(ex[0] - o[0], ex[1] - o[1], ey[0] - o[0], ey[1] - o[1], o[0], o[1]);
          g.drawImage(gpuCanvas.current, 0, 0, w, h);
          g.restore();
        }
      }
      if (src) {
        const [sx, sy] = docToScreen(v, w, h, src[0], src[1]);
        const r = Math.max(4, ((brushSize / 2) * v.zoom) / (plane ? 1 : cs.scale));
        for (const [col, lw] of [['rgba(0,0,0,0.7)', 3], ['rgba(255,255,255,0.9)', 1]] as const) {
          g.strokeStyle = col;
          g.lineWidth = lw;
          g.beginPath();
          g.arc(sx, sy, r, 0, Math.PI * 2);
          g.moveTo(sx - 6, sy); g.lineTo(sx + 6, sy);
          g.moveTo(sx, sy - 6); g.lineTo(sx, sy + 6);
          g.stroke();
        }
        g.lineWidth = 1;
      }
    }
    if (st.drag?.kind === 'patch' && st.mouse) {
      const a = st.drag.docStart!;
      const m = toDoc(st.mouse);
      const ox = m[0] - a[0], oy = m[1] - a[1];
      const ps = st.patchShape && st.patchShape.sel === doc.state.selection ? st.patchShape.poly : null;
      const b = st.drag.bounds;
      const outline: Pt[] | null = ps ?? (b ? [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]] : null);
      if (outline) {
        const pts = outline.map(([x, y]) => docToScreen(v, w, h, x + ox, y + oy));
        for (const [col, off] of [['#000', 0], ['#fff', 4]] as const) {
          g.strokeStyle = col;
          g.setLineDash([4, 4]);
          g.lineDashOffset = off;
          g.beginPath();
          pts.forEach(([x, y], i) => (i ? g.lineTo(x + 0.5, y + 0.5) : g.moveTo(x + 0.5, y + 0.5)));
          g.closePath();
          g.stroke();
        }
        g.setLineDash([]);
      }
    }
    if (st.drag?.kind === 'quick' && st.drag.points && st.drag.points.length > 1) {
      g.strokeStyle = st.drag.mode === 'subtract' ? 'rgba(255,90,90,0.35)' : 'rgba(80,160,255,0.35)';
      g.lineWidth = Math.max(1, brushSize * v.zoom);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      st.drag.points.forEach(([x, y], i) => {
        const [sx, sy] = docToScreen(v, w, h, x, y);
        if (i) g.lineTo(sx, sy);
        else g.moveTo(sx, sy);
      });
      g.stroke();
      g.lineWidth = 1;
      g.lineCap = 'butt';
    }
    if ((isBrushTool(t) || t === 'quicksel') && st.mouse && !st.space && !ui().pickHandler) {
      const r = (brushSize / 2) * v.zoom;
      const bs = tipTool(t) ? ui()[BRUSH_KEY[t]] : null;
      const round = bs?.dyn?.roundness ?? 1;
      const turn = v.rotation - ((bs?.dyn?.angle ?? 0) * Math.PI) / 180;
      const line = bs?.tip && r > 5 ? tipOutline(bs.tip) : null;
      for (const [col, inset] of [['rgba(0,0,0,0.7)', 0], ['rgba(255,255,255,0.8)', 1]] as const) {
        g.strokeStyle = col;
        g.beginPath();
        if (line) {
          const c = Math.cos(turn), s = Math.sin(turn), k = r - inset;
          for (let i = 0; i < line.length; i += 4) {
            const x0 = line[i] * k, y0 = line[i + 1] * k * round, x1 = line[i + 2] * k, y1 = line[i + 3] * k * round;
            g.moveTo(st.mouse[0] + x0 * c - y0 * s, st.mouse[1] + x0 * s + y0 * c);
            g.lineTo(st.mouse[0] + x1 * c - y1 * s, st.mouse[1] + x1 * s + y1 * c);
          }
        } else g.ellipse(st.mouse[0], st.mouse[1], Math.max(r - inset, inset ? 0.5 : 1.5), Math.max(r * round - inset, inset ? 0.5 : 1.5), turn, 0, Math.PI * 2);
        g.stroke();
      }
    }
    if (st.drag?.kind === 'brushsize' && st.mouse) {
      const b = ui()[BRUSH_KEY[t as keyof typeof BRUSH_KEY]], text = `${b.size} px, hardheid ${Math.round(b.hardness * 100)} %`;
      g.font = LABEL_FONT;
      g.beginPath();
      g.strokeStyle = 'rgba(255,255,255,0.8)';
      g.arc(st.mouse[0], st.mouse[1], (b.size / 2) * v.zoom * b.hardness, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = 'rgba(0,0,0,0.75)';
      g.fillRect(st.mouse[0] + 12, st.mouse[1] + 12, g.measureText(text).width + 12, 20);
      g.fillStyle = '#fff';
      g.fillText(text, st.mouse[0] + 18, st.mouse[1] + 26);
    }
    const xf = activeTransform();
    if (xf && xf.doc === doc) xf.draw(g, (q) => docToScreen(v, w, h, q[0], q[1]));
    // waarop nu vastgeklikt is
    const at = xf && st.drag?.kind === 'xform' ? xf.snapped : st.drag?.kind === 'marquee' || st.drag?.kind === 'shape' ? st.snapLine : null;
    if (at && (at.x !== null || at.y !== null)) {
      g.strokeStyle = '#ff4fd8';
      g.lineWidth = 1;
      for (const [a, b] of [at.x !== null && [[at.x, 0], [at.x, s.height]], at.y !== null && [[0, at.y], [s.width, at.y]]].filter(Boolean) as [Pt, Pt][]) {
        const [p, q] = [docToScreen(v, w, h, a[0], a[1]), docToScreen(v, w, h, b[0], b[1])];
        g.beginPath();
        g.moveTo(p[0], p[1]);
        g.lineTo(q[0], q[1]);
        g.stroke();
      }
    }
    if (ui().showRulers) drawRulers(g, w, h);
  };

  const drawRulers = (g: CanvasRenderingContext2D, w: number, h: number) => {
    const v = doc.view;
    g.fillStyle = '#2b2b2b';
    g.fillRect(0, 0, w, RULER);
    g.fillRect(0, 0, RULER, h);
    g.strokeStyle = '#555';
    g.beginPath();
    g.moveTo(0, RULER + 0.5); g.lineTo(w, RULER + 0.5);
    g.moveTo(RULER + 0.5, 0); g.lineTo(RULER + 0.5, h);
    g.stroke();
    g.font = '10px system-ui, sans-serif';
    g.fillStyle = '#aaa';
    g.strokeStyle = '#777';
    const unit = ui().rulerUnit, ppi = doc.state.ppi ?? 300;
    const steps = [...(unit === 'px' ? [] : [0.1, 0.2, 0.5]), 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
    const axis = (horizontal: boolean) => {
      const len = horizontal ? w : h;
      const coord = (p: number) => {
        const d = horizontal ? screenToDoc(v, w, h, p, h / 2) : screenToDoc(v, w, h, w / 2, p);
        return (horizontal ? d[0] : d[1]) / pxPer(unit, ppi, horizontal ? doc.state.width : doc.state.height);
      };
      const a = coord(RULER);
      const b = coord(len);
      const perPx = (b - a) / (len - RULER);
      if (Math.abs(perPx) < 1e-9) return;
      const step = steps.find((s) => s / Math.abs(perPx) >= 60) ?? 20000;
      const minor = step / 5;
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      for (let val = Math.ceil(lo / minor) * minor; val <= hi; val += minor) {
        const p = RULER + (val - a) / perPx;
        const major = Math.abs(val / step - Math.round(val / step)) < 1e-6;
        const tick = major ? RULER : 5;
        g.beginPath();
        if (horizontal) { g.moveTo(p + 0.5, RULER); g.lineTo(p + 0.5, RULER - tick); }
        else { g.moveTo(RULER, p + 0.5); g.lineTo(RULER - tick, p + 0.5); }
        g.stroke();
        if (major) {
          const label = String(Number(val.toFixed(1))).replace('.', ',');
          if (horizontal) g.fillText(label, p + 3, 10);
          else {
            g.save();
            g.translate(10, p + 3);
            g.rotate(-Math.PI / 2);
            g.fillText(label, -g.measureText(label).width, 0);
            g.restore();
          }
        }
      }
      const m = state.current.mouse;
      if (m) {
        g.strokeStyle = '#2bd4e6';
        g.beginPath();
        if (horizontal) { g.moveTo(m[0] + 0.5, 0); g.lineTo(m[0] + 0.5, RULER); }
        else { g.moveTo(0, m[1] + 0.5); g.lineTo(RULER, m[1] + 0.5); }
        g.stroke();
        g.strokeStyle = '#777';
      }
    };
    axis(true);
    axis(false);
    g.fillStyle = '#2b2b2b';
    g.fillRect(0, 0, RULER, RULER);
    g.fillStyle = '#8a8a8a';
    g.font = '9px system-ui, sans-serif';
    g.fillText(UNIT_NAMES[unit][2], 3, 12);
  };

  // ---------- opzet ----------
  useEffect(() => {
    const st = state.current;
    const c = gpuCanvas.current!;
    if (!TEST_READBACK) {
      const ctx = c.getContext('webgpu')!;
      try {
        ctx.configure({ device: gpu.device, format: 'rgba16float', colorSpace: 'display-p3', toneMapping: { mode: 'standard' }, alphaMode: 'opaque' });
      } catch {
        ctx.configure({ device: gpu.device, format: navigator.gpu.getPreferredCanvasFormat(), colorSpace: 'display-p3', alphaMode: 'opaque' });
      }
      st.ctx = ctx;
    }
    const host = hostRef.current!;
    const ro = new ResizeObserver(() => {
      const dpr = window.devicePixelRatio || 1;
      const w = host.clientWidth;
      const h = host.clientHeight;
      st.size = [w, h];
      st.dpr = dpr;
      for (const cv of [c, overlay.current!]) {
        cv.width = Math.max(1, Math.round(w * dpr));
        cv.height = Math.max(1, Math.round(h * dpr));
      }
      if (!doc.viewInitialized) doc.fit(w, h);
      request();
    });
    // na bijsnijden (en ongedaan maken) past het document opnieuw in beeld
    let dims = `${doc.state.width}x${doc.state.height}`;
    const offDims = doc.subscribe(() => {
      const now = `${doc.state.width}x${doc.state.height}`;
      if (now === dims) return;
      dims = now;
      doc.fit(st.size[0], st.size[1]);
    });
    ro.observe(host);
    return () => {
      ro.disconnect();
      offDims();
      cancelAnimationFrame(st.raf);
      st.raf = 0;
      st.offscreen?.destroy();
      st.offscreen = null;
      if (doc.painting) doc.endStroke();
    };
  }, [doc]);

  const symmetry = useUi((s) => s.symmetry);
  const brushDyn = useUi((s) => (isBrushTool(s.tool) ? s[BRUSH_KEY[s.tool]] : null));
  useEffect(request, [rulerUnit, split, edges, symmetry, brushDyn, rev, doc, showRulers, showGuides, grid, brushSize, tool, cloneSrc, cloneAt, clonePlane, cloneOpts, clipWarn, xform, proofKey, measured]);

  // ---------- invoer ----------
  const local = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = hostRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const toDoc = (p: [number, number]) => screenToDoc(doc.view, state.current.size[0], state.current.size[1], p[0], p[1]);

  const guideAt = (p: [number, number]): { axis: 'h' | 'v'; index: number } | null => {
    if (!ui().showGuides || ui().lockGuides) return null;
    const [w, h] = state.current.size;
    const s = doc.state;
    for (let i = 0; i < s.guides.h.length; i++) {
      const a = docToScreen(doc.view, w, h, 0, s.guides.h[i]);
      const b = docToScreen(doc.view, w, h, 1, s.guides.h[i]);
      if (distToLine(p, a, b) < 4) return { axis: 'h', index: i };
    }
    for (let i = 0; i < s.guides.v.length; i++) {
      const a = docToScreen(doc.view, w, h, s.guides.v[i], 0);
      const b = docToScreen(doc.view, w, h, s.guides.v[i], 1);
      if (distToLine(p, a, b) < 4) return { axis: 'v', index: i };
    }
    return null;
  };

  const sampleColor = async (p: [number, number]) => {
    const [x, y] = toDoc(p);
    const s = doc.state;
    if (x < 0 || y < 0 || x >= s.width || y >= s.height) return;
    const c = await doc.compositor.samplePixel(doc.program, x, y, ui().sampleSize);
    const srgb = convertColor([c[0], c[1], c[2]], s.space, 'srgb');
    setUi({ fg: rgbToHex(srgb) });
  };

  const onPointerDown = async (e: React.PointerEvent) => {
    const st = state.current;
    st.down = true;
    st.upAt = null;
    const p = local(e);
    (e.target as Element).setPointerCapture(e.pointerId);
    const rulers = ui().showRulers;
    // nieuwe hulplijn vanuit een liniaal
    if (rulers && e.button === 0 && (p[1] < RULER || p[0] < RULER) && !(p[0] < RULER && p[1] < RULER)) {
      if (ui().lockGuides) return;
      st.drag = { kind: 'guide', startX: p[0], startY: p[1], view: doc.view, guide: { axis: p[1] < RULER ? 'h' : 'v', index: -1, fromRuler: true } };
      return;
    }
    const t = ui().tool;
    const panning = e.button === 1 || st.space || (e.button === 0 && t === 'hand');
    if (panning) {
      st.drag = { kind: 'pan', startX: p[0], startY: p[1], view: doc.view };
      return;
    }
    // rechts: Alt+slepen = penseelgrootte en hardheid, anders het menu bij het loslaten
    if (e.button === 2) {
      const bt = ui().tool;
      if (e.altKey && isBrushTool(bt)) st.drag = { kind: 'brushsize', startX: p[0], startY: p[1], view: doc.view, brush0: { ...ui()[BRUSH_KEY[bt]] } };
      else st.menuAt = [e.clientX, e.clientY];
      return;
    }
    if (e.button !== 0) return;
    // vrije transformatie loopt: alle klikken gaan naar het kader
    const xf = activeTransform();
    if (xf && xf.doc === doc) {
      const [w, h] = st.size;
      const hd = xf.hit(p, (q) => docToScreen(doc.view, w, h, q[0], q[1]), toDoc);
      if (hd) {
        st.snapTo = snapTargets(doc, xf.src.selectionOnly ? [] : (xf.src.many ?? [xf.src.layerId]));
        xf.down(hd, toDoc(p));
        st.drag = { kind: 'xform', startX: p[0], startY: p[1], view: doc.view };
      }
      return;
    }
    // een venster (zoals Kleurbereik) wil een kleur uit de foto kiezen
    const pick = ui().pickHandler;
    if (pick) {
      const dp = toDoc(p);
      const pull = pick(dp[0], dp[1], { shiftKey: e.shiftKey, altKey: e.altKey });
      if (pull) st.drag = { kind: 'pull', startX: p[0], startY: p[1], view: doc.view, pull };
      return;
    }
    if (t === 'move') {
      // klik op de naam van een tekengebied kiest het; slepen verplaatst het dan met alles erin
      const board = boardsOf(doc.state.layers).find((b) => {
        const [x, y, lw] = boardLabel(b);
        return b.visible && p[0] >= x && p[0] <= x + lw && p[1] >= y && p[1] <= y + 17;
      });
      if (board && doc.state.activeLayerId !== board.id) doc.setUiState({ activeLayerId: board.id, selectedIds: undefined, editMask: false });
      // Ctrl+klik (of 'Laag kiezen' in de optiebalk): de laag onder de muis; met Shift erbij
      if (!board && e.ctrlKey !== ui().autoSelect) {
        const at = toDoc(p), add = e.shiftKey, chosen = doc.selectedLayerIds();
        const [id] = await layersAt(doc, at[0], at[1], 1);
        if (!id) return;
        if (add) {
          const ids = chosen.includes(id) ? chosen.filter((x) => x !== id) : [id, ...chosen];
          if (ids.length) doc.setUiState({ activeLayerId: ids[0], selectedIds: ids.slice(1), editMask: false });
          return;
        }
        if (!chosen.includes(id)) doc.setUiState({ activeLayerId: id, selectedIds: undefined, editMask: false });
        if (!st.down) return;
      }
      // Alt+slepen: een kopie verplaatsen, het origineel blijft staan
      const copyAt = e.altKey && doc.activeLayer ? doc.history.index + 1 : -1;
      if (copyAt >= 0) await doc.duplicateSelected();
      st.copyAt = copyAt;
      const c = await startTransform(doc, false, 'Verplaatsen');
      if (!c) return;
      st.snapTo = snapTargets(doc, c.src.many ?? [c.src.layerId]);
      st.drag = { kind: 'xform', startX: p[0], startY: p[1], view: doc.view, moveTool: true };
      c.down({ kind: 'move' }, toDoc(p));
      // een snelle sleep kan al voorbij zijn: dan telt waar de muis is losgelaten
      const at = st.upAt ?? st.mouse;
      if (at) c.move(toDoc(at), { shift: e.shiftKey, alt: false, ctrl: false, snap: st.snapTo && { to: st.snapTo, tol: 7 / doc.view.zoom } });
      if (!st.down) {
        st.drag = null;
        c.up();
        await commitTransform();
        joinCopy();
      }
      request();
      return;
    }
    if (t === 'text' || t === 'vtext') {
      st.down = false;
      if (ui().textEdit) {
        await commitTextEdit();
        return;
      }
      const dp = toDoc(p);
      const hit = textLayerAt(doc, dp[0], dp[1]);
      if (hit && hit.text) {
        doc.setUiState({ activeLayerId: hit.id, editMask: false });
        beginTextEdit(doc, hit.id, { ...hit.text });
      } else if (dp[0] >= 0 && dp[1] >= 0 && dp[0] <= doc.state.width && dp[1] <= doc.state.height) {
        if (newTextOnPath(doc, dp[0], dp[1], 8 / doc.view.zoom)) return;
        // klikken = losse tekst, slepen = tekstvak met terugloop
        if (t === 'vtext') newTextAt(doc, dp[0], dp[1], true);
        else st.drag = { kind: 'textbox', startX: p[0], startY: p[1], view: doc.view, docStart: dp };
      }
      return;
    }
    if (SHAPE_TOOLS[t]) {
      st.modifiers = { shift: e.shiftKey, alt: e.altKey };
      st.snapTo = snapTargets(doc);
      st.drag = { kind: 'shape', startX: p[0], startY: p[1], view: doc.view, docStart: magnet(toDoc(p)) };
      request();
      return;
    }
    const g = guideAt(p);
    if (g && (e.ctrlKey || t === 'zoom' || t === 'rotate' || t === 'eyedropper')) {
      st.drag = { kind: 'guide', startX: p[0], startY: p[1], view: doc.view, guide: { ...g, fromRuler: false } };
      return;
    }
    if (t === 'rotate') {
      st.drag = { kind: 'rotate', startX: p[0], startY: p[1], view: doc.view };
      return;
    }
    if (t === 'zoom') {
      st.drag = { kind: 'zoom', startX: p[0], startY: p[1], view: doc.view };
      return;
    }
    if (t === 'measure') {
      const m = ui().measure, [w, h] = st.size, at = toDoc(p);
      const hit = m?.docId === doc.id ? (['b', 'a'] as const).find((k) => { const q = docToScreen(doc.view, w, h, m[k][0], m[k][1]); return Math.hypot(q[0] - p[0], q[1] - p[1]) < 9; }) : undefined;
      if (!hit) setUi({ measure: { docId: doc.id, a: at, b: at } });
      st.drag = { kind: 'measure', startX: p[0], startY: p[1], view: doc.view, end: hit ?? 'b' };
      request();
      return;
    }
    if (t === 'note') {
      if (ui().noteOpen) return setUi({ noteOpen: null });
      const [x, y] = toDoc(p), id = addNote(doc, x, y, ui().noteColor);
      if (id) setUi({ noteOpen: id });
      return;
    }
    if (t === 'eyedropper' && e.shiftKey) {
      addSampler(doc, Math.floor(toDoc(p)[0]) + 0.5, Math.floor(toDoc(p)[1]) + 0.5);
      return;
    }
    if (t === 'eyedropper' || ((t === 'brush' || t === 'eraser') && e.altKey)) {
      sampleColor(p);
      return;
    }
    if (isPenToolId(t)) {
      pen.down(toDoc(p), 6 / doc.view.zoom, { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey }, t);
      st.drag = { kind: 'pen', startX: p[0], startY: p[1], view: doc.view };
      request();
      return;
    }
    if (SELECTION_TOOLS.includes(t)) {
      const base = ui().select.mode;
      const mode: SelectMode = e.shiftKey && e.altKey ? 'intersect' : e.shiftKey ? 'add' : e.altKey ? 'subtract' : base;
      const dp = toDoc(p);
      st.modifiers = { shift: false, alt: false };
      if (t === 'objsel') {
        void objectClick(doc, [dp[0], dp[1]], e.altKey, e.shiftKey);
        return;
      }
      if (t === 'wand') {
        recordWand(doc, dp[0], dp[1], ui().wand, mode);
        runTask('Toverstaf', (pr, signal) => magicWand(doc, dp[0], dp[1], ui().wand, mode, pr, signal));
        return;
      }
      if (t === 'quicksel') {
        // na de eerste streek voegt elke streek toe; Alt trekt af
        const qmode: SelectMode = e.altKey ? 'subtract' : e.shiftKey ? 'add' : base !== 'replace' ? base : doc.state.selection ? 'add' : 'replace';
        st.drag = { kind: 'quick', startX: p[0], startY: p[1], view: doc.view, mode: qmode, points: [dp] };
        request();
        return;
      }
      if (t === 'maglasso') {
        if (!st.mag) {
          const m = new MagneticLasso(doc, mode, { ...ui().magnetic }, request);
          st.mag = m;
          const ok = await runTask('Magnetische lasso voorbereiden', (pr, signal) => prepareImage(doc, pr, signal));
          if (ok === null || st.mag !== m) {
            if (st.mag === m) st.mag = null;
            return request();
          }
          await m.start(dp);
        } else {
          const first = st.mag.anchors[0]?.p;
          const fs = first ? docToScreen(doc.view, st.size[0], st.size[1], first[0], first[1]) : null;
          if (e.detail >= 2 || (fs && st.mag.anchors.length >= 2 && Math.hypot(fs[0] - p[0], fs[1] - p[1]) < 7)) void finishMag();
          else void st.mag.fasten(dp);
        }
        request();
        return;
      }
      if (t === 'polylasso') {
        if (!st.poly) st.poly = { points: [dp], mode };
        else {
          const first = st.poly.points[0];
          const fs = docToScreen(doc.view, st.size[0], st.size[1], first[0], first[1]);
          if (e.detail >= 2 || (st.poly.points.length >= 3 && Math.hypot(fs[0] - p[0], fs[1] - p[1]) < 7)) finishPoly();
          else st.poly.points.push(dp);
        }
        request();
        return;
      }
      st.snapTo = t === 'lasso' ? null : snapTargets(doc);
      const drag: Drag = { kind: t === 'lasso' ? 'lasso' : 'marquee', startX: p[0], startY: p[1], view: doc.view, mode, docStart: t === 'lasso' ? dp : magnet(dp), points: [dp], moved: ui().marquee.mode === 'size' && (t === 'marquee' || t === 'ellipse'), startShift: e.shiftKey, startAlt: e.altKey };
      st.drag = drag;
      if (mode === 'replace' && doc.state.selection && dp[0] >= 0 && dp[1] >= 0 && dp[0] < doc.state.width && dp[1] < doc.state.height) {
        // in de selectie slepen verplaatst de selectie zelf (zonder pixels)
        drag.probe = doc.compositor
          .samplePixel(compile(doc.state, { selectionView: true }), dp[0], dp[1])
          .then((v) => {
            if (v[0] > 0.5) {
              drag.kind = 'selmove';
              drag.docStart = dp;
            }
          })
          .catch((err) => console.error(err))
          .finally(() => {
            drag.probe = null;
            request();
          });
      }
      return;
    }
    if (t === 'redeye' || t === 'patch' || t === 'camove') {
      const why = doc.canPaint();
      if (why) return toast(why, 'warning');
      if (doc.state.quickMask) return toast(QUICK_MSG, 'warning');
      if (doc.state.editMask) return toast(`${TOOL_BY_ID[t].nl} werkt op de pixels van een laag, niet op een masker. Klik op de laagminiatuur.`, 'warning');
      const dp = toDoc(p);
      if (t === 'redeye') {
        const r = ui().redEye;
        runTask('Rode ogen', async (_pr, signal) => {
          if (!(await redEye(doc, dp[0], dp[1], r.pupil, r.darken, signal))) toast('Hier is geen rode pupil gevonden. Klik midden op het rode oog.', 'warning');
        });
        return;
      }
      // in de selectie klikken = verslepen; erbuiten = een nieuwe selectie tekenen (zoals de lasso)
      const sel = doc.state.selection;
      let inside = false;
      if (sel && !e.shiftKey && !e.altKey) {
        const v = await doc.compositor.samplePixel(compile(doc.state, { selectionView: true }), dp[0], dp[1]);
        inside = v[0] > 0.5;
        if (!st.down) return;
      }
      if (inside) {
        const drag: Drag = { kind: 'patch', startX: p[0], startY: p[1], view: doc.view, docStart: dp };
        st.drag = drag;
        if (!(st.patchShape && st.patchShape.sel === sel)) {
          selectionBounds(doc, sel!).then((b) => {
            if (b) drag.bounds = b;
            request();
          });
        }
        request();
        return;
      }
      const mode: SelectMode = e.shiftKey && e.altKey ? 'intersect' : e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'replace';
      st.drag = { kind: 'lasso', startX: p[0], startY: p[1], view: doc.view, mode, docStart: dp, points: [dp], moved: false, patchTool: true };
      return;
    }
    if (t === 'magiceraser') {
      const why = doc.canPaint(true);
      if (why) return toast(why, 'warning');
      if (doc.state.quickMask) return toast(QUICK_MSG, 'warning');
      if (doc.state.editMask) return toast('De tovergum werkt op de pixels van een laag, niet op een masker.', 'warning');
      const dp = toDoc(p);
      const m = ui().magicEraser;
      runTask('Tovergum', (pr, signal) => magicErase(doc, dp[0], dp[1], m, pr, signal));
      return;
    }
    if (t === 'gradient' || t === 'bucket') {
      const why = doc.canPaint();
      if (why) {
        toast(why, 'warning');
        return;
      }
      const dp = toDoc(p);
      if (t === 'bucket') {
        const b = ui().bucket;
        runTask('Emmer', (pr, signal) => bucketFill(doc, dp[0], dp[1], b, b.fill === 'pattern' ? { pattern: b.pattern, scale: 1 } : { color: fgWorking() }, b.opacity, b.blend, pr, signal));
        return;
      }
      st.modifiers = { shift: e.shiftKey, alt: false };
      st.drag = { kind: 'gradient', startX: p[0], startY: p[1], view: doc.view, docStart: dp };
      return;
    }
    if ((t === 'clone' || t === 'heal') && ui().clone.perspective) {
      // vlak voor klonen in perspectief: vier hoeken klikken, of een hoek verslepen
      const cp = ui().clonePlane?.docId === doc.id ? ui().clonePlane! : { docId: doc.id, quad: [] };
      const at = cp.quad.findIndex((q) => { const [x, y] = docToScreen(doc.view, st.size[0], st.size[1], q[0], q[1]); return Math.hypot(x - p[0], y - p[1]) < 9; });
      if (cp.quad.length === 4 && at >= 0) {
        st.drag = { kind: 'plane', startX: p[0], startY: p[1], view: doc.view, corner: at };
        return;
      }
      if (cp.quad.length < 4) {
        const quad = [...cp.quad, toDoc(p)] as [number, number][];
        if (quad.length === 4 && !convex(quad)) return toast('Deze vier hoeken vormen geen vlak. Klik ze in volgorde rond het vlak aan.', 'warning');
        setUi({ clonePlane: { docId: doc.id, quad } });
        if (quad.length === 4) toast('Het vlak staat klaar. Kies met Alt+klik een bron in het vlak en schilder.', 'info');
        return;
      }
    }
    if ((t === 'clone' || t === 'heal') && e.altKey) {
      // Alt+klik: bron kiezen
      setCloneSlot({ docId: doc.id, point: toDoc(p), anchor: null });
      request();
      return;
    }
    if (isBrushTool(t)) {
      const why = doc.canPaint(t === 'eraser' || t === 'bgeraser');
      if (why) {
        toast(why, 'warning');
        return;
      }
      const retouch = t === 'clone' || t === 'heal' || t === 'spot' || t === 'dodge' || t === 'burn' || t === 'sponge' || t === 'colorreplace' || t === 'bgeraser' || t === 'blur' || t === 'sharpen' || t === 'smudge' || t === 'histbrush' || t === 'mixer' || t === 'patternstamp' || t === 'remove';
      if (retouch && doc.state.quickMask) return toast(QUICK_MSG, 'warning');
      if (retouch && doc.state.editMask) {
        toast(`${TOOL_BY_ID[t].nl} werkt op de pixels van een laag, niet op een masker. Klik op de laagminiatuur.`, 'warning');
        return;
      }
      let settings = ui()[BRUSH_KEY[t]];
      const dp = toDoc(p);
      let extra: Parameters<DocSession['beginStroke']>[3] = {};
      let replay: [number, number][] = [];
      if (t === 'clone' || t === 'heal') {
        const cs = ui().cloneSlots[ui().cloneSlot];
        if (!cs.docId || !ui().docs.some((x) => x.id === cs.docId)) {
          toast('Kies eerst de bron: Alt+klik op de plek die je wilt kopiëren.', 'warning');
          return;
        }
        const c = ui().clone;
        const anchor: [number, number] = c.aligned && cs.anchor ? cs.anchor : [dp[0], dp[1]];
        if (c.aligned && !cs.anchor) setCloneSlot({ anchor });
        st.cloneAnchor = anchor;
        const quad = c.perspective ? ui().clonePlane!.quad : null;
        if (quad && cs.docId !== doc.id) return toast('Klonen in perspectief kan alleen binnen dezelfde foto.', 'warning');
        extra = { clone: { src: cs.point, dst: anchor, scale: cs.scale, angle: cs.angle, flipX: cs.flipX, flipY: cs.flipY, quad, sample: c.sample, skipAdjust: c.skipAdjust, heal: t === 'heal', ...(cs.docId !== doc.id ? { docId: cs.docId } : {}) } };
      } else if (t === 'patternstamp') {
        const ps = ui().patternStamp;
        extra = { pattern: { pattern: ps.pattern, scale: ps.scale, origin: ps.aligned ? [0, 0] : [dp[0], dp[1]] } };
      } else if (t === 'mixer') {
        extra = { mixer: { ...ui().mixer } };
      } else if (t === 'remove') {
        if (removeBusy()) return;
        if (!removeReady()) {
          // eerst het model (eenmalig); daarna opnieuw schilderen
          void prepareRemove();
          return;
        }
        extra = { remove: { sample: ui().healSample } };
      } else if (t === 'histbrush') {
        const src = historySource(doc);
        if (typeof src === 'string') return toast(src, 'warning');
        extra = { history: src.tiles, label: 'Historiepenseel' };
      } else if (t === 'spot') {
        extra = { spot: { sample: ui().healSample } };
      } else if (t === 'dodge' || t === 'burn') {
        extra = { tone: { mode: t, exposure: ui().tone.exposure, range: ui().tone.range } };
      } else if (t === 'blur' || t === 'sharpen') {
        settings = { ...settings, opacity: ui().fxStrength };
        extra = { filter: { kind: t, amount: 1.2 }, label: t === 'blur' ? 'Vervagen' : 'Verscherpen' };
      } else if (t === 'smudge') {
        extra = { smudge: { strength: ui().fxStrength, ...ui().smudgeOpts }, label: 'Natte vinger' };
      } else if (t === 'sponge') {
        const sp = ui().sponge;
        extra = { sponge: { saturate: sp.mode === 'saturate', strength: sp.strength }, label: sp.mode === 'saturate' ? 'Spons (verzadigen)' : 'Spons (ontzadigen)' };
      } else if (t === 'colorreplace' || t === 'bgeraser') {
        // de kleur onder het eerste klikpunt (alleen deze laag) bepaalt wat aangepast wordt;
        // bewegingen tijdens het bemonsteren worden bewaard en daarna nageschilderd
        st.pending = [];
        const c = await doc.compositor.samplePixel(compile(doc.state, { solo: doc.state.activeLayerId }), dp[0], dp[1]);
        replay = st.pending;
        st.pending = null;
        if (c[3] <= 0.001) return toast('Hier is de laag doorzichtig: klik op een kleur van de laag.', 'warning');
        const sample: [number, number, number] = [c[0], c[1], c[2]];
        if (t === 'colorreplace') {
          const r = ui().replace;
          extra = { replace: { sample, tol: r.tolerance / 255, mode: r.mode }, label: 'Kleur vervangen' };
        } else {
          const b = ui().bgErase;
          extra = { bgErase: { sample, tol: b.tolerance / 255, protect: b.protectFg ? fgWorking() : null }, label: 'Achtergrondgum' };
        }
      }
      if (settings.blend && !BLEND_TOOLS.includes(t)) settings = { ...settings, blend: undefined };
      if (t === 'pencil') extra = { label: 'Potlood' };
      const sym = SYMMETRY_TOOLS.includes(t) ? symmetryFor(doc) : null;
      if (sym) settings = { ...settings, sym };
      doc.beginStroke(settings, t === 'eraser' ? 'erase' : 'paint', fgWorking(), extra);
      if (!st.down) {
        // muis al losgelaten terwijl de kleur bemonsterd werd: de streek meteen afmaken
        doc.strokeTo(dp[0], dp[1]);
        for (const q of replay) doc.strokeTo(q[0], q[1]);
        if (t === 'remove') void removeStroke(doc);
        else doc.endStroke();
        return;
      }
      // vloeiing: tot 120 schermpixels "touwtje" bij 100 %
      st.string = new PulledString(((settings.smoothing ?? 0) * 120) / doc.view.zoom);
      st.string.push(dp);
      st.drag = { kind: 'paint', startX: p[0], startY: p[1], view: doc.view, lastDoc: dp };
      // Shift-klik: rechte lijn vanaf het vorige punt
      if (e.shiftKey && st.lastPaint) doc.strokeTo(st.lastPaint[0], st.lastPaint[1]).then(() => doc.strokeTo(dp[0], dp[1]));
      else doc.strokeTo(dp[0], dp[1]);
      for (const q of replay) {
        const r = st.string.push(q);
        if (r) doc.strokeTo(r[0], r[1]);
      }
      st.lastPaint = dp;
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const st = state.current;
    const p = local(e);
    const d = st.drag;
    const [w, h] = st.size;
    if (d?.kind === 'pull') {
      d.pull!.move(p[0] - d.startX, p[1] - d.startY);
      return;
    }
    if (d?.kind === 'brushsize') {
      // de cirkel blijft staan waar je begon: rechts = groter, omhoog = harder
      const key = BRUSH_KEY[ui().tool as keyof typeof BRUSH_KEY], b0 = d.brush0!;
      setUi({ [key]: { ...ui()[key], size: Math.max(1, Math.min(2500, Math.round(b0.size + (2 * (p[0] - d.startX)) / doc.view.zoom))), hardness: Math.max(0, Math.min(1, Math.round((b0.hardness - (p[1] - d.startY) / 200) * 100) / 100)) } } as any);
      return request();
    }
    const was = st.mouse;
    st.mouse = p;
    // spatie tijdens het tekenen van een kader schuift het hele kader mee
    if (st.space && was && d?.docStart && (d.kind === 'marquee' || d.kind === 'shape')) {
      const a = toDoc(was), b = toDoc(p);
      d.docStart = [d.docStart[0] + b[0] - a[0], d.docStart[1] + b[1] - a[1]];
    }
    if (d?.kind === 'pan') {
      const v = d.view;
      const dx = p[0] - d.startX;
      const dy = p[1] - d.startY;
      const c = Math.cos(-v.rotation);
      const s = Math.sin(-v.rotation);
      doc.setView({ ...v, cx: v.cx - (dx * c - dy * s) / v.zoom, cy: v.cy - (dx * s + dy * c) / v.zoom });
    } else if (d?.kind === 'rotate') {
      const a0 = Math.atan2(d.startY - h / 2, d.startX - w / 2);
      const a1 = Math.atan2(p[1] - h / 2, p[0] - w / 2);
      let r = d.view.rotation + (a1 - a0);
      if (e.shiftKey) r = Math.round(r / (Math.PI / 12)) * (Math.PI / 12);
      doc.setView({ ...d.view, rotation: r });
    } else if (d?.kind === 'zoom') {
      const dx = p[0] - d.startX;
      if (Math.abs(dx) > 3) doc.setView(zoomAt(d.view, w, h, d.startX, d.startY, clampZoom(d.view.zoom * Math.pow(1.01, dx))));
    } else if (d?.kind === 'paint') {
      const events = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [e.nativeEvent];
      const raw = events.map((ev) => toDoc(local(ev)));
      const pts = st.string ? raw.map((q) => st.string!.push(q)).filter((q): q is [number, number] => !!q).map((q) => [q[0], q[1]] as [number, number]) : raw;
      st.rawPaint = raw[raw.length - 1];
      (async () => {
        for (const q of pts) await doc.strokeTo(q[0], q[1]);
      })();
      if (pts.length) st.lastPaint = pts[pts.length - 1];
    } else if (st.pending && st.down) {
      st.pending.push(toDoc(p));
    } else if (d?.kind === 'xform') {
      activeTransform()?.move(toDoc(p), { shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, snap: st.snapTo && { to: st.snapTo, tol: 7 / doc.view.zoom } });
      request();
    } else if (d?.kind === 'selmove') {
      if (Math.hypot(p[0] - d.startX, p[1] - d.startY) > 2) d.moved = true;
      st.modifiers = { shift: e.shiftKey, alt: false };
      request();
    } else if (d?.kind === 'pen') {
      pen.move(toDoc(p), 6 / doc.view.zoom, { shift: e.shiftKey });
      request();
    } else if (d?.kind === 'shape') {
      st.modifiers = { shift: e.shiftKey, alt: e.altKey };
      request();
    } else if (d?.kind === 'measure') {
      const m = ui().measure!, end = d.end!, other = m[end === 'a' ? 'b' : 'a'], q = toDoc(p);
      setUi({ measure: { ...m, [end]: e.shiftKey ? snap45(other, q) : q } });
    } else if (d?.kind === 'gradient') {
      st.modifiers = { shift: e.shiftKey, alt: false };
      request();
    } else if (d?.kind === 'marquee') {
      if (Math.hypot(p[0] - d.startX, p[1] - d.startY) > 2) d.moved = true;
      st.modifiers = { shift: e.shiftKey && !d.startShift, alt: e.altKey && !d.startAlt };
      request();
    } else if (d?.kind === 'plane') {
      const quad = ui().clonePlane!.quad.map((q, i) => (i === d.corner ? toDoc(p) : q)) as [number, number][];
      if (convex(quad)) setUi({ clonePlane: { docId: doc.id, quad } });
    } else if (d?.kind === 'patch') {
      request();
    } else if (d?.kind === 'quick') {
      const events = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [e.nativeEvent];
      for (const ev of events) {
        const q = toDoc(local(ev));
        const last = d.points![d.points!.length - 1];
        if (Math.hypot(q[0] - last[0], q[1] - last[1]) * doc.view.zoom >= 2) d.points!.push(q);
      }
      request();
    } else if (!d && st.mag) {
      st.mag.move(toDoc(p), doc.view.zoom);
      request();
    } else if (d?.kind === 'lasso') {
      const events = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [e.nativeEvent];
      for (const ev of events) {
        const q = toDoc(local(ev));
        const last = d.points![d.points!.length - 1];
        if (Math.hypot(q[0] - last[0], q[1] - last[1]) * doc.view.zoom >= 1) d.points!.push(q);
      }
      if (Math.hypot(p[0] - d.startX, p[1] - d.startY) > 2) d.moved = true;
      request();
    } else if (d?.kind === 'guide') {
      request();
    } else {
      const xf = activeTransform();
      if (xf && xf.doc === doc && hostRef.current) {
        const hd = xf.hit(p, (q) => docToScreen(doc.view, w, h, q[0], q[1]), toDoc);
        hostRef.current.style.cursor = st.space ? '' : xf.cursor(hd);
      } else if (hostRef.current && !st.guideHover) hostRef.current.style.cursor = '';
      const g = guideAt(p);
      st.guideHover = g;
      request();
    }
    const dp = toDoc(p);
    setUi({ cursorDoc: [dp[0], dp[1]] });
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const st = state.current;
    st.down = false;
    const d = st.drag;
    st.drag = null;
    const p = local(e);
    if (e.button === 2 && st.menuAt) {
      const [x, y] = st.menuAt;
      st.menuAt = null;
      if (ui().showRulers && (p[0] < RULER || p[1] < RULER)) return rulerMenu(x, y);
      void canvasMenu(doc, x, y, toDoc(p));
      return;
    }
    st.upAt = p;
    if (!d) return;
    if (d.probe) {
      // nog niet bekend of er in de selectie geklikt is: afwerken zodra dat er is
      const { shiftKey, altKey, ctrlKey } = e;
      void d.probe.then(() => finishDrag(d, p, { shiftKey, altKey, ctrlKey }));
    } else finishDrag(d, p, e);
  };

  /** Alt+slepen: kopiëren en verplaatsen samen één geschiedenisstap. */
  const joinCopy = () => {
    const st = state.current, h = doc.history;
    if (st.copyAt > 0 && h.index === st.copyAt + 1) {
      h.squash('Kopie verplaatsen');
      request();
      setUi({ rev: ui().rev + 1 });
    }
    st.copyAt = -1;
  };

  const finishDrag = (d: Drag, p: [number, number], e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean }) => {
    const st = state.current;
    if (d.kind === 'pull') return d.pull!.up();
    if (d.kind === 'selmove') {
      const [dx, dy] = selOffset(d, p);
      if (!d.moved) deselect(doc);
      else if (dx || dy) void runTask('Selectie verplaatsen', () => moveSelection(doc, dx, dy), false);
      request();
      return;
    }
    if (d.kind === 'measure') {
      // een klik zonder slepen wist de lijn
      const m = ui().measure;
      if (m && Math.hypot(m.a[0] - m.b[0], m.a[1] - m.b[1]) * doc.view.zoom < 3) setUi({ measure: null });
      request();
      return;
    }
    if (d.kind === 'textbox') {
      const a = d.docStart!, b = toDoc(p);
      if (Math.hypot(p[0] - d.startX, p[1] - d.startY) > 8) newTextBox(doc, Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]));
      else newTextAt(doc, a[0], a[1], false);
      request();
      return;
    }
    if (d.kind === 'xform') {
      if (Math.hypot(p[0] - d.startX, p[1] - d.startY) < 3) activeTransform()?.click(e.shiftKey);
      activeTransform()?.up();
      if (d.moveTool) void commitTransform().then(joinCopy);
      request();
      return;
    }
    if (d.kind === 'paint') {
      // de streek afmaken tot waar de muis is losgelaten
      const r = st.rawPaint;
      if (st.string && r && st.string.current && (r[0] !== st.string.current[0] || r[1] !== st.string.current[1])) {
        doc.strokeTo(r[0], r[1]);
        st.lastPaint = r;
      }
      st.string = null;
      st.rawPaint = null;
      if (ui().tool === 'remove' && doc.painting) void removeStroke(doc);
      else doc.endStroke();
    }
    else if (d.kind === 'pen') pen.up(6 / doc.view.zoom);
    else if (d.kind === 'shape') {
      const info = pendingShapeInfo(d.docStart!, magnet(toDoc(p)));
      request();
      if (info) runTask(`${SHAPE_NAMES[info.kind]} tekenen`, () => addShapeLayer(doc, info), false);
    }
    else if (d.kind === 'gradient') {
      const a = d.docStart!;
      const b = gradientEnd(a, toDoc(p), e.shiftKey);
      request();
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 1) {
        const gs = ui().gradient;
        const fg = fgWorking(), bg = bgWorking();
        const [c0, c1] = gs.colors === 'bw' ? [[0, 0, 0, 1], [1, 1, 1, 1]] : gs.colors === 'fgtrans' ? [[...fg, 1], [...fg, 0]] : [[...fg, 1], [...bg, 1]];
        const sp = doc.state.space;
        const stops = gs.colors === 'custom' && gs.stops && gs.stops.length >= 2 ? plainStops(gs.stops, 8).map((s) => ({ pos: s.pos, color: [...convertColor(hexToRgb(s.hex), 'srgb', sp), s.alpha] })) : undefined;
        runTask('Verloop', () => applyGradient(doc, { type: gs.type, from: a, to: b, c0, c1, stops, opacity: gs.opacity, reverse: gs.reverse, dither: gs.dither, blend: gs.blend }), false);
      }
    }
    else if (d.kind === 'marquee') {
      if (!d.moved) {
        if (d.mode === 'replace') deselect(doc);
      } else {
        const ell = ui().tool === 'ellipse' || ui().tool === 'circle';
        const poly = marqueePoly(d.docStart!, magnet(toDoc(p)), ell);
        runTask('Selecteren', () => selectShape(doc, [poly], d.mode!, ell ? 'Ovale selectie' : 'Rechthoekige selectie', ui().select.antiAlias), false);
      }
    } else if (d.kind === 'quick') {
      const pts = d.points!;
      const size = ui().quickSel.size;
      runTask('Snelle selectie', (pr, signal) => quickSelect(doc, pts, size, d.mode!, pr, signal));
    } else if (d.kind === 'patch') {
      const a = d.docStart!;
      const b = toDoc(p);
      const off: [number, number] = [Math.round(b[0] - a[0]), Math.round(b[1] - a[1])];
      if (off[0] || off[1]) {
        const shape = st.patchShape && st.patchShape.sel === doc.state.selection ? st.patchShape.poly : null;
        if (ui().tool === 'patch') runTask('Patch', (pr, signal) => patch(doc, off, ui().patch.mode, pr, signal));
        else {
          const m = ui().caMove;
          runTask(m.mode === 'move' ? 'Inhoudbewust verplaatsen' : 'Inhoudbewust uitbreiden', async (pr, signal) => {
            await contentAwareMove(doc, off, m.mode, m.adapt, pr, signal);
            // de selectie staat nu op de nieuwe plek: de omtrek gaat mee
            st.patchShape = shape ? { sel: doc.state.selection, poly: shape.map(([x, y]) => [x + off[0], y + off[1]] as Pt) } : null;
            request();
          });
        }
      }
    } else if (d.kind === 'lasso') {
      if (d.moved && d.points!.length >= 3 && d.patchTool) {
        const pts = d.points!;
        runTask('Selecteren', async () => {
          await selectShape(doc, [pts], d.mode!, 'Lassoselectie', ui().select.antiAlias);
          st.patchShape = d.mode === 'replace' ? { sel: doc.state.selection, poly: pts } : null;
        }, false);
      } else if (d.moved && d.points!.length >= 3) runTask('Selecteren', () => selectShape(doc, [d.points!], d.mode!, 'Lassoselectie', ui().select.antiAlias), false);
      else if (d.mode === 'replace') deselect(doc);
    }
    else if (d.kind === 'zoom' && Math.abs(p[0] - d.startX) <= 3) {
      const [w, h] = st.size;
      const factor = e.altKey ? 1 / 2 : 2;
      doc.setView(zoomAt(doc.view, w, h, p[0], p[1], doc.view.zoom * factor));
    } else if (d.kind === 'guide') {
      const g = d.guide!;
      const s = doc.state;
      const overRuler = ui().showRulers && (g.axis === 'h' ? p[1] < RULER : p[0] < RULER);
      st.snapTo = snapTargets(doc, [], false);
      if (st.snapTo) {
        // een hulplijn klikt niet op zichzelf vast
        st.snapTo.x = [0, s.width / 2, s.width];
        st.snapTo.y = [0, s.height / 2, s.height];
      }
      const [x, y] = magnet(toDoc(p), e.ctrlKey);
      const val = Math.round(g.axis === 'h' ? y : x);
      const list = [...(g.axis === 'h' ? s.guides.h : s.guides.v)];
      if (g.fromRuler) {
        if (!overRuler) list.push(val);
        else return request();
      } else if (overRuler) list.splice(g.index, 1);
      else list[g.index] = val;
      const label = g.fromRuler ? 'Hulplijn toevoegen' : overRuler ? 'Hulplijn verwijderen' : 'Hulplijn verplaatsen';
      if (g.axis === 'h') doc.setGuides(list, s.guides.v, label);
      else doc.setGuides(s.guides.h, list, label);
    }
    request();
  };

  const onWheel = (e: React.WheelEvent) => {
    const p = local(e);
    const [w, h] = state.current.size;
    if (e.ctrlKey || e.altKey) {
      const f = Math.pow(1.0015, -e.deltaY);
      doc.setView(zoomAt(doc.view, w, h, p[0], p[1], doc.view.zoom * f));
    } else {
      const v = doc.view;
      const dx = e.shiftKey ? e.deltaY : e.deltaX;
      const dy = e.shiftKey ? 0 : e.deltaY;
      const c = Math.cos(-v.rotation);
      const s = Math.sin(-v.rotation);
      doc.setView({ ...v, cx: v.cx + (dx * c - dy * s) / v.zoom, cy: v.cy + (dx * s + dy * c) / v.zoom });
    }
  };

  const finishPoly = () => {
    const st = state.current;
    const poly = st.poly;
    st.poly = null;
    if (poly && poly.points.length >= 3) runTask('Selecteren', () => selectShape(doc, [poly.points], poly.mode, 'Veelhoekselectie', ui().select.antiAlias), false);
    request();
  };

  const finishMag = async () => {
    const st = state.current;
    const m = st.mag;
    if (!m) return;
    const poly = await m.close();
    if (st.mag === m) st.mag = null;
    if (poly) await runTask('Selecteren', () => selectShape(doc, [poly], m.mode, 'Magnetische lasso', ui().select.antiAlias), false);
    request();
  };

  // magnetische lasso: Enter sluit, Esc stopt, Backspace haalt het laatste punt weg
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const st = state.current;
      if (!st.mag || isTyping(e)) return;
      if (e.key === 'Escape') {
        st.mag.closed = true;
        st.mag = null;
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        if (!st.mag.undoPoint()) {
          st.mag.closed = true;
          st.mag = null;
        }
      } else if (e.key === 'Enter') void finishMag();
      else return;
      e.preventDefault();
      e.stopPropagation();
      request();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [doc]);

  // vrije transformatie: Enter = toepassen, Esc of ongedaan maken = annuleren
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const xf = activeTransform();
      if (!xf || xf.doc !== doc || (isTyping(e) && (e.target as HTMLElement).tagName !== 'SELECT')) return;
      if (e.key === 'Enter') xf.confirm() || void commitTransform();
      else if ((e.key === 'Delete' || e.key === 'Backspace') && xf.erase()) request();
      else if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey)) cancelTransform();
      else return;
      e.preventDefault();
      e.stopPropagation();
      request();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [doc]);

  // pijltjes: laag, kader of selectie per pixel verschuiven (Shift = 10 pixels)
  useEffect(() => {
    const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const flush = async () => {
      const n = state.current.nudge!;
      n.busy = true;
      while (n.dx || n.dy) {
        const [dx, dy] = [n.dx, n.dy];
        n.dx = n.dy = 0;
        await runTask('Verschuiven', async () => {
          if (ui().tool !== 'move') return moveSelection(doc, dx, dy, 'nudge-sel');
          if (doc.state.selection) {
            // met een selectie schuift alleen dat stuk van de laag op
            const c = await startTransform(doc, false, 'Verplaatsen');
            c?.nudge(dx, dy);
            return commitTransform();
          }
          return moveLayers(doc, new Map(doc.movingLayerIds().map((id) => [id, [dx, dy]])), 'Verplaatsen', undefined, undefined, 'nudge');
        }, false);
      }
      state.current.nudge = null;
    };
    const key = (e: KeyboardEvent) => {
      const s = step[e.key];
      if (!s || e.ctrlKey || e.altKey || e.metaKey || isTyping(e) || (e.target as HTMLElement)?.tagName === 'INPUT' || ui().dialog || state.current.drag) return;
      const k = e.shiftKey ? 10 : 1;
      const xf = activeTransform();
      if (xf?.doc === doc) xf.nudge(s[0] * k, s[1] * k);
      else if (ui().tool === 'move' ? doc.activeLayer : SELECTION_TOOLS.includes(ui().tool) && doc.state.selection) {
        const n = (state.current.nudge ??= { dx: 0, dy: 0, busy: false });
        n.dx += s[0] * k;
        n.dy += s[1] * k;
        if (!n.busy) void flush();
      } else return;
      e.preventDefault();
      e.stopPropagation();
      request();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [doc]);

  // veelhoeklasso: toetsen tijdens het klikken
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const st = state.current;
      if (!st.poly || isTyping(e)) return;
      if (e.key === 'Escape') st.poly = null;
      else if (e.key === 'Backspace' || e.key === 'Delete') {
        st.poly.points.pop();
        if (!st.poly.points.length) st.poly = null;
      } else if (e.key === 'Enter') finishPoly();
      else return;
      e.preventDefault();
      e.stopPropagation();
      request();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [doc]);

  // ander gereedschap gekozen: halve veelhoek vergeten
  useEffect(() => {
    if (activeTransform() && tool !== 'move') void commitTransform();
    state.current.snapTo = null;
    if (ui().textEdit && tool !== 'text' && tool !== 'vtext') void commitTextEdit();
    if (tool !== 'polylasso') state.current.poly = null;
    if (tool !== 'maglasso' && state.current.mag) {
      state.current.mag.closed = true;
      state.current.mag = null;
    }
    if (tool !== 'pen') pen.drawing = null;
    if (tool !== 'curvpen') pen.curv = null;
    if (!isPenTool) pen.selected = [];
  }, [tool]);

  // pen: toetsen (Enter/Esc = stoppen, Backspace/Delete = punt weg) en geldigheid na ongedaan maken
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = ui().tool;
      if (!isPenToolId(t) || isTyping(e) || state.current.drag) return;
      if (pen.key(e)) {
        e.preventDefault();
        e.stopPropagation();
        request();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [doc]);
  useEffect(() => {
    if (!state.current.drag) pen.validate();
  }, [rev, doc]);

  // marcherende mieren
  const hasSelection = !!doc.state.selection;
  useEffect(() => {
    if (!hasSelection || TEST_READBACK) return;
    const id = window.setInterval(() => {
      state.current.antsPhase = (state.current.antsPhase + 0.125) % 1;
      request();
    }, 140);
    return () => clearInterval(id);
  }, [hasSelection, doc]);

  // spatiebalk = tijdelijk de hand
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping(e)) {
        state.current.space = true;
        hostRef.current?.classList.add('space');
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        state.current.space = false;
        hostRef.current?.classList.remove('space');
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const cursor = state.current.guideHover && !lockGuides ? (state.current.guideHover.axis === 'h' ? 'row-resize' : 'col-resize') : undefined;

  return (
    <div
      ref={hostRef}
      className={`canvas-host tool-${picking ? 'pick' : tool}`}
      style={cursor ? { cursor } : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        state.current.mouse = null;
        setUi({ cursorDoc: null });
        request();
      }}
      onWheel={onWheel}
      onContextMenu={(e) => e.preventDefault()}
      onDoubleClick={(e) => {
        if (activeTransform()) void commitTransform();
        else if (ui().tool === 'hand') {
          const [w, h] = state.current.size;
          activeDoc()?.fit(w, h);
        } else if (ui().tool === 'rotate') doc.setView({ ...doc.view, rotation: 0 });
        e.preventDefault();
      }}
    >
      <canvas ref={gpuCanvas} className="gpu-canvas" />
      <canvas ref={overlay} className="overlay-canvas" />
      <SplitLine />
      <TextBox doc={doc} size={state.current.size} />
      <FilterMarks
        doc={doc}
        size={state.current.size}
        toDoc={(e) => {
          const r = overlay.current!.getBoundingClientRect();
          return toDoc([e.clientX - r.left, e.clientY - r.top]);
        }}
      />
      <StyleHandles
        doc={doc}
        size={state.current.size}
        toDoc={(e) => {
          const r = overlay.current!.getBoundingClientRect();
          return toDoc([e.clientX - r.left, e.clientY - r.top]);
        }}
      />
      <NoteMarks
        doc={doc}
        size={state.current.size}
        toDoc={(e) => {
          const r = overlay.current!.getBoundingClientRect();
          return toDoc([e.clientX - r.left, e.clientY - r.top]);
        }}
      />
      <ShapeHandles
        doc={doc}
        size={state.current.size}
        toDoc={(e) => {
          const r = overlay.current!.getBoundingClientRect();
          return magnet(toDoc([e.clientX - r.left, e.clientY - r.top]));
        }}
      />
      {(doc.state.quickMask || doc.beforeView || clipWarn || proof.on || chan > 0) && (
        <div className="view-badges">
          {doc.state.quickMask && <span title="Quick Mask Mode">{doc.state.quickMask.filter ? 'Filtermasker: rood is zonder filter.' : 'Snelmasker: rood is niet geselecteerd.'} Schilder met zwart om weg te nemen, met wit om toe te voegen (Q = klaar)</span>}
          {proof.on && <span title="Proof Colors">Drukproef: {proof.name}{proof.gamut ? ', gamutwaarschuwing' : ''} (Ctrl+Y = uit)</span>}
          {chan > 0 && <span title="Channel">Kanaal: {['', 'rood', 'groen', 'blauw'][chan]} (Ctrl+2 = alle kanalen)</span>}
          {doc.beforeView && <span title="Before">Voor: zonder aanpassingslagen ({'\\'} = terug)</span>}
          {clipWarn && <span title="Clipping Warning">Clipping: <b className="clip-hi">rood</b> uitgebeten, <b className="clip-lo">blauw</b> dichtgelopen (J = uit)</span>}
        </div>
      )}
    </div>
  );
}

function distToLine(p: [number, number], a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  return Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len;
}

export function isTyping(e: Event) {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  // een aangevinkt vakje of schuifje houdt de sneltoetsen niet tegen
  if (t.tagName === 'INPUT' && ['checkbox', 'radio', 'range', 'button', 'color'].includes((t as HTMLInputElement).type)) return false;
  return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;
}
