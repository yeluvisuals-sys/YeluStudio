// Drukproef: een 3D-tabel uit de beeldmotor, alleen voor de weergave als bovenste aanpassingslaag.
import { newAdjustLayer, type AdjustLayer, type DocState } from '../../core/document';
import type { DocSession } from '../doc/session';
import { setUi, toast, ui, type ProofSettings } from './store';

const cache = new Map<string, AdjustLayer>();
const busy = new Set<string>();

const keyOf = (space: string, p: ProofSettings) => `${space}|${p.profile ?? ''}|${p.intent}|${p.bpc}|${p.gamut}`;

function toBase64(b: ArrayBuffer): string {
  const bytes = new Uint8Array(b);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}

/** De staat zoals ze getoond wordt: met de drukproef erbovenop als die aan staat. */
export function viewState(d: DocSession): DocState {
  const p = ui().proof;
  const st = d.state;
  if (!p.on) return st;
  const k = keyOf(st.space, p);
  const l = cache.get(k);
  if (!l) {
    void build(d, k);
    return st;
  }
  return { ...st, layers: [l, ...st.layers] };
}

async function build(d: DocSession, k: string) {
  if (busy.has(k)) return;
  busy.add(k);
  const p = ui().proof;
  try {
    const res = await d.api.engineCall('proof_lut', { space: d.state.space, profile: p.profile ?? '', intent: p.intent, bpc: p.bpc, gamut: p.gamut, size: 33 }, new ArrayBuffer(0));
    const head = res.head as { size: number; name: string };
    cache.set(k, newAdjustLayer('Drukproef', { type: 'lut', name: head.name, size: head.size, data: toBase64(res.payload) }));
    setUi({ proofRev: ui().proofRev + 1 });
  } catch (e) {
    toast(`Drukproef lukt niet: ${String((e as Error)?.message ?? e)}`, 'error');
    setUi({ proof: { ...ui().proof, on: false } });
  } finally {
    busy.delete(k);
  }
}
