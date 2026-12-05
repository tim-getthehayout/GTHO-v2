/**
 * @file OI-0293 / #612 Part 1 UI: lactation chip, Dry off sheet, overdue weaning.
 */
import { el, clear } from '../../ui/dom.js';
import { ensureSheetDOM, Sheet } from '../../ui/sheet.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { lactationStatusOn, overdueWeaningDams, calendarDateOf } from '../../calcs/lactation.js';
import {
  setDryOffDate,
  markOffspringWeaned,
  markAllOffspringWeaned,
  latestCalvingRecord,
  canShowDryOff,
} from './lactation-actions.js';

function lactationCtx() {
  return {
    calvingRecords: getAll('animalCalvingRecords'),
    animalLactationPeriods: getAll('animalLactationPeriods'),
    animals: getAll('animals'),
    animalClasses: getAll('animalClasses'),
  };
}

/**
 * Lactating chip, or a quiet Dry chip when the class has a lactating %.
 * Nothing on males or bulk lots (Part 1).
 */
export function renderLactationChip(animal, dateStr = getLocalTodayStr(), ctx = lactationCtx()) {
  if (!animal || animal.isBulk === true || animal.sex !== 'female') return null;
  const status = lactationStatusOn(animal, dateStr, ctx);
  const cls = (ctx.animalClasses || []).find?.(c => c.id === animal.classId)
    || (ctx.animalClasses instanceof Map ? ctx.animalClasses.get(animal.classId) : null)
    || (Array.isArray(ctx.animalClasses) ? ctx.animalClasses.find(c => c.id === animal.classId) : null);
  const hasLactPct = Number(cls?.dmiPctLactating) > 0;
  if (status.lactating) {
    return el('span', {
      className: 'badge badge-teal',
      style: { fontSize: '10px' },
      'data-testid': `animal-lactation-chip-${animal.id}`,
    }, [t('animal.chipLactating')]);
  }
  if (hasLactPct) {
    return el('span', {
      className: 'badge',
      style: { fontSize: '10px', color: 'var(--text2)' },
      'data-testid': `animal-lactation-chip-${animal.id}`,
    }, [t('animal.chipDry')]);
  }
  return null;
}

export function renderDryOffButton(animal, dateStr = getLocalTodayStr(), ctx = lactationCtx()) {
  if (!canShowDryOff(animal, dateStr, ctx)) return null;
  return el('button', {
    className: 'btn btn-outline btn-xs',
    'data-testid': `dry-off-${animal.id}`,
    onClick: (ev) => { ev.stopPropagation(); openDryOffSheet(animal); },
  }, [t('animal.dryOff')]);
}

let dryOffSheet = null;

function ensureDryOffSheet() {
  ensureSheetDOM({
    wrapId: 'dry-off-sheet-wrap',
    panelId: 'dry-off-sheet-panel',
    zIndex: 220,
    wrapTestId: 'dry-off-sheet-wrap',
    panelTestId: 'dry-off-sheet-panel',
    onBackdropClick: () => dryOffSheet?.close(),
  });
  if (!dryOffSheet) dryOffSheet = new Sheet('dry-off-sheet-wrap');
  return document.getElementById('dry-off-sheet-panel');
}

/**
 * Small Dry off sheet: date (default today), Save. When already dried off,
 * shows Change date and Clear (resume lactating). Empty state if no calving.
 */
