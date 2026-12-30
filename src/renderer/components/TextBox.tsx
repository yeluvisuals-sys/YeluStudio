// Het tekstvak op het canvas tijdens het typen. Het staat precies waar de tekst komt, meegedraaid
// en meegeschaald met de weergave. De regels komen uit dezelfde opbouw als de getekende laag.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { setUi, ui, useUi } from '../app/store';
import type { DocSession } from '../doc/session';
import { docToScreen } from '../../core/viewport';
import type { TextInfo, TextRunStyle, TextStyle } from '../../core/document';
import { drawn, layoutLines, placeText, replaceText, styleAt, type Line } from '../../core/textLayout';
import { cssFeatures } from '../../core/textFeatures';
import { canvasMeasure, fontCss, loadTextFonts } from '../doc/textOps';
import { cancelTextEdit, commitTextEdit, styleTextEdit } from './textTool';

/** Plaats in de tekst van een punt in de DOM. */
function offsetOf(host: HTMLElement, node: Node, off: number): number {
  if (node === host) {
    const l = host.children[off] as HTMLElement | undefined;
    return l ? Number(l.dataset.s) : Number((host.lastElementChild as HTMLElement | null)?.dataset.e ?? 0);
  }
  let line = node instanceof HTMLElement ? node : node.parentElement!;
  while (line.parentElement && line.parentElement !== host) line = line.parentElement;
  const r = document.createRange();
  r.setStart(line, 0);
  r.setEnd(node, off);
  return Number(line.dataset.s ?? 0) + r.toString().length;
}

/** Punt in de DOM voor een plaats in de tekst. */
function pointOf(host: HTMLElement, at: number): [Node, number] {
  let line: HTMLElement | null = null;
  for (const l of Array.from(host.children) as HTMLElement[]) if (Number(l.dataset.s) <= at) line = l;
  if (!line) return [host, 0];
  let rest = at - Number(line.dataset.s);
  for (const sp of Array.from(line.childNodes)) {
    const t = sp.firstChild;
    if (!t) continue;
    if (rest <= t.textContent!.length) return [t, rest];
    rest -= t.textContent!.length;
  }
  return [line, 0];
}

/** Opmaak van een stuk op het scherm, gelijk aan hoe het getekend wordt. */
function dress(el: HTMLElement, s: TextRunStyle) {
  const { px, up } = drawn(s);
  el.style.font = fontCss(s as TextStyle, px);
  el.style.letterSpacing = `${s.tracking}px`;
  el.style.color = s.color;
  if (up) Object.assign(el.style, { position: 'relative', top: `${-up}px` });
  if (s.caps === 'all') el.style.textTransform = 'uppercase';
  else if (s.caps === 'small') el.style.fontVariantCaps = 'small-caps';
  if (s.feat) el.style.fontFeatureSettings = cssFeatures(s.feat);
  if (s.underline || s.strike) Object.assign(el.style, { textDecoration: `${s.underline ? 'underline' : ''} ${s.strike ? 'line-through' : ''}`, textDecorationThickness: '0.06em', textUnderlineOffset: '0.1em', textDecorationSkipInk: 'none' });
}

