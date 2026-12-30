// Gereedschappen en hun groepen in de gereedschapsbalk. Een groep toont het laatst gekozen
// gereedschap; rechtsklik (of lang indrukken) toont de andere. De sneltoets van een groep kiest
// de groep; nogmaals drukken wisselt naar het volgende gereedschap in de groep.
import { setUi, ui, type ToolId } from './store';
import type { Icon } from '../components/icons';

export interface ToolDef {
  id: ToolId;
  nl: string;
  en: string;
  icon: keyof typeof Icon;
}

export interface ToolGroup {
  id: string;
  action: string;
  tools: ToolDef[];
}

export const TOOL_GROUPS: ToolGroup[] = [
  { id: 'move', action: 'tool.move', tools: [{ id: 'move', nl: 'Verplaatsen', en: 'Move Tool', icon: 'move' }] },
  {
    id: 'marquee',
    action: 'tool.marquee',
    tools: [
      { id: 'marquee', nl: 'Rechthoekig selectiekader', en: 'Rectangular Marquee Tool', icon: 'marquee' },
      { id: 'ellipse', nl: 'Ovaal selectiekader', en: 'Elliptical Marquee Tool', icon: 'ellipse' },
      { id: 'circle', nl: 'Rond selectiekader', en: 'Circular Marquee Tool', icon: 'circle' },
    ],
  },
  {
    id: 'lasso',
    action: 'tool.lasso',
    tools: [
      { id: 'lasso', nl: 'Lasso', en: 'Lasso Tool', icon: 'lasso' },
      { id: 'polylasso', nl: 'Veelhoeklasso', en: 'Polygonal Lasso Tool', icon: 'polylasso' },
      { id: 'maglasso', nl: 'Magnetische lasso', en: 'Magnetic Lasso Tool', icon: 'magLasso' },
    ],
  },
  {
    id: 'wand',
    action: 'tool.wand',
    tools: [
      { id: 'objsel', nl: 'Objectselectie (AI)', en: 'Object Selection Tool (AI, local)', icon: 'objSel' },
      { id: 'quicksel', nl: 'Snelle selectie', en: 'Quick Selection Tool', icon: 'quickSel' },
      { id: 'wand', nl: 'Toverstaf', en: 'Magic Wand Tool', icon: 'wand' },
    ],
  },
  { id: 'eyedropper', action: 'tool.eyedropper', tools: [{ id: 'eyedropper', nl: 'Pipet', en: 'Eyedropper Tool', icon: 'eyedropper' }, { id: 'measure', nl: 'Meetlat', en: 'Ruler Tool', icon: 'ruler' }, { id: 'note', nl: 'Notitie', en: 'Note Tool', icon: 'note' }] },
  {
    id: 'retouch',
    action: 'tool.retouch',
    tools: [
      { id: 'spot', nl: 'Snel retoucheerpenseel', en: 'Spot Healing Brush Tool', icon: 'spot' },
      { id: 'remove', nl: 'Verwijderpenseel (AI)', en: 'Remove Tool', icon: 'removeBrush' },
      { id: 'heal', nl: 'Retoucheerpenseel', en: 'Healing Brush Tool', icon: 'heal' },
      { id: 'patch', nl: 'Patch', en: 'Patch Tool', icon: 'patch' },
      { id: 'camove', nl: 'Inhoudbewust verplaatsen', en: 'Content-Aware Move Tool', icon: 'caMove' },
      { id: 'redeye', nl: 'Rode ogen', en: 'Red Eye Tool', icon: 'redEye' },
    ],
  },
  {
    id: 'brush',
    action: 'tool.brush',
    tools: [
      { id: 'brush', nl: 'Penseel', en: 'Brush Tool', icon: 'brush' },
      { id: 'pencil', nl: 'Potlood', en: 'Pencil Tool', icon: 'pencil' },
      { id: 'colorreplace', nl: 'Kleur vervangen', en: 'Color Replacement Tool', icon: 'colorReplace' },
      { id: 'mixer', nl: 'Mengpenseel', en: 'Mixer Brush Tool', icon: 'mixer' },
    ],
  },
  { id: 'stamp', action: 'tool.stamp', tools: [{ id: 'clone', nl: 'Kloonstempel', en: 'Clone Stamp Tool', icon: 'stamp' }, { id: 'patternstamp', nl: 'Patroonstempel', en: 'Pattern Stamp Tool', icon: 'patternStamp' }] },
  { id: 'histbrush', action: 'tool.history', tools: [{ id: 'histbrush', nl: 'Historiepenseel', en: 'History Brush Tool', icon: 'histBrush' }] },
  {
    id: 'eraser',
    action: 'tool.eraser',
    tools: [
      { id: 'eraser', nl: 'Gum', en: 'Eraser Tool', icon: 'eraser' },
      { id: 'bgeraser', nl: 'Achtergrondgum', en: 'Background Eraser Tool', icon: 'bgEraser' },
      { id: 'magiceraser', nl: 'Tovergum', en: 'Magic Eraser Tool', icon: 'magicEraser' },
    ],
  },
  {
    id: 'gradient',
    action: 'tool.gradient',
    tools: [
      { id: 'gradient', nl: 'Verloop', en: 'Gradient Tool', icon: 'gradient' },
      { id: 'bucket', nl: 'Emmer', en: 'Paint Bucket Tool', icon: 'bucket' },
    ],
  },
  {
    id: 'blur',
    action: 'tool.blur',
    tools: [
      { id: 'blur', nl: 'Vervagen', en: 'Blur Tool', icon: 'blurTool' },
      { id: 'sharpen', nl: 'Verscherpen', en: 'Sharpen Tool', icon: 'sharpenTool' },
      { id: 'smudge', nl: 'Natte vinger', en: 'Smudge Tool', icon: 'smudge' },
    ],
  },
  {
    id: 'tone',
    action: 'tool.tone',
    tools: [
      { id: 'dodge', nl: 'Tegenhouden', en: 'Dodge Tool', icon: 'dodge' },
      { id: 'burn', nl: 'Doordrukken', en: 'Burn Tool', icon: 'burn' },
      { id: 'sponge', nl: 'Spons', en: 'Sponge Tool', icon: 'sponge' },
    ],
  },
  {
    id: 'pen',
    action: 'tool.pen',
    tools: [
      { id: 'pen', nl: 'Pen', en: 'Pen Tool', icon: 'pen' },
      { id: 'freepen', nl: 'Vrije pen', en: 'Freeform Pen Tool', icon: 'freePen' },
      { id: 'curvpen', nl: 'Krommingspen', en: 'Curvature Pen Tool', icon: 'curvPen' },
      { id: 'addanchor', nl: 'Ankerpunt toevoegen', en: 'Add Anchor Point Tool', icon: 'addAnchor' },
      { id: 'delanchor', nl: 'Ankerpunt verwijderen', en: 'Delete Anchor Point Tool', icon: 'delAnchor' },
      { id: 'convert', nl: 'Punt omzetten', en: 'Convert Point Tool', icon: 'convertPoint' },
    ],
  },
  {
    id: 'pathsel',
    action: 'tool.pathsel',
    tools: [
      { id: 'pathsel', nl: 'Padselectie', en: 'Path Selection Tool', icon: 'pathSel' },
      { id: 'direct', nl: 'Direct selecteren', en: 'Direct Selection Tool', icon: 'direct' },
    ],
  },
  {
    id: 'text',
    action: 'tool.text',
    tools: [
      { id: 'text', nl: 'Horizontale tekst', en: 'Horizontal Type Tool', icon: 'text' },
      { id: 'vtext', nl: 'Verticale tekst', en: 'Vertical Type Tool', icon: 'vtext' },
    ],
  },
  {
    id: 'shape',
    action: 'tool.shape',
    tools: [
      { id: 'rectShape', nl: 'Rechthoek', en: 'Rectangle Tool', icon: 'rectShape' },
      { id: 'ellipseShape', nl: 'Ovaal', en: 'Ellipse Tool', icon: 'ellipseShape' },
      { id: 'polyShape', nl: 'Veelhoek', en: 'Polygon Tool', icon: 'polyShape' },
      { id: 'lineShape', nl: 'Lijn', en: 'Line Tool', icon: 'lineShape' },
      { id: 'customShape', nl: 'Eigen vorm', en: 'Custom Shape Tool', icon: 'customShape' },
    ],
  },
  {
    id: 'hand',
    action: 'tool.hand',
    tools: [
      { id: 'hand', nl: 'Hand', en: 'Hand Tool', icon: 'hand' },
      { id: 'rotate', nl: 'Weergave roteren', en: 'Rotate View Tool', icon: 'rotate' },
    ],
  },
  { id: 'zoom', action: 'tool.zoom', tools: [{ id: 'zoom', nl: 'Zoomen', en: 'Zoom Tool', icon: 'zoom' }] },
];

