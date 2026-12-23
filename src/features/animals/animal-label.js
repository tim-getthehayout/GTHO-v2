/** Farmer-facing animal and AI-bull names. Never an internal id. */
import { t } from '../../i18n/i18n.js';

function trimmed(value) {
  return String(value ?? '').trim();
}

/** Tag, then name, then EID, then "Unnamed". */
export function animalDisplayName(animal) {
  if (!animal) return t('animal.unnamed');
  return trimmed(animal.tagNum) || trimmed(animal.name) || trimmed(animal.eid) || t('animal.unnamed');
}

/** AI bull: the name, or "Unnamed". A tag or id is not the label. */
export function aiBullDisplayName(bull) {
  return trimmed(bull?.name) || t('animal.unnamed');
}
