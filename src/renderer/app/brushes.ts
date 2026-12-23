// Penselen kiezen, bewaren, maken uit een selectie en inlezen uit .abr-bestanden.
import { convertColor } from '../../core/color';
import { fromHalf } from '../../core/half';
import { newId } from '../../core/document';
import { BUILTIN_BRUSHES, fromBase64, makeTip, presetsFromAbr, toBase64, TIP_MAX, type BrushPreset, type OwnTip } from '../../core/brushPresets';
import type { Symmetry } from '../../core/brushDabs';
import type { BrushSettings } from '../gpu/brush';
import { compile } from '../gpu/compositor';
import type { DocSession } from '../doc/session';
import { selectionBounds } from '../doc/retouchOps';
import { gatherMask } from '../doc/region';
import { BRUSH_KEY, isBrushTool, setUi, toast, ui, type BrushTool } from './store';

/** Gereedschappen die een eigen penseelpunt en variatie kennen. */
export const tipTool = (t: string): t is BrushTool => isBrushTool(t) && t !== 'smudge' && t !== 'mixer' && t !== 'remove';
/** Gereedschappen met een overvloeimodus voor de streek. */
export const BLEND_TOOLS = ['brush', 'pencil', 'clone', 'patternstamp', 'histbrush'];
/** Gereedschappen waarop gespiegeld schilderen werkt. */
export const SYMMETRY_TOOLS = ['brush', 'pencil', 'eraser', 'patternstamp', 'histbrush', 'dodge', 'burn', 'sponge', 'blur', 'sharpen'];

/** Het penseel waar het penseelpaneel op werkt: dat van het gekozen gereedschap, anders het gewone. */
export function brushKey(): (typeof BRUSH_KEY)[BrushTool] {
  const t = ui().tool;
  return tipTool(t) ? BRUSH_KEY[t] : 'brush';
}

export function setBrush(p: Partial<BrushSettings>) {
  const k = brushKey();
  setUi({ [k]: { ...ui()[k], ...p } } as never);
}

export function applyBrush(p: BrushPreset) {
  if (!tipTool(ui().tool)) setUi({ tool: 'brush' });
  setBrush({ size: p.size, hardness: p.hardness, spacing: p.spacing, tip: p.tip, dyn: p.dyn, opacity: p.opacity ?? 1, flow: p.flow ?? 1 });
}

/** De ingestelde symmetrie voor dit document, of null. */
export function symmetryFor(d: DocSession): Symmetry | null {
  const s = ui().symmetry;
  if (!s.type) return null;
  const c = s.center?.docId === d.id ? s.center : null;
  return { type: s.type, n: s.n, cx: c?.x ?? d.state.width / 2, cy: c?.y ?? d.state.height / 2 };
}

async function store(list: BrushPreset[]) {
  await window.yelu.setLibrary('brushes', list);
  const before = new Set(ui().brushes.map((b) => b.tip?.id));
  setUi({ brushes: list });
  const used = new Set(list.map((b) => b.tip?.id));
  const gone = [...before].filter((id): id is string => !!id && !id.startsWith('in-') && !used.has(id));
  // een punt die nog ingesteld staat, blijft op schijf tot de volgende opruiming
  const live = new Set(Object.values(BRUSH_KEY).map((k) => ui()[k].tip?.id));
  await window.yelu.removeTips(gone.filter((id) => !live.has(id)));
}

