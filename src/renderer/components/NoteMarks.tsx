// Notities op de foto: gekleurde speldjes. Klik opent de tekst, slepen verplaatst.
import { useEffect, useRef, useState } from 'react';
import { docToScreen } from '../../core/viewport';
import type { DocNote } from '../../core/document';
import { setUi, useUi } from '../app/store';
import type { DocSession } from '../doc/session';
import { deleteNote, NOTE_COLORS, patchNote } from '../doc/marks';
import { Icon } from './icons';

type Pt = [number, number];

export function NoteMarks({ doc, size, toDoc }: { doc: DocSession; size: [number, number]; toDoc: (e: { clientX: number; clientY: number }) => Pt }) {
  useUi((s) => s.rev);
  const show = useUi((s) => s.showNotes || s.tool === 'note');
  const open = useUi((s) => s.noteOpen);
  const [drag, setDrag] = useState<{ id: string; at: Pt; moved: boolean; from: Pt } | null>(null);
  const notes = doc.state.notes;
  if (!show || !notes?.length) return null;
  const place = (n: DocNote): Pt => docToScreen(doc.view, size[0], size[1], ...(drag?.id === n.id ? drag.at : ([n.x, n.y] as Pt)));
  const cur = notes.find((n) => n.id === open);
  return (
    <>
      {notes.map((n, i) => {
        const [x, y] = place(n);
        return (
          <button
            key={n.id}
            data-note={i + 1}
            className={`note-pin ${n.id === open ? 'on' : ''}`}
            title={n.text || 'Lege notitie'}
            style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -100%)`, color: n.color }}
            onPointerDown={(e) => { e.stopPropagation(); if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); setDrag({ id: n.id, at: [n.x, n.y], moved: false, from: [e.clientX, e.clientY] }); }}
            onPointerMove={(e) => {
              if (drag?.id !== n.id) return;
              e.stopPropagation();
              if (!drag.moved && Math.hypot(e.clientX - drag.from[0], e.clientY - drag.from[1]) < 4) return;
              const p = toDoc(e);
              setDrag({ ...drag, moved: true, at: [Math.max(0, Math.min(doc.state.width - 1, p[0])), Math.max(0, Math.min(doc.state.height - 1, p[1]))] });
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              if (drag?.moved) patchNote(doc, n.id, { x: drag.at[0], y: drag.at[1] }, 'Notitie verplaatsen');
              else setUi({ noteOpen: n.id === open ? null : n.id });
              setDrag(null);
            }}
          >
            <Icon.note size={22} />
          </button>
        );
      })}
      {cur && <NoteBox key={cur.id} doc={doc} note={cur} at={place(cur)} size={size} />}
    </>
  );
}

function NoteBox({ doc, note, at, size }: { doc: DocSession; note: DocNote; at: Pt; size: [number, number] }) {
  const [text, setText] = useState(note.text);
  const latest = useRef(text);
  latest.current = text;
  useEffect(() => setText(note.text), [note.text]);
  // ook bewaren als het vakje op een andere manier dichtgaat
  useEffect(() => () => patchNote(doc, note.id, { text: latest.current }), [doc, note.id]);
  const W = 240, H = 170;
  const left = Math.max(4, Math.min(size[0] - W - 4, at[0] + 14)), top = Math.max(4, Math.min(size[1] - H - 4, at[1] - 20));
  return (
    <div className="note-box" style={{ left, top, width: W }} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <header>
        {NOTE_COLORS.map((c) => <button key={c} className={`note-color ${c === note.color ? 'on' : ''}`} style={{ background: c }} title="Kleur van de notitie" onClick={() => patchNote(doc, note.id, { color: c })} />)}
        <span className="grow" />
        <button className="icon-btn" title="Notitie verwijderen (Delete Note)" onClick={() => { setUi({ noteOpen: null }); deleteNote(doc, note.id); }}><Icon.trash size={14} /></button>
        <button className="icon-btn" title="Sluiten (Esc)" onClick={() => setUi({ noteOpen: null })}>×</button>
      </header>
      <textarea autoFocus aria-label="Tekst van de notitie" placeholder="Schrijf iets bij deze plek" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => patchNote(doc, note.id, { text })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setUi({ noteOpen: null }); }} />
    </div>
  );
}
