// Gedeelde hulpfuncties voor de end-to-end tests (Electron via Playwright).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');

export const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const shots = path.join(root, 'out', 'e2e');
fs.mkdirSync(shots, { recursive: true });
export const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yelu-e2e-'));
// tijdelijke map opruimen bij afsluiten (YELU_KEEP_TMP=1 om te bewaren)
process.on('exit', () => { if (!process.env.YELU_KEEP_TMP) try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });

let failures = 0;
export const ok = (cond, msg) => {
  console.log(`${cond ? 'OK  ' : 'FOUT'} ${msg}`);
  if (!cond) failures++;
};
export const failed = () => failures;

export async function launch(userData = path.join(tmp, 'userdata')) {
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [root],
    cwd: root,
    env: { ...process.env, YELU_SOFTWARE_GPU: '1', YELU_READBACK: '1', YELU_USER_DATA: userData },
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    if (m.type() === 'warning') console.log('     waarschuwing: ' + m.text());
  });
  await win.setViewportSize({ width: 1500, height: 900 }).catch(() => {});
  await win.waitForFunction(() => window.__yelu?.ui().gpu || window.__yelu?.ui().gpuError, null, { timeout: 60000 });
  const gpuError = await win.evaluate(() => window.__yelu.ui().gpuError);
  if (gpuError) throw new Error('videokaart: ' + gpuError);
  return { app, win, errors };
}

export const waitIdle = (win) => win.waitForFunction(() => !window.__yelu.ui().task && !document.querySelector('.task'), null, { timeout: 300000 });
export async function settle(win) {
  await win.waitForTimeout(80);
  if (!(await win.locator('.canvas-host canvas').count())) return;
  await win.waitForFunction(() => window.__yeluSettled === true, null, { timeout: 120000 }).catch(() => console.log('     (canvas niet tot rust gekomen)'));
}
export const shot = async (win, name) => {
  await settle(win);
  await win.waitForFunction(() => !document.querySelector('.layer-row .thumb .thumb-empty'), null, { timeout: 20000 }).catch(() => {});
  await win.screenshot({ path: path.join(shots, name + '.png') });
};
export const filePixel = (f, x, y) => JSON.parse(execFileSync('python3', ['-c', `import sys,json;from PIL import Image;im=Image.open(sys.argv[1]).convert('RGB');print(json.dumps(im.getpixel((int(sys.argv[2]),int(sys.argv[3])))))`, f, String(Math.round(x)), String(Math.round(y))]).toString());
export const canvasBox = (win) => win.locator('.canvas-host').boundingBox();

/** Schermpunt van een documentpunt. */
export async function docToPage(win, x, y) {
  const b = await canvasBox(win);
  const [sx, sy] = await win.evaluate(([x, y]) => window.__yelu.toScreen(x, y), [x, y]);
  return [b.x + sx, b.y + sy];
}

/** Sleep met de muis tussen documentpunten. */
export async function dragDoc(win, pts, { steps = 10, modifiers = [] } = {}) {
  for (const m of modifiers) await win.keyboard.down(m);
  const p0 = await docToPage(win, ...pts[0]);
  await win.mouse.move(p0[0], p0[1]);
  await win.mouse.down();
  for (const p of pts.slice(1)) {
    const q = await docToPage(win, ...p);
    await win.mouse.move(q[0], q[1], { steps });
  }
  await win.mouse.up();
  for (const m of modifiers) await win.keyboard.up(m);
}

/** Pixel (werkruimte, float) van de samengestelde afbeelding. */
export const compositePixel = (win, x, y) => win.evaluate(([x, y]) => window.__yelu.activeDoc().compositor.samplePixel(window.__yelu.activeDoc().program, x, y), [x, y]);
