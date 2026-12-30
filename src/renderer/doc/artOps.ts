// Kleurverlopen op de foto: toevoegen als vullaag, en omzetten naar gewone pixels.
import type { ArtFill } from '../../core/art';
import { newAdjustLayer, updateLayer, insertLayer, newPixelLayer, type AdjustLayer, type Layer, type TileRef } from '../../core/document';
import { pixelsOf } from './compOps';
import { scatterColor, wholeDoc } from './region';
import type { DocSession } from './session';

/** Nieuw verloop boven de actieve laag; met een selectie komt het alleen daar. */
export function addArt(d: DocSession, a: ArtFill): AdjustLayer {
  const st = d.state, sel = st.selection;
  const l = newAdjustLayer(d.nextName('Kleurverloop'), structuredClone(a));
  if (sel) l.mask = { tiles: sel.tiles, fill: 0, enabled: true };
  const { parentId, index } = d.activeContext();
  d.commit({ ...st, layers: insertLayer(st.layers, parentId, index, l), activeLayerId: l.id, selectedIds: undefined, editMask: false, ...(sel && { selection: null }) }, 'Kleurverloop toevoegen');
  return l;
}

/** De pixels van een vullaag zelf, over het hele document, zonder masker, dekking of overvloeien. */
export const fillPixels = async (d: DocSession, l: Layer, signal?: AbortSignal) =>
  new Uint16Array(await pixelsOf(d, [{ ...l, visible: true, clipped: false, opacity: 1, fillOpacity: undefined, blend: 'normal', mask: null, vectorMask: undefined, blendIf: undefined, style: undefined } as Layer], undefined, undefined, signal));

const clean = (t: Record<string, TileRef | undefined>) => Object.fromEntries(Object.entries(t).filter(([, v]) => v)) as Record<string, TileRef>;

/** Van vullaag naar gewone laag: daarna werken penselen, filters en Uitvloeien erop. */
export async function rasterizeFill(d: DocSession, l: AdjustLayer, signal?: AbortSignal) {
  const tiles = scatterColor(d, await fillPixels(d, l, signal), wholeDoc(d.state));
  const { kind: _k, adjust: _a, ...keep } = l;
  const next = { ...newPixelLayer(l.name, clean(tiles)), ...keep, adjust: undefined } as Layer;
  d.commit({ ...updateLayer(d.history.current, l.id, next as Partial<AdjustLayer>), editMask: false }, 'Vullaag rasteren');
}
