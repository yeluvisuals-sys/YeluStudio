// Hoofdproces van YeluStudio: venster, bestandsdialogen, beeldmotor en sessie-opslag.
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { Engine } from './engine';
import { SessionStore } from './sessions';
import { DEFAULT_PREFS, type Prefs, type EncodeOptions } from '../shared/api';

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

const engine = new Engine();
let sessions: SessionStore;
let win: BrowserWindow | null = null;
let closeConfirmed = false;

const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'tif', 'tiff', 'webp'];

/** Bestanden die via de Verkenner (dubbelklik, "Openen met") meegegeven zijn. */
function filesFromArgv(argv: string[]): string[] {
  return argv.slice(1).filter((a) => {
    if (a.startsWith('-')) return false;
    const ext = path.extname(a).slice(1).toLowerCase();
    return (ext === 'yelu' || IMAGE_EXT.includes(ext)) && fs.existsSync(a);
  });
}
let launchFiles = filesFromArgv(process.argv);

// Eén venster: een tweede start geeft zijn bestanden door aan het open venster.
if (!process.env.YELU_USER_DATA && !app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', (_e, argv) => {
  const files = filesFromArgv(argv);
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  if (files.length) win.webContents.send('open-files', files);
});

function prefsFile() {
  return path.join(app.getPath('userData'), 'prefs.json');
}
function readPrefs(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(fs.readFileSync(prefsFile(), 'utf8')) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}
function writePrefs(p: Prefs) {
  fs.writeFileSync(prefsFile() + '.tmp', JSON.stringify(p, null, 2));
  fs.renameSync(prefsFile() + '.tmp', prefsFile());
}

function toArrayBuffer(b: Buffer): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

function createWindow() {
  nativeTheme.themeSource = 'dark';
  win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#2a2a2a',
    title: 'YeluStudio',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#262626', symbolColor: '#d6d6d6', height: 34 },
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
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('close', (e) => {
    if (closeConfirmed) return;
    e.preventDefault();
    win?.webContents.send('close-request');
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), process.env.YELU_READBACK === '1' ? { search: 'readback' } : undefined);
}

function handle(channel: string, fn: (...args: any[]) => any) {
  ipcMain.handle(channel, async (_e, ...args) => fn(...args));
}

app.whenReady().then(() => {
  sessions = new SessionStore(path.join(app.getPath('userData'), 'sessions'));

  handle('openImageDialog', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Afbeelding openen',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Afbeeldingen', extensions: IMAGE_EXT },
        { name: 'Alle bestanden', extensions: ['*'] },
      ],
    });
    return r.canceled ? null : r.filePaths;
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
  handle('decodeImage', async (p: string, target: string) => {
    const prefs = readPrefs();
    const { head, payload } = await engine.request({ op: 'decode', path: p, target, fallback: prefs.defaultSpace });
    const recent = [p, ...prefs.recentFiles.filter((f) => f !== p)].slice(0, 10);
    writePrefs({ ...prefs, recentFiles: recent });
    return { path: p, name: path.basename(p), info: head.info, pixels: toArrayBuffer(payload) };
  });
  handle('encodeImage', async (opts: EncodeOptions, pixels: ArrayBuffer) => {
    const { head } = await engine.request({ op: 'encode', options: opts }, Buffer.from(pixels));
    return head.info;
  });
  handle('convertPixels', async (from: string, to: string, pixels: ArrayBuffer) => {
    const { payload } = await engine.request({ op: 'convert', from, to }, Buffer.from(pixels));
    return toArrayBuffer(payload);
  });

  handle('sessionCreate', (id, meta) => sessions.create(id, meta));
  handle('sessionWriteTiles', (id, tiles) => sessions.writeTiles(id, tiles));
  handle('sessionReadTile', (id, tid) => sessions.readTile(id, tid));
  handle('sessionHasTiles', (id, ids) => sessions.hasTiles(id, ids));
  handle('sessionWriteState', (id, state, meta) => sessions.writeState(id, state, meta));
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
  handle('getPrefs', () => readPrefs());
  handle('setPrefs', (p: Partial<Prefs>) => {
    const next = { ...readPrefs(), ...p };
    writePrefs(next);
    return next;
  });
  ipcMain.on('confirmClose', () => {
    closeConfirmed = true;
    win?.close();
  });
  ipcMain.on('setTitle', (_e, t: string) => win?.setTitle(t));

  createWindow();
});

app.on('window-all-closed', () => {
  engine.stop();
  app.quit();
});
