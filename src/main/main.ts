// Hoofdproces van YeluStudio: venster, bestandsdialogen, beeldmotor en sessie-opslag.
import { fitQuality, withInfo, xmpPacket } from '../core/fileInfo';
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, nativeTheme, screen, shell } from 'electron';
import path from 'node:path';
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AI_ENGINES, aiDir, Engine, warmEngine } from './engine';
import { SessionStore } from './sessions';
import { TetherWatch } from './tether';
import { Library } from './library';
import { PresetStore, findSidecar } from './presets';
import { askLlm, cancelPrompt, llmState, stopLlm, warmLlm } from './llm';
import { bundledDir, modelsDir, listModels, downloadModel, cancelDownload, removeModel, modelInfo } from './models';
import { PAGE_EXT, PICTURE_EXT, DEFAULT_PREFS, ENGINE_OPS, LIBRARIES, RAW_DEFAULTS, RAW_EXT, isRawPath, type Prefs, type EncodeOptions, type PrintLayout, type RawSettings, type RawPreset, type SpaceId } from '../shared/api';

// inpakken en wegschrijven van tegels op alle rekenkernen (standaard maar vier tegelijk)
process.env.UV_THREADPOOL_SIZE ??= String(Math.min(16, Math.max(4, os.cpus().length)));

/** merkteken op het klembord: dit is onze eigen kopie (die staat in YeluStudio op volle kwaliteit klaar) */
const CLIP_MARK = 'web application/x-yelustudio';

if (process.env.YELU_SOFTWARE_GPU === '1') {
  // Alleen voor automatische tests zonder videokaart.
  app.commandLine.appendSwitch('enable-unsafe-webgpu');
  app.commandLine.appendSwitch('use-angle', 'swiftshader');
  app.commandLine.appendSwitch('use-webgpu-adapter', 'swiftshader');
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
} else if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-unsafe-webgpu');
  app.commandLine.appendSwitch('enable-features', 'Vulkan');
}
if (process.env.YELU_USER_DATA) app.setPath('userData', process.env.YELU_USER_DATA);

const engine = new Engine(() => readPrefs().aiGpuMode !== 'off');
/** Meet op rustige momenten welke AI-motor het snelst is; apart, zodat de app niet wacht en niet mee vastloopt. */
const aiEngine = new Engine(() => true, true);
/** Een tweede, kleine motor voor voorbeelden op het scherm: die wacht nooit op zwaar werk en mag halverwege stoppen. */
const previewEngine = new Engine();
let previewIdle: NodeJS.Timeout | null = null;
let sessions: SessionStore;
let win: BrowserWindow | null = null;
let closeConfirmed = false;

const IMAGE_EXT = [...PICTURE_EXT, 'psd', 'psb', ...PAGE_EXT, ...RAW_EXT];
/** wat in de bibliotheek en bij tethered fotograferen meetelt als foto */
const PHOTO_EXT = [...PICTURE_EXT, ...RAW_EXT];

// Prestatietest: YeluStudio.exe --bench <uitvoer.json> [foto]
const benchIdx = process.argv.indexOf('--bench');
const bench = benchIdx >= 0 ? { out: process.argv[benchIdx + 1], photo: process.argv[benchIdx + 2] ?? '' } : null;

/** Bestanden die via de Verkenner (dubbelklik, "Openen met") meegegeven zijn. */
function filesFromArgv(argv: string[]): string[] {
  return argv.slice(1).filter((a) => {
    if (a.startsWith('-')) return false;
    const ext = path.extname(a).slice(1).toLowerCase();
    return (ext === 'yelu' || IMAGE_EXT.includes(ext)) && fs.existsSync(a);
  });
}
let launchFiles = bench ? [] : filesFromArgv(process.argv);

// Eén venster: een tweede start geeft zijn bestanden door aan het open venster.
if (!process.env.YELU_USER_DATA && !bench && !process.argv.includes('--self-test') && !app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', (_e, argv) => {
  const files = filesFromArgv(argv);
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  if (files.length) win.webContents.send('open-files', files);
});

const SMALL = os.totalmem() < 20 * 1024 ** 3;
/** Op computers tot 16 GB houdt de geschiedenis minder in het geheugen (de rest staat op schijf). */
const defaults: Prefs = { ...DEFAULT_PREFS, historyMemoryMB: SMALL ? 768 : DEFAULT_PREFS.historyMemoryMB, memoryChecked: 2 };

