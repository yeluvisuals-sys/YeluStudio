// Laagcomposities (Layer Comps): per laag onthouden wat zichtbaar is, waar ze staat en hoe ze eruitziet,
// zodat één document meerdere versies kan bevatten.
import { mapLayer, newId, walk, type Layer, type LayerStyle } from './document';
import type { BlendIf } from './blendIf';

/** wat de compositie bewaart en terugzet */
export interface CompParts {
  visible: boolean;
  position: boolean;
  look: boolean;
}
export interface CompLayer {
  visible: boolean;
  /** verschuiving van de laag sinds ze gemaakt werd (documentpixels) */
  at: [number, number];
  opacity: number;
  blend: Layer['blend'];
  fillOpacity?: number;
  blendIf?: BlendIf;
  style?: LayerStyle;
}
export interface LayerComp {
  id: string;
  name: string;
  parts: CompParts;
  layers: Record<string, CompLayer>;
}

const snap = (l: Layer): CompLayer => ({
  visible: l.visible,
  at: l.at ?? [0, 0],
  opacity: l.opacity,
  blend: l.blend,
  ...(l.fillOpacity !== undefined ? { fillOpacity: l.fillOpacity } : {}),
  ...(l.blendIf ? { blendIf: l.blendIf } : {}),
  ...(l.kind === 'pixel' && l.style ? { style: l.style } : {}),
});

export function captureComp(layers: Layer[], name: string, parts: CompParts, id = newId('k')): LayerComp {
  const out: Record<string, CompLayer> = {};
  walk(layers, (l) => void (out[l.id] = snap(l)));
  return { id, name, parts, layers: out };
}

/** De lagen met zichtbaarheid en uiterlijk van de compositie (nog zonder de verschuivingen). Nieuwe lagen blijven zoals ze zijn. */
export function applyCompProps(layers: Layer[], c: LayerComp): Layer[] {
  let out = layers;
  walk(layers, (l) => {
    const s = c.layers[l.id];
    if (!s) return;
    const patch: Partial<Layer> = {
      ...(c.parts.visible ? { visible: s.visible } : {}),
      ...(c.parts.look ? { opacity: s.opacity, blend: s.blend, fillOpacity: s.fillOpacity, blendIf: s.blendIf, ...(l.kind === 'pixel' ? { style: s.style } : {}) } : {}),
    };
    if (Object.entries(patch).some(([k, v]) => l[k as keyof Layer] !== v)) out = mapLayer(out, l.id, (x) => ({ ...x, ...patch }) as Layer);
  });
  return out;
}

/** Hoeveel elke laag moet verschuiven om op de plaats van de compositie te komen. */
export function compMoves(layers: Layer[], c: LayerComp): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  if (!c.parts.position) return out;
  walk(layers, (l) => {
    const s = c.layers[l.id];
    if (!s) return;
    const [x, y] = l.at ?? [0, 0];
    if (s.at[0] !== x || s.at[1] !== y) out.set(l.id, [s.at[0] - x, s.at[1] - y]);
  });
  return out;
}

/** Ziet het document er nu uit zoals deze compositie? */
export function compMatches(layers: Layer[], c: LayerComp): boolean {
  if (compMoves(layers, c).size) return false;
  let same = true;
  walk(layers, (l) => {
    const s = c.layers[l.id];
    if (!s || !same) return;
    const n = snap(l);
    if (c.parts.visible && n.visible !== s.visible) same = false;
    if (c.parts.look && JSON.stringify([n.opacity, n.blend, n.fillOpacity ?? 1, n.blendIf ?? 0, n.style ?? 0]) !== JSON.stringify([s.opacity, s.blend, s.fillOpacity ?? 1, s.blendIf ?? 0, s.style ?? 0])) same = false;
  });
  return same;
}
