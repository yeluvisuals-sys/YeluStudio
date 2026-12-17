// Dialoogvensters, meldingen en de voortgangsbalk met annuleerknop.
import { LiquifyDialog } from './LiquifyDialog';
import { GeometryDialog } from './GeometryDialog';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useUi, setUi, ui, activeDoc, toast, runTask } from '../app/store';
import { addDoc, exportDoc, newDocument, spaceName } from '../app/actions';
import { DocSession } from '../doc/session';
import { ACTIONS, ACTION_BY_ID, conflicts, effectiveKeymap, eventToChord, prettyChord } from '../../core/keymap';
import type { EncodeOptions, SpaceId } from '../../shared/api';
import { Icon, Logo } from './icons';
import { SelectionDialogs } from './SelectionDialogs';
import { RawDialog } from './RawDialog';

const SPACES: SpaceId[] = ['srgb', 'adobergb', 'displayp3', 'prophoto'];
const api = () => window.yelu;

function Modal({ title, en, children, onClose, wide }: { title: string; en?: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, select, button.primary, button');
    first?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('input, select, button, textarea')].filter((x) => !(x as HTMLButtonElement).disabled);
        if (!f.length) return;
        const i = f.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && i <= 0) {
          e.preventDefault();
          f[f.length - 1].focus();
        } else if (!e.shiftKey && i === f.length - 1) {
          e.preventDefault();
          f[0].focus();
        }
      }
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} ref={ref} role="dialog" aria-modal aria-label={title}>
        <header title={en}>
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} title="Sluiten (Close)">
            <Icon.close size={16} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

const close = () => setUi({ dialog: null });

// ---------- nieuw document ----------
function NewDialog() {
  const prefs = useUi((s) => s.prefs);
  const [title, setTitle] = useState('Naamloos');
  const [w, setW] = useState(6000);
  const [h, setH] = useState(4000);
  const [space, setSpace] = useState<SpaceId>(prefs.defaultSpace);
  const [bgk, setBg] = useState<'white' | 'black' | 'transparent' | 'bg'>('white');
  const valid = w >= 1 && h >= 1 && w <= 30000 && h <= 30000;
  const presets: [string, number, number][] = [
    ['Sony A7C II (33 MP)', 7008, 4672],
    ['Full HD', 1920, 1080],
    ['4K UHD', 3840, 2160],
    ['A4 300 ppi', 2480, 3508],
    ['Instagram 4:5', 1080, 1350],
  ];
  return (
    <Modal title="Nieuw document" en="New Document" onClose={close}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          close();
          await runTask('Nieuw document', () => newDocument({ title: title || 'Naamloos', width: Math.round(w), height: Math.round(h), space, background: bgk }), false);
        }}
      >
        <label>
          Naam
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label title="Preset">
          Voorinstelling
          <select value="" onChange={(e) => { const p = presets[Number(e.target.value)]; if (p) { setW(p[1]); setH(p[2]); } }}>
            <option value="">Kies…</option>
            {presets.map((p, i) => (
              <option key={i} value={i}>{p[0]} – {p[1]} × {p[2]}</option>
            ))}
          </select>
        </label>
        <div className="row2">
          <label title="Width">
            Breedte (px)
            <input type="number" min={1} max={30000} value={w} onChange={(e) => setW(Number(e.target.value))} />
          </label>
          <label title="Height">
            Hoogte (px)
            <input type="number" min={1} max={30000} value={h} onChange={(e) => setH(Number(e.target.value))} />
          </label>
        </div>
        {!valid && <p className="error">Breedte en hoogte moeten tussen 1 en 30 000 pixels liggen.</p>}
        <label title="Working Space (Color Profile)">
          Werkruimte
          <select value={space} onChange={(e) => setSpace(e.target.value as SpaceId)}>
            {SPACES.map((s) => <option key={s} value={s}>{spaceName(s)}</option>)}
          </select>
        </label>
        <label title="Background">
          Achtergrond
          <select value={bgk} onChange={(e) => setBg(e.target.value as any)}>
            <option value="white">Wit</option>
            <option value="black">Zwart</option>
            <option value="bg">Achtergrondkleur</option>
            <option value="transparent">Transparant</option>
          </select>
        </label>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button type="submit" className="primary" disabled={!valid}>Document maken</button>
        </footer>
      </form>
    </Modal>
  );
}

