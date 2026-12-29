// Van een tekstopdracht naar een plan: met het lokale taalmodel, of met de ingebouwde woordherkenning als dat er niet is.
import type { DocSession } from '../doc/session';
import { cleanPlan, guardPlan, parsePrompt, plainOrder, PLAN_SCHEMA, type PromptPlan } from '../../core/promptPlan';
import { buildMessages, measure } from '../../core/promptLlm';
import { findFaces } from './ai';
import { rawLayer } from './automation';
import { docPreview } from './crop';

export interface Turn { text: string; plan: PromptPlan }

export async function makePlan(d: DocSession, text: string, earlier: Turn[]): Promise<{ plan: PromptPlan; model: boolean }> {
  // eenvoudige opdrachten die helemaal begrepen zijn: meteen en betrouwbaar, zonder taalmodel
  const plain = parsePrompt(text);
  if (plainOrder(text, plain)) return { plan: plain, model: false };
  if ((await window.yelu.llmState()) !== 'ready') {
    if (plain.stappen.length && !plain.opmerking) plain.opmerking = 'Misschien niet helemaal goed begrepen: kijk het resultaat na. Met het taalmodel lukt dit beter.';
    return { plan: plain, model: false };
  }
  const img = await docPreview(d, 448);
  const faces = await findFaces(d).catch(() => []);
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d')!.putImageData(img, 0, 0);
  const facts = { ...measure(img.data), raw: !!rawLayer(d), portrait: d.state.height > d.state.width, faces: faces.length, selection: !!d.state.selection };
  const plan = guardPlan(text, cleanPlan(await window.yelu.llmAsk(buildMessages(text, facts, earlier, c.toDataURL('image/jpeg', 0.85)), PLAN_SCHEMA)));
  return { plan, model: true };
}
