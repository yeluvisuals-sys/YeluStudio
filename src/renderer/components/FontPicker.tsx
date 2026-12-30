// Lettertype kiezen: lijst met voorbeeld, stijlknoppen en zoekveld. Een naam die er niet in staat maar wel op de
// computer is geïnstalleerd, kan je gewoon intypen.
import { memo, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FONT_GROUPS, similarFonts } from '../doc/fonts';

/** Eén regel; memo, want bij honderden regels mag de muis bewegen niet alles opnieuw opbouwen. */
const Row = memo(function Row({ font, i, at, on, hover, pick }: { font: string; i: number; at: boolean; on: boolean; hover: (i: number) => void; pick: (f: string) => void }) {
  return (
    <div role="option" aria-selected={on} title={font} className={`font-row${at ? ' at' : ''}${on ? ' on' : ''}`} onPointerMove={() => hover(i)} onClick={() => pick(font)}>
      <span className="name">{font}</span>
      <span className="sample" style={{ fontFamily: `"${font.replace(/"/g, '')}", sans-serif` }}>Voorbeeld 123</span>
    </div>
  );
});

export function FontPicker({ value, onPick }: { value: string; onPick: (font: string) => void }) {
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const [style, setStyle] = useState('');
  const byKey = useRef(true);

  const q = query.trim().toLowerCase();
  // zoeken gaat altijd door alle stijlen
  const groups = FONT_GROUPS.filter((g) => q || !style || g.group === style).map((g) => ({ ...g, fonts: g.fonts.filter((f) => f.toLowerCase().includes(q)) })).filter((g) => g.fonts.length);
  const like = similarFonts(q);
  if (like) {
    const shown = new Set(groups.flatMap((g) => g.fonts));
    groups.push({ group: `Lijkt op ${like.name}`, fonts: like.fonts.filter((f) => !shown.has(f)) });
  }
  if (q && !FONT_GROUPS.some((g) => g.fonts.some((f) => f.toLowerCase() === q))) groups.push({ group: 'Zelf geïnstalleerd op deze computer', fonts: [query.trim()] });
  const flat = groups.flatMap((g) => g.fonts);

  const show = () => {
    const r = btn.current!.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const maxHeight = Math.min(560, Math.max(below, above));
    setQuery('');
    setStyle('');
    byKey.current = true;
    setAt(Math.max(0, FONT_GROUPS.flatMap((g) => g.fonts).indexOf(value)));
    setOpen({ left: Math.max(8, Math.min(r.left, window.innerWidth - 408)), top: below >= above || below >= 560 ? r.bottom + 4 : Math.max(8, r.top - 4 - maxHeight), maxHeight });
  };
  const pick = (f: string | undefined) => {
    if (!f) return;
    setOpen(null);
    btn.current?.focus();
    if (f !== value) onPick(f);
  };

  // vaste functies voor de regels
  const last = useRef(pick);
  last.current = pick;
  const [rowPick] = useState(() => (f: string) => last.current(f));
  const [rowHover] = useState(() => (i: number) => {
    byKey.current = false;
    setAt(i);
  });

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [open]);
  useEffect(() => {
    if (open && byKey.current) pop.current?.querySelector('.font-row.at')?.scrollIntoView({ block: 'nearest' });
  }, [open, at, query, style]);

  let n = 0;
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
              byKey.current = true;
              setQuery(e.target.value);
              setAt(0);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              byKey.current = true;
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
          <div className="font-styles" role="group" aria-label="Stijl">
            {['', ...FONT_GROUPS.map((g) => g.group)].map((g) => (
              <button
                key={g}
                type="button"
                aria-pressed={!q && style === g}
                className={!q && style === g ? 'active' : ''}
                onClick={() => {
                  byKey.current = true;
                  setQuery('');
                  setStyle(g);
                  setAt(0);
                  pop.current?.querySelector('input')?.focus();
                }}
              >
                {g || 'Alle'}
              </button>
            ))}
          </div>
          <div className="font-list" role="listbox" aria-label="Lettertypes">
            {groups.map((g) => (
              <div key={g.group} role="group" aria-label={g.group}>
                <div className="font-group">{g.group}</div>
                {g.fonts.map((f) => {
                  const i = n++;
                  return <Row key={f} font={f} i={i} at={i === at} on={f === value} hover={rowHover} pick={rowPick} />;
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
