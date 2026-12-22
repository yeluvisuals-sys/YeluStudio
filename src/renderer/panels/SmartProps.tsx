// Eigenschappen van een slim object: de slimme filters (aan/uit, aanpassen, weghalen) en de
// transformatie die zonder kwaliteitsverlies te herstellen is.
import type { DocSession } from '../doc/session';
import type { PixelLayer, SmartFilter } from '../../core/document';
import { runTask, setUi } from '../app/store';
import { run } from '../app/actions';
import { FILTERS } from '../app/filters';
import { renderSmart, updateSmartFilters } from '../doc/filterOps';
import { updateLayer, type SmartObject } from '../../core/document';

/** Zoekt bij een opgeslagen filter de bijpassende schuifjes terug (zelfde filter en instellingen). */
function specOf(f: SmartFilter) {
  return FILTERS.find((s) => s.id === f.spec) ?? FILTERS.find((s) => s.id === f.params.filter);
}

export function SmartProps({ doc, layer }: { doc: DocSession; layer: PixelLayer }) {
  const smart = layer.smart!;
  const change = (fn: (fs: SmartFilter[]) => SmartFilter[], label: string) => runTask(label, (pr, signal) => updateSmartFilters(doc, layer.id, fn, label, pr, signal));
  const edit = (f: SmartFilter) => {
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
              <button className="icon-btn" title="Slim filter verwijderen (Delete Smart Filter)" onClick={() => change((fs) => fs.filter((x) => x.id !== f.id), `${f.name} verwijderen`)}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="btn-row">
        {!layer.text && !layer.shape && (
          <button onClick={() => run('layer.editContents')} title="Open de oorspronkelijke pixels als apart document (Edit Contents)">Inhoud bewerken</button>
        )}
        <button disabled={!smart.transform} onClick={resetTransform} title="Reset Transform">Transformatie herstellen</button>
        <button onClick={() => run('layer.rasterize')} title="Rasterize Layer">Rasteren</button>
      </div>
    </section>
  );
}
