// De vijf kloonbronnen en het vlak voor klonen in perspectief.
import { DocSession } from '../doc/session';
import { setUi, ui, type CloneSlot } from './store';

DocSession.byId = (id) => ui().docs.find((d) => d.id === id);

/** Wijzigt de gekozen bron. */
export function setCloneSlot(p: Partial<CloneSlot>) {
  const { cloneSlots, cloneSlot } = ui();
  setUi({ cloneSlots: cloneSlots.map((s, i) => (i === cloneSlot ? { ...s, ...p } : s)) });
}

/** Vormen vier hoeken in deze volgorde een bruikbaar vlak (geen kruising, niet plat)? */
export function convex(q: [number, number][]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4], [cx, cy] = q[(i + 2) % 4];
    const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(z) < 4) return false;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}
