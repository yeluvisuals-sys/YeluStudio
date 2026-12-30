// Gekoppelde slimme objecten (Linked Smart Objects): de inhoud komt uit een bestand op de schijf en is
// bij te werken als dat bestand verandert. Een kopie van de pixels blijft in het project, dus het beeld
// blijft staan als het bestand (even) weg is.
import { DocSession } from './session';
import { flatList, updateLayer, type PixelLayer, type SmartObject } from '../../core/document';
import { replaceContent } from './smartContent';
import { setUi, ui } from '../app/store';
import type { FileStat, SpaceId } from '../../shared/api';

export type LinkState = 'ok' | 'changed' | 'missing';
type Linked = NonNullable<SmartObject['linked']>;

export const linkKey = (d: DocSession, path: string) => `${d.id}|${path}`;
export const linkedLayers = (d: DocSession) => flatList(d.history.current.layers).filter((l): l is PixelLayer & { smart: SmartObject & { linked: Linked } } => l.kind === 'pixel' && !!l.smart?.linked);

export function linkState(d: DocSession, k: Linked): LinkState {
  const s = ui().links[linkKey(d, k.path)];
  return s === undefined ? 'ok' : s === null ? 'missing' : s.mtime !== k.mtime || s.size !== k.size ? 'changed' : 'ok';
}

const dirOf = (p: string) => p.replace(/[^\\/]*$/, '');
const nameOf = (p: string) => p.split(/[\\/]/).pop()!;

/** Zoekt het bestand op zijn plaats, of anders naast het project (na verhuizen van de map). */
async function locate(d: DocSession, path: string): Promise<(FileStat & { path: string }) | null> {
  const s = await d.api.fileStat(path);
  if (s) return { ...s, path };
  if (!d.filePath) return null;
  const near = dirOf(d.filePath) + nameOf(path);
  const n = near === path ? null : await d.api.fileStat(near);
  return n && { ...n, path: near };
}

/** Kijkt voor alle open documenten of gekoppelde bestanden gewijzigd of verdwenen zijn. */
export async function checkLinks() {
  const links: Record<string, (FileStat & { path: string }) | null> = {};
  for (const d of ui().docs) for (const path of new Set(linkedLayers(d).map((l) => l.smart.linked.path))) links[linkKey(d, path)] = await locate(d, path);
  if (JSON.stringify(links) !== JSON.stringify(ui().links)) setUi({ links });
}

/** De pixels van een afbeelding of project in de gevraagde werkruimte. */
export async function readSource(d: DocSession, path: string, space: SpaceId): Promise<{ name: string; w: number; h: number; pixels: ArrayBuffer }> {
  if (/\.yelu$/i.test(path)) {
    const s = await DocSession.fromProject(d.gpu, d.api, path);
    try {
      const { width: w, height: h, space: from } = s.history.current;
      let pixels = await s.compositePixels();
      if (from !== space) pixels = await d.api.convertPixels(from, space, pixels);
      return { name: nameOf(path), w, h, pixels };
    } finally {
      await s.close();
    }
  }
  const img = await d.api.decodeImage(path, space);
  return { name: img.name, w: img.info.width, h: img.info.height, pixels: img.pixels };
}

export async function placeLinked(d: DocSession, path: string, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const s = await d.api.fileStat(path);
  if (!s) throw new Error('Dit bestand bestaat niet meer.');
  if (d.filePath === path) throw new Error('Een project kan niet aan zichzelf gekoppeld worden.');
  const src = await readSource(d, path, d.history.current.space);
  onProgress?.(0.4);
  await d.placePixels(src.name, src.pixels, src.w, src.h, { path, ...s }, onProgress, signal);
  await checkLinks();
}

/** Leest het bestand opnieuw in (of een ander bestand) en zet het in het slim object. */
export async function updateLinked(d: DocSession, layerIds: string[], newPath?: string, onProgress?: (f: number) => void, signal?: AbortSignal) {
  const ls = linkedLayers(d).filter((l) => layerIds.includes(l.id));
  await d.atomic(newPath ? 'Opnieuw koppelen' : 'Gekoppelde inhoud bijwerken', async () => {
    for (const [i, l] of ls.entries()) {
      const at = await locate(d, newPath ?? l.smart.linked.path);
      if (!at) throw new Error(`${nameOf(l.smart.linked.path)} is niet gevonden. Koppel de laag opnieuw aan een bestand.`);
      const src = await readSource(d, at.path, d.history.current.space);
      await replaceContent(d, l.id, new Uint16Array(src.pixels), src.w, src.h, 'Gekoppelde inhoud bijwerken', { linked: { path: at.path, mtime: at.mtime, size: at.size } }, (f) => onProgress?.((i + f) / ls.length), signal);
    }
  });
  await checkLinks();
}

/** De koppeling losmaken: de pixels blijven in het project. */
export function embedLinked(d: DocSession, l: PixelLayer) {
  const { linked: _, ...smart } = l.smart!;
  d.commit(updateLayer(d.history.current, l.id, { smart } as Partial<PixelLayer>), 'Gekoppeld object insluiten');
}
