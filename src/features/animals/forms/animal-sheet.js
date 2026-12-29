import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { Sheet } from '../../../ui/sheet.js';
import { isCertificationCaptureReleased } from '../../../data/schema-release.js';
import { getAll } from '../../../data/store.js';
import { getUnitSystem } from '../../../utils/preferences.js';
import { display, convert, unitLabel } from '../../../utils/units.js';
import { openWeightSheet } from '../../health/weight.js';
import { openHeatSheet } from '../../health/heat.js';
import { openCalvingSheet } from '../../health/calving.js';
import { renderDryOffButton, renderLotLactationChip, renderLambingButton, renderLotWeanButton } from '../lactation-ui.js';
import { openCullSheet, buildCulledBanner } from '../cull-sheet.js';
import { animalDisplayName } from '../animal-label.js';
import { isUnassignedNewborn, openAssignDamSheet } from '../dam-assignment.js';
import { attachClassSpeciesFilter } from '../class-species-filter.js';
import { animalHeadCount, latestWeightForAnimal } from '../../../calcs/window-helpers.js';
import { getLocalTodayStr } from '../../../utils/date-utils.js';
import { isCertificationRecordsReleased, isUnweanedAdgReleased } from '../../../data/schema-release.js';
import { isAnimalArchived, formatStandardsList } from '../../cert/certification-helpers.js';
import { renderAttachmentsSection } from '../../cert/attachments-section.js';
import { disqualifiedBadge, archivedBadge, shapeBadge } from '../../cert/certification-fields.js';
import { mountAnimalCertSection, mountTreatmentHistory } from '../cert-capture.js';
import { animalSheet, setAnimalSheet } from '../state/animals-state.js';
import { deleteAnimalFromEdit, archiveAnimalFromEdit, restoreAnimalFromEdit } from '../detail/animal-removal.js';
import { openAddAiBullSubDialog } from '../managers/ai-sires-manager.js';
import { saveAnimal } from './save-animal.js';

// ─── Animal Sheet (Add/Edit) ────────────────────────────────────────────

function ensureAnimalSheetDOM() {
  if (document.getElementById('ae-sheet-wrap')) return;
  document.body.appendChild(el('div', { className: 'sheet-wrap', id: 'ae-sheet-wrap', style: { zIndex: '210' } }, [
    el('div', { className: 'sheet-backdrop', onClick: () => animalSheet?.close() }),
    el('div', { className: 'sheet-panel', id: 'ae-sheet-panel', style: { maxHeight: 'min(92dvh, 92vh)', overflowY: 'auto' } }),
  ]));
}

