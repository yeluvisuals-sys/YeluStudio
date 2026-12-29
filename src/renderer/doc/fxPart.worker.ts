// Eén stuk van een laagstijl uitrekenen (zie fx.worker.ts, dat het werk verdeelt).
import { computeFx, type FxInput } from '../../core/fxCompute';

const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
self.onmessage = (e: MessageEvent<FxInput>) => {
  try {
    computeFx(e.data, {
      part: (...a) => post({ k: 'part', a }),
      tile: (key, t) => (t instanceof Uint16Array ? post({ k: 'tile', key, t }, [t.buffer]) : post({ k: 'tile', key, t })),
    });
    post({ k: 'done' });
  } catch (err) {
    post({ k: 'fout', message: err instanceof Error ? err.message : String(err) });
  }
};
