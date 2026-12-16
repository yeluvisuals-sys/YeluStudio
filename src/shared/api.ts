// Gedeelde types tussen het hoofdproces en de interface (alleen types en constanten).

export type SpaceId = 'srgb' | 'adobergb' | 'displayp3' | 'prophoto';

export interface DecodeInfo {
  width: number;
  height: number;
  format: string;
  sourceBitDepth: number;
  sourceFloat: boolean;
  hasAlpha: boolean;
  embeddedProfile: string | null;
  matchedSpace: SpaceId | null;
  space: SpaceId;
  converted: boolean;
}

export interface OpenedImage {
  path: string;
  name: string;
  info: DecodeInfo;
  /** RGBA half float, little-endian, rij na rij */
  pixels: ArrayBuffer;
}

export interface EncodeOptions {
  path: string;
  format: 'jpeg' | 'png' | 'tiff' | 'webp';
  width: number;
  height: number;
  bitDepth: 8 | 16 | 32;
  quality: number;
  sourceSpace: SpaceId;
  targetSpace: SpaceId;
  embedIcc: boolean;
  lossless?: boolean;
}

export interface EncodeResult {
  path: string;
  bytes: number;
  bitDepth: number;
  warnings: string[];
}

export interface RecoverableSession {
  sessionId: string;
  title: string;
  savedAt: number;
  width: number;
  height: number;
}

export interface ProjectOpenResult {
  sessionId: string;
  state: unknown;
}

export interface Prefs {
  defaultSpace: SpaceId;
  historyMemoryMB: number;
  autosaveSeconds: number;
  keymap: Record<string, string[]>;
  recentFiles: string[];
}

export const DEFAULT_PREFS: Prefs = {
  defaultSpace: 'adobergb',
  historyMemoryMB: 2048,
  autosaveSeconds: 5,
  keymap: {},
  recentFiles: [],
};

/** Bewerkingen die de beeldmotor op een gebied uitvoert (alleen deze zijn toegestaan). */
export const ENGINE_OPS = ['mask_blur', 'mask_grow', 'mask_shrink', 'mask_border', 'mask_smooth', 'mask_refine', 'wand', 'color_range', 'blur_rgba', 'heal', 'spot_heal', 'freq_sep'] as const;
export type EngineOp = (typeof ENGINE_OPS)[number];

export interface YeluApi {
  platform: string;
  openImageDialog(): Promise<string[] | null>;
  decodeImage(path: string, target: SpaceId | 'auto'): Promise<OpenedImage>;
  saveDialog(opts: { title: string; defaultPath: string; filters: { name: string; extensions: string[] }[] }): Promise<string | null>;
  encodeImage(opts: EncodeOptions, pixels: ArrayBuffer): Promise<EncodeResult>;
  convertPixels(from: SpaceId, to: SpaceId, pixels: ArrayBuffer): Promise<ArrayBuffer>;
  /** Rekenwerk op pixels of maskers in de beeldmotor; gegevens in en uit als half float. */
  engineOp(op: EngineOp, params: Record<string, unknown>, payload: ArrayBuffer): Promise<ArrayBuffer>;
  // sessie-opslag (autosave, geschiedenis op schijf, projectbestanden)
  sessionCreate(sessionId: string, meta: { title: string; width: number; height: number }): Promise<void>;
  sessionWriteTiles(sessionId: string, tiles: { id: string; data: ArrayBuffer }[]): Promise<void>;
  sessionReadTile(sessionId: string, id: string): Promise<ArrayBuffer>;
  sessionHasTiles(sessionId: string, ids: string[]): Promise<boolean[]>;
  sessionWriteState(sessionId: string, state: unknown, meta: { title: string; width: number; height: number }): Promise<void>;
  sessionAttachSource(sessionId: string, sourcePath: string): Promise<void>;
  sessionClose(sessionId: string): Promise<void>;
  sessionListRecoverable(): Promise<RecoverableSession[]>;
  sessionRecover(sessionId: string): Promise<{ state: unknown }>;
  sessionDiscard(sessionId: string): Promise<void>;
  projectSave(sessionId: string, path: string, state: unknown, tileIds: string[], preview: ArrayBuffer | null): Promise<void>;
  projectOpen(path: string, newSessionId: string): Promise<ProjectOpenResult>;
  openProjectDialog(): Promise<string | null>;
  isSourceFile(sessionId: string, path: string): Promise<boolean>;
  getPrefs(): Promise<Prefs>;
  setPrefs(p: Partial<Prefs>): Promise<Prefs>;
  onCloseRequest(cb: () => void): void;
  /** bestanden waarmee het programma gestart is (eenmalig) */
  takeLaunchFiles(): Promise<string[]>;
  onOpenFiles(cb: (files: string[]) => void): void;
  /** einde van de prestatietest (--bench) */
  benchDone(result: unknown): void;
  confirmClose(): void;
  setTitle(title: string): void;
  getPathForFile(file: File): string;
}
