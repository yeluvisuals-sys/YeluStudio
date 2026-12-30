// Meegeleverde verlopen, in mappen.
import type { GradientDef, GradientStop } from '../../core/gradient';

const g = (name: string, ...s: [number, string, number?][]): GradientDef => ({ name, smooth: 1, stops: s.map(([pos, hex, alpha = 1]): GradientStop => ({ pos, hex, alpha })) });
const even = (name: string, ...hex: string[]) => g(name, ...hex.map((h, i): [number, string] => [i / (hex.length - 1), h]));

export const DEFAULT_STOPS: GradientStop[] = [
  { pos: 0, hex: '#1f3b73', alpha: 1 },
  { pos: 0.5, hex: '#e0662e', alpha: 1 },
  { pos: 1, hex: '#f7d774', alpha: 1 },
];

export const GRADIENT_GROUPS: { nl: string; en: string; list: GradientDef[] }[] = [
  { nl: 'Basis', en: 'Basics', list: [even('Zwart naar wit', '#000000', '#ffffff'), g('Zwart naar transparant', [0, '#000000'], [1, '#000000', 0]), g('Wit naar transparant', [0, '#ffffff'], [1, '#ffffff', 0]), even('Regenboog', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa'), g('Strepen', [0, '#000000'], [0.25, '#000000', 0], [0.5, '#000000'], [0.75, '#000000', 0], [1, '#000000'])] },
  { nl: 'Metaal', en: 'Metals', list: [
    { ...g('Chroom', [0, '#2b3038'], [0.3, '#8d98a6'], [0.47, '#f4f7fa'], [0.5, '#39414c'], [0.72, '#a9b6c4'], [1, '#ffffff']), smooth: 0 },
    { ...g('Chroom, zwart-wit-zwart', [0, '#000000'], [0.2, '#ffffff'], [0.8, '#ffffff'], [1, '#000000']), smooth: 0 },
    even('Zilver', '#8f949a', '#e9ecef', '#b4b9bf', '#f5f6f8', '#9ba0a6'),
    g('Goud', [0, '#7a4d0b'], [0.35, '#e8b84a'], [0.55, '#fff3c4'], [0.75, '#d29a2e'], [1, '#8a5a12']),
    g('Koper', [0, '#5a2e12'], [0.45, '#c87533'], [0.7, '#f3c49b'], [1, '#7a3d17']),
    g('Roségoud', [0, '#6b332d'], [0.4, '#d89a8c'], [0.6, '#ffe9e2'], [1, '#9c584d']),
  ] },
  { nl: 'Lucht en licht', en: 'Sky and Light', list: [{ name: 'Zonsondergang', stops: DEFAULT_STOPS }, g('Blauw uur', [0, '#0b1d3a'], [0.6, '#3c6eb4'], [1, '#a9c7ea']), even('Ochtend', '#fbd3c1', '#f9e8c9', '#bcd8ee'), even('Vuur', '#2a0300', '#c81e00', '#ff9a00', '#fff6c2'), even('Noorderlicht', '#05122b', '#0a6e5c', '#58e0a0', '#7b4fd0')] },
  { nl: 'Kleur', en: 'Color', list: [even('Iriserend', '#7ef0ff', '#b48cff', '#ff8ad8', '#ffd58a', '#a6ffcb'), even('Paars naar oranje', '#5b2a86', '#e0457b', '#ffb03a'), even('Teal en oranje', '#0d3b44', '#4f8a8b', '#f2a65a'), even('Snoep', '#ff7eb6', '#ffd3e8', '#8fd8ff'), even('Bos', '#10261b', '#3d6b43', '#c4d58a')] },
];
