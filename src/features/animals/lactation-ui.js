/**
 * @file OI-0293 / #612 Part 1 UI: lactation chip, Dry off sheet, overdue weaning.
 */
import { el, clear } from '../../ui/dom.js';
import { ensureSheetDOM, Sheet } from '../../ui/sheet.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { isLactationPeriodsReleased } from '../../data/schema-release.js';
import {
  lactationStatusOn,
  overdueWeaningDams,
  overdueWeaningLots,
  calendarDateOf, calvingDateOf,
  lactatingHeadsOnLot,
  lotHeadCount,
  classOf,
} from '../../calcs/lactation.js';
import {
  setDryOffDate,
  markOffspringWeaned,
  latestCalvingRecord,
  canShowDryOff,
  startLotLactation,
  weanOrDryOffLot,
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
  const calved = calvingDateOf(latest.calvedAt);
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
  const lotRows = overdueWeaningLots(dateStr, ctx);
  if (!rows.length && !lotRows.length) return rows;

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

  const lotLines = lotRows.map(row => {
    const name = animalLabel(row.lot) || row.lot.id;
    const meta = t('dashboard.overdueWeaningLotMeta', {
      lactating: row.lactatingHeads,
      total: row.totalHeads,
      calved: row.calvedDate,
      days: row.daysSince,
    });
    return `${name} \u00B7 ${meta}`;
  });

  host.appendChild(el('div', { className: 'card ban-amber', 'data-testid': 'dashboard-weaning-overdue-card' }, [
    el('div', { style: { fontSize: '14px', fontWeight: '600', marginBottom: 'var(--space-2)' } }, [
      t('dashboard.weaningOverdueTitle'),
    ]),
    ...lines.map(line => el('div', { style: { fontSize: '13px' } }, [line])),
    ...lotLines.map(line => el('div', { style: { fontSize: '13px' } }, [line])),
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
    const lotRows = overdueWeaningLots(dateStr, ctx);
    const statusEl = el('div', { className: 'auth-error', 'data-testid': 'overdue-weaning-status' });
    const dateInput = el('input', {
      type: 'date',
      value: dateStr,
      'data-testid': 'overdue-weaning-date',
    });
    const cancelButton = () => el('button', {
      className: 'btn btn-outline',
      type: 'button',
      'data-testid': 'overdue-weaning-cancel',
      onClick: () => overdueSheet.close(),
    }, [t('action.cancel')]);
    const actionsRow = (children) => el('div', {
      className: 'sheet-actions',
      'data-testid': 'overdue-weaning-actions',
      style: { display: 'flex', gap: '8px', marginTop: '12px' },
    }, children);

    panel.appendChild(el('div', { className: 'sheet-header' }, [
      el('h2', {}, [t('dashboard.overdueWeaningTitle')]),
      el('button', {
        className: 'btn btn-outline btn-xs',
        'data-testid': 'overdue-weaning-close',
        onClick: () => overdueSheet.close(),
      }, [t('action.close')]),
    ]));
    panel.appendChild(el('div', { className: 'field' }, [
      el('label', {}, [t('animal.weanDate')]),
      dateInput,
    ]));

    if (!rows.length && !lotRows.length) {
      panel.appendChild(el('p', { 'data-testid': 'overdue-weaning-empty' }, [t('dashboard.overdueWeaningEmpty')]));
      panel.appendChild(statusEl);
      panel.appendChild(actionsRow([cancelButton()]));
      return;
    }

    const list = el('div', { 'data-testid': 'overdue-weaning-list' });
    const weanDateInputs = [];
    for (const row of rows) {
      const offspring = row.offspring.length ? row.offspring : [{ calfId: null, calf: null, gone: true }];
      const calfNames = offspring.map((o) => {
        if (!o.calfId || o.gone) return t('animal.calfGone');
        return animalLabel(o.calf) || t('animal.calfGone');
      }).join(', ');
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
            calf: calfNames,
          }),
        ]),
      ]);
      offspring.forEach((o, idx) => {
        const cullDate = calendarDateOf(o.calf?.cullDate);
        const rowDate = (o.gone && cullDate) ? cullDate : dateStr;
        const dateField = el('input', {
          type: 'date',
          value: rowDate,
          'data-testid': o.calfId
            ? `overdue-wean-date-${o.calfId}`
            : `overdue-wean-date-${row.dam.id}`,
        });
        if (o.calfId) weanDateInputs.push({ calfId: o.calfId, input: dateField });
        const markId = idx === 0
          ? `overdue-mark-weaned-${row.dam.id}`
          : `overdue-mark-weaned-calf-${o.calfId}`;
        item.appendChild(el('div', {
          style: { display: 'flex', gap: '6px', marginTop: '6px', flexWrap: 'wrap', alignItems: 'center' },
        }, [
          dateField,
          el('button', {
            className: 'btn btn-outline btn-xs',
            'data-testid': markId,
            disabled: !o.calfId,
            onClick: () => {
              clear(statusEl);
              try {
                markOffspringWeaned(o.calfId, dateField.value || dateInput.value);
                paint();
              } catch (err) {
                statusEl.appendChild(el('span', {}, [err.message]));
              }
            },
          }, [t('animal.markWeaned')]),
          idx === 0 && canShowDryOff(row.dam, dateStr, ctx)
            ? el('button', {
              className: 'btn btn-outline btn-xs',
              'data-testid': `dry-off-${row.dam.id}`,
              onClick: () => openDryOffSheet(row.dam, dateStr),
            }, [t('animal.dryOff')])
            : null,
        ].filter(Boolean)));
      });
      list.appendChild(item);
    }
    for (const lot of lotRows) {
      list.appendChild(el('div', {
        className: 'overdue-weaning-row',
        'data-testid': `overdue-weaning-lot-${lot.lot.id}`,
        style: { padding: '8px 0', borderBottom: '0.5px solid var(--border)' },
      }, [
        el('div', { style: { fontWeight: '600' } }, [animalLabel(lot.lot) || lot.lot.id]),
        el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, [
          t('dashboard.overdueWeaningLotMeta', {
            lactating: lot.lactatingHeads,
            total: lot.totalHeads,
            calved: lot.calvedDate,
            days: lot.daysSince,
          }),
        ]),
        renderLotWeanButton(lot.lot, dateStr, ctx),
      ].filter(Boolean)));
    }
    panel.appendChild(list);
    panel.appendChild(statusEl);
    const withCalf = weanDateInputs.map(r => r.calfId);
    panel.appendChild(actionsRow([
      el('button', {
        className: 'btn btn-primary',
        'data-testid': 'overdue-mark-all-weaned',
        disabled: withCalf.length === 0,
        onClick: () => {
          clear(statusEl);
          try {
            for (const row of weanDateInputs) {
              markOffspringWeaned(row.calfId, row.input.value || dateInput.value);
            }
            paint();
          } catch (err) {
            statusEl.appendChild(el('span', {}, [err.message]));
          }
        },
      }, [t('animal.markAllWeaned')]),
      cancelButton(),
    ]));
  };
  paint();
  overdueSheet.open();
  return overdueSheet;
}

