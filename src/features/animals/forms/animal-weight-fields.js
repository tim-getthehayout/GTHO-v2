import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { getAll } from '../../../data/store.js';
import { display, convert, unitLabel } from '../../../utils/units.js';
import { openWeightSheet } from '../../health/weight.js';
import { animalHeadCount, latestWeightForAnimal } from '../../../calcs/window-helpers.js';
import { getLocalTodayStr } from '../../../utils/date-utils.js';
import { animalSheet } from '../state/animals-state.js';

export function buildAnimalWeightFields({ existingAnimal, operationId, panel, isEdit, unitSys, inputs, lotTotalEl, groupPicker }) {
  // Weight — OI-0096: read-only current weight + ⚖ Weight button.
  // The editable input was silently dropped by saveAnimal (no reader); removing
  // inputs.currentWeight entirely makes the silent-save regression permanently
  // impossible. Weight changes flow through Quick Weight (which calls
  // maybeSplitForGroup after save, closing the group-side OI-0094 gap).
  const weightRecords = getAll('animalWeightRecords');
  const editWeightToday = getLocalTodayStr();
  const latestW = isEdit ? latestWeightForAnimal(weightRecords, existingAnimal.id, editWeightToday) : null;
  // Mw: class default is not a live weight — indicator when no on-or-before-today record.
  const editMissingWeight = isEdit && !latestW;
  if (existingAnimal?.isBulk && latestW?.weightKg > 0 && animalHeadCount(existingAnimal) > 0) {
    const perKg = latestW.weightKg / animalHeadCount(existingAnimal);
    const shown = unitSys === 'imperial' ? convert(perKg, 'weight', 'toImperial') : perKg;
    inputs.totalWeight.value = String(Math.round(shown * 1000) / 1000);
  }
  function refreshCompositeLotTotal() {
    clear(lotTotalEl);
    const heads = Number(inputs.bulkHeadCount.value);
    const perHead = parseFloat(inputs.totalWeight.value);
    if (!(heads > 0) || !(perHead > 0)) {
      lotTotalEl.appendChild(el('span', {}, ['\u2014']));
      return;
    }
    const perKg = unitSys === 'imperial' ? convert(perHead, 'weight', 'toMetric') : perHead;
    lotTotalEl.appendChild(el('span', {}, [display(perKg * heads, 'weight', unitSys, 0)]));
  }
  inputs.bulkHeadCount.addEventListener('input', refreshCompositeLotTotal);
  inputs.totalWeight.addEventListener('input', refreshCompositeLotTotal);
  refreshCompositeLotTotal();
  inputs.recordedWeight = el('input', {
    type: 'number',
    min: '0',
    step: '0.1',
    placeholder: unitLabel('weight', unitSys),
    'data-testid': 'animal-recorded-weight',
  });
  // Ca/Ce: require a recorded weight on add, and on Edit when none is on file yet (Mw).
  const needsRecordedWeight = !isEdit || editMissingWeight;
  const currentWeightText = latestW?.weightKg
    ? display(latestW.weightKg, 'weight', unitSys, 0)
    : '\u2014';
  // Bulk lots hide Current weight when recorded; still show when Mw so Ib indicator is reachable.
  const weightRow = el('div', { className: 'field', style: { display: (existingAnimal?.isBulk && !editMissingWeight) ? 'none' : '' } }, [
    el('label', {}, [needsRecordedWeight && !existingAnimal?.isBulk ? t('animal.recordedWeight') : 'Current weight']),
    el('div', { style: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' } }, [
      needsRecordedWeight && !existingAnimal?.isBulk
        ? inputs.recordedWeight
        : el('div', {
          'data-testid': 'edit-animal-current-weight',
          style: { fontSize: '15px', fontWeight: '500', color: latestW ? 'var(--text)' : 'var(--text2)' },
        }, [currentWeightText]),
      editMissingWeight
        ? el('span', {
          className: 'badge badge-amber',
          style: { fontSize: '10px' },
          'data-testid': 'edit-animal-missing-weight',
        }, [t('animal.missingWeightIndicator') || 'Missing weight'])
        : null,
      isEdit ? el('button', {
        className: 'btn btn-outline btn-sm',
        'data-testid': 'edit-animal-weight-btn',
        onClick: () => {
          animalSheet.close();
          openWeightSheet(existingAnimal, operationId);
        },
      }, ['\u2696 Weight']) : null,
    ].filter(Boolean)),
  ]);
  panel.appendChild(weightRow);
  panel.appendChild(el('div', { className: 'field' }, [
    el('label', {}, ['Group']),
    groupPicker,
  ]));

  return { weightRecords, weightRow };
}
