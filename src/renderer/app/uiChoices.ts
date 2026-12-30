// Keuzes van de interface die op deze computer bewaard blijven: eenheden en de gereedschapsbalk.
import type { Unit } from '../../core/units';

export interface UiChoices {
  rulerUnit: Unit;
  textUnit: Unit;
  /** gereedschappen die niet in de balk staan */
  hiddenTools: string[];
  /** volgorde van de groepen in de balk; leeg = zoals geleverd */
  toolOrder: string[];
}
const KEY = 'yelu.keuzes';
export const CHOICES: UiChoices = { rulerUnit: 'px', textUnit: 'px', hiddenTools: [], toolOrder: [] };

export function loadChoices(): UiChoices {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...CHOICES, ...v, hiddenTools: Array.isArray(v.hiddenTools) ? v.hiddenTools : [], toolOrder: Array.isArray(v.toolOrder) ? v.toolOrder : [] };
  } catch {
    return { ...CHOICES };
  }
}
export const saveChoices = (v: UiChoices) => localStorage.setItem(KEY, JSON.stringify(v));
