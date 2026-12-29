// De lijst met laagstijlen als plaatjes: in het paneel Stijlen (klik = toepassen op de gekozen lagen)
// en op de bladzijde Stijlen van het venster Laagstijl.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LayerStyle } from '../../core/document';
import { strokeWidth } from '../../core/sparkles';
import { previewLook, previewStyle, squareShape } from '../../core/stylePreview';
import type { Look } from '../doc/chromeLooks';
import { exportStyles, loadStyles } from '../app/psFiles';
import { saveStyles } from '../app/library';
import { runTask, toast, useUi } from '../app/store';
import { STYLE_GROUPS, type StylePreset } from '../doc/stylePresets';
import { Icon } from './icons';

const shapes = new Map<string, Float32Array>();
/** Een vette letter als vorm: daarop zie je een stijl beter dan op een vlak. */
function letter(n: number, size = 0.86): Float32Array {
  const hit = shapes.get('a' + n);
  if (hit) return hit;
  const c = new OffscreenCanvas(n, n), g = c.getContext('2d', { willReadFrequently: true })!;
  g.font = `900 ${n * size}px "Segoe UI Black", "Arial Black", Geist, sans-serif`;
  g.textAlign = 'center';
  const m = g.measureText('A');
  g.fillText('A', n / 2, n / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  const px = g.getImageData(0, 0, n, n).data, out = new Float32Array(n * n);
  for (let i = 0; i < out.length; i++) out[i] = px[i * 4 + 3] / 255;
  shapes.set('a' + n, out);
  return out;
}

const urls = new WeakMap<object, string>();
// één plaatje per keer, zodat een lijst met honderden stijlen het venster niet ophoudt
let line: Promise<unknown> = Promise.resolve();
const next = () => new Promise<void>((r) => setTimeout(r, 0));

function draw(style: LayerStyle, fill: number | undefined, n: number, shape: Float32Array): string {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  c.getContext('2d')!.putImageData(new ImageData(previewStyle({ style, fill, w: n, h: n, shape }), n, n), 0, 0);
  return c.toDataURL();
}

export function StyleThumb({ p }: { p: StylePreset }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState(() => urls.get(p.style) ?? '');
  useEffect(() => {
    const hit = urls.get(p.style);
    if (hit) return setUrl(hit);
    let alive = true;
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting)) return;
      io.disconnect();
      line = line.then(async () => {
        await next();
        if (!alive) return;
        let u = ' ';
        try {
          u = draw(p.style, p.fillOpacity, 96, letter(96));
        } catch (e) {
          console.warn('voorbeeld van een stijl mislukt', e);
        }
        urls.set(p.style, u);
        if (alive) setUrl(u);
      });
    });
    io.observe(ref.current!);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [p.style, p.fillOpacity]);
  return <span ref={ref} className="style-thumb">{url.trim() && <img src={url} alt="" draggable={false} />}</span>;
}

/** Voorbeeld van een stijl met lagen: één letter op zwart. */
export function LookThumb({ look }: { look: Look }) {
  const [url, setUrl] = useState(() => urls.get(look) ?? '');
  useEffect(() => {
    if (urls.has(look)) return;
    let alive = true;
    line = line.then(async () => {
      await next();
      if (!alive) return;
      const n = 192, shape = letter(n, 0.72), c = document.createElement('canvas');
      c.width = c.height = n;
      try {
        c.getContext('2d')!.putImageData(new ImageData(previewLook({ ...look, w: n, h: n, shape, scale: strokeWidth(shape, n, n) / 100 }), n, n), 0, 0);
        urls.set(look, c.toDataURL());
      } catch (e) {
        console.warn('voorbeeld van een stijl mislukt', e);
        urls.set(look, ' ');
      }
      if (alive) setUrl(urls.get(look)!);
    });
    return () => void (alive = false);
  }, [look]);
  return <span className="style-thumb on-black">{url.trim() && <img src={url} alt="" draggable={false} />}</span>;
}

