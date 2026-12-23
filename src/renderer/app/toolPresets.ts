// Gereedschapsinstellingen bewaren en terughalen (Tool Presets), en terugzetten (Reset Tool).
import { newId } from '../../core/document';
import { BRUSH_KEY, isBrushTool, setUi, toast, ui, useUi, type ToolId } from './store';
import { TOOL_BY_ID } from './tools';

export interface ToolPreset {
  id: string;
  name: string;
  tool: ToolId;
  /** de instellingen van dit gereedschap, per onderdeel van de app-toestand */
  values: Record<string, unknown>;
}

const EXTRA: Partial<Record<ToolId, string[]>> = {
  clone: ['clone'], heal: ['clone'], spot: ['healSample'], remove: ['healSample'], dodge: ['tone'], burn: ['tone'], sponge: ['sponge'],
  colorreplace: ['replace'], bgeraser: ['bgErase'], blur: ['fxStrength'], sharpen: ['fxStrength'], smudge: ['fxStrength', 'smudgeOpts'],
  mixer: ['mixer'], patternstamp: ['patternStamp'], gradient: ['gradient'], bucket: ['bucket'], magiceraser: ['magicEraser'], eyedropper: ['sampleSize'], move: ['autoSelect', 'alignToDoc'],
  marquee: ['select', 'marquee'], ellipse: ['select', 'marquee'], circle: ['select'], lasso: ['select'], polylasso: ['select'], maglasso: ['select', 'magnetic'], wand: ['select', 'wand'], quicksel: ['select', 'quickSel'], objsel: ['select'],
  rectShape: ['shapeStyle'], ellipseShape: ['shapeStyle'], lineShape: ['shapeStyle'], polyShape: ['shapeStyle'], customShape: ['shapeStyle'],
};

/** Waar de instellingen van een gereedschap staan; leeg = niets in te stellen. */
export const toolKeys = (t: ToolId): string[] => [...(isBrushTool(t) ? [BRUSH_KEY[t]] : []), ...(EXTRA[t] ?? [])];

const read = (keys: string[], from: Record<string, unknown>) => Object.fromEntries(keys.map((k) => [k, structuredClone(from[k])]));

async function store(list: ToolPreset[]) {
  await window.yelu.setLibrary('toolPresets', list);
  setUi({ toolPresets: list });
}

export async function saveToolPreset(name: string, withColor: boolean) {
  const tool = ui().tool;
  await store([...ui().toolPresets, { id: newId('t'), name: name.trim() || TOOL_BY_ID[tool].nl, tool, values: read([...toolKeys(tool), ...(withColor ? ['fg'] : [])], ui() as never) }]);
}
export const deleteToolPreset = (id: string) => store(ui().toolPresets.filter((p) => p.id !== id));

export function applyToolPreset(p: ToolPreset) {
  if (!TOOL_BY_ID[p.tool]) return toast('Dit gereedschap bestaat niet meer.', 'warning');
  const start = useUi.getInitialState() as unknown as Record<string, unknown>;
  const ok = new Set([...toolKeys(p.tool), 'fg']);
  const values: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p.values)) {
    if (!ok.has(k)) continue;
    // instellingen die er later bijkwamen, krijgen hun beginwaarde
    values[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...(start[k] as object), ...structuredClone(v) } : v;
  }
  setUi({ tool: p.tool, ...values } as never);
}

/** Instellingen van één gereedschap (of van allemaal) terug naar het begin. */
export function resetTool(tool: ToolId | null) {
  const keys = tool ? toolKeys(tool) : [...new Set((Object.keys(TOOL_BY_ID) as ToolId[]).flatMap(toolKeys))];
  setUi(read(keys, useUi.getInitialState() as never) as never);
  toast(tool ? `${TOOL_BY_ID[tool].nl}: beginwaarden teruggezet.` : 'Alle gereedschappen staan terug op hun beginwaarden.');
}
