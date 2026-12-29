// Vensters voor generatief vullen en generatief uitbreiden (lokale AI).
import { useState } from 'react';
import { activeDoc, setUi, useUi } from '../app/store';
import { generativeExpand, generativeFill, type GenQuality } from '../app/genfill';
import { Modal } from './Dialogs';

const close = () => setUi({ dialog: null });

/** Het laatst gebruikte tekstje blijft staan voor een volgende poging. */
let lastPrompt = '';
let lastQuality: GenQuality = 'goed';
let lastCount = 1;

function PromptFields({ prompt, setPrompt, quality, setQuality }: { prompt: string; setPrompt: (v: string) => void; quality: GenQuality; setQuality: (q: GenQuality) => void }) {
  return (
    <>
      <label title="Prompt (optional, in English)">
        Beschrijving (optioneel, in het Engels)
        <textarea rows={2} value={prompt} maxLength={300} placeholder="bv. green lawn, clear blue sky" onChange={(e) => setPrompt(e.target.value)} />
      </label>
      <p className="hint">Leeg laten = iets dat past bij de omgeving. Het model begrijpt alleen Engels.</p>
      <label title="Quality">
        Kwaliteit
        <select value={quality} onChange={(e) => setQuality(e.target.value as GenQuality)}>
          <option value="goed">Goed (18 stappen)</option>
          <option value="snel">Snel (8 stappen)</option>
        </select>
      </label>
      {quality === 'snel' && <p className="hint">De eerste keer wordt hiervoor een klein extra model opgehaald (135 MB) en klaargezet.</p>}
      <p className="hint">Alles wordt op deze computer berekend; er gaat niets naar buiten. Het resultaat komt op een nieuwe laag.</p>
    </>
  );
}

export function GenFillDialog() {
  const doc = activeDoc();
  const [prompt, setPrompt] = useState(lastPrompt);
  const [quality, setQuality] = useState<GenQuality>(lastQuality);
  const [count, setCount] = useState(lastCount);
  if (!doc) return null;
  const go = () => {
    lastPrompt = prompt;
    lastQuality = quality;
    lastCount = count;
    close();
    void generativeFill(doc, prompt, quality, count);
  };
  return (
    <Modal title="Generatief vullen (AI)" en="Generative Fill (AI, local)" onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <PromptFields prompt={prompt} setPrompt={setPrompt} quality={quality} setQuality={setQuality} />
        <label title="Number of Variations">
          Aantal varianten
          <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
            <option value={1}>1</option>
            {[2, 3, 4].map((n) => <option key={n} value={n}>{n} (duurt {n} keer zo lang)</option>)}
          </select>
        </label>
        {count > 1 && <p className="hint">Je kiest daarna de beste uit kleine voorbeelden.</p>}
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" type="submit">Genereren</button>
        </footer>
      </form>
    </Modal>
  );
}

export function GenExpandDialog() {
  const doc = activeDoc();
  useUi((s) => s.dialog);
  const [prompt, setPrompt] = useState(lastPrompt);
  const [quality, setQuality] = useState<GenQuality>(lastQuality);
  const [unit, setUnit] = useState<'px' | '%'>('%');
  const [v, setV] = useState({ left: 10, right: 10, top: 0, bottom: 0 });
  if (!doc) return null;
  const { width: W, height: H } = doc.state;
  const px = (k: keyof typeof v) => Math.max(0, Math.round(unit === 'px' ? v[k] : ((k === 'left' || k === 'right' ? W : H) * v[k]) / 100));
  const NW = W + px('left') + px('right');
  const NH = H + px('top') + px('bottom');
  const sides = (['left', 'right', 'top', 'bottom'] as const).filter((k) => px(k) > 0).length;
  const field = (k: keyof typeof v, nl: string, en: string) => (
    <label title={en}>
      {nl} ({unit})
      <input type="number" min={0} max={unit === '%' ? 100 : 20000} value={v[k]} onChange={(e) => setV({ ...v, [k]: Math.max(0, Number(e.target.value) || 0) })} />
    </label>
  );
  const go = () => {
    lastPrompt = prompt;
    lastQuality = quality;
    close();
    void generativeExpand(doc, { left: px('left'), right: px('right'), top: px('top'), bottom: px('bottom') }, prompt, quality);
  };
  return (
    <Modal title="Generatief uitbreiden (AI)" en="Generative Expand (AI, local)" onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <label title="Unit">
          Eenheid
          <select value={unit} onChange={(e) => setUnit(e.target.value as 'px' | '%')}>
            <option value="%">Procent van de foto</option>
            <option value="px">Pixels</option>
          </select>
        </label>
        <div className="row2">
          {field('left', 'Links', 'Left')}
          {field('right', 'Rechts', 'Right')}
        </div>
        <div className="row2">
          {field('top', 'Boven', 'Top')}
          {field('bottom', 'Onder', 'Bottom')}
        </div>
        <p className="hint">
          Nieuw formaat: {NW} × {NH} px. {sides > 1 ? `Elke kant wordt apart berekend (${sides} keer).` : ''} Het resultaat komt in een nieuw document; het origineel blijft ongewijzigd.
        </p>
        <PromptFields prompt={prompt} setPrompt={setPrompt} quality={quality} setQuality={setQuality} />
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" type="submit" disabled={!sides}>Uitbreiden</button>
        </footer>
      </form>
    </Modal>
  );
}
