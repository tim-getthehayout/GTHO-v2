/** @file Estimate unweaned weights sheet, Settings defaults block, and the all-or-nothing save. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { isUnweanedAdgReleased } from '../../data/schema-release.js';
import * as store from '../../data/store.js';
import * as WeightRecordEntity from '../../entities/animal-weight-record.js';
import * as FarmSetting from '../../entities/farm-setting.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { convert, formatMeasure, shortUnit } from '../../utils/units.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { isCalendarDate, localFormTimestamp } from '../../utils/form-values.js';
import { formatFarmDate } from '../reports/report-period.js';
import { animalDisplayName } from './animal-label.js';
import { calendarDaysBetween } from '../../calcs/primitives/time.js';
import {
  UNWEANED_ADG_BUILT_IN_KG_DAY,
  unweanedAdgCandidates,
  proposedWeightKg,
  resolveUnweanedAdgDefaults,
  adgEstimateNote,
  formatAdgRate,
  parseAdgRate,
  isValidAdgKgDay,
  adgMaxRateDisplay,
  adgRateUnit,
  displayWeightNumber,
} from './unweaned-adg.js';

const SPECIES = ['calf', 'lamb', 'kid'];
const SPECIES_FIELD = {
  calf: 'unweanedAdgCalfKgDay',
  lamb: 'unweanedAdgLambKgDay',
  kid: 'unweanedAdgKidKgDay',
};
const RUN_LABEL = { calf: 'adg.runCalves', lamb: 'adg.runLambs', kid: 'adg.runKids' };
const SPECIES_LABEL = { calf: 'adg.speciesCalf', lamb: 'adg.speciesLamb', kid: 'adg.speciesKid' };

let sheet = null;
let session = null;

function weightInputText(kg, unitSystem) {
  if (!Number.isFinite(kg)) return '';
  const shown = displayWeightNumber(kg, unitSystem);
  const abs = Math.abs(shown);
  const decimals = abs > 0 && abs < 10 ? 1 : 0;
  return shown.toFixed(decimals);
}

function displayToKg(text, unitSystem) {
  const trimmed = String(text ?? '').trim();
  if (trimmed === '') return null;
  const display = Number(trimmed);
  if (!Number.isFinite(display) || display <= 0) return null;
  return unitSystem === 'metric' ? display : convert(display, 'weight', 'toMetric');
}

function ratePair(text, unitSystem) {
  const kg = parseAdgRate(text, unitSystem);
  return { kg, ok: isValidAdgKgDay(kg) };
}

function twoDecimals(text) {
  const value = Number(String(text ?? '').trim());
  return Number.isFinite(value) ? value.toFixed(2) : String(text ?? '').trim();
}

function showAlert(node, message) {
  clear(node);
  if (!message) {
    node.removeAttribute('role');
    return;
  }
  node.setAttribute('role', 'alert');
  const text = message.startsWith('⚠') ? message : `⚠ ${message}`;
  node.appendChild(el('span', {}, [text]));
}

function fillConfirm(node, { n, asOf, past, defaults }) {
  if (!node) return;
  clear(node);
  node.setAttribute('role', 'status');
  node.appendChild(document.createTextNode(t('adg.saved', { n, date: formatFarmDate(asOf) })));
  if (past) {
    node.appendChild(document.createTextNode(' '));
    node.appendChild(document.createTextNode(t('adg.pastHint')));
  }
  if (defaults) {
    node.appendChild(document.createTextNode(' '));
    node.appendChild(document.createTextNode(t('adg.defaultsUpdated')));
  }
}

function context() {
  return {
    animals: store.getAll('animals'),
    animalClasses: store.getAll('animalClasses'),
    calvingRecords: store.getAll('animalCalvingRecords'),
    weightRecords: store.getAll('animalWeightRecords'),
    asOf: session.asOf,
  };
}

function liveRows(candidates, unitSystem, rates) {
  return candidates.map((candidate) => {
    const id = candidate.animalId;
    let status = candidate.status;
    let startKg = candidate.startWeightKg;
    let startDay = candidate.startDay;
    let days = candidate.days;
    let selectable = status === 'ready' && Number.isFinite(days) && days >= 0;

    if (status === 'needs_start') {
      if (!session.starts.has(id)) {
        session.starts.set(id, { weight: '', date: candidate.startDay || '' });
      }
      const start = session.starts.get(id);
      const typedKg = displayToKg(start.weight, unitSystem);
      const dateOk = isCalendarDate(start.date) && start.date <= session.asOf;
      if (typedKg != null && dateOk) {
        startKg = typedKg;
        startDay = start.date;
        days = calendarDaysBetween(startDay, session.asOf);
        selectable = Number.isFinite(days) && days >= 0;
      } else {
        selectable = false;
        days = null;
        startKg = null;
      }
    }

    if (!session.initialized.has(id)) {
      if (status === 'ready' && selectable) session.checked.add(id);
      session.initialized.add(id);
    }
    if (status === 'skipped' || !selectable) session.checked.delete(id);

    const rateKg = rates[candidate.species]?.ok ? rates[candidate.species].kg : null;
    const proposalKg = startKg != null && days != null && rateKg != null && (selectable || status === 'ready')
      ? proposedWeightKg(startKg, days, rateKg)
      : null;
    const overridden = status !== 'skipped' && session.overrides.has(id);
    const savedKg = overridden ? displayToKg(session.overrides.get(id), unitSystem) : proposalKg;
    const adjusted = overridden && proposalKg != null && savedKg != null && Math.abs(savedKg - proposalKg) > 1e-6;
    const rateText = rates[candidate.species]?.ok ? twoDecimals(session.rateText[candidate.species]) : '';
    if (selectable && !session.noteEdited.has(id) && rateText && days != null) {
      session.noteText.set(id, adgEstimateNote({
        rateText,
        unit: shortUnit('weight', unitSystem),
        days,
        adjusted,
      }));
    }
    let statusKey = status;
    if (overridden && status !== 'skipped') statusKey = 'adjusted';
    return {
      ...candidate,
      status,
      statusKey,
      startKg,
      startDay,
      days,
      selectable,
      proposalKg,
      overridden,
      savedKg,
    };
  });
}

function statusParts(row) {
  if (row.statusKey === 'adjusted') return { icon: '\u270E', text: t('adg.adjusted') };
  if (row.status === 'skipped') return { icon: '\u2013', text: t('adg.weighed', { date: formatFarmDate(row.reasonDay) }) };
  if (row.status === 'needs_start') return { icon: '?', text: t('adg.needsStart') };
  return { icon: '\u2713', text: t('adg.ready') };
}

/** A number input reports value "" while the typed text is unfinished, such as "1.". */
function isIncompleteNumber(input) {
  return !!(input && input.validity && input.validity.badInput);
}