// ---------- exporteren ----------
type Fmt = EncodeOptions['format'];
const FMT: Record<Fmt, { nl: string; ext: string; depths: (8 | 16 | 32)[] }> = {
  jpeg: { nl: 'JPEG', ext: 'jpg', depths: [8] },
  png: { nl: 'PNG', ext: 'png', depths: [8, 16] },
  tiff: { nl: 'TIFF', ext: 'tif', depths: [8, 16, 32] },
  webp: { nl: 'WebP', ext: 'webp', depths: [8] },
};

function ExportDialog() {
  const doc = activeDoc();
  const [fmt, setFmt] = useState<Fmt>('jpeg');
  const [depth, setDepth] = useState<8 | 16 | 32>(8);
  const [quality, setQuality] = useState(92);
  const [lossless, setLossless] = useState(false);
  const [target, setTarget] = useState<SpaceId>(doc?.state.space ?? 'srgb');
  const [embed, setEmbed] = useState(true);
  if (!doc) return null;
  const depths = FMT[fmt].depths;
  const d = depths.includes(depth) ? depth : depths[depths.length - 1];
  const go = async () => {
    const base = doc.title.replace(/\.[^.]+$/, '');
    let path = await api().saveDialog({ title: 'Exporteren', defaultPath: `${base}.${FMT[fmt].ext}`, filters: [{ name: FMT[fmt].nl, extensions: fmt === 'jpeg' ? ['jpg', 'jpeg'] : fmt === 'tiff' ? ['tif', 'tiff'] : [FMT[fmt].ext] }] });
    if (!path) return;
    if (!/\.[a-z0-9]+$/i.test(path)) path += '.' + FMT[fmt].ext;
    if (await api().isSourceFile(doc.id, path)) {
      toast('Dit is het originele bestand. YeluStudio overschrijft het origineel nooit: kies een andere naam.', 'warning', 8000);
      return;
    }
    close();
    const st = doc.history.current;
    await exportDoc(doc, { path, format: fmt, width: st.width, height: st.height, bitDepth: d, quality, sourceSpace: st.space, targetSpace: target, embedIcc: embed, lossless });
  };
  return (
    <Modal title="Exporteren" en="Export" onClose={close}>
      <div className="form">
        <label title="Format">
          Bestandstype
          <select value={fmt} onChange={(e) => setFmt(e.target.value as Fmt)}>
            {(Object.keys(FMT) as Fmt[]).map((f) => <option key={f} value={f}>{FMT[f].nl}</option>)}
          </select>
        </label>
        <label title="Bit Depth">
          Bitdiepte
          <select value={d} onChange={(e) => setDepth(Number(e.target.value) as 8 | 16 | 32)} disabled={depths.length === 1}>
            {depths.map((x) => <option key={x} value={x}>{x === 32 ? '32-bit kommagetal' : `${x}-bit`}</option>)}
          </select>
        </label>
        {(fmt === 'jpeg' || fmt === 'webp') && (
          <label title="Quality">
            Kwaliteit
            <span className="range-row">
              <input type="range" min={1} max={100} value={quality} disabled={lossless} onChange={(e) => setQuality(Number(e.target.value))} />
              <b>{quality}</b>
            </span>
          </label>
        )}
        {fmt === 'webp' && (
          <label className="check" title="Lossless">
            <input type="checkbox" checked={lossless} onChange={(e) => setLossless(e.target.checked)} /> Zonder kwaliteitsverlies
          </label>
        )}
        <label title="Target Profile">
          Kleurprofiel van het bestand
          <select value={target} onChange={(e) => setTarget(e.target.value as SpaceId)}>
            {SPACES.map((s) => <option key={s} value={s}>{spaceName(s)}{s === doc.state.space ? ' (werkruimte)' : ''}</option>)}
          </select>
        </label>
        <p className="hint">Voor web en sociale media: sRGB. Voor de drukker: vraag welk profiel zij willen (vaak Adobe RGB of sRGB).</p>
        <label className="check" title="Embed Color Profile">
          <input type="checkbox" checked={embed} onChange={(e) => setEmbed(e.target.checked)} /> Kleurprofiel insluiten (aanbevolen)
        </label>
        {fmt === 'jpeg' && <p className="hint">JPEG kent geen transparantie: doorzichtige delen worden wit.</p>}
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={go}>Exporteren…</button>
        </footer>
      </div>
    </Modal>
  );
}

