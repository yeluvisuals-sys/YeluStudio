// Paneel Stijlen: met één klik chroom, goud, neon of je eigen stijl op alle gekozen lagen.
import { useState } from 'react';
import { runTask, toast, ui, useActiveDoc } from '../app/store';
import { run } from '../app/actions';
import { FitCheck } from '../components/LayerStyleDialog';
import { LookThumb, StyleGrid } from '../components/StyleGrid';
import { applyLook, LOOKS, lookOf, type Look } from '../doc/chromeLooks';
import { applyPreset } from '../doc/styleLive';
import type { StylePreset } from '../doc/stylePresets';

export function StylesPanel() {
  const doc = useActiveDoc();
  const [last, setLast] = useState('');
  const pick = (p: StylePreset) => {
    setLast(p.id);
    if (!doc) return toast('Open eerst een foto of document.', 'info');
    if (ui().dialog === 'layerStyle') return toast('Sluit eerst het venster Laagstijl, of kies de stijl op de bladzijde Stijlen in dat venster.', 'info');
    void runTask('Stijl toepassen', async () => {
      if (!(await applyPreset(doc, p, ui().styleFit))) toast('Kies eerst een laag met tekst, een vorm of een logo. Een aanpassingslaag kan geen stijl krijgen.', 'warning');
    });
  };
  const look = (l: Look) => {
    if (!doc) return toast('Open eerst een foto of document.', 'info');
    if (ui().dialog === 'layerStyle') return toast('Sluit eerst het venster Laagstijl.', 'info');
    void runTask('Stijl toepassen', async () => {
      if (!(await applyLook(doc, l))) toast('Kies eerst een laag met tekst, een vorm of een logo.', 'warning');
      else setLast('');
    });
  };
  const inLook = doc && lookOf(doc.state.layers, doc.state.activeLayerId)?.look?.id;
  return (
    <div className="styles-panel">
      <p className="hint">Klik op een stijl om ze op de gekozen lagen te zetten.</p>
      <div className="btn-row">
        <button title="Alle instellingen van de stijl (Layer Style)" disabled={!doc} onClick={() => run('layer.style')}>Aanpassen…</button>
        <button title="Haalt de stijl van de gekozen lagen (Clear Style)" disabled={!doc} onClick={() => run('layer.clearStyle')}>Wissen</button>
      </div>
      <h3 title="Chrome">Chroom</h3>
      <div className="look-cells" role="listbox" aria-label="Chroom">
        {LOOKS.map((l) => (
          <button key={l.id} type="button" role="option" aria-selected={l.id === inLook} className={l.id === inLook ? 'on' : ''} title={`${l.name} (${l.en})`} data-look={l.id} onClick={() => look(l)}>
            <LookThumb look={l} />
            <span>{l.name}</span>
          </button>
        ))}
      </div>
      <button title="Zet lichtsterretjes op de hoeken van de letters, of plaatst ze opnieuw nadat je de tekst gewijzigd hebt (Sparkles)" disabled={!doc} onClick={() => run('layer.sparkles')}>Glinsteringen plaatsen</button>
      <FitCheck />
      <StyleGrid onPick={pick} current={last} />
    </div>
  );
}
