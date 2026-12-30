// Koppeling tussen vormlagen en het padgereedschap; apart, zodat session.ts en shapeOps.ts niet op elkaar wachten bij het laden.
import type { Layer, PixelLayer } from '../../core/document';
import type { VectorPath } from '../../core/path';
import type { DocSession } from './session';

/** Een vormlaag met een eigen pad: haar punten zijn te bewerken als een gewoon pad. */
export const SHAPE_PATH = 'vorm:';
/** Ingevuld door shapeOps: punten van een vormlaag lezen en terugzetten. */
export const shapePoints: { read: (l: Layer) => VectorPath['subpaths'] | null; write: (d: DocSession, l: Layer, subs: VectorPath['subpaths']) => Partial<PixelLayer> | null } = { read: () => null, write: () => null };