function onDecimalInput(input, commit) {
  input.addEventListener('input', () => {
    if (isIncompleteNumber(input)) return;
    commit(input.value);
    syncLiveSheet();
  });
}

function saveDefaultsField() {
  const box = el('input', {
    type: 'checkbox',
    id: 'adg-save-defaults',
    'data-testid': 'adg-save-defaults',
    className: 'adg-hit',
  });
  box.checked = session.saveDefaults === true;
  box.addEventListener('change', () => {
    session.saveDefaults = box.checked;
  });
  return el('label', { className: 'form-label', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
    box,
    t('adg.saveDefaults'),
  ]);
}

function buildModel() {
  const unitSystem = getUnitSystem();
  const unit = adgRateUnit(unitSystem);
  const farm = store.getAll('farmSettings')[0] || null;
  const defaults = resolveUnweanedAdgDefaults(farm);
  for (const species of SPECIES) {
    if (session.rateText[species] == null) session.rateText[species] = formatAdgRate(defaults[species], unitSystem);
  }
  const candidates = isCalendarDate(session.asOf) ? unweanedAdgCandidates(context()) : [];
  const shown = SPECIES.filter((species) => candidates.some((row) => row.species === species));
  const rates = {};
  let ratesOk = true;
  for (const species of shown) {
    const pair = ratePair(session.rateText[species], unitSystem);
    rates[species] = pair;
    if (!pair.ok) ratesOk = false;
  }
  const today = getLocalTodayStr();
  const dateOk = isCalendarDate(session.asOf) && session.asOf <= today;
  const rows = liveRows(candidates, unitSystem, rates);
  const selected = rows.filter((row) => session.checked.has(row.animalId)).length;
  const defaultsDiffer = shown.some((species) => twoDecimals(session.rateText[species]) !== formatAdgRate(defaults[species], unitSystem));
  if (!defaultsDiffer) session.saveDefaults = false;
  let alert = '';
  if (!dateOk) alert = t('adg.futureDate');
  else if (!ratesOk) alert = t('adg.invalidRate', { max: adgMaxRateDisplay(unitSystem), unit });
  return { unitSystem, unit, candidates, shown, ratesOk, today, dateOk, rows, selected, defaultsDiffer, alert };
}

