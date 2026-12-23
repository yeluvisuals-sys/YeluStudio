// Rekendraad voor laagstijlen: één opdracht tegelijk, de tegels komen één voor één terug.
import { computeFx, type FxInput } from '../../core/fxCompute';

const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
self.onmessage = (e: MessageEvent<FxInput>) => {
  try {
    computeFx(e.data, {
      part: (where, name, blend, opacity) => post({ k: 'part', where, name, blend, opacity }),
      tile: (key, t) => (t instanceof Uint16Array ? post({ k: 'tile', key, t }, [t.buffer]) : post({ k: 'tile', key, t })),
    });
    post({ k: 'done' });
  } catch (err) {
    post({ k: 'fout', message: err instanceof Error ? err.message : String(err) });
  }
};
