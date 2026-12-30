// Meetlat: lengte, hoek en maten van een lijn in het document.
export type Pt = [number, number];

export interface Measure {
  /** lengte, breedte en hoogte in pixels */
  length: number;
  w: number;
  h: number;
  /** hoek in graden, tegen de klok in zoals in Photoshop (-180..180) */
  angle: number;
  /** zoveel graden moet de foto draaien (met de klok mee) om de lijn waterpas of loodrecht te krijgen */
  level: number;
}

export function measure(a: Pt, b: Pt): Measure {
  const w = b[0] - a[0], h = b[1] - a[1];
  const down = (Math.atan2(h, w) * 180) / Math.PI;
  const off = down - Math.round(down / 90) * 90;
  return { length: Math.hypot(w, h), w, h, angle: down === 0 ? 0 : -down, level: off === 0 ? 0 : -off };
}

/** Met Shift: het eindpunt op een veelvoud van 45 graden. */
export function snap45(a: Pt, b: Pt): Pt {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.PI / 4;
  const t = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / k) * k;
  return [a[0] + Math.cos(t) * len, a[1] + Math.sin(t) * len];
}

export const cm = (px: number, ppi: number) => (px / ppi) * 2.54;

/** RGB 0..1 naar tint (graden), verzadiging en helderheid (procent). */
export function rgbToHsb([r, g, b]: [number, number, number]): [number, number, number] {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 1e-6) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, max > 1e-6 ? (d / max) * 100 : 0, max * 100];
}
