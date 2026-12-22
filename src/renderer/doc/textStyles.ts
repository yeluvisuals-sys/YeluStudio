// Tekenstijlen en alineastijlen, en wijzigingen aan meerdere tekstlagen in één stap.
import { find, updateLayer, type DocState, type PixelLayer, type TextInfo, type TextPreset } from '../../core/document';
import { RUN_KEYS, PARA_KEYS, normalizeRuns } from '../../core/textLayout';
import type { DocSession } from './session';
import { rebuildText } from './textOps';
import { textLayers } from './spell';

const pick = (o: any, keys: readonly string[]) => Object.fromEntries(keys.filter((k) => k !== 'cs' && o[k] !== undefined && o[k] !== false).map((k) => [k, o[k]]));

/** Opmaak voor een nieuwe stijl; een alineastijl bevat ook het lettertype. */
export const styleOf = (kind: TextPreset['kind'], cur: Partial<TextInfo>): TextPreset['style'] => pick(cur, kind === 'char' ? RUN_KEYS : [...RUN_KEYS, ...PARA_KEYS]);

/** Wat er op de tekst komt als je de stijl kiest; wat niet in de stijl zit, gaat terug naar gewoon. */
export function presetPatch(p: TextPreset): Partial<TextInfo> {
  const keys = p.kind === 'char' ? RUN_KEYS : [...RUN_KEYS, ...PARA_KEYS];
  return { ...Object.fromEntries(keys.map((k) => [k, undefined])), bold: false, italic: false, ...p.style, ...(p.kind === 'char' ? { cs: p.id } : { ps: p.id }) } as Partial<TextInfo>;
}

/** Een gewijzigde stijl op een tekst toepassen. Eigen afwijkingen van de stijl blijven staan. */
export function restyle(info: TextInfo, old: TextPreset, now: TextPreset): TextInfo {
  const keys = [...new Set([...Object.keys(old.style), ...Object.keys(now.style)])];
  const plain = (k: string, v: any) => (v === undefined && (k === 'bold' || k === 'italic') ? false : v);
  const change = (cur: any, base: any = {}) => {
    const out = { ...cur };
    for (const k of keys) {
      const was = plain(k, (old.style as any)[k]), next = plain(k, (now.style as any)[k]);
      const v = cur[k] === undefined ? base[k] : cur[k];
      if ((v || undefined) !== (was || undefined)) continue;
      if (next === undefined && !base[k]) delete out[k];
      else out[k] = next;
    }
    return out;
  };
  if (old.kind === 'para') return info.ps === old.id ? change(info) : info;
  const next: TextInfo = info.cs === old.id ? change(info) : info;
  if (!info.runs) return next;
  return { ...next, runs: normalizeRuns(info.runs.map((r) => (r.s?.cs === old.id ? { n: r.n, s: change(r.s, info) } : r)), info.content.length) };
}

export const usesPreset = (info: TextInfo, p: TextPreset) => (p.kind === 'para' ? info.ps === p.id : info.cs === p.id || !!info.runs?.some((r) => r.s?.cs === p.id));

/** Meerdere tekstlagen in één stap wijzigen. */
export async function retext(d: DocSession, change: Map<string, TextInfo>, label: string, extra: Partial<DocState> = {}) {
  const done: [string, Partial<PixelLayer>][] = [];
  for (const [id, info] of change) {
    const f = find(d.history.current.layers, id);
    if (!f || f.layer.kind !== 'pixel' || !f.layer.text) continue;
    const next = await rebuildText(d, f.layer, info);
    if (next) done.push([id, next]);
  }
  let st = d.history.current;
  for (const [id, p] of done) st = updateLayer(st, id, p);
  d.commit({ ...st, ...extra }, label);
}

export function addPreset(d: DocSession, p: TextPreset) {
  d.commit({ ...d.history.current, textStyles: [...(d.history.current.textStyles ?? []), p] }, 'Tekststijl bewaren');
}

export async function redefinePreset(d: DocSession, now: TextPreset) {
  const list = d.history.current.textStyles ?? [], old = list.find((p) => p.id === now.id);
  if (!old) return;
  const change = new Map(textLayers(d.history.current.layers).filter((l) => usesPreset(l.text, old)).map((l) => [l.id, restyle(l.text, old, now)]));
  await retext(d, change, 'Tekststijl wijzigen', { textStyles: list.map((p) => (p.id === now.id ? now : p)) });
}

/** De stijl verdwijnt; teksten houden hun uiterlijk. */
export function removePreset(d: DocSession, id: string) {
  const st = d.history.current;
  d.commit({ ...st, textStyles: st.textStyles?.filter((p) => p.id !== id) }, 'Tekststijl verwijderen');
}
