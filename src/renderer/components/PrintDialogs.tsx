// Drukproef instellen en afdrukken.
import { useEffect, useState } from 'react';
import { DEFAULT_INK_NAME } from '../../core/inks';
import { setMode } from '../app/inks';
import { activeDoc, runTask, setUi, toast, ui, useUi } from '../app/store';
import { Floating } from './SelectionDialogs';

const api = () => window.yelu;

/** Keuzelijst van drukprofielen: ingebouwd, uit Windows, of een eigen .icc-bestand. */
export function InkSelect({ value, name, cmykOnly, onPick }: { value: string | null; name?: string; cmykOnly?: boolean; onPick: (path: string | null, name: string) => void }) {
  const [list, setList] = useState<{ path: string; name: string; colorSpace: string }[]>([]);
  useEffect(() => {
    api().engineCall('proof_profiles', {}, new ArrayBuffer(0)).then((r) => setList((r.head.profiles as typeof list) ?? [])).catch(() => {});
  }, []);
  const show = cmykOnly ? list.filter((x) => x.colorSpace === 'cmyk') : list;
  const pick = async (v: string) => {
    if (v !== '?') return onPick(v || null, v ? (show.find((x) => x.path === v)?.name ?? v) : DEFAULT_INK_NAME);
    const f = await api().openIccDialog();
    if (f) onPick(f, f.split(/[\\/]/).pop() ?? f);
  };
  return (
    <select value={value ?? ''} onChange={(e) => void pick(e.target.value)}>
      <option value="">Gestreken papier, CMYK (FOGRA39-benadering, ingebouwd)</option>
      {show.map((x) => <option key={x.path} value={x.path}>{x.name} ({x.colorSpace.toUpperCase()})</option>)}
      {value && !show.some((x) => x.path === value) && <option value={value}>{name ?? value.split(/[\\/]/).pop()}</option>}
      <option value="?">Ander profiel kiezen…</option>
    </select>
  );
}

/** Het CMYK-profiel van het document; de modus wordt meteen CMYK. */
export function InkProfileDialog() {
  const d = activeDoc();
  const [p, setP] = useState<string | null>(d?.state.inkProfile ?? null);
  if (!d) return null;
  const close = () => setUi({ dialog: null });
  return (
    <Floating title="CMYK-profiel" en="CMYK Profile" onClose={close}>
      <div className="form">
        <label title="Destination Profile">Profiel van de drukker<InkSelect cmykOnly value={p} onPick={(v) => setP(v)} /></label>
        <p className="hint">Vraag je drukker om hun ICC-profiel. Het bepaalt hoe het document eruitziet in CMYK en welke inkten er in het bestand komen.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={() => { close(); setMode(d, 'cmyk', p ?? undefined); }}>Gebruiken</button>
        </footer>
      </div>
    </Floating>
  );
}

export function ProofDialog() {
  const p = useUi((s) => s.proof);
  const set = (x: Partial<typeof p>) => setUi({ proof: { ...ui().proof, ...x } });
  const close = () => setUi({ dialog: null });
  return (
    <Floating title="Drukproef instellen" en="Proof Setup" onClose={close}>
      <div className="form">
        <label title="Proof profile">
          Profiel
          <InkSelect value={p.profile} name={p.name} onPick={(profile, name) => set({ profile, name, on: true })} />
        </label>
        <label title="Rendering Intent">
          Weergave-intentie
          <select value={p.intent} onChange={(e) => set({ intent: e.target.value as 'relative' | 'perceptual' })}>
            <option value="relative">Relatief colorimetrisch</option>
            <option value="perceptual">Perceptueel</option>
          </select>
        </label>
        <label className="check" title="Black Point Compensation">
          <input type="checkbox" checked={p.bpc} onChange={(e) => set({ bpc: e.target.checked })} /> Zwartpuntcompensatie
        </label>
        <label className="check" title="Gamut Warning — Ctrl+Shift+Y">
          <input type="checkbox" checked={p.gamut} onChange={(e) => set({ gamut: e.target.checked })} /> Gamutwaarschuwing (grijs = niet drukbaar)
        </label>
        <label className="check" title="Proof Colors — Ctrl+Y">
          <input type="checkbox" checked={p.on} onChange={(e) => set({ on: e.target.checked })} /> Drukproef tonen
        </label>
        <p className="hint">Vraag je drukker om hun ICC-profiel voor het beste resultaat. De drukproef verandert alleen wat je ziet, niet de foto.</p>
        <footer>
          <button className="primary" onClick={close}>Klaar</button>
        </footer>
      </div>
    </Floating>
  );
}

