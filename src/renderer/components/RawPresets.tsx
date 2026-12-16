// Voorinstellingen in het RAW-venster: eigen presets, geïmporteerde Lightroom-presets en de
// Lightroom-instellingen (.xmp) die naast een RAW-bestand staan.
import { useEffect, useMemo, useState } from 'react';
import type { RawPreset, RawSettings } from '../../shared/api';
import { applyPreset, lookOf } from '../../core/presets';
import { runTask, toast } from '../app/store';
import { Fold } from './RawLook';

const api = () => window.yelu;

type Sidecar = { file: string; preset: Omit<RawPreset, 'id' | 'created'> };

export function PresetsPanel({ s, setAll, rawPath }: { s: RawSettings; setAll: (next: RawSettings) => void; rawPath: string | null }) {
  const [list, setList] = useState<RawPreset[]>([]);
  const [filter, setFilter] = useState('');
  const [saving, setSaving] = useState<{ name: string; group: string } | null>(null);
  const [note, setNote] = useState<{ name: string; skipped: string[] } | null>(null);
  const [sidecar, setSidecar] = useState<Sidecar | null>(null);
  const [openG, setOpenG] = useState<Record<string, boolean>>({});

  const reload = () => api().presetList().then(setList).catch(() => setList([]));
  useEffect(() => {
    reload();
  }, []);
  useEffect(() => {
    setSidecar(null);
    if (rawPath) api().rawSidecar(rawPath).then(setSidecar).catch(() => setSidecar(null));
  }, [rawPath]);

  const apply = (p: { name: string; settings: Record<string, unknown>; skipped: string[] }) => {
    setAll(applyPreset(s, p.settings));
    setNote({ name: p.name, skipped: p.skipped });
  };

  const doImport = async () => {
    const r = await runTask('Voorinstellingen importeren', () => api().presetImportDialog(), false);
    if (!r) return;
    await reload();
    if (r.added.length) toast(r.added.length === 1 ? `Voorinstelling "${r.added[0].name}" toegevoegd.` : `${r.added.length} voorinstellingen toegevoegd.`);
    if (r.errors.length) toast(`Niet gelukt: ${r.errors.slice(0, 3).join('; ')}${r.errors.length > 3 ? ' …' : ''}`, 'error');
  };

  const doSave = async () => {
    if (!saving || !saving.name.trim()) return;
    const g = saving.group.trim() || 'Eigen';
    await api().presetSave(saving.name.trim(), g, lookOf(s));
    setOpenG((o) => ({ ...o, [g]: true }));
    setSaving(null);
    await reload();
    toast(`Voorinstelling "${saving.name.trim()}" bewaard.`);
  };

  const remove = async (p: RawPreset) => {
    if (!window.confirm(`Voorinstelling "${p.name}" verwijderen?`)) return;
    await api().presetDelete(p.id);
    reload();
  };

  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const m = new Map<string, RawPreset[]>();
    for (const p of list) {
      if (f && !p.name.toLowerCase().includes(f) && !p.group.toLowerCase().includes(f)) continue;
      if (!m.has(p.group)) m.set(p.group, []);
      m.get(p.group)!.push(p);
    }
    for (const v of m.values()) v.sort((a, b) => a.name.localeCompare(b.name, 'nl', { numeric: true }));
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'nl'));
  }, [list, filter]);

  return (
    <Fold title="Voorinstellingen" en="Presets" open={!!sidecar}>
      {sidecar && (
        <div className="preset-sidecar">
          <span title={sidecar.file}>Er staan Lightroom-instellingen naast dit bestand.</span>
          <button type="button" className="primary" title="Lightroom-instellingen overnemen (Import XMP sidecar)" onClick={() => apply({ ...sidecar.preset, name: 'Lightroom-instellingen van deze foto' })}>
            Overnemen
          </button>
        </div>
      )}
      <div className="preset-actions">
        <button type="button" onClick={doImport} title="Lightroom-voorinstellingen importeren: .xmp, .lrtemplate of een .zip (Import Presets)">
          Importeren…
        </button>
        <button type="button" onClick={() => setSaving({ name: '', group: 'Eigen' })} title="Huidige instellingen als voorinstelling bewaren, zonder lens en perspectief (Create Preset)">
          Huidige bewaren…
        </button>
      </div>
      {saving && (
        <form
          className="preset-save"
          onSubmit={(e) => {
            e.preventDefault();
            doSave();
          }}
        >
          <label>
            <span>Naam</span>
            <input autoFocus value={saving.name} onChange={(e) => setSaving({ ...saving, name: e.target.value })} placeholder="bv. Porsche donker" />
          </label>
          <label>
            <span>Groep</span>
            <input value={saving.group} onChange={(e) => setSaving({ ...saving, group: e.target.value })} />
          </label>
          <div className="preset-actions">
            <button type="submit" className="primary" disabled={!saving.name.trim()}>
              Bewaren
            </button>
            <button type="button" onClick={() => setSaving(null)}>
              Annuleren
            </button>
          </div>
        </form>
      )}
      {list.length > 8 && (
        <label className="preset-filter">
          <span className="sr-only">Zoeken</span>
          <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Zoeken in voorinstellingen" title="Zoeken (Search)" />
        </label>
      )}
      {list.length === 0 && !saving && <p className="hint">Nog geen voorinstellingen. Importeer je Lightroom-presets of bewaar de huidige instellingen.</p>}
      <div className="preset-list">
        {groups.map(([g, items]) => (
          <details
            key={g}
            open={!!filter || (openG[g] ?? groups.length <= 3)}
            onToggle={(e) => {
              const now = (e.currentTarget as HTMLDetailsElement).open;
              if (!filter && now !== (openG[g] ?? groups.length <= 3)) setOpenG((o) => ({ ...o, [g]: now }));
            }}
          >
            <summary>
              {g} <span className="dim">{items.length}</span>
            </summary>
            {items.map((p) => (
              <div key={p.id} className="preset-row">
                <button type="button" className="preset-name" onClick={() => apply(p)} title={p.skipped.length ? `Toepassen. Niet overgenomen: ${p.skipped.join(', ')}` : 'Toepassen (Apply)'}>
                  {p.name}
                </button>
                <button type="button" className="icon-btn preset-del" onClick={() => remove(p)} title={`"${p.name}" verwijderen (Delete)`} aria-label={`${p.name} verwijderen`}>
                  ×
                </button>
              </div>
            ))}
          </details>
        ))}
      </div>
      {note && (
        <p className="hint preset-note">
          Toegepast: {note.name}.{note.skipped.length > 0 && <> Niet overgenomen: {note.skipped.join(', ')}.</>}
        </p>
      )}
    </Fold>
  );
}
