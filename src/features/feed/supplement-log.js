/** @file Feed screen supplement and mineral log. Record only. Hidden while schema 77 is held. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { add, getAll, getById, update } from '../../data/store.js';
import { isCertificationRecordsReleased } from '../../data/schema-release.js';
import * as SupplementEntity from '../../entities/supplement-log.js';
import { today } from '../../utils/date-utils.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { ensureSheetDOM, Sheet } from '../../ui/sheet.js';
import { animalDisplayName } from '../animals/animal-label.js';
import { formatFarmDate } from '../reports/report-period.js';
import {
  SUPPLEMENT_KINDS,
  SUPPLEMENT_UNITS,
  getOperationStandards,
  hasAnyStandard,
  isAnimalArchived,
  supplementPerHead,
} from '../cert/certification-helpers.js';
import { alertBanner, archivedBadge, enumSelect } from '../cert/certification-fields.js';
import { renderAttachmentsSection } from '../cert/attachments-section.js';

const KIND_KEYS = {
  energy_supplement: 'cert.kindEnergy',
  alfalfa_meal_pellets: 'cert.kindAlfalfa',
  sprouted_fodder: 'cert.kindSprouted',
  manufactured_feed_cubes_pellets: 'cert.kindManufactured',
  molasses: 'cert.kindMolasses',
  mineral_vitamin: 'cert.kindMineral',
  other: 'cert.kindOther',
};

const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

let showArchivedSupplements = false;
let supplementSheet = null;

function touchButton(testId, label, onClick) {
  return el('button', {
    type: 'button',
    className: 'btn btn-outline btn-sm',
    style: { minHeight: '44px' },
    'data-testid': testId,
    onClick,
  }, [label]);
}

function kindLabel(code) {
  return KIND_KEYS[code] ? t(KIND_KEYS[code]) : '';
}

function supplementRows(operationId) {
  return getAll('supplementLogs')
    .filter((row) => row.operationId === operationId)
    .sort((a, b) => {
      const byDate = String(b.fedOn || '').localeCompare(String(a.fedOn || ''));
      if (byDate) return byDate;
      if (!a.fedTime && b.fedTime) return 1;
      if (a.fedTime && !b.fedTime) return -1;
      return String(b.fedTime || '').localeCompare(String(a.fedTime || ''));
    });
}

function batchLabel(batch) {
  if (!batch) return '';
  const feedType = batch.feedTypeId ? getById('feedTypes', batch.feedTypeId) : null;
  return [batch.batchNumber, batch.name, feedType?.name].filter(Boolean).join(' · ');
}

function closeSupplementSheet() {
  supplementSheet?.close();
}

function openSupplementSheet(operationId, existing, redraw) {
  ensureSheetDOM({
    wrapId: 'supplement-log-sheet-wrap',
    panelId: 'supplement-log-sheet-panel',
    wrapTestId: 'supplement-log-sheet-wrap',
    panelTestId: 'supplement-log-sheet-panel',
    zIndex: 240,
    onBackdropClick: closeSupplementSheet,
  });
  if (!supplementSheet) supplementSheet = new Sheet('supplement-log-sheet-wrap');
  const panel = document.getElementById('supplement-log-sheet-panel');
  if (!panel) return;
  clear(panel);
  const operation = getAll('operations').find((row) => row.id === operationId);
  const zone = operation?.timezone || 'UTC';
  const animals = getAll('animals').filter((row) => row.operationId === operationId && !isAnimalArchived(row));
  const groups = getAll('groups').filter((row) => row.operationId === operationId && row.archivedAt == null);
  const batches = getAll('batches').filter((row) => row.operationId === operationId && !row.archived);

  const date = el('input', {
    type: 'date',
    className: 'auth-input',
    'data-testid': 'supplement-log-date',
    value: existing?.fedOn || today(zone),
  });
  const time = el('input', {
    type: 'time',
    className: 'auth-input',
    'data-testid': 'supplement-log-time',
    value: existing?.fedTime || '',
  });
  const animal = el('select', { className: 'auth-select', 'data-testid': 'supplement-log-animal' }, [
    el('option', { value: '' }, [t('cert.notRecorded')]),
    ...animals.map((row) => el('option', { value: row.id }, [animalDisplayName(row)])),
  ]);
  animal.value = existing?.animalId || '';
  const group = el('select', { className: 'auth-select', 'data-testid': 'supplement-log-group' }, [
    el('option', { value: '' }, [t('cert.notRecorded')]),
    ...groups.map((row) => el('option', { value: row.id }, [row.name || t('animal.unnamed')])),
  ]);
  group.value = existing?.groupId || '';
  const name = el('input', {
    type: 'text',
    className: 'auth-input',
    'data-testid': 'supplement-log-name',
    maxlength: '120',
    value: existing?.supplementName || '',
  });
  const kind = enumSelect({
    testId: 'supplement-log-kind',
    value: existing?.supplementKind || '',
    options: Object.keys(SUPPLEMENT_KINDS).map((code) => [code, kindLabel(code)]),
    blankLabel: t('cert.notRecorded'),
  });
  const amount = el('input', {
    type: 'number',
    className: 'auth-input',
    'data-testid': 'supplement-log-amount',
    step: 'any',
    value: existing?.amount == null ? '' : String(existing.amount),
  });
  const defaultUnit = existing?.unit || (getUnitSystem() === 'metric' ? 'kg' : 'lb');
  const unit = el('select', { className: 'auth-select', 'data-testid': 'supplement-log-unit' }, [
    ...SUPPLEMENT_UNITS.map((code) => el('option', { value: code }, [code])),
  ]);
  unit.value = SUPPLEMENT_UNITS.includes(defaultUnit) ? defaultUnit : 'lb';
  const head = el('input', {
    type: 'number',
    className: 'auth-input',
    'data-testid': 'supplement-log-head',
    step: '1',
    value: existing?.headCount == null ? '' : String(existing.headCount),
  });
  const lotHint = el('p', { className: 'form-hint', 'data-testid': 'supplement-log-lot-hint' });
  const refreshLot = () => {
    clear(lotHint);
    const picked = animals.find((row) => row.id === animal.value);
    if (picked?.isBulk && Number(picked.bulkHeadCount) > 0) {
      lotHint.appendChild(document.createTextNode(t('cert.lotHeadHint', { count: String(picked.bulkHeadCount) })));
    }
  };
  animal.addEventListener('change', refreshLot);
  refreshLot();
  const batch = el('select', { className: 'auth-select', 'data-testid': 'supplement-log-batch' }, [
    el('option', { value: '' }, [t('cert.notRecorded')]),
    ...batches.map((row) => el('option', { value: row.id }, [batchLabel(row) || t('cert.notRecorded')])),
  ]);
  batch.value = existing?.batchId || '';
  const receipt = el('input', {
    type: 'text',
    className: 'auth-input',
    'data-testid': 'supplement-log-receipt',
    maxlength: '120',
    value: existing?.receiptRef || '',
  });
  const notes = el('textarea', {
    className: 'auth-input',
    'data-testid': 'supplement-log-notes',
    maxlength: '500',
  });
  notes.value = existing?.notes || '';
  const errors = el('div');

  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [t('cert.supplementTitle')]));
  panel.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.date')]), date]));
  panel.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.timeOptional')]), time]));
  panel.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.animalOptional')]), animal, lotHint]));
  panel.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.groupOptional')]), group]));
  panel.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.supplementName')]), name]));
  panel.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.kindOptional')]), kind]));
  panel.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.amount')]), amount]));
  panel.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.unit')]), unit]));
  panel.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.headCountOptional')]), head]));
  panel.appendChild(el('div', { className: 'field' }, [
    el('label', { className: 'form-label' }, [t('cert.batchOptional')]),
    batch,
    el('p', { className: 'form-hint' }, [t('cert.batchLinkHint')]),
  ]));
  panel.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.receiptOptional')]), receipt]));
  panel.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.notesOptional')]), notes]));
  panel.appendChild(errors);
  if (existing) {
    const attachments = renderAttachmentsSection({
      operationId,
      subjectType: 'supplement_log',
      subjectId: existing.id,
      saved: true,
    });
    if (attachments) panel.appendChild(attachments);
  } else {
    panel.appendChild(el('p', { className: 'form-hint' }, [t('cert.saveBeforeAttach')]));
  }
  panel.appendChild(touchButton('supplement-log-save', t('action.save'), () => {
    clear(errors);
    const fail = (message) => errors.appendChild(alertBanner('supplement-log-error', message));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.value)) {
      fail(t('cert.dateRequired'));
      return;
    }
    let fedTime = time.value.trim();
    if (fedTime.length > 5) fedTime = fedTime.slice(0, 5);
    if (fedTime && !TIME.test(fedTime)) {
      fail(t('cert.timeInvalid'));
      return;
    }
    if (!animal.value && !group.value) {
      fail(t('cert.chooseTarget'));
      return;
    }
    if (!name.value.trim()) {
      fail(t('cert.nameRequired'));
      return;
    }
    const amountNum = Number(amount.value);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      fail(t('cert.amountInvalid'));
      return;
    }
    let headCount = null;
    if (head.value.trim()) {
      const heads = Number(head.value);
      if (!Number.isInteger(heads) || heads <= 0) {
        fail(t('cert.headCountInvalid'));
        return;
      }
      headCount = heads;
    }
    const record = SupplementEntity.create({
      id: existing?.id,
      operationId,
      fedOn: date.value,
      fedTime: fedTime || null,
      animalId: animal.value || null,
      groupId: group.value || null,
      batchId: batch.value || null,
      supplementName: name.value,
      supplementKind: kind.value || null,
      amount: amountNum,
      unit: unit.value,
      headCount,
      receiptRef: receipt.value,
      notes: notes.value,
      archivedAt: existing?.archivedAt ?? null,
      createdAt: existing?.createdAt,
    });
    const check = SupplementEntity.validate(record);
    if (!check.valid) {
      fail(t('cert.chooseTarget'));
      return;
    }
    if (existing) {
      update('supplementLogs', existing.id, {
        fedOn: record.fedOn,
        fedTime: record.fedTime,
        animalId: record.animalId,
        groupId: record.groupId,
        batchId: record.batchId,
        supplementName: record.supplementName,
        supplementKind: record.supplementKind,
        amount: record.amount,
        unit: record.unit,
        headCount: record.headCount,
        receiptRef: record.receiptRef,
        notes: record.notes,
      }, SupplementEntity.validate, SupplementEntity.toSupabaseShape, 'supplement_logs');
    } else {
      add('supplementLogs', record, SupplementEntity.validate, SupplementEntity.toSupabaseShape, 'supplement_logs');
    }
    closeSupplementSheet();
    redraw();
  }));
  panel.appendChild(touchButton('supplement-log-cancel', t('action.cancel'), closeSupplementSheet));
  supplementSheet.open();
}

function renderList(host, operationId) {
  clear(host);
  const rows = supplementRows(operationId).filter((row) => showArchivedSupplements || row.archivedAt == null);
  if (!rows.length) {
    host.appendChild(el('p', { className: 'form-hint' }, [t('cert.supplementEmpty')]));
    return;
  }
  for (const row of rows) {
    const animal = row.animalId ? getById('animals', row.animalId) : null;
    const group = row.groupId ? getById('groups', row.groupId) : null;
    const batch = row.batchId ? getById('batches', row.batchId) : null;
    const perHead = supplementPerHead(row, animal);
    const archived = row.archivedAt != null;
    const target = [animal ? animalDisplayName(animal) : '', group?.name || ''].filter(Boolean).join(' · ');
    const block = el('div', {
      'data-testid': `supplement-log-row-${row.id}`,
      style: { padding: '8px 0', borderBottom: '0.5px solid var(--border)' },
    }, [
      el('div', { style: { fontWeight: '600' } }, [
        row.supplementName,
        archived ? ' ' : '',
        archived ? archivedBadge(`supplement-log-archived-${row.id}`) : null,
      ]),
      el('div', {}, [
        [formatFarmDate(row.fedOn), row.fedTime, kindLabel(row.supplementKind), `${row.amount} ${row.unit}`, target, batchLabel(batch), row.receiptRef]
          .filter(Boolean)
          .join(' · '),
      ]),
      perHead == null ? null : el('div', { 'data-testid': `supplement-log-per-head-${row.id}` }, [
        t('cert.perHead', { amount: String(Math.round(perHead * 100) / 100), unit: row.unit }),
      ]),
    ]);
    const actions = el('div', { className: 'btn-row' });
    actions.appendChild(touchButton(`supplement-log-edit-${row.id}`, t('action.edit'), () => {
      openSupplementSheet(operationId, row, () => renderList(host, operationId));
    }));
    if (!archived) {
      actions.appendChild(touchButton(`supplement-log-archive-${row.id}`, t('cert.archive'), () => {
        update(
          'supplementLogs',
          row.id,
          { archivedAt: new Date().toISOString() },
          SupplementEntity.validate,
          SupplementEntity.toSupabaseShape,
          'supplement_logs',
        );
        renderList(host, operationId);
      }));
    } else {
      actions.appendChild(touchButton(`supplement-log-restore-${row.id}`, t('cert.restore'), () => {
        update(
          'supplementLogs',
          row.id,
          { archivedAt: null },
          SupplementEntity.validate,
          SupplementEntity.toSupabaseShape,
          'supplement_logs',
        );
        renderList(host, operationId);
      }));
    }
    block.appendChild(actions);
    host.appendChild(block);
  }
}

export function renderSupplementLogSection(operationId) {
  if (!isCertificationRecordsReleased() || !operationId) return null;
  ensureSheetDOM({
    wrapId: 'supplement-log-sheet-wrap',
    panelId: 'supplement-log-sheet-panel',
    wrapTestId: 'supplement-log-sheet-wrap',
    panelTestId: 'supplement-log-sheet-panel',
    zIndex: 240,
    onBackdropClick: closeSupplementSheet,
  });
  const operation = getAll('operations').find((row) => row.id === operationId);
  const list = el('div', { 'data-testid': 'feed-supplement-log-list' });
  const section = el('div', { className: 'section-divider', 'data-testid': 'feed-supplement-log' }, [
    el('h2', { className: 'settings-section-title' }, [t('cert.supplementTitle')]),
    el('p', { className: 'form-hint' }, [t('cert.supplementHelper')]),
    operation && !hasAnyStandard(getOperationStandards(operation))
      ? el('p', { className: 'form-hint', 'data-testid': 'cert-optional-records' }, [t('cert.optionalRecords')])
      : null,
    el('label', {
      className: 'form-label',
      style: { display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' },
    }, [
      el('input', {
        type: 'checkbox',
        'data-testid': 'feed-supplement-log-show-archived',
        checked: showArchivedSupplements,
        onChange: (event) => {
          showArchivedSupplements = !!event.target.checked;
          renderList(list, operationId);
        },
      }),
      t('cert.showArchived'),
    ]),
    touchButton('feed-supplement-log-add', t('cert.logSupplement'), () => {
      openSupplementSheet(operationId, null, () => renderList(list, operationId));
    }),
    list,
  ]);
  renderList(list, operationId);
  return section;
}
