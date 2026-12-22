// Lettertype kiezen: lijst met voorbeeld en zoekveld. Een naam die er niet in staat maar wel op de
// computer is geïnstalleerd, kan je gewoon intypen.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FONT_GROUPS } from '../doc/fonts';

export function FontPicker({ value, onPick }: { value: string; onPick: (font: string) => void }) {
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);

  const q = query.trim().toLowerCase();
  const groups = FONT_GROUPS.map((g) => ({ ...g, fonts: g.fonts.filter((f) => f.toLowerCase().includes(q)) })).filter((g) => g.fonts.length);
  if (q && !FONT_GROUPS.some((g) => g.fonts.some((f) => f.toLowerCase() === q))) groups.push({ group: 'Zelf geïnstalleerd op deze computer', fonts: [query.trim()] });
  const flat = groups.flatMap((g) => g.fonts);

  const show = () => {
    const r = btn.current!.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const maxHeight = Math.min(560, Math.max(below, above));
    setQuery('');
    setAt(Math.max(0, FONT_GROUPS.flatMap((g) => g.fonts).indexOf(value)));
    setOpen({ left: Math.max(8, Math.min(r.left, window.innerWidth - 408)), top: below >= above || below >= 560 ? r.bottom + 4 : Math.max(8, r.top - 4 - maxHeight), maxHeight });
  };
  const pick = (f: string | undefined) => {
    if (!f) return;
    setOpen(null);
    btn.current?.focus();
    if (f !== value) onPick(f);
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [open]);
  useEffect(() => {
    if (open) pop.current?.querySelector('.font-row.at')?.scrollIntoView({ block: 'nearest' });
  }, [open, at, query]);

  return (
    <>
      <button ref={btn} type="button" className="font-btn" aria-haspopup="listbox" aria-expanded={!!open} title={`Lettertype: ${value} (Font Family)`} onClick={() => (open ? setOpen(null) : show())}>
        <span>{value}</span>▾
      </button>
      {open && createPortal(
        <div ref={pop} className="font-pop" style={open} onClick={(e) => e.stopPropagation()}>
          <input
            autoFocus
            value={query}
            aria-label="Lettertype zoeken"
            placeholder="Zoek een lettertype"
            onChange={(e) => {
              setQuery(e.target.value);
              setAt(0);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'ArrowDown') setAt(Math.min(flat.length - 1, at + 1));
              else if (e.key === 'ArrowUp') setAt(Math.max(0, at - 1));
              else if (e.key === 'Enter') pick(flat[at]);
              else if (e.key === 'Escape') {
                setOpen(null);
                btn.current?.focus();
              } else return;
              e.preventDefault();
            }}
          />
          <div className="font-list" role="listbox" aria-label="Lettertypes">
            {groups.map((g) => (
              <div key={g.group} role="group" aria-label={g.group}>
                <div className="font-group">{g.group}</div>
                {g.fonts.map((f) => {
                  const i = flat.indexOf(f);
                  return (
                    <div key={f} role="option" aria-selected={f === value} title={f} className={`font-row${i === at ? ' at' : ''}${f === value ? ' on' : ''}`} onPointerMove={() => i !== at && setAt(i)} onClick={() => pick(f)}>
                      <span className="name">{f}</span>
                      <span className="sample" style={{ fontFamily: `"${f.replace(/"/g, '')}", sans-serif` }}>Voorbeeld 123</span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