function prefsFile() {
  return path.join(app.getPath('userData'), 'prefs.json');
}
function readPrefs(): Prefs {
  try {
    const saved = JSON.parse(fs.readFileSync(prefsFile(), 'utf8'));
    // eenmalig: de oude standaarden (2 GB, daarna 1 GB) waren te veel voor een computer met 16 GB
    if (!saved.memoryChecked && saved.historyMemoryMB === DEFAULT_PREFS.historyMemoryMB) delete saved.historyMemoryMB;
    if (SMALL && saved.memoryChecked !== 2 && saved.historyMemoryMB === 1024) delete saved.historyMemoryMB;
    return { ...defaults, ...saved, memoryChecked: 2 };
  } catch {
    return { ...defaults };
  }
}
function writePrefs(p: Prefs) {
  fs.writeFileSync(prefsFile() + '.tmp', JSON.stringify(p, null, 2));
  fs.renameSync(prefsFile() + '.tmp', prefsFile());
}

function toArrayBuffer(b: Buffer): ArrayBuffer {
  // grote antwoorden van de beeldmotor hebben hun eigen geheugenblok: dan niet nog eens kopiëren
  if (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength) return b.buffer as ArrayBuffer;
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

/**
 * Grote pixelblokken meteen vrijgeven zodra het antwoord onderweg is (Electron maakt er een kopie van).
 * Anders blijven ze staan tot de volgende grote opruimbeurt van het hoofdproces, en die komt zelden.
 */
function free(bufs: ArrayBuffer[]) {
  setTimeout(() => {
    for (const b of bufs) if (b.byteLength > 65536) b.transfer(0);
  });
}

/** Het tweede venster komt op een ander scherm als er een is, anders naast het midden. */
function secondBounds(): Electron.BrowserWindowConstructorOptions {
  const here = screen.getDisplayMatching(win!.getBounds()), other = screen.getAllDisplays().find((d) => d.id !== here.id);
  const a = (other ?? here).workArea, k = other ? 1 : 0.7;
  const w = Math.round(a.width * k), h = Math.round(a.height * k);
  return { x: a.x + a.width - w, y: a.y + Math.round((a.height - h) / 2), width: w, height: h, minWidth: 480, minHeight: 320, backgroundColor: '#1b1b1b', autoHideMenuBar: true, title: 'YeluStudio, tweede venster', webPreferences: { sandbox: false, contextIsolation: true, nodeIntegration: false, spellcheck: false } };
}

function createWindow() {
  nativeTheme.themeSource = 'dark';
  win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#242424',
    title: 'YeluStudio',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#242424', symbolColor: '#e4e4e4', height: 40 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (url === 'about:blank' && frameName === 'yelu-tweede') return { action: 'allow', overrideBrowserWindowOptions: secondBounds() };
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('close', (e) => {
    if (closeConfirmed) return;
    e.preventDefault();
    win?.webContents.send('close-request');
  });
  const search = new URLSearchParams();
  if (process.env.YELU_READBACK === '1') search.set('readback', '1');
  if (bench) {
    search.set('bench', '1');
    if (bench.photo) search.set('photo', bench.photo);
  }
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), { search: search.toString() });
}

function handle(channel: string, fn: (...args: any[]) => any) {
  ipcMain.handle(channel, async (_e, ...args) => fn(...args));
}
/** Zoals `handle`, voor antwoorden en vragen met pixels waar het hoofdproces zelf niets van bewaart. */
function handlePixels(channel: string, fn: (...args: any[]) => any) {
  ipcMain.handle(channel, async (_e, ...args) => {
    const res = await fn(...args);
    // alleen als het gelukt is: na een afgebroken bewerking kan de oude motor nog aan het lezen zijn
    free([...args, res, res?.pixels, res?.payload, ...(Array.isArray(args[1]) ? args[1].map((t) => t?.data) : [])].filter((b) => b instanceof ArrayBuffer));
    return res;
  });
}

/**
 * Zelftest voor de automatische bouw: start de beeldmotor uit het geïnstalleerde pakket,
 * leest en schrijft een testbeeld en schrijft het resultaat naar YELU_SELFTEST_OUT.
 */
async function selfTest(): Promise<string> {
  const ping = await engine.request({ op: 'ping' });
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'yelu-selftest-'));
  const png = path.join(dir, 'in.png');
  // 2x1 pixels, half float: rood en groen
  const px = Buffer.alloc(16);
  [0x3c00, 0, 0, 0x3c00, 0, 0x3c00, 0, 0x3c00].forEach((v, i) => px.writeUInt16LE(v, i * 2));
  await engine.request({ op: 'encode', options: { path: png, format: 'png', width: 2, height: 1, bitDepth: 16, quality: 90, sourceSpace: 'srgb', targetSpace: 'srgb', embedIcc: true } }, px);
  const dec = await engine.request({ op: 'decode', path: png, target: 'auto', fallback: 'srgb' });
  const back = dec.payload.readUInt16LE(0);
  fs.rmSync(dir, { recursive: true, force: true });
  if (back !== 0x3c00) throw new Error('beeldmotor gaf een verkeerde pixel terug: ' + back.toString(16));
  // de AI-rekenmotor (ONNX Runtime) moet naast de beeldmotor staan en laden
  const ai = await engine.request({ op: 'ai_info' });
  return 'OK ' + JSON.stringify(ping.head) + ' ' + dec.head.info.width + 'x' + dec.head.info.height + ' ai ' + JSON.stringify(ai.head);
}