/**
 * Lot chip: "L lactating of H". Female bulk lots only. Part 1's
 * renderLactationChip stays null on bulk so existing tests keep passing.
 */
function lotLambingLabel(animal, ctx = lactationCtx()) {
  const species = classOf(animal, ctx.animalClasses)?.species;
  if (species === 'sheep') return t('animal.lambingSheep');
  if (species === 'goat') return t('animal.lambingGoat');
  if (species === 'beef_cattle' || species === 'dairy_cattle') return t('animal.lambingCattle');
  return t('animal.lambingKidding');
}

/**
 * Lot chip: "L lactating of H". Female bulk lots only, and only when at
 * least one head is lactating. Part 1's renderLactationChip stays null on bulk.
 */
export function renderLotLactationChip(animal, dateStr = getLocalTodayStr(), ctx = lactationCtx()) {
  if (!animal || animal.isBulk !== true || animal.sex !== 'female') return null;
  const total = lotHeadCount(animal);
  const lactating = lactatingHeadsOnLot(animal, dateStr, ctx.animalLactationPeriods);
  if (lactating <= 0) return null;
  return el('span', {
    className: 'badge badge-teal',
    style: { fontSize: '10px' },
    'data-testid': `animal-lactation-chip-${animal.id}`,
  }, [t('animal.chipLotLactating', { lactating, total })]);
}

export function renderLambingButton(animal, dateStr = getLocalTodayStr(), ctx = lactationCtx()) {
  if (!animal || animal.isBulk !== true || animal.sex !== 'female') return null;
  if (!isLactationPeriodsReleased()) return null;
  return el('button', {
    className: 'btn btn-outline btn-xs',
    'data-testid': `lot-lambing-${animal.id}`,
    onClick: (ev) => { ev.stopPropagation(); openLambingSheet(animal, dateStr); },
  }, [lotLambingLabel(animal, ctx)]);
}

export function renderLotWeanButton(animal, dateStr = getLocalTodayStr(), ctx = lactationCtx()) {
  if (!animal || animal.isBulk !== true || animal.sex !== 'female') return null;
  if (!isLactationPeriodsReleased()) return null;
  const lactating = lactatingHeadsOnLot(animal, dateStr, ctx.animalLactationPeriods);
  if (lactating <= 0) return null;
  return el('button', {
    className: 'btn btn-outline btn-xs',
    'data-testid': `lot-wean-${animal.id}`,
    onClick: (ev) => { ev.stopPropagation(); openLotWeanSheet(animal, dateStr); },
  }, [t('animal.weanDryOffLot')]);
}

let lambingSheet = null;