function syncRow(row, unitSystem) {
  const id = row.animalId;
  const box = document.querySelector(`[data-testid="adg-save-${id}"]`);
  if (box) {
    box.disabled = !row.selectable;
    box.checked = session.checked.has(id);
  }
  const statusEl = document.querySelector(`[data-testid="adg-status-${id}"]`);
  if (statusEl) {
    const status = statusParts(row);
    const icon = statusEl.querySelector('[aria-hidden="true"]');
    const label = statusEl.querySelector('span:not([aria-hidden])');
    if (icon) icon.textContent = status.icon;
    if (label) label.textContent = status.text;
  }
  const daysEl = document.querySelector(`[data-testid="adg-days-${id}"]`);
  if (daysEl) {
    const next = row.days == null ? '\u2014' : String(row.days);
    if (daysEl.textContent !== next) daysEl.textContent = next;
  }
  const proposal = document.querySelector(`[data-testid="adg-proposed-${id}"]`);
  if (proposal) {
    if (document.activeElement !== proposal) {
      const next = row.overridden
        ? (session.overrides.get(id) ?? '')
        : (row.proposalKg != null ? weightInputText(row.proposalKg, unitSystem) : '');
      if (proposal.value !== next) proposal.value = next;
    }
    proposal.disabled = row.status === 'skipped' || !row.selectable;
  }
  const reset = document.querySelector(`[data-testid="adg-reset-${id}"]`);
  if (reset) reset.hidden = !row.overridden;
  const note = document.querySelector(`[data-testid="adg-note-${id}"]`);
  if (note) {
    note.disabled = !row.selectable;
    if (!session.noteEdited.has(id)) {
      const next = session.noteText.get(id) || '';
      if (note.value !== next) note.value = next;
    }
  }
}

/** Refresh proposed weights, status, Save, and the alert without replacing the focused input. */
function syncLiveSheet() {
  const panel = document.getElementById('adg-sheet-panel');
  if (!panel || !session) return;
  const model = buildModel();
  const errorEl = panel.querySelector('[data-testid="adg-error"]');
  if (errorEl) showAlert(errorEl, model.alert);
  const summary = panel.querySelector('[data-testid="adg-summary"]');
  if (summary) summary.textContent = t('adg.summary', { selected: model.selected, total: model.rows.length });
  const host = panel.querySelector('[data-testid="adg-defaults-host"]');
  if (host) {
    const box = host.querySelector('[data-testid="adg-save-defaults"]');
    if (!model.defaultsDiffer) {
      if (host.firstChild) clear(host);
    } else if (!box) {
      host.appendChild(saveDefaultsField());
    } else {
      box.checked = session.saveDefaults === true;
    }
  }
  for (const row of model.rows) syncRow(row, model.unitSystem);
  const saveBtn = panel.querySelector('[data-testid="adg-save"]');
  if (saveBtn) saveBtn.disabled = !model.dateOk || !model.ratesOk || model.selected === 0;
}

