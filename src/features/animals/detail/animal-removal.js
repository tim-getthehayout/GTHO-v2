import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { getAll, update, remove } from '../../../data/store.js';
import * as AnimalEntity from '../../../entities/animal.js';
import { animalSheet } from '../state/animals-state.js';

// Child rows that reference animals(id). Postgres refuses the delete whether or
// not the child is active, archived, or finished, so every row counts.
const ANIMAL_CHILD_LINKS = [
  ['animalGroupMemberships', 'animalId'],
  ['animals', 'damId'],
  ['animals', 'sireAnimalId'],
  ['animalBcsScores', 'animalId'],
  ['animalTreatments', 'animalId'],
  ['animalBreedingRecords', 'animalId'],
  ['animalBreedingRecords', 'sireAnimalId'],
  ['animalHeatRecords', 'animalId'],
  ['animalCalvingRecords', 'damId'],
  ['animalCalvingRecords', 'calfId'],
  ['animalCalvingRecords', 'sireAnimalId'],
  ['animalWeightRecords', 'animalId'],
  ['todos', 'animalId'],
  ['animalNotes', 'animalId'],
  ['animalLactationPeriods', 'animalId'],
];

/**
 * Local rows whose foreign key points at this animal. Empty means Delete is safe.
 * @param {string} animalId
 * @returns {Array<{ entity: string, field: string, id: string }>}
 */
export function findAnimalChildRecords(animalId) {
  if (!animalId) return [];
  const rowsByEntity = new Map();
  const hits = [];
  for (const [entity, field] of ANIMAL_CHILD_LINKS) {
    if (!rowsByEntity.has(entity)) rowsByEntity.set(entity, getAll(entity));
    for (const row of rowsByEntity.get(entity)) {
      if (row && row[field] === animalId) hits.push({ entity, field, id: row.id });
    }
  }
  return hits;
}

export function deleteAnimalFromEdit(animalId, statusEl) {
  if (findAnimalChildRecords(animalId).length > 0) {
    clear(statusEl);
    statusEl.appendChild(el('span', {}, [t('animal.cannotDeleteHasRecords')]));
    return;
  }
  if (!confirm(t('animal.confirmDelete'))) return;
  clear(statusEl);
  remove('animals', animalId, 'animals', { rejectOnFk: true });
  animalSheet.close();
}

export function archiveAnimalFromEdit(animalId) {
  if (!confirm(t('cert.archiveAnimalConfirm'))) return;
  update(
    'animals', animalId,
    { archivedAt: new Date().toISOString() },
    AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals',
  );
  animalSheet.close();
}

export function restoreAnimalFromEdit(animalId) {
  update(
    'animals', animalId,
    { archivedAt: null },
    AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals',
  );
  animalSheet.close();
}
