// Rekendraad voor laagstijlen: één opdracht tegelijk. Verdeelt een grote laag in stukken over enkele extra
// draden; de tegels komen één voor één terug, met het nummer van het onderdeel waar ze bij horen.
import { computeFx, type FxInput } from '../../core/fxCompute';
import { fxCollector, planFx, type FxPlan } from '../../core/fxPlan';

const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
const fail = (err: unknown) => post({ k: 'fout', message: err instanceof Error ? err.message : String(err) });
/** meer dan vier draden helpt nauwelijks (het geheugen is dan de rem) en laat niets over voor het venster */
const THREADS = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
const pool: Worker[] = [];

const makeSinks = (plan: FxPlan) =>
  fxCollector(plan, {
    part: (n, where, name, blend, opacity) => post({ k: 'part', n, where, name, blend, opacity }),
    tile: (n, key, t) => (t instanceof Uint16Array ? post({ k: 'tile', n, key, t }, [t.buffer]) : post({ k: 'tile', n, key, t })),
  });

self.onmessage = (e: MessageEvent<FxInput>) => {
  try {
    const plan = planFx(e.data, THREADS), sinks = makeSinks(plan);
    if (plan.jobs.length < 2 || THREADS < 2) {
      plan.jobs.forEach((j, i) => computeFx(j, sinks(i)));
      return post({ k: 'done' });
    }
    // grootste stukken eerst, dan eindigen de draden ongeveer samen
    const order = plan.jobs.map((_, i) => i).sort((a, b) => plan.jobs[b].alpha.length - plan.jobs[a].alpha.length);
    let left = order.length, broken = false;
    const next = (w: Worker) => {
      const i = order.shift();
      if (i === undefined || broken) return;
      const sink = sinks(i), j = plan.jobs[i];
      w.onmessage = (m) => {
        const d = m.data;
        if (broken) return;
        if (d.k === 'part') sink.part(...(d.a as Parameters<typeof sink.part>));
        else if (d.k === 'tile') sink.tile(d.key, d.t);
        else if (d.k === 'fout') {
          broken = true;
          fail(new Error(d.message));
        } else if (--left === 0) post({ k: 'done' });
        else next(w);
      };
      w.onerror = (err) => {
        if (!broken) fail(new Error(err.message || 'de laagstijl kon niet berekend worden'));
        broken = true;
      };
      w.postMessage(j, [j.alpha.buffer, ...(j.cov ? [j.cov.buffer] : [])]);
    };
    for (let i = 0; i < Math.min(THREADS, plan.jobs.length); i++) next((pool[i] ??= new Worker(new URL('./fxPart.worker.ts', import.meta.url), { type: 'module' })));
  } catch (err) {
    fail(err);
  }
};
