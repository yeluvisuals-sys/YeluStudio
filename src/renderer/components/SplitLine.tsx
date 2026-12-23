// Voor en na naast elkaar: een lijn over de foto die je verschuift (Before/After Split).
import { setUi, ui, useUi } from '../app/store';

export function SplitLine() {
  const at = useUi((s) => s.split);
  if (at === null) return null;
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = e.currentTarget.parentElement!.getBoundingClientRect();
    setUi({ split: Math.min(0.98, Math.max(0.02, (e.clientX - r.left) / r.width)) });
  };
  return (
    <div
      className="split-line"
      style={{ left: `${at * 100}%` }}
      role="slider"
      tabIndex={0}
      aria-label="Grens tussen voor en na"
      aria-valuemin={2}
      aria-valuemax={98}
      aria-valuenow={Math.round(at * 100)}
      title="Sleep om voor en na te vergelijken. Dubbelklik zet de lijn in het midden."
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setUi({ split: 0.5 });
      }}
      onKeyDown={(e) => {
        const d = e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0;
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        setUi({ split: Math.min(0.98, Math.max(0.02, (ui().split ?? 0.5) + d)) });
      }}
    >
      <b>Voor</b>
      <i>⇔</i>
      <b>Na</b>
    </div>
  );
}
