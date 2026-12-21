// Lens en perspectief: regelaars en hulplijnen, gedeeld door het RAW-venster en het venster
// voor gewone foto's. De berekening zelf gebeurt in de beeldmotor (engine/src/geom.rs).
import { useRef, useState } from 'react';
import { GEOMETRY_DEFAULTS, type GeometrySettings, type GeometrySummary } from '../../shared/api';
import { NumSlider } from '../panels/AdjustProps';

type V2 = [number, number];

function inv3(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C || 1e-12;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}
const apply3 = (m: number[], x: number, y: number): [number, number, number] => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5], m[6] * x + m[7] * y + m[8]];

/** Pixel in de voorvertoning -> genormaliseerd punt van het lensgecorrigeerde beeld. */
export function outToQ(s: GeometrySummary | undefined, w: number, h: number, px: V2): V2 | null {
  const R = Math.hypot(w, h) / 2;
  const p: V2 = [(px[0] - w / 2) / R, (px[1] - h / 2) / R];
  if (!s) return p;
  const p1: V2 = [p[0] / s.zoom / s.aspect + s.center[0], (p[1] / s.zoom) * s.aspect + s.center[1]];
  const q = apply3(inv3(s.h), p1[0], p1[1]);
  return q[2] > 1e-6 ? [q[0] / q[2], q[1] / q[2]] : null;
}

/** Genormaliseerd punt van het lensgecorrigeerde beeld -> pixel in de voorvertoning. */
export function qToOut(s: GeometrySummary | undefined, w: number, h: number, q: V2): V2 | null {
  const R = Math.hypot(w, h) / 2;
  let p: V2 = q;
  if (s) {
    const r = apply3(s.h, q[0], q[1]);
    if (r[2] <= 1e-6) return null;
    p = [(r[0] / r[2] - s.center[0]) * s.zoom * s.aspect, ((r[1] / r[2] - s.center[1]) * s.zoom) / s.aspect];
  }
  return [p[0] * R + w / 2, p[1] * R + h / 2];
}

const MODES: { id: GeometrySettings['upright']; nl: string; en: string; tip: string }[] = [
  { id: 'off', nl: 'Uit', en: 'Off', tip: 'Niet automatisch rechtzetten' },
  { id: 'auto', nl: 'Auto', en: 'Auto', tip: 'Verticale lijnen recht als dat geloofwaardig is, anders alleen waterpas' },
  { id: 'vertical', nl: 'Verticaal', en: 'Vertical', tip: 'Alle verticale lijnen recht (ook bij een sterk gekantelde camera)' },
  { id: 'full', nl: 'Volledig', en: 'Full', tip: 'Verticale én horizontale lijnen recht, alsof je recht voor de gevel staat' },
  { id: 'guided', nl: 'Hulplijnen', en: 'Guided', tip: 'Teken zelf lijnen op de foto die recht moeten staan' },
];

export function GeometryControls({
  g,
  set,
  lensProfile,
  summary,
}: {
  g: GeometrySettings;
  set: (patch: Partial<GeometrySettings>) => void;
  /** null = geen RAW (geen lensprofiel mogelijk), false = RAW zonder bruikbaar profiel */
  lensProfile: boolean | null;
  summary?: GeometrySummary;
}) {
  const report = summary?.report;
  return (
    <>
      <section>
        <h3 title="Lens Corrections">Lens</h3>
        {lensProfile !== null && (
          <label className="adj-check" title="Enable Profile Corrections">
            <input type="checkbox" checked={g.lensProfile && lensProfile} disabled={!lensProfile} onChange={(e) => set({ lensProfile: e.target.checked })} />
            {lensProfile ? 'Vervorming en lichtafval volgens het lensprofiel uit het bestand' : 'Geen lensprofiel in dit bestand'}
          </label>
        )}
        <NumSlider label="Vervorming" en="Distortion: + corrigeert tonvorm" min={-100} max={100} value={g.distortion} def={0} onChange={(v) => set({ distortion: v })} />
        <NumSlider label="Vignettering" en="Vignetting: + maakt de hoeken lichter" min={-100} max={100} value={g.vignette} def={0} onChange={(v) => set({ vignette: v })} />
        {g.vignette !== 0 && <NumSlider label="Middelpunt" en="Midpoint" min={0} max={100} value={g.vignetteMid} def={50} onChange={(v) => set({ vignetteMid: v })} />}
        <NumSlider label="Kleurrand rood/cyaan" en="Chromatic Aberration Red/Cyan" min={-100} max={100} value={g.caRed ?? 0} def={0} onChange={(v) => set({ caRed: v })} />
        <NumSlider label="Kleurrand blauw/geel" en="Chromatic Aberration Blue/Yellow" min={-100} max={100} value={g.caBlue ?? 0} def={0} onChange={(v) => set({ caBlue: v })} />
      </section>
      <section>
        <h3 title="Upright">Rechtzetten</h3>
        <div className="seg-buttons" role="radiogroup" aria-label="Rechtzetten">
          {MODES.map((m) => (
            <button key={m.id} role="radio" aria-checked={g.upright === m.id} className={g.upright === m.id ? 'on' : ''} title={`${m.tip} (${m.en})`} onClick={() => set({ upright: m.id })}>
              {m.nl}
            </button>
          ))}
        </div>
        {g.upright === 'guided' && (
          <p className="hint">
            Sleep op de foto langs iets wat recht moet staan: een muur, deurlijst of raamkozijn. Twee verticale lijnen zetten het perspectief recht, twee horizontale ook de gevel. Maximaal 4 lijnen; klik
            op een lijn met Alt om ze weg te halen.
            {g.guides.length > 0 && (
              <>
                {' '}
                <button className="link" onClick={() => set({ guides: [] })}>
                  Alle hulplijnen wissen
                </button>
              </>
            )}
          </p>
        )}
        {g.upright !== 'off' && report?.message && <p className={'hint' + (report.applied ? '' : ' warn')}>{report.message}</p>}
      </section>
      <section>
        <h3 title="Transform">Handmatig</h3>
        <NumSlider label="Verticaal" en="Vertical perspective" min={-100} max={100} value={g.vertical} def={0} onChange={(v) => set({ vertical: v })} />
        <NumSlider label="Horizontaal" en="Horizontal perspective" min={-100} max={100} value={g.horizontal} def={0} onChange={(v) => set({ horizontal: v })} />
        <NumSlider label="Draaien" en="Rotate" min={-45} max={45} step={0.1} value={g.rotate} def={0} unit="°" onChange={(v) => set({ rotate: v })} />
        <NumSlider label="Beeldverhouding" en="Aspect" min={-100} max={100} value={g.aspect} def={0} onChange={(v) => set({ aspect: v })} />
        <NumSlider label="Schaal" en="Scale" min={50} max={150} value={g.scale} def={100} unit="%" onChange={(v) => set({ scale: v })} />
        <label className="adj-check" title="Constrain Crop">
          <input type="checkbox" checked={g.autoCrop} onChange={(e) => set({ autoCrop: e.target.checked })} /> Bijsnijden zodat er geen lege randen zijn
        </label>
        <button title="Reset Geometry" onClick={() => set({ ...GEOMETRY_DEFAULTS, lensProfile: g.lensProfile })}>
          Geometrie terugzetten
        </button>
      </section>
    </>
  );
}

