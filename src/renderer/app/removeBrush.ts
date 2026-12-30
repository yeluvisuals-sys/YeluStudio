// Verwijderpenseel: schilder over wat weg moet (of trek er een lus rond) en het lokale AI-model vult het op.
import { fromHalf } from '../../core/half';
import type { CloneSample } from '../../core/cloneMap';
import { fillLoops } from '../../core/fillLoops';
import type { DocSession } from '../doc/session';
import { aiRemoveMask } from '../doc/retouchOps';
import { ensureModel } from './ai';
import { runTask, toast, ui } from './store';

let dir: string | null = null;
let busy = false;

export const removeReady = () => !!dir;
export const removeBusy = () => {
  if (busy) toast('De vorige streek wordt nog uitgewerkt.', 'info');
  return busy;
};

/** Zorgt dat het model er staat (vraagt het eenmalig). */
export async function prepareRemove(): Promise<boolean> {
  if (dir) return true;
  dir = await ensureModel('lama');
  if (dir && ui().tool === 'remove') toast('Het verwijderpenseel is klaar: schilder over wat weg moet.', 'info');
  return !!dir;
}

/** Beëindigt de streek en vult op wat geschilderd of omcirkeld is. */
export async function applyRemove(d: DocSession, sample: CloneSample, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<void> {
  const s = await d.takeStrokeMask();
  if (!s || !dir) return;
  const m = new Float32Array(s.mask.length);
  for (let i = 0; i < m.length; i++) if (s.mask[i]) m[i] = fromHalf(s.mask[i]);
  fillLoops(m, s.R.w, s.R.h);
  await aiRemoveMask(d, dir, m, s.R, sample, onProgress, signal);
}

export async function removeStroke(d: DocSession) {
  busy = true;
  try {
    await runTask('Verwijderen', (p, signal) => applyRemove(d, ui().healSample, p, signal));
  } finally {
    busy = false;
  }
}
