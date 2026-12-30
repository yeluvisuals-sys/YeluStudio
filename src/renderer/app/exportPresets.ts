// Exportvoorinstellingen (web, Instagram, druk, klant) met grootte, verscherpen en watermerk.
// De samengevoegde afbeelding gaat naar de beeldmotor (bijsnijden, schalen, verscherpen), daarna
// komt het watermerk erop en wordt het bestand gecodeerd in het gekozen kleurprofiel.
import { cleanInfo, type FileInfo } from '../../core/fileInfo';
import { ui } from './store';
import { loadFont } from '../doc/fonts';
import type { EncodeOptions, ExportPreset, ExportSize, SpaceId, Watermark, YeluApi } from '../../shared/api';
import type { ColorMode } from '../../core/inks';
import { fromHalf, toHalf } from '../../core/half';

export const DEFAULT_WATERMARK: Watermark = {
  kind: 'text',
  text: '© Jouw naam',
  font: 'Helvetica',
  bold: true,
  color: '#ffffff',
  imagePath: '',
  position: 'br',
  size: 3,
  opacity: 70,
  margin: 3,
};

const base = { embedIcc: true, watermark: null, bitDepth: 8 as const, medium: 'screen' as const };

/** Ingebouwde voorinstellingen; kunnen niet verwijderd worden, wel als basis dienen. */
export const BUILTIN_EXPORT_PRESETS: ExportPreset[] = [
  { ...base, id: 'b-web', builtin: true, name: 'Web (lange zijde 2048 px)', format: 'jpeg', quality: 82, targetSpace: 'srgb', size: { mode: 'long', px: 2048 }, sharpen: 2, suffix: '_web' },
  { ...base, id: 'b-ig-45', builtin: true, name: 'Instagram staand 4:5 (1080 × 1350)', format: 'jpeg', quality: 90, targetSpace: 'srgb', size: { mode: 'fill', w: 1080, h: 1350 }, sharpen: 2, suffix: '_ig' },
  { ...base, id: 'b-ig-34', builtin: true, name: 'Instagram staand 3:4 (1080 × 1440)', format: 'jpeg', quality: 90, targetSpace: 'srgb', size: { mode: 'fill', w: 1080, h: 1440 }, sharpen: 2, suffix: '_ig' },
  { ...base, id: 'b-ig-11', builtin: true, name: 'Instagram vierkant (1080 × 1080)', format: 'jpeg', quality: 90, targetSpace: 'srgb', size: { mode: 'fill', w: 1080, h: 1080 }, sharpen: 2, suffix: '_ig' },
  { ...base, id: 'b-ig-l', builtin: true, name: 'Instagram liggend (1080 × 566)', format: 'jpeg', quality: 90, targetSpace: 'srgb', size: { mode: 'fill', w: 1080, h: 566 }, sharpen: 2, suffix: '_ig' },
  { ...base, id: 'b-story', builtin: true, name: 'Story / Reel (1080 × 1920)', format: 'jpeg', quality: 90, targetSpace: 'srgb', size: { mode: 'fill', w: 1080, h: 1920 }, sharpen: 2, suffix: '_story' },
  { ...base, id: 'b-yt', builtin: true, name: 'YouTube-miniatuur (1280 × 720)', format: 'jpeg', quality: 90, targetSpace: 'srgb', size: { mode: 'fill', w: 1280, h: 720 }, sharpen: 2, suffix: '_yt' },
  { ...base, id: 'b-fb-cover', builtin: true, name: 'Facebook-omslag (1640 × 624)', format: 'jpeg', quality: 90, targetSpace: 'srgb', size: { mode: 'fill', w: 1640, h: 624 }, sharpen: 2, suffix: '_fb' },
  { ...base, id: 'b-link', builtin: true, name: 'Facebook / LinkedIn link (1200 × 630)', format: 'jpeg', quality: 90, targetSpace: 'srgb', size: { mode: 'fill', w: 1200, h: 630 }, sharpen: 2, suffix: '_link' },
  { ...base, id: 'b-li-banner', builtin: true, name: 'LinkedIn-banner (1584 × 396)', format: 'jpeg', quality: 90, targetSpace: 'srgb', size: { mode: 'fill', w: 1584, h: 396 }, sharpen: 2, suffix: '_li' },
  { ...base, id: 'b-pin', builtin: true, name: 'Pinterest-pin (1000 × 1500)', format: 'jpeg', quality: 90, targetSpace: 'srgb', size: { mode: 'fill', w: 1000, h: 1500 }, sharpen: 2, suffix: '_pin' },
  { ...base, id: 'b-x', builtin: true, name: 'X-bericht (1600 × 900)', format: 'jpeg', quality: 90, targetSpace: 'srgb', size: { mode: 'fill', w: 1600, h: 900 }, sharpen: 2, suffix: '_x' },
  { ...base, id: 'b-client', builtin: true, name: 'Klant: volle grootte JPEG', format: 'jpeg', quality: 95, targetSpace: 'srgb', size: { mode: 'original' }, sharpen: 1, suffix: '' },
  { ...base, id: 'b-print-tif', builtin: true, name: 'Druk: TIFF 16-bit Adobe RGB', format: 'tiff', quality: 100, bitDepth: 16, targetSpace: 'adobergb', size: { mode: 'original' }, sharpen: 2, medium: 'print', suffix: '_druk' },
  { ...base, id: 'b-print-cmyk', builtin: true, name: 'Drukker: TIFF in CMYK', format: 'tiff', quality: 100, targetSpace: 'adobergb', colorMode: 'cmyk', size: { mode: 'original' }, sharpen: 2, medium: 'print', suffix: '_cmyk' },
  { ...base, id: 'b-print-pdf', builtin: true, name: 'Drukker: PDF in CMYK met snijtekens (3 mm afloop)', format: 'pdf', quality: 95, targetSpace: 'adobergb', colorMode: 'cmyk', cropMarks: true, bleedMm: 3, size: { mode: 'original' }, sharpen: 0, medium: 'print', suffix: '_druk' },
  { ...base, id: 'b-avif', builtin: true, name: 'Web: AVIF (kleiner dan JPEG)', format: 'avif', quality: 70, targetSpace: 'srgb', size: { mode: 'long', px: 2048 }, sharpen: 2, suffix: '_web' },
  { ...base, id: 'b-print-jpg', builtin: true, name: 'Druk: JPEG kwaliteit 100 Adobe RGB', format: 'jpeg', quality: 100, targetSpace: 'adobergb', size: { mode: 'original' }, sharpen: 2, medium: 'print', suffix: '_druk' },
];

