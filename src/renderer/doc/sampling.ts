// Waaruit een penseel bemonstert: alleen deze laag, deze laag en wat eronder ligt, of alles wat zichtbaar is.
import { compile } from '../gpu/compositor';
import type { CloneSampling } from '../gpu/clone';
import { isFill } from '../../core/adjust';
import { find, type DocState, type Layer } from '../../core/document';
import type { CloneSample } from '../../core/cloneMap';
import type { DocSession } from './session';

/** De lagen vanaf `id` naar beneden (groepen erboven blijven, met alleen wat eronder ligt). */
export function fromLayerDown(ls: Layer[], id: string): Layer[] {
  const i = ls.findIndex((l) => l.id === id || (l.kind === 'group' && !!find(l.children, id)));
  if (i < 0) return ls;
  const l = ls[i];
  return [l.id !== id && l.kind === 'group' ? { ...l, children: fromLayerDown(l.children, id) } : l, ...ls.slice(i + 1)];
}

const noAdjust = (ls: Layer[]): Layer[] => ls.filter((l) => l.kind !== 'adjust' || isFill(l.adjust)).map((l) => (l.kind === 'group' ? { ...l, children: noAdjust(l.children) } : l));

// dezelfde lagen geven dezelfde lijst terug, zodat het samenstellen niet telkens opnieuw begint
const memo = new WeakMap<Layer[], Map<string, Layer[]>>();
export function sampledState(st: DocState, sample: 'below' | 'all', skipAdjust: boolean): DocState {
  const key = `${sample === 'below' ? st.activeLayerId : ''}|${skipAdjust}`;
  let m = memo.get(st.layers);
  if (!m) memo.set(st.layers, (m = new Map()));
  let ls = m.get(key);
  if (!ls) {
    ls = sample === 'below' && st.activeLayerId ? fromLayerDown(st.layers, st.activeLayerId) : st.layers;
    if (skipAdjust) ls = noAdjust(ls);
    m.set(key, ls);
  }
  return { ...st, layers: ls };
}

export function samplingFor(d: DocSession, sample: CloneSample, skipAdjust = false): CloneSampling {
  const st = d.history.current;
  const l = d.activeLayer;
  if (sample === 'layer') return { kind: 'layer', tiles: l?.kind === 'pixel' ? l.tiles : {} };
  return { kind: 'all', program: compile(sampledState(st, sample, skipAdjust), { fx: d.fx }) };
}