function build(host: HTMLElement, info: TextInfo, lines: Line[], mark: [number, number] | null) {
  let bottom = 0;
  host.replaceChildren(
    ...lines.map((l) => {
      const div = document.createElement('div');
      div.dataset.s = String(l.start);
      div.dataset.e = String(l.end);
      div.dataset.hard = l.hard ? '1' : '';
      div.style.font = fontCss(l.big as TextStyle);
      div.style.lineHeight = `${l.lh}px`;
      div.style.blockSize = `${l.lh}px`;
      if (l.ws) div.style.wordSpacing = `${l.ws}px`;
      const above = l.top - bottom;
      bottom = l.top + l.lh;
      if (above) div.style.marginBlockStart = `${above}px`;
      if (info.box) {
        div.style.paddingLeft = `${l.left}px`;
        div.style.paddingRight = `${info.indentR ?? 0}px`;
      }
      for (const p of l.pieces) {
        // een selectie blijft zichtbaar terwijl de optiebalk de aandacht heeft
        const cuts = mark ? [p.start, Math.min(p.end, Math.max(p.start, mark[0])), Math.min(p.end, Math.max(p.start, mark[1])), p.end] : [p.start, p.end];
        for (let k = 0; k + 1 < cuts.length; k++) {
          if (cuts[k + 1] <= cuts[k]) continue;
          const s = document.createElement('span');
          dress(s, p.s);
          s.style.lineHeight = '0';
          if (mark && k === 1) s.style.background = 'rgba(80,140,255,0.55)';
          s.textContent = info.content.slice(cuts[k], cuts[k + 1]);
          if ((p.s.hs ?? 100) !== 100) {
            // bredere of smallere letters: het stuk krijgt zijn echte breedte en wordt erin uitgerekt
            const w = canvasMeasure.width(s.textContent, p.s);
            Object.assign(s.style, { display: 'inline-block', width: `${w}px`, transform: `scaleX(${p.s.hs! / 100})`, transformOrigin: '0 0', whiteSpace: 'pre', letterSpacing: `${p.s.tracking / (p.s.hs! / 100)}px` });
          }
          if (l.hyphen && p === l.pieces[l.pieces.length - 1] && cuts[k + 1] === p.end) s.className = 'hy';
          div.append(s);
        }
      }
      if (!l.pieces.length) div.append(document.createElement('br'));
      return div;
    }),
  );
}

