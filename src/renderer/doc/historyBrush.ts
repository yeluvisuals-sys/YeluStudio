// Historiepenseel: de laag zoals ze in een eerdere stap of momentopname was, om plaatselijk terug te schilderen.
import type { DocSession } from './session';
import { find, type TileRef } from '../../core/document';
import type { HistoryEntry } from '../../core/history';
import { ui } from '../app/store';

/** De gekozen stap of momentopname; zonder keuze (of als die vervallen is) de eerste stap. */
export function sourceEntry(d: DocSession): HistoryEntry {
  const s = ui().historySource;
  const h = d.history;
  return (s?.docId === d.id && [...h.snapshots, ...h.entries].find((e) => e.time === s.time && e.label === s.label)) || h.entries[0];
}

/** De tegels van de actieve laag in de bron, of waarom dat niet kan. */
export function historySource(d: DocSession): { tiles: Record<string, TileRef> } | string {
  const e = sourceEntry(d), st = d.history.current;
  if (e.state.width !== st.width || e.state.height !== st.height) return 'Het document had in de gekozen stap een ander formaat. Kies in Geschiedenis een latere stap als bron.';
  const l = find(e.state.layers, st.activeLayerId)?.layer;
  if (!l || l.kind !== 'pixel') return `Deze laag bestond nog niet in "${e.label}". Kies in Geschiedenis een latere stap als bron, of kies een andere laag.`;
  return { tiles: l.tiles };
}
