// Eigenschappenpaneel: document, actieve laag en laagmasker.
import { flatten } from '../../core/path';
import { NumSlider } from './NumSlider';
import { VMASK } from '../doc/session';
import { chooseTool } from '../app/tools';
import { useActiveDoc, setUi, runTask } from '../app/store';
import { setArtboard } from '../doc/artboards';
import type { DocSession } from '../doc/session';
import type { Artboard, Layer, VectorMask } from '../../core/document';
import { run, spaceName } from '../app/actions';
import { BLEND_BY_ID } from '../../core/blend';
import { isFill } from '../../core/adjust';
import { AdjustProps } from './AdjustProps';
import { SmartProps } from './SmartProps';
import { ShapeProps } from './ShapeProps';
import { TextProps } from './TextProps';

function ArtboardProps({ doc, id, board }: { doc: DocSession; id: string; board: Artboard }) {
  const set = (p: Partial<Artboard>) => runTask('Tekengebied aanpassen', (pr, s) => setArtboard(doc, id, p, pr, s));
  const field = (k: 'x' | 'y' | 'w' | 'h', nl: string, en: string) => (
    <>
      <dt title={en}>{nl}</dt>
      <dd>
        <input
          key={board[k]} type="number" aria-label={nl} defaultValue={board[k]} min={k === 'w' || k === 'h' ? 1 : undefined}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          onBlur={(e) => {
            const v = Math.round(Number(e.target.value));
            if (!Number.isFinite(v) || ((k === 'w' || k === 'h') && v < 1)) e.target.value = String(board[k]);
            else if (v !== board[k]) void set({ [k]: v });
          }}
        /> px
      </dd>
    </>
  );
  return (
    <section>
      <h3 title="Artboard">Tekengebied</h3>
      <dl>
        {field('x', 'Links', 'X')}
        {field('y', 'Boven', 'Y')}
        {field('w', 'Breedte', 'Width')}
        {field('h', 'Hoogte', 'Height')}
        <dt title="Artboard Background Color">Achtergrond</dt>
        <dd>
          <label className="check"><input type="checkbox" checked={board.color === null} onChange={(e) => set({ color: e.target.checked ? null : '#ffffff' })} />Doorzichtig</label>
          {board.color !== null && <input key={board.color} type="color" aria-label="Achtergrondkleur" defaultValue={board.color} onBlur={(e) => e.target.value !== board.color && void set({ color: e.target.value })} />}
        </dd>
      </dl>
      <div className="btn-row">
        <button title="Artboards to Files" onClick={() => run('file.exportBoards')}>Exporteren…</button>
        <button title="Ungroup Artboard" onClick={() => run('layer.releaseArtboard')}>Opheffen</button>
      </div>
    </section>
  );
}

export function PropertiesPanel() {
  const doc = useActiveDoc();
  if (!doc) return <div className="panel-empty">Geen document geopend.</div>;
  const st = doc.state;
  const l = doc.activeLayer;
  return (
    <div className="props-panel">
      {l?.kind === 'adjust' && <AdjustProps doc={doc} layer={l} />}
      <TextProps />
      {l?.kind === 'pixel' && l.shape && <ShapeProps key={l.id} doc={doc} layer={l} />}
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
            <dt title="Blend If">Bereik</dt>
            <dd>
              <button className="link" title="Blending Options" onClick={() => setUi({ dialog: 'layerStyle', styleDialog: { layerId: l.id, focus: 'blend' } })}>{l.blendIf ? 'beperkt op helderheid' : 'alle tinten'}</button>
            </dd>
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
      {l?.kind === 'group' && l.artboard && <ArtboardProps key={l.id} doc={doc} id={l.id} board={l.artboard} />}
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
              <NumSlider label="Dichtheid" en="Density" min={0} max={100} def={100} unit="%" value={Math.round((l.mask.density ?? 1) * 100)} onChange={(v) => doc.setLayerProps(l.id, { mask: { ...l.mask!, density: v < 100 ? v / 100 : undefined } }, 'Maskerdichtheid', 'mdens:' + l.id)} />
              <NumSlider label="Zachte rand" en="Feather" min={0} max={250} step={0.5} def={0} unit="px" value={l.mask.feather ?? 0} onChange={(v) => doc.setLayerProps(l.id, { mask: { ...l.mask!, feather: v || undefined } }, 'Zachte maskerrand', 'mfeath:' + l.id)} />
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
      {l && <VectorMaskProps doc={doc} layer={l} />}
    </div>
  );
}

function VectorMaskProps({ doc, layer: l }: { doc: DocSession; layer: Layer }) {
  const v = l.vectorMask;
  const set = (p: Partial<VectorMask>, label: string, merge?: string) => doc.setLayerProps(l.id, { vectorMask: { ...v!, ...p } }, label, merge && merge + l.id);
  const editing = doc.state.activePathId === VMASK + l.id;
  if (!v)
    return (
      <section>
        <h3 title="Vector Mask">Vectormasker</h3>
        <p className="hint">{doc.activePath ? `Het pad "${doc.activePath.name}" bepaalt wat zichtbaar blijft.` : 'Een scherp masker uit een pad. Teken het met de pen; je kunt het altijd bijstellen.'}</p>
        <div className="btn-row">
          <button onClick={() => { run('layer.addVectorMask'); if (!doc.activePath?.subpaths.length) chooseTool('pen'); }} title="Add Vector Mask">{doc.activePath ? 'Vectormasker uit pad' : 'Vectormasker tekenen'}</button>
        </div>
      </section>
    );
  const closed = v.subpaths.some((s) => flatten(s).length > 2);
  return (
    <section>
      <h3 title="Vector Mask">Vectormasker</h3>
      {!closed && <p className="hint">Teken met de pen een gesloten vorm rond wat zichtbaar moet blijven.</p>}
      <dl>
        <dt title="Enabled">Actief</dt>
        <dd><input type="checkbox" aria-label="Vectormasker actief" checked={v.enabled} onChange={() => set({ enabled: !v.enabled }, v.enabled ? 'Vectormasker uitschakelen' : 'Vectormasker inschakelen')} /></dd>
        <dt title="Invert">Omgekeerd</dt>
        <dd><input type="checkbox" aria-label="Vectormasker omgekeerd" checked={!!v.invert} onChange={() => set({ invert: v.invert ? undefined : true }, 'Vectormasker omkeren')} /></dd>
      </dl>
      <NumSlider label="Dichtheid" en="Density" min={0} max={100} def={100} unit="%" value={Math.round((v.density ?? 1) * 100)} onChange={(x) => set({ density: x < 100 ? x / 100 : undefined }, 'Dichtheid vectormasker', 'vdens:')} />
      <NumSlider label="Zachte rand" en="Feather" min={0} max={250} step={0.5} def={0} unit="px" value={v.feather ?? 0} onChange={(x) => set({ feather: x || undefined }, 'Zachte rand vectormasker', 'vfeath:')} />
      <div className="btn-row">
        <button disabled={editing} title="Edit Path" onClick={() => { doc.setUiState({ activePathId: VMASK + l.id }); chooseTool(v.subpaths.length ? 'direct' : 'pen'); }}>Pad bewerken</button>
        <button disabled={!closed} title="Rasterize Vector Mask" onClick={() => run('layer.rasterizeVectorMask')}>Naar gewoon masker</button>
        <button title="Delete Vector Mask" onClick={() => run('layer.deleteVectorMask')}>Verwijderen</button>
      </div>
    </section>
  );
}
