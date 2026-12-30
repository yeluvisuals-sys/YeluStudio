// Rekenen in getalvakken: typ 300/2 of 1920*2 en druk op Enter. Een getalvak zelf laat geen / of *
// toe; zodra je zo'n teken typt, komt er even een tekstvak overheen dat de som uitrekent.
import { evalSum } from '../../core/sum';

const setNative = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;

function open(el: HTMLInputElement, start: string) {
  const r = el.getBoundingClientRect(), box = document.createElement('input');
  box.type = 'text';
  box.className = 'sum-box';
  box.setAttribute('aria-label', 'Som');
  box.value = start;
  Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${Math.max(90, r.width)}px`, height: `${r.height}px`, font: getComputedStyle(el).font });
  let done = false;
  const close = (use: boolean, back: boolean) => {
    if (done) return;
    done = true;
    // "300-": het minteken stond er als laatste, dan was het om het getal om te keren
    const v = use ? (evalSum(box.value) ?? (/^\d[\d.,]*-$/.test(box.value) ? evalSum('-' + box.value.slice(0, -1)) : null)) : null;
    box.remove();
    if (!el.isConnected) return;
    if (back) el.focus();
    if (v === null) return;
    const step = Number(el.step) || (el.step === 'any' ? 0.01 : 1), min = el.min === '' ? -Infinity : Number(el.min), max = el.max === '' ? Infinity : Number(el.max);
    const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
    setNative.call(el, String(Number(Math.min(max, Math.max(min, v)).toFixed(digits))));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    if (!back) el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  };
  box.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); close(true, true); }
    else if (e.key === 'Escape') { e.preventDefault(); close(false, true); }
  });
  box.addEventListener('blur', () => close(true, false));
  document.body.append(box);
  box.focus();
  box.setSelectionRange(start.length, start.length);
}

export function installSums() {
  const key = (e: KeyboardEvent) => {
    const el = e.target as HTMLInputElement;
    if (e.ctrlKey || e.altKey || e.metaKey || !(el instanceof HTMLInputElement) || el.type !== 'number' || el.readOnly) return;
    const all = !!getSelection()?.toString();
    if (e.key === '(' ? false : !['/', '*', '+', '-', 'x'].includes(e.key) || !el.value || (e.key === '-' && all)) return;
    e.preventDefault();
    e.stopPropagation();
    open(el, e.key === '(' ? '(' : el.value + (e.key === 'x' ? '*' : e.key));
  };
  addEventListener('keydown', key, true);
  return () => removeEventListener('keydown', key, true);
}
