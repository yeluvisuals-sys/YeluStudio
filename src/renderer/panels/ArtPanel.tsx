// Paneel Verlopen: kies een stijl en kleuren, met of zonder ruis. Het verloop is een vullaag die je
// altijd kunt blijven aanpassen; dezelfde regelaars staan ook bij Eigenschappen.
import { useEffect, useRef, useState } from 'react';
import { ART_LOOKS, ART_PALETTES, MAX_ART_COLORS, paletteFrom, surprise, withLook, type ArtFill, type ArtLook } from '../../core/art';
import { convertColor } from '../../core/color';
import { gradientCss } from '../../core/gradient';
import type { AdjustLayer, Layer } from '../../core/document';
import { run } from '../app/actions';
import { runTask, setUi, toast, useActiveDoc, useUi } from '../app/store';
import { Icon } from '../components/icons';
import { addArt } from '../doc/artOps';
import type { DocSession } from '../doc/session';
import { compile } from '../gpu/compositor';
import { renderArt } from '../gpu/artThumb';
import type { Gpu } from '../gpu/gpu';
import { NumSlider } from './NumSlider';

// voorbeelden één voor één, zodat schuiven op de foto voorgaat
let line: Promise<unknown> = Promise.resolve();

function ArtThumb({ gpu, art }: { gpu: Gpu | null; art: ArtFill }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(art);
  useEffect(() => {
    if (!gpu) return;
    let alive = true;
    const t = setTimeout(() => {
      line = line.then(async () => {
        if (!alive) return;
        try {
          const img = await renderArt(gpu, JSON.parse(key) as ArtFill, 128, 128);
          if (alive) ref.current?.getContext('2d')?.putImageData(img, 0, 0);
        } catch (e) {
          console.warn('voorbeeld van een verloop mislukt', e);
        }
      });
    }, 60);
    return () => { alive = false; clearTimeout(t); };
  }, [gpu, key]);
  return <span className="style-thumb" style={{ background: artCss(art.colors) }}><canvas ref={ref} width={128} height={128} /></span>;
}

export const artCss = (colors: string[]) => gradientCss(colors.map((hex, i) => ({ pos: i / Math.max(1, colors.length - 1), hex, alpha: 1 })));

/** De kleuren van de foto zelf, zonder de verlopen die er al op liggen. */
async function photoColors(d: DocSession): Promise<string[] | null> {
  const st = d.state;
  const bare = (ls: Layer[]): Layer[] => ls.filter((l) => !(l.kind === 'adjust' && l.adjust.type === 'fillArt')).map((l) => (l.kind === 'group' ? { ...l, children: bare(l.children) } : l));
  const sub = { ...st, layers: bare(st.layers), selection: null };
  const img = await d.compositor.readSmall(compile(sub, { fx: d.fx }), 160, 'verloop');
  if (!img) return null;
  const px = new Float32Array(img.data);
  for (let i = 0; i < px.length; i += 4) px.set(convertColor([px[i], px[i + 1], px[i + 2]], st.space, 'srgb'), i);
  return paletteFrom(px);
}

