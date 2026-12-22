// Schittering verminderen, selecteren met tekst en vastgoedhulpen.
import { useState } from 'react';
import { activeDoc, runTask, setUi, toast } from '../app/store';
import { reduceGlare } from '../doc/retouchOps';
import { portraitRetouch, selectByText, translatePrompt } from '../app/ai';
import { Floating, Slider } from './SelectionDialogs';

export function GlareDialog() {
  const d = activeDoc();
  const [detail, setDetail] = useState(3);
  const [amount, setAmount] = useState(100);
  if (!d) return null;
  const close = () => setUi({ dialog: null });
  const apply = async () => {
    setUi({ dialog: null });
    try {
      await runTask('Schittering verminderen', (p, signal) => reduceGlare(d, detail, amount / 100, p, signal));
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    }
  };
  return (
    <Floating title="Schittering en weerspiegeling verminderen" en="Reduce Glare / Reflection" onClose={close}>
      <div className="form">
        <Slider label="Fijne structuur" en="Detail Size" value={detail} min={1} max={12} unit="px" onChange={setDetail} />
        <Slider label="Sterkte" en="Amount" value={amount} min={0} max={100} unit="%" onChange={setAmount} />
        <p className="hint">Selecteer de glans, vlek of weerspiegeling (op lak, glas, een raam of een scherm) met een zachte rand. Het licht en de kleur worden aangevuld vanuit de omgeving; korrel, lak en textuur blijven. Grotere fijne structuur houdt meer van het origineel.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={apply}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}

let lastPrompt = '';

export function TextSelectDialog() {
  const d = activeDoc();
  const [prompt, setPrompt] = useState(lastPrompt);
  const [sens, setSens] = useState(60);
  const [add, setAdd] = useState(false);
  if (!d) return null;
  const close = () => setUi({ dialog: null });
  const apply = async () => {
    if (!prompt.trim()) return;
    lastPrompt = prompt;
    setUi({ dialog: null });
    await selectByText(d, prompt.trim(), add ? 'add' : 'replace', 0.7 - (sens / 100) * 0.5);
  };
  const en = translatePrompt(prompt);
  return (
    <Floating title="Selecteren met tekst" en="Select by Text Prompt" onClose={close}>
      <div className="form">
        <label title="Prompt">
          Wat wil je selecteren?
          <input
            value={prompt}
            placeholder="bv. auto, ramen, persoon, rode deur"
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void apply();
              e.stopPropagation();
            }}
          />
        </label>
        {prompt.trim() && en !== prompt.trim().toLowerCase() && <p className="hint">Het model leest: “{en}”</p>}
        <Slider label="Gevoeligheid" en="Sensitivity" value={sens} min={0} max={100} unit="%" onChange={setSens} />
        <label className="check" title="Add to Selection">
          <input type="checkbox" checked={add} onChange={(e) => setAdd(e.target.checked)} /> Toevoegen aan de huidige selectie
        </label>
        <p className="hint">Werkt lokaal op je computer. Eenvoudige woorden werken het best; het model is in het Engels getraind, gangbare Nederlandse woorden worden vertaald. Verfijn daarna met Selecteren &gt; Rand verfijnen.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!prompt.trim()} onClick={apply}>Selecteren</button>
        </footer>
      </div>
    </Floating>
  );
}

export function PortraitDialog() {
  const d = activeDoc();
  const [smooth, setSmooth] = useState(60);
  const [eyes, setEyes] = useState(true);
  const [teeth, setTeeth] = useState(true);
  if (!d) return null;
  const close = () => setUi({ dialog: null });
  const apply = async () => {
    setUi({ dialog: null });
    try {
      await portraitRetouch(d, { smooth: smooth / 100, eyes, teeth });
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    }
  };
  return (
    <Floating title="Portretretouche" en="Portrait Retouch" onClose={close}>
      <div className="form">
        <Slider label="Huid gladmaken" en="Skin Smoothing" value={smooth} min={0} max={100} unit="%" onChange={setSmooth} />
        <label title="Brighten Eyes">
          <input type="checkbox" checked={eyes} onChange={(e) => setEyes(e.target.checked)} /> Ogen ophelderen
        </label>
        <label title="Whiten Teeth">
          <input type="checkbox" checked={teeth} onChange={(e) => setTeeth(e.target.checked)} /> Tanden witten
        </label>
        <p className="hint">Het lokale AI-model zoekt huid, ogen en tanden. Je krijgt een groep met aparte lagen en maskers; poriën en structuur blijven zichtbaar. Voor fijnere controle: Laag &gt; Frequentiescheiding.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={apply}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}
