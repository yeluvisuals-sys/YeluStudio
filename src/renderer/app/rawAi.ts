// AI-ruisverwijdering rechtstreeks op het RAW-beeld. De ruisvrije versie wordt één keer berekend en op de
// schijf bewaard; de sterkte mengen gaat daarna meteen, ook na het wijzigen van andere instellingen.
import type { RawSettings } from '../../shared/api';
import { ensureModel } from './ai';

const none = () => new ArrayBuffer(0);

/** Staat de ruisvrije versie van dit bestand al klaar? (Haalt ze zo nodig van de schijf.) */
export async function rawCleanReady(path: string): Promise<boolean> {
  const { head } = await window.yelu.engineCall('raw_ai', { path, probe: true }, none());
  return head.done >= head.total;
}

/** Maakt de ruisvrije versie, in korte stukjes zodat de rest van het programma blijft werken. false = geen model. */
export async function makeRawClean(path: string, progress: (f: number) => void, signal?: AbortSignal): Promise<boolean> {
  if (await rawCleanReady(path)) return true;
  const model = await ensureModel('scunet');
  if (!model) return false;
  for (;;) {
    if (signal?.aborted) throw new DOMException('Geannuleerd', 'AbortError');
    const { head } = await window.yelu.engineCall('raw_ai', { path, model }, none());
    progress(head.done / head.total);
    if (head.done >= head.total) return true;
  }
}

/** Voor het ontwikkelen op volle grootte: zorgt dat de ruisvrije versie er is als de instellingen erom vragen. */
export async function ensureRawClean(path: string, s: RawSettings, progress: (f: number) => void = () => undefined, signal?: AbortSignal) {
  if (!(s.aiDenoise > 0)) return;
  if (!(await makeRawClean(path, progress, signal))) throw new Error('het AI-model voor ruisverwijdering is niet gedownload (zet "AI-sterkte" op 0 om zonder verder te gaan)');
}
