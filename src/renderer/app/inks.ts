// Kleurmodus van een document (RGB, grijswaarden, CMYK of Lab) en de inkttabellen uit de beeldmotor.
// De pixels blijven altijd RGB: grijs en CMYK zijn een vaste weergave plus de juiste export.
import { DEFAULT_INK_NAME, grayFn, setInkLoader, setInkTable, type ColorMode } from '../../core/inks';
import type { AdjustLayer } from '../../core/document';
import { newAdjustLayer } from '../../core/document';
import { toHalf } from '../../core/half';
import type { SpaceId } from '../../shared/api';
import type { DocSession } from '../doc/session';
import { setUi, toast, ui } from './store';

setInkLoader((space, profile) => {
  void window.yelu
    .engineCall('cmyk_tables', { space, cmykProfile: profile, n: 33, m: 17 }, new ArrayBuffer(0))
    .then((r) => {
      setInkTable(space, profile, { n: Number(r.head.n), m: Number(r.head.m), data: new Float32Array(r.payload) });
      setUi({ proofRev: ui().proofRev + 1, rev: ui().rev + 1 });
    })
    .catch((e) => toast(`Het CMYK-profiel ${profile ? `"${inkName(profile)}" ` : ''}lukt niet: ${String((e as Error)?.message ?? e)}`, 'error'));
});

export const inkName = (profile?: string) => (profile ? (profile.split(/[\\/]/).pop() ?? profile).replace(/\.ic[cm]$/i, '') : DEFAULT_INK_NAME);
export const MODE_NAMES: Record<ColorMode, { nl: string; en: string }> = {
  rgb: { nl: 'RGB-kleur', en: 'RGB Color' },
  gray: { nl: 'Grijswaarden', en: 'Grayscale' },
  cmyk: { nl: 'CMYK-kleur', en: 'CMYK Color' },
  lab: { nl: 'Lab-kleur', en: 'Lab Color' },
};

export function setMode(d: DocSession, mode: ColorMode, inkProfile = d.state.inkProfile) {
  const st = d.history.current;
  if ((st.mode ?? 'rgb') === mode && (mode !== 'cmyk' || st.inkProfile === inkProfile)) return;
  const { mode: _m, inkProfile: _p, ...rest } = st;
  void _m;
  void _p;
  d.commit({ ...rest, ...(mode !== 'rgb' && { mode }), ...(inkProfile && { inkProfile }) }, `Modus: ${MODE_NAMES[mode].nl}`);
  if (mode === 'cmyk') toast(`Je ziet het document nu zoals het gedrukt wordt op ${inkName(inkProfile)}. Exporteren maakt standaard een CMYK-bestand.`, 'info', 8000);
  else if (mode === 'gray') toast('Je ziet het document in grijswaarden; exporteren maakt standaard een grijswaardenbestand. De kleuren blijven bewaard als je teruggaat naar RGB.', 'info', 8000);
  else if (mode === 'lab') toast('Exporteren maakt standaard een Lab-TIFF. Werk met de aanpassing "Curven in CMYK of Lab" op helderheid en kleur apart.', 'info', 8000);
}

const grays = new Map<SpaceId, AdjustLayer>();
/** Alleen voor de weergave: alles in grijs, precies zoals de export het maakt. */
export function grayView(space: SpaceId): AdjustLayer {
  const hit = grays.get(space);
  if (hit) return hit;
  const f = grayFn(space), n = 49, h = new Uint16Array(n * n * n * 3);
  let i = 0;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) for (const v of f([r / (n - 1), g / (n - 1), b / (n - 1)])) h[i++] = toHalf(v);
  const bytes = new Uint8Array(h.buffer);
  let bin = '';
  for (let k = 0; k < bytes.length; k += 8192) bin += String.fromCharCode(...bytes.subarray(k, k + 8192));
  const l = newAdjustLayer('Grijswaarden', { type: 'lut', name: 'Grijswaarden', size: n, data: btoa(bin) });
  grays.set(space, l);
  return l;
}
