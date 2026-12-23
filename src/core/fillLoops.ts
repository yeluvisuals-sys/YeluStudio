/** Vult wat door een streek helemaal omsloten is (0..1 per pixel): een lus rond iets telt als het hele stuk. */
export function fillLoops(m: Float32Array, w: number, h: number): void {
  // vanaf de rand alles aflopen wat niet geschilderd is; wat overblijft, ligt binnen een lus
  const out = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (i: number) => {
    if (!out[i] && m[i] < 0.5) {
      out[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop()!, x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  for (let i = 0; i < m.length; i++) if (!out[i] && m[i] < 1) m[i] = m[i] < 0.5 ? 1 : Math.max(m[i], 0.999);
}
