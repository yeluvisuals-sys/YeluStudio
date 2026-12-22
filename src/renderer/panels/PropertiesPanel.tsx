// Eigenschappenpaneel: document, actieve laag en laagmasker.
import { useActiveDoc, setUi } from '../app/store';
import { run, spaceName } from '../app/actions';
import { BLEND_BY_ID } from '../../core/blend';
import { isFill } from '../../core/adjust';
import { AdjustProps } from './AdjustProps';
import { SmartProps } from './SmartProps';

export function PropertiesPanel() {
  const doc = useActiveDoc();
  if (!doc) return <div className="panel-empty">Geen document geopend.</div>;
  const st = doc.state;
  const l = doc.activeLayer;
  return (
    <div className="props-panel">
      {l?.kind === 'adjust' && <AdjustProps doc={doc} layer={l} />}
      <section>
        <h3 title="Document">Document</h3>
        <dl>
          <dt>Afmetingen</dt>
          <dd>
            {st.width} × {st.height} px
          </dd>
          <dt title="Working Space">Werkruimte</dt>
          <dd>{spaceName(st.space)}</dd>
          <dt title="Bit Depth">Bitdiepte</dt>
          <dd>16-bit kommagetal (float)</dd>
          <dt title="Source">Origineel</dt>
          <dd className="path" title={doc.sourcePath ?? ''}>{doc.sourcePath ? doc.sourcePath.split(/[\\/]/).pop() + ' (wordt nooit overschreven)' : '–'}</dd>
          <dt title="Project File">Projectbestand</dt>
          <dd className="path" title={doc.filePath ?? ''}>{doc.filePath ? doc.filePath.split(/[\\/]/).pop() : 'nog niet opgeslagen'}</dd>
          <dt title="Guides">Hulplijnen</dt>
          <dd>
            {st.guides.h.length} horizontaal, {st.guides.v.length} verticaal
          </dd>
        </dl>
        <div className="btn-row">
          <button onClick={() => setUi({ dialog: 'convert' })} title="Convert / Assign Profile">Kleurprofiel…</button>
          <button onClick={() => run('file.export')} title="Export">Exporteren…</button>
        </div>
      </section>
      {l && (
        <section>
          <h3 title={l.kind === 'group' ? 'Group' : l.kind === 'adjust' ? 'Adjustment Layer' : 'Layer'}>{l.kind === 'group' ? 'Groep' : l.kind === 'adjust' ? (isFill(l.adjust) ? 'Vullaag' : 'Aanpassingslaag') : 'Laag'}</h3>
          <dl>
            <dt>Naam</dt>
            <dd>
              <input key={l.id} className="text" defaultValue={l.name} onBlur={(e) => doc.renameLayer(l.id, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            </dd>
            <dt title="Visible">Zichtbaar</dt>
            <dd>
              <input type="checkbox" checked={l.visible} onChange={(e) => doc.setLayerProps(l.id, { visible: e.target.checked }, e.target.checked ? 'Laag tonen' : 'Laag verbergen')} />
            </dd>
            <dt title="Blend Mode">Overvloeien</dt>
            <dd>{l.blend === 'passThrough' ? 'Doorlaten' : BLEND_BY_ID[l.blend]?.nl}</dd>
            <dt title="Opacity">Dekking</dt>
            <dd>{Math.round(l.opacity * 100)} %</dd>
            {l.kind === 'pixel' && (
              <>
                <dt title="Clipping Mask">Uitknipmasker</dt>
                <dd>
                  <input type="checkbox" checked={!!l.clipped} onChange={() => run('layer.clip')} />
                </dd>
              </>
            )}
          </dl>
        </section>
      )}
      {l?.kind === 'pixel' && l.smart && <SmartProps doc={doc} layer={l} />}
      {l && (
        <section>
          <h3 title="Layer Mask">Laagmasker</h3>
          {l.mask ? (
            <>
              <dl>
                <dt title="Enabled">Actief</dt>
                <dd>
                  <input type="checkbox" checked={l.mask.enabled} onChange={() => run('layer.toggleMask')} />
                </dd>
                <dt title="Paint Target">Schilderen op</dt>
                <dd>
                  <select value={st.editMask ? 'mask' : 'layer'} onChange={(e) => doc.setUiState({ editMask: e.target.value === 'mask' })}>
                    <option value="layer">de laag</option>
                    <option value="mask">het masker</option>
                  </select>
                </dd>
                <dt title="Show Mask">Masker tonen</dt>
                <dd>
                  <input
                    type="checkbox"
                    checked={doc.maskViewLayer === l.id}
                    onChange={(e) => {
                      doc.maskViewLayer = e.target.checked ? l.id : null;
                      doc.emit();
                    }}
                  />
                </dd>
              </dl>
              <p className="hint">Zwart verbergt, wit toont. Schilder met grijstinten voor een zachte overgang.</p>
              <div className="btn-row">
                <button onClick={() => run('layer.invertMask')} title="Invert">Omkeren</button>
                <button onClick={() => run('layer.deleteMask')} title="Delete Mask">Verwijderen</button>
              </div>
            </>
          ) : (
            <div className="btn-row">
              <button onClick={() => run('layer.addMask')} title="Add Mask: Reveal All">Masker toevoegen</button>
              <button onClick={() => run('layer.addMaskHide')} title="Add Mask: Hide All">Masker (alles verbergen)</button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
