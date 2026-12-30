// Waarop het magnetisch uitlijnen vastklikt: hulplijnen, raster, het document en de andere lagen.
import type { DocSession } from '../doc/session';
import type { Layer } from '../../core/document';
import type { SnapTargets } from '../../core/snap';
import { layerBounds } from '../doc/layerOps';
import { ui } from '../app/store';

/** Meteen bruikbaar; de randen van andere lagen komen erbij zodra ze gemeten zijn. */
export function snapTargets(d: DocSession, exclude: string[] = [], withLayers = true): SnapTargets | null {
  const u = ui();
  if (!u.snap) return null;
  const st = d.state;
  const t: SnapTargets = {
    x: [0, st.width / 2, st.width, ...(u.showGuides ? st.guides.v : [])],
    y: [0, st.height / 2, st.height, ...(u.showGuides ? st.guides.h : [])],
    grid: u.showGrid ? u.gridSize : 0,
  };
  if (withLayers) {
    const skip = new Set(exclude);
    const visit = async (ls: Layer[]) => {
      for (const l of ls) {
        if (!l.visible || skip.has(l.id)) continue;
        if (l.kind === 'group') await visit(l.children);
        else {
          const b = await layerBounds(d, l);
          if (b) {
            t.x.push(b.x, b.x + b.w / 2, b.x + b.w);
            t.y.push(b.y, b.y + b.h / 2, b.y + b.h);
          }
        }
      }
    };
    visit(st.layers).catch((e) => console.warn('randen van lagen meten mislukt', e));
  }
  return t;
}
