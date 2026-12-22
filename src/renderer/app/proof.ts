// Drukproef: een 3D-tabel uit de beeldmotor, alleen voor de weergave als bovenste aanpassingslaag.
import { newAdjustLayer, type AdjustLayer } from '../../core/document';
import type { Program } from '../gpu/compositor';
import type { DocSession } from '../doc/session';
import { grayView, inkName } from './inks';
import { setUi, toast, ui, type ProofSettings } from './store';

const cache = new Map<string, AdjustLayer>();
const busy = new Set<string>();

/** De drukproef die nu geldt: die van de gebruiker, of die van een CMYK-document. */
function settings(d: DocSession): ProofSettings {
  const p = ui().proof, st = d.state;
  if (p.on || st.mode !== 'cmyk') return p;
  return { on: true, gamut: false, profile: st.inkProfile ?? null, name: inkName(st.inkProfile), intent: 'relative', bpc: true };
}

const keyOf = (space: string, p: ProofSettings) => `${space}|${p.profile ?? ''}|${p.intent}|${p.bpc}|${p.gamut}`;

function toBase64(b: ArrayBuffer): string {
  const bytes = new Uint8Array(b);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}

/** De weergave van het document: met de drukproef, CMYK of grijswaarden erbovenop als dat aan staat. */
export function viewProgram(d: DocSession): Program {
  const st = d.state;
  // een CMYK- of grijswaardendocument toont altijd de gedrukte versie; een drukproef gaat voor
  if (!ui().proof.on && st.mode === 'gray') return d.programUnder(grayView(st.space));
  const p = settings(d);
  if (!p.on) return d.program;
  const k = keyOf(st.space, p);
  const l = cache.get(k);
  if (!l) void build(d, k, p);
  return d.programUnder(l ?? null);
}

const failed = new Set<string>();

async function build(d: DocSession, k: string, p: ProofSettings) {
  if (busy.has(k) || failed.has(k)) return;
  busy.add(k);
  try {
    const res = await d.api.engineCall('proof_lut', { space: d.state.space, profile: p.profile ?? '', intent: p.intent, bpc: p.bpc, gamut: p.gamut, size: 33 }, new ArrayBuffer(0));
    const head = res.head as { size: number; name: string };
    cache.set(k, newAdjustLayer('Drukproef', { type: 'lut', name: head.name, size: head.size, data: toBase64(res.payload) }));
    setUi({ proofRev: ui().proofRev + 1 });
  } catch (e) {
    toast(`Drukproef lukt niet: ${String((e as Error)?.message ?? e)}`, 'error');
    if (ui().proof.on) setUi({ proof: { ...ui().proof, on: false } });
    else failed.add(k); // een CMYK-document met een profiel dat er niet meer is: niet blijven proberen
  } finally {
    busy.delete(k);
  }
}
