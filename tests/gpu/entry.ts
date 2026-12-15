import { runGpuTests } from './gpu-tests';
const results: { name: string; ok: boolean; detail?: string }[] = [];
(window as any).__done = runGpuTests(results).catch((e) => [...results, { name: 'onverwachte fout', ok: false, detail: String(e?.stack ?? e) }]);
