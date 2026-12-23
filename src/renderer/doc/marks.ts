// Meetpunten en notities: horen bij het document, staan niet in de foto zelf.
import { newId, type DocNote } from '../../core/document';
import { toast } from '../app/store';
import type { DocSession } from './session';

const inside = (d: DocSession, x: number, y: number) => x >= 0 && y >= 0 && x < d.state.width && y < d.state.height;

export function addSampler(d: DocSession, x: number, y: number) {
  const st = d.history.current, list = st.samplers ?? [];
  if (!inside(d, x, y)) return;
  if (list.length >= 4) return toast('Er staan al vier meetpunten. Haal er een weg in het paneel Info.', 'warning');
  d.commit({ ...st, samplers: [...list, { x, y }] }, 'Meetpunt zetten');
}
export function removeSampler(d: DocSession, i: number) {
  const st = d.history.current;
  d.commit({ ...st, samplers: (st.samplers ?? []).filter((_, k) => k !== i) }, 'Meetpunt weghalen');
}

export const NOTE_COLORS = ['#ffd54a', '#7ec8ff', '#9be08a', '#ff9ec4'];

export function addNote(d: DocSession, x: number, y: number, color: string): string | null {
  if (!inside(d, x, y)) return null;
  const st = d.history.current, n: DocNote = { id: newId('n'), x, y, text: '', color };
  d.commit({ ...st, notes: [...(st.notes ?? []), n] }, 'Notitie');
  return n.id;
}
export function patchNote(d: DocSession, id: string, p: Partial<DocNote>, label = 'Notitie wijzigen') {
  const st = d.history.current, cur = st.notes?.find((n) => n.id === id);
  if (!cur || Object.entries(p).every(([k, v]) => cur[k as keyof DocNote] === v)) return;
  d.commit({ ...st, notes: st.notes!.map((n) => (n.id === id ? { ...n, ...p } : n)) }, label);
}
export function deleteNote(d: DocSession, id: string) {
  const st = d.history.current;
  d.commit({ ...st, notes: (st.notes ?? []).filter((n) => n.id !== id) }, 'Notitie verwijderen');
}
