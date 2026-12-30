// Stalen: vaste kleuren die altijd klaarstaan, naast de eigen kleuren van de gebruiker.
export interface Swatch {
  id: string;
  name: string;
  /** sRGB, #rrggbb */
  hex: string;
}

const set = (g: string, list: [string, string][]): Swatch[] => list.map(([name, hex], i) => ({ id: `${g}${i}`, name, hex }));

export const SWATCH_GROUPS: { nl: string; en: string; list: Swatch[] }[] = [
  { nl: 'Grijs', en: 'Grayscale', list: set('grijs', [['Wit', '#ffffff'], ['Grijs 10 %', '#e6e6e6'], ['Grijs 20 %', '#cccccc'], ['Grijs 35 %', '#a6a6a6'], ['Middengrijs', '#808080'], ['Grijs 65 %', '#595959'], ['Grijs 80 %', '#333333'], ['Grijs 90 %', '#1a1a1a'], ['Zwart', '#000000']]) },
  { nl: 'Vol', en: 'Pure', list: set('vol', [['Rood', '#e53935'], ['Oranje', '#fb8c00'], ['Geel', '#fdd835'], ['Limoen', '#c0ca33'], ['Groen', '#43a047'], ['Turkoois', '#00897b'], ['Cyaan', '#00acc1'], ['Blauw', '#1e88e5'], ['Indigo', '#3949ab'], ['Paars', '#8e24aa'], ['Magenta', '#d81b60'], ['Bruin', '#6d4c41']]) },
  { nl: 'Licht', en: 'Light', list: set('licht', [['Lichtrood', '#ffcdd2'], ['Perzik', '#ffe0b2'], ['Lichtgeel', '#fff9c4'], ['Lichtlimoen', '#f0f4c3'], ['Mint', '#c8e6c9'], ['Zeegroen', '#b2dfdb'], ['IJsblauw', '#b2ebf2'], ['Lichtblauw', '#bbdefb'], ['Lavendel', '#c5cae9'], ['Lila', '#e1bee7'], ['Roze', '#f8bbd0'], ['Zand', '#d7ccc8']]) },
  { nl: 'Donker', en: 'Dark', list: set('donker', [['Bordeaux', '#7f1d1d'], ['Roest', '#9a3412'], ['Oker', '#a16207'], ['Olijf', '#55601c'], ['Dennengroen', '#14532d'], ['Petrol', '#134e4a'], ['Staalblauw', '#164e63'], ['Marineblauw', '#1e3a8a'], ['Nachtblauw', '#1e1b4b'], ['Aubergine', '#4a1d5e'], ['Wijnrood', '#831843'], ['Koffie', '#3e2723']]) },
  { nl: 'Huid', en: 'Skin Tones', list: set('huid', [['Huid 1', '#f9e0d0'], ['Huid 2', '#f1c9ab'], ['Huid 3', '#e3ab82'], ['Huid 4', '#c98d63'], ['Huid 5', '#a96f47'], ['Huid 6', '#875433'], ['Huid 7', '#633b23'], ['Huid 8', '#432716']]) },
];

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
export const cleanSwatches = (list: unknown[]): Swatch[] => list.filter((s): s is Swatch => !!s && typeof s === 'object' && typeof (s as Swatch).id === 'string' && typeof (s as Swatch).name === 'string' && isHex((s as Swatch).hex));
