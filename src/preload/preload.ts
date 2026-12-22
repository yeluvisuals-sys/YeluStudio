// Brug tussen de interface en het hoofdproces. Alleen deze functies zijn beschikbaar.
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { YeluApi } from '../shared/api';

const invoke = (ch: string) => (...args: unknown[]) => ipcRenderer.invoke(ch, ...args);

const api: YeluApi = {
  platform: process.platform,
  openImageDialog: invoke('openImageDialog') as YeluApi['openImageDialog'],
  openFolderDialog: invoke('openFolderDialog') as YeluApi['openFolderDialog'],
  listImages: invoke('listImages') as YeluApi['listImages'],
  pathExists: invoke('pathExists') as YeluApi['pathExists'],
  libLoad: invoke('libLoad') as YeluApi['libLoad'],
  libSave: invoke('libSave') as YeluApi['libSave'],
  libScan: invoke('libScan') as YeluApi['libScan'],
  libThumb: invoke('libThumb') as YeluApi['libThumb'],
  libCull: invoke('libCull') as YeluApi['libCull'],
  tetherStart: invoke('tetherStart') as YeluApi['tetherStart'],
  tetherStop: invoke('tetherStop') as YeluApi['tetherStop'],
  onTetherFile: (cb: (p: string) => void) => {
    ipcRenderer.on('tether-file', (_e, p: string) => cb(p));
  },
  showInFolder: invoke('showInFolder') as YeluApi['showInFolder'],
  makeDir: invoke('makeDir') as YeluApi['makeDir'],
  writeText: invoke('writeText') as YeluApi['writeText'],
  openTextFile: invoke('openTextFile') as YeluApi['openTextFile'],
  decodeImage: invoke('decodeImage') as YeluApi['decodeImage'],
  saveDialog: invoke('saveDialog') as YeluApi['saveDialog'],
  clipboardWrite: invoke('clipboardWrite') as YeluApi['clipboardWrite'],
  clipboardRead: invoke('clipboardRead') as YeluApi['clipboardRead'],
  encodeImage: invoke('encodeImage') as YeluApi['encodeImage'],
  convertPixels: invoke('convertPixels') as YeluApi['convertPixels'],
  engineOp: invoke('engineOp') as YeluApi['engineOp'],
  engineCall: invoke('engineCall') as YeluApi['engineCall'],
  aiModels: invoke('aiModels') as YeluApi['aiModels'],
  aiModelDownload: invoke('aiModelDownload') as YeluApi['aiModelDownload'],
  aiModelCancel: invoke('aiModelCancel') as YeluApi['aiModelCancel'],
  aiModelRemove: invoke('aiModelRemove') as YeluApi['aiModelRemove'],
  llmState: invoke('llmState') as YeluApi['llmState'],
  llmWarm: invoke('llmWarm') as YeluApi['llmWarm'],
  llmAsk: invoke('llmAsk') as YeluApi['llmAsk'],
  llmCancel: invoke('llmCancel') as YeluApi['llmCancel'],
  onAiProgress: (cb) => {
    ipcRenderer.on('ai-progress', (_e, p) => cb(p));
  },
  sessionCreate: invoke('sessionCreate') as YeluApi['sessionCreate'],
  sessionWriteTiles: invoke('sessionWriteTiles') as YeluApi['sessionWriteTiles'],
  sessionReadTile: invoke('sessionReadTile') as YeluApi['sessionReadTile'],
  sessionHasTiles: invoke('sessionHasTiles') as YeluApi['sessionHasTiles'],
  sessionWriteState: invoke('sessionWriteState') as YeluApi['sessionWriteState'],
  sessionAttachSource: invoke('sessionAttachSource') as YeluApi['sessionAttachSource'],
  sessionClose: invoke('sessionClose') as YeluApi['sessionClose'],
  sessionListRecoverable: invoke('sessionListRecoverable') as YeluApi['sessionListRecoverable'],
  sessionRecover: invoke('sessionRecover') as YeluApi['sessionRecover'],
  sessionDiscard: invoke('sessionDiscard') as YeluApi['sessionDiscard'],
  projectSave: invoke('projectSave') as YeluApi['projectSave'],
  projectOpen: invoke('projectOpen') as YeluApi['projectOpen'],
  openProjectDialog: invoke('openProjectDialog') as YeluApi['openProjectDialog'],
  isSourceFile: invoke('isSourceFile') as YeluApi['isSourceFile'],
  openCubeDialog: invoke('openCubeDialog') as YeluApi['openCubeDialog'],
  openIccDialog: invoke('openIccDialog') as YeluApi['openIccDialog'],
  openScript: invoke('openScript') as YeluApi['openScript'],
  runScriptCode: invoke('runScriptCode') as YeluApi['runScriptCode'],
  printImage: invoke('printImage') as YeluApi['printImage'],
  rawOpen: invoke('rawOpen') as YeluApi['rawOpen'],
  rawPreview: invoke('rawPreview') as YeluApi['rawPreview'],
  rawRender: invoke('rawRender') as YeluApi['rawRender'],
  sessionSourcePath: invoke('sessionSourcePath') as YeluApi['sessionSourcePath'],
  geomLoad: invoke('geomLoad') as YeluApi['geomLoad'],
  geomRender: invoke('geomRender') as YeluApi['geomRender'],
  geomUnload: invoke('geomUnload') as YeluApi['geomUnload'],
  presetList: invoke('presetList') as YeluApi['presetList'],
  presetImportDialog: invoke('presetImportDialog') as YeluApi['presetImportDialog'],
  presetImportFiles: invoke('presetImportFiles') as YeluApi['presetImportFiles'],
  presetSave: invoke('presetSave') as YeluApi['presetSave'],
  presetDelete: invoke('presetDelete') as YeluApi['presetDelete'],
  presetRename: invoke('presetRename') as YeluApi['presetRename'],
  rawSidecar: invoke('rawSidecar') as YeluApi['rawSidecar'],
  getPrefs: invoke('getPrefs') as YeluApi['getPrefs'],
  setPrefs: invoke('setPrefs') as YeluApi['setPrefs'],
  onCloseRequest: (cb) => {
    ipcRenderer.on('close-request', () => cb());
  },
  takeLaunchFiles: invoke('takeLaunchFiles') as YeluApi['takeLaunchFiles'],
  onOpenFiles: (cb) => {
    ipcRenderer.on('open-files', (_e, files: string[]) => cb(files));
  },
  benchDone: (r) => ipcRenderer.send('benchDone', r),
  confirmClose: () => ipcRenderer.send('confirmClose'),
  setTitle: (t) => ipcRenderer.send('setTitle', t),
  getPathForFile: (f) => webUtils.getPathForFile(f),
};

contextBridge.exposeInMainWorld('yelu', api);