export const FORMAT_EXT: Record<EncodeOptions['format'], string> = { jpeg: 'jpg', png: 'png', tiff: 'tif', webp: 'webp', avif: 'avif', gif: 'gif', pdf: 'pdf' };
export const FORMAT_NAMES: Record<EncodeOptions['format'], string> = { jpeg: 'JPEG', png: 'PNG', tiff: 'TIFF', webp: 'WebP', avif: 'AVIF', gif: 'GIF', pdf: 'PDF' };
export const FORMAT_DEPTHS: Record<EncodeOptions['format'], (8 | 16 | 32)[]> = { jpeg: [8], png: [8, 16], tiff: [8, 16, 32], webp: [8], avif: [8, 16], gif: [8], pdf: [8] };
/** Welke kleurmodus elk bestandstype aankan. */
export const FORMAT_MODES: Record<EncodeOptions['format'], ColorMode[]> = {
  jpeg: ['rgb', 'gray', 'cmyk'], png: ['rgb', 'gray'], tiff: ['rgb', 'gray', 'cmyk', 'lab'], webp: ['rgb'], avif: ['rgb', 'gray'], gif: ['rgb'], pdf: ['rgb', 'gray', 'cmyk'],
};
/** De kleurmodus van de export: die van de voorinstelling, anders die van het document. */
export function exportMode(p: Pick<ExportPreset, 'format' | 'colorMode'>, doc?: ColorMode): ColorMode {
  const m = p.colorMode ?? doc ?? 'rgb';
  return FORMAT_MODES[p.format].includes(m) ? m : 'rgb';
}

