// Vensters Vullen (Fill), Selectie omlijnen (Stroke) en Vorige bewerking afzwakken (Fade).
import { useEffect, useRef, useState } from 'react';
import { bgWorking, fgWorking } from '../app/actions';
import { convertColor, hexToRgb } from '../../core/color';
import { newId, updateLayer, insertLayer, find, type Layer, type MaskTileRef, type TileRef } from '../../core/document';
import type { BlendMode } from '../../core/blend';
import { activeDoc, runTask, setUi, toast, ui, useUi } from '../app/store';
import { fadeSource, fadeTiles, fillArea, outlineArea, type StrokeWhere } from '../doc/fillOps';
import { layerToSelection } from '../doc/layerTools';
import type { DocSession } from '../doc/session';
import { NumSlider } from '../panels/NumSlider';
import { PatternGrid } from '../panels/AdjustEditors';
import { BlendSelect } from './BlendSelect';
import { Floating } from './SelectionDialogs';

const close = () => setUi({ dialog: null });

const WITH = [
  ['fg', 'Voorgrondkleur', 'Foreground Color'], ['bg', 'Achtergrondkleur', 'Background Color'], ['color', 'Andere kleur', 'Color'],
  ['white', 'Wit', 'White'], ['gray', '50 % grijs', '50% Gray'], ['black', 'Zwart', 'Black'], ['pattern', 'Patroon', 'Pattern'],
] as const;

export function FillDialog() {
  const d = activeDoc();
  const o = useUi((s) => s.fillOpts);
  const set = (p: Partial<typeof o>) => setUi({ fillOpts: { ...o, ...p } });
  if (!d) return null;
  const apply = () => {
    close();
    const hex = { color: o.color, white: '#ffffff', black: '#000000', gray: '#808080' };
    const src = o.with === 'pattern' ? { pattern: o.pattern, scale: o.scale } : { color: o.with === 'fg' ? fgWorking() : o.with === 'bg' ? bgWorking() : convertColor(hexToRgb(hex[o.with]), 'srgb', d.state.space) };
    void runTask('Vullen', () => fillArea(d, src, { mode: o.mode, opacity: o.opacity, keepAlpha: o.keepAlpha, label: 'Vullen' }), false);
  };
  return (
    <Floating title="Vullen" en="Fill" onClose={close}>
      <div className="form">
        <p className="hint">{d.state.selection ? 'Vult de selectie.' : 'Er is geen selectie: de hele laag wordt gevuld.'}</p>
        <label title="Contents">
          Vullen met
          <select value={o.with} onChange={(e) => set({ with: e.target.value as typeof o.with })}>
            {WITH.map(([id, nl, en]) => <option key={id} value={id} title={en}>{nl}</option>)}
          </select>
        </label>
        {o.with === 'color' && <label title="Color">Kleur<input type="color" value={o.color} onChange={(e) => set({ color: e.target.value })} /></label>}
        {o.with === 'pattern' && (
          <>
            <PatternGrid cur={o.pattern} onPick={(pattern) => set({ pattern })} />
            <NumSlider label="Schaal" en="Scale" min={5} max={400} value={Math.round(o.scale * 100)} def={100} unit="%" onChange={(v) => set({ scale: v / 100 })} />
          </>
        )}
        <BlendSelect form value={o.mode} onChange={(mode) => set({ mode })} />
        <NumSlider label="Dekking" en="Opacity" min={1} max={100} value={Math.round(o.opacity * 100)} def={100} unit="%" onChange={(v) => set({ opacity: v / 100 })} />
        <label className="check" title="Preserve Transparency"><input type="checkbox" checked={o.keepAlpha} onChange={(e) => set({ keepAlpha: e.target.checked })} /> Doorzichtige delen leeg laten</label>
        <footer>
          <button onClick={close}>Annuleren</button>
          <button className="primary" onClick={apply}>Vullen</button>
        </footer>
      </div>
    </Floating>
  );
}

const WHERE: [StrokeWhere, string, string][] = [['inside', 'Binnenkant', 'Inside'], ['center', 'Midden', 'Center'], ['outside', 'Buitenkant', 'Outside']];

async function strokeSelection(d: DocSession, o: ReturnType<typeof ui>['strokeOpts'], signal?: AbortSignal) {
  const st = d.history.current;
  const color = o.color ? convertColor(hexToRgb(o.color), 'srgb', st.space) : fgWorking();
  let sel = st.selection ?? null;
  if (!sel) {
    // zonder selectie: de rand van wat er op de laag staat
    if (!st.activeLayerId) return;
    await layerToSelection(d, st.activeLayerId, 'layer', 'replace', signal);
    sel = d.history.current.selection ?? null;
    if (sel) d.commit({ ...d.history.current, selection: null }, 'Omlijnen');
  }
  const area = sel && (await outlineArea(d, sel, o.width, o.where, signal));
  if (!area) throw new Error('Er is geen rand om te omlijnen: de laag is leeg of vult de hele foto. Maak een selectie of kies Binnenkant.');
  if (o.newLayer) {
    const cur = d.history.current, f = find(cur.layers, cur.activeLayerId);
    const nl: Layer = { kind: 'pixel', id: newId('l'), name: 'Omlijning', visible: true, opacity: 1, blend: 'normal', clipped: false, mask: null, tiles: {} };
    d.commit({ ...cur, layers: insertLayer(cur.layers, f?.parent?.id ?? null, f?.index ?? 0, nl), activeLayerId: nl.id, editMask: false }, 'Omlijnen');
  }
  await fillArea(d, { color }, { area, mode: o.mode, opacity: o.opacity, label: 'Omlijnen' });
}

