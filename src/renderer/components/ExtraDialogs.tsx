// Schittering verminderen, selecteren met tekst en vastgoedhulpen.
import { useEffect, useRef, useState } from 'react';
import { activeDoc, runTask, setUi, toast } from '../app/store';
import { commitDefringe, defringe, fringeSource, reduceGlare, type FringeParams, type FringeSource } from '../doc/retouchOps';
import { find, mapLayer, type Layer, type TileRef } from '../../core/document';
import { portraitRetouch, replaceSky, selectByText, translatePrompt } from '../app/ai';
import { SKY_PRESETS, renderSky } from '../doc/skies';
import { addReflection } from '../doc/reflection';
import { fromHalf } from '../../core/half';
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
        <Slider label="Fijne structuur" en="Detail Size" value={detail} def={3} min={1} max={12} unit="px" onChange={setDetail} />
        <Slider label="Sterkte" en="Amount" value={amount} def={100} min={0} max={100} unit="%" onChange={setAmount} />
        <p className="hint">Selecteer de glans, vlek of weerspiegeling (op lak, glas, een raam of een scherm) met een zachte rand. Het licht en de kleur worden aangevuld vanuit de omgeving; korrel, lak en textuur blijven. Grotere fijne structuur houdt meer van het origineel.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={apply}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}

/** Kleurranden wegwerken: de gloed van de oude achtergrond langs een uitgeknipte rand. */
export function FringeDialog() {
  const d = activeDoc();
  const [src, setSrc] = useState<FringeSource | null>(null);
  const [p, setP] = useState<FringeParams>({ width: 3, amount: 1, matte: 'none' });
  const [show, setShow] = useState(true);
  const [note, setNote] = useState('');
  const out = useRef<Record<string, TileRef> | null>(null);
  const job = useRef<Promise<void>>(Promise.resolve());
  const drop = () => {
    if (!d || !out.current) return;
    d.tiles.release(Object.values(out.current).filter((t): t is string => typeof t === 'string'));
    out.current = null;
  };
  const paint = (on: boolean) => {
    if (!d) return;
    const l = src && find(d.history.current.layers, src.layerId)?.layer;
    d.previewLayers = on && out.current && l?.kind === 'pixel' ? mapLayer(d.history.current.layers, l.id, (x) => ({ ...x, tiles: { ...l.tiles, ...out.current } }) as Layer) : null;
    d.emit();
  };
  useEffect(() => {
    if (!d) return;
    runTask('Kleurranden voorbereiden', (_, signal) => fringeSource(d, signal)).then((s) => (s ? setSrc(s) : setUi({ dialog: null })));
    return () => {
      d.previewLayers = null;
      drop();
      d.emit();
    };
  }, []);
  useEffect(() => {
    if (!d || !src) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      setNote('Voorvertoning wordt berekend…');
      job.current = defringe(d, src, p, ctl.signal).then(
        (tiles) => {
          if (ctl.signal.aborted) return d.tiles.release(Object.values(tiles).filter((x): x is string => typeof x === 'string'));
          const old = out.current;
          out.current = tiles;
          paint(show);
          if (old) d.tiles.release(Object.values(old).filter((x): x is string => typeof x === 'string'));
          setNote('');
        },
        (e) => void (e?.name !== 'AbortError' && setNote(`Niet gelukt: ${e?.message ?? e}`)),
      );
    }, 150);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [src, p]);
  useEffect(() => paint(show), [show]);
  if (!d) return null;
  const close = () => setUi({ dialog: null });
  const apply = async () => {
    await new Promise((r) => setTimeout(r, 170));
    await job.current;
    const tiles = out.current;
    if (!tiles || !src) return;
    out.current = null;
    d.previewLayers = null;
    commitDefringe(d, src.layerId, tiles);
    close();
  };
  return (
    <Floating title="Kleurranden wegwerken" en="Decontaminate Colors / Defringe / Remove Matte" onClose={close}>
      <div className="form">
        <label title="Soort rand (Matting)">
          Soort rand
          <select value={p.matte} onChange={(e) => setP({ ...p, matte: e.target.value as FringeParams['matte'] })}>
            <option value="none" title="Decontaminate Colors / Defringe">Kleur van de oude achtergrond</option>
            <option value="black" title="Remove Black Matte">Donkere waas (was zwart)</option>
            <option value="white" title="Remove White Matte">Lichte waas (was wit)</option>
          </select>
        </label>
        {p.matte === 'none' && <Slider label="Breedte" en="Width" value={p.width} def={3} min={1} max={100} unit="px" onChange={(v) => setP({ ...p, width: v })} />}
        <Slider label="Sterkte" en="Amount" value={Math.round(p.amount * 100)} def={100} min={0} max={100} unit="%" onChange={(v) => setP({ ...p, amount: v / 100 })} />
        <label className="check" title="Voor en na vergelijken (Preview)"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Voorvertoning</label>
        <p className="hint">{note || 'De kleur langs de rand komt van verder binnenin. De vorm van de rand en het masker blijven zoals ze zijn.'}</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" disabled={!src} onClick={() => void apply()}>Toepassen</button>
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
        <Slider label="Gevoeligheid" en="Sensitivity" value={sens} def={60} min={0} max={100} unit="%" onChange={setSens} />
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
        <Slider label="Huid gladmaken" en="Skin Smoothing" value={smooth} def={60} min={0} max={100} unit="%" onChange={setSmooth} />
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

function SkyThumb({ id }: { id: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const p = SKY_PRESETS.find((x) => x.id === id)!;
    const { px, w, h } = renderSky(p, 'srgb', 192, 96);
    const img = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h * 4; i++) img[i] = fromHalf(px[i]) * 255 + 0.5;
    const c = ref.current!;
    c.width = w;
    c.height = h;
    c.getContext('2d')!.putImageData(new ImageData(img, w, h), 0, 0);
  }, [id]);
  return <canvas ref={ref} style={{ width: '100%', aspectRatio: 2, borderRadius: 4, display: 'block' }} />;
}

