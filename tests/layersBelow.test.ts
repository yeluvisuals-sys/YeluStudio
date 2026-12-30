import { describe, expect, it } from 'vitest';
import { layersBelow } from '../src/core/layersBelow';
import { fillVars } from '../src/renderer/panels/NumSlider';
import type { Layer } from '../src/core/document';

const L = (id: string, children?: Layer[]) => ({ id, kind: children ? 'group' : 'pixel', children }) as unknown as Layer;
const ids = (ls: Layer[]): unknown[] => ls.map((l) => (l.kind === 'group' ? [l.id, ids(l.children)] : l.id));

describe('layersBelow', () => {
  const tree = [L('a'), L('g', [L('b'), L('c'), L('d')]), L('e')];
  it('neemt alleen wat onder de laag ligt', () => {
    expect(ids(layersBelow(tree, 'a').layers)).toEqual([['g', ['b', 'c', 'd']], 'e']);
    expect(ids(layersBelow(tree, 'e').layers)).toEqual([]);
  });
  it('houdt binnen een groep de lagen eronder in die groep', () => {
    expect(ids(layersBelow(tree, 'c').layers)).toEqual([['g', ['d']], 'e']);
    expect(ids(layersBelow(tree, 'd').layers)).toEqual(['e']);
  });
  it('geeft dezelfde refs zolang er onder de laag niets wijzigt', () => {
    const changed = [L('a2'), tree[1], tree[2]];
    expect(layersBelow(changed, 'c').refs).toEqual(layersBelow(tree, 'c').refs);
    expect(layersBelow(tree, 'c').refs.map((l) => l.id)).toEqual(['d', 'e']);
  });
  it('is leeg bij een onbekende laag', () => expect(layersBelow(tree, 'x').layers).toEqual([]));
});

describe('fillVars', () => {
  const at = (...a: [number, number, number]) => { const s = fillVars(...a) as Record<string, string>; return [s['--a'], s['--b']]; };
  it('vult vanaf het begin, of vanaf nul bij een bereik onder nul', () => {
    expect(at(0, 100, 40)).toEqual(['0%', '40%']);
    expect(at(-100, 100, 50)).toEqual(['50%', '75%']);
    expect(at(-100, 100, -50)).toEqual(['25%', '50%']);
    expect(at(1, 101, 500)).toEqual(['0%', '100%']);
  });
});