function ensureLambingSheet() {
  ensureSheetDOM({
    wrapId: 'lot-lambing-sheet-wrap',
    panelId: 'lot-lambing-sheet-panel',
    zIndex: 220,
    wrapTestId: 'lot-lambing-sheet-wrap',
    panelTestId: 'lot-lambing-sheet-panel',
    onBackdropClick: () => lambingSheet?.close(),
  });
  if (!lambingSheet) lambingSheet = new Sheet('lot-lambing-sheet-wrap');
  return document.getElementById('lot-lambing-sheet-panel');
}

export function openLambingSheet(animal, dateStr = getLocalTodayStr()) {
  const panel = ensureLambingSheet();
  clear(panel);
  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'lot-lambing-status' });
  const cap = lotHeadCount(animal);
  const dateInput = el('input', { type: 'date', value: dateStr, 'data-testid': 'lot-lambing-date' });
  const headsInput = el('input', {
    type: 'number',
    min: '1',
    max: String(cap),
    value: String(cap),
    'data-testid': 'lot-lambing-heads',
  });
  panel.appendChild(el('div', { className: 'sheet-header' }, [
    el('h2', {}, [lotLambingLabel(animal)]),
    el('button', { className: 'btn btn-outline btn-xs', onClick: () => lambingSheet.close() }, [t('action.close')]),
  ]));
  panel.appendChild(el('div', { className: 'field' }, [
    el('label', {}, [t('animal.lambingDate')]),
    dateInput,
  ]));
  panel.appendChild(el('div', { className: 'field' }, [
    el('label', {}, [t('animal.lambingHeads')]),
    headsInput,
  ]));
  panel.appendChild(statusEl);
  panel.appendChild(el('div', { className: 'sheet-actions', style: { display: 'flex', gap: '8px', marginTop: '12px' } }, [
    el('button', {
      className: 'btn btn-primary',
      'data-testid': 'lot-lambing-save',
      onClick: () => {
        clear(statusEl);
        try {
          startLotLactation(animal.id, {
            date: dateInput.value,
            headCount: Number(headsInput.value),
          });
          lambingSheet.close();
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
      },
    }, [t('action.save')]),
  ]));
  lambingSheet.open();
  return lambingSheet;
}

let lotWeanSheet = null;

function ensureLotWeanSheet() {
  ensureSheetDOM({
    wrapId: 'lot-wean-sheet-wrap',
    panelId: 'lot-wean-sheet-panel',
    zIndex: 220,
    wrapTestId: 'lot-wean-sheet-wrap',
    panelTestId: 'lot-wean-sheet-panel',
    onBackdropClick: () => lotWeanSheet?.close(),
  });
  if (!lotWeanSheet) lotWeanSheet = new Sheet('lot-wean-sheet-wrap');
  return document.getElementById('lot-wean-sheet-panel');
}

export function openLotWeanSheet(animal, dateStr = getLocalTodayStr()) {
  const panel = ensureLotWeanSheet();
  clear(panel);
  const ctx = lactationCtx();
  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'lot-wean-status' });
  const available = lactatingHeadsOnLot(animal, dateStr, ctx.animalLactationPeriods);
  const dateInput = el('input', { type: 'date', value: dateStr, 'data-testid': 'lot-wean-date' });
  const headsInput = el('input', {
    type: 'number',
    min: '1',
    max: String(Math.max(available, 1)),
    value: String(available || ''),
    'data-testid': 'lot-wean-heads',
  });
  panel.appendChild(el('div', { className: 'sheet-header' }, [
    el('h2', {}, [t('animal.weanDryOffLotTitle')]),
    el('button', { className: 'btn btn-outline btn-xs', onClick: () => lotWeanSheet.close() }, [t('action.close')]),
  ]));
  panel.appendChild(el('div', { className: 'field' }, [
    el('label', {}, [t('animal.lotWeanDate')]),
    dateInput,
  ]));
  panel.appendChild(el('div', { className: 'field' }, [
    el('label', {}, [t('animal.lotWeanHeads')]),
    headsInput,
  ]));
  panel.appendChild(statusEl);
  panel.appendChild(el('div', { className: 'sheet-actions', style: { display: 'flex', gap: '8px', marginTop: '12px' } }, [
    el('button', {
      className: 'btn btn-primary',
      'data-testid': 'lot-wean-save',
      onClick: () => {
        clear(statusEl);
        try {
          weanOrDryOffLot(animal.id, {
            date: dateInput.value,
            headCount: Number(headsInput.value),
          });
          lotWeanSheet.close();
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
      },
    }, [t('action.save')]),
    el('button', {
      className: 'btn btn-outline',
      'data-testid': 'lot-wean-all',
      onClick: () => {
        clear(statusEl);
        try {
          weanOrDryOffLot(animal.id, { date: dateInput.value });
          lotWeanSheet.close();
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
      },
    }, [t('animal.lotWeanAll')]),
  ]));
  lotWeanSheet.open();
  return lotWeanSheet;
}