export function SkyDialog() {
  const d = activeDoc();
  if (!d) return null;
  const close = () => setUi({ dialog: null });
  const go = (preset?: string) => {
    setUi({ dialog: null });
    replaceSky(d, preset).catch((e) => toast(String((e as Error)?.message ?? e), 'error'));
  };
  return (
    <Floating title="Lucht vervangen" en="Sky Replacement" onClose={close}>
      <div className="form">
        <div className="sky-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
          {SKY_PRESETS.map((p) => (
            <button key={p.id} type="button" className="sky-preset" title={p.en} onClick={() => go(p.id)} style={{ padding: 4, display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
              <SkyThumb id={p.id} />
              <span>{p.nl}</span>
            </button>
          ))}
        </div>
        <p className="hint">Kies een ingebouwde lucht of een eigen foto. De lucht komt als slim object met masker in een groep; verschuif of schaal ze met Ctrl+T.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={() => go()}>Eigen foto kiezen…</button>
        </footer>
      </div>
    </Floating>
  );
}

export function ReflectionDialog() {
  const d = activeDoc();
  const [horizon, setHorizon] = useState(60);
  const [darken, setDarken] = useState(25);
  const [defBlur] = useState(() => (d ? Math.max(4, Math.round(d.state.height / 300)) : 10));
  const [blur, setBlur] = useState(defBlur);
  const [ripple, setRipple] = useState(3);
  if (!d) return null;
  const close = () => setUi({ dialog: null });
  const apply = async () => {
    setUi({ dialog: null });
    try {
      await runTask('Weerspiegeling', (p, signal) => addReflection(d, { horizon: horizon / 100, darken: darken / 100, blur, ripple }, p, signal));
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    }
  };
  return (
    <Floating title="Weerspiegeling in water" en="Water Reflection" onClose={close}>
      <div className="form">
        <Slider label="Waterlijn (van boven)" en="Waterline" value={horizon} def={60} min={5} max={95} unit="%" onChange={setHorizon} />
        <Slider label="Donkerder" en="Darken" value={darken} def={25} min={0} max={90} unit="%" onChange={setDarken} />
        <Slider label="Vervaging" en="Blur" value={blur} def={defBlur} min={0} max={200} unit="px" onChange={setBlur} />
        <Slider label="Golfjes" en="Ripple" value={ripple} def={3} min={0} max={40} unit="px" onChange={setRipple} />
        <p className="hint">Spiegelt wat boven de waterlijn staat naar beneden, als nieuwe laag met een masker dat naar onder uitloopt. Handig voor een vijver, nat asfalt of een glanzende vloer.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={apply}>Toepassen</button>
        </footer>
      </div>
    </Floating>
  );
}