function renderBody() {
  const panel = document.getElementById('adg-sheet-panel');
  if (!panel || !session) return;
  const {
    unitSystem, unit, candidates, shown, ratesOk, today, dateOk, rows, selected, defaultsDiffer, alert,
  } = buildModel();

  const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
  const activeTestId = activeEl && panel.contains(activeEl) ? activeEl.getAttribute('data-testid') : null;
  const activeSelStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
  const activeSelEnd = activeEl && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;

  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));
  panel.appendChild(el('div', { style: { fontSize: '16px', fontWeight: '600', marginBottom: '4px' } }, [t('adg.open')]));
  panel.appendChild(el('p', { className: 'form-hint' }, [t('adg.intro')]));

  const dateInput = el('input', {
    type: 'date',
    max: today,
    'data-testid': 'adg-asof-date',
  });
  dateInput.value = session.asOf;
  dateInput.addEventListener('change', () => {
    session.asOf = dateInput.value;
    renderBody();
  });
  panel.appendChild(el('div', { className: 'field' }, [
    el('label', { className: 'form-label' }, [t('adg.asOf')]),
    dateInput,
  ]));

  if (shown.length) {
    panel.appendChild(el('div', { className: 'sec', style: { margin: '8px 0 4px' } }, [t('adg.runHeading')]));
    for (const species of shown) {
      const input = el('input', {
        type: 'number',
        step: '0.01',
        inputmode: 'decimal',
        className: 'auth-input',
        'data-testid': `adg-run-rate-${species}`,
      });
      input.value = session.rateText[species];
      onDecimalInput(input, (value) => {
        session.rateText[species] = value;
      });
      panel.appendChild(el('div', { className: 'field' }, [
        el('label', { className: 'form-label' }, [t('adg.runRate', { species: t(RUN_LABEL[species]), unit })]),
        input,
      ]));
    }
    const defaultsHost = el('div', { 'data-testid': 'adg-defaults-host' });
    if (defaultsDiffer) defaultsHost.appendChild(saveDefaultsField());
    panel.appendChild(defaultsHost);
  }

  const errorEl = el('div', { 'data-testid': 'adg-error' });
  showAlert(errorEl, alert);

  if (!candidates.length) {
    panel.appendChild(el('p', { 'data-testid': 'adg-empty' }, [t('adg.empty')]));
    panel.appendChild(errorEl);
    panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '8px' } }, [
      el('button', { type: 'button', className: 'btn btn-outline adg-hit', onClick: () => sheet?.close() }, [t('adg.cancel')]),
    ]));
    return;
  }

  panel.appendChild(el('p', { 'data-testid': 'adg-summary' }, [t('adg.summary', { selected, total: rows.length })]));
  panel.appendChild(renderTable(rows, unitSystem, unit));
  panel.appendChild(errorEl);

  const saveDisabled = !dateOk || !ratesOk || selected === 0;
  const saveBtn = el('button', {
    type: 'button',
    className: 'btn btn-green adg-hit',
    'data-testid': 'adg-save',
  }, [t('adg.save')]);
  saveBtn.disabled = saveDisabled;
  saveBtn.addEventListener('click', () => saveSelected(errorEl));
  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '8px' } }, [
    saveBtn,
    el('button', { type: 'button', className: 'btn btn-outline adg-hit', 'data-testid': 'adg-cancel', onClick: () => sheet?.close() }, [t('adg.cancel')]),
  ]));

  if (activeTestId) {
    const next = panel.querySelector(`[data-testid="${activeTestId}"]`);
    if (next && typeof next.focus === 'function') {
      next.focus();
      if (activeSelStart != null && typeof next.setSelectionRange === 'function') {
        try { next.setSelectionRange(activeSelStart, activeSelEnd ?? activeSelStart); } catch { /* number input */ }
      }
    }
  }
}

function renderTable(rows, unitSystem, unit) {
  const head = el('tr', {}, [
    t('adg.colSave'), t('adg.colAnimal'), t('adg.colSpecies'), t('adg.colStart'), t('adg.colDays'), t('adg.colProposed'), t('adg.note'),
  ].map((label) => el('th', {}, [label])));
  const body = rows.map((row) => renderRow(row, unitSystem, unit));
  return el('table', { className: 'adg-table' }, [
    el('thead', {}, [head]),
    el('tbody', {}, body),
  ]);
}

