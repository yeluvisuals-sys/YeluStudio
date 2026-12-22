// Socialmediasjablonen: vaste formaten per platform, met veilige zone als hulplijnen.
// Afbeelding > Socialmediaformaat maakt een nieuw document (het origineel blijft ongewijzigd).
import { convertColor } from '../../core/color';
import { halfTable } from '../doc/transformOps';
import type { DocSession } from '../doc/session';
import { runTask, toast, ui } from './store';

/** Veilige zone in pixels van de rand (tekst en gezichten binnen deze lijnen houden). */
export interface SafeZone { top: number; bottom: number; left: number; right: number }
export interface SocialFormat { id: string; nl: string; en: string; w: number; h: number; safe?: SafeZone }

export const SOCIAL_FORMATS: SocialFormat[] = [
  { id: 'ig-45', nl: 'Instagram bericht staand 4:5', en: 'Instagram Portrait Post', w: 1080, h: 1350 },
  { id: 'ig-11', nl: 'Instagram bericht vierkant', en: 'Instagram Square Post', w: 1080, h: 1080 },
  // profielraster toont 3:4 vanuit het midden
  { id: 'ig-34', nl: 'Instagram bericht 3:4', en: 'Instagram 3:4 Post', w: 1080, h: 1440 },
  { id: 'story', nl: 'Story / Reel / TikTok 9:16', en: 'Story / Reel / TikTok', w: 1080, h: 1920, safe: { top: 250, bottom: 340, left: 60, right: 60 } },
  { id: 'fb-cover', nl: 'Facebook-omslag', en: 'Facebook Cover', w: 1640, h: 624, safe: { top: 0, bottom: 0, left: 296, right: 296 } },
  { id: 'fb-link', nl: 'Facebook / LinkedIn linkafbeelding', en: 'Link Preview Image', w: 1200, h: 630 },
  { id: 'li-banner', nl: 'LinkedIn-banner', en: 'LinkedIn Banner', w: 1584, h: 396, safe: { top: 0, bottom: 0, left: 420, right: 0 } },
  { id: 'yt-thumb', nl: 'YouTube-miniatuur', en: 'YouTube Thumbnail', w: 1280, h: 720, safe: { top: 0, bottom: 90, left: 0, right: 220 } },
  { id: 'yt-banner', nl: 'YouTube-kanaalbanner', en: 'YouTube Channel Banner', w: 2560, h: 1440, safe: { top: 509, bottom: 508, left: 507, right: 507 } },
  { id: 'pin', nl: 'Pinterest-pin 2:3', en: 'Pinterest Pin', w: 1000, h: 1500 },
  { id: 'x-post', nl: 'X-bericht 16:9', en: 'X Post', w: 1600, h: 900 },
  { id: 'x-header', nl: 'X-koptekst', en: 'X Header', w: 1500, h: 500, safe: { top: 60, bottom: 60, left: 0, right: 0 } },
];

/** Grootste uitsnede met de verhouding van het formaat, gecentreerd op (cx, cy) als fractie 0..1. */
export function cropFor(W: number, H: number, f: { w: number; h: number }, cx: number, cy: number) {
  const ar = f.w / f.h;
  let w = W, h = Math.round(W / ar);
  if (h > H) { h = H; w = Math.round(H * ar); }
  const x = Math.round(Math.min(W - w, Math.max(0, cx * W - w / 2)));
  const y = Math.round(Math.min(H - h, Math.max(0, cy * H - h / 2)));
  return { x, y, w, h };
}

/** Hulplijnen voor de veilige zone (posities in het nieuwe document). */
export function safeGuides(f: SocialFormat): { h: number[]; v: number[] } {
  const s = f.safe;
  if (!s) return { h: [], v: [] };
  const h = [s.top, f.h - s.bottom].filter((p) => p > 0 && p < f.h);
  const v = [s.left, f.w - s.right].filter((p) => p > 0 && p < f.w);
  return { h, v };
}

export interface SocialSource { W: number; H: number; px: Uint16Array; small: ImageData }

/** Samengevoegd beeld plus een klein sRGB-voorbeeld voor het venster. */
export async function socialSource(d: DocSession, progress: (f: number) => void, signal: AbortSignal): Promise<SocialSource> {
  const st = d.history.current;
  const W = st.width, H = st.height;
  const px = new Uint16Array(await d.compositePixels((f) => progress(f * 0.9), signal));
  const k = Math.max(1, Math.ceil(Math.max(W, H) / 640));
  const w = Math.ceil(W / k), h = Math.ceil(H / k);
  const T = halfTable();
  const img = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (Math.min(H - 1, y * k) * W + Math.min(W - 1, x * k)) * 4, o = (y * w + x) * 4;
      let c: [number, number, number] = [T[px[i]], T[px[i + 1]], T[px[i + 2]]];
      if (st.space !== 'srgb') c = convertColor(c, st.space, 'srgb');
      img[o] = c[0] * 255 + 0.5;
      img[o + 1] = c[1] * 255 + 0.5;
      img[o + 2] = c[2] * 255 + 0.5;
      img[o + 3] = T[px[i + 3]] * 255 + 0.5;
    }
  return { W, H, px, small: new ImageData(img, w, h) };
}

/** Maakt een nieuw document in het gekozen formaat, met de veilige zone als hulplijnen. */
export async function makeSocial(d: DocSession, src: SocialSource, f: SocialFormat, cx: number, cy: number) {
  const gpu = ui().gpu;
  if (!gpu) throw new Error('geen videokaart');
  const st = d.history.current;
  const c = cropFor(src.W, src.H, f, cx, cy);
  if (c.w < f.w * 0.5 || c.h < f.h * 0.5) toast(`Let op: de uitsnede is maar ${c.w} × ${c.h} px en wordt sterk vergroot naar ${f.w} × ${f.h}.`, 'warning');
  const out = await window.yelu.engineOp(
    'export_prep',
    { w: src.W, h: src.H, cropX: c.x, cropY: c.y, cropW: c.w, cropH: c.h, outW: f.w, outH: f.h, sharpen: 0, medium: 'screen' },
    src.px.buffer as ArrayBuffer,
  );
  const { DocSession: DS } = await import('../doc/session');
  const { addDoc } = await import('./actions');
  const title = `${st.title.replace(/\.[^.]+$/, '')} ${f.nl}`;
  const nd = await runTask('Nieuw document maken', () => DS.fromLayers(gpu, window.yelu, { title, width: f.w, height: f.h, space: st.space }, [{ name: 'Foto', pixels: out }], 'Socialmediaformaat'), false);
  if (!nd) return null;
  const g = safeGuides(f);
  if (g.h.length || g.v.length) nd.setGuides(g.h, g.v, 'Veilige zone');
  addDoc(nd);
  toast(`${f.nl}: nieuw document van ${f.w} × ${f.h} px.${f.safe ? ' De hulplijnen tonen de veilige zone: houd tekst en gezichten daarbinnen.' : ''}`, 'info');
  return nd;
}
