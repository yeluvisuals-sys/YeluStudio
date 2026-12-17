// Venster Laagstijl: effecten aan/uit links, instellingen van het gekozen effect rechts,
// met voorvertoning op het canvas. Toepassen legt het vast als één geschiedenisstap.
import { useEffect, useState } from 'react';
import { activeDoc, setUi, useUi } from '../app/store';
import { find, mapLayer, updateLayer, type Layer, type LayerStyle, type PixelLayer } from '../../core/document';
import { BLEND_MODES, type BlendMode } from '../../core/blend';
import { FX_LIST, defaultEffect, effectCount, type FxKey } from '../doc/layerStyles';
import { Floating, Slider } from './SelectionDialogs';

export function LayerStyleDialog() {
  const doc = activeDoc();
  const req = useUi((s) => s.styleDialog);
  const layerId = req?.layerId ?? doc?.activeLayer?.id ?? '';
  const orig = (() => {
    const f = doc && find(doc.history.current.layers, layerId);
    return f && f.layer.kind === 'pixel' ? f.layer : null;
  })();
  const [style, setStyle] = useState<LayerStyle>(() => structuredClone(orig?.style ?? {}));
  const [sel, setSel] = useState<FxKey>(() => req?.focus ?? (FX_LIST.find((f) => orig?.style?.[f.id]?.enabled)?.id ?? 'dropShadow'));

  // voorvertoning: de laag met deze stijl, zonder geschiedenisstap
  useEffect(() => {
    if (!doc || !orig) return;
    const t = setTimeout(() => {
      doc.previewLayers = mapLayer(doc.history.current.layers, layerId, (l) => ({ ...l, style }) as Layer);
      doc.emit();
    }, 60);
    return () => clearTimeout(t);
  }, [style]);
  useEffect(
    () => () => {
      if (doc) {
        doc.previewLayers = null;
        doc.emit();
      }
    },
    [],
  );

  if (!doc || !orig) return null;
  const close = () => setUi({ dialog: null, styleDialog: null });
  const apply = () => {
    doc.previewLayers = null;
    const clean: LayerStyle = {};
    for (const [k, v] of Object.entries(style)) if (v && v.enabled) (clean as Record<string, unknown>)[k] = v;
    const next = Object.keys(clean).length ? clean : undefined;
    if (JSON.stringify(next ?? null) !== JSON.stringify(orig.style ?? null)) doc.commit(updateLayer(doc.history.current, layerId, { style: next } as Partial<PixelLayer>), next ? 'Laagstijl' : 'Laagstijl wissen');
    else doc.emit();
    close();
  };
  const fx = style[sel] as Record<string, unknown> | undefined;
  const toggle = (k: FxKey, on: boolean) => {
    setStyle((s) => ({ ...s, [k]: { ...(s[k] ?? defaultEffect(k)), enabled: on } }));
    setSel(k);
  };
  const set = (k: string, v: unknown) => setStyle((s) => ({ ...s, [sel]: { ...(s[sel] ?? defaultEffect(sel)), enabled: true, [k]: v } }));
  const num = (k: string) => Number(fx?.[k] ?? (defaultEffect(sel) as unknown as Record<string, unknown>)[k]);
  const val = (k: string) => (fx?.[k] ?? (defaultEffect(sel) as unknown as Record<string, unknown>)[k]) as string | boolean;
  const has = (k: string) => k in defaultEffect(sel);
  const info = FX_LIST.find((f) => f.id === sel)!;
  return (
    <Floating title="Laagstijl" en="Layer Style" onClose={close}>
      <div className="form">
      <div className="fx-dialog">
        <ul className="fx-list" role="listbox" aria-label="Effecten">
          {FX_LIST.map((f) => (
            <li key={f.id} className={sel === f.id ? 'active' : ''} title={f.en} onClick={() => setSel(f.id)}>
              <input type="checkbox" checked={!!style[f.id]?.enabled} onClick={(e) => e.stopPropagation()} onChange={(e) => toggle(f.id, e.target.checked)} aria-label={f.nl} />
              <span>{f.nl}</span>
            </li>
          ))}
        </ul>
        <div className="fx-form">
          <h3 title={info.en}>{info.nl}</h3>
          {has('color') && (
            <label className="slider" title="Kleur (Color)">
              <span className="slider-label">Kleur</span>
              <input type="color" value={String(val('color'))} onChange={(e) => set('color', e.target.value)} />
            </label>
          )}
          {has('from') && (
            <>
              <label className="slider" title="Beginkleur (Start Color)">
                <span className="slider-label">Van</span>
                <input type="color" value={String(val('from'))} onChange={(e) => set('from', e.target.value)} />
              </label>
              <label className="slider" title="Eindkleur (End Color)">
                <span className="slider-label">Naar</span>
                <input type="color" value={String(val('to'))} onChange={(e) => set('to', e.target.value)} />
              </label>
            </>
          )}
          {has('blend') && (
            <label className="slider" title="Overvloeimodus (Blend Mode)">
              <span className="slider-label">Overvloeien</span>
              <select value={String(val('blend'))} onChange={(e) => set('blend', e.target.value as BlendMode)}>
                {BLEND_MODES.map((b) => (
                  <option key={b.id} value={b.id} title={b.en}>
                    {b.nl}
                  </option>
                ))}
              </select>
            </label>
          )}
          {has('opacity') && <Slider label="Dekking" en="Opacity" value={Math.round(num('opacity') * 100)} min={0} max={100} unit="%" onChange={(v) => set('opacity', v / 100)} />}
          {has('position') && (
            <label className="slider" title="Positie (Position)">
              <span className="slider-label">Positie</span>
              <select value={String(val('position'))} onChange={(e) => set('position', e.target.value)}>
                <option value="outside" title="Outside">Buiten</option>
                <option value="inside" title="Inside">Binnen</option>
                <option value="center" title="Center">Midden</option>
              </select>
            </label>
          )}
          {has('angle') && <Slider label="Hoek" en="Angle" value={num('angle')} min={-180} max={180} unit="°" onChange={(v) => set('angle', v)} />}
          {has('altitude') && <Slider label="Hoogte" en="Altitude" value={num('altitude')} min={0} max={90} unit="°" onChange={(v) => set('altitude', v)} />}
          {has('distance') && <Slider label="Afstand" en="Distance" value={num('distance')} min={0} max={500} unit="px" onChange={(v) => set('distance', v)} />}
          {has('spread') && <Slider label={sel.startsWith('inner') ? 'Smoren' : 'Spreiden'} en={sel.startsWith('inner') ? 'Choke' : 'Spread'} value={Math.round(num('spread') * 100)} min={0} max={100} unit="%" onChange={(v) => set('spread', v / 100)} />}
          {has('depth') && <Slider label="Diepte" en="Depth" value={num('depth')} min={1} max={1000} unit="%" onChange={(v) => set('depth', v)} />}
          {has('size') && <Slider label="Grootte" en="Size" value={num('size')} min={sel === 'stroke' ? 1 : 0} max={250} unit="px" onChange={(v) => set('size', v)} />}
          {has('soften') && <Slider label="Verzachten" en="Soften" value={num('soften')} min={0} max={16} unit="px" onChange={(v) => set('soften', v)} />}
          {has('highlight') && <Slider label="Licht" en="Highlight Opacity" value={Math.round(num('highlight') * 100)} min={0} max={100} unit="%" onChange={(v) => set('highlight', v / 100)} />}
          {has('shadow') && <Slider label="Schaduw" en="Shadow Opacity" value={Math.round(num('shadow') * 100)} min={0} max={100} unit="%" onChange={(v) => set('shadow', v / 100)} />}
          {has('down') && (
            <label className="check" title="Richting omlaag (Direction Down)">
              <input type="checkbox" checked={!!val('down')} onChange={(e) => set('down', e.target.checked)} />
              Ingedrukt (omlaag)
            </label>
          )}
          {has('reverse') && (
            <label className="check" title="Omkeren (Reverse)">
              <input type="checkbox" checked={!!val('reverse')} onChange={(e) => set('reverse', e.target.checked)} />
              Omkeren
            </label>
          )}
        </div>
      </div>
      <p className="hint">{effectCount(style)} effect{effectCount(style) === 1 ? '' : 'en'} aan. De effecten volgen de vorm van de laag en blijven altijd aan te passen.</p>
      <footer>
        <button type="button" onClick={() => setStyle({ ...style, [sel]: defaultEffect(sel) })} title="Standaardwaarden van dit effect (Reset)">
          Standaard
        </button>
        <span className="spacer" />
        <button type="button" onClick={close}>
          Annuleren
        </button>
        <button type="button" className="primary" onClick={apply}>
          Toepassen
        </button>
      </footer>
      </div>
    </Floating>
  );
}