function renderRow(row, unitSystem, unit) {
  const id = row.animalId;
  const name = animalDisplayName(row.animal);
  const box = el('input', {
    type: 'checkbox',
    className: 'adg-hit',
    'data-testid': `adg-save-${id}`,
    'aria-label': t('adg.saveCheck', { animal: name }),
  });
  box.checked = session.checked.has(id);
  box.disabled = !row.selectable;
  box.addEventListener('change', () => {
    if (box.checked) session.checked.add(id);
    else session.checked.delete(id);
    renderBody();
  });

  const status = statusParts(row);
  const animalCell = el('div', {}, [
    el('div', {}, [name]),
    row.className ? el('div', { style: { fontSize: '11px', color: 'var(--text2)' } }, [row.className]) : null,
    el('div', { 'data-testid': `adg-status-${id}` }, [
      el('span', { 'aria-hidden': 'true' }, [status.icon]),
      ' ',
      el('span', {}, [status.text]),
    ]),
  ]);

  let startCell;
  if (row.status === 'needs_start') {
    const start = session.starts.get(id) || { weight: '', date: '' };
    const weight = el('input', {
      type: 'number',
      step: '0.1',
      inputmode: 'decimal',
      className: 'auth-input',
      'data-testid': `adg-start-weight-${id}`,
      'aria-label': t('adg.startWeight'),
    });
    weight.value = start.weight;
    onDecimalInput(weight, (value) => {
      const current = session.starts.get(id) || { weight: '', date: '' };
      session.starts.set(id, { ...current, weight: value });
    });
    const date = el('input', {
      type: 'date',
      max: session.asOf,
      className: 'auth-input',
      'data-testid': `adg-start-date-${id}`,
      'aria-label': t('adg.startDate'),
    });
    date.value = start.date;
    date.addEventListener('change', () => {
      const current = session.starts.get(id) || { weight: '', date: '' };
      session.starts.set(id, { ...current, date: date.value });
      renderBody();
    });
    startCell = el('div', {}, [
      el('label', { className: 'form-label' }, [t('adg.startWeightUnit', { unit })]),
      weight,
      el('label', { className: 'form-label' }, [t('adg.startDate')]),
      date,
    ]);
  } else if (row.startKg != null && row.startDay) {
    startCell = el('span', {}, [`${formatMeasure(row.startKg, 'weight', { unitSystem })} · ${formatFarmDate(row.startDay)}`]);
  } else {
    startCell = el('span', {}, ['—']);
  }

  const proposal = el('input', {
    type: 'number',
    step: '0.1',
    inputmode: 'decimal',
    className: 'auth-input',
    'data-testid': `adg-proposed-${id}`,
    'aria-label': t('adg.colProposed'),
  });
  proposal.value = row.overridden
    ? session.overrides.get(id)
    : (row.proposalKg != null ? weightInputText(row.proposalKg, unitSystem) : '');
  proposal.disabled = row.status === 'skipped' || !row.selectable;
  onDecimalInput(proposal, (value) => {
    session.overrides.set(id, value);
  });
  const reset = el('button', {
    type: 'button',
    className: 'btn btn-outline btn-sm adg-hit',
    'data-testid': `adg-reset-${id}`,
  }, [t('adg.reset')]);
  reset.hidden = !row.overridden;
  reset.addEventListener('click', () => {
    session.overrides.delete(id);
    renderBody();
  });

  const note = el('input', {
    type: 'text',
    className: 'auth-input adg-note',
    'data-testid': `adg-note-${id}`,
    'aria-label': t('adg.note'),
  });
  note.value = session.noteText.get(id) || '';
  note.disabled = !row.selectable;
  note.addEventListener('input', () => {
    session.noteEdited.add(id);
    session.noteText.set(id, note.value);
  });

  return el('tr', { 'data-testid': `adg-row-${id}` }, [
    el('td', { 'data-label': t('adg.colSave') }, [box]),
    el('td', { 'data-label': t('adg.colAnimal') }, [animalCell]),
    el('td', { 'data-label': t('adg.colSpecies') }, [t(SPECIES_LABEL[row.species])]),
    el('td', { 'data-label': t('adg.colStart'), className: 'adg-start-cell' }, [startCell]),
    el('td', { 'data-label': t('adg.colDays'), 'data-testid': `adg-days-${id}` }, [row.days == null ? '—' : String(row.days)]),
    el('td', { 'data-label': t('adg.colProposed') }, [proposal, reset]),
    el('td', { 'data-label': t('adg.note'), className: 'adg-note-cell' }, [note]),
  ]);
}