if (process.argv.includes('--self-test')) {
  app.whenReady().then(async () => {
    let out: string;
    try {
      out = await selfTest();
    } catch (e: any) {
      out = 'FOUT ' + (e?.stack ?? e);
    }
    if (process.env.YELU_SELFTEST_OUT) fs.writeFileSync(process.env.YELU_SELFTEST_OUT, out);
    else console.log(out);
    engine.stop();
    previewEngine.stop();
    aiEngine.stop();
    app.exit(out.startsWith('OK') ? 0 : 1);
  });
} else app.whenReady().then(() => {
  sessions = new SessionStore(path.join(app.getPath('userData'), 'sessions'));

  handle('openImageDialog', async (link?: boolean) => {
    const r = await dialog.showOpenDialog(win!, {
      title: link ? 'Bestand om te koppelen' : 'Afbeelding openen',
      properties: link ? ['openFile'] : ['openFile', 'multiSelections'],
      filters: [
        { name: link ? 'Afbeeldingen, RAW en projecten' : 'Afbeeldingen en RAW', extensions: link ? [...IMAGE_EXT, 'yelu'] : IMAGE_EXT },
        { name: 'Camera-RAW', extensions: RAW_EXT },
        { name: 'Alle bestanden', extensions: ['*'] },
      ],
    });
    return r.canceled ? null : r.filePaths;
  });
  handle('openFolderDialog', async (title: string) => {
    const r = await dialog.showOpenDialog(win!, { title: title || 'Map kiezen', properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('listImages', (folder: string) => {
    const ok = new Set([...IMAGE_EXT, ...RAW_EXT].map((e) => e.toLowerCase()));
    return fs
      .readdirSync(folder, { withFileTypes: true })
      .filter((e) => e.isFile() && ok.has(path.extname(e.name).slice(1).toLowerCase()))
      .map((e) => path.join(folder, e.name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  });
  const library = new Library(app.getPath('userData'), engine, PHOTO_EXT);
  handle('libLoad', () => library.load());
  handle('libSave', (d: any) => library.save(d));
  handle('libScan', (folder: string) => library.scan(folder));
  handle('libThumb', (p: string, size?: number) => library.thumb(p, size));
  handle('libCull', (p: string) => library.cull(p));
  const tether = new TetherWatch(PHOTO_EXT, (p) => win?.webContents.send('tether-file', p));
  handle('tetherStart', (dir: string) => tether.start(dir));
  handle('tetherStop', () => tether.stop());
  handle('showInFolder', (p: string) => shell.showItemInFolder(p));
  handle('pathExists', (p: string) => fs.existsSync(p));
  handle('fileStat', (p: string) => {
    const s = fs.statSync(p, { throwIfNoEntry: false });
    return s?.isFile() ? { mtime: Math.round(s.mtimeMs), size: s.size } : null;
  });
  handle('makeDir', (p: string) => {
    fs.mkdirSync(p, { recursive: true });
  });
  // tekstbestand schrijven (klantgalerij); bestaande bestanden alleen als overwrite
  handle('writeText', (p: string, text: string, overwrite?: boolean) => {
    if (!overwrite && fs.existsSync(p)) throw new Error(`${path.basename(p)} bestaat al`);
    fs.writeFileSync(p, text, 'utf8');
  });
  handle('openTextFile', async (title: string, name: string, exts: string[]) => {
    const r = await dialog.showOpenDialog(win!, { title, properties: ['openFile'], filters: [{ name, extensions: exts }] });
    const f = r.filePaths[0];
    if (r.canceled || !f) return null;
    if (fs.statSync(f).size > 5_000_000) throw new Error('bestand is te groot');
    return { path: f, text: fs.readFileSync(f, 'utf8') };
  });
  handle('openProjectDialog', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Project openen',
      properties: ['openFile'],
      filters: [{ name: 'YeluStudio-project', extensions: ['yelu'] }],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('saveDialog', async (opts: { title: string; defaultPath: string; filters: any[] }) => {
    const r = await dialog.showSaveDialog(win!, opts);
    return r.canceled ? null : r.filePath;
  });
  handlePixels('decodeImage', async (p: string, target: string, pick?: { page?: number; dpi?: number; scale?: number }) => {
    const prefs = readPrefs();
    if (isRawPath(p)) {
      // RAW als gewone afbeelding (bv. plaatsen): ontwikkeld met de standaardinstellingen.
      const space = (target === 'auto' ? prefs.defaultSpace : target) as SpaceId;
      const { head: info } = await engine.request({ op: 'raw_open', path: p });
      const { head, payload } = await engine.request({ op: 'raw_render', path: p, settings: RAW_DEFAULTS, space });
      return {
        path: p,
        name: path.basename(p),
        info: { width: head.w, height: head.h, format: 'raw', sourceBitDepth: 14, sourceFloat: false, hasAlpha: false, embeddedProfile: `${info.info.make} ${info.info.model}`.trim(), matchedSpace: null, space, converted: false },
        pixels: toArrayBuffer(payload),
      };
    }
    if (/\.ps[db]$/i.test(p)) {
      // PSD als één afbeelding (plaatsen, samenvoegen): het samengevoegde beeld uit het bestand
      const { head: info } = await engine.request({ op: 'psd_open', path: p, space: target, fallback: prefs.defaultSpace });
      try {
        const { payload } = await engine.request({ op: 'psd_composite' });
        return {
          path: p,
          name: path.basename(p),
          info: { width: info.w, height: info.h, format: 'psd', sourceBitDepth: info.depth, sourceFloat: info.depth === 32, hasAlpha: true, embeddedProfile: info.profile ?? null, matchedSpace: info.converted ? null : info.space, space: info.space, converted: info.converted },
          pixels: toArrayBuffer(payload),
        };
      } finally {
        await engine.request({ op: 'psd_close' });
      }
    }
    const { head, payload } = await engine.request({ op: 'decode', path: p, target, fallback: prefs.defaultSpace, ...pick });
    const recent = [p, ...prefs.recentFiles.filter((f) => f !== p)].slice(0, 10);
    writePrefs({ ...prefs, recentFiles: recent });
    return { path: p, name: path.basename(p), info: head.info, pixels: toArrayBuffer(payload) };
  });
  handle('clipboardWrite', async (o: { id: string; width: number; height: number; space: SpaceId }, pixels: ArrayBuffer) => {
    const file = path.join(os.tmpdir(), `yelu-klembord-${process.pid}-${o.id}.png`);
    try {
      await engine.request({ op: 'encode', options: { path: file, format: 'png', width: o.width, height: o.height, bitDepth: 8, quality: 90, sourceSpace: o.space, targetSpace: 'srgb', embedIcc: true } }, Buffer.from(pixels));
      const png = new Blob([new Uint8Array(await fs.promises.readFile(file))], { type: 'image/png' });
      await clipboard.write([new ClipboardItem({ 'image/png': png, [CLIP_MARK]: new Blob([o.id], { type: CLIP_MARK }) })]);
    } finally {
      fs.rm(file, { force: true }, () => {});
    }
  });
  handle('clipboardRead', async (id: string, target: string) => {
    const items = await clipboard.read();
    const text = async (b: unknown) => (await (b as Blob).text()).replace(/\0/g, '').trim();
    for (const it of items) if (id && it.types.includes(CLIP_MARK) && (await text(await it.getType(CLIP_MARK))) === id) return { own: true };
    const decode = async (p: string) => {
      const { head, payload } = await engine.request({ op: 'decode', path: p, target, fallback: readPrefs().defaultSpace });
      return { path: p, name: path.basename(p), info: head.info, pixels: toArrayBuffer(payload) };
    };
    for (const it of items) {
      // een bestand dat in de Verkenner gekopieerd is
      if (it.types.includes('text/uri-list')) {
        const url = (await text(await it.getType('text/uri-list'))).split(/\r?\n/).find((u) => u.startsWith('file:'));
        if (url && PICTURE_EXT.includes(url.split('.').pop()!.toLowerCase())) return decode(fileURLToPath(url));
      }
      if (it.types.includes('image/png')) {
        const file = path.join(os.tmpdir(), `yelu-plakken-${process.pid}-${Date.now()}.png`);
        try {
          await fs.promises.writeFile(file, Buffer.from(await ((await it.getType('image/png')) as Blob).arrayBuffer()));
          return await decode(file);
        } finally {
          fs.rm(file, { force: true }, () => {});
        }
      }
    }
    return null;
  });
  handlePixels('encodeImage', async (opts: EncodeOptions, pixels: ArrayBuffer) => {
    const { maxKb, info, ...options } = opts;
    const buf = Buffer.from(pixels), fits = ['jpeg', 'webp', 'avif'].includes(opts.format) && !opts.lossless;
    let head!: { info: any; ink: any };
    const encode = async (quality: number) => {
      ({ head } = await engine.request({ op: 'encode', options: { ...options, quality } }, buf) as any);
      return head.info.bytes as number;
    };
    const more: string[] = [];
    let quality: number | undefined;
    if (maxKb && fits) {
      const r = await fitQuality(opts.quality, maxKb * 1024 - (info ? xmpPacket(info).length + 80 : 0), encode);
      if (!r) more.push(`Kleiner dan ${maxKb} kB lukt niet op deze afmetingen, zelfs met de laagste kwaliteit. Kies kleinere afmetingen.`);
      else {
        quality = r.quality;
        if (r.last !== r.quality) await encode(r.quality);
      }
    } else await encode(opts.quality);
    let bytes = head.info.bytes;
    if (info && !opts.paged) {
      const out = withInfo(await fs.promises.readFile(opts.path), opts.format, info, opts.width, opts.height);
      if (out) {
        await fs.promises.writeFile(opts.path, out);
        bytes = out.length;
      } else more.push('Maker en copyright kunnen niet in dit bestandstype. JPEG, PNG, WebP en TIFF kunnen dat wel.');
    }
    return { ...head.info, ...head.ink, bytes, quality, warnings: [...head.info.warnings, ...more] };
  });
  handle('printImage', async (opts: Omit<EncodeOptions, 'path'>, pixels: ArrayBuffer, layout: PrintLayout) => {
    const base = path.join(os.tmpdir(), `yelu-afdruk-${Date.now()}`);
    const file = `${base}.jpg`;
    const htmlFile = `${base}.html`;
    await engine.request({ op: 'encode', options: { ...opts, path: file } }, Buffer.from(pixels));
    const mm = (v: number) => `${v.toFixed(2)}mm`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:${mm(layout.pageW)} ${mm(layout.pageH)};margin:0}html,body{margin:0;padding:0}body{width:${mm(layout.pageW)};height:${mm(layout.pageH)};position:relative;overflow:hidden}img{position:absolute;left:${mm(layout.x)};top:${mm(layout.y)};width:${mm(layout.imgW)};height:${mm(layout.imgH)}}</style></head><body><img src="${pathToFileURL(file).href}"></body></html>`;
    fs.writeFileSync(htmlFile, html);
    const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
    try {
      await pw.loadFile(htmlFile);
      return await new Promise<{ ok: boolean; error?: string }>((resolve) =>
        pw.webContents.print({ silent: false, printBackground: true, margins: { marginType: 'none' }, pageSize: { width: Math.round(layout.pageW * 1000), height: Math.round(layout.pageH * 1000) } }, (ok, err) => resolve(ok ? { ok } : { ok, error: err })),
      );
    } finally {
      pw.destroy();
      fs.rm(file, () => {});
      fs.rm(htmlFile, () => {});
    }
  });
  handle('openIccDialog', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Kleurprofiel voor de drukproef (.icc, .icm)',
      properties: ['openFile'],
      filters: [{ name: 'ICC-profiel', extensions: ['icc', 'icm'] }],
    });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });
  handle('openScript', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Script uitvoeren (.js)',
      properties: ['openFile'],
      filters: [{ name: 'YeluStudio-script', extensions: ['js'] }],
    });
    const f = r.filePaths[0];
    if (r.canceled || !f) return null;
    return { name: path.basename(f), code: fs.readFileSync(f, 'utf8') };
  });
  // scripts draaien hier in een afgeschermde context; `yelu.x(...)` roept de app aan via de pagina
  handle('runScriptCode', async (code: string) => {
    const vm = await import('node:vm');
    const call = (fn: string, args: unknown[]) =>
      win!.webContents.executeJavaScript(`window.__yeluScript.call(${JSON.stringify(fn)}, ${JSON.stringify(args)})`).then((r: { ok: boolean; value?: unknown; error?: string }) => {
        if (!r.ok) throw new Error(r.error);
        return r.value;
      });
    const names = ['doc', 'run', 'filter', 'adjust', 'selectRect', 'action', 'log'];
    const yelu = Object.freeze(Object.fromEntries(names.map((n) => [n, (...a: unknown[]) => call(n, a)])));
    try {
      const ctx = vm.createContext({ yelu, console: { log: (...a: unknown[]) => call('log', a) } });
      await vm.runInContext(`(async () => {\n${code}\n})()`, ctx, { filename: 'script.js', timeout: 10000 });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    }
  });
  handle('openCubeDialog', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'LUT laden (.cube)',
      properties: ['openFile'],
      filters: [{ name: '3D-LUT', extensions: ['cube'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const p = r.filePaths[0];
    if (fs.statSync(p).size > 64 * 1024 * 1024) throw new Error('Dit LUT-bestand is groter dan 64 MB.');
    return { name: path.basename(p, path.extname(p)), text: fs.readFileSync(p, 'utf8') };
  });
  handle('openListDialog', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Lijst openen (.csv of .txt)', properties: ['openFile'], filters: [{ name: 'Lijst', extensions: ['csv', 'txt', 'tsv'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const p = r.filePaths[0];
    if (fs.statSync(p).size > 8 * 1024 * 1024) throw new Error('Deze lijst is groter dan 8 MB.');
    const b = fs.readFileSync(p);
    let text: string;
    try {
      text = new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : 'utf-8', { fatal: true }).decode(b);
    } catch {
      // oudere Excel-bestanden: Windows-tekens
      text = new TextDecoder('windows-1252').decode(b);
    }
    return { dir: path.dirname(p), name: path.basename(p), text };
  });
  handle('photoBytes', async (p: string) => {
    // alleen wat het venster zelf kan tonen
    if (!/\.(jpe?g|png|webp)$/i.test(p)) return null;
    const st = await fs.promises.stat(p).catch(() => null);
    // kleine foto's staan er meteen; heel grote zouden het laden zelf vertragen
    if (!st || st.size < 1.5e6 || st.size > 80e6) return null;
    return new Uint8Array(await fs.promises.readFile(p));
  });
  handle('rawPreview', async (p: string) => {
    try {
      const { payload } = await engine.request({ op: 'thumb', path: p, size: 1600 });
      return new Uint8Array(payload);
    } catch {
      return null; // geen voorvertoning in het bestand: dan wacht het venster op de ontwikkeling
    }
  });
  handle('rawOpen', async (p: string, direct?: 'full' | 'small') => {
    const { head } = await engine.request({ op: 'raw_open', path: p, direct: !!direct, quick: direct === 'small' });
    if (direct) return head.info;
    const prefs = readPrefs();
    writePrefs({ ...prefs, recentFiles: [p, ...prefs.recentFiles.filter((f) => f !== p)].slice(0, 10) });
    return head.info;
  });
  handlePixels('rawRender', async (p: string, settings: RawSettings, space: SpaceId, maxLong: number | null, batch?: boolean) => {
    const { head, payload } = await engine.request({ op: 'raw_render', path: p, settings, space, maxLong, batch: !!batch });
    return { w: head.w, h: head.h, pixels: toArrayBuffer(payload), geometry: head.geometry };
  });
  handlePixels('geomLoad', async (w: number, h: number, sourcePath: string | null, pixels: ArrayBuffer) => {
    const { head } = await engine.request({ op: 'geom_load', w, h, path: sourcePath }, Buffer.from(pixels));
    return { focal35: head.focal35 ?? null };
  });
  handlePixels('geomRender', async (geometry: unknown, maxLong: number | null) => {
    const { head, payload } = await engine.request({ op: 'geom_render', geometry, maxLong });
    return { w: head.w, h: head.h, pixels: toArrayBuffer(payload), geometry: head.geometry };
  });
  handle('geomUnload', async () => {
    await engine.request({ op: 'geom_unload' });
  });
  const importPreset = async (file: string) => {
    if (!fs.statSync(file).isFile()) throw new Error('geen bestand');
    const { head } = await engine.request({ op: 'preset_import', path: file });
    return head.presets as Omit<RawPreset, 'id' | 'created'>[];
  };
  const presets = new PresetStore(path.join(app.getPath('userData'), 'presets'), importPreset);
  handle('presetList', () => presets.list());
  handle('presetImportDialog', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Voorinstellingen importeren',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Lightroom-voorinstellingen', extensions: ['xmp', 'lrtemplate', 'zip'] },
        { name: 'Alle bestanden', extensions: ['*'] },
      ],
    });
    return r.canceled ? null : presets.importFiles(r.filePaths);
  });
  handle('presetImportFiles', (paths: string[]) => presets.importFiles(paths.filter((p) => typeof p === 'string')));
  handle('presetSave', (name: string, group: string, settings: Record<string, unknown>) => presets.save(String(name), String(group), settings));
  handle('presetDelete', (id: string) => presets.remove(String(id)));
  handle('presetRename', (id: string, name: string, group: string) => presets.rename(String(id), String(name), String(group)));
  handle('rawSidecar', async (rawPath: string) => {
    const file = findSidecar(String(rawPath));
    if (!file) return null;
    const list = await importPreset(file).catch(() => []);
    return list[0] ? { file, preset: list[0] } : null;
  });
  handle('sessionSourcePath', (id: string) => sessions.sourcePath(id));
  handlePixels('convertPixels', async (from: string, to: string, pixels: ArrayBuffer) => {
    const { payload } = await engine.request({ op: 'convert', from, to }, Buffer.from(pixels));
    return toArrayBuffer(payload);
  });

  handlePixels('engineOp', async (op: string, params: Record<string, unknown>, pixels: ArrayBuffer) => {
    if (!(ENGINE_OPS as readonly string[]).includes(op)) throw new Error('onbekende bewerking');
    const { payload } = await engine.request({ ...params, op, ...(op === 'raw_ai' ? { cache: path.join(app.getPath('userData'), 'raw-ai') } : {}) }, Buffer.from(pixels));
    return toArrayBuffer(payload);
  });

  handlePixels('engineCall', async (op: string, params: Record<string, unknown>, pixels: ArrayBuffer) => {
    if (!(ENGINE_OPS as readonly string[]).includes(op)) throw new Error('onbekende bewerking');
    const { head, payload } = await engine.request({ ...params, op, ...(op === 'raw_ai' ? { cache: path.join(app.getPath('userData'), 'raw-ai') } : {}) }, Buffer.from(pixels));
    return { head, payload: toArrayBuffer(payload) };
  });

  handlePixels('previewOp', async (op: string, params: Record<string, unknown>, pixels: ArrayBuffer) => {
    if (op !== 'filter' && op !== 'filter_halo') throw new Error('onbekende bewerking');
    if (previewIdle) clearTimeout(previewIdle);
    try {
      const { head, payload } = await previewEngine.request({ ...params, op }, Buffer.from(pixels));
      return { head, payload: toArrayBuffer(payload) };
    } finally {
      if (previewIdle) clearTimeout(previewIdle);
      // na een minuut zonder voorbeelden komt het geheugen vrij
      previewIdle = setTimeout(() => previewEngine.busy || previewEngine.stop(), 60000);
    }
  });
  handle('previewCancel', () => previewEngine.cancel());

  handle('sessionCreate', (id, meta) => sessions.create(id, meta));
  handlePixels('sessionWriteTiles', (id, tiles) => sessions.writeTiles(id, tiles));
  handlePixels('sessionReadTile', (id, tid) => sessions.readTile(id, tid));
  handle('sessionHasTiles', (id, ids) => sessions.hasTiles(id, ids));
  handle('sessionWriteState', (id, state, meta) => sessions.writeState(id, state, meta));
  handle('sessionCopy', (from, to, meta, tiles) => sessions.copy(from, to, meta, tiles));
  handle('sessionAttachSource', (id, p) => sessions.attachSource(id, p));
  handle('sessionClose', (id) => sessions.close(id));
  handle('sessionListRecoverable', () => sessions.listRecoverable());
  handle('sessionRecover', (id) => sessions.recover(id));
  handle('sessionDiscard', (id) => sessions.close(id));
  handle('isSourceFile', (id, p) => sessions.isSource(id, p));
  handle('projectSave', (id, file, state, tileIds, preview) => sessions.saveProject(id, file, state, tileIds, preview));
  handle('projectOpen', (file, newId) => sessions.openProject(file, newId));
  handle('takeLaunchFiles', () => {
    const f = launchFiles;
    launchFiles = [];
    return f;
  });
  const libraryFile = (name: string) => {
    if (!(LIBRARIES as readonly string[]).includes(name)) throw new Error('onbekende verzameling');
    return path.join(app.getPath('userData'), 'bibliotheek', name + '.json');
  };
  handle('getLibrary', (name: string) => {
    const file = libraryFile(name);
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  });
  handle('setLibrary', (name: string, items: unknown[]) => {
    const file = libraryFile(name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(items));
    fs.renameSync(file + '.tmp', file);
  });
  const tipFile = (id: string) => {
    if (!/^[a-z0-9-]{4,60}$/i.test(id)) throw new Error('onbekende penseelpunt');
    return path.join(app.getPath('userData'), 'bibliotheek', 'penseelpunten', id + '.gz');
  };
  handle('saveTip', async (id: string, px: ArrayBuffer) => {
    const file = tipFile(id);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, zlib.gzipSync(new Uint8Array(px)));
  });
  handle('loadTip', async (id: string) => {
    try {
      const b = zlib.gunzipSync(await fs.promises.readFile(tipFile(id)));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    } catch {
      return null;
    }
  });
  handle('removeTips', async (ids: string[]) => {
    for (const id of ids) await fs.promises.rm(tipFile(id), { force: true });
  });
  const templateFile = (id: string) => {
    if (!/^[a-z0-9-]{4,60}$/i.test(id)) throw new Error('onbekend ontwerp');
    return path.join(app.getPath('userData'), 'bibliotheek', 'ontwerpen', id + '.yelu');
  };
  handle('templateFile', async (id: string) => {
    const file = templateFile(id);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    return file;
  });
  handle('removeTemplate', (id: string) => fs.promises.rm(templateFile(id), { force: true }));
  const readPicked = async (title: string, filter: Electron.FileFilter) => {
    const r = await dialog.showOpenDialog(win!, { title, properties: ['openFile', 'multiSelections'], filters: [filter] });
    if (r.canceled) return [];
    return Promise.all(
      r.filePaths.map(async (f) => {
        if ((await fs.promises.stat(f)).size > 1024 ** 3) throw new Error(`${path.basename(f)} is groter dan 1 GB.`);
        const b = await fs.promises.readFile(f);
        const ext = path.extname(f);
        return { name: path.basename(f, ext), ext: ext.slice(1).toLowerCase(), data: toArrayBuffer(b) };
      }),
    );
  };
  handle('openBrushFiles', () => readPicked('Penselen laden', { name: 'Penselen (.abr, .yelupenseel)', extensions: ['abr', 'yelupenseel'] }));
  handle('openDataFiles', (title: string, kind: string, exts: string[]) => readPicked(title, { name: `${kind} (${exts.map((e) => '.' + e).join(', ')})`, extensions: exts }));
  handle('saveDataFile', async (title: string, kind: string, name: string, ext: string, data: ArrayBuffer) => {
    const r = await dialog.showSaveDialog(win!, { title, defaultPath: name.replace(/[\\/:*?"<>|]/g, '-') + '.' + ext, filters: [{ name: kind, extensions: [ext] }] });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, Buffer.from(data));
    return r.filePath;
  });
  handle('saveBrushFile', async (name: string, text: string) => {
    const r = await dialog.showSaveDialog(win!, { title: 'Penseelset bewaren', defaultPath: name.replace(/[\\/:*?"<>|]/g, '-') + '.yelupenseel', filters: [{ name: 'Penseelset van YeluStudio', extensions: ['yelupenseel'] }] });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, text, 'utf8');
    return r.filePath;
  });
  handle('getPrefs', () => readPrefs());
  handle('aiModels', () => listModels());
  handle('aiModelDownload', async (id: string) => {
    let last = 0;
    return downloadModel(String(id), (done, total) => {
      const now = Date.now();
      if (now - last < 150 && done < total) return;
      last = now;
      win?.webContents.send('ai-progress', { id, done, total });
    });
  });
  handle('aiModelCancel', (id: string) => cancelDownload(String(id)));
  handle('llmState', () => llmState());
  handle('llmWarm', (messages: unknown[]) => void warmLlm(messages));
  handle('llmAsk', (messages: unknown[], schema: unknown) => askLlm(messages, schema));
  handle('llmCancel', () => cancelPrompt());
  handle('aiModelRemove', async (id: string) => {
    if (modelInfo(String(id)).installed) await engine.request({ op: 'ai_unload' });
    removeModel(String(id));
  });
  // één model per keer meten en klaarzetten; geeft terug hoeveel er nog volgen
  handle('aiPrepare', async () => {
    try {
      const models = [modelsDir(), bundledDir('')];
      const { head } = await aiEngine.request({ op: 'ai_prepare', dir: aiDir(), models, version: AI_ENGINES });
      await engine.request({ op: 'ai_config', dir: readPrefs().aiGpuMode === 'off' ? null : aiDir() });
      return Number(head.left) || 0;
    } finally {
      aiEngine.stop(); // het geheugen meteen teruggeven
    }
  });
  handle('aiOverview', async () => (await engine.request({ op: 'ai_overview', dir: aiDir() })).head.list);
  handle('setPrefs', async (p: Partial<Prefs>) => {
    const before = readPrefs().aiGpuMode;
    const next = { ...readPrefs(), ...p };
    writePrefs(next);
    if (next.aiGpuMode !== before) await engine.request({ op: 'ai_config', dir: next.aiGpuMode === 'off' ? null : aiDir() });
    return next;
  });
  ipcMain.on('confirmClose', () => {
    closeConfirmed = true;
    win?.close();
  });
  // prestatietest: geheugen per proces (MB), vier keer per seconde
  const memory: { at: number; [type: string]: number }[] = [];
  const ops: { at: number; motor: string; op: string; mb: number }[] = [];
  if (bench) {
    for (const [e, motor] of [[engine, 'gewoon'], [previewEngine, 'voorbeeld']] as const) e.log = (op, bytes) => ops.push({ at: Date.now(), motor, op, mb: Math.round(bytes / 1e6) });
    setInterval(() => {
      const row: (typeof memory)[number] = { at: Date.now() };
      for (const m of app.getAppMetrics()) row[m.type] = Math.round((row[m.type] ?? 0) + (m.memory.privateBytes ?? m.memory.workingSetSize) / 1024);
      memory.push(row);
    }, 250);
  }
  ipcMain.on('benchDone', async (_e, result: any) => {
    if (!bench) return;
    try {
      const img = await win!.webContents.capturePage();
      fs.writeFileSync(bench.out.replace(/\.json$/i, '') + '.png', img.toPNG());
    } catch {
      /* schermafdruk is optioneel */
    }
    fs.writeFileSync(bench.out, JSON.stringify({ ...result, processMemory: memory, engineOps: ops }, null, 1));
    engine.stop();
    previewEngine.stop();
    aiEngine.stop();
    app.exit(0);
  });
  ipcMain.on('setTitle', (_e, t: string) => win?.setTitle(t));

  createWindow();
  warmEngine();
});

app.on('will-quit', stopLlm);
app.on('window-all-closed', () => {
  engine.stop();
    previewEngine.stop();
    aiEngine.stop();
  app.quit();
});