/**
 * Laag boven de voorvertoning: raster om verticalen te controleren en de hulplijnen.
 * `w`/`h` zijn de afmetingen van de voorvertoning in pixels.
 */
export function GuideOverlay({
  w,
  h,
  g,
  summary,
  grid,
  onGuides,
}: {
  w: number;
  h: number;
  g: GeometrySettings;
  summary?: GeometrySummary;
  grid: boolean;
  onGuides: (guides: GeometrySettings['guides']) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<[V2, V2] | null>(null);
  const guided = g.upright === 'guided';
  const toPx = (e: { clientX: number; clientY: number }): V2 => {
    const r = svg.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * w, ((e.clientY - r.top) / r.height) * h];
  };
  const down = (e: React.PointerEvent) => {
    if (!guided || e.button !== 0) return;
    const a = toPx(e);
    svg.current!.setPointerCapture(e.pointerId);
    setDraft([a, a]);
  };
  const move = (e: React.PointerEvent) => {
    if (draft) setDraft([draft[0], toPx(e)]);
  };
  const up = () => {
    if (!draft) return;
    const [a, b] = draft;
    setDraft(null);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < Math.max(w, h) * 0.03) return;
    const qa = outToQ(summary, w, h, a);
    const qb = outToQ(summary, w, h, b);
    if (!qa || !qb) return;
    onGuides([...g.guides, [qa[0], qa[1], qb[0], qb[1]] as [number, number, number, number]].slice(-4));
  };
  const lines = guided
    ? g.guides
        .map((l, i) => {
          const a = qToOut(summary, w, h, [l[0], l[1]]);
          const b = qToOut(summary, w, h, [l[2], l[3]]);
          return a && b ? { i, a, b } : null;
        })
        .filter((x): x is { i: number; a: V2; b: V2 } => !!x)
    : [];
  const sw = Math.max(w, h) / 600;
  return (
    <svg
      ref={svg}
      className={'guide-overlay' + (guided ? ' drawing' : '')}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => setDraft(null)}
    >
      {grid &&
        Array.from({ length: 9 }, (_, k) => k + 1).map((k) => (
          <g key={k} className="grid">
            <line x1={(k * w) / 10} y1={0} x2={(k * w) / 10} y2={h} strokeWidth={sw * 0.8} />
            <line x1={0} y1={(k * h) / 10} x2={w} y2={(k * h) / 10} strokeWidth={sw * 0.8} />
          </g>
        ))}
      {lines.map(({ i, a, b }) => (
        <g key={i} className="guide">
          <line
            x1={a[0]}
            y1={a[1]}
            x2={b[0]}
            y2={b[1]}
            strokeWidth={sw * 2}
            onPointerDown={(e) => {
              if (!e.altKey) return;
              e.stopPropagation();
              onGuides(g.guides.filter((_, k) => k !== i));
            }}
          />
          <circle cx={a[0]} cy={a[1]} r={sw * 4} />
          <circle cx={b[0]} cy={b[1]} r={sw * 4} />
        </g>
      ))}
      {draft && <line className="guide-draft" x1={draft[0][0]} y1={draft[0][1]} x2={draft[1][0]} y2={draft[1][1]} strokeWidth={sw * 2} />}
    </svg>
  );
}
