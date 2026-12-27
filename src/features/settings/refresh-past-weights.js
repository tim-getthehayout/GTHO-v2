/** @file Settings > Tools — review and save average weights on past group stays. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM, resetSheetScrollLock } from '../../ui/sheet.js';
import { getById, update } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { formatMeasure, shortUnit } from '../../utils/units.js';
import { formatShortDate } from '../../utils/date-format.js';
import * as GroupWindowEntity from '../../entities/event-group-window.js';
import {
  closedWindowDmiKgDay,
  defaultClosedWindowRange,
  dmiDeltaLabel,
  listClosedWindowsInRange,
  manualWeightToKg,
  previewClosedWindowWeight,
  weightDeltaLabel,
  weightsMatchOnScreen,
} from '../../calcs/past-event-weight-refresh.js';
import { weightDeltaNode, weightRefreshContext } from '../events/adjust-window-weight.js';

const WRAP_ID = 'refresh-past-weights-wrap';
const PANEL_ID = 'refresh-past-weights-panel';

let sheet = null;
let view = null;

const SHELL = {
  wrapId: WRAP_ID,
  panelId: PANEL_ID,
  zIndex: '220',
  panelStyle: { width: 'min(96vw, 960px)', maxWidth: '100%', overflowX: 'hidden' },
  onBackdropClick: () => closeRefreshPastWeightsSheet(),
};

function closeRefreshPastWeightsSheet() {
  if (sheet) sheet.close();
}

function contextFor(operationId) {
  const base = weightRefreshContext(operationId
    ? (getById('operations', operationId)?.unitSystem || getUnitSystem())
    : getUnitSystem());
  if (operationId) {
    base.events = base.events.filter((event) => event.operationId === operationId);
  }
  return base;
}

function rowProposedKg(preview, manualRaw, unitSystem) {
  const manual = manualWeightToKg(manualRaw ?? '', unitSystem);
  if (manual != null) return manual;
  if (preview.status === 'no-weights') return null;
  return preview.recomputedAvgWeightKg;
}

function loadRows() {
  const rangeOk = view.start && view.end && view.start <= view.end;
  view.rangeError = rangeOk ? '' : t('tools.refreshPastWeights.invalidRange');
  view.previews = rangeOk
    ? listClosedWindowsInRange({ start: view.start, end: view.end, ...view.ctx })
    : [];
  view.checks = new Set(view.previews.filter((row) => row.status === 'changed').map((row) => row.windowId));
  view.manuals = new Map();
}

function summaryText() {
  const rows = view.previews;
  const changed = rows.filter((row) => row.status === 'changed').length;
  const current = rows.filter((row) => row.status === 'up-to-date').length;
  const missing = rows.filter((row) => row.status === 'no-weights').length;
  return t('tools.refreshPastWeights.summary', {
    n: view.checks.size,
    m: rows.length,
    c: changed,
    u: current,
    w: missing,
  });
}

function resultText(saved, skipped, stale) {
  const parts = [t('tools.refreshPastWeights.resultSaved', { count: saved })];
  if (skipped) parts.push(t('tools.refreshPastWeights.resultSkipped', { count: skipped }));
  if (stale) parts.push(t('tools.refreshPastWeights.resultStale', { count: stale }));
  return parts.join(' · ');
}

function paintSummary() {
  const summary = document.querySelector('[data-testid="refresh-weights-summary"]');
  if (summary) summary.textContent = view.rangeError || summaryText();
  const saveBtn = document.querySelector('[data-testid="refresh-weights-save"]');
  if (saveBtn) saveBtn.disabled = view.checks.size === 0 || !!view.rangeError;
}

function datesText(row) {
  return t('tools.refreshPastWeights.dates', {
    joined: formatShortDate(row.dateJoined),
    left: formatShortDate(row.dateLeft),
  });
}

function paintRowFigures(row) {
  const us = view.ctx.unitSystem;
  const manualRaw = view.manuals.get(row.windowId) ?? '';
  const kg = rowProposedKg(row, manualRaw, us);
  const proposed = document.querySelector(`[data-testid="refresh-weights-proposed-${row.windowId}"]`);
  if (proposed) {
    if (kg == null) proposed.textContent = t('tools.refreshPastWeights.noWeights');
    else proposed.textContent = formatMeasure(kg, 'weight', { unitSystem: us });
  }
  const delta = document.querySelector(`[data-testid="refresh-weights-delta-${row.windowId}"]`);
  if (delta) {
    clear(delta);
    delta.appendChild(weightDeltaNode(weightDeltaLabel(kg, row.savedAvgWeightKg, us)));
  }
  const dmi = document.querySelector(`[data-testid="refresh-weights-dmi-${row.windowId}"]`);
  if (dmi) {
    clear(dmi);
    // One wrapper so the phone card's flex row treats the DMI line as a single value
    // and wraps it at spaces instead of squeezing the delta label.
    const dmiValue = el('span', { className: 'refresh-weights-dmi-value' });
    dmi.appendChild(dmiValue);
    if (kg == null) {
      dmiValue.appendChild(document.createTextNode(t('tools.refreshPastWeights.dash')));
    } else {
      const gw = getById('eventGroupWindows', row.windowId);
      const proposedDmi = closedWindowDmiKgDay(gw, view.ctx, kg);
      const savedText = formatMeasure(row.savedDmiKgDay, 'weight', { unitSystem: us });
      const proposedText = formatMeasure(proposedDmi, 'weight', { unitSystem: us });
      dmiValue.appendChild(document.createTextNode(
        t('tools.refreshPastWeights.dmiLead', { saved: savedText, proposed: proposedText }),
      ));
      dmiValue.appendChild(weightDeltaNode(dmiDeltaLabel(proposedDmi, row.savedDmiKgDay, us)));
      dmiValue.appendChild(document.createTextNode(')'));
    }
  }
  const error = document.querySelector(`[data-testid="refresh-weights-error-${row.windowId}"]`);
  if (error) {
    const typed = String(manualRaw).trim();
    error.textContent = typed && manualWeightToKg(typed, us) == null
      ? t('tools.refreshPastWeights.enterWeight')
      : '';
  }
  const box = document.querySelector(`[data-testid="refresh-weights-check-${row.windowId}"]`);
  if (box) {
    const manual = manualWeightToKg(manualRaw, us);
    const locked = row.status === 'no-weights' && manual == null;
    box.disabled = locked;
    if (locked) view.checks.delete(row.windowId);
    box.checked = view.checks.has(row.windowId);
  }
}

function cell(label, testid, children) {
  return el('td', { 'data-label': label, 'data-testid': testid }, children);
}

function renderTable() {
  const host = document.getElementById('refresh-weights-list');
  if (!host) return;
  clear(host);
  if (view.rangeError) return;
  if (!view.previews.length) {
    host.appendChild(el('div', { 'data-testid': 'refresh-weights-empty' }, [
      t('tools.refreshPastWeights.empty'),
    ]));
    return;
  }
  const us = view.ctx.unitSystem;
  const headers = [
    t('tools.refreshPastWeights.colSave'),
    t('tools.refreshPastWeights.colEvent'),
    t('tools.refreshPastWeights.colGroup'),
    t('tools.refreshPastWeights.colDates'),
    t('tools.refreshPastWeights.colSaved'),
    t('tools.refreshPastWeights.colProposed'),
    t('tools.refreshPastWeights.colDelta'),
    t('tools.refreshPastWeights.colDmi'),
  ];
  const table = el('table', { className: 'refresh-weights-table' }, [
    el('thead', {}, [
      el('tr', {}, headers.map((label) => el('th', { scope: 'col' }, [label]))),
    ]),
  ]);
  const body = el('tbody', {});
  for (const row of view.previews) {
    const box = el('input', {
      type: 'checkbox',
      'data-testid': `refresh-weights-check-${row.windowId}`,
      'aria-label': t('tools.refreshPastWeights.checkAria', {
        group: row.groupName,
        event: row.eventLabel,
        joined: formatShortDate(row.dateJoined),
        left: formatShortDate(row.dateLeft),
      }),
    });
    box.addEventListener('change', () => {
      if (box.checked) view.checks.add(row.windowId);
      else view.checks.delete(row.windowId);
      paintSummary();
    });
    const proposedKids = [
      el('div', { 'data-testid': `refresh-weights-proposed-${row.windowId}` }, ['']),
    ];
    if (row.status === 'no-weights') {
      const input = el('input', {
        type: 'number',
        inputmode: 'decimal',
        min: '0',
        step: 'any',
        'data-testid': `refresh-weights-manual-${row.windowId}`,
        'aria-label': t('tools.refreshPastWeights.manualLabel', { unit: shortUnit('weight', us) }),
      });
      input.value = view.manuals.get(row.windowId) ?? '';
      input.addEventListener('input', () => {
        view.manuals.set(row.windowId, input.value);
        const manual = manualWeightToKg(input.value, us);
        if (manual != null) view.checks.add(row.windowId);
        else view.checks.delete(row.windowId);
        paintRowFigures(row);
        paintSummary();
      });
      proposedKids.push(el('label', { style: { display: 'block', marginTop: '4px', fontSize: '12px' } }, [
        t('tools.refreshPastWeights.setManually'),
      ]));
      proposedKids.push(input);
      proposedKids.push(el('div', {
        'data-testid': `refresh-weights-error-${row.windowId}`,
        style: { fontSize: '12px', marginTop: '2px' },
      }, ['']));
    }
    body.appendChild(el('tr', { 'data-testid': `refresh-weights-row-${row.windowId}` }, [
      cell(headers[0], null, [box]),
      cell(headers[1], null, [row.eventLabel]),
      cell(headers[2], null, [row.groupName]),
      cell(headers[3], null, [datesText(row)]),
      cell(headers[4], null, [formatMeasure(row.savedAvgWeightKg, 'weight', { unitSystem: us })]),
      cell(headers[5], null, [el('div', { className: 'refresh-weights-proposed' }, proposedKids)]),
      cell(headers[6], `refresh-weights-delta-${row.windowId}`, ['']),
      cell(headers[7], `refresh-weights-dmi-${row.windowId}`, ['']),
    ]));
  }
  table.appendChild(body);
  host.appendChild(table);
  for (const row of view.previews) paintRowFigures(row);
}

function renderPanel() {
  const panel = document.getElementById(PANEL_ID);
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));
  panel.appendChild(el('h2', {
    style: { fontSize: '18px', fontWeight: '600', margin: '0 0 4px' },
  }, [t('tools.refreshPastWeights.title')]));
  panel.appendChild(el('p', {
    style: { fontSize: '13px', color: 'var(--text2)', margin: '0 0 12px' },
  }, [t('tools.refreshPastWeights.intro')]));

  const startInput = el('input', {
    type: 'date',
    'data-testid': 'refresh-weights-start',
    'aria-label': t('tools.refreshPastWeights.from'),
  });
  const endInput = el('input', {
    type: 'date',
    'data-testid': 'refresh-weights-end',
    'aria-label': t('tools.refreshPastWeights.to'),
  });
  startInput.value = view.start;
  endInput.value = view.end;
  const onRange = () => {
    view.start = startInput.value;
    view.end = endInput.value;
    view.result = '';
    loadRows();
    renderPanel();
  };
  startInput.addEventListener('change', onRange);
  endInput.addEventListener('change', onRange);
  panel.appendChild(el('div', { className: 'two', style: { marginBottom: '12px' } }, [
    el('div', { className: 'field' }, [
      el('label', {}, [t('tools.refreshPastWeights.from')]),
      startInput,
    ]),
    el('div', { className: 'field' }, [
      el('label', {}, [t('tools.refreshPastWeights.to')]),
      endInput,
    ]),
  ]));

  panel.appendChild(el('div', { className: 'btn-row', style: { marginBottom: '8px' } }, [
    el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'refresh-weights-select-changed',
      onClick: () => {
        for (const row of view.previews) {
          if (row.status === 'changed') view.checks.add(row.windowId);
          else if (row.status === 'no-weights'
            && manualWeightToKg(view.manuals.get(row.windowId) ?? '', view.ctx.unitSystem) != null) {
            view.checks.add(row.windowId);
          }
        }
        for (const row of view.previews) paintRowFigures(row);
        paintSummary();
      },
    }, [t('tools.refreshPastWeights.selectChanged')]),
    el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'refresh-weights-deselect-all',
      onClick: () => {
        view.checks.clear();
        for (const row of view.previews) paintRowFigures(row);
        paintSummary();
      },
    }, [t('tools.refreshPastWeights.deselectAll')]),
  ]));

  panel.appendChild(el('div', {
    role: 'status',
    'aria-live': 'polite',
    'data-testid': 'refresh-weights-summary',
    style: { fontSize: '13px', marginBottom: '8px' },
  }, ['']));
  panel.appendChild(el('div', { id: 'refresh-weights-list' }));
  panel.appendChild(el('div', {
    role: 'status',
    'aria-live': 'polite',
    'data-testid': 'refresh-weights-result',
    style: { fontSize: '13px', marginTop: '8px', minHeight: '1.2em' },
  }, [view.result || '']));
  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '12px' } }, [
    el('button', {
      type: 'button',
      className: 'btn btn-green',
      'data-testid': 'refresh-weights-save',
      onClick: () => saveSelected(),
    }, [t('tools.refreshPastWeights.save')]),
    el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'refresh-weights-close',
      onClick: () => closeRefreshPastWeightsSheet(),
    }, [t('tools.refreshPastWeights.close')]),
  ]));
  renderTable();
  paintSummary();
}

function saveSelected() {
  if (!view || view.checks.size === 0) return;
  const us = view.ctx.unitSystem;
  const selected = view.previews.filter((row) => view.checks.has(row.windowId));
  const planned = [];
  for (const row of selected) {
    const kg = rowProposedKg(row, view.manuals.get(row.windowId) ?? '', us);
    if (kg == null || !Number.isFinite(kg) || kg <= 0) {
      view.result = t('tools.refreshPastWeights.enterWeight');
      renderPanel();
      return;
    }
    planned.push({ row, kg });
  }

  const ctx = contextFor(view.operationId);
  view.ctx = ctx;
  let skipped = 0;
  let stale = 0;
  const toWrite = [];
  for (const item of planned) {
    const freshGw = getById('eventGroupWindows', item.row.windowId);
    if (!freshGw || freshGw.dateLeft == null) {
      stale += 1;
      continue;
    }
    const fresh = previewClosedWindowWeight(freshGw, ctx);
    if (!fresh
      || fresh.savedAvgWeightKg !== item.row.savedAvgWeightKg
      || fresh.recomputedAvgWeightKg !== item.row.recomputedAvgWeightKg) {
      stale += 1;
      continue;
    }
    if (weightsMatchOnScreen(item.kg, fresh.savedAvgWeightKg, us)) {
      skipped += 1;
      continue;
    }
    toWrite.push({ id: fresh.windowId, kg: item.kg, prev: fresh.savedAvgWeightKg });
  }

  const written = [];
  try {
    for (const item of toWrite) {
      update(
        'eventGroupWindows',
        item.id,
        { avgWeightKg: item.kg },
        GroupWindowEntity.validate,
        GroupWindowEntity.toSupabaseShape,
        'event_group_windows',
      );
      written.push(item);
    }
  } catch {
    for (const item of written) {
      try {
        update(
          'eventGroupWindows',
          item.id,
          { avgWeightKg: item.prev },
          GroupWindowEntity.validate,
          GroupWindowEntity.toSupabaseShape,
          'event_group_windows',
        );
      } catch {
        // The farmer-facing line still says nothing was kept.
      }
    }
    view.result = t('tools.refreshPastWeights.saveFailed');
    renderPanel();
    return;
  }

  view.result = resultText(written.length, skipped, stale);
  view.ctx = contextFor(view.operationId);
  loadRows();
  renderPanel();
}

/**
 * Open the batch review. Nothing is written until Save selected.
 * @param {string} operationId
 */
export function openRefreshPastWeightsSheet(operationId) {
  const range = defaultClosedWindowRange();
  view = {
    operationId,
    start: range.start,
    end: range.end,
    ctx: contextFor(operationId),
    previews: [],
    checks: new Set(),
    manuals: new Map(),
    rangeError: '',
    result: '',
  };
  loadRows();
  ensureSheetDOM(SHELL);
  if (!sheet) sheet = new Sheet(WRAP_ID);
  renderPanel();
  sheet.open();
}

/** Test helper: tear down the batch sheet. */
export function resetRefreshPastWeightsSheet() {
  closeRefreshPastWeightsSheet();
  sheet = null;
  view = null;
  const wrap = document.getElementById(WRAP_ID);
  if (wrap) wrap.remove();
  resetSheetScrollLock();
}
