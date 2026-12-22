// Tekstgereedschap: klikken opent een tekstvak op het canvas; toepassen maakt of wijzigt de tekstlaag.
import { mapLayer, type Layer, type TextInfo } from '../../core/document';
import { RUN_KEYS, nearestOnPath, styleRange } from '../../core/textLayout';
import { runTask, setUi, ui } from '../app/store';
import type { DocSession } from '../doc/session';
import { addTextLayer, lineHeight, updateTextLayer } from '../doc/textOps';

let editDoc: DocSession | null = null;
let busy: Promise<unknown> | null = null;

/** Begint met typen: een nieuwe tekst (layerId null) of een bestaande tekstlaag (die verborgen wordt). */
export function beginTextEdit(d: DocSession, layerId: string | null, info: TextInfo) {
  editDoc = d;
  if (layerId) d.previewLayers = mapLayer(d.state.layers, layerId, (x) => ({ ...x, visible: false }) as Layer);
  setUi({ textEdit: { docId: d.id, layerId, info, sel: [info.content.length, info.content.length] } });
  d.emit();
}

/** Nieuwe tekst op een klikpunt (het punt is de basislijn van de eerste regel, zoals gewoonlijk). */
export function newTextAt(d: DocSession, x: number, y: number, vertical: boolean) {
  const st = ui().textStyle;
  const lh = lineHeight(st);
  const info: TextInfo = { ...st, color: ui().fg, content: '', x, y: vertical ? y : y - ((lh - st.size) / 2 + st.size * 0.8), vertical };
  beginTextEdit(d, null, info);
}

/** Leeg tekstvak met automatische terugloop, `w` documentpixels breed. */
export function newTextBox(d: DocSession, x: number, y: number, w: number) {
  beginTextEdit(d, null, { ...ui().textStyle, color: ui().fg, content: '', x, y, vertical: false, box: Math.max(8, Math.round(w)) });
}

/** Tekst op het actieve pad als er vlakbij geklikt is (`r` documentpixels). */
export function newTextOnPath(d: DocSession, x: number, y: number, r: number): boolean {
  let best: { at: number; dist: number; k: number } | null = null;
  d.activePath?.subpaths.forEach((sp, k) => {
    if (sp.anchors.length < 2) return;
    const n = nearestOnPath(sp, [x, y]);
    if (n.dist <= r && (!best || n.dist < best.dist)) best = { ...n, k };
  });
  const hit = best as { at: number; k: number } | null;
  if (!hit) return false;
  beginTextEdit(d, null, { ...ui().textStyle, color: ui().fg, content: '', x, y, vertical: false, path: { sp: structuredClone(d.activePath!.subpaths[hit.k]), start: hit.at } });
  return true;
}

/** Opmaak op de selectie in het tekstvak; zonder selectie op alle tekst. */
export function styleTextEdit(patch: Partial<TextInfo>) {
  const te = ui().textEdit;
  if (te) setUi({ textEdit: { ...te, info: applyTextPatch(te.info, patch, te.sel) } });
}

export function applyTextPatch(info: TextInfo, patch: Partial<TextInfo>, sel: [number, number] = [0, 0]): TextInfo {
  const isRun = (k: string) => (RUN_KEYS as readonly string[]).includes(k);
  const run = Object.fromEntries(Object.entries(patch).filter(([k]) => isRun(k)));
  const next: TextInfo = { ...info, ...Object.fromEntries(Object.entries(patch).filter(([k]) => !isRun(k))) };
  return Object.keys(run).length ? styleRange(next, sel[0], sel[1], run) : next;
}

export function updateTextEdit(patch: Partial<TextInfo>) {
  const te = ui().textEdit;
  if (te) setUi({ textEdit: { ...te, info: { ...te.info, ...patch } } });
}

function finish() {
  const d = editDoc;
  editDoc = null;
  if (d) {
    d.previewLayers = null;
    d.emit();
  }
}

export function cancelTextEdit() {
  if (!ui().textEdit) return;
  setUi({ textEdit: null });
  finish();
}

/** Tekst toepassen. Wacht tot een vorige toepassing klaar is. */
export async function commitTextEdit(): Promise<void> {
  if (busy) await busy;
  const te = ui().textEdit;
  const d = editDoc;
  if (!te || !d) return;
  setUi({ textEdit: null });
  const job = runTask(
    te.layerId ? 'Tekst bewerken' : 'Tekst toevoegen',
    async () => {
      try {
        if (te.layerId) {
          const f = d.history.current;
          const cur = findText(f.layers, te.layerId);
          if (cur && JSON.stringify(cur) === JSON.stringify(te.info)) return;
          await updateTextLayer(d, te.layerId, te.info);
        } else if (te.info.content.trim()) await addTextLayer(d, te.info);
      } finally {
        finish();
      }
    },
    false,
  );
  busy = job;
  await job;
  busy = null;
}

function findText(ls: Layer[], id: string): TextInfo | null {
  for (const l of ls) {
    if (l.id === id) return l.kind === 'pixel' ? (l.text ?? null) : null;
    if (l.kind === 'group') {
      const r = findText(l.children, id);
      if (r) return r;
    }
  }
  return null;
}