export function TextBox({ doc, size }: { doc: DocSession; size: [number, number] }) {
  const te = useUi((s) => s.textEdit);
  useUi((s) => s.rev);
  const ref = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState(false);
  const composing = useRef(false);
  // een meegeleverd lettertype komt pas binnen bij het eerste gebruik: dan opnieuw meten
  const [fontsRev, setFontsRev] = useState(0);
  useEffect(() => {
    const again = () => setFontsRev((n) => n + 1);
    document.fonts.addEventListener('loadingdone', again);
    return () => document.fonts.removeEventListener('loadingdone', again);
  }, []);
  // letterfuncties en afbreekpatronen komen er ook pas bij als ze nodig zijn
  const need = te ? JSON.stringify([te.info.hyphen, !!te.info.warp, !!te.info.fit, te.info.font, te.info.bold, te.info.italic, te.info.feat, te.info.runs?.map((r) => [r.s?.font, r.s?.bold, r.s?.italic, r.s?.feat])]) : '';
  useEffect(() => {
    const cur = ui().textEdit;
    if (cur && need) loadTextFonts(cur.info).then(() => setFontsRev((n) => n + 1), () => {});
  }, [need]);
  const undo = useRef<{ info: TextInfo; sel: [number, number] }[]>([]);
  const redo = useRef<{ info: TextInfo; sel: [number, number] }[]>([]);
  const key = te ? `${te.docId}:${te.layerId ?? 'new'}:${te.info.x}:${te.info.y}` : '';
  useEffect(() => {
    undo.current = [];
    redo.current = [];
    // na de muisklik op het canvas, anders neemt die de focus weer af
    const id = setTimeout(() => ref.current?.focus(), 0);
    return () => clearTimeout(id);
  }, [key]);

  const edit = (info: TextInfo, sel: [number, number]) => {
    const cur = ui().textEdit;
    if (!cur) return;
    undo.current.push({ info: cur.info, sel: cur.sel });
    if (undo.current.length > 300) undo.current.shift();
    redo.current = [];
    setUi({ textEdit: { ...cur, info, sel } });
  };
  const step = (from: typeof undo, to: typeof undo) => {
    const cur = ui().textEdit, s = from.current.pop();
    if (!cur || !s) return;
    to.current.push({ info: cur.info, sel: cur.sel });
    setUi({ textEdit: { ...cur, ...s } });
  };

  // typen, wissen en plakken gaan rechtstreeks in de tekst zelf; het scherm volgt daaruit
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    const before = (e: InputEvent) => {
      const cur = ui().textEdit;
      if (!cur || e.inputType === 'insertCompositionText') return;
      e.preventDefault();
      const n = cur.info.content.length;
      const r = e.getTargetRanges()[0];
      let [a, b] = r ? [offsetOf(host, r.startContainer, r.startOffset), offsetOf(host, r.endContainer, r.endOffset)] : cur.sel;
      if (a > b) [a, b] = [b, a];
      const put = (t: string) => edit(replaceText(cur.info, a, b, t), [a + t.length, a + t.length]);
      if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') put('\n');
      else if (e.inputType.startsWith('insert')) {
        const t = (e.data ?? e.dataTransfer?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n');
        if (t) put(t);
      } else if (e.inputType.startsWith('delete')) {
        // op de grens van een teruggelopen regel is het bereik leeg: dan één teken
        if (a === b) e.inputType.endsWith('Forward') ? (b = Math.min(n, b + 1)) : (a = Math.max(0, a - 1));
        if (a < b) put('');
      }
    };
    // dode toetsen (´ + e) en andere invoermethodes: de browser typt, daarna overnemen
    const start = () => { composing.current = true; };
    const end = () => {
      composing.current = false;
      const cur = ui().textEdit;
      if (!cur) return;
      let text = '';
      const kids = Array.from(host.children) as HTMLElement[];
      kids.forEach((l, i) => { text += l.textContent + (l.dataset.hard && i < kids.length - 1 ? '\n' : ''); });
      const old = cur.info.content;
      let a = 0;
      while (a < old.length && a < text.length && old[a] === text[a]) a++;
      let z = 0;
      while (z < old.length - a && z < text.length - a && old[old.length - 1 - z] === text[text.length - 1 - z]) z++;
      const caret = text.length - z;
      shown.current = '';
      edit(replaceText(cur.info, a, old.length - z, text.slice(a, caret)), [caret, caret]);
    };
    host.addEventListener('beforeinput', before);
    host.addEventListener('compositionstart', start);
    host.addEventListener('compositionend', end);
    return () => {
      host.removeEventListener('beforeinput', before);
      host.removeEventListener('compositionstart', start);
      host.removeEventListener('compositionend', end);
    };
  }, [key]);

  useEffect(() => {
    const change = () => {
      const host = ref.current, s = getSelection(), cur = ui().textEdit;
      if (!host || !cur || composing.current || !s?.rangeCount || document.activeElement !== host || !host.contains(s.anchorNode)) return;
      const r = s.getRangeAt(0);
      const a = offsetOf(host, r.startContainer, r.startOffset), b = offsetOf(host, r.endContainer, r.endOffset);
      if (a === cur.sel[0] && b === cur.sel[1]) return;
      caret.current = [a, b];
      setUi({ textEdit: { ...cur, sel: caret.current } });
    };
    document.addEventListener('selectionchange', change);
    return () => document.removeEventListener('selectionchange', change);
  }, []);

  const select = (sel: [number, number]) => {
    const host = ref.current;
    if (!host) return;
    caret.current = sel;
    const [an, ao] = pointOf(host, sel[0]), [bn, bo] = pointOf(host, sel[1]);
    getSelection()!.setBaseAndExtent(an, ao, bn, bo);
  };
  const live = te && te.docId === doc.id ? te : null;
  const zoom = doc.view.zoom;
  const onPath = !!live?.info.path;
  // tekst op een pad typ je in een gewoon veld; de letters zelf staan al op het pad
  const flat = (i: TextInfo): TextInfo => ({ ...i, path: undefined, box: undefined, align: 'left', leading: 1.4, size: 16 / zoom, tracking: 0, color: '#ffffff', font: 'Segoe UI', runs: undefined, warp: undefined, feat: undefined, underline: false, strike: false, caps: undefined, pos: undefined, shift: 0, hs: undefined });
  const shownInfo = live ? (onPath ? flat(live.info) : live.info) : null;
  const lines = shownInfo ? layoutLines(shownInfo, canvasMeasure) : [];
  const shown = useRef('');
  /** laatste selectie die op het scherm staat; enkel een nieuwe uit de app wordt gezet */
  const caret = useRef<[number, number] | null>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host || !live || !shownInfo || composing.current) return;
    const mark = !focus && live.sel[1] > live.sel[0] ? live.sel : null;
    const sig = JSON.stringify([key, shownInfo, mark, fontsRev]);
    const fresh = sig !== shown.current;
    if (fresh) {
      build(host, shownInfo, lines, mark);
      shown.current = sig;
    }
    if (document.activeElement !== host) return;
    if (!fresh && caret.current === live.sel) return;
    select(live.sel);
  });
  if (!live || !shownInfo) {
    shown.current = '';
    return null;
  }

  const i = live.info;
  const v = doc.view;
  const at = (x: number, y: number) => docToScreen(v, size[0], size[1], x, y);
  const [sx, sy] = at(i.x, i.y);
  const lh = lines[0].lh;
  const align = shownInfo.align.startsWith('justify') ? 'left' : (shownInfo.align as 'left' | 'center' | 'right');
  const pre = i.vertical ? `translate(calc(-100% + ${lh / 2}px), 0)` : i.box || onPath ? '' : align === 'center' ? 'translate(-50%, 0)' : align === 'right' ? 'translate(-100%, 0)' : '';
  const frame = `translate(${sx}px, ${sy}px) rotate(${v.rotation}rad) scale(${v.zoom})`;
  const style: React.CSSProperties = {
    position: 'absolute',
    left: 0,
    top: 0,
    transformOrigin: '0 0',
    transform: `${frame} ${pre}`,
    textAlign: align,
    writingMode: i.vertical ? 'vertical-rl' : 'horizontal-tb',
    textOrientation: i.vertical ? 'upright' : undefined,
    width: i.box ?? 'max-content',
    minWidth: i.vertical ? lh : lines[0].big.size * 0.3,
    minHeight: i.vertical ? lines[0].big.size : lh,
    outline: `${1.5 / v.zoom}px dashed rgba(120,170,255,0.9)`,
    outlineOffset: onPath ? 6 / v.zoom : 0,
    background: onPath ? 'rgba(20,20,24,0.92)' : 'transparent',
    whiteSpace: 'pre',
    caretColor: onPath ? '#fff' : styleAt(i, Math.max(0, live.sel[0] - 1)).color,
    marginTop: onPath ? 14 : 0,
    zIndex: 5,
  };
  return (
    <>
      {onPath && placeText(i, canvasMeasure).glyphs.map((g, k) => {
        const [gx, gy] = at(g.x, g.y);
        const { asc, desc } = canvasMeasure.metrics(g.style);
        return (
          <span key={k} className="path-glyph" style={{ font: fontCss(g.style as TextStyle), lineHeight: `${asc + desc}px`, color: g.style.color, transform: `translate(${gx}px, ${gy}px) rotate(${v.rotation + g.a}rad) scale(${v.zoom}) translate(-50%, ${-asc}px)` }}>{g.s}</span>
        );
      })}
      <div
        ref={ref}
        className="text-box"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline
        aria-label="Tekst"
        spellCheck={false}
        title="Tekst typen. Ctrl+Enter of ergens anders klikken: toepassen. Esc: annuleren."
        style={style}
        onFocus={() => {
          // meteen zetten: anders meldt de browser eerst zijn eigen beginplaats
          select(live.sel);
          setFocus(true);
        }}
        onBlur={() => setFocus(false)}
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
          if (e.key === 'Escape') cancelTextEdit();
          else if (e.key === 'Enter' && ctrl) void commitTextEdit();
          else if (ctrl && k === 'z') e.shiftKey ? step(redo, undo) : step(undo, redo);
          else if (ctrl && k === 'y') step(redo, undo);
          else if (ctrl && (k === 'b' || k === 'i')) {
            const s = styleAt(i, live.sel[0]);
            styleTextEdit(k === 'b' ? { bold: !s.bold } : { italic: !s.italic });
          } else return;
          e.preventDefault();
        }}
      />
      {!!i.box && (
        <div
          className="text-grip"
          title="Breedte van het tekstvak slepen (Text Box)"
          style={{ transform: `${frame} translate(${i.box}px, ${(lines[lines.length - 1].top + lines[lines.length - 1].lh) / 2}px) scale(${1 / v.zoom}) translate(-50%, -50%)` }}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            e.stopPropagation();
            const dx = (e.movementX * Math.cos(v.rotation) + e.movementY * Math.sin(v.rotation)) / v.zoom;
            const cur = ui().textEdit;
            if (cur?.info.box) setUi({ textEdit: { ...cur, info: { ...cur.info, box: Math.max(8, cur.info.box + dx) } } });
          }}
          onPointerUp={(e) => e.stopPropagation()}
        />
      )}
    </>
  );
}