/** Alle keuzes. `set` met `step` = een losse stap in de geschiedenis in plaats van een sleepbeweging. */
export function ArtControls({ a, set, doc, compact = false }: { /** bij Eigenschappen: een keuzelijst in plaats van plaatjes */ compact?: boolean; a: ArtFill; set: (a: ArtFill, step?: 'look') => void; doc: DocSession | null }) {
  const gpu = useUi((s) => s.gpu);
  const [more, setMore] = useState(false);
  const colors = (c: string[]) => set({ ...a, colors: c });
  const pal = a.colors.join();
  return (
    <div className="art-controls">
      <div className="btn-row">
        <button title="Andere stijl, kleuren en vorm (Surprise me)" onClick={() => set(surprise(a), 'look')}>Verras me</button>
        <button title="Zelfde stijl en kleuren, andere vorm (New Shape)" onClick={() => set({ ...a, seed: 1 + Math.floor(Math.random() * 9999) }, 'look')}>Andere vorm</button>
      </div>
      {compact ? (
        <label className="adj-row" title="Style">
          <span>Stijl</span>
          <select value={a.look} onChange={(e) => set(withLook(a, e.target.value as ArtLook), 'look')}>
            {ART_LOOKS.map((l) => <option key={l.id} value={l.id} title={l.en}>{l.nl}</option>)}
          </select>
        </label>
      ) : (
        <>
          <h3 title="Style">Stijl</h3>
          <div className="look-cells" role="listbox" aria-label="Stijl van het verloop">
            {ART_LOOKS.map((l) => (
              <button key={l.id} type="button" role="option" aria-selected={l.id === a.look} className={l.id === a.look ? 'on' : ''} title={`${l.nl} (${l.en})`} data-art={l.id} onClick={() => set(l.id === a.look ? a : withLook(a, l.id), 'look')}>
                <ArtThumb gpu={gpu} art={{ ...(l.id === a.look ? a : withLook(a, l.id)), grainSize: 1 }} />
                <span>{l.nl}</span>
              </button>
            ))}
          </div>
        </>
      )}
      <h3 title="Noise">Ruis</h3>
      <div className="seg art-noise" role="radiogroup" aria-label="Ruis">
        {[false, true].map((v) => (
          <button key={String(v)} type="button" role="radio" aria-checked={a.noise === v} className={a.noise === v ? 'active' : ''} title={v ? 'With Noise' : 'Without Noise'} onClick={() => set({ ...a, noise: v })}>{v ? 'Met ruis' : 'Zonder ruis'}</button>
        ))}
      </div>
      {a.noise && (
        <>
          <NumSlider label="Sterkte" en="Noise Amount" min={1} max={100} value={a.grain} def={20} onChange={(v) => set({ ...a, grain: v })} />
          <NumSlider label="Korrel" en="Grain Size" min={1} max={10} step={0.5} value={a.grainSize} def={1} onChange={(v) => set({ ...a, grainSize: v })} />
          <label className="adj-check" title="Color Noise">
            <input type="checkbox" checked={a.grainColor} onChange={(e) => set({ ...a, grainColor: e.target.checked })} /> Gekleurde ruis
          </label>
        </>
      )}
      <h3 title="Colors">Kleuren</h3>
      <div className="art-palettes" role="listbox" aria-label="Kleurenpalet">
        {ART_PALETTES.map((p) => (
          <button key={p.nl} type="button" role="option" aria-selected={p.colors.join() === pal} className={p.colors.join() === pal ? 'on' : ''} title={`${p.nl} (${p.en})`} aria-label={p.nl} style={{ background: artCss(p.colors) }} onClick={() => colors([...p.colors])} />
        ))}
      </div>
      <div className="art-colors">
        {a.colors.map((c, i) => (
          <input key={i} type="color" value={c} title={`Kleur ${i + 1} van ${a.colors.length}, van donker naar licht`} aria-label={`Kleur ${i + 1}`} onChange={(e) => colors(a.colors.map((x, k) => (k === i ? e.target.value : x)))} />
        ))}
        <button className="icon-btn" title="Kleur erbij (Add Color)" aria-label="Kleur erbij" disabled={a.colors.length >= MAX_ART_COLORS} onClick={() => colors([...a.colors, '#ffffff'])}><Icon.plus size={14} /></button>
        <button className="icon-btn" title="Laatste kleur weg (Remove Color)" aria-label="Laatste kleur weg" disabled={a.colors.length <= 2} onClick={() => colors(a.colors.slice(0, -1))}><Icon.trash size={14} /></button>
      </div>
      <div className="btn-row">
        <button title="Licht en donker wisselen (Reverse)" onClick={() => colors([...a.colors].reverse())}>Omkeren</button>
        <button title="Neemt vijf kleuren uit je foto (Colors from Image)" disabled={!doc} onClick={() => doc && void runTask('Kleuren zoeken', async () => {
          const c = await photoColors(doc);
          if (c) colors(c);
          else toast('Er staat nog geen beeld in dit document om kleuren uit te halen.', 'info');
        })}>Kleuren uit foto</button>
      </div>
      <h3 title="Shape">Vorm</h3>
      <NumSlider label="Draaien" en="Angle" min={-180} max={180} value={a.angle} def={ART_LOOKS.find((l) => l.id === a.look)?.set.angle ?? 0} unit="°" onChange={(v) => set({ ...a, angle: v })} />
      <NumSlider label="Grootte" en="Scale" min={20} max={300} value={a.scale} def={100} unit="%" onChange={(v) => set({ ...a, scale: v })} />
      <NumSlider label="Vervorming" en="Liquify" min={0} max={100} value={a.warp} def={ART_LOOKS.find((l) => l.id === a.look)?.set.warp ?? 50} onChange={(v) => set({ ...a, warp: v })} />
      <NumSlider label="Zachtheid" en="Softness" min={0} max={100} value={a.soft} def={50} onChange={(v) => set({ ...a, soft: v })} />
      <button type="button" className="fold" aria-expanded={more} onClick={() => setMore(!more)}>{more ? '▾' : '▸'} Plaats</button>
      {more && (
        <>
          <NumSlider label="Links, rechts" en="Center X" min={-50} max={150} value={a.x} def={50} unit="%" onChange={(v) => set({ ...a, x: v })} />
          <NumSlider label="Boven, onder" en="Center Y" min={-50} max={150} value={a.y} def={50} unit="%" onChange={(v) => set({ ...a, y: v })} />
        </>
      )}
    </div>
  );
}

