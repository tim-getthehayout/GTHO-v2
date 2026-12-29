import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { Sheet } from '../../../ui/sheet.js';
import { getAll, add, maybeSplitForGroup, runDurableWrite } from '../../../data/store.js';
import { getUnitSystem } from '../../../utils/preferences.js';
import { convert, formatMeasure } from '../../../utils/units.js';
import * as WeightRecordEntity from '../../../entities/animal-weight-record.js';
import { animalDisplayName } from '../animal-label.js';
import { animalHeadCount, latestWeightForAnimal } from '../../../calcs/window-helpers.js';
import { getLocalTodayStr } from '../../../utils/date-utils.js';
import { localFormTimestamp, optionalFormNumber } from '../../../utils/form-values.js';

// ─── Group Weights Sheet ───────────────────────────────────────────────

export function openGroupWeightsSheet({ animals, subtitle }, operationId) {
  const wrapId = 'wt-sheet-wrap';
  if (!document.getElementById(wrapId)) {
    document.body.appendChild(el('div', { className: 'sheet-wrap', id: wrapId, style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => wtSheet?.close() }),
      el('div', { className: 'sheet-panel', id: 'wt-sheet-panel' }),
    ]));
  }
  let wtSheet = new Sheet(wrapId);
  const panel = document.getElementById('wt-sheet-panel');
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));

  const unitSys = getUnitSystem();
  const weightRecords = getAll('animalWeightRecords');
  const sheetAnimals = animals.slice();

  const todayStr = getLocalTodayStr();
  const dateInput = el('input', { type: 'date', value: todayStr });

  panel.appendChild(el('div', { className: 'animals-batch-weights-header' }, [
    el('div', { style: { fontSize: '16px', fontWeight: '600' } }, [t('animal.batchWeightsTitle')]),
    el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'animals-batch-weights-cancel-top',
      onClick: () => wtSheet?.close(),
    }, [t('action.cancel')]),
  ]));
  panel.appendChild(el('div', {
    'data-testid': 'animals-batch-weights-subtitle',
    style: {
      fontSize: '13px',
      color: 'var(--text2)',
      marginBottom: '4px',
      whiteSpace: 'normal',
      overflowWrap: 'break-word',
    },
  }, [subtitle]));
  panel.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Weigh date']), dateInput]));
  panel.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text2)', marginBottom: '10px' } }, [t('manualEntry.groupWeightsHint')]));

  const weightInputs = [];
  for (const a of sheetAnimals) {
    const latestW = latestWeightForAnimal(weightRecords, a.id);
    const heads = a.isBulk ? animalHeadCount(a) : 1;
    const perHeadKg = latestW?.weightKg > 0 && heads > 0 ? latestW.weightKg / heads : null;
    // OI-0278 S3 row 51: one short unit.
    const currentDisplay = perHeadKg ? formatMeasure(perHeadKg, 'weight', { unitSystem: unitSys }) : '—';
    const cls = a.classId ? getAll('animalClasses').find(c => c.id === a.classId) : null;
    const newWtInput = el('input', { type: 'number', 'data-testid': `group-weight-${a.id}`, placeholder: t('manualEntry.groupWeightPlaceholder'), step: 'any', style: { width: '90px', padding: '7px 8px', border: '0.5px solid var(--border2)', borderRadius: 'var(--radius)', fontSize: '14px', background: 'var(--bg)', color: 'var(--text)', fontFamily: 'inherit', textAlign: 'right' } });
    weightInputs.push({ animalId: a.id, heads, input: newWtInput });

    panel.appendChild(el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 0', borderBottom: '0.5px solid var(--border)' } }, [
      el('div', { style: { flex: '1' } }, [
        el('div', { style: { fontSize: '13px', fontWeight: '600' } }, [animalDisplayName(a)]),
        el('div', { style: { fontSize: '11px', color: 'var(--text2)' } }, [`${a.sex} \u00B7 ${cls?.name || ''}${a.isBulk ? ` · ${t('manualEntry.groupWeightComposite', { heads })}` : ''}`]),
      ]),
      el('div', { style: { textAlign: 'right', fontSize: '12px', color: 'var(--text2)', marginRight: '4px' } }, [`Current: ${currentDisplay}`]),
      newWtInput,
    ]));
  }

  const status = el('div', { className: 'auth-error' }); panel.appendChild(status);
  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '8px' } }, [
    el('button', { className: 'btn btn-green', onClick: () => {
      status.textContent = '';
      try {
        const recordedAt = localFormTimestamp(dateInput.value, '12:00');
        const records = weightInputs.filter(wi => wi.input.value.trim() !== '').map(wi => {
          let perHeadKg = optionalFormNumber(wi.input.value);
          if (!(perHeadKg > 0)) throw new Error(t('validation.weightRequired'));
          if (!(wi.heads > 0)) throw new Error(t('animal.bulkHeadCountRequired'));
          if (unitSys === 'imperial') perHeadKg = convert(perHeadKg, 'weight', 'toMetric');
          const record = WeightRecordEntity.create({ operationId, animalId: wi.animalId, weightKg: perHeadKg * wi.heads, recordedAt, source: 'group_update' });
          const result = WeightRecordEntity.validate(record);
          if (!result.valid) throw new Error(result.errors.join('; '));
          return record;
        });
        if (records.length) runDurableWrite(JSON.stringify([operationId, 'group-weights', crypto.randomUUID(), 1]), () => {
          for (const record of records) add('animalWeightRecords', record, WeightRecordEntity.validate, WeightRecordEntity.toSupabaseShape, 'animal_weight_records');
          // Each current group of an animal that received a weight, once, using today.
          const memberships = getAll('animalGroupMemberships');
          const seen = new Set();
          const splitDay = getLocalTodayStr();
          for (const record of records) {
            for (const membership of memberships) {
              if (membership.animalId !== record.animalId || membership.dateLeft || !membership.groupId) continue;
              if (seen.has(membership.groupId)) continue;
              seen.add(membership.groupId);
              maybeSplitForGroup(membership.groupId, splitDay);
            }
          }
          return records[0].id;
        });
        wtSheet.close();
      } catch (error) { status.textContent = error.message; }
    } }, ['Commit all changes']),
    el('button', { className: 'btn btn-outline', onClick: () => wtSheet.close() }, ['Cancel']),
  ]));

  wtSheet.open();
}