export const TOOL_BY_ID = Object.fromEntries(TOOL_GROUPS.flatMap((g) => g.tools.map((t) => [t.id, t]))) as Record<ToolId, ToolDef>;
export const GROUP_OF = Object.fromEntries(TOOL_GROUPS.flatMap((g) => g.tools.map((t) => [t.id, g]))) as Record<ToolId, ToolGroup>;

export const SHAPE_TOOLS: Partial<Record<ToolId, import('../../core/document').ShapeKind>> = { rectShape: 'rect', ellipseShape: 'ellipse', lineShape: 'line', polyShape: 'polygon', customShape: 'custom' };

export const SELECTION_TOOLS: ToolId[] = ['marquee', 'ellipse', 'circle', 'lasso', 'polylasso', 'maglasso', 'quicksel', 'objsel', 'wand'];

/** De groepen in de volgorde die de gebruiker koos; nieuwe groepen komen achteraan. */
export function orderedGroups(order: string[]): ToolGroup[] {
  const at = (g: ToolGroup) => { const i = order.indexOf(g.id); return i < 0 ? order.length : i; };
  return [...TOOL_GROUPS].sort((a, b) => at(a) - at(b));
}

/** Het gereedschap dat een groep nu toont. */
export function currentOf(g: ToolGroup): ToolDef {
  const id = ui().toolInGroup[g.id];
  return g.tools.find((t) => t.id === id) ?? g.tools[0];
}

export function chooseTool(id: ToolId) {
  const g = GROUP_OF[id];
  setUi({ tool: id, toolInGroup: { ...ui().toolInGroup, [g.id]: id } });
}

/** Sneltoets van een groep: eerst de groep kiezen, daarna door de groep wisselen. */
export function groupKey(groupId: string) {
  const g = TOOL_GROUPS.find((x) => x.id === groupId)!;
  const cur = currentOf(g);
  if (GROUP_OF[ui().tool]?.id === g.id && g.tools.length > 1) {
    const i = g.tools.findIndex((t) => t.id === ui().tool);
    chooseTool(g.tools[(i + 1) % g.tools.length].id);
  } else chooseTool(cur.id);
}
