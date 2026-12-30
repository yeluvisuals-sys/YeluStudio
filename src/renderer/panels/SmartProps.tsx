// Eigenschappen van een slim object: de slimme filters (aan/uit, aanpassen, weghalen) en de
// transformatie die zonder kwaliteitsverlies te herstellen is.
import { useState } from 'react';
import type { DocSession } from '../doc/session';
import type { PixelLayer, SmartFilter } from '../../core/document';
import { panels, runTask, setUi, toast, useUi } from '../app/store';
import { embedLinked, linkState, updateLinked } from '../doc/linkOps';
import { chooseTool } from '../app/tools';
import { BLEND_GROUPS, type BlendMode } from '../../core/blend';
import { invertTiles } from '../app/ai';
import { setSelection } from '../doc/selectionOps';
import { Icon } from '../components/icons';
import { LazySlider } from './NumSlider';
import { run } from '../app/actions';
import { FILTERS } from '../app/filters';
import { finishFilterMask, paintFilterMask, renderSmart, updateSmartFilters } from '../doc/filterOps';
import { allTileKeys, updateLayer, type SmartObject } from '../../core/document';

/** Zoekt bij een opgeslagen filter de bijpassende schuifjes terug (zelfde filter en instellingen). */
function specOf(f: SmartFilter) {
  return FILTERS.find((s) => s.id === f.spec) ?? FILTERS.find((s) => s.id === f.params.filter);
}

const LINK_STATE = { ok: 'Bij', changed: 'Gewijzigd sinds de laatste keer', missing: 'Niet gevonden' };

/** Het bestand waaraan een slim object gekoppeld is. */
function LinkedProps({ doc, layer }: { doc: DocSession; layer: PixelLayer }) {
  useUi((s) => s.links);
  const linked = layer.smart!.linked!;
  const state = linkState(doc, linked);
  const relink = async () => {
    const path = (await window.yelu.openImageDialog(true))?.[0];
    if (path) await runTask('Opnieuw koppelen', (p, s) => updateLinked(doc, [layer.id], path, p, s));
  };
  return (
    <div className="linked-props">
      <dl>
        <dt title="Linked File">Bestand</dt>
        <dd className="path" title={linked.path}>{linked.path.split(/[\\/]/).pop()}</dd>
        <dt title="Status">Toestand</dt>
        <dd className={state === 'ok' ? '' : 'warn'}>{LINK_STATE[state]}</dd>
      </dl>
      <div className="btn-row">
        <button disabled={state !== 'changed'} title="Update Modified Content" onClick={() => runTask('Gekoppelde inhoud bijwerken', (p, s) => updateLinked(doc, [layer.id], undefined, p, s))}>Bijwerken</button>
        <button title="Relink to File" onClick={() => void relink()}>Opnieuw koppelen…</button>
        <button title="Embed Linked: het bestand is daarna niet meer nodig" onClick={() => embedLinked(doc, layer)}>Insluiten</button>
      </div>
    </div>
  );
}