export interface Plan {
  crop: { x: number; y: number; w: number; h: number };
  outW: number;
  outH: number;
}

/** Berekent bijsnijden en uitvoergrootte voor een afbeelding van w × h. */
export function planSize(w: number, h: number, s: ExportSize): Plan {
  const full = { x: 0, y: 0, w, h };
  const scaled = (k: number) => {
    const f = s.upscale ? k : Math.min(1, k);
    return { crop: full, outW: Math.max(1, Math.round(w * f)), outH: Math.max(1, Math.round(h * f)) };
  };
  switch (s.mode) {
    case 'long':
      return scaled((s.px ?? w) / Math.max(w, h));
    case 'short':
      return scaled((s.px ?? w) / Math.min(w, h));
    case 'width':
      return scaled((s.px ?? w) / w);
    case 'height':
      return scaled((s.px ?? h) / h);
    case 'box':
      return scaled(Math.min((s.w ?? w) / w, (s.h ?? h) / h));
    case 'fill': {
      const W = Math.max(1, s.w ?? w);
      const H = Math.max(1, s.h ?? h);
      const r = W / H;
      let cw = w;
      let ch = Math.round(w / r);
      if (ch > h) {
        ch = h;
        cw = Math.round(h * r);
      }
      const crop = { x: Math.floor((w - cw) / 2), y: Math.floor((h - ch) / 2), w: cw, h: ch };
      // niet vergroten: dan wordt de uitvoer kleiner maar met dezelfde verhouding
      const f = s.upscale ? 1 : Math.min(1, cw / W);
      return { crop, outW: Math.max(1, Math.round(W * f)), outH: Math.max(1, Math.round(H * f)) };
    }
    default:
      return { crop: full, outW: w, outH: h };
  }
}

/**
 * Batch zonder actie met alleen kleine exports: op welke lange zijde de RAW ontwikkeld mag worden.
 * null = volle grootte. De beeldmotor deelt door een heel getal, dus dubbel vragen geeft altijd minstens
 * de gevraagde maat.
 */
export function batchRawSize(presets: ExportPreset[]): number | null {
  let px = 0;
  for (const p of presets) {
    const s = p.size;
    const need = s.upscale ? Infinity : s.mode === 'long' ? (s.px ?? Infinity) : s.mode === 'box' ? Math.max(s.w ?? Infinity, s.h ?? Infinity) : Infinity;
    px = Math.max(px, need);
  }
  return px > 0 && px <= 3000 ? px * 2 : null;
}

export function sizeLabel(s: ExportSize): string {
  switch (s.mode) {
    case 'long': return `lange zijde ${s.px} px`;
    case 'short': return `korte zijde ${s.px} px`;
    case 'width': return `breedte ${s.px} px`;
    case 'height': return `hoogte ${s.px} px`;
    case 'box': return `binnen ${s.w} × ${s.h} px`;
    case 'fill': return `precies ${s.w} × ${s.h} px (bijgesneden)`;
    default: return 'volle grootte';
  }
}

/** Waar het watermerk komt: linkerbovenhoek van een vak van bw × bh in een beeld van W × H. */
export function placeWatermark(pos: Watermark['position'], W: number, H: number, bw: number, bh: number, margin: number) {
  const col = pos.endsWith('l') ? 0 : pos.endsWith('r') ? 2 : 1;
  const row = pos.startsWith('t') ? 0 : pos.startsWith('b') ? 2 : 1;
  const x = col === 0 ? margin : col === 2 ? W - margin - bw : (W - bw) / 2;
  const y = row === 0 ? margin : row === 2 ? H - margin - bh : (H - bh) / 2;
  return { x: Math.round(x), y: Math.round(y) };
}