export function openDryOffSheet(animal, dateStr = getLocalTodayStr()) {
  const panel = ensureDryOffSheet();
  clear(panel);
  const latest = latestCalvingRecord(animal.id, dateStr);
  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'dry-off-status' });

  panel.appendChild(el('div', { className: 'sheet-header' }, [
    el('h2', {}, [t('animal.dryOffTitle')]),
    el('button', { className: 'btn btn-outline btn-xs', onClick: () => dryOffSheet.close() }, [t('action.close')]),
  ]));

  if (!latest) {
    panel.appendChild(el('p', { 'data-testid': 'dry-off-empty' }, [t('animal.dryOffNeedCalvingHint')]));
    panel.appendChild(statusEl);
    dryOffSheet.open();
    return dryOffSheet;
  }

  const existing = latest.driedOffDate || null;
  const calved = calendarDateOf(latest.calvedAt);
  const dateInput = el('input', {
    type: 'date',
    value: existing || dateStr,
    min: calved || undefined,
    'data-testid': 'dry-off-date',
  });

  const save = (nextDate) => {
    clear(statusEl);
    try {
      setDryOffDate(animal.id, nextDate);
      dryOffSheet.close();
    } catch (err) {
      statusEl.appendChild(el('span', {}, [err.message]));
    }
  };

  if (existing) {
    panel.appendChild(el('p', { 'data-testid': 'dry-off-existing' }, [
      t('animal.driedOffOn', { date: existing }),
    ]));
  }
  panel.appendChild(el('div', { className: 'field' }, [
    el('label', {}, [t('animal.dryOffDate')]),
    dateInput,
  ]));
  panel.appendChild(statusEl);
  const actions = [
    el('button', {
      className: 'btn btn-primary',
      'data-testid': 'dry-off-save',
      onClick: () => save(dateInput.value || null),
    }, [existing ? t('animal.dryOffChangeDate') : t('action.save')]),
  ];
  if (existing) {
    actions.push(el('button', {
      className: 'btn btn-outline',
      'data-testid': 'dry-off-clear',
      onClick: () => save(null),
    }, [t('animal.dryOffClear')]));
  }
  panel.appendChild(el('div', { className: 'sheet-actions', style: { display: 'flex', gap: '8px', marginTop: '12px' } }, actions));
  dryOffSheet.open();
  return dryOffSheet;
}

let overdueSheet = null;

function ensureOverdueSheet() {
  ensureSheetDOM({
    wrapId: 'overdue-weaning-sheet-wrap',
    panelId: 'overdue-weaning-sheet-panel',
    zIndex: 220,
    wrapTestId: 'overdue-weaning-sheet-wrap',
    panelTestId: 'overdue-weaning-sheet-panel',
    onBackdropClick: () => overdueSheet?.close(),
  });
  if (!overdueSheet) overdueSheet = new Sheet('overdue-weaning-sheet-wrap');
  return document.getElementById('overdue-weaning-sheet-panel');
}

function animalLabel(animal) {
  return animal?.tagNum || animal?.name || '';
}

/**
 * Home overdue-weaning card. Renders into the `dashboard-weaning-overdue` host.
 * Returns the list so tests can inspect it. Null host is a no-op.
 */
export function renderOverdueWeaningCard(rootContainer, dateStr = getLocalTodayStr()) {
  const host = rootContainer?.querySelector?.('[data-testid="dashboard-weaning-overdue"]') || rootContainer;
  if (!host) return [];
  clear(host);
  const ctx = lactationCtx();
  const rows = overdueWeaningDams(dateStr, ctx);
  if (!rows.length) return rows;

  const bySpecies = new Map();
  for (const row of rows) {
    const key = row.species || 'other';
    const cur = bySpecies.get(key) || { count: 0, days: row.weaningAgeDays };
    cur.count += 1;
    bySpecies.set(key, cur);
  }
  const lines = [...bySpecies.entries()].map(([species, info]) => t('dashboard.weaningOverdueLine', {
    count: info.count,
    animals: t(`dashboard.weaningOverdueAnimals.${species}`),
    days: info.days,
  }));

  host.appendChild(el('div', { className: 'card ban-amber', 'data-testid': 'dashboard-weaning-overdue-card' }, [
    el('div', { style: { fontSize: '14px', fontWeight: '600', marginBottom: 'var(--space-2)' } }, [
      t('dashboard.weaningOverdueTitle'),
    ]),
    ...lines.map(line => el('div', { style: { fontSize: '13px' } }, [line])),
    el('button', {
      className: 'btn btn-outline btn-xs',
      style: { marginTop: 'var(--space-2)' },
      'data-testid': 'dashboard-weaning-overdue-open',
      onClick: () => openOverdueWeaningSheet(dateStr),
    }, [t('dashboard.weaningOverdueOpen')]),
  ]));
  return rows;
}

