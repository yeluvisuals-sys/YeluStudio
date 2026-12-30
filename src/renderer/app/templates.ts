// Kant-en-klare ontwerpen in de app: foto's ophalen, een document maken, en eigen ontwerpen bewaren.
import { fromHalf } from '../../core/half';
import { templateById } from '../../core/templateList';
import { TEMPLATE_FORMATS, templateFields, type Template } from '../../core/templates';
import { DocSession } from '../doc/session';
import { buildTemplate, openFields, photoFrom, readFill, setPhoto, type PhotoPixels } from '../doc/templateOps';
import { addDoc, openForBatch } from './actions';
import { ensureModel } from './ai';
import { confirmDialog, runTask, setUi, toast, ui } from './store';

export interface OwnTemplate { id: string; name: string; /** klein beeld als data-URL */ thumb: string; w: number; h: number }
/** Waar een foto vandaan komt: een bestand, of een document dat openstaat. */
export type PhotoPick = { path: string } | { doc: string };

const api = () => window.yelu;
const MODEL = 'birefnet-lite';

export const pickName = (p: PhotoPick) => ('path' in p ? p.path.split(/[\\/]/).pop()! : (ui().docs.find((d) => d.id === p.doc)?.state.title ?? 'Gesloten document'));

async function load(p: PhotoPick, long: number, cut: boolean, progress: (f: number) => void, signal: AbortSignal): Promise<PhotoPixels> {
  if ('doc' in p) {
    const d = ui().docs.find((x) => x.id === p.doc);
    if (!d) throw new Error('het document met de foto is intussen gesloten');
    return photoFrom(d, { long, cut, progress, signal });
  }
  const d = await openForBatch(p.path, { mode: 'sidecar' }, null, signal, long);
  try {
    return await photoFrom(d, { long, cut, progress, signal });
  } finally {
    await d.close();
  }
}

/** Mag het onderwerp uitgeknipt worden? Zonder het model komt de hele foto in het ontwerp. */
async function mayCut(wanted: boolean) {
  if (!wanted) return false;
  if (await ensureModel(MODEL)) return true;
  toast('Zonder het model knipt YeluStudio het onderwerp niet uit. De hele foto komt in het ontwerp.', 'info', 7000);
  return false;
}

export async function makeFromTemplate(t: Template, format: string, picks: Record<string, PhotoPick | undefined>, texts: Record<string, string>): Promise<DocSession | null> {
  const gpu = ui().gpu;
  if (!gpu) return null;
  const f = TEMPLATE_FORMATS.find((x) => x.id === format)!, wanted = templateFields(t).photos.filter((p) => picks[p.id]);
  const cut = await mayCut(wanted.some((p) => p.cut));
  const d = await runTask(`Ontwerp ${t.nl} maken`, async (progress, signal) => {
    const photos: Record<string, PhotoPixels> = {}, part = wanted.length ? 0.5 / wanted.length : 0;
    for (const [i, p] of wanted.entries()) photos[p.id] = await load(picks[p.id]!, Math.max(f.w, f.h) * 1.25, p.cut && cut, (v) => progress(part * (i + v)), signal);
    return buildTemplate(gpu, api(), t, f, { photos, texts }, { progress: (v) => progress(part * wanted.length + v * (1 - part * wanted.length)), signal });
  });
  if (d) addDoc(d);
  return d;
}

/** Een andere foto in een kader van een open ontwerp. */
export async function replacePhoto(d: DocSession, id: string, p: PhotoPick) {
  const field = openFields(d.history.current).photos.find((x) => x.id === id);
  if (!field) return;
  const st = d.history.current, cut = await mayCut(field.layers.some((l) => l.slot?.kind === 'photo' && l.slot.cut));
  await runTask('Foto in ontwerp zetten', async (progress, signal) => setPhoto(d, id, await load(p, Math.max(st.width, st.height) * 1.25, cut, progress, signal), signal));
}

/** Hetzelfde ontwerp met dezelfde foto's, teksten en kleuren, als nieuw document in een ander formaat. */
export async function toFormat(d: DocSession, format: string) {
  const gpu = ui().gpu, t = templateById(d.history.current.template?.id ?? '');
  if (!gpu || !t) return;
  const n = await runTask('Ontwerp in ander formaat', async (progress, signal) => buildTemplate(gpu, api(), t, format, await readFill(d), { progress, signal }));
  if (n) addDoc(n);
}

// ---------- eigen ontwerpen ----------

async function smallImage(d: DocSession): Promise<string> {
  const { width: W, height: H } = d.history.current, px = new Uint16Array(await d.compositePixels()), k = Math.min(1, 320 / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
  const im = new ImageData(w, h), n = Math.max(1, Math.floor(1 / k / 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = [0, 0, 0, 0];
    let c = 0;
    for (let v = Math.floor(y / k); v < Math.min(H, (y + 1) / k); v += n) for (let u = Math.floor(x / k); u < Math.min(W, (x + 1) / k); u += n, c++) for (let i = 0; i < 4; i++) s[i] += fromHalf(px[(v * W + u) * 4 + i]);
    for (let i = 0; i < 4; i++) im.data[(y * w + x) * 4 + i] = (s[i] / Math.max(1, c)) * 255 + 0.5;
  }
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.putImageData(im, 0, 0);
  const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: 0.8 })).arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return `data:image/webp;base64,${btoa(s)}`;
}

const saveList = async (list: OwnTemplate[]) => {
  await api().setLibrary('templates', list);
  setUi({ templates: list });
};

export async function saveOwnTemplate(d: DocSession, name: string): Promise<boolean> {
  return !!(await runTask('Ontwerp bewaren', async () => {
    const id = crypto.randomUUID(), { width: w, height: h } = d.history.current;
    await d.saveCopy(await api().templateFile(id), name);
    try {
      await saveList([{ id, name, w, h, thumb: await smallImage(d) }, ...ui().templates]);
    } catch (e) {
      await api().removeTemplate(id);
      throw e;
    }
    toast(`"${name}" staat bij je eigen ontwerpen.`);
    return true;
  }, false));
}

/** Opent een eigen ontwerp als nieuw document; het bewaarde ontwerp zelf verandert nooit mee. */
export async function openOwnTemplate(o: OwnTemplate) {
  const gpu = ui().gpu;
  if (!gpu) return;
  const d = await runTask(`Ontwerp ${o.name} openen`, async () => DocSession.fromProject(gpu, api(), await api().templateFile(o.id)), false);
  if (!d) return;
  d.asNew(o.name, `Ontwerp: ${o.name}`);
  addDoc(d);
}

export async function removeOwnTemplate(o: OwnTemplate) {
  const r = await confirmDialog({ title: `"${o.name}" verwijderen`, text: 'Dit eigen ontwerp verdwijnt uit de lijst. Documenten die je ermee maakte, blijven gewoon bestaan.', buttons: [{ label: 'Annuleren', value: 'no' }, { label: 'Ontwerp verwijderen', value: 'yes', primary: true }] });
  if (r !== 'yes') return;
  await saveList(ui().templates.filter((x) => x.id !== o.id));
  await api().removeTemplate(o.id);
}
