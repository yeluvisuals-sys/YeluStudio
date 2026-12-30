// Brug tussen de interface en het hoofdproces. Alleen deze functies zijn beschikbaar.
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { YeluApi } from '../shared/api';

/**
 * Elke doorgave maakt in deze brug een kopie van de pixels. Die geven we meteen vrij: anders blijven ze
 * staan tot de volgende opruimbeurt, en bij een grote foto is dat telkens honderden megabytes.
 */
function free(...vals: any[]) {
  for (const v of vals)
    for (const b of [v, v?.pixels, v?.payload, ...(Array.isArray(v) ? v.map((t) => t?.data) : [])]) if (b instanceof ArrayBuffer && b.byteLength > 65536) b.transfer(0);
}
const invoke = (ch: string) => async (...args: unknown[]) => {
  const p = ipcRenderer.invoke(ch, ...args); // de vraag is nu al ingepakt
  free(...args);
  const res = await p;
  setTimeout(() => free(res)); // na het doorgeven aan het venster
  return res;
};

const api: YeluApi = {
  platform: process.platform,
  openImageDialog: invoke('openImageDialog') as YeluApi['openImageDialog'],
  openFolderDialog: invoke('openFolderDialog') as YeluApi['openFolderDialog'],
  listImages: invoke('listImages') as YeluApi['listImages'],
  pathExists: invoke('pathExists') as YeluApi['pathExists'],
  fileStat: invoke('fileStat') as YeluApi['fileStat'],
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
  previewOp: invoke('previewOp') as YeluApi['previewOp'],
  previewCancel: invoke('previewCancel') as YeluApi['previewCancel'],
  engineCall: invoke('engineCall') as YeluApi['engineCall'],
  aiModels: invoke('aiModels') as YeluApi['aiModels'],
  aiModelDownload: invoke('aiModelDownload') as YeluApi['aiModelDownload'],
  aiModelCancel: invoke('aiModelCancel') as YeluApi['aiModelCancel'],
  aiModelRemove: invoke('aiModelRemove') as YeluApi['aiModelRemove'],
  aiPrepare: invoke('aiPrepare') as YeluApi['aiPrepare'],
  aiOverview: invoke('aiOverview') as YeluApi['aiOverview'],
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
  sessionCopy: invoke('sessionCopy') as YeluApi['sessionCopy'],
  sessionAttachSource: invoke('sessionAttachSource') as YeluApi['sessionAttachSource'],
  sessionClose: invoke('sessionClose') as YeluApi['sessionClose'],
  sessionListRecoverable: invoke('sessionListRecoverable') as YeluApi['sessionListRecoverable'],
  sessionRecover: invoke('sessionRecover') as YeluApi['sessionRecover'],
  sessionDiscard: invoke('sessionDiscard') as YeluApi['sessionDiscard'],
  projectSave: invoke('projectSave') as YeluApi['projectSave'],
  projectOpen: invoke('projectOpen') as YeluApi['projectOpen'],
  openProjectDialog: invoke('openProjectDialog') as YeluApi['openProjectDialog'],
  isSourceFile: invoke('isSourceFile') as YeluApi['isSourceFile'],
  openListDialog: invoke('openListDialog') as YeluApi['openListDialog'],
  openCubeDialog: invoke('openCubeDialog') as YeluApi['openCubeDialog'],
  openIccDialog: invoke('openIccDialog') as YeluApi['openIccDialog'],
  openScript: invoke('openScript') as YeluApi['openScript'],
  runScriptCode: invoke('runScriptCode') as YeluApi['runScriptCode'],
  printImage: invoke('printImage') as YeluApi['printImage'],
  rawOpen: invoke('rawOpen') as YeluApi['rawOpen'],
  photoBytes: invoke('photoBytes') as YeluApi['photoBytes'],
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
  getLibrary: invoke('getLibrary') as YeluApi['getLibrary'],
  setLibrary: invoke('setLibrary') as YeluApi['setLibrary'],
  saveTip: invoke('saveTip') as YeluApi['saveTip'],
  loadTip: invoke('loadTip') as YeluApi['loadTip'],
  removeTips: invoke('removeTips') as YeluApi['removeTips'],
  templateFile: invoke('templateFile') as YeluApi['templateFile'],
  removeTemplate: invoke('removeTemplate') as YeluApi['removeTemplate'],
  openBrushFiles: invoke('openBrushFiles') as YeluApi['openBrushFiles'],
  openDataFiles: invoke('openDataFiles') as YeluApi['openDataFiles'],
  saveDataFile: invoke('saveDataFile') as YeluApi['saveDataFile'],
  saveBrushFile: invoke('saveBrushFile') as YeluApi['saveBrushFile'],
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
