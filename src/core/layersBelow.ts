// De lagen onder een bepaalde laag: wat die laag "binnenkrijgt".
import type { Layer } from './document';

/**
 * `layers`: de boom zonder de laag zelf en alles erboven (bovenste laag staat vooraan in de lijst).
 * `refs`: de betrokken lagen op een rij, om goedkoop te zien of er iets veranderd is.
 */
export function layersBelow(layers: Layer[], id: string): { layers: Layer[]; refs: Layer[] } {
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i], rest = layers.slice(i + 1);
    if (l.id === id) return { layers: rest, refs: rest };
    if (l.kind !== 'group' || !has(l.children, id)) continue;
    const inner = layersBelow(l.children, id);
    return { layers: inner.layers.length ? [{ ...l, children: inner.layers }, ...rest] : rest, refs: [...inner.refs, ...rest] };
  }
  return { layers: [], refs: [] };
}

const has = (layers: Layer[], id: string): boolean => layers.some((l) => l.id === id || (l.kind === 'group' && has(l.children, id)));
