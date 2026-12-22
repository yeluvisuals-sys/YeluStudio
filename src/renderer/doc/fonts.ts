// Meegeleverde lettertypes (public/fonts, opgehaald met scripts/fetch-fonts.py) en die van Windows.
import type { TextInfo } from '../../core/document';
import list from './fontList.json';

const WINDOWS_FONTS = ['Arial', 'Helvetica', 'Segoe UI', 'Calibri', 'Cambria', 'Georgia', 'Times New Roman', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Courier New', 'Impact', 'Consolas', 'Garamond', 'Palatino Linotype', 'Century Gothic', 'Franklin Gothic Medium', 'Bahnschrift'];

export const FONT_GROUPS: { group: string; fonts: string[] }[] = [
  { group: 'Van Windows', fonts: WINDOWS_FONTS },
  ...[...new Set(list.map((f) => f.group))].map((group) => ({ group, fonts: list.filter((f) => f.group === group).map((f) => f.name) })),
];

/** Meldt de meegeleverde lettertypes aan. Een bestand wordt pas gelezen als het nodig is. */
export function registerFonts() {
  for (const f of list) {
    for (const a of f.faces) {
      const url = './fonts/' + a.file.split('/').map(encodeURIComponent).join('/');
      document.fonts.add(new FontFace(f.name, `url("${url}")`, { style: a.style, weight: a.weight }));
    }
  }
}

/** Wacht tot het lettertype van deze CSS-omschrijving er is; het canvas tekent anders met een ander. */
export async function loadFont(css: string) {
  await document.fonts.load(css);
}

/** Alle lettertypes die een tekst gebruikt, ook van apart opgemaakte woorden. */
export async function loadTextFonts(info: TextInfo) {
  const all = [info, ...(info.runs ?? []).map((r) => ({ ...info, ...r.s }))];
  const css = new Set(all.map((s) => `${s.italic ? 'italic ' : ''}${s.bold ? 700 : 400} 16px "${s.font.replace(/"/g, '')}"`));
  await Promise.all([...css].map(loadFont));
}