export function openOverdueWeaningSheet(dateStr = getLocalTodayStr()) {
  const panel = ensureOverdueSheet();
  const paint = () => {
    clear(panel);
    const ctx = lactationCtx();
    const rows = overdueWeaningDams(dateStr, ctx);
    const statusEl = el('div', { className: 'auth-error', 'data-testid': 'overdue-weaning-status' });
    const dateInput = el('input', {
      type: 'date',
      value: dateStr,
      'data-testid': 'overdue-weaning-date',
    });

    panel.appendChild(el('div', { className: 'sheet-header' }, [
      el('h2', {}, [t('dashboard.overdueWeaningTitle')]),
      el('button', { className: 'btn btn-outline btn-xs', onClick: () => overdueSheet.close() }, [t('action.close')]),
    ]));
    panel.appendChild(el('div', { className: 'field' }, [
      el('label', {}, [t('animal.weanDate')]),
      dateInput,
    ]));

    if (!rows.length) {
      panel.appendChild(el('p', { 'data-testid': 'overdue-weaning-empty' }, [t('dashboard.overdueWeaningEmpty')]));
      panel.appendChild(statusEl);
      return;
    }

    const list = el('div', { 'data-testid': 'overdue-weaning-list' });
    for (const row of rows) {
      const calf = row.offspring[0];
      const calfGone = !calf || calf.gone;
      const calfLabel = calfGone
        ? t('animal.calfGone')
        : (animalLabel(calf?.calf) || t('animal.calfGone'));
      const cullOffer = calf?.calf?.cullDate;
      const item = el('div', {
        className: 'overdue-weaning-row',
        'data-testid': `overdue-weaning-row-${row.dam.id}`,
        style: { padding: '8px 0', borderBottom: '0.5px solid var(--border)' },
      }, [
        el('div', { style: { fontWeight: '600' } }, [animalLabel(row.dam) || row.dam.id]),
        el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, [
          t('dashboard.overdueWeaningRowMeta', {
            calved: row.calvedDate,
            days: row.daysSince,
            calf: calfLabel,
          }),
        ]),
        el('div', { style: { display: 'flex', gap: '6px', marginTop: '6px', flexWrap: 'wrap' } }, [
          el('button', {
            className: 'btn btn-outline btn-xs',
            'data-testid': `overdue-mark-weaned-${row.dam.id}`,
            disabled: !calf?.calfId,
            onClick: () => {
              clear(statusEl);
              try {
                const when = (calfGone && cullOffer) ? (dateInput.value || cullOffer) : dateInput.value;
                markOffspringWeaned(calf.calfId, when);
                paint();
              } catch (err) {
                statusEl.appendChild(el('span', {}, [err.message]));
              }
            },
          }, [t('animal.markWeaned')]),
          canShowDryOff(row.dam, dateStr, ctx)
            ? el('button', {
              className: 'btn btn-outline btn-xs',
              'data-testid': `dry-off-${row.dam.id}`,
              onClick: () => openDryOffSheet(row.dam, dateStr),
            }, [t('animal.dryOff')])
            : null,
        ].filter(Boolean)),
      ]);
      list.appendChild(item);
    }
    panel.appendChild(list);
    panel.appendChild(statusEl);
    const withCalf = rows.flatMap(r => r.offspring.map(o => o.calfId).filter(Boolean));
    panel.appendChild(el('button', {
      className: 'btn btn-primary',
      style: { marginTop: '12px' },
      'data-testid': 'overdue-mark-all-weaned',
      disabled: withCalf.length === 0,
      onClick: () => {
        clear(statusEl);
        try {
          markAllOffspringWeaned(withCalf, dateInput.value);
          paint();
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
      },
    }, [t('animal.markAllWeaned')]));
  };
  paint();
  overdueSheet.open();
  return overdueSheet;
}
