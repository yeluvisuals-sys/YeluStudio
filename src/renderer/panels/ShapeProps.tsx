// Een vormlaag in het eigenschappenpaneel: vulling, omlijning, hoeken en samenvoegen.
import type { PixelLayer, ShapeInfo } from '../../core/document';
import type { DocSession } from '../doc/session';
import { SHAPE_PATH } from '../doc/shapePoints';
import { shapeBox, updateShapeLayer } from '../doc/shapeOps';
import { run } from '../app/actions';
import { runTask } from '../app/store';
import { chooseTool } from '../app/tools';
import { LazySlider } from './NumSlider';

const DASHES: [string, string, [number, number] | undefined][] = [
  ['Doorlopend', 'Solid', undefined],
  ['Streepjes', 'Dashed', [4, 2]],
  ['Lange streepjes', 'Long Dashes', [8, 3]],
  ['Puntjes', 'Dotted', [1, 1.5]],
];

export function ShapeProps({ doc, layer }: { doc: DocSession; layer: PixelLayer }) {
  const s = layer.shape!;
  const set = (p: Partial<ShapeInfo>) => runTask('Vorm aanpassen', () => updateShapeLayer(doc, layer.id, { ...layer.shape!, ...p }), false);
  const { w, h } = shapeBox(s);
  const maxR = Math.max(1, Math.floor(Math.min(w, h) / 2));
  const radii = s.radii ?? ([0, 0, 0, 0].map(() => Math.round(Math.min(s.radius, maxR))) as [number, number, number, number]);
  const line = s.kind === 'line';
  const many = (doc.state.selectedIds?.length ?? 0) > 0;
  const own = DASHES.findIndex(([, , d]) => JSON.stringify(d) === JSON.stringify(s.dash));
  return (
    <section className="shape-props">
      <h3 title="Live Shape Properties">Vorm</h3>
      <dl>
        {!line && (
          <>
            <dt title="Fill">Vulling</dt>
            <dd>
              <input type="checkbox" aria-label="Vulling" checked={s.fill !== null} onChange={(e) => set({ fill: e.target.checked ? '#ffffff' : null })} />
              {s.fill !== null && <input key={s.fill} type="color" aria-label="Vulkleur" defaultValue={s.fill} onBlur={(e) => e.target.value !== s.fill && set({ fill: e.target.value })} />}
            </dd>
            <dt title="Stroke">Omlijning</dt>
            <dd>
              <input type="checkbox" aria-label="Omlijning" checked={s.stroke !== null} onChange={(e) => set({ stroke: e.target.checked ? '#000000' : null })} />
              {s.stroke !== null && <input key={s.stroke} type="color" aria-label="Lijnkleur" defaultValue={s.stroke} onBlur={(e) => e.target.value !== s.stroke && set({ stroke: e.target.value })} />}
            </dd>
          </>
        )}
        {(line ? !s.arrow : s.stroke !== null) && (
          <>
            <dt title="Stroke Options">Lijnsoort</dt>
            <dd>
              <select aria-label="Lijnsoort" value={own} onChange={(e) => set({ dash: DASHES[Number(e.target.value)][2] })}>
                {own < 0 && <option value={-1}>Eigen</option>}
                {DASHES.map(([nl, en], i) => <option key={nl} value={i} title={en}>{nl}</option>)}
              </select>
            </dd>
            {!line && <dt title="Align">Plaats</dt>}
            {!line && <dd>
              <select aria-label="Plaats van de lijn" value={s.strokePos ?? ''} onChange={(e) => set({ strokePos: (e.target.value || undefined) as ShapeInfo['strokePos'] })}>
                <option value="inside" title="Inside">Binnen</option>
                <option value="" title="Center">Midden</option>
                <option value="outside" title="Outside">Buiten</option>
              </select>
            </dd>}
            <dt title="Caps">Uiteinden</dt>
            <dd>
              <select aria-label="Uiteinden" value={s.cap ?? ''} onChange={(e) => set({ cap: (e.target.value || undefined) as ShapeInfo['cap'] })}>
                <option value="" title="Butt">Recht</option>
                <option value="round" title="Round">Rond</option>
                <option value="square" title="Square">Vierkant</option>
              </select>
            </dd>
            {!line && <dt title="Corners">Lijnhoeken</dt>}
            {!line && <dd>
              <select aria-label="Lijnhoeken" value={s.join ?? ''} onChange={(e) => set({ join: (e.target.value || undefined) as ShapeInfo['join'] })}>
                <option value="" title="Round">Rond</option>
                <option value="miter" title="Miter">Scherp</option>
                <option value="bevel" title="Bevel">Afgeschuind</option>
              </select>
            </dd>}
          </>
        )}
      </dl>
      {!line && s.stroke !== null && <LazySlider label="Lijndikte" en="Stroke Width" min={0} max={200} def={6} step={0.5} unit="px" value={s.strokeWidth} onChange={(v) => set({ strokeWidth: v })} />}
      {!line && s.stroke !== null && s.dash && (
        <>
          <LazySlider label="Streep" en="Dash (× lijndikte)" min={0.5} max={20} def={4} step={0.5} unit="×" value={s.dash[0]} onChange={(v) => set({ dash: [v, s.dash![1]] })} />
          <LazySlider label="Tussenruimte" en="Gap (× lijndikte)" min={0.5} max={20} def={2} step={0.5} unit="×" value={s.dash[1]} onChange={(v) => set({ dash: [s.dash![0], v] })} />
        </>
      )}
      {s.kind === 'rect' && (
        <>
          <label className="check" title="Link corner radius values together"><input type="checkbox" checked={!s.radii} onChange={(e) => set(e.target.checked ? { radii: undefined, radius: radii[0] } : { radii })} /> Alle hoeken gelijk</label>
          {s.radii
            ? ['Linksboven', 'Rechtsboven', 'Rechtsonder', 'Linksonder'].map((nl, i) => <LazySlider key={nl} label={nl} en="Corner Radius" min={0} max={maxR * 2} def={0} unit="px" value={radii[i]} onChange={(v) => set({ radii: radii.map((r, k) => (k === i ? v : r)) as ShapeInfo['radii'] })} />)
            : <LazySlider label="Hoeken" en="Corner Radius" min={0} max={maxR} def={0} unit="px" value={radii[0]} onChange={(v) => set({ radius: v })} />}
        </>
      )}
      <div className="btn-row">
        {s.kind === 'path'
          ? <button title="Direct Selection" onClick={() => { doc.setUiState({ activePathId: SHAPE_PATH + layer.id }); if (doc.activePath) chooseTool('direct'); else run('shape.points'); }}>Punten bewerken</button>
          : <button title="Convert Shape to Regular Path" onClick={() => run('shape.points')}>Punten bewerken</button>}
        <button title="Create Work Path" onClick={() => run('layer.toPath')}>Naar pad</button>
      </div>
      {many ? (
        <div className="btn-row">
          <button title="Unite Shapes" onClick={() => run('shape.unite')}>Samenvoegen</button>
          <button title="Subtract Front Shape" onClick={() => run('shape.subtract')}>Aftrekken</button>
          <button title="Unite Shapes at Overlap" onClick={() => run('shape.intersect')}>Overlap</button>
          <button title="Subtract Shapes at Overlap" onClick={() => run('shape.exclude')}>Zonder overlap</button>
        </div>
      ) : <p className="hint">Kies met Ctrl+klik nog een vormlaag om ze samen te voegen of van elkaar af te trekken.</p>}
    </section>
  );
}
