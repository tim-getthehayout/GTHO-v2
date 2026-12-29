import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { isCertificationCaptureReleased } from '../../../data/schema-release.js';
import { getAll } from '../../../data/store.js';
import { getUnitSystem } from '../../../utils/preferences.js';
import { unitLabel } from '../../../utils/units.js';
import { openWeightSheet } from '../../health/weight.js';
import { animalDisplayName } from '../animal-label.js';
import { isAnimalArchived, formatStandardsList } from '../../cert/certification-helpers.js';
import { disqualifiedBadge, archivedBadge } from '../../cert/certification-fields.js';
import { animalSheet } from '../state/animals-state.js';

export function buildAnimalIdentityFields({ existingAnimal, operationId, panel }) {
  panel.appendChild(el('div', { className: 'sheet-handle' }));

  const isEdit = !!existingAnimal;
  const unitSys = getUnitSystem();
  const classes = getAll('animalClasses');
  const groups = getAll('groups').filter(g => !g.archivedAt);
  const memberships = getAll('animalGroupMemberships').filter(m => !m.dateLeft);
  const currentMembership = isEdit ? memberships.find(m => m.animalId === existingAnimal.id) : null;
  const previousGroupId = currentMembership?.groupId || null;

  // Header
  panel.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '4px' } }, [
    el('div', { style: { fontSize: '16px', fontWeight: '600' } }, [isEdit ? 'Edit animal' : 'Add animal']),
    isEdit ? el('div', { style: { fontFamily: 'Menlo,monospace', fontSize: '11px', color: 'var(--text2)', background: 'var(--bg2)', padding: '3px 8px', borderRadius: 'var(--radius)' } }, [animalDisplayName(existingAnimal)]) : null,
  ].filter(Boolean)));

  if (isEdit && isCertificationCaptureReleased()) {
    const badgeRow = [];
    if (existingAnimal.disqualifiedStandards?.length) {
      badgeRow.push(disqualifiedBadge(
        formatStandardsList(existingAnimal.disqualifiedStandards),
        `animal-sheet-disqualified-${existingAnimal.id}`,
      ));
    }
    if (isAnimalArchived(existingAnimal)) {
      badgeRow.push(archivedBadge(`animal-sheet-archived-${existingAnimal.id}`));
    }
    if (badgeRow.length) {
      panel.appendChild(el('div', {
        style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' },
      }, badgeRow));
    }
  }

  const inputs = {};
  const sexState = { value: existingAnimal?.sex || 'female' };
  const kind = { value: existingAnimal?.isBulk ? 'composite' : 'individual' };

  const kindBar = el('div', {
    'data-testid': 'animal-kind-bar',
    style: { display: 'flex', gap: '6px', margin: '8px 0 12px' },
  });
  const kindButtons = {};
  let syncKind = () => {};
  if (!isEdit) {
    for (const opt of [
      { key: 'individual', label: t('animal.kindIndividual') },
      { key: 'composite', label: t('animal.kindComposite') },
    ]) {
      const btn = el('button', {
        type: 'button',
        className: kind.value === opt.key ? 'btn btn-teal btn-xs' : 'btn btn-outline btn-xs',
        'data-testid': `animal-kind-${opt.key}`,
        onClick: () => {
          kind.value = opt.key;
          syncKind();
        },
      }, [opt.label]);
      kindButtons[opt.key] = btn;
      kindBar.appendChild(btn);
    }
    panel.appendChild(kindBar);
  } else if (existingAnimal.isBulk) {
    panel.appendChild(el('div', {
      'data-testid': 'animal-kind-composite-label',
      style: { fontSize: '12px', color: 'var(--text2)', marginBottom: '8px' },
    }, [t('animal.kindComposite')]));
  }

  // Tag + EID — individuals only. Composites are identified by name.
  inputs.tagNum = el('input', { type: 'text', placeholder: 'T-001', value: existingAnimal?.tagNum || '' });
  inputs.eid = el('input', { type: 'text', placeholder: '840-…', value: existingAnimal?.eid || '' });
  const tagRow = el('div', { className: 'two', 'data-testid': 'animal-tag-row' }, [
    el('div', { className: 'field' }, [el('label', {}, ['Ear tag #']), inputs.tagNum]),
    el('div', { className: 'field' }, [el('label', {}, ['EID #']), inputs.eid]),
  ]);
  panel.appendChild(tagRow);

  // Sex + Class
  inputs.sex = el('select', {}, [
    el('option', { value: 'female', selected: sexState.value === 'female' }, ['Female']),
    el('option', { value: 'male', selected: sexState.value === 'male' }, ['Male']),
  ]);
  inputs.sex.addEventListener('change', () => { sexState.value = inputs.sex.value; });

  inputs.classId = el('select', { 'data-testid': 'edit-animal-class-select' }, [
    el('option', { value: '' }, ['— none —']),
    ...classes.map(c => el('option', { value: c.id, selected: existingAnimal?.classId === c.id }, [c.name])),
  ]);
  // #540 Sc1 (R10): the class list is filtered by species once the dam is chosen (attached below).
  const classFilterSlot = el('div', { 'data-testid': 'edit-animal-class-filter' });
  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [el('label', {}, ['Sex']), inputs.sex]),
    el('div', { className: 'field' }, [el('label', {}, ['Class']), inputs.classId, classFilterSlot]),
  ]));

  inputs.compositeName = el('input', {
    type: 'text',
    placeholder: 'Ewe lot, flock…',
    value: existingAnimal?.name || '',
    'data-testid': 'animal-composite-name',
  });
  inputs.bulkHeadCount = el('input', {
    type: 'number',
    min: '1',
    step: '1',
    value: existingAnimal?.isBulk ? String(existingAnimal.bulkHeadCount ?? '') : '',
    'data-testid': 'animal-composite-head-count',
  });
  inputs.totalWeight = el('input', {
    type: 'number',
    min: '0',
    step: '0.1',
    placeholder: unitLabel('weight', unitSys),
    'data-testid': 'animal-composite-per-head-weight',
  });
  const lotTotalEl = el('div', {
    'data-testid': 'animal-composite-lot-total',
    style: { fontSize: '15px', fontWeight: '500' },
  }, ['\u2014']);
  const compositeBlock = el('div', { 'data-testid': 'animal-composite-fields' }, [
    el('div', { className: 'field' }, [el('label', {}, [t('animal.compositeName')]), inputs.compositeName]),
    el('div', { className: 'two' }, [
      el('div', { className: 'field' }, [el('label', {}, [t('animal.bulkHeadCount')]), inputs.bulkHeadCount]),
      el('div', { className: 'field' }, [el('label', {}, [t('animal.weightPerHead')]), inputs.totalWeight]),
    ]),
    el('div', { className: 'field' }, [
      el('label', {}, [t('animal.totalWeight')]),
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } }, [
        lotTotalEl,
        isEdit ? el('button', {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          'data-testid': 'edit-animal-weight-btn',
          onClick: () => {
            animalSheet.close();
            openWeightSheet(existingAnimal, operationId);
          },
        }, ['\u2696 Weight']) : null,
      ].filter(Boolean)),
    ]),
  ]);
  panel.appendChild(compositeBlock);

  // OI-0093: Group picker — v2 pattern (tap-to-select rows, matches Move wizard + group-add).
  // `inputs.groupId.value` is read at save time; mirror the <select> interface so saveAnimal
  // keeps working unchanged.
  const groupSelection = { groupId: previousGroupId || null };
  const groupPicker = el('div', {
    className: 'loc-picker',
    'data-testid': 'animal-group-picker',
    style: { maxHeight: '160px', overflowY: 'auto', border: '0.5px solid var(--border)', borderRadius: 'var(--radius)', padding: '4px' },
  });
  function renderAnimalGroupPicker() {
    clear(groupPicker);
    const noneRow = el('div', {
      className: `loc-picker-item${groupSelection.groupId === null ? ' selected' : ''}`,
      'data-testid': 'animal-group-picker-none',
      onClick: () => { groupSelection.groupId = null; renderAnimalGroupPicker(); },
    }, [el('span', { style: { color: 'var(--text2)', fontStyle: 'italic' } }, ['— none —'])]);
    groupPicker.appendChild(noneRow);
    for (const g of groups) {
      const isSelected = groupSelection.groupId === g.id;
      groupPicker.appendChild(el('div', {
        className: `loc-picker-item${isSelected ? ' selected' : ''}`,
        'data-testid': `animal-group-picker-${g.id}`,
        onClick: () => { groupSelection.groupId = g.id; renderAnimalGroupPicker(); },
      }, [el('span', {}, [g.name])]));
    }
  }
  renderAnimalGroupPicker();
  inputs.groupId = { get value() { return groupSelection.groupId || ''; } };

  function setSyncKind(nextSyncKind) { syncKind = nextSyncKind; }
  function runSyncKind() { syncKind(); }

  return { isEdit, unitSys, classes, previousGroupId, inputs, sexState, kind, kindButtons, tagRow, classFilterSlot, lotTotalEl, compositeBlock, groupPicker, setSyncKind, runSyncKind };
}