function saveSelected(errorEl) {
  const unitSystem = getUnitSystem();
  const today = getLocalTodayStr();
  if (!isCalendarDate(session.asOf) || session.asOf > today) {
    showAlert(errorEl, t('adg.futureDate'));
    return;
  }
  const farm = store.getAll('farmSettings')[0] || null;
  const defaults = resolveUnweanedAdgDefaults(farm);
  const candidates = unweanedAdgCandidates(context());
  const shown = SPECIES.filter((species) => candidates.some((row) => row.species === species));
  const rates = {};
  for (const species of shown) {
    const pair = ratePair(session.rateText[species], unitSystem);
    if (!pair.ok) {
      showAlert(errorEl, t('adg.invalidRate', { max: adgMaxRateDisplay(unitSystem), unit: adgRateUnit(unitSystem) }));
      return;
    }
    rates[species] = pair;
  }
  const rows = liveRows(candidates, unitSystem, rates);
  const chosen = rows.filter((row) => session.checked.has(row.animalId) && row.selectable);
  if (!chosen.length) {
    showAlert(errorEl, t('adg.invalidWeight'));
    return;
  }
  const records = [];
  for (const row of chosen) {
    const weightKg = row.overridden ? displayToKg(session.overrides.get(row.animalId), unitSystem) : row.proposalKg;
    if (!(typeof weightKg === 'number' && Number.isFinite(weightKg) && weightKg > 0)) {
      showAlert(errorEl, t('adg.invalidWeight'));
      return;
    }
    const noteRaw = String(session.noteText.get(row.animalId) || '').trim();
    records.push(WeightRecordEntity.create({
      operationId: session.operationId,
      animalId: row.animalId,
      recordedAt: localFormTimestamp(session.asOf, '12:00'),
      weightKg,
      source: 'adg_estimate',
      notes: noteRaw || null,
    }));
  }
  const defaultsDiffer = shown.some((species) => twoDecimals(session.rateText[species]) !== formatAdgRate(defaults[species], unitSystem));
  const saveDefaults = defaultsDiffer && session.saveDefaults === true;
  const defaultChanges = {};
  if (saveDefaults) {
    for (const species of shown) defaultChanges[SPECIES_FIELD[species]] = rates[species].kg;
  }
  try {
    commitUnweanedAdgSave({
      operationId: session.operationId,
      asOf: session.asOf,
      records,
      saveDefaults,
      defaultChanges,
    });
    const confirmEl = session.confirmEl;
    const asOf = session.asOf;
    const n = records.length;
    sheet?.close();
    fillConfirm(confirmEl, { n, asOf, past: asOf < getLocalTodayStr(), defaults: saveDefaults });
  } catch (error) {
    showAlert(errorEl, error?.message || t('adg.invalidWeight'));
  }
}

export function openUnweanedAdgSheet({ operationId, confirmEl } = {}) {
  if (!isUnweanedAdgReleased()) return;
  ensureSheetDOM({
    wrapId: 'adg-sheet-wrap',
    panelId: 'adg-sheet-panel',
    zIndex: '210',
    panelTestId: 'adg-sheet',
    onBackdropClick: () => sheet?.close(),
  });
  const panel = document.getElementById('adg-sheet-panel');
  if (!panel) return;
  panel.classList.add('adg-sheet');
  if (!sheet) sheet = new Sheet('adg-sheet-wrap');
  session = {
    operationId,
    confirmEl: confirmEl || null,
    asOf: getLocalTodayStr(),
    rateText: {},
    checked: new Set(),
    overrides: new Map(),
    noteText: new Map(),
    noteEdited: new Set(),
    starts: new Map(),
    initialized: new Set(),
    saveDefaults: false,
  };
  renderBody();
  sheet.open();
}

/**
 * Write every selected weight, and optional farm defaults, as one recoverable write.
 * maybeSplitForGroup runs inside the write, always with today's date.
 */
