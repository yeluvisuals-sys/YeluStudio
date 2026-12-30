// Werkruimtes: welke panelen waar staan. Vier ingebouwde, en eigen indelingen die je bewaart.
import type { DockviewApi } from 'dockview-react';

export interface Workspace {
  id: string;
  name: string;
  layout: unknown;
  width: number;
}

/** Alle panelen, in de volgorde van het menu Venster. */
export const PANEL_NAMES: { id: string; nl: string; en: string }[] = [
  { id: 'layers', nl: 'Lagen', en: 'Layers' },
  { id: 'channels', nl: 'Kanalen', en: 'Channels' },
  { id: 'paths', nl: 'Paden', en: 'Paths' },
  { id: 'properties', nl: 'Eigenschappen', en: 'Properties' },
  { id: 'histogram', nl: 'Histogram', en: 'Histogram' },
  { id: 'navigator', nl: 'Navigator', en: 'Navigator' },
  { id: 'info', nl: 'Info', en: 'Info' },
  { id: 'swatches', nl: 'Stalen', en: 'Swatches' },
  { id: 'gradients', nl: 'Verlopen', en: 'Gradients' },
  { id: 'design', nl: 'Design', en: 'Design Styles' },
  { id: 'templates', nl: 'Ontwerpen', en: 'Templates' },
  { id: 'styles', nl: 'Stijlen', en: 'Styles' },
  { id: 'brushes', nl: 'Penselen', en: 'Brushes' },
  { id: 'cloneSource', nl: 'Kloonbron', en: 'Clone Source' },
  { id: 'history', nl: 'Geschiedenis', en: 'History' },
  { id: 'comps', nl: 'Composities', en: 'Layer Comps' },
  { id: 'actions', nl: 'Acties', en: 'Actions' },
];
export const PANEL_TITLES: Record<string, string> = Object.fromEntries(PANEL_NAMES.map((p) => [p.id, p.nl]));

const KEY = 'yelu.workspaces', CURRENT = 'yelu.workspace';

export function ownWorkspaces(): Workspace[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((w) => w?.id && w.name && w.layout) : [];
  } catch {
    return [];
  }
}
export const saveOwn = (list: Workspace[]) => localStorage.setItem(KEY, JSON.stringify(list));
export const currentWorkspace = () => localStorage.getItem(CURRENT) ?? 'standaard';
export const setCurrent = (id: string) => localStorage.setItem(CURRENT, id);

/** Van boven naar onder: groepen van panelen (het eerste van een groep staat vooraan) en hun deel van de hoogte. */
export interface Builtin {
  id: string;
  nl: string;
  en: string;
  width: number;
  groups: { panels: string[]; share: number }[];
}

export const BUILTINS: Builtin[] = [
  { id: 'standaard', nl: 'Standaard', en: 'Essentials', width: 320, groups: [{ panels: ['properties', 'histogram'], share: 0.48 }, { panels: ['layers', 'paths', 'channels'], share: 0.52 }] },
  { id: 'retoucheren', nl: 'Retoucheren', en: 'Photography: Retouching', width: 320, groups: [{ panels: ['navigator', 'histogram'], share: 0.28 }, { panels: ['properties', 'history'], share: 0.3 }, { panels: ['layers', 'channels', 'paths'], share: 0.42 }] },
  { id: 'kleur', nl: 'Kleur en toon', en: 'Color and Tone', width: 360, groups: [{ panels: ['histogram', 'info'], share: 0.24 }, { panels: ['properties'], share: 0.46 }, { panels: ['layers', 'channels', 'paths'], share: 0.3 }] },
  { id: 'ontwerp', nl: 'Ontwerp', en: 'Graphic and Web', width: 340, groups: [{ panels: ['swatches', 'info', 'histogram'], share: 0.24 }, { panels: ['properties'], share: 0.34 }, { panels: ['layers', 'comps', 'paths', 'channels'], share: 0.42 }] },
];

export function applyBuiltin(api: DockviewApi, b: Builtin) {
  api.clear();
  let above: string | null = null;
  for (const g of b.groups) {
    const [first, ...rest] = g.panels;
    api.addPanel({ id: first, component: first, title: PANEL_TITLES[first], ...(above && { position: { referencePanel: above, direction: 'below' as const } }) });
    for (const id of rest) api.addPanel({ id, component: id, title: PANEL_TITLES[id], position: { referencePanel: first, direction: 'within' } });
    api.getPanel(first)?.api.setActive();
    above = first;
  }
  const total = api.height || 800;
  // op een laag scherm houden de lagen genoeg plaats om de lijst zelf te zien
  const hasLayers = b.groups.at(-1)?.panels.includes('layers');
  const above_ = b.groups.slice(0, -1);
  const shares = above_.reduce((n, g) => n + g.share, 0);
  const room = hasLayers ? Math.min(total * shares, Math.max(total - 360, total * 0.4)) : total * shares;
  for (const g of above_) api.getPanel(g.panels[0])?.group.api.setSize({ height: Math.round((room * g.share) / shares) });
}
