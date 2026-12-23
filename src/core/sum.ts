/** Rekent een som in een getalvak uit (300/2, 1920*2+10, 12,5x3); null als het geen som is. */
export function evalSum(text: string): number | null {
  const s = text.replace(/\s+/g, '').replace(/,/g, '.').replace(/[x×]/gi, '*').replace(/[:÷]/g, '/').replace(/−/g, '-');
  let i = 0;
  const atom = (): number => {
    if (s[i] === '-') { i++; return -atom(); }
    if (s[i] === '+') { i++; return atom(); }
    if (s[i] === '(') {
      i++;
      const v = sum();
      if (s[i++] !== ')') return NaN;
      return v;
    }
    const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
    if (!m) return NaN;
    i += m[0].length;
    return Number(m[0]);
  };
  const product = (): number => {
    let v = atom();
    while (s[i] === '*' || s[i] === '/') v = s[i++] === '*' ? v * atom() : v / atom();
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (s[i] === '+' || s[i] === '-') v = s[i++] === '+' ? v + product() : v - product();
    return v;
  };
  if (!s) return null;
  const v = sum();
  return i === s.length && Number.isFinite(v) ? v : null;
}