let gesture = 0;

export function ArtPanel() {
  const doc = useActiveDoc();
  const draft = useUi((s) => s.art);
  const l = doc?.activeLayer;
  const layer = l?.kind === 'adjust' && l.adjust.type === 'fillArt' ? (l as AdjustLayer) : null;
  const a = layer ? (layer.adjust as ArtFill) : draft;
  const add = (n: ArtFill) => {
    if (!doc) return toast('Open eerst een foto of maak een nieuw document.', 'info', 5000, { label: 'Nieuw document', run: () => run('file.new') });
    addArt(doc, n);
  };
  const set = (n: ArtFill, step?: 'look') => {
    setUi({ art: n });
    if (layer && doc) doc.setAdjust(layer.id, n, step ? null : `art:${layer.id}:${gesture}`);
    else if (step && doc) add(n);
  };
  return (
    <section className="styles-panel art-panel" onPointerDownCapture={() => gesture++} onKeyDownCapture={(e) => { if (e.key === 'Enter' || e.key === 'Tab') gesture++; }}>
      <p className="hint">{layer ? 'Je past het gekozen verloop aan.' : doc ? 'Klik op een stijl: het verloop komt als nieuwe laag in je beeld.' : 'Open een foto of maak een nieuw document, en klik op een stijl.'}</p>
      <div className="btn-row">
        {doc ? <button className="primary" title="Zet een nieuw verloop boven de gekozen laag (New Gradient Layer)" onClick={() => add(a)}>{layer ? 'Nog een verloop erbij' : 'Verloop toevoegen'}</button>
          : <button className="primary" title="New (Ctrl+N)" onClick={() => run('file.new')}>Nieuw document…</button>}
      </div>
      {layer && doc && (
        <label className="check" title="Toont het verloop alleen in de tekst, vorm of laag eronder (Clipping Mask)">
          <input type="checkbox" checked={layer.clipped} onChange={(e) => doc.setLayerProps(layer.id, { clipped: e.target.checked }, e.target.checked ? 'Uitknipmasker maken' : 'Uitknipmasker losmaken')} /> Alleen in de laag eronder
        </label>
      )}
      <ArtControls a={a} set={set} doc={doc} />
    </section>
  );
}