/** Watermerk als RGBA-kommagetallen in sRGB (0–1, rechte alfa), of null. */
async function renderWatermark(api: YeluApi, wm: Watermark, W: number, H: number, space: SpaceId): Promise<{ x: number; y: number; w: number; h: number; px: Float32Array } | null> {
  const short = Math.min(W, H);
  const margin = Math.round((wm.margin / 100) * short);
  let w = 0;
  let h = 0;
  let rgba: Float32Array;
  if (wm.kind === 'image') {
    if (!wm.imagePath) return null;
    const img = await api.decodeImage(wm.imagePath, space);
    const iw = img.info.width;
    const ih = img.info.height;
    w = Math.max(1, Math.round((wm.size / 100) * short * 4)); // logo: breedte = 4 × de ingestelde %
    w = Math.min(w, W);
    h = Math.max(1, Math.round((w * ih) / iw));
    const src = new Uint16Array(img.pixels);
    // verkleinen naar w × h door middeling van het bronvak (logo's zijn klein; snel genoeg)
    rgba = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      const y0 = Math.floor((y * ih) / h);
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * ih) / h));
      for (let x = 0; x < w; x++) {
        const x0 = Math.floor((x * iw) / w);
        const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * iw) / w));
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let yy = y0; yy < y1; yy++)
          for (let xx = x0; xx < x1; xx++) {
            const o = (yy * iw + xx) * 4;
            const al = fromHalf(src[o + 3]);
            r += fromHalf(src[o]) * al;
            g += fromHalf(src[o + 1]) * al;
            b += fromHalf(src[o + 2]) * al;
            a += al;
            n++;
          }
        const o = (y * w + x) * 4;
        rgba[o] = a > 0 ? r / a : 0;
        rgba[o + 1] = a > 0 ? g / a : 0;
        rgba[o + 2] = a > 0 ? b / a : 0;
        rgba[o + 3] = a / n;
      }
    }
  } else {
    const text = wm.text.trim();
    if (!text) return null;
    const size = Math.max(6, Math.round((wm.size / 100) * short));
    const font = `${wm.bold ? 'bold ' : ''}${size}px "${wm.font}", Helvetica, Arial, sans-serif`;
    await loadFont(font);
    const probe = new OffscreenCanvas(1, 1).getContext('2d')!;
    probe.font = font;
    const m = probe.measureText(text);
    w = Math.min(W, Math.ceil(m.width) + 4);
    h = Math.ceil(size * 1.3);
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d', { colorSpace: 'srgb' })!;
    g.font = font;
    g.fillStyle = wm.color;
    g.textBaseline = 'middle';
    g.fillText(text, 2, h / 2);
    const data = g.getImageData(0, 0, w, h).data;
    rgba = new Float32Array(w * h * 4);
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255;
      // canvas geeft voorvermenigvuldigde randen terug als rechte waarden; de kleur is overal gelijk
      rgba[i] = data[i] / 255;
      rgba[i + 1] = data[i + 1] / 255;
      rgba[i + 2] = data[i + 2] / 255;
      rgba[i + 3] = a;
    }
    // tekstkleur naar de werkruimte
    if (space !== 'srgb') {
      const half = new Uint16Array(rgba.length);
      for (let i = 0; i < rgba.length; i++) half[i] = toHalf(rgba[i]);
      const conv = new Uint16Array(await api.convertPixels('srgb', space, half.buffer));
      for (let i = 0; i < rgba.length; i += 4) {
        rgba[i] = fromHalf(conv[i]);
        rgba[i + 1] = fromHalf(conv[i + 1]);
        rgba[i + 2] = fromHalf(conv[i + 2]);
      }
    }
  }
  const { x, y } = placeWatermark(wm.position, W, H, w, h, margin);
  return { x, y, w, h, px: rgba };
}

