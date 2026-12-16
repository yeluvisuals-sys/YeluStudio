// Bewerkingen met paden: pad → selectie, pad vullen, pad omlijnen met het penseel, selectie → pad.
import type { DocSession } from './session';
import { combine, fillSelection, modifiedSelection, setSelection, shapeSelection } from './selectionOps';
import { gatherMask, regionAround } from './region';
import { newId } from '../../core/document';
import { flatten, pathPolygons, type SubPath, type Vec, type VectorPath } from '../../core/path';
import { fitAnchors, polygonArea, simplifyClosed, traceMask } from '../../core/pathTrace';
import type { SelectMode } from '../../core/selection';
import type { BrushSettings } from '../gpu/brush';

export async function pathToSelection(d: DocSession, path: VectorPath, mode: SelectMode, antiAlias = true, feather = 0) {
  const polys = pathPolygons(path);
  if (!polys.length) throw new Error('het pad heeft geen gesloten vorm');
  let shape = shapeSelection(d, polys, antiAlias);
  if (shape && feather > 0) shape = await modifiedSelection(d, shape, 'feather', feather);
  const next = await combine(d, d.state.selection ?? null, shape, mode);
  setSelection(d, next, 'Pad naar selectie');
}

/** Vult het pad met een kleur op de actieve laag (binnen een eventuele selectie). */
export async function fillPath(d: DocSession, path: VectorPath, color: [number, number, number], opacity = 1) {
  const polys = pathPolygons(path);
  if (!polys.length) throw new Error('het pad heeft geen gesloten vorm');
  let area = shapeSelection(d, polys, true);
  const sel = d.history.current.selection;
  if (sel && area) area = await combine(d, sel, area, 'intersect');
  if (!area) return;
  await fillSelection(d, color, 'Pad vullen', area, opacity);
}

/** Tekent het penseel langs het pad (één geschiedenisstap). */
export async function strokePath(d: DocSession, path: VectorPath, settings: BrushSettings, color: [number, number, number], erase = false) {
  if (!path.subpaths.some((s) => s.anchors.length > 1)) throw new Error('het pad heeft geen lijnen');
  d.beginStroke(settings, erase ? 'erase' : 'paint', color);
  for (const sp of path.subpaths) {
    const pts = flatten(sp, 0.2);
    if (pts.length < 2) continue;
    if (sp.closed) pts.push(pts[0]);
    // nieuw subpad: penseel optillen = tussenstuk niet tekenen
    await d.liftStroke();
    for (const p of pts) await d.strokeTo(p[0], p[1]);
  }
  await d.endStroke();
}

// ---------- selectie → pad ----------

/**
 * Volgt de randen van een selectie (drempel 50 %) langs de pixelranden en vereenvoudigt
 * die tot een pad. `tolerance` = maximale afwijking in pixels.
 */
export async function selectionToPath(d: DocSession, tolerance: number, signal?: AbortSignal): Promise<VectorPath> {
  const sel = d.history.current.selection;
  if (!sel) throw new Error('er is geen selectie');
  const R = regionAround(d.history.current, Object.keys(sel.tiles), 0);
  if (!R) throw new Error('de selectie is leeg');
  const mask = await gatherMask(d, sel.tiles, 0, R, signal);
  const loops = traceMask(mask, R.w, R.h);
  if (loops === null) throw new Error('de selectie is te grillig om om te zetten (te veel randen)');
  const subpaths: SubPath[] = [];
  for (const loop of loops) {
    const simple = simplifyClosed(loop, Math.max(0.5, tolerance));
    if (simple.length < 3 || Math.abs(polygonArea(simple)) < tolerance * tolerance) continue;
    subpaths.push({ closed: true, anchors: fitAnchors(simple.map(([x, y]) => [x + R.x, y + R.y] as Vec)) });
  }
  if (!subpaths.length) throw new Error('de selectie is te klein voor een pad');
  const names = new Set(d.paths.map((p) => p.name));
  let n = 1;
  while (names.has(`Pad ${n}`)) n++;
  return { id: newId('p'), name: `Pad ${n}`, subpaths };
}