export function commitUnweanedAdgSave({ operationId, asOf, records, saveDefaults, defaultChanges }) {
  const today = getLocalTodayStr();
  if (!isCalendarDate(asOf) || asOf > today) throw new Error(t('adg.futureDate'));
  if (!records?.length) throw new Error(t('adg.invalidWeight'));
  for (const record of records) {
    const result = WeightRecordEntity.validate(record);
    if (!result.valid) throw new Error(result.errors.join('; '));
  }
  if (saveDefaults) {
    const farm = store.getAll('farmSettings')[0];
    if (!farm?.id) throw new Error(t('adg.noFarmSettings'));
    const check = FarmSetting.validate({ ...farm, ...defaultChanges });
    if (!check.valid) throw new Error(check.errors.join('; '));
  }
  const memberships = store.getAll('animalGroupMemberships');
  const groupIds = [];
  const seen = new Set();
  for (const record of records) {
    for (const membership of memberships) {
      if (membership.animalId !== record.animalId || membership.dateLeft || !membership.groupId) continue;
      if (seen.has(membership.groupId)) continue;
      seen.add(membership.groupId);
      groupIds.push(membership.groupId);
    }
  }
  store.runDurableWrite(JSON.stringify([operationId, 'adg-estimate', crypto.randomUUID(), 1]), () => {
    for (const record of records) {
      store.add('animalWeightRecords', record, WeightRecordEntity.validate, WeightRecordEntity.toSupabaseShape, 'animal_weight_records');
    }
    if (saveDefaults) {
      const farm = store.getAll('farmSettings')[0];
      store.update('farmSettings', farm.id, defaultChanges, FarmSetting.validate, FarmSetting.toSupabaseShape, 'farm_settings');
    }
    const splitDay = getLocalTodayStr();
    for (const groupId of groupIds) store.maybeSplitForGroup(groupId, splitDay);
    return records[0].id;
  });
}

const SETTINGS_SPECS = [
  ['calf', 'unweanedAdgCalfKgDay', 'settings-farm-unweanedAdgCalf', 'adg.calves'],
  ['lamb', 'unweanedAdgLambKgDay', 'settings-farm-unweanedAdgLamb', 'adg.lambs'],
  ['kid', 'unweanedAdgKidKgDay', 'settings-farm-unweanedAdgKid', 'adg.kids'],
];

/** Farm Settings block. Null while held, or when the farm has no settings row. */
export function renderUnweanedAdgSettingsBlock(fs) {
  if (!isUnweanedAdgReleased() || !fs?.id) return null;
  const unitSystem = getUnitSystem();
  const unit = adgRateUnit(unitSystem);
  const defaults = resolveUnweanedAdgDefaults(fs);
  const inputs = {};
  const initial = {};
  const errorEl = el('div', { 'data-testid': 'settings-farm-unweaned-adg-error' });
  const fields = SETTINGS_SPECS.map(([species, field, testId, labelKey]) => {
    const resolvedText = formatAdgRate(defaults[species], unitSystem);
    initial[field] = resolvedText;
    const input = el('input', {
      type: 'number',
      className: 'auth-input settings-input',
      step: '0.01',
      inputmode: 'decimal',
      placeholder: formatAdgRate(UNWEANED_ADG_BUILT_IN_KG_DAY[species], unitSystem),
      'data-testid': testId,
    });
    input.value = resolvedText;
    inputs[field] = input;
    return el('div', { className: 'settings-field' }, [
      el('label', { className: 'form-label' }, [t(labelKey, { unit })]),
      input,
    ]);
  });
  return {
    el: el('div', { 'data-testid': 'settings-farm-unweaned-adg' }, [
      el('h4', {}, [t('adg.heading')]),
      el('div', { className: 'form-hint' }, [t('adg.hint')]),
      ...fields,
      errorEl,
    ]),
    read() {
      const changes = {};
      for (const [, field] of SETTINGS_SPECS) {
        const raw = inputs[field].value.trim();
        if (raw === '') {
          changes[field] = null;
          continue;
        }
        if (twoDecimals(raw) === initial[field]) {
          const stored = fs[field];
          const numeric = typeof stored === 'number' ? stored : Number(stored);
          changes[field] = isValidAdgKgDay(numeric) ? numeric : null;
          continue;
        }
        const kg = parseAdgRate(raw, unitSystem);
        if (!isValidAdgKgDay(kg)) {
          return { error: t('adg.invalidRate', { max: adgMaxRateDisplay(unitSystem), unit }) };
        }
        changes[field] = kg;
      }
      return { changes };
    },
    showError(message) {
      showAlert(errorEl, message || '');
    },
  };
}