/** Voorbeeldvakje in het venster Laagstijl. */
export function StyleSwatch({ style, fill }: { style: LayerStyle; fill: number }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const n = 128;
        let sq = shapes.get('s' + n);
        if (!sq) shapes.set('s' + n, (sq = squareShape(n, n)));
        setUrl(draw(style, fill, n, sq));
      } catch {
        setUrl('');
      }
    }, 60);
    return () => clearTimeout(t);
  }, [style, fill]);
  return <span className="style-swatch" title="Zo ziet de stijl eruit op een vlak (Preview)">{url && <img src={url} alt="" />}</span>;
}

export function StyleGrid({ onPick, current }: { onPick: (p: StylePreset) => void; /** de id die nu gekozen is */ current?: string }) {
  const own = useUi((s) => s.styles);
  const [text, setText] = useState('');
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const [edit, setEdit] = useState<string | null>(null);
  const groups = useMemo(() => {
    const mine = new Map<string, StylePreset[]>();
    for (const p of own) {
      const g = p.group || 'Eigen stijlen';
      mine.set(g, [...(mine.get(g) ?? []), p]);
    }
    return [...[...mine].map(([nl, list]) => ({ nl, en: 'My Styles', list, mine: true })), ...STYLE_GROUPS.map((g) => ({ ...g, mine: false }))];
  }, [own]);
  const q = text.trim().toLowerCase();
  const cur = own.find((p) => p.id === current);
  return (
    <div className="style-grid">
      <div className="style-tools">
        <input type="search" aria-label="Stijl zoeken" placeholder="Stijl zoeken" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="button" title="Stijlbestanden uit Photoshop laden, .asl (Import Styles)" onClick={() => void loadStyles().catch((e) => toast(String(e?.message ?? e), 'error'))}><Icon.folderOpen size={14} /> Laden…</button>
      </div>
      {cur && (edit === cur.id ? (
        <form className="btn-row" onSubmit={(e) => { e.preventDefault(); const name = new FormData(e.currentTarget).get('n')!.toString().trim().slice(0, 80); if (name) void saveStyles(own.map((p) => (p.id === cur.id ? { ...p, name } : p))); setEdit(null); }}>
          <input name="n" data-esc autoFocus defaultValue={cur.name} aria-label="Naam van de stijl" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setEdit(null); } }} />
          <button type="submit">Naam bewaren</button>
        </form>
      ) : (
        <div className="btn-row">
          <button type="button" title="Rename Style" onClick={() => setEdit(cur.id)}>Naam wijzigen</button>
          <button type="button" title="Delete Style" onClick={() => { const before = own; void saveStyles(own.filter((p) => p.id !== cur.id)); toast(`Stijl ${cur.name} verwijderd.`, 'info', 6000, { label: 'Terugzetten', run: () => void saveStyles(before) }); }}>Verwijderen</button>
        </div>
      ))}
      {groups.map((g) => {
        const list = q ? g.list.filter((p) => p.name.toLowerCase().includes(q)) : g.list;
        if (!list.length) return null;
        const open = !!q || !shut[g.nl];
        return (
          <section key={(g.mine ? 'm:' : '') + g.nl}>
            <h3 title={g.en}>
              <button type="button" className="fold" aria-expanded={open} onClick={() => setShut({ ...shut, [g.nl]: open })}>{open ? <Icon.chevronDown size={12} /> : <Icon.chevronRight size={12} />}{g.nl}</button>
              {g.mine && <button type="button" className="icon-btn" title={`${g.nl} bewaren als bestand voor Photoshop, .asl (Export Styles)`} onClick={() => void runTask('Stijlen bewaren', () => exportStyles(g.list, g.nl))}><Icon.exportFile size={13} /></button>}
              {g.mine && <button type="button" className="icon-btn" title={`Alle stijlen van ${g.nl} verwijderen (Delete Group)`} onClick={() => { const before = own; void saveStyles(own.filter((p) => !g.list.includes(p))); toast(`${g.nl} verwijderd.`, 'info', 6000, { label: 'Terugzetten', run: () => void saveStyles(before) }); }}><Icon.trash size={13} /></button>}
            </h3>
            {open && (
              <div className="style-cells" role="listbox" aria-label={g.nl}>
                {list.map((p) => (
                  <button key={p.id} type="button" role="option" aria-selected={p.id === current} className={p.id === current ? 'on' : ''} title={p.name} data-style={p.id} onClick={() => onPick(p)}>
                    <StyleThumb p={p} />
                    <span>{p.name}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