const freeName = (base: string) => {
  const names = new Set([...ui().brushes, ...BUILTIN_BRUSHES].map((b) => b.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
};

/** Bewaart het huidige penseel als voorinstelling. */
export async function saveBrush(name: string, group: string): Promise<BrushPreset> {
  const b = ui()[brushKey()];
  const p: BrushPreset = { id: newId('b'), name: freeName(name), group, size: b.size, hardness: b.hardness, spacing: b.spacing, tip: (b.tip as OwnTip) ?? null, dyn: b.dyn ?? {}, opacity: b.opacity, flow: b.flow };
  await store([...ui().brushes, p]);
  return p;
}
export const renameBrush = (id: string, name: string) => store(ui().brushes.map((b) => (b.id === id ? { ...b, name } : b)));
export const deleteBrush = (id: string) => store(ui().brushes.filter((b) => b.id !== id));
export const renameSet = (group: string, name: string) => store(ui().brushes.map((b) => (b.group === group ? { ...b, group: name } : b)));
export const deleteSet = (group: string) => store(ui().brushes.filter((b) => b.group !== group));

/** Maakt een penseelpunt van de selectie (of de hele foto): donker wordt verf, wit blijft leeg. */
export async function defineBrush(d: DocSession): Promise<void> {
  const st = d.history.current;
  const b = (st.selection && (await selectionBounds(d, st.selection))) || { x: 0, y: 0, w: st.width, h: st.height };
  await d.fx.ensure(st.layers);
  const p = compile(st, { fx: d.fx });
  const big = Math.max(b.w, b.h);
  let w = b.w, h = b.h;
  let at: (x: number, y: number) => [number, number, number, number];
  if (big <= 4096) {
    const px = new Uint16Array(await d.compositor.readComposite(st, p, undefined, undefined, b));
    at = (x, y) => { const i = (y * w + x) * 4; return [fromHalf(px[i]), fromHalf(px[i + 1]), fromHalf(px[i + 2]), fromHalf(px[i + 3])]; };
  } else {
    const img = await d.compositor.readSmall(p, Math.ceil((Math.max(st.width, st.height) * TIP_MAX) / big), 'penseel');
    if (!img) throw new Error('De foto is gesloten.');
    w = Math.max(1, Math.floor(b.w / img.scale));
    h = Math.max(1, Math.floor(b.h / img.scale));
    const ox = Math.floor(b.x / img.scale), oy = Math.floor(b.y / img.scale);
    at = (x, y) => { const i = (Math.min(img.h - 1, y + oy) * img.w + Math.min(img.w - 1, x + ox)) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]]; };
  }
  const sel = st.selection ? await gatherMask(d, st.selection.tiles, 0, b) : null;
  const g = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = at(x, y);
      const s = convertColor([c[0], c[1], c[2]], st.space, 'srgb');
      const lum = Math.min(1, Math.max(0, s[0] * 0.3 + s[1] * 0.59 + s[2] * 0.11));
      let v = (1 - lum) * c[3];
      if (sel) v *= fromHalf(sel[Math.min(b.h - 1, Math.floor((y * b.h) / h)) * b.w + Math.min(b.w - 1, Math.floor((x * b.w) / w))]);
      g[y * w + x] = Math.round(v * 255);
    }
  const name = freeName('Eigen penseel');
  const t = makeTip(newId('t'), name, g, w, h);
  if (!t) throw new Error('Hier is alles wit of doorzichtig. Een penseelpunt maak je van iets donkers op een lichte achtergrond.');
  await window.yelu.saveTip(t.tip.id, t.px.slice().buffer);
  const size = Math.min(2500, Math.max(t.tip.w, t.tip.h));
  const preset: BrushPreset = { id: newId('b'), name, group: 'Eigen penselen', size, hardness: 1, spacing: 0.25, tip: t.tip, dyn: {} };
  await store([...ui().brushes, preset]);
  applyBrush(preset);
  toast(`${name} is bewaard en gekozen (${t.tip.w} × ${t.tip.h}). Je vindt het in het paneel Penselen.`);
}

interface SetFile { app: 'YeluStudio'; type: 'penselen'; version: 1; brushes: BrushPreset[]; tips: Record<string, string> }

export async function exportSet(group: string): Promise<void> {
  const list = ui().brushes.filter((b) => b.group === group);
  const tips: Record<string, string> = {};
  for (const b of list) {
    if (!b.tip || b.tip.id.startsWith('in-') || tips[b.tip.id]) continue;
    const px = await window.yelu.loadTip(b.tip.id);
    if (px) tips[b.tip.id] = toBase64(new Uint8Array(px));
  }
  const f: SetFile = { app: 'YeluStudio', type: 'penselen', version: 1, brushes: list, tips };
  const at = await window.yelu.saveBrushFile(group, JSON.stringify(f));
  if (at) toast(`De set "${group}" is bewaard (${list.length} penselen).`);
}

export async function loadBrushFiles(): Promise<void> {
  const files = await window.yelu.openBrushFiles();
  for (const f of files) {
    if (f.ext === 'abr') {
      const { readAbr } = await import('ag-psd/dist-es/abr');
      let abr;
      try {
        abr = readAbr(new Uint8Array(f.data));
      } catch (e: any) {
        throw new Error(`${f.name}.abr kan niet gelezen worden (${e?.message ?? e}).`);
      }
      const r = presetsFromAbr(abr, f.name, () => newId('b'));
      if (!r.presets.length) throw new Error(`In ${f.name}.abr staan geen penselen die YeluStudio kan gebruiken.`);
      for (const t of r.tips) await window.yelu.saveTip(t.tip.id, t.px.slice().buffer);
      await store([...ui().brushes, ...r.presets]);
      const notes = [r.skipped && `${r.skipped} overgeslagen (borstelharen of een onbekende vorm)`, r.simplified && `${r.simplified} zonder hun tweede punt of kleurvariatie`].filter(Boolean);
      toast(`${r.presets.length} penselen geladen uit ${f.name}.abr${notes.length ? '; ' + notes.join(', ') : ''}.`, notes.length ? 'warning' : 'info');
    } else {
      let j: SetFile;
      try {
        j = JSON.parse(new TextDecoder().decode(f.data));
      } catch {
        throw new Error(`${f.name} is geen geldige penseelset.`);
      }
      if (j?.type !== 'penselen' || !Array.isArray(j.brushes)) throw new Error(`${f.name} is geen geldige penseelset.`);
      const ids = new Map<string, string>();
      for (const [id, data] of Object.entries(j.tips ?? {})) {
        const n = newId('t');
        ids.set(id, n);
        await window.yelu.saveTip(n, fromBase64(data).slice().buffer);
      }
      const list = j.brushes.filter((b) => b?.name && b.size > 0).map((b) => ({ ...b, id: newId('b'), tip: b.tip ? (b.tip.id.startsWith('in-') ? b.tip : ids.has(b.tip.id) ? { ...b.tip, id: ids.get(b.tip.id)! } : null) : null }));
      await store([...ui().brushes, ...list]);
      toast(`${list.length} penselen geladen.`);
    }
  }
}