export function StrokeDialog() {
  const d = activeDoc();
  const o = useUi((s) => s.strokeOpts);
  const fg = useUi((s) => s.fg);
  const set = (p: Partial<typeof o>) => setUi({ strokeOpts: { ...o, ...p } });
  if (!d) return null;
  const apply = () => {
    if (!o.newLayer) {
      const why = d.canPaint();
      if (why) return void toast(why, 'warning');
    }
    close();
    void runTask('Omlijnen', (_p, signal) => d.atomic('Omlijnen', () => strokeSelection(d, o, signal)));
  };
  return (
    <Floating title={d.state.selection ? 'Selectie omlijnen' : 'Laag omlijnen'} en="Stroke" onClose={close}>
      <div className="form">
        <NumSlider label="Breedte" en="Width" min={1} max={250} value={o.width} def={3} unit="px" onChange={(width) => set({ width })} />
        <label title="Color">Kleur<input type="color" value={o.color ?? fg} onChange={(e) => set({ color: e.target.value })} /></label>
        <label title="Location">
          Plaats
          <select value={o.where} onChange={(e) => set({ where: e.target.value as StrokeWhere })}>
            {WHERE.map(([id, nl, en]) => <option key={id} value={id} title={en}>{nl}</option>)}
          </select>
        </label>
        <BlendSelect form value={o.mode} onChange={(mode) => set({ mode })} />
        <NumSlider label="Dekking" en="Opacity" min={1} max={100} value={Math.round(o.opacity * 100)} def={100} unit="%" onChange={(v) => set({ opacity: v / 100 })} />
        <label className="check" title="De lijn komt op een eigen laag, zodat je ze later nog kunt aanpassen"><input type="checkbox" checked={o.newLayer} onChange={(e) => set({ newLayer: e.target.checked })} /> Op een nieuwe laag</label>
        <footer>
          <button onClick={close}>Annuleren</button>
          <button className="primary" onClick={apply}>Omlijnen</button>
        </footer>
      </div>
    </Floating>
  );
}

export function FadeDialog() {
  const d = activeDoc();
  const [src] = useState(() => (d ? fadeSource(d) : ''));
  const [opacity, setOpacity] = useState(100);
  const [mode, setMode] = useState<BlendMode>('normal');
  const run = useRef(0);
  const ok = typeof src === 'object' && d;
  useEffect(() => {
    if (!ok) { if (typeof src === 'string' && src) toast(src, 'warning'); close(); }
    return () => { run.current = -1; if (ok) d.previewLayerTiles(src.layerId, undefined); };
  }, []);
  useEffect(() => {
    if (!ok) return;
    const n = ++run.current;
    const t = setTimeout(async () => {
      const tiles = await fadeTiles(d, src, mode, opacity / 100);
      if (run.current === n) d.previewLayerTiles(src.layerId, tiles as Record<string, TileRef>, src.mask);
      else d.tiles.release(src.keys.map((k) => tiles[k]).filter((r): r is string => typeof r === 'string'));
    }, 40);
    return () => clearTimeout(t);
  }, [opacity, mode]);
  if (!ok) return null;
  const apply = () => {
    run.current = -1;
    d.previewLayerTiles(src.layerId, undefined);
    close();
    if (opacity === 100 && mode === 'normal') return;
    void runTask('Afzwakken', async () => {
      const tiles = await fadeTiles(d, src, mode, opacity / 100);
      const st = d.history.current, l = find(st.layers, src.layerId)!.layer;
      d.commit(updateLayer(st, l.id, src.mask ? { mask: { ...l.mask!, tiles: tiles as Record<string, MaskTileRef> } } : { tiles: tiles as Record<string, TileRef> }), `Afgezwakt: ${src.label}`);
    }, false);
  };
  return (
    <Floating title={`Afzwakken: ${src.label}`} en="Fade" onClose={close}>
      <div className="form">
        <NumSlider label="Sterkte" en="Opacity" min={0} max={100} value={opacity} def={100} unit="%" onChange={setOpacity} />
        <BlendSelect form value={mode} onChange={setMode} />
        <footer>
          <button onClick={close}>Annuleren</button>
          <button className="primary" onClick={apply}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}
