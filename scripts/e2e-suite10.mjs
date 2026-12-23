// Omhulsel voor de tests van fase 10: app starten, foto openen, netjes afsluiten.
import fs from 'node:fs';
import path from 'node:path';
import { launch, ok, failed, waitIdle, shot } from './e2e-lib.mjs';

export async function suite(name, body) {
  const photo = path.resolve(process.argv[2] ?? '');
  if (!fs.existsSync(photo)) throw new Error('geef een foto mee');
  const { app, win, errors } = await launch();
  const ev = (fn, arg) => win.evaluate(fn, arg);
  /** Voert fn uit en wacht tot er een nieuwe stap in de geschiedenis staat. */
  const change = async (fn, timeout = 15000) => {
    await ev(() => { window.__h0 = window.__yelu.activeDoc().history.current; });
    await fn();
    await win.waitForFunction(() => window.__yelu.activeDoc().history.current !== window.__h0 && !window.__yelu.activeDoc().batch, null, { timeout });
    await waitIdle(win);
  };
  const run = (id) => change(() => ev((i) => void window.__yelu.run(i), id));
  const open = async (p = photo) => {
    const n = await ev(() => window.__yelu.ui().docs.length);
    await ev((f) => void window.__yelu.openFiles([f]).catch(() => {}), p);
    await win.waitForFunction((k) => window.__yelu.ui().docs.length > k, n, { timeout: 120000 });
    await waitIdle(win);
  };
  try {
    await body({ app, win, errors, ev, change, run, open, photo });
    ok(errors.length === 0, `geen fouten in de console (${errors.slice(0, 3).join(' | ')})`);
  } catch (e) {
    ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
    await shot(win, name + '-fout').catch(() => {});
  } finally {
    await Promise.race([app.close(), new Promise((r) => setTimeout(r, 8000))]).catch(() => {});
    try { app.process().kill(); } catch {}
    console.log(failed() ? `${failed()} FOUT(EN)` : 'ALLES OK');
    process.exit(failed() ? 1 : 0);
  }
}
