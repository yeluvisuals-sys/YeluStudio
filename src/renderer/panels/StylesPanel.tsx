// Paneel Stijlen: met één klik chroom, goud, neon of je eigen stijl op alle gekozen lagen.
import { useState } from 'react';
import { runTask, toast, ui, useActiveDoc } from '../app/store';
import { run } from '../app/actions';
import { FitCheck } from '../components/LayerStyleDialog';
import { StyleGrid } from '../components/StyleGrid';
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
  return (
    <div className="styles-panel">
      <p className="hint">Klik op een stijl om ze op de gekozen lagen te zetten.</p>
      <div className="btn-row">
        <button title="Alle instellingen van de stijl (Layer Style)" disabled={!doc} onClick={() => run('layer.style')}>Aanpassen…</button>
        <button title="Haalt de stijl van de gekozen lagen (Clear Style)" disabled={!doc} onClick={() => run('layer.clearStyle')}>Wissen</button>
      </div>
      <FitCheck />
      <StyleGrid onPick={pick} current={last} />
    </div>
  );
}
