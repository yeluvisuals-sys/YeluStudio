// Tekengebieden (Artboards): groepen met een eigen kader en achtergrond, naast elkaar in één document.
import type { DocSession } from './session';
import { find, insertLayer, newGroup, removeLayer, updateLayer, type Artboard, type GroupLayer, type Layer } from '../../core/document';
import { layerBounds, moveLayers } from './layerOps';
import { stepDocument } from './cropOps';
import { union, type Box } from '../../core/snap';

export const boardsOf = (layers: Layer[]): GroupLayer[] => layers.filter((l): l is GroupLayer => l.kind === 'group' && !!l.artboard);

/** ruimte tussen twee tekengebieden (px) */
const GAP = 100;
const MAX = 30000;

/** Maakt het canvas groter als dat nodig is voor dit kader; geeft hoeveel alles daardoor opgeschoven is. */
async function fit(d: DocSession, b: Box, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<[number, number]> {
  const st = d.history.current;
  const x0 = Math.min(0, b.x), y0 = Math.min(0, b.y), x1 = Math.max(st.width, b.x + b.w), y1 = Math.max(st.height, b.y + b.h);
  if (!x0 && !y0 && x1 === st.width && y1 === st.height) return [0, 0];
  if (x1 - x0 > MAX || y1 - y0 > MAX) throw new Error(`Zo wordt het canvas groter dan ${MAX} pixels. Zet het tekengebied dichterbij of maak het kleiner.`);
  await stepDocument(d, { angle: 0, x: x0, y: y0, w: x1 - x0, h: y1 - y0, W: st.width, H: st.height }, 'Canvasgrootte', onProgress, signal);
  return [-x0, -y0];
}

const uniqueName = (d: DocSession, name: string) => {
  const used = new Set(boardsOf(d.history.current.layers).map((b) => b.name));
  if (!used.has(name)) return name;
  for (let i = 2; ; i++) if (!used.has(`${name} ${i}`)) return `${name} ${i}`;
};

/** Nieuw, leeg tekengebied rechts van wat er al is. */
export async function addArtboard(d: DocSession, name: string, w: number, h: number, color: string | null, onProgress?: (f: number) => void, signal?: AbortSignal) {
  await d.atomic('Nieuw tekengebied', async () => {
    const bs = boardsOf(d.history.current.layers).map((b) => b.artboard!);
    const last = bs.length ? bs.reduce((a, b) => (b.x + b.w > a.x + a.w ? b : a)) : null;
    const box = last ? { x: last.x + last.w + GAP, y: last.y, w, h } : { x: d.history.current.width + GAP, y: 0, w, h };
    const [dx, dy] = await fit(d, box, onProgress, signal);
    const g: GroupLayer = { ...newGroup(uniqueName(d, name), []), artboard: { ...box, x: box.x + dx, y: box.y + dy, color } };
    const st = d.history.current;
    d.commit({ ...st, layers: insertLayer(st.layers, null, 0, g), activeLayerId: g.id, selectedIds: undefined, editMask: false }, 'Nieuw tekengebied');
  });
}

/** Zet de gekozen lagen samen in een tekengebied dat er precies omheen past. */
export async function artboardFromLayers(d: DocSession) {
  const st = d.history.current;
  const ids = d.selectedLayerIds();
  if (!ids.length) throw new Error('Kies eerst een of meer lagen.');
  const picked = ids.map((id) => find(st.layers, id)!);
  if (picked.some((f) => f.layer.kind === 'group' && f.layer.artboard) || picked.some((f) => f.parent?.artboard)) throw new Error('Deze lagen staan al in een tekengebied.');
  const bs = (await Promise.all(picked.map((f) => layerBounds(d, f.layer)))).filter((b): b is Box => !!b);
  if (!bs.length) throw new Error('Deze lagen zijn leeg.');
  const b = union(bs);
  const single = picked.length === 1 && picked[0].layer.kind === 'group' ? (picked[0].layer as GroupLayer) : null;
  const g: GroupLayer = { ...(single ?? newGroup(uniqueName(d, 'Tekengebied'), picked.map((f) => f.layer))), artboard: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), color: null } };
  let layers = st.layers;
  // op de plaats van de bovenste gekozen laag, altijd op het hoogste niveau
  const top = layers.findIndex((l) => l.id === picked[0].layer.id || (l.kind === 'group' && !!find(l.children, picked[0].layer.id)));
  for (const id of ids) layers = removeLayer(layers, id);
  d.commit({ ...st, layers: insertLayer(layers, null, Math.max(0, top), g), activeLayerId: g.id, selectedIds: undefined, editMask: false }, 'Tekengebied van lagen');
}

/** Kader of achtergrond van een tekengebied aanpassen; de inhoud schuift mee. */
export async function setArtboard(d: DocSession, id: string, patch: Partial<Artboard>, onProgress?: (f: number) => void, signal?: AbortSignal) {
  await d.atomic('Tekengebied aanpassen', async () => {
    const g = find(d.history.current.layers, id)?.layer;
    if (g?.kind !== 'group' || !g.artboard) return;
    const to = { ...g.artboard, ...patch };
    const [ox, oy] = await fit(d, to, onProgress, signal);
    const at = (find(d.history.current.layers, id)!.layer as GroupLayer).artboard!;
    await moveLayers(d, new Map([[id, [to.x + ox - at.x, to.y + oy - at.y]]]), 'Tekengebied aanpassen', onProgress, signal);
    d.commit(updateLayer(d.history.current, id, { artboard: { ...to, x: to.x + ox, y: to.y + oy } }), 'Tekengebied aanpassen');
  });
}

export function releaseArtboard(d: DocSession, id: string) {
  d.commit(updateLayer(d.history.current, id, { artboard: undefined }), 'Tekengebied opheffen');
}
