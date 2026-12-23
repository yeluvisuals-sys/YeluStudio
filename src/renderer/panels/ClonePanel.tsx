// Kloonbron: vijf bronnen, met schaal, draaiing, spiegeling en klonen in perspectief.
import { setCloneSlot } from '../app/cloneSource';
import { EMPTY_SLOT, setUi, useActiveDoc, useUi } from '../app/store';
import type { CloneSample } from '../../core/cloneMap';
import { NumSlider } from './NumSlider';

export const SAMPLES: [CloneSample, string, string][] = [['layer', 'Deze laag', 'Current Layer'], ['below', 'Deze en eronder', 'Current & Below'], ['all', 'Alle lagen', 'All Layers']];

export function SampleSelect({ value, onChange }: { value: CloneSample; onChange: (v: CloneSample) => void }) {
  return (
    <label className="opt" title="Waaruit gelezen wordt (Sample). Met 'Deze en eronder' of 'Alle lagen' kun je op een lege laag werken, zodat de foto zelf ongemoeid blijft.">
      <span>Lezen uit</span>
      <select value={value} onChange={(e) => onChange(e.target.value as CloneSample)}>
        {SAMPLES.map(([id, nl, en]) => <option key={id} value={id} title={en}>{nl}</option>)}
      </select>
    </label>
  );
}

export function ClonePanel() {
  const doc = useActiveDoc();
  const slots = useUi((s) => s.cloneSlots);
  const at = useUi((s) => s.cloneSlot);
  const c = useUi((s) => s.clone);
  const plane = useUi((s) => s.clonePlane);
  const docs = useUi((s) => s.docs);
  const s = slots[at];
  const src = docs.find((d) => d.id === s.docId);
  const ready = plane && doc && plane.docId === doc.id && plane.quad.length === 4;
  return (
    <div className="props-panel clone-panel">
      <section>
        <div className="seg" role="group" aria-label="Kloonbron">
          {slots.map((x, i) => (
            <button key={i} className={i === at ? 'active' : ''} title={`Bron ${i + 1}${x.docId ? '' : ' (nog leeg)'} (Clone Source)`} onClick={() => setUi({ cloneSlot: i })}>
              {i + 1}{x.docId ? ' •' : ''}
            </button>
          ))}
        </div>
        <p className="hint">{src ? <>Bron op {Math.round(s.point[0])}, {Math.round(s.point[1])} in <b>{src.state.title}</b>.</> : 'Nog geen bron. Alt+klik met de kloonstempel of het retoucheerpenseel, ook in een andere open foto.'}</p>
        <div className="btn-row">
          <button disabled={!s.docId && s === EMPTY_SLOT} onClick={() => setCloneSlot(EMPTY_SLOT)}>Bron leegmaken</button>
          <button disabled={!s.anchor} title="De volgende streek begint weer bij het bronpunt" onClick={() => setCloneSlot({ anchor: null })}>Opnieuw uitlijnen</button>
        </div>
      </section>
      <section>
        <h3>Kopie</h3>
        <fieldset disabled={c.perspective} className="plain">
          <NumSlider label="Schaal" en="Scale" min={10} max={400} value={Math.round(s.scale * 100)} def={100} unit="%" onChange={(v) => setCloneSlot({ scale: v / 100 })} />
          <NumSlider label="Hoek" en="Rotate" min={-180} max={180} value={s.angle} def={0} unit="°" onChange={(v) => setCloneSlot({ angle: v })} />
          <label className="adj-check" title="Flip Horizontal"><input type="checkbox" checked={s.flipX} onChange={(e) => setCloneSlot({ flipX: e.target.checked })} /> Horizontaal spiegelen</label>
          <label className="adj-check" title="Flip Vertical"><input type="checkbox" checked={s.flipY} onChange={(e) => setCloneSlot({ flipY: e.target.checked })} /> Verticaal spiegelen</label>
        </fieldset>
      </section>
      <section>
        <label className="adj-check" title="Show Overlay"><input type="checkbox" checked={c.overlay} onChange={(e) => setUi({ clone: { ...c, overlay: e.target.checked } })} /> De bron in het penseel tonen</label>
      </section>
      <section>
        <h3>Lezen uit</h3>
        <SampleSelect value={c.sample} onChange={(sample) => setUi({ clone: { ...c, sample } })} />
        <label className="adj-check" title="Ignore Adjustment Layers"><input type="checkbox" disabled={c.sample === 'layer'} checked={c.skipAdjust} onChange={(e) => setUi({ clone: { ...c, skipAdjust: e.target.checked } })} /> Aanpassingslagen overslaan</label>
      </section>
      <section>
        <h3>Perspectief</h3>
        <label className="adj-check" title="Zoals Vanishing Point: wat verder weg ligt, wordt vanzelf kleiner"><input type="checkbox" checked={c.perspective} onChange={(e) => setUi({ clone: { ...c, perspective: e.target.checked } })} /> Klonen in een vlak</label>
        {c.perspective && <>
          <p className="hint">{ready ? 'Sleep de hoeken om het vlak bij te stellen. Kies de bron met Alt+klik in het vlak.' : 'Klik in de foto de vier hoeken van een gevel, vloer of muur aan, in volgorde.'}</p>
          <div className="btn-row"><button disabled={!plane} onClick={() => setUi({ clonePlane: null })}>Vlak opnieuw tekenen</button></div>
        </>}
      </section>
    </div>
  );
}
