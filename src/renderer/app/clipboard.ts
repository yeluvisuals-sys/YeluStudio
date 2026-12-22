// Klembord: Ctrl+C, Ctrl+X en Ctrl+V, ook van en naar andere programma's.
import { activeDoc, runTask, setUi, toast, ui } from './store';
import { addDoc } from './actions';
import { clipFromImage, copyPixels, cutPixels, docFromClip, pasteClip, type Clip, type PasteMode } from '../doc/clipOps';

let clip: Clip | null = null;
/** het wegschrijven naar het klembord van Windows loopt op de achtergrond */
let writing: Promise<void> = Promise.resolve();
/** de lopende kopie: plakken vlak na kopiëren wacht erop */
let copying: Promise<unknown> = Promise.resolve();

function publish(c: Clip) {
  clip = c;
  const { w, h } = c.rect;
  writing = writing
    .then(() => window.yelu.clipboardWrite({ id: c.id, width: w, height: h, space: c.space }, c.px.buffer.slice(c.px.byteOffset, c.px.byteOffset + c.px.byteLength) as ArrayBuffer))
    .catch((e) => {
      console.warn('klembord', e);
      toast('Gekopieerd binnen YeluStudio. Doorgeven aan andere programma\'s lukte niet.', 'warning');
    });
}

export function copy(merged = false) {
  const d = activeDoc();
  if (!d) return;
  return (copying = runTask(merged ? 'Samengevoegd kopiëren' : 'Kopiëren', async (p, signal) => {
    const c = await copyPixels(d, merged, p, signal);
    publish(c);
    if (c.fellBack) toast('De gekozen laag is hier leeg. Gekopieerd is wat je in de selectie ziet.', 'info');
  }));
}

export function cut() {
  const d = activeDoc();
  if (!d) return;
  return (copying = runTask('Knippen', async (p, signal) => publish(await cutPixels(d, p, signal))));
}

/** Wat er nu op het klembord staat: onze eigen kopie (volle kwaliteit) of een afbeelding van elders. */
async function current(): Promise<Clip | null> {
  await writing;
  const r = await window.yelu.clipboardRead(clip?.id ?? '', activeDoc()?.state.space ?? 'auto').catch((e) => {
    console.warn('klembord', e);
    return clip ? { own: true as const } : null;
  });
  if (r && 'own' in r) return clip;
  return r ? clipFromImage(r) : null;
}

export async function paste(mode: PasteMode) {
  await copying;
  const d = activeDoc();
  if (!d) return pasteNew();
  return runTask('Plakken', async (p, signal) => {
    const c = await current();
    if (!c) throw new Error('Er staat geen afbeelding op het klembord.');
    await pasteClip(d, c, mode, p, signal);
    if (ui().tool !== 'move' && c.layers?.docId !== d.id) toast('Geplakt op een nieuwe laag. Met V versleep je ze, met Ctrl+T maak je ze groter of kleiner.', 'info');
  });
}

export async function pasteNew() {
  await copying;
  const gpu = ui().gpu;
  if (!gpu) return;
  const n = await runTask('Plakken als nieuw document', async () => {
    const c = await current();
    if (!c) throw new Error('Er staat geen afbeelding op het klembord.');
    return docFromClip({ gpu, api: window.yelu }, c);
  }, false);
  if (n) {
    addDoc(n);
    setUi({ view: 'edit' });
  }
}
