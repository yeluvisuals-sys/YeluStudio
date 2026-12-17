// Het tekstvak op het canvas tijdens het typen. Het staat precies waar de tekst komt, meegedraaid
// en meegeschaald met de weergave.
import { useEffect, useRef } from 'react';
import { useUi } from '../app/store';
import type { DocSession } from '../doc/session';
import { docToScreen } from '../../core/viewport';
import { fontCss, lineHeight } from '../doc/textOps';
import { cancelTextEdit, commitTextEdit, updateTextEdit } from './textTool';

export function TextBox({ doc, size }: { doc: DocSession; size: [number, number] }) {
  const te = useUi((s) => s.textEdit);
  useUi((s) => s.rev);
  const ref = useRef<HTMLTextAreaElement>(null);
  const key = te ? `${te.docId}:${te.layerId ?? 'new'}:${te.info.x}:${te.info.y}` : '';
  useEffect(() => {
    // na de muisklik op het canvas, anders neemt die de focus weer af
    const id = setTimeout(() => {
      const t = ref.current;
      if (!t) return;
      t.focus();
      t.setSelectionRange(t.value.length, t.value.length);
    }, 0);
    return () => clearTimeout(id);
  }, [key]);
  if (!te || te.docId !== doc.id) return null;
  const i = te.info;
  const v = doc.view;
  const [sx, sy] = docToScreen(v, size[0], size[1], i.x, i.y);
  const lh = lineHeight(i);
  const pre = i.vertical ? `translate(calc(-100% + ${lh / 2}px), 0)` : i.align === 'center' ? 'translate(-50%, 0)' : i.align === 'right' ? 'translate(-100%, 0)' : '';
  const style: React.CSSProperties = {
    position: 'absolute',
    left: 0,
    top: 0,
    transformOrigin: '0 0',
    transform: `translate(${sx}px, ${sy}px) rotate(${v.rotation}rad) scale(${v.zoom}) ${pre}`,
    font: fontCss(i),
    lineHeight: `${lh}px`,
    letterSpacing: `${i.tracking}px`,
    color: i.color,
    textAlign: i.align,
    writingMode: i.vertical ? 'vertical-rl' : 'horizontal-tb',
    textOrientation: i.vertical ? 'upright' : undefined,
    fieldSizing: 'content',
    minWidth: i.vertical ? lh : i.size * 0.3,
    minHeight: i.vertical ? i.size : lh,
    padding: 0,
    margin: 0,
    border: 'none',
    outline: `${1.5 / v.zoom}px dashed rgba(120,170,255,0.9)`,
    background: 'transparent',
    resize: 'none',
    overflow: 'hidden',
    whiteSpace: 'pre',
    caretColor: i.color,
    zIndex: 5,
  } as React.CSSProperties;
  return (
    <textarea
      ref={ref}
      className="text-box"
      spellCheck={false}
      wrap="off"
      value={i.content}
      title="Tekst typen. Ctrl+Enter of ergens anders klikken: toepassen. Esc: annuleren."
      style={style}
      onChange={(e) => updateTextEdit({ content: e.target.value })}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          cancelTextEdit();
        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          void commitTextEdit();
        }
      }}
    />
  );
}