const PAPERS: { id: string; nl: string; w: number; h: number }[] = [
  { id: 'a4', nl: 'A4 (21 × 29,7 cm)', w: 210, h: 297 },
  { id: 'a3', nl: 'A3 (29,7 × 42 cm)', w: 297, h: 420 },
  { id: 'a5', nl: 'A5 (14,8 × 21 cm)', w: 148, h: 210 },
  { id: 'letter', nl: 'Letter (8,5 × 11 in)', w: 215.9, h: 279.4 },
  { id: '10x15', nl: 'Foto 10 × 15 cm', w: 102, h: 152 },
  { id: '13x18', nl: 'Foto 13 × 18 cm', w: 127, h: 178 },
  { id: '20x30', nl: 'Foto 20 × 30 cm', w: 203, h: 305 },
];

/** Plaatsing van de foto op het blad, in mm. */
export function printLayout(imgPxW: number, imgPxH: number, paper: { w: number; h: number }, orient: 'auto' | 'portrait' | 'landscape', margin: number, widthMm: number | null) {
  const land = orient === 'auto' ? imgPxW > imgPxH : orient === 'landscape';
  const pageW = land ? Math.max(paper.w, paper.h) : Math.min(paper.w, paper.h);
  const pageH = land ? Math.min(paper.w, paper.h) : Math.max(paper.w, paper.h);
  const availW = Math.max(1, pageW - 2 * margin), availH = Math.max(1, pageH - 2 * margin);
  const fit = Math.min(availW / imgPxW, availH / imgPxH);
  const s = widthMm ? Math.min(widthMm / imgPxW, fit) : fit;
  const imgW = imgPxW * s, imgH = imgPxH * s;
  return { pageW, pageH, x: (pageW - imgW) / 2, y: (pageH - imgH) / 2, imgW, imgH, ppi: imgPxW / (imgW / 25.4) };
}

export function PrintDialog() {
  const d = activeDoc();
  const [paper, setPaper] = useState('a4');
  const [orient, setOrient] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [margin, setMargin] = useState(10);
  const [custom, setCustom] = useState(false);
  const [width, setWidth] = useState(15);
  if (!d) return null;
  const st = d.state;
  const P = PAPERS.find((x) => x.id === paper)!;
  const L = printLayout(st.width, st.height, P, orient, margin, custom ? width * 10 : null);
  const k = 220 / Math.max(L.pageW, L.pageH);
  const close = () => setUi({ dialog: null });
  const print = async () => {
    setUi({ dialog: null });
    const r = await runTask('Afdrukken voorbereiden', async (p, signal) => {
      const px = await d.compositePixels((f) => p(f * 0.8), signal);
      if (signal.aborted) throw new DOMException('Geannuleerd', 'AbortError');
      return api().printImage({ format: 'jpeg', width: st.width, height: st.height, bitDepth: 8, quality: 95, sourceSpace: st.space, targetSpace: 'srgb', embedIcc: true }, px, L);
    });
    if (r && !r.ok && r.error && !/cancel/i.test(r.error)) toast(`Afdrukken lukte niet: ${r.error}`, 'error');
  };
  return (
    <Floating title="Afdrukken" en="Print" onClose={close}>
      <div className="form">
        <div className="print-preview" style={{ width: L.pageW * k, height: L.pageH * k }} title="Voorbeeld van het blad">
          <div style={{ position: 'absolute', left: L.x * k, top: L.y * k, width: L.imgW * k, height: L.imgH * k, background: '#9aa4ad' }} />
        </div>
        <label title="Paper Size">
          Papier
          <select value={paper} onChange={(e) => setPaper(e.target.value)}>
            {PAPERS.map((x) => (
              <option key={x.id} value={x.id}>{x.nl}</option>
            ))}
          </select>
        </label>
        <label title="Orientation">
          Richting
          <select value={orient} onChange={(e) => setOrient(e.target.value as typeof orient)}>
            <option value="auto">Automatisch</option>
            <option value="portrait">Staand</option>
            <option value="landscape">Liggend</option>
          </select>
        </label>
        <label title="Margins">
          Marge (mm)
          <input type="number" min={0} max={50} value={margin} onChange={(e) => setMargin(Math.max(0, Math.min(50, +e.target.value || 0)))} />
        </label>
        <label className="check" title="Custom Size">
          <input type="checkbox" checked={custom} onChange={(e) => setCustom(e.target.checked)} /> Eigen breedte
        </label>
        {custom && (
          <label title="Print Width">
            Breedte (cm)
            <input type="number" min={1} max={200} step={0.5} value={width} onChange={(e) => setWidth(Math.max(1, +e.target.value || 1))} />
          </label>
        )}
        <p className="hint">
          Afdruk {(L.imgW / 10).toFixed(1).replace('.', ',')} × {(L.imgH / 10).toFixed(1).replace('.', ',')} cm, {Math.round(L.ppi)} ppi.
          {L.ppi < 200 ? ' Let op: onder 200 ppi kan de afdruk minder scherp zijn.' : ''} Kleuren gaan als sRGB naar de printer; zet kleurbeheer in het printerstuurprogramma aan.
        </p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={print}>Afdrukken…</button>
        </footer>
      </div>
    </Floating>
  );
}
