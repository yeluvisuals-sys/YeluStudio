// Maateenheden voor linialen, hulplijnen en tekst, en de plaatsen van een hulplijnenindeling.
export type Unit = 'px' | 'cm' | 'mm' | 'in' | 'pct' | 'pt';
export const UNIT_NAMES: Record<Unit, [string, string, string]> = { px: ['Pixels', 'Pixels', 'px'], cm: ['Centimeter', 'Centimeters', 'cm'], mm: ['Millimeter', 'Millimeters', 'mm'], in: ['Inch', 'Inches', 'in'], pct: ['Procent', 'Percent', '%'], pt: ['Punten', 'Points', 'pt'] };

/** Hoeveel pixels één eenheid is; `size` = breedte of hoogte van het document (voor procent). */
export const pxPer = (u: Unit, ppi: number, size = 100): number =>
  u === 'cm' ? ppi / 2.54 : u === 'mm' ? ppi / 25.4 : u === 'in' ? ppi : u === 'pt' ? ppi / 72 : u === 'pct' ? size / 100 : 1;

/** Randen van `n` vakken over `size` pixels, met een marge rondom en een tussenruimte. */
export function guideSplit(size: number, n: number, gutter: number, margin: number): number[] {
  const out = new Set<number>();
  if (margin > 0) for (const v of [margin, size - margin]) out.add(Math.round(v));
  if (n >= 1) {
    const w = (size - 2 * margin - gutter * (n - 1)) / n;
    if (w > 0) for (let i = 0; i < n; i++) {
      const a = margin + i * (w + gutter);
      out.add(Math.round(a));
      out.add(Math.round(a + w));
    }
  }
  return [...out].filter((v) => v >= 0 && v <= size).sort((a, b) => a - b);
}
