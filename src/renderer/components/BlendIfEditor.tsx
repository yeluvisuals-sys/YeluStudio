// Overvloeien op helderheid (Blend If): twee balken met schuifjes, voor de laag zelf en voor het beeld eronder.
import { useRef, useState } from 'react';
import { BLEND_IF_CHANNELS, FULL_RANGE, moveHandle, type BlendIf, type BlendIfChannel, type BlendRange } from '../../core/blendIf';

const COLOR: Record<BlendIfChannel, string> = { gray: '#fff', r: '#f00', g: '#0f0', b: '#00f' };

function RangeBar({ label, en, value, color, onChange }: { label: string; en: string; value: BlendRange; color: string; onChange: (r: BlendRange) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  const drag = (i: 0 | 1 | 2 | 3) => (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const split = e.altKey || value[i < 2 ? 0 : 2] !== value[i < 2 ? 1 : 3];
    let cur = value;
    const mv = (ev: PointerEvent) => {
      const r = bar.current!.getBoundingClientRect();
      cur = moveHandle(cur, i, Math.round(((ev.clientX - r.left) / r.width) * 255) / 255, split);
      onChange(cur);
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', () => el.removeEventListener('pointermove', mv), { once: true });
  };
  const key = (i: 0 | 1 | 2 | 3) => (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    onChange(moveHandle(value, i, value[i] + (d * (e.shiftKey ? 10 : 1)) / 255, e.altKey || value[i < 2 ? 0 : 2] !== value[i < 2 ? 1 : 3]));
  };
  const names = ['Donker, begin', 'Donker, eind', 'Licht, begin', 'Licht, eind'];
  const n = (v: number) => Math.round(v * 255);
  const show = (a: number, b: number) => (n(a) === n(b) ? n(a) : `${n(a)} / ${n(b)}`);
  return (
    <div className="blendif-row" title={en}>
      <div className="blendif-head">
        <span>{label}</span>
        <output>{show(value[0], value[1])} – {show(value[2], value[3])}</output>
      </div>
      <div ref={bar} className="blendif-bar" style={{ background: `linear-gradient(90deg, #000, ${color})` }}>
        {([0, 1, 2, 3] as const).map((i) => (
          <span
            key={i}
            role="slider"
            tabIndex={0}
            aria-label={`${label}: ${names[i]}`}
            aria-valuemin={0}
            aria-valuemax={255}
            aria-valuenow={n(value[i])}
            className={`blendif-handle ${i < 2 ? 'dark' : 'light'} ${i % 2 ? 'right' : 'left'}`}
            style={{ left: `${value[i] * 100}%` }}
            onPointerDown={drag(i)}
            onKeyDown={key(i)}
          />
        ))}
      </div>
    </div>
  );
}

export function BlendIfEditor({ value, onChange }: { value: BlendIf; onChange: (b: BlendIf) => void }) {
  const [ch, setCh] = useState<BlendIfChannel>(() => BLEND_IF_CHANNELS.find((c) => value[c.id])?.id ?? 'gray');
  const cur = value[ch] ?? { self: FULL_RANGE, under: FULL_RANGE };
  const set = (p: Partial<typeof cur>) => onChange({ ...value, [ch]: { ...cur, ...p } });
  return (
    <div className="blendif">
      <label className="slider" title="Kanaal (Blend If)">
        <span className="slider-label">Kanaal</span>
        <select value={ch} onChange={(e) => setCh(e.target.value as BlendIfChannel)}>
          {BLEND_IF_CHANNELS.map((c) => (
            <option key={c.id} value={c.id} title={c.en}>
              {c.nl}
              {value[c.id] ? ' •' : ''}
            </option>
          ))}
        </select>
      </label>
      <RangeBar label="Deze laag" en="This Layer" value={cur.self} color={COLOR[ch]} onChange={(self) => set({ self })} />
      <RangeBar label="Laag eronder" en="Underlying Layer" value={cur.under} color={COLOR[ch]} onChange={(under) => set({ under })} />
      <p className="hint">Sleep de schuifjes naar binnen om donkere of lichte delen weg te laten. Houd Alt ingedrukt om een schuifje te splitsen: zo wordt de overgang zacht.</p>
      <div className="btn-row">
        <button type="button" disabled={!Object.keys(value).length} onClick={() => onChange({})} title="Reset">Bereik terugzetten</button>
      </div>
    </div>
  );
}