export function openAnimalSheet(existingAnimal, operationId, farmId) {
  ensureAnimalSheetDOM();
  if (!animalSheet) setAnimalSheet(new Sheet('ae-sheet-wrap'));
  const panel = document.getElementById('ae-sheet-panel');
  if (!panel) return;
  clear(panel);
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

  // Sire picker (OI-0099 Class B B1: three modes — Animal in herd / AI bull / None,
  // with an inline Add AI bull sub-dialog). Replaces the legacy freeform `sireTag`
  // input which had no matching entity field and was silently dropped on save.
  //
  // Mutual exclusivity: only one of sireAnimalId / sireAiBullId is populated at a
  // time; the mode controls which FK is written. "None" writes both to null.
  //
  // Semantic note: ai_bulls will effectively hold historical/external non-AI bulls
  // that farmers add inline. The table name is a v1-era artifact; renaming/
  // splitting is a future OI (deferred per OI-0099 spec).
  const sireSelection = {
    mode: existingAnimal?.sireAnimalId ? 'animal'
      : existingAnimal?.sireAiBullId ? 'aiBull'
        : 'none',
    sireAnimalId: existingAnimal?.sireAnimalId || null,
    sireAiBullId: existingAnimal?.sireAiBullId || null,
  };

  const sireModeBar = el('div', {
    'data-testid': 'sire-mode-bar',
    style: { display: 'flex', gap: '4px', marginBottom: '6px' },
  });
  const sireListContainer = el('div', {
    'data-testid': 'sire-list-container',
    style: { maxHeight: '160px', overflowY: 'auto', border: '0.5px solid var(--border)', borderRadius: 'var(--radius)', padding: '4px' },
  });
  const sireSummary = el('div', {
    'data-testid': 'sire-summary',
    style: { fontSize: '11px', color: 'var(--text2)', marginTop: '4px' },
  });

  function listedSires() {
    const list = allAnimals.filter(a => a.sex === 'male' && a.active !== false && a.isBulk !== true && !isAnimalArchived(a));
    if (sireSelection.sireAnimalId && !list.some(a => a.id === sireSelection.sireAnimalId)) {
      const extra = allAnimals.find(a => a.id === sireSelection.sireAnimalId);
      if (extra && extra.sex === 'male' && extra.isBulk !== true) list.push(extra);
    }
    return list;
  }
  function labelForAnimal(a) {
    const tag = a.tagNum ? String(a.tagNum) : '';
    const name = a.name ? String(a.name) : '';
    const label = (tag && name) ? `${tag} \u2014 ${name}` : (tag || name || a.eid || t('animal.unnamed'));
    return a.active === false ? t('health.calvingSireInactive', { name: label }) : label;
  }
  function labelForBull(b) {
    const name = b.name || t('animal.unnamed');
    const tag = b.tag ? ` \u00B7 ${b.tag}` : '';
    const breed = b.breed ? `  [${b.breed}]` : '';
    return `${name}${tag}${breed}`;
  }
  function updateSireSummary() {
    clear(sireSummary);
    if (sireSelection.mode === 'animal' && sireSelection.sireAnimalId) {
      const a = allAnimals.find(x => x.id === sireSelection.sireAnimalId);
      sireSummary.appendChild(el('span', {}, [`Selected: ${a ? labelForAnimal(a) : '(missing)'}`]));
    } else if (sireSelection.mode === 'aiBull' && sireSelection.sireAiBullId) {
      const bulls = getAll('aiBulls');
      const b = bulls.find(x => x.id === sireSelection.sireAiBullId);
      sireSummary.appendChild(el('span', {}, [`Selected: ${b ? labelForBull(b) : '(missing)'}`]));
    } else if (sireSelection.mode === 'none') {
      sireSummary.appendChild(el('span', { style: { fontStyle: 'italic' } }, ['No sire set']));
    } else {
      sireSummary.appendChild(el('span', { style: { fontStyle: 'italic' } }, ['Select a sire below']));
    }
  }

  function renderSirePicker() {
    clear(sireModeBar);
    const modes = [
      { key: 'animal', label: 'Animal in herd' },
      { key: 'aiBull', label: 'AI bull' },
      { key: 'none', label: 'None' },
    ];
    for (const m of modes) {
      const active = sireSelection.mode === m.key;
      sireModeBar.appendChild(el('button', {
        type: 'button',
        className: active ? 'btn btn-teal btn-xs' : 'btn btn-outline btn-xs',
        'data-testid': `sire-mode-${m.key}`,
        onClick: () => {
          // OI-0099: mutual exclusivity — switching mode clears the other FK.
          sireSelection.mode = m.key;
          if (m.key === 'animal') sireSelection.sireAiBullId = null;
          if (m.key === 'aiBull') sireSelection.sireAnimalId = null;
          if (m.key === 'none') {
            sireSelection.sireAnimalId = null;
            sireSelection.sireAiBullId = null;
          }
          renderSirePicker();
        },
      }, [m.label]));
    }

    clear(sireListContainer);
    if (sireSelection.mode === 'animal') {
      const males = listedSires();
      if (!males.length) {
        sireListContainer.appendChild(el('div', {
          style: { fontSize: '12px', color: 'var(--text2)', fontStyle: 'italic', padding: '6px' },
        }, ['No male animals in this operation yet.']));
      } else {
        for (const a of males) {
          const isSel = sireSelection.sireAnimalId === a.id;
          sireListContainer.appendChild(el('div', {
            className: `loc-picker-item${isSel ? ' selected' : ''}`,
            'data-testid': `sire-animal-${a.id}`,
            onClick: () => {
              sireSelection.sireAnimalId = a.id;
              sireSelection.sireAiBullId = null;
              renderSirePicker();
            },
          }, [el('span', {}, [labelForAnimal(a)])]));
        }
      }
    } else if (sireSelection.mode === 'aiBull') {
      // Inline "+ Add AI bull" action at the top of the list.
      sireListContainer.appendChild(el('div', {
        className: 'loc-picker-item',
        'data-testid': 'sire-add-ai-bull',
        style: { color: 'var(--teal)', fontWeight: '500' },
        onClick: () => openAddAiBullSubDialog(operationId, (newBullId) => {
          sireSelection.sireAiBullId = newBullId;
          sireSelection.sireAnimalId = null;
          renderSirePicker();
        }),
      }, [el('span', {}, ['+ Add AI bull'])]));

      const bulls = getAll('aiBulls').filter(b => b.operationId === operationId && !b.archived);
      if (!bulls.length) {
        sireListContainer.appendChild(el('div', {
          style: { fontSize: '12px', color: 'var(--text2)', fontStyle: 'italic', padding: '6px' },
        }, ['No AI bulls on file. Use + Add AI bull above.']));
      } else {
        for (const b of bulls) {
          const isSel = sireSelection.sireAiBullId === b.id;
          sireListContainer.appendChild(el('div', {
            className: `loc-picker-item${isSel ? ' selected' : ''}`,
            'data-testid': `sire-ai-bull-${b.id}`,
            onClick: () => {
              sireSelection.sireAiBullId = b.id;
              sireSelection.sireAnimalId = null;
              renderSirePicker();
            },
          }, [el('span', {}, [labelForBull(b)])]));
        }
      }
    } else {
      sireListContainer.appendChild(el('div', {
        style: { fontSize: '12px', color: 'var(--text2)', fontStyle: 'italic', padding: '6px' },
      }, ['No sire will be saved on this animal.']));
    }

    updateSireSummary();
  }
  renderSirePicker();

  // Shim the picker output to the `inputs.*` accessor pattern saveAnimal reads.
  inputs.sireAnimalId = { get value() { return sireSelection.mode === 'animal' ? (sireSelection.sireAnimalId || '') : ''; } };
  inputs.sireAiBullId = { get value() { return sireSelection.mode === 'aiBull' ? (sireSelection.sireAiBullId || '') : ''; } };

  const sireRow = el('div', { className: 'field', 'data-testid': 'sire-picker' }, [
    el('label', {}, ['Sire']),
    sireModeBar,
    sireListContainer,
    sireSummary,
  ]);
  panel.appendChild(sireRow);

  // Notes
  inputs.notes = el('input', { type: 'text', value: existingAnimal?.notes || '' });
  panel.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Notes']), inputs.notes]));
  const certSlot = el('div', { 'data-testid': 'animal-cert-slot' });
  panel.appendChild(certSlot);
  inputs.certReady = mountAnimalCertSection(certSlot, { existingAnimal, operationId, inputs });
  if (isEdit && isCertificationRecordsReleased()) {
    const animalAttachments = renderAttachmentsSection({
      operationId,
      subjectType: 'animal',
      subjectId: existingAnimal.id,
      saved: true,
    });
    if (animalAttachments) panel.appendChild(animalAttachments);
  }

  // OI-0132 / SP-14: Birth date now lives in the Dam+Birth-date shared row
  // above. `inputs.birthDate` was created there; `inputs.name` is still stubbed
  // here because the Name field was dropped in a prior UI pass.
  inputs.name = { value: existingAnimal?.name || '' };

  // ── Weaning toggle (v1 gap fix) ──
  // OI-0099 Class A: wired into saveAnimal. Plus weanedDate field (locked behavior):
  //   off → weaned=false, weanedDate=null, date field disabled
  //   off → on flip → weaned=true, weanedDate defaults to today, date field enabled + editable
  //   farmer edits date while on → weanedDate takes the edited value (back-date support)
  //   on → off flip → weaned=false, weanedDate=null, date field disabled again
  if (isEdit && !existingAnimal.isBulk) {
    panel.appendChild(el('div', { className: 'div' }));
    const weanedCheck = el('input', { type: 'checkbox', style: { width: '18px', height: '18px', accentColor: 'var(--teal)', flexShrink: '0' } });
    if (existingAnimal.weaned) weanedCheck.checked = true;
    const todayStr = getLocalTodayStr();
    const weanedDateInput = el('input', {
      type: 'date',
      value: existingAnimal.weanedDate || '',
      'data-testid': 'edit-animal-weaned-date',
    });
    weanedDateInput.disabled = !weanedCheck.checked;
    weanedCheck.addEventListener('change', () => {
      if (weanedCheck.checked) {
        // Flip on — default to today if no prior date
        if (!weanedDateInput.value) weanedDateInput.value = todayStr;
        weanedDateInput.disabled = false;
      } else {
        // Flip off — clear
        weanedDateInput.value = '';
        weanedDateInput.disabled = true;
      }
    });
    panel.appendChild(el('label', { style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 0', cursor: 'pointer' } }, [
      weanedCheck,
      el('div', {}, [
        el('div', { style: { fontSize: '14px', fontWeight: '500' } }, ['Weaned']),
        el('div', { style: { fontSize: '11px', color: 'var(--text2)' } }, ['Uncheck to mark as unweaned and track in the Weaning report']),
      ]),
    ]));
    panel.appendChild(el('div', { className: 'field' }, [
      el('label', {}, ['Weaned date ', el('span', { style: { fontSize: '10px', color: 'var(--text2)' } }, ['editable to back-date'])]),
      weanedDateInput,
    ]));
    inputs.weaned = weanedCheck;
    inputs.weanedDate = weanedDateInput;

    // ── Calving history (females only, v1 gap fix) ──
    if (existingAnimal.sex === 'female') {
      panel.appendChild(el('div', { className: 'div' }));
      const calvingRecords = getAll('animalCalvingRecords').filter(r => r.damId === existingAnimal.id);
      panel.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' } }, [
        el('div', { className: 'sec', style: { margin: '0' } }, ['Calving history']),
        el('button', { className: 'btn btn-teal btn-xs', onClick: () => { animalSheet.close(); openCalvingSheet(existingAnimal, operationId); } }, ['+ Record calving']),
        renderDryOffButton(existingAnimal),
        renderLotLactationChip(existingAnimal),
        renderLambingButton(existingAnimal),
        renderLotWeanButton(existingAnimal),
      ].filter(Boolean)));
      if (calvingRecords.length) {
        for (const cr of calvingRecords.sort((a, b) => (b.calvedAt || '').localeCompare(a.calvedAt || ''))) {
          const calf = cr.calfId ? allAnimals.find(a => a.id === cr.calfId) : null;
          panel.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text2)', padding: '4px 0', borderBottom: '0.5px solid var(--border)' } }, [
            `${cr.calvedAt?.slice(0, 10) || '?'} \u00B7 ${cr.stillbirth ? 'Stillbirth' : (calf?.tagNum || calf?.name || 'Calf')} ${calf?.sex || ''}`,
          ]));
        }
      } else {
        panel.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, ['No calving records']));
      }

      // Confirmed bred toggle
      panel.appendChild(el('div', { className: 'div' }));
      const bredCheck = el('input', { type: 'checkbox', style: { width: '18px', height: '18px', accentColor: 'var(--teal)', flexShrink: '0' } });
      if (existingAnimal.confirmedBred) bredCheck.checked = true;
      panel.appendChild(el('label', { style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 0', cursor: 'pointer' } }, [
        bredCheck,
        el('div', {}, [
          el('div', { style: { fontSize: '14px', fontWeight: '500' } }, ['Confirmed bred']),
          el('div', { style: { fontSize: '11px', color: 'var(--text2)' } }, ['Pregnancy check / palpation confirmed']),
        ]),
      ]));
      inputs.confirmedBred = bredCheck;

      // OI-0232 (#387, Tim-locked Nov 18): confirmed-bred date sits under the
      // box and shows only while it is ticked (DB check: confirmed_bred OR
      // confirmed_bred_date IS NULL). Fresh tick → today; back-dating allowed;
      // untick → null. A legacy tick with no date shows empty and may save blank.
      const bredTodayStr = getLocalTodayStr();
      const bredDateInput = el('input', {
        type: 'date',
        value: existingAnimal.confirmedBred ? (existingAnimal.confirmedBredDate || '') : '',
        max: bredTodayStr,
        'data-testid': 'edit-animal-confirmed-bred-date',
      });
      if (existingAnimal.birthDate) bredDateInput.min = existingAnimal.birthDate;
      // Gets the auth-error look only while it holds an error, so the sheet's
      // first .auth-error stays the save status line.
      const bredDateError = el('div', {
        'data-testid': 'edit-animal-confirmed-bred-date-error',
      });
      const bredDateField = el('div', {
        className: 'field',
        'data-testid': 'edit-animal-confirmed-bred-date-field',
      }, [
        el('label', {}, [t('animal.confirmedBredDateLabel'), ' ',
          el('span', { style: { fontSize: '10px', color: 'var(--text2)' } }, [t('animal.confirmedBredDateHint')])]),
        bredDateInput,
        bredDateError,
      ]);
      bredDateField.hidden = !bredCheck.checked;
      bredCheck.addEventListener('change', () => {
        clear(bredDateError);
        if (bredCheck.checked) {
          if (!bredDateInput.value) bredDateInput.value = bredTodayStr;
          bredDateField.hidden = false;
        } else {
          bredDateInput.value = '';
          bredDateField.hidden = true;
        }
      });
      panel.appendChild(bredDateField);
      inputs.confirmedBredDate = bredDateInput;
      inputs.confirmedBredDateError = bredDateError;

      // Heat history
      panel.appendChild(el('div', { className: 'div' }));
      const heatRecords = getAll('animalHeatRecords').filter(r => r.animalId === existingAnimal.id);
      panel.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' } }, [
        el('div', { className: 'sec', style: { margin: '0' } }, ['Heat history']),
        el('button', { className: 'btn btn-teal btn-xs', onClick: () => { animalSheet.close(); openHeatSheet(existingAnimal, operationId); } }, ['+ Record heat']),
      ]));
      if (heatRecords.length) {
        for (const hr of heatRecords.sort((a, b) => (b.observedAt || '').localeCompare(a.observedAt || '')).slice(0, 5)) {
          panel.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text2)', padding: '4px 0', borderBottom: '0.5px solid var(--border)' } }, [
            `${hr.observedAt?.slice(0, 10) || '?'}${hr.notes ? ' \u00B7 ' + hr.notes : ''}`,
          ]));
        }
      } else {
        panel.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, ['No heat records']));
      }
    }

    // ── Weight history ──
    panel.appendChild(el('div', { className: 'div' }));
    panel.appendChild(el('div', { className: 'sec', style: { marginBottom: '6px' } }, ['Weight history']));
    const animalWeights = weightRecords.filter(w => w.animalId === existingAnimal.id).sort((a, b) => (b.recordedAt || b.date || '').localeCompare(a.recordedAt || a.date || ''));
    if (animalWeights.length) {
      const wHistEl = el('div', { style: { fontSize: '12px', color: 'var(--text2)', maxHeight: '120px', overflowY: 'auto' } });
      for (const w of animalWeights) {
        const when = (w.recordedAt || w.date || '').slice(0, 10) || '?';
        const whenCell = el('span', {}, [when]);
        if (isUnweanedAdgReleased() && w.source === 'adg_estimate') {
          whenCell.appendChild(document.createTextNode(' '));
          whenCell.appendChild(shapeBadge(`adg-weight-badge-${w.id}`, '\u2248', t('adg.badge')));
        }
        wHistEl.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '0.5px solid var(--border)' } }, [
          whenCell,
          el('span', { style: { fontWeight: '500' } }, [`${display(w.weightKg, 'weight', unitSys, 0)}${w.notes ? ' \u00B7 ' + w.notes : ''}`]),
        ]));
      }
      panel.appendChild(wHistEl);
    } else {
      panel.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, ['No weight records']));
    }

    // ── Treatment history ──
    panel.appendChild(el('div', { className: 'div' }));
    panel.appendChild(el('div', { className: 'sec', style: { marginBottom: '6px' } }, ['Treatment history']));
    mountTreatmentHistory(panel, existingAnimal);

  }

  // ── Cull section (individuals and composites) ──
  if (isEdit) {
    panel.appendChild(el('div', { style: { marginTop: '10px' } }));
    if (existingAnimal.active === false) {
      panel.appendChild(buildCulledBanner(existingAnimal, () => animalSheet.close()));
    } else {
      panel.appendChild(el('button', {
        className: 'btn btn-sm',
        style: { width: 'auto', background: 'var(--amber)', color: 'white' },
        'data-testid': 'open-cull-sheet',
        onClick: () => openCullSheet(existingAnimal, operationId, () => animalSheet.close()),
      }, [t('animal.cullAnimal')]));
    }
  }

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'animal-edit-status' });
  panel.appendChild(statusEl);

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '10px' } }, [
    el('button', { className: 'btn btn-green', onClick: () => saveAnimal(existingAnimal, sexState, inputs, operationId, farmId, previousGroupId, statusEl) }, ['Save']),
    isEdit && isCertificationCaptureReleased()
      ? (isAnimalArchived(existingAnimal)
        ? el('button', {
          className: 'btn btn-outline',
          style: { width: 'auto', padding: '12px 16px' },
          'data-testid': `animal-restore-${existingAnimal.id}`,
          onClick: () => restoreAnimalFromEdit(existingAnimal.id),
        }, [t('cert.restore')])
        : el('button', {
          className: 'btn btn-outline',
          style: { width: 'auto', padding: '12px 16px' },
          'data-testid': `animal-archive-${existingAnimal.id}`,
          onClick: () => archiveAnimalFromEdit(existingAnimal.id),
        }, [t('cert.archive')]))
      : (isEdit ? el('button', {
        className: 'btn btn-red',
        style: { width: 'auto', padding: '12px 16px' },
        'data-testid': 'animal-delete-btn',
        onClick: () => deleteAnimalFromEdit(existingAnimal.id, statusEl),
      }, ['Delete']) : null),
    el('button', { className: 'btn btn-outline', onClick: () => animalSheet.close() }, ['Cancel']),
  ].filter(Boolean)));

  inputs.kind = kind;
  syncKind = () => {
    const composite = kind.value === 'composite';
    tagRow.style.display = composite ? 'none' : '';
    compositeBlock.style.display = composite ? '' : 'none';
    damRow.style.display = composite ? 'none' : 'flex';
    sireRow.style.display = composite ? 'none' : '';
    if (!isEdit) weightRow.style.display = composite ? 'none' : '';
    for (const [key, btn] of Object.entries(kindButtons)) {
      btn.className = kind.value === key ? 'btn btn-teal btn-xs' : 'btn btn-outline btn-xs';
    }
  };
  syncKind();

  animalSheet.open();
}

// OI-0093: openAnimalMoveSheet removed along with the bulk action bar. Per-animal
// group changes now flow through Edit Animal → group picker. Group-level moves
// use the Move wizard (Events screen).