// ---------- kleurprofiel ----------
function ConvertDialog() {
  const doc = activeDoc();
  const [space, setSpace] = useState<SpaceId>(doc?.state.space === 'srgb' ? 'adobergb' : 'srgb');
  const [mode, setMode] = useState<'convert' | 'assign'>('convert');
  if (!doc) return null;
  return (
    <Modal title="Kleurprofiel" en="Convert / Assign Profile" onClose={close}>
      <div className="form">
        <p>Huidige werkruimte: <b>{spaceName(doc.state.space)}</b></p>
        <label title="Destination Profile">
          Nieuw profiel
          <select value={space} onChange={(e) => setSpace(e.target.value as SpaceId)}>
            {SPACES.filter((s) => s !== doc.state.space).map((s) => <option key={s} value={s}>{spaceName(s)}</option>)}
          </select>
        </label>
        <label className="check" title="Convert to Profile">
          <input type="radio" checked={mode === 'convert'} onChange={() => setMode('convert')} /> Omzetten: de kleuren blijven er hetzelfde uitzien (aanbevolen)
        </label>
        <label className="check" title="Assign Profile">
          <input type="radio" checked={mode === 'assign'} onChange={() => setMode('assign')} /> Toewijzen: alleen het label verandert, de kleuren verschuiven
        </label>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button
            className="primary"
            onClick={async () => {
              close();
              if (mode === 'assign') doc.assignSpace(space);
              else await runTask('Kleurprofiel omzetten', (p, signal) => doc.convertSpace(space, p, signal));
            }}
          >
            {mode === 'convert' ? 'Omzetten' : 'Toewijzen'}
          </button>
        </footer>
      </div>
    </Modal>
  );
}

