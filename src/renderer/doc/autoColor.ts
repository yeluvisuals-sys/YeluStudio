// Automatisch toon/contrast/kleur en kleur afstemmen: meten op een kleine versie van het beeld onder
// de laag, het resultaat is altijd een gewone aanpassingslaag die je nog kunt bijstellen.
import { compile } from '../gpu/compositor';
import type { Adjustment } from '../../core/adjust';
import { autoLevels, labStats, type AutoKind, type LabStats } from '../../core/adjustColor';
import { fromHalf } from '../../core/half';
import { find, insertLayer, newAdjustLayer, type AdjustLayer, type DocState } from '../../core/document';
import type { DocSession } from './session';

const MAX = 768;

async function imageBelow(d: DocSession, st: DocState, id: string) {
  await d.fx.ensure(st.layers);
  const p = compile(st, { fx: d.fx });
  const img = await d.compositor.readSmall(d.compositor.below(p, id), MAX, 'meten');
  if (!img || !img.data.some((v, i) => i % 4 === 3 && v > 0.5)) throw new Error('Er staat geen beeld onder deze laag.');
  return img;
}

const AUTO_NAME: Record<AutoKind, string> = { tone: 'Automatisch toon', contrast: 'Automatisch contrast', color: 'Automatisch kleur' };

/** Nieuwe niveaus-laag boven de actieve laag, met de waarden die het beeld zelf aangeeft. */
export async function autoLayer(d: DocSession, kind: AutoKind) {
  const st = d.history.current;
  const l = newAdjustLayer(d.nextName(AUTO_NAME[kind]), autoLevels(new Float32Array(0), kind));
  const { parentId, index } = d.activeContext();
  const probe = { ...st, layers: insertLayer(st.layers, parentId, index, l) };
  const adjust = autoLevels((await imageBelow(d, probe, l.id)).data, kind);
  if (d.history.current !== st) throw new Error('De foto is intussen gewijzigd. Probeer het nog eens.');
  return d.addAdjustment(adjust, l.name);
}

/** Dezelfde berekening voor een bestaande niveaus-laag. */
export async function autoExisting(d: DocSession, l: AdjustLayer, kind: AutoKind) {
  const img = await imageBelow(d, d.history.current, l.id);
  if (find(d.state.layers, l.id)) d.setAdjust(l.id, autoLevels(img.data, kind), null);
}

type Match = Extract<Adjustment, { type: 'matchColor' }>;

function patchMatch(d: DocSession, id: string, p: Partial<Match>, merge: boolean) {
  const f = find(d.state.layers, id);
  if (f?.layer.kind !== 'adjust' || f.layer.adjust.type !== 'matchColor') return;
  d.setAdjust(id, { ...f.layer.adjust, ...p }, merge ? 'match:' + id : null);
}

/** Meet de kleuren onder de laag (het doel). */
export async function withTarget(d: DocSession, id: string) {
  patchMatch(d, id, { target: labStats((await imageBelow(d, d.history.current, id)).data, d.state.space) }, true);
}

async function setSource(d: DocSession, id: string, name: string, source: LabStats | null) {
  if (!source) throw new Error('In die foto staat geen beeld om van af te lezen.');
  const target = labStats((await imageBelow(d, d.history.current, id)).data, d.state.space);
  patchMatch(d, id, { sourceName: name, source, target }, false);
}

/** Neemt een andere geopende foto als voorbeeld. */
export async function matchToDoc(d: DocSession, id: string, src: DocSession) {
  const st = src.history.current;
  await src.fx.ensure(st.layers);
  const img = await src.compositor.readSmall(compile(st, { fx: src.fx }), MAX, 'meten');
  await setSource(d, id, src.title, img && labStats(img.data, st.space));
}

/** Neemt een foto van schijf als voorbeeld (die wordt niet geopend of gewijzigd). */
export async function matchToFile(d: DocSession, id: string, path: string) {
  const img = await window.yelu.decodeImage(path, 'srgb');
  const { width: w, height: h } = img.info;
  const src = new Uint16Array(img.pixels);
  const step = Math.max(1, Math.floor(Math.max(w, h) / MAX));
  const out: number[] = [];
  for (let y = step >> 1; y < h; y += step)
    for (let x = step >> 1; x < w; x += step) {
      const i = (y * w + x) * 4;
      out.push(fromHalf(src[i]), fromHalf(src[i + 1]), fromHalf(src[i + 2]), fromHalf(src[i + 3]));
    }
  await setSource(d, id, img.name, labStats(Float32Array.from(out), img.info.space));
}

