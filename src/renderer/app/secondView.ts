// Tweede venster op hetzelfde document, bijvoorbeeld op een tweede scherm: ingezoomd werken in het
// ene, het geheel zien in het andere. Het beeld komt van dezelfde videokaart, met een eigen zoom.
import type { DocSession } from '../doc/session';
import { fitView, zoomAt, type View } from '../../core/viewport';
import { viewProgram } from './proof';
import { activeDoc, setUi, toast, ui, useUi } from './store';

let win: Window | null = null;
export const secondOpen = () => !!win && !win.closed;

export function toggleSecond() {
  if (secondOpen()) win!.close();
  else openSecond();
}

const CSS = `*{box-sizing:border-box}body{margin:0;height:100vh;display:flex;flex-direction:column;background:#1b1b1b;color:#d6d6d6;font:12px system-ui,sans-serif;overflow:hidden}
header{display:flex;gap:8px;align-items:center;padding:6px 10px;background:#262626;border-bottom:1px solid #3a3a3a}
button{background:#333;color:inherit;border:1px solid #444;border-radius:4px;padding:4px 10px;font:inherit}button:hover{background:#3d3d3d}button.on{background:#28466e;border-color:#4a7dbd}
#t{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#z{min-width:52px;text-align:right}
#h{flex:1;position:relative;min-height:0;cursor:grab;touch-action:none}#h:active{cursor:grabbing}canvas{position:absolute;inset:0;width:100%;height:100%}`;

function openSecond() {
  const w = window.open('about:blank', 'yelu-tweede', 'width=1100,height=760');
  if (!w) return toast('Het tweede venster kon niet geopend worden.', 'error');
  win = w;
  const D = w.document;
  D.title = 'YeluStudio, tweede venster';
  D.head.appendChild(Object.assign(D.createElement('style'), { textContent: CSS }));
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, p: Partial<HTMLElementTagNameMap[K]>) => Object.assign(D.createElement(tag), p);
  const bar = el('header', {}), title = el('span', { id: 't' }), zoomText = el('span', { id: 'z' });
  const bFit = el('button', { textContent: 'Passend', title: 'Fit on Screen (0)' }), b100 = el('button', { textContent: '100 %', title: 'Actual Pixels (1)' });
  const bFollow = el('button', { textContent: 'Zelfde plek volgen', title: 'Het midden schuift mee met het hoofdvenster (Match Location)' });
  const host = el('div', { id: 'h' }), canvas = el('canvas', {});
  bar.append(title, bFit, b100, bFollow, zoomText);
  host.append(canvas);
  D.body.append(bar, host);
  const ctx = canvas.getContext('2d', { colorSpace: 'display-p3' })!;

  let doc: DocSession | null = null, off = () => {}, view: View = { zoom: 1, rotation: 0, cx: 0, cy: 0 };
  let fitted = true, follow = false, busy = false, again = false, tex: GPUTexture | null = null, timer = 0;
  const size = (): [number, number] => [host.clientWidth, host.clientHeight];

  const draw = async () => {
    if (busy) return void (again = true);
    busy = true;
    try {
      do {
        again = false;
        const gpu = ui().gpu, [cw, ch] = size(), dpr = w.devicePixelRatio || 1;
        const d = doc;
        if (!d || !gpu || cw < 2 || ch < 2) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          break;
        }
        if (fitted) view = fitView(d.state.width, d.state.height, cw, ch);
        else if (follow) view = { ...view, cx: d.view.cx, cy: d.view.cy };
        zoomText.textContent = `${(view.zoom * 100).toFixed(view.zoom < 0.1 ? 1 : 0)} %`;
        const pw = Math.max(1, Math.round(cw * dpr)), ph = Math.max(1, Math.round(ch * dpr));
        if (!tex || tex.width !== pw || tex.height !== ph) {
          tex?.destroy();
          tex = gpu.device.createTexture({ size: [pw, ph], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
        }
        const full = d.compositor.render(tex, d.state, viewProgram(d), { view, width: cw, height: ch, dpr }, 'tweede');
        const px = await gpu.readTexture(tex, 4);
        if (w.closed) return;
        if (canvas.width !== pw || canvas.height !== ph) Object.assign(canvas, { width: pw, height: ph });
        ctx.putImageData(new ImageData(new Uint8ClampedArray(px), pw, ph, { colorSpace: 'display-p3' }), 0, 0);
        if (!full) {
          clearTimeout(timer);
          timer = window.setTimeout(() => void draw(), 40);
        }
      } while (again);
    } catch (e) {
      console.warn('tweede venster', e);
    } finally {
      busy = false;
    }
  };
  const attach = () => {
    const d = activeDoc() ?? null;
    if (d !== doc) {
      off();
      doc = d;
      fitted = true;
      off = d ? d.subscribe(() => void draw()) : () => {};
      title.textContent = d ? d.state.title : 'Geen document geopend';
    }
    void draw();
  };
  const stop = useUi.subscribe((s, p) => {
    if (s.activeId !== p.activeId || s.docs !== p.docs || s.proof !== p.proof || s.proofRev !== p.proofRev || s.rev !== p.rev) attach();
  });
  const marks = () => bFollow.classList.toggle('on', follow);
  bFit.onclick = () => { fitted = true; follow = false; marks(); void draw(); };
  const actual = () => { const [cw, ch] = size(); fitted = false; view = zoomAt(view, cw, ch, cw / 2, ch / 2, 1); void draw(); };
  b100.onclick = actual;
  bFollow.onclick = () => { follow = !follow; if (follow) fitted = false; marks(); void draw(); };
  let grab: [number, number, View] | null = null;
  host.onpointerdown = (e) => { host.setPointerCapture(e.pointerId); grab = [e.clientX, e.clientY, view]; };
  host.onpointermove = (e) => {
    if (!grab) return;
    const [x, y, v] = grab;
    if (Math.hypot(e.clientX - x, e.clientY - y) < 3 && fitted) return;
    fitted = follow = false;
    marks();
    view = { ...v, cx: v.cx - (e.clientX - x) / v.zoom, cy: v.cy - (e.clientY - y) / v.zoom };
    void draw();
  };
  host.onpointerup = host.onpointercancel = () => { grab = null; };
  host.onwheel = (e) => {
    e.preventDefault();
    const [cw, ch] = size(), r = host.getBoundingClientRect();
    fitted = false;
    view = zoomAt(view, cw, ch, e.clientX - r.left, e.clientY - r.top, view.zoom * 2 ** (-e.deltaY / 400));
    void draw();
  };
  w.onkeydown = (e) => { if (e.key === '0') bFit.click(); else if (e.key === '1') actual(); else if (e.key === 'Escape') w.close(); };
  w.onresize = () => void draw();
  // sluit het hoofdvenster, dan gaat dit mee; sluit dit, dan ruimen we op
  const bye = () => w.close();
  window.addEventListener('beforeunload', bye);
  w.onpagehide = () => {
    window.removeEventListener('beforeunload', bye);
    clearTimeout(timer);
    stop();
    off();
    const t = tex;
    tex = null;
    if (!busy) t?.destroy();
    win = null;
    setUi({ rev: ui().rev + 1 });
  };
  attach();
}

/** Voor de zelftest: het document onder een punt van het tweede venster en de getekende kleur. */
export function secondProbe(fx: number, fy: number) {
  if (!secondOpen()) return null;
  const c = win!.document.querySelector('canvas')!;
  return { px: [...c.getContext('2d')!.getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data], w: c.width, h: c.height, zoom: win!.document.getElementById('z')!.textContent };
}