export function SmartProps({ doc, layer }: { doc: DocSession; layer: PixelLayer }) {
  const smart = layer.smart!;
  const change = (fn: (fs: SmartFilter[]) => SmartFilter[], label: string) => runTask(label, (pr, signal) => updateSmartFilters(doc, layer.id, fn, label, pr, signal));
  const [open, setOpen] = useState<string | null>(null);
  const patch = (f: SmartFilter, p: Partial<SmartFilter>, label: string) => change((fs) => fs.map((x) => (x.id === f.id ? { ...x, ...p } : x)), label);
  const painting = doc.state.quickMask?.filter;
  const fromSelection = (f: SmartFilter) => {
    const sel = doc.state.selection;
    if (!sel) return toast('Maak eerst een selectie; die wordt dan het masker van dit filter.', 'info');
    void patch(f, { mask: { tiles: sel.tiles, fill: 0, enabled: true } }, 'Filtermasker uit selectie');
  };
  const invert = async (f: SmartFilter) => {
    const m = f.mask!;
    await patch(f, { mask: { ...m, tiles: await invertTiles(doc, m.tiles), fill: 1 - m.fill } }, 'Filtermasker omkeren');
  };
  const load = async (f: SmartFilter) => {
    const m = f.mask!;
    // een selectie heeft buiten haar tegels waarde 0
    const whole = m.fill ? Object.fromEntries(allTileKeys(doc.state).map((k) => [k, { solid: m.fill }])) : {};
    setSelection(doc, { tiles: { ...whole, ...m.tiles } }, 'Filtermasker als selectie');
  };
  const paint = (f: SmartFilter) => {
    paintFilterMask(doc, layer.id, f);
    setUi({ fg: '#000000', bg: '#ffffff' });
    chooseTool('brush');
  };
  const edit = (f: SmartFilter) => {
    if (f.params.filter === 'design') return panels.show('design');
    const spec = specOf(f);
    if (!spec) return;
    const values = f.values;
    setUi({ dialog: 'filter', filterDialog: { id: spec.id, layerId: layer.id, filterId: f.id, values } });
  };
  const resetTransform = () =>
    runTask('Transformatie herstellen', async (pr, signal) => {
      const s: SmartObject = { ...smart, transform: null };
      const tiles = await renderSmart(doc, s, pr, signal);
      doc.commit(updateLayer(doc.history.current, layer.id, { smart: s, tiles } as Partial<PixelLayer>), 'Transformatie herstellen');
    });
  return (
    <section>
      <h3 title="Smart Object">Slim object</h3>
      <p className="hint">De oorspronkelijke pixels blijven bewaard. Transformeren (Ctrl+T) en filters kosten hier geen kwaliteit en blijven aan te passen.</p>
      {smart.linked && <LinkedProps doc={doc} layer={layer} />}
      <h4 title="Smart Filters">Slimme filters</h4>
      {smart.filters.length === 0 ? (
        <p className="hint">Nog geen. Kies een filter in het menu Filter.</p>
      ) : (
        <ul className="smart-filters">
          {[...smart.filters].reverse().map((f) => (
            <li key={f.id} className={f.enabled ? '' : 'off'}>
              <input type="checkbox" title="Filter aan/uit (Toggle Smart Filter)" checked={f.enabled} onChange={() => change((fs) => fs.map((x) => (x.id === f.id ? { ...x, enabled: !x.enabled } : x)), f.enabled ? `${f.name} uitzetten` : `${f.name} aanzetten`)} />
              <button className="link" title="Instellingen aanpassen (Edit Smart Filter)" onClick={() => edit(f)}>
                {f.name}
              </button>
              {f.mask && <span className={`badge ${f.mask.enabled ? '' : 'off'}`} title="Dit filter heeft een masker (Filter Mask)">masker</span>}
              <button className="icon-btn" aria-expanded={open === f.id} title="Masker, dekking en overvloeien (Filter Mask and Blending Options)" onClick={() => setOpen(open === f.id ? null : f.id)}>
                {open === f.id ? <Icon.chevronDown size={14} /> : <Icon.chevronRight size={14} />}
              </button>
              <button className="icon-btn" title="Slim filter verwijderen (Delete Smart Filter)" onClick={() => change((fs) => fs.filter((x) => x.id !== f.id), `${f.name} verwijderen`)}>
                ✕
              </button>
              {open === f.id && (
                <div className="filter-opts">
                  <LazySlider label="Dekking" en="Opacity" min={0} max={100} def={100} unit="%" value={Math.round((f.opacity ?? 1) * 100)} onChange={(v) => patch(f, { opacity: v < 100 ? v / 100 : undefined }, 'Dekking filter')} />
                  <label className="slider" title="Overvloeimodus (Mode)">
                    <span className="slider-label">Overvloeien</span>
                    <select value={f.blend ?? 'normal'} onChange={(e) => patch(f, { blend: e.target.value === 'normal' ? undefined : (e.target.value as BlendMode) }, 'Overvloeimodus filter')}>
                      {BLEND_GROUPS.map((g, i) => <optgroup key={i} label="──────────">{g.filter((b) => b.id !== 'dissolve').map((b) => <option key={b.id} value={b.id} title={b.en}>{b.nl}</option>)}</optgroup>)}
                    </select>
                  </label>
                  {painting?.filterId === f.id ? (
                    <>
                      <p className="hint">Rood is waar het filter niet werkt. Schilder met zwart om weg te nemen, met wit om terug te brengen.</p>
                      <div className="btn-row"><button className="primary" onClick={() => runTask('Filtermasker', (p, s) => finishFilterMask(doc, p, s))}>Masker toepassen</button></div>
                    </>
                  ) : (
                    <div className="btn-row">
                      <button disabled={!!doc.state.quickMask} title="Schilder waar het filter werkt (Filter Mask)" onClick={() => paint(f)}>Masker schilderen</button>
                      <button title="De selectie wordt het masker (Filter Mask from Selection)" onClick={() => fromSelection(f)}>Uit selectie</button>
                      {f.mask && (
                        <>
                          <button title="Invert" onClick={() => void invert(f)}>Omkeren</button>
                          <button title="Load as Selection" onClick={() => void load(f)}>Als selectie</button>
                          <button title="Enable/Disable Filter Mask" onClick={() => patch(f, { mask: { ...f.mask!, enabled: !f.mask!.enabled } }, f.mask!.enabled ? 'Filtermasker uitzetten' : 'Filtermasker aanzetten')}>{f.mask.enabled ? 'Uitzetten' : 'Aanzetten'}</button>
                          <button title="Delete Filter Mask" onClick={() => patch(f, { mask: undefined }, 'Filtermasker verwijderen')}>Masker verwijderen</button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="btn-row">
        {!layer.text && !layer.shape && (
          <button onClick={() => run('layer.editContents')} title="Open de oorspronkelijke pixels als apart document (Edit Contents)">{smart.linked ? 'Bestand openen' : 'Inhoud bewerken'}</button>
        )}
        <button disabled={!smart.transform} onClick={resetTransform} title="Reset Transform">Transformatie herstellen</button>
        <button onClick={() => run('layer.rasterize')} title="Rasterize Layer">Rasteren</button>
      </div>
    </section>
  );
}
