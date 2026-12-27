/** @file Settings card for declared grazing seasons. Hidden while schema 77 is held. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { add, getAll, update } from '../../data/store.js';
import { isCertificationRecordsReleased } from '../../data/schema-release.js';
import * as GrazingEntity from '../../entities/grazing-season.js';
import { today } from '../../utils/date-utils.js';
import { formatFarmDate, readReportFarm } from '../reports/report-period.js';
import { getCurrentUserRole } from './member-management.js';
import {
  getOperationStandards, grazingSeasonOverlaps, hasAnyStandard, hasStandard, inclusiveDays,
} from '../cert/certification-helpers.js';
import { alertBanner, archivedBadge, warningBanner } from '../cert/certification-fields.js';
import {
  declaredSeasonDays,
  declaredSeasonRanges,
  declaredSeasonYears,
  seasonEvaluationWindow,
  seasonLengthStatus,
} from '../../calcs/certification-thresholds.js';
import { calloutBadge } from '../reports/cert-callouts.js';
import { renderAttachmentsSection } from '../cert/attachments-section.js';

let showArchivedSeasons = false;
let seasonEditor = null;

function touchButton(testId, label, onClick) {
  return el('button', {
    type: 'button',
    className: 'btn btn-outline btn-sm',
    style: { minHeight: '44px' },
    'data-testid': testId,
    onClick,
  }, [label]);
}

function optionalHint(operation) {
  if (hasAnyStandard(getOperationStandards(operation))) return null;
  return el('p', { className: 'form-hint', 'data-testid': 'cert-optional-records' }, [t('cert.optionalRecords')]);
}

function field(label, control) {
  return el('div', { className: 'field' }, [
    el('label', { className: 'form-label' }, [label]),
    control,
  ]);
}

export function renderOperationDocumentsCard(operationId) {
  if (!isCertificationRecordsReleased()) return null;
  const operation = getAll('operations').find((row) => row.id === operationId);
  if (!operation) return null;
  const attachments = renderAttachmentsSection({
    operationId,
    subjectType: 'operation',
    subjectId: operationId,
    saved: true,
  });
  return el('div', { className: 'card settings-card', 'data-testid': 'settings-operation-documents' }, [
    el('h3', { className: 'settings-section-title' }, [t('cert.operationDocumentsTitle')]),
    optionalHint(operation),
    attachments,
  ]);
}

function paint(section, operationId, role) {
  clear(section);
  const operation = getAll('operations').find((row) => row.id === operationId);
  const admin = role === 'owner' || role === 'admin';
  section.appendChild(el('h3', { className: 'settings-section-title' }, [t('cert.grazingSeasonsTitle')]));
  section.appendChild(el('p', { className: 'form-hint' }, [t('cert.grazingSeasonsHelper')]));
  const hint = optionalHint(operation);
  if (hint) section.appendChild(hint);
  if (!admin) {
    section.appendChild(el('p', {
      className: 'form-hint',
      'data-testid': 'settings-grazing-seasons-readonly-note',
    }, [t('cert.grazingReadonly')]));
  }

  const rows = getAll('grazingSeasons')
    .filter((row) => row.operationId === operationId)
    .sort((a, b) => (b.seasonYear - a.seasonYear) || String(a.startDate).localeCompare(String(b.startDate)));
  const overlaps = grazingSeasonOverlaps(rows);
  if (overlaps.size > 0) {
    section.appendChild(warningBanner('grazing-season-overlap-warning', t('cert.overlapWarning')));
  }

  if (admin) {
    section.appendChild(el('label', {
      className: 'form-label',
      style: { display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' },
    }, [
      el('input', {
        type: 'checkbox',
        'data-testid': 'settings-grazing-seasons-show-archived',
        checked: showArchivedSeasons,
        onChange: (event) => {
          showArchivedSeasons = !!event.target.checked;
          paint(section, operationId, role);
        },
      }),
      t('cert.showArchived'),
    ]));
    section.appendChild(touchButton('settings-grazing-season-add', t('cert.addGrazingSeason'), () => {
      seasonEditor = { id: null };
      paint(section, operationId, role);
    }));
  }

  if (admin && seasonEditor && seasonEditor.id == null) {
    section.appendChild(seasonForm(section, operation, null, role));
  }

  const visible = rows.filter((row) => admin && showArchivedSeasons ? true : row.archivedAt == null);
  for (const row of visible) {
    if (admin && seasonEditor && seasonEditor.id === row.id) {
      section.appendChild(seasonForm(section, operation, row, role));
      continue;
    }
    section.appendChild(seasonRow(section, operationId, row, admin, role));
  }
  appendLengthSummary(section, operation);
}

function appendLengthSummary(section, operation) {
  if (!operation) return;
  const standards = getOperationStandards(operation);
  if (!hasStandard(standards, 'nop') && !hasStandard(standards, 'opt')) return;
  const seasons = getAll('grazingSeasons') || [];
  const years = declaredSeasonYears(seasons, operation.id);
  if (!years.length) return;
  const todayYmd = readReportFarm().today;
  const box = el('div', { 'data-testid': 'settings-grazing-seasons-length-summary' });
  const dayStandards = ['nop', 'opt'].filter((code) => hasStandard(standards, code));
  for (const year of years) {
    const ranges = declaredSeasonRanges(seasons, operation.id, year);
    const days = declaredSeasonDays(ranges);
    const state = ranges.length ? seasonEvaluationWindow(ranges, todayYmd).state : 'not_configured';
    const line = el('div', { className: 'cert-callout-row' });
    line.appendChild(el('span', {}, [t('cert.callouts.settingsLength', { year: String(year), days: String(days ?? 0) })]));
    for (const code of dayStandards) {
      line.appendChild(calloutBadge(
        `settings-grazing-season-length-${year}-${code}`,
        seasonLengthStatus(code, days, state),
      ));
    }
    box.appendChild(line);
  }
  section.appendChild(box);
}

function seasonRow(section, operationId, row, admin, role) {
  const days = inclusiveDays(row.startDate, row.endDate);
  const archived = row.archivedAt != null;
  const block = el('div', {
    'data-testid': `grazing-season-row-${row.id}`,
    style: { padding: '8px 0', borderBottom: '0.5px solid var(--border)' },
  }, [
    el('div', { style: { fontWeight: '600' } }, [
      String(row.seasonYear),
      archived ? ' ' : '',
      archived ? archivedBadge(`grazing-season-archived-${row.id}`) : null,
    ]),
    el('div', {}, [
      `${formatFarmDate(row.startDate)} – ${formatFarmDate(row.endDate)}`,
    ]),
    el('div', { 'data-testid': `grazing-season-days-${row.id}` }, [
      days == null ? '' : t('cert.daysCount', { count: String(days) }),
    ]),
    row.notes ? el('div', { className: 'form-hint' }, [row.notes]) : null,
  ]);
  if (admin) {
    const actions = el('div', { className: 'btn-row' });
    actions.appendChild(touchButton(`grazing-season-edit-${row.id}`, t('action.edit'), () => {
      seasonEditor = { id: row.id };
      paint(section, operationId, role);
    }));
    if (!archived) {
      actions.appendChild(touchButton(`grazing-season-archive-${row.id}`, t('cert.archive'), () => {
        update(
          'grazingSeasons',
          row.id,
          { archivedAt: new Date().toISOString() },
          GrazingEntity.validate,
          GrazingEntity.toSupabaseShape,
          'grazing_seasons',
        );
        paint(section, operationId, role);
      }));
    } else {
      actions.appendChild(touchButton(`grazing-season-restore-${row.id}`, t('cert.restore'), () => {
        update(
          'grazingSeasons',
          row.id,
          { archivedAt: null },
          GrazingEntity.validate,
          GrazingEntity.toSupabaseShape,
          'grazing_seasons',
        );
        paint(section, operationId, role);
      }));
    }
    block.appendChild(actions);
  }
  const attachments = renderAttachmentsSection({
    operationId,
    subjectType: 'grazing_season',
    subjectId: row.id,
    saved: true,
  });
  if (attachments) block.appendChild(attachments);
  return block;
}

function seasonForm(section, operation, existing, role) {
  const zone = operation?.timezone || 'UTC';
  const defaultYear = today(zone).slice(0, 4);
  const year = el('input', {
    type: 'number',
    className: 'auth-input',
    'data-testid': 'grazing-season-year',
    min: '2000',
    max: '2100',
    value: existing ? String(existing.seasonYear) : defaultYear,
  });
  const start = el('input', {
    type: 'date',
    className: 'auth-input',
    'data-testid': 'grazing-season-start',
    value: existing?.startDate || '',
  });
  const end = el('input', {
    type: 'date',
    className: 'auth-input',
    'data-testid': 'grazing-season-end',
    value: existing?.endDate || '',
  });
  const notes = el('textarea', {
    className: 'auth-input',
    'data-testid': 'grazing-season-notes',
    maxlength: '500',
  });
  notes.value = existing?.notes || '';
  const errors = el('div');
  const form = el('div', { 'data-testid': 'grazing-season-form' }, [
    field(t('cert.year'), year),
    field(t('cert.startDate'), start),
    field(t('cert.endDate'), end),
    field(t('cert.notesOptional'), notes),
    errors,
  ]);
  if (existing) {
    const attachments = renderAttachmentsSection({
      operationId: operation.id,
      subjectType: 'grazing_season',
      subjectId: existing.id,
      saved: true,
    });
    if (attachments) form.appendChild(attachments);
  } else {
    form.appendChild(el('p', { className: 'form-hint' }, [t('cert.saveRecordToAttach')]));
  }
  const actions = el('div', { className: 'btn-row' });
  actions.appendChild(touchButton('grazing-season-save', t('action.save'), () => {
    clear(errors);
    const yearNum = Number(year.value);
    if (!Number.isInteger(yearNum) || yearNum < 2000 || yearNum > 2100) {
      errors.appendChild(alertBanner('grazing-season-error', t('cert.yearRange')));
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start.value) || !/^\d{4}-\d{2}-\d{2}$/.test(end.value)) {
      errors.appendChild(alertBanner('grazing-season-error', t('cert.dateRequired')));
      return;
    }
    if (end.value < start.value) {
      errors.appendChild(alertBanner('grazing-season-error', t('cert.endBeforeStart')));
      return;
    }
    const record = GrazingEntity.create({
      id: existing?.id,
      operationId: operation.id,
      seasonYear: yearNum,
      startDate: start.value,
      endDate: end.value,
      notes: notes.value,
      archivedAt: existing?.archivedAt ?? null,
      createdAt: existing?.createdAt,
    });
    const check = GrazingEntity.validate(record);
    if (!check.valid) {
      errors.appendChild(alertBanner('grazing-season-error', t('cert.yearRange')));
      return;
    }
    if (existing) {
      update('grazingSeasons', existing.id, {
        seasonYear: record.seasonYear,
        startDate: record.startDate,
        endDate: record.endDate,
        notes: record.notes,
      }, GrazingEntity.validate, GrazingEntity.toSupabaseShape, 'grazing_seasons');
    } else {
      add('grazingSeasons', record, GrazingEntity.validate, GrazingEntity.toSupabaseShape, 'grazing_seasons');
    }
    seasonEditor = null;
    paint(section, operation.id, role);
  }));
  actions.appendChild(touchButton('grazing-season-cancel', t('action.cancel'), () => {
    seasonEditor = null;
    paint(section, operation.id, role);
  }));
  form.appendChild(actions);
  return form;
}

export function renderGrazingSeasonsCard(operationId, {
  certRecordsReleased = isCertificationRecordsReleased(),
} = {}) {
  if (!certRecordsReleased) return null;
  const operation = getAll('operations').find((row) => row.id === operationId);
  if (!operation) return null;
  const section = el('div', { className: 'card settings-card', 'data-testid': 'settings-grazing-seasons' }, [
    el('h3', { className: 'settings-section-title' }, [t('cert.grazingSeasonsTitle')]),
    el('p', { className: 'form-hint' }, [t('members.loading')]),
  ]);
  getCurrentUserRole(operationId).then((role) => {
    if (!section.isConnected) return;
    paint(section, operation.id, role);
  });
  return section;
}
