import { el } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { getAll } from '../../../data/store.js';
import { animalDisplayName } from '../animal-label.js';
import { isUnassignedNewborn, openAssignDamSheet } from '../dam-assignment.js';
import { attachClassSpeciesFilter } from '../class-species-filter.js';
import { isAnimalArchived } from '../../cert/certification-helpers.js';
import { animalSheet } from '../state/animals-state.js';

export function buildAnimalDamFields({ existingAnimal, operationId, panel, isEdit, classes, inputs, kind, classFilterSlot }) {
  // Dam (v1 gap fix — OI-0099 Class A wires saveAnimal to read this).
  const allAnimals = getAll('animals');
  const females = allAnimals.filter(a => a.sex === 'female' && a.isBulk !== true && !isAnimalArchived(a));
  if (existingAnimal?.damId && !females.some(a => a.id === existingAnimal.damId)) {
    const currentDam = allAnimals.find(a => a.id === existingAnimal.damId);
    if (currentDam) females.unshift(currentDam);
  }
  inputs.damId = el('select', { 'data-testid': 'edit-animal-dam-select' }, [
    el('option', { value: '' }, ['\u2014 unknown \u2014']),
    ...females.map(a => el('option', { value: a.id, selected: existingAnimal?.damId === a.id }, [animalDisplayName(a)])),
  ]);
  // OI-0132 / SP-14: Birth date shares a row with Dam; hint toggles
  // "optional" (grey) <-> "required" (red) based on Dam selection so the
  // OI-0132 hard-gate rule is visible at form-fill time.
  inputs.birthDate = el('input', {
    type: 'date', value: existingAnimal?.birthDate || '',
    'data-testid': 'edit-animal-birth-date',
  });
  const birthDateHint = el('span', {
    style: { fontSize: '10px', color: 'var(--text2)' },
    'data-testid': 'edit-animal-birth-date-hint',
  }, ['optional']);
  const birthDateLabel = el('label', {}, ['Birth date ', birthDateHint]);
  const updateBirthDateHint = () => {
    if (inputs.damId.value) {
      birthDateHint.textContent = 'required';
      birthDateHint.style.color = 'var(--red, #d33)';
    } else {
      birthDateHint.textContent = 'optional';
      birthDateHint.style.color = 'var(--text2)';
    }
  };
  inputs.damId.addEventListener('change', updateBirthDateHint);
  updateBirthDateHint();
  inputs.classFilter = attachClassSpeciesFilter({
    select: inputs.classId, slot: classFilterSlot, classes, animals: allAnimals, existingAnimal,
    damSelect: inputs.damId, isComposite: () => (existingAnimal ? existingAnimal.isBulk === true : kind.value === 'composite'),
  });
  const damRow = el('div', {
    'data-testid': 'animal-dam-row',
    style: { display: 'flex', gap: '12px', alignItems: 'flex-start' },
  }, [
    el('div', { className: 'field', style: { flex: '1 1 60%' } }, [
      el('label', {}, ['Dam ', el('span', { style: { fontSize: '10px', color: 'var(--text2)' } }, ['mother'])]),
      inputs.damId,
    ]),
    el('div', { className: 'field', style: { flex: '1 1 40%' } }, [
      birthDateLabel,
      inputs.birthDate,
    ]),
  ]);
  panel.appendChild(damRow);

  let damHintEl = null;
  const syncDamHint = () => {
    if (damHintEl) { damHintEl.remove(); damHintEl = null; }
    if (isEdit) return;
    const chosen = classes.find(c => c.id === inputs.classId.value);
    if (!chosen || !['calf', 'lamb', 'kid', 'young'].includes(chosen.role)) return;
    damHintEl = el('p', {
      className: 'form-hint',
      'data-testid': 'animal-dam-unassigned-hint',
    }, [t('animal.damUnassignedHint')]);
    damRow.insertAdjacentElement('afterend', damHintEl);
  };
  inputs.classId.addEventListener('change', syncDamHint);
  syncDamHint();
  if (isEdit && isUnassignedNewborn(existingAnimal, {
    operationId,
    classes,
    calvingRecords: getAll('animalCalvingRecords'),
  })) {
    panel.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-teal btn-sm',
      'data-testid': 'animal-assign-dam',
      onClick: () => openAssignDamSheet(existingAnimal, {
        operationId,
        onSuccess: () => animalSheet?.close(),
      }),
    }, [t('animal.assignToDam')]));
  }

  return { allAnimals, damRow };
}
