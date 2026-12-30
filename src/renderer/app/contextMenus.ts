// Wat er in de rechtsklikmenu's staat: op de foto (per gereedschap), op een laag en op een masker.
import { isFill } from '../../core/adjust';
import { canStyle } from '../doc/layerStyles';
import type { Item } from '../components/MenuBar';
import { labelItems } from '../components/MenuBar';
import { find } from '../../core/document';
import { layersAt, namesOf } from '../doc/pick';
import type { DocSession } from '../doc/session';
import { activeTransform, cancelTransform, commitTransform } from '../components/transformTool';
import { SELECTION_TOOLS } from './tools';
import { isBrushTool, setUi, ui, choose } from './store';
import { UNIT_NAMES, type Unit } from '../../core/units';

const id = (...ids: string[]): Item[] => ids.map((x) => (x === '-' ? 'sep' : { id: x }));

/** Rechtsklik op de foto, op het punt (docX, docY). */
export async function canvasMenu(d: DocSession, x: number, y: number, [docX, docY]: [number, number]) {
  const t = ui().tool, items: Item[] = [], s = d.state;
  if (activeTransform()) {
    return setUi({ menu: { x, y, items: [
      { label: 'Toepassen (Enter)', en: 'Commit Transform', act: () => void commitTransform() },
      { label: 'Annuleren (Esc)', en: 'Cancel Transform', act: cancelTransform }, 'sep',
      ...id('edit.warp', '-', 'edit.rot180', 'edit.rot90', 'edit.rot-90', '-', 'edit.flipH', 'edit.flipV'),
    ] } });
  }
  if (isBrushTool(t)) return setUi({ menu: { x, y, brush: t, items: ['sep', ...id('brush.softer', 'brush.harder'), 'sep', { id: 'panel:brushes', nl: 'Alle penselen…', en: 'Brushes' }] } });
  if (t === 'move') {
    // de lagen onder de muis, bovenste eerst, zoals in Photoshop
    for (const l of namesOf(d, await layersAt(d, docX, docY))) items.push({ label: l.name, en: 'Select Layer', check: l.id === s.activeLayerId, act: () => d.setUiState({ activeLayerId: l.id, editMask: false }) });
    if (items.length) items.push('sep');
    items.push(...id('layer.duplicate', 'layer.delete', '-', 'layer.toFront', 'layer.raise', 'layer.lower', 'layer.toBack', '-', 'layer.link', 'layer.group', 'layer.clip', '-', 'edit.freeTransform', 'layer.style'));
  } else if (SELECTION_TOOLS.includes(t) && s.selection) {
    items.push(...id('select.deselect', 'select.invert', 'select.feather', 'select.refine', 'select.save', '-', 'layer.duplicate', 'layer.cutToLayer', 'layer.addMask', '-', 'edit.freeTransform', 'select.transform', '-', 'edit.fill', 'edit.strokeSelection', 'edit.contentFill', 'edit.removeObject', '-', 'image.cropSelection'));
  } else {
    items.push(...id('select.all', 'select.reselect', 'select.subject', 'select.colorRange', '-', 'edit.paste', 'edit.fill', '-', 'edit.freeTransform', 'layer.duplicate', '-', 'view.fit', 'view.actual'));
  }
  setUi({ menu: { x, y, items } });
}

/** Rechtsklik op een liniaal: de maateenheid en alles met hulplijnen. */
export function rulerMenu(x: number, y: number) {
  const units: Unit[] = ['px', 'cm', 'mm', 'in', 'pct'];
  setUi({ menu: { x, y, items: [
    ...units.map((u): Item => ({ label: UNIT_NAMES[u][0], en: UNIT_NAMES[u][1], check: ui().rulerUnit === u, act: () => choose({ rulerUnit: u }) })), 'sep',
    ...id('view.newGuide', 'view.guideLayout', 'view.lockGuides', 'view.clearGuides', '-', 'view.rulers'),
  ] } });
}

/** Rechtsklik op een rij in het lagenpaneel. */
export function layerMenu(d: DocSession, layerId: string, x: number, y: number) {
  if (!d.selectedLayerIds().includes(layerId)) d.setUiState({ activeLayerId: layerId, editMask: false });
  else if (d.state.activeLayerId !== layerId) d.setUiState({ activeLayerId: layerId, selectedIds: d.selectedLayerIds().filter((i) => i !== layerId), editMask: false });
  const l = find(d.state.layers, layerId)!.layer;
  const px = l.kind === 'pixel' ? l : null;
  setUi({ menu: { x, y, items: [
    ...(canStyle(l) ? id('layer.style', 'layer.dragLight', 'layer.blendOptions', '-') : []),
    ...id('layer.duplicate', 'layer.copyToDoc', 'layer.delete', '-', 'layer.group', ...(l.kind === 'group' ? ['layer.ungroup'] : []), 'layer.clip', 'layer.link', '-'),
    ...(px?.smart && !px.text && !px.shape ? id('layer.editContents', 'layer.replaceContents', 'layer.rasterize') : px?.smart || (l.kind === 'adjust' && isFill(l.adjust)) ? id('layer.rasterize') : id('layer.toSmart')), 'sep',
    ...(canStyle(l) ? [...id('layer.copyStyle', 'layer.pasteStyle', 'layer.scaleStyle', 'layer.clearStyle', 'layer.styleToLayers'), 'sep' as const] : []),
    ...id('layer.toSelection', 'layer.exportEach', '-', 'layer.mergeDown', 'layer.mergeVisible', 'layer.flatten'), 'sep',
    { sub: 'Kleurlabel', en: 'Color', items: labelItems() },
  ] } });
}

/** Rechtsklik op een laagmasker. */
export function maskMenu(d: DocSession, layerId: string, x: number, y: number) {
  d.setUiState({ activeLayerId: layerId, editMask: true });
  setUi({ menu: { x, y, items: id('layer.toggleMask', 'layer.invertMask', 'layer.linkMask', '-', 'layer.applyMask', 'layer.deleteMask') } });
}