// ---------- sneltoetsen ----------
function ShortcutsDialog() {
  const prefs = useUi((s) => s.prefs);
  const [over, setOver] = useState<Record<string, string[]>>(prefs.keymap);
  const [rec, setRec] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const map = useMemo(() => effectiveKeymap(over), [over]);

  useEffect(() => {
    if (!rec) return;
    const key = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRec(null);
        return;
      }
      const chord = eventToChord(e);
      if (!chord) return;
      const next = { ...over };
      const clash = conflicts(map, chord, rec);
      for (const id of clash) next[id] = map[id].filter((k) => k !== chord);
      next[rec] = [chord, ...map[rec].filter((k) => k !== chord)].slice(0, 2);
      setOver(next);
      setMsg(clash.length ? `${chord} werd gebruikt door "${clash.map((c) => ACTION_BY_ID[c].nl).join('", "')}"; daar is hij weggehaald.` : null);
      setRec(null);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [rec, over, map]);

  const save = async () => {
    // alleen afwijkingen van de standaard bewaren
    const diff: Record<string, string[]> = {};
    for (const a of ACTIONS) if (JSON.stringify(map[a.id]) !== JSON.stringify(a.keys)) diff[a.id] = map[a.id];
    const p = await api().setPrefs({ keymap: diff });
    setUi({ prefs: p, keymap: effectiveKeymap(p.keymap) });
    close();
    toast('Sneltoetsen bewaard.');
  };
  const groups = [...new Set(ACTIONS.map((a) => a.group))];
  const f = filter.toLowerCase();
  return (
    <Modal title="Sneltoetsen" en="Keyboard Shortcuts" onClose={close} wide>
      <div className="form">
        <input placeholder="Zoeken, bv. laag of undo" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Zoeken" />
        {msg && <p className="hint warn">{msg}</p>}
        <div className="keys-list">
          {groups.map((g) => {
            const items = ACTIONS.filter((a) => a.group === g && (!f || a.nl.toLowerCase().includes(f) || a.en.toLowerCase().includes(f)));
            if (!items.length) return null;
            return (
              <div key={g}>
                <h4>{g}</h4>
                {items.map((a) => (
                  <div key={a.id} className="key-row">
                    <span title={a.en}>{a.nl}</span>
                    <span className="key-chords">
                      {map[a.id].length ? map[a.id].map((k) => <kbd key={k}>{prettyChord(k)}</kbd>) : <i>geen</i>}
                    </span>
                    <button className={rec === a.id ? 'primary' : ''} onClick={() => setRec(rec === a.id ? null : a.id)}>
                      {rec === a.id ? 'Druk nu een toets…' : 'Wijzigen'}
                    </button>
                    <button onClick={() => setOver({ ...over, [a.id]: [] })} title="Remove shortcut" disabled={!map[a.id].length}>Leegmaken</button>
                    <button onClick={() => { const n = { ...over }; delete n[a.id]; setOver(n); }} title="Reset to Default">Standaard</button>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        <footer>
          <button type="button" onClick={() => setOver({})} title="Reset All">Alles standaard</button>
          <span className="grow" />
          <button type="button" onClick={close}>Annuleren</button>
          <button className="primary" onClick={save}>Bewaren</button>
        </footer>
      </div>
    </Modal>
  );
}

// ---------- herstel na crash ----------
function RecoveryDialog() {
  const list = useUi((s) => s.recoverable);
  const gpu = useUi((s) => s.gpu);
  const done = (id: string) => {
    const rest = ui().recoverable.filter((r) => r.sessionId !== id);
    setUi({ recoverable: rest, dialog: rest.length ? 'recovery' : null });
  };
  return (
    <Modal title="Werk herstellen" en="Recover Unsaved Work" onClose={close}>
      <div className="form">
        <p>YeluStudio is de vorige keer niet netjes afgesloten. Dit werk is automatisch bewaard:</p>
        {list.map((r) => (
          <div key={r.sessionId} className="recover-row">
            <div>
              <b>{r.title}</b>
              <div className="hint">
                {r.width} × {r.height} px · {r.savedAt ? new Date(r.savedAt).toLocaleString('nl-BE') : 'onbekend'}
              </div>
            </div>
            <button
              onClick={async () => {
                if (!gpu) return;
                const d = await runTask('Herstellen', () => DocSession.recover(gpu, api(), r.sessionId), false);
                if (d) addDoc(d);
                done(r.sessionId);
              }}
              className="primary"
            >
              Herstellen
            </button>
            <button
              className="danger"
              onClick={async () => {
                await api().sessionDiscard(r.sessionId);
                done(r.sessionId);
              }}
            >
              Weggooien
            </button>
          </div>
        ))}
        <footer>
          <button onClick={close} title="Later">Later beslissen</button>
        </footer>
      </div>
    </Modal>
  );
}

// ---------- voorkeuren ----------
function PrefsDialog() {
  const prefs = useUi((s) => s.prefs);
  const [space, setSpace] = useState(prefs.defaultSpace);
  const [mem, setMem] = useState(prefs.historyMemoryMB);
  const [auto, setAuto] = useState(prefs.autosaveSeconds);
  return (
    <Modal title="Voorkeuren" en="Preferences" onClose={close}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          const p = await api().setPrefs({ defaultSpace: space, historyMemoryMB: Math.max(256, mem), autosaveSeconds: Math.max(2, auto) });
          setUi({ prefs: p });
          for (const d of ui().docs) {
            d.historyBudgetMB = p.historyMemoryMB;
            d.autosaveSeconds = p.autosaveSeconds;
          }
          close();
        }}
      >
        <label title="Default Working Space">
          Standaard werkruimte (voor foto's zonder profiel en nieuwe documenten)
          <select value={space} onChange={(e) => setSpace(e.target.value as SpaceId)}>
            {SPACES.map((s) => <option key={s} value={s}>{spaceName(s)}</option>)}
          </select>
        </label>
        <label title="History Memory">
          Geheugen voor geschiedenis (MB)
          <input type="number" min={256} max={16384} step={256} value={mem} onChange={(e) => setMem(Number(e.target.value))} />
        </label>
        <p className="hint">Daarboven gaan oudere stappen naar de schijf. Je kunt altijd terug.</p>
        <label title="Autosave Interval">
          Automatisch bewaren na (seconden zonder wijziging)
          <input type="number" min={2} max={120} value={auto} onChange={(e) => setAuto(Number(e.target.value))} />
        </label>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button type="submit" className="primary">Bewaren</button>
        </footer>
      </form>
    </Modal>
  );
}

// ---------- over ----------
function AboutDialog() {
  return (
    <Modal title="Over YeluStudio" en="About" onClose={close}>
      <div className="form about">
        <div className="about-head"><Logo size={56} /><p><b>YeluStudio</b> 0.4 · fase 4 (gereedschappen, tekst, filters), in ontwikkeling</p></div>
        <p>Gebouwd met open-source onderdelen:</p>
        <ul>
          <li>Electron, React, zustand, dockview (MIT)</li>
          <li>Little CMS via lcms2 (MIT) voor kleurprofielen</li>
          <li>image-rs, jpeg-encoder, tiff (MIT/Apache-2.0)</li>
          <li>libwebp via webp-crate (BSD/MIT)</li>
          <li>rayon (MIT/Apache-2.0) voor rekenwerk op alle processorkernen</li>
          <li>craft-libs van storytold: craft-raw, craft-develop, craft-color-transform, craft-metadata (MIT/Apache-2.0) voor RAW-bestanden</li>
          <li>photocraft van storytold: photocraft-algo, -geom, -raster, -color (MIT/Apache-2.0) voor filters, uitvloeien, magnetische lasso, snelle selectie en retoucheren</li>
          <li>Gezichtsherkenning voor rode ogen: libfacedetection-gewichten (BSD-3-Clause)</li>
          <li>Camerakleurdata afgeleid van rawtoaces-data, Academy Software Foundation (Apache-2.0; CIE-kleurfuncties CC-BY-4.0)</li>
          <li>moxcms, zune-jpeg, jxl-onderdelen, brotli-decompressor, zlib-rs en andere (MIT, Apache-2.0, BSD of Zlib)</li>
          <li>Logo-letters naar TeX Gyre Heros (GUST Font License)</li>
        </ul>
        <p className="hint">Pictogrammen en ontwerp zijn eigen werk. De volledige lijst met licentieteksten staat in THIRD-PARTY-NOTICES.txt in de installatiemap.</p>
        <footer>
          <button className="primary" onClick={close}>Sluiten</button>
        </footer>
      </div>
    </Modal>
  );
}

// ---------- bevestiging, voortgang, meldingen ----------
function Confirm() {
  const c = useUi((s) => s.confirm);
  if (!c) return null;
  const answer = (v: string) => {
    setUi({ confirm: null });
    c.resolve(v);
  };
  return (
    <Modal title={c.title} onClose={() => answer('cancel')}>
      <div className="form">
        <p>{c.text}</p>
        <footer>
          {c.buttons.map((b) => (
            <button key={b.value} className={b.primary ? 'primary' : b.danger ? 'danger' : ''} onClick={() => answer(b.value)}>
              {b.label}
            </button>
          ))}
        </footer>
      </div>
    </Modal>
  );
}

function TaskOverlay() {
  const t = useUi((s) => s.task);
  if (!t) return null;
  return (
    <div className="modal-back task-back">
      <div className="modal task" role="alertdialog" aria-label={t.label}>
        <p>{t.label}…</p>
        <div className={`progress ${t.progress === null ? 'indeterminate' : ''}`}>
          <div style={{ width: `${Math.round((t.progress ?? 0.3) * 100)}%` }} />
        </div>
        <footer>
          <span className="hint">{t.progress !== null ? `${Math.round(t.progress * 100)} %` : ''}</span>
          <span className="grow" />
          {t.cancel && <button onClick={t.cancel} title="Cancel">Annuleren</button>}
        </footer>
      </div>
    </div>
  );
}

function Toasts() {
  const list = useUi((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind !== 'info' && <Icon.warning size={16} />}
          <span>{t.text}</span>
          <button className="icon-btn" title="Sluiten (Close)" onClick={() => setUi({ toasts: ui().toasts.filter((x) => x.id !== t.id) })}>
            <Icon.close size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Dialogs() {
  const d = useUi((s) => s.dialog);
  return (
    <>
      {d === 'new' && <NewDialog />}
      {d === 'export' && <ExportDialog />}
      {d === 'convert' && <ConvertDialog />}
      {d === 'shortcuts' && <ShortcutsDialog />}
      {d === 'recovery' && <RecoveryDialog />}
      {d === 'prefs' && <PrefsDialog />}
      {d === 'about' && <AboutDialog />}
      {d === 'raw' && <RawDialog />}
      {d === 'geometry' && <GeometryDialog />}
      {d === 'liquify' && <LiquifyDialog />}
      <SelectionDialogs />
      <Confirm />
      <TaskOverlay />
      <Toasts />
    </>
  );
}
