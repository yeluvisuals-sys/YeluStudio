// De tekst waarop de optiebalk en het paneel werken: het open tekstvak, de gekozen tekstlaag, of de opmaak voor nieuwe tekst.
import { activeDoc, runTask, setUi, ui, useUi } from '../app/store';
import { PARA_KEYS, RUN_KEYS, styleAt } from '../../core/textLayout';
import type { TextInfo, TextStyle } from '../../core/document';
import { updateTextLayer } from '../doc/textOps';
import { applyTextPatch, styleTextEdit } from './textTool';

export function useText() {
  const te = useUi((s) => s.textEdit);
  const def = useUi((s) => s.textStyle);
  useUi((s) => s.rev);
  const doc = activeDoc();
  const al = doc?.activeLayer;
  const layer = !te && al && al.kind === 'pixel' && al.text ? al : null;
  const part = !!te && te.sel[1] > te.sel[0];
  const cur: TextStyle & Partial<TextInfo> = te ? { ...te.info, ...styleAt(te.info, part ? te.sel[0] : Math.max(0, te.sel[0] - 1)) } : layer ? layer.text! : { ...def, color: ui().fg };
  const set = (patch: Partial<TextInfo>, label = 'Tekstopmaak') => {
    const keep = Object.fromEntries(Object.entries(patch).filter(([k]) => k !== 'cs' && ([...RUN_KEYS, ...PARA_KEYS] as string[]).includes(k)));
    // één woord opmaken verandert de standaard voor nieuwe tekst niet
    if (Object.keys(keep).length && !part) setUi({ textStyle: { ...ui().textStyle, ...keep } });
    if (patch.color && !part) setUi({ fg: patch.color });
    if (te) styleTextEdit(patch);
    else if (layer && doc) {
      const id = layer.id, info = applyTextPatch(layer.text!, patch);
      void runTask(label, () => updateTextLayer(doc, id, info, label), false);
    }
  };
  return { te, doc, layer, part, cur, set };
}
