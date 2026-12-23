// Knoppen onder Niveaus en Curven: zwart, neutraal of wit aanwijzen in de foto, en de curve verslepen op de foto zelf.
import { useEffect, useRef, useState } from 'react';
import { compile } from '../gpu/compositor';
import type { DocSession } from '../doc/session';
import type { Layer } from '../../core/document';
import type { PickKind } from '../../core/tonePick';
import { setUi, toast, ui, useUi, type PickDrag } from '../app/store';
import { Icon } from '../components/icons';

/** De lagen die onder een laag liggen, met de groepen eromheen. */
function below(ls: Layer[], id: string): Layer[] | null {
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    if (l.id === id) return ls.slice(i + 1);
    const c = l.kind === 'group' ? below(l.children, id) : null;
    if (c) return [{ ...l, children: c } as Layer, ...ls.slice(i + 1)];
  }
  return null;
}

/** De kleur in de foto zoals ze bij deze aanpassingslaag binnenkomt (gemiddelde van 5 × 5 pixels). */
export async function colorUnder(d: DocSession, id: string, x: number, y: number): Promise<[number, number, number] | null> {
  const st = d.state;
  if (x < 0 || y < 0 || x >= st.width || y >= st.height) return null;
  const c = await d.compositor.samplePixel(compile({ ...st, layers: below(st.layers, id) ?? [] }, { fx: d.fx }), x, y, 5);
  return c[3] > 0.01 ? [c[0], c[1], c[2]] : null;
}

type Mode = PickKind | 'drag';
const KINDS: { id: PickKind; nl: string; en: string; color: string }[] = [
  { id: 'black', nl: 'Zwart', en: 'Set Black Point: klik op wat zwart moet zijn', color: '#000' },
  { id: 'gray', nl: 'Neutraal', en: 'Set Gray Point: klik op wat kleurloos grijs moet zijn', color: '#888' },
  { id: 'white', nl: 'Wit', en: 'Set White Point: klik op wat wit moet zijn', color: '#fff' },
];

export function TonePick({ doc, layerId, onPick, onDrag }: { doc: DocSession; layerId: string; onPick: (k: PickKind, c: [number, number, number]) => void; onDrag?: (c: [number, number, number]) => { move: (dy: number) => void; up: () => void } }) {
  const [mode, setMode] = useState<Mode | null>(null);
  const mine = useRef<unknown>(null);
  const on = useUi((s) => !!s.pickHandler && s.pickHandler === mine.current) ? mode : null;
  // de nieuwste instellingen van de laag gelden, ook als er intussen iets verschoven is
  const cb = useRef({ onPick, onDrag });
  cb.current = { onPick, onDrag };
  const stop = () => {
    if (mine.current && ui().pickHandler === mine.current) setUi({ pickHandler: null });
    mine.current = null;
  };
  useEffect(() => stop, []);
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      stop();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [on]);
  const start = (m: Mode) => {
    if (on === m) return stop();
    const h = (x: number, y: number): PickDrag | void => {
      const col = colorUnder(doc, layerId, x, y);
      if (m !== 'drag') {
        void col.then((c) => (c ? cb.current.onPick(m, c) : toast('Klik op een plek binnen de foto.', 'warning')));
        return;
      }
      // de muis kan al bewegen of los zijn voor de kleur gemeten is
      let g: { move: (dy: number) => void; up: () => void } | null = null, dy = 0, done = false;
      void col.then((c) => {
        if (!c) return;
        g = cb.current.onDrag!(c);
        if (dy) g.move(dy);
        if (done) g.up();
      });
      return {
        move: (_dx, v) => ((dy = v), g?.move(v)),
        up: () => ((done = true), g?.up()),
      };
    };
    mine.current = h;
    setMode(m);
    setUi({ pickHandler: h });
  };
  return (
    <div className="tone-pick" role="group" aria-label="Aanwijzen in de foto">
      {onDrag && (
        <button className={on === 'drag' ? 'on' : ''} aria-pressed={on === 'drag'} title="Curve verslepen op de foto (On-image Adjustment): klik een plek aan en sleep omhoog voor lichter, omlaag voor donkerder" onClick={() => start('drag')}>
          <Icon.hand /> Slepen
        </button>
      )}
      {KINDS.map((k) => (
        <button key={k.id} className={on === k.id ? 'on' : ''} aria-pressed={on === k.id} title={k.en} onClick={() => start(k.id)}>
          <i style={{ background: k.color }} /> {k.nl}
        </button>
      ))}
    </div>
  );
}
