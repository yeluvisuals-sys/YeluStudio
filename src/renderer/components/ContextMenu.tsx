// Rechtsklikmenu op de foto, een laag of een masker.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { BRUSH_KEY, setUi, useUi, type BrushTool } from '../app/store';
import { MenuItems, MenuList } from './MenuBar';

export function ContextMenu() {
  const menu = useUi((s) => s.menu);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => setUi({ menu: null });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!menu || !el) return;
    const b = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(menu.x, innerWidth - b.width - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(menu.y, innerHeight - b.height - 6))}px`;
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const down = (e: Event) => !ref.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('wheel', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('wheel', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', close);
    };
  }, [menu]);
  if (!menu) return null;
  return (
    <div className="ctx-menu" ref={ref} style={{ left: menu.x, top: menu.y }} onContextMenu={(e) => e.preventDefault()}>
      <MenuList className="menu-pop">
        {menu.brush && <BrushSliders tool={menu.brush} />}
        <MenuItems items={menu.items} close={close} />
      </MenuList>
    </div>
  );
}

const SLIDERS = [
  { k: 'size', nl: 'Grootte', en: 'Size', max: 2500, f: 1 },
  { k: 'hardness', nl: 'Hardheid', en: 'Hardness', max: 100, f: 100 },
  { k: 'opacity', nl: 'Dekking', en: 'Opacity', max: 100, f: 100 },
] as const;

function BrushSliders({ tool }: { tool: BrushTool }) {
  const key = BRUSH_KEY[tool];
  const b = useUi((s) => s[key]);
  const start = useUi.getInitialState()[key];
  const set = (k: string, v: number) => setUi({ [key]: { ...b, [k]: v } } as never);
  return (
    <div className="ctx-brush">
      {SLIDERS.map((s) => {
        // de grootte loopt niet recht: kleine penselen krijgen de meeste plaats
        const v = Math.round(b[s.k] * s.f), size = s.k === 'size';
        return (
          <label key={s.k} title={`${s.nl} (${s.en}). Dubbelklik om terug te zetten.`} onDoubleClick={() => set(s.k, start[s.k])}>
            <span>{s.nl}</span>
            <input type="range" min={0} max={100} value={size ? Math.sqrt(v / s.max) * 100 : v} onChange={(e) => {
              const n = Number(e.target.value);
              set(s.k, size ? Math.max(1, Math.round((n / 100) ** 2 * s.max)) : n / 100);
            }} />
            <span>{v} {size ? 'px' : '%'}</span>
          </label>
        );
      })}
    </div>
  );
}