/** Legt het watermerk over de pixels (half float RGBA, W × H, in de werkruimte). */
export async function applyWatermark(api: YeluApi, pixels: ArrayBuffer, W: number, H: number, space: SpaceId, wm: Watermark): Promise<void> {
  const r = await renderWatermark(api, wm, W, H, space);
  if (!r) return;
  const dst = new Uint16Array(pixels);
  const op = Math.max(0, Math.min(1, wm.opacity / 100));
  for (let y = 0; y < r.h; y++) {
    const dy = r.y + y;
    if (dy < 0 || dy >= H) continue;
    for (let x = 0; x < r.w; x++) {
      const dx = r.x + x;
      if (dx < 0 || dx >= W) continue;
      const s = (y * r.w + x) * 4;
      const a = r.px[s + 3] * op;
      if (a <= 0) continue;
      const o = (dy * W + dx) * 4;
      const ba = fromHalf(dst[o + 3]);
      const oa = a + ba * (1 - a);
      for (let c = 0; c < 3; c++) {
        const v = oa > 0 ? (r.px[s + c] * a + fromHalf(dst[o + c]) * ba * (1 - a)) / oa : 0;
        dst[o + c] = toHalf(v);
      }
      dst[o + 3] = toHalf(oa);
    }
  }
}

/** Bestandsnaam voor een export: basisnaam + achtervoegsel + extensie. */
export function exportFileName(title: string, p: ExportPreset): string {
  const b = title.replace(/\.[^.]+$/, '');
  return `${b}${p.suffix ?? ''}.${FORMAT_EXT[p.format]}`;
}

/**
 * Zet samengevoegde pixels (W × H, half float, werkruimte) om naar de uitvoer van de preset:
 * bijsnijden, schalen en verscherpen in de beeldmotor, dan het watermerk.
 */
export async function prepareExport(api: YeluApi, pixels: ArrayBuffer, W: number, H: number, space: SpaceId, p: ExportPreset) {
  const plan = planSize(W, H, p.size);
  let out = pixels;
  const needsEngine = plan.outW !== W || plan.outH !== H || plan.crop.w !== W || plan.crop.h !== H || p.sharpen > 0;
  if (needsEngine) {
    out = await api.engineOp(
      'export_prep',
      { w: W, h: H, cropX: plan.crop.x, cropY: plan.crop.y, cropW: plan.crop.w, cropH: plan.crop.h, outW: plan.outW, outH: plan.outH, sharpen: p.sharpen, medium: p.medium },
      pixels,
    );
  } else {
    out = pixels.slice(0);
  }
  if (p.watermark) await applyWatermark(api, out, plan.outW, plan.outH, space, p.watermark);
  return { pixels: out, width: plan.outW, height: plan.outH };
}

export function encodeOptionsFor(p: ExportPreset, path: string, width: number, height: number, sourceSpace: SpaceId, exifFrom?: string | null, doc?: { mode?: ColorMode; inkProfile?: string; info?: FileInfo }): EncodeOptions {
  const info = cleanInfo({ ...ui().prefs.info, ...doc?.info });
  const colorMode = exportMode(p, doc?.mode);
  const ds = FORMAT_DEPTHS[p.format].filter((x) => x < 32 || colorMode === 'rgb');
  const bitDepth = ds.includes(p.bitDepth) ? p.bitDepth : ds[ds.length - 1];
  const cmykProfile = p.cmykProfile ?? doc?.inkProfile;
  return { path, format: p.format, width, height, bitDepth, quality: p.quality, sourceSpace, targetSpace: p.targetSpace, embedIcc: p.embedIcc, lossless: false, exifFrom: p.keepExif === false || !exifFrom ? undefined : exifFrom, keepGps: !!p.keepGps, ...(colorMode !== 'rgb' && { colorMode }), ...(colorMode === 'cmyk' && { cmykProfile, perceptual: !!p.perceptual, bpc: true }), ...(p.format === 'pdf' && { cropMarks: !!p.cropMarks, bleedMm: p.bleedMm ?? 0 }), ...(p.maxKb && { maxKb: p.maxKb }), ...(info && { info }) };
}

export function newPresetId() {
  return 'u-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
