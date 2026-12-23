// Weergave: zoom, verschuiving en rotatie van het canvas (alleen de weergave, niet de pixels).

export interface View {
  zoom: number; // schermpixels per documentpixel
  rotation: number; // radialen
  cx: number; // documentpunt in het midden van het scherm
  cy: number;
}

export const MIN_ZOOM = 0.01;
export const MAX_ZOOM = 32;

export function docToScreen(v: View, w: number, h: number, x: number, y: number): [number, number] {
  const dx = (x - v.cx) * v.zoom;
  const dy = (y - v.cy) * v.zoom;
  const c = Math.cos(v.rotation);
  const s = Math.sin(v.rotation);
  return [w / 2 + dx * c - dy * s, h / 2 + dx * s + dy * c];
}

export function screenToDoc(v: View, w: number, h: number, sx: number, sy: number): [number, number] {
  const dx = sx - w / 2;
  const dy = sy - h / 2;
  const c = Math.cos(-v.rotation);
  const s = Math.sin(-v.rotation);
  return [v.cx + (dx * c - dy * s) / v.zoom, v.cy + (dx * s + dy * c) / v.zoom];
}

export function clampZoom(z: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

/** Zoomt zodat het documentpunt onder (sx, sy) op dezelfde schermplek blijft. */
export function zoomAt(v: View, w: number, h: number, sx: number, sy: number, zoom: number): View {
  const z = clampZoom(zoom);
  const [px, py] = screenToDoc(v, w, h, sx, sy);
  const nv = { ...v, zoom: z };
  const [qx, qy] = screenToDoc(nv, w, h, sx, sy);
  return { ...nv, cx: nv.cx + (px - qx), cy: nv.cy + (py - qy) };
}

export function fitView(docW: number, docH: number, w: number, h: number, rotation = 0): View {
  const margin = 40;
  const c = Math.abs(Math.cos(rotation));
  const s = Math.abs(Math.sin(rotation));
  const bw = docW * c + docH * s;
  const bh = docW * s + docH * c;
  const zoom = clampZoom(Math.min((w - margin) / bw, (h - margin) / bh));
  return { zoom, rotation, cx: docW / 2, cy: docH / 2 };
}

/** Vaste zoomstappen zoals in fotobewerkers gebruikelijk. */
export const ZOOM_STEPS = [0.01, 0.02, 0.03, 0.04, 0.05, 0.0625, 0.0833, 0.125, 0.1667, 0.25, 0.3333, 0.5, 0.6667, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 32];

export function nextZoom(z: number, dir: 1 | -1): number {
  if (dir > 0) return ZOOM_STEPS.find((s) => s > z * 1.001) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((s) => s < z / 1.001) ?? MIN_ZOOM;
}

/** Detailniveau (mipmap) dat bij een zoom hoort: 0 = volle resolutie. */
export function lodForZoom(z: number): number {
  if (z >= 1) return 0;
  return Math.min(9, Math.max(0, Math.floor(Math.log2(1 / z) + 1e-6)));
}

/** Het stuk van het document dat in beeld is (in documentpixels, hele pixels), of null als er niets te zien is. */
export function visibleRect(v: View, w: number, h: number, doc: { width: number; height: number }): { x: number; y: number; w: number; h: number } | null {
  const c = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => screenToDoc(v, w, h, x, y));
  const x0 = Math.max(0, Math.floor(Math.min(...c.map((p) => p[0])))), x1 = Math.min(doc.width, Math.ceil(Math.max(...c.map((p) => p[0]))));
  const y0 = Math.max(0, Math.floor(Math.min(...c.map((p) => p[1])))), y1 = Math.min(doc.height, Math.ceil(Math.max(...c.map((p) => p[1]))));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}
