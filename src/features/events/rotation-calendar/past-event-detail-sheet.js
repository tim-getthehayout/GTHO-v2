/**
 * @file Past-event detail sheet on Rotation (OI-0255 Ui1+Dt1).
 *
 * Click a past block → modal/sheet over the calendar (Ui1). Shows opening +
 * closing pasture readings and key event/PW fields already on the record
 * (dates, groups, location) — Dt1. Read-only; no SQL (D0).
 *
 * OI-0283 (Scope A): open windows show "Current event" and no Post-Graze
 * section; observations match this window strictly (sourceId === pwId); a
 * DMI & Grazing section shows this paddock window's calendar metrics
 * (computePaddockWindowMetrics — same calc as the bar and List), through today
 * when open, in the farm unit (OI-0278 helper).
 */

import { el, clear } from '../../../ui/dom.js';
import { Sheet, resetSheetScrollLock, ensureSheetDOM } from '../../../ui/sheet.js';
import { t } from '../../../i18n/i18n.js';
import { getAll, getById } from '../../../data/store.js';
import { display, formatMeasure, formatPerArea } from '../../../utils/units.js';
import { getLocalTodayStr } from '../../../utils/date-utils.js';
import { formatShortDate } from '../../../utils/date-format.js';
import { getEventStartDate } from '../event-start.js';
import { previewClosedWindowWeight, weightStatusText } from '../../../calcs/past-event-weight-refresh.js';
import { openAdjustWindowWeightSheet, weightRefreshContext } from '../adjust-window-weight.js';
import { computeEventNpkToDate, formatEventNpkValue, eventNpkValue } from '../../../calcs/event-npk.js';
import { partialSuffix } from './bale-npk-display.js';
import {
  pastWindowSpan, computePaddockWindowMetrics, headRangeInWindow, formatHeadRange, headCountAtWindowEnd,
  computeEventTotalMetrics,
} from './past-window.js';

const SHEET_WRAP_ID = 'past-event-detail-sheet-wrap';
const CONTENT_ID = 'past-event-detail-sheet-content';

let sheet = null;
let lastOpen = null;

/**
 * Open/close observation for this paddock window. OI-0283: strict
 * `sourceId === pwId` — no fallback to another event's reading on the same
 * paddock (that bled a prior event's post-graze into an active window).
 * Mirrors edit-paddock-window's lookup.
 * @param {string} locationId
 * @param {string} pwId
 * @param {'open'|'close'} type
 * @returns {object|null}
 */
export function findPwObservation(locationId, pwId, type) {
  if (!pwId) return null;
  return getAll('paddockObservations')
    .find(o => o.locationId === locationId && o.type === type && o.source === 'event'
      && o.sourceId === pwId) || null;
}

/** Store rows for the calendar metric context (same sets calendar-grid passes). */
function metricCtxFromStore(today) {
  return {
    today,
    events: getAll('events'),
    paddockWindows: getAll('eventPaddockWindows'),
    groupWindows: getAll('eventGroupWindows'),
    memberships: getAll('animalGroupMemberships'),
    animals: getAll('animals'),
    animalClasses: getAll('animalClasses'),
    animalWeightRecords: getAll('animalWeightRecords'),
    calvingRecords: getAll('animalCalvingRecords'),
    animalLactationPeriods: getAll('animalLactationPeriods'),
    locations: getAll('locations'),
    observations: getAll('paddockObservations'),
    feedEntries: getAll('eventFeedEntries'),
    feedChecks: getAll('eventFeedChecks'),
    feedCheckItems: getAll('eventFeedCheckItems'),
    batches: getAll('batches'),
    feedTypes: getAll('feedTypes'),
    forageTypes: getAll('forageTypes'),
    batchNutritionalProfiles: getAll('batchNutritionalProfiles'),
  };
}

/**
 * OI-0283 B: DMI & Grazing figures for this paddock window only (Scope A),
 * from `computePaddockWindowMetrics` over the bar's span (through today when
 * open). Canonical metric values; the render formats them.
 * @returns {object|null}
 */
export function buildPwDmiStats(pw, loc, event, { today = getLocalTodayStr() } = {}) {
  if (!pw || !event) return null;
  const span = pastWindowSpan(pw, event, { today, fallbackStart: getEventStartDate(event.id) });
  if (!span || !loc) return { days: span?.days ?? null, unknown: true };
  const wm = computePaddockWindowMetrics(pw, loc, event, span, metricCtxFromStore(today));
  const raw = wm.raw || {};
  const storedKg = wm.storedFeedOnly
    ? (Number(raw.storedFeedDmiKg) || 0)
    : (raw.storedFeedDmiKg != null ? Number(raw.storedFeedDmiKg) || 0 : null);
  const pastureKg = wm.dmi; // null = unknown (OI-0253); 0 on stored-feed-only (OI-0256)
  const totalKg = pastureKg != null && storedKg != null ? pastureKg + storedKg : null;
  let pasturePct = wm.pasturePct;
  let feedPct = wm.feedPct;
  if (wm.storedFeedOnly) { pasturePct = 0; feedPct = 100; }
  // OI-0305 A: this paddock window's NPK share, straight from the same
  // window-scoped Locations call (NPK-3 acre share + OI-0276 leftover hay).
  // Unknown stays unknown (— on the sheet), never 0.
  const npkKnown = raw.npkKnown !== false && raw.nKg != null && raw.pKg != null && raw.kKg != null;
  const npk = {
    known: npkKnown,
    partial: !!raw.npkPartial,
    nKg: npkKnown ? raw.nKg : null,
    pKg: npkKnown ? raw.pKg : null,
    kKg: npkKnown ? raw.kKg : null,
    value: npkKnown ? eventNpkValue({ nKg: raw.nKg, pKg: raw.pKg, kKg: raw.kKg }) : null,
  };
  return {
    npk,
    days: span.days,
    totalKg,
    pastureKg,
    pastureKgPerHa: wm.storedFeedOnly ? (raw.hasArea ? 0 : null) : (raw.dmiPerHa ?? null),
    storedKg,
    pasturePct,
    feedPct,
    auds: wm.auds,
    audsPerHa: wm.auds != null && raw.hasArea ? (raw.audsPerHa ?? null) : null,
    // OI-0343: forage AUDs; partial when stored-feed days were left out.
    audsPartial: !!wm.audsPartial,
    audsHayNotCounted: !!raw.audsHayNotCounted,
    audsFeedCheckNeeded: wm.auds != null && !!raw.audsFeedCheckNeeded,
    hasArea: !!raw.hasArea,
    storedFeedOnly: !!wm.storedFeedOnly,
    dmiPartial: !!raw.dmiPartial,
    // OI-0285: which unknowns made it partial / — (weights OI-0249, hay F1).
    dmiWeightUnknown: !!raw.dmiWeightUnknown,
    dmiHayUnknown: !wm.storedFeedOnly && !!raw.dmiHayUnknown,
    // OI-0285 B: open event, no feed check since — hay 0 estimate (~ + note).
    dmiFeedCheckNeeded: !wm.storedFeedOnly && !!raw.dmiFeedCheckNeeded,
    dmiBasisNote: raw.dmiBasisNote || null,
  };
}

/**
 * #541 Sx2: event-total DMI & Grazing figures (2+ paddock windows), from the
 * same per-window metrics as the paddock section (one event-wide allocation).
 * Additive metrics sum; % and per-area recomputed; days = event span; head =
 * the event herd. Null on a single-paddock event.
 * @returns {object|null}
 */
export function buildEventTotalDmiStats(event, { today = getLocalTodayStr() } = {}) {
  if (!event) return null;
  const ctx = metricCtxFromStore(today);
  const eventWindows = ctx.paddockWindows.filter(w => w.eventId === event.id);
  if (eventWindows.length < 2) return null;
  const et = computeEventTotalMetrics(event, {
    eventWindows,
    locationsById: new Map(ctx.locations.map(l => [l.id, l])),
    ctx,
    today,
    fallbackStart: getEventStartDate(event.id),
  });
  if (!et) return null;
  const hr = headRangeInWindow(et.span, {
    eventGroupWindows: ctx.groupWindows.filter(gw => gw.eventId === event.id),
    groups: getAll('groups'),
    memberships: ctx.memberships,
    animals: ctx.animals,
  });
  return { ...et, headLabel: hr.unknown ? null : formatHeadRange(hr) };
}

/**
 * Build the read-only detail model for tests and render.
 * @param {{ eventId: string, paddockWindowId: string }} opts
 * @returns {object|null}
 */
export function buildPastEventDetailModel({ eventId, paddockWindowId, today = getLocalTodayStr() }) {
  const event = getById('events', eventId);
  const pw = getById('eventPaddockWindows', paddockWindowId);
  if (!event || !pw || pw.eventId !== eventId) return null;

  const loc = getById('locations', pw.locationId);
  const unitSys = getAll('operations').find(o => o.id === event.operationId)?.unitSystem
    || getAll('operations')[0]?.unitSystem
    || 'imperial';

  const groupWindows = getAll('eventGroupWindows').filter(gw => gw.eventId === eventId);
  const groups = [];
  const seen = new Set();
  for (const gw of groupWindows) {
    if (seen.has(gw.groupId)) continue;
    seen.add(gw.groupId);
    const g = getById('groups', gw.groupId);
    if (g) groups.push({ id: g.id, name: g.name });
  }

  // #466 Hd1: same head wording as the block (range when head changed, per-group lines).
  const headSpan = pastWindowSpan(pw, event, { today, fallbackStart: getEventStartDate(eventId) });
  const hr = headRangeInWindow(headSpan, {
    eventGroupWindows: groupWindows,
    groups: getAll('groups'),
    memberships: getAll('animalGroupMemberships'),
    animals: getAll('animals'),
  });
  const headAtEnd = headCountAtWindowEnd(pw, {
    eventGroupWindows: groupWindows,
    groups: getAll('groups'),
    memberships: getAll('animalGroupMemberships'),
    animals: getAll('animals'),
    today,
    event,
  }).headCount;
  const head = {
    label: (hr.unknown ? null : formatHeadRange(hr)) || `${headAtEnd} hd`,
    lines: hr.lines.map(l => l.text),
  };

  const isOpen = !(pw.dateClosed || event.dateOut);
  const openObs = findPwObservation(pw.locationId, pw.id, 'open');
  // OI-0283 A2: an open window has no post-graze yet — don't resolve one.
  const closeObs = isOpen ? null : findPwObservation(pw.locationId, pw.id, 'close');
  const startDate = getEventStartDate(eventId);
  // OI-0283 scope note: distinct paddocks on the event (a reopened paddock counts once).
  const eventPaddockCount = new Set(getAll('eventPaddockWindows')
    .filter(w => w.eventId === eventId).map(w => w.locationId).filter(Boolean)).size;

  const dmiStats = buildPwDmiStats(pw, loc, event, { today });

  return {
    eventId,
    paddockWindowId,
    locationId: pw.locationId,
    locationName: loc?.name || '—',
    groups,
    groupNames: groups.map(g => g.name).join(', ') || '—',
    head,
    dateOpened: pw.dateOpened || startDate || '—',
    timeOpened: pw.timeOpened || null,
    dateClosed: pw.dateClosed || event.dateOut || null,
    timeClosed: pw.timeClosed || event.timeOut || null,
    isOpen,
    unitSys,
    eventPaddockCount,
    dmiStats,
    eventTotalStats: buildEventTotalDmiStats(event, { today }),
    npk: computeEventNpkToDate(event, { today }),
    // OI-0305 A: this paddock window's NPK share (null when the window has no location).
    paddockNpk: dmiStats?.npk ?? null,
    // OI-0305 D: stored-feed-only (bale-grazed) window → "Bale grazed" chip.
    baleGrazed: !!pw.noPasture,
    opening: openObs ? {
      forageHeightCm: openObs.forageHeightCm ?? null,
      forageCoverPct: openObs.forageCoverPct ?? null,
      forageQuality: openObs.forageQuality ?? null,
      forageCondition: openObs.forageCondition ?? null,
      baleRingResidueCount: openObs.baleRingResidueCount ?? null,
      notes: openObs.notes ?? null,
    } : null,
    closing: closeObs ? {
      residualHeightCm: closeObs.residualHeightCm ?? null,
      recoveryMinDays: closeObs.recoveryMinDays ?? null,
      recoveryMaxDays: closeObs.recoveryMaxDays ?? null,
      notes: closeObs.notes ?? null,
    } : null,
  };
}

function dash(v) {
  return v == null || v === '' ? '—' : String(v);
}

function formatHeight(cm, unitSys) {
  if (cm == null) return '—';
  return display(cm, 'length', unitSys, 1);
}

function formatCondition(cond) {
  if (!cond) return '—';
  const key = `event.condition${cond.charAt(0).toUpperCase()}${cond.slice(1)}`;
  const label = t(key);
  return label === key ? cond : label;
}

function formatDateTime(date, time) {
  if (!date || date === '—') return '—';
  return time ? `${date} ${time}` : date;
}

function row(label, value, testid) {
  return el('div', {
    className: 'past-event-detail__row',
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      flexWrap: 'wrap', // #541 Sx2: long values wrap on a phone-width sheet (no sideways scroll)
      gap: '4px 12px',
      padding: '6px 0',
      borderBottom: '1px solid var(--border)',
      fontSize: '14px',
    },
    'data-testid': testid,
  }, [
    el('span', { style: { color: 'var(--text2)' } }, [label]),
    el('span', {
      style: { fontWeight: '500', textAlign: 'right', marginLeft: 'auto', minWidth: 0, overflowWrap: 'anywhere' },
      'data-testid': `${testid}-value`,
    }, [value]),
  ]);
}

/**
 * OI-0291: hide the NPK row when the event has no group windows.
 * OI-0305 A: on a multi-paddock event the event figure is labeled "whole event".
 */
function appendEventNpkRow(contentEl, model, testid, { label } = {}) {
  const npk = model.npk;
  if (!npk?.hasGroups) return;
  const fmt = formatEventNpkValue(npk, model.unitSys, label ? { label } : undefined);
  const node = row(fmt.label, fmt.text, testid);
  if (fmt.hover) node.setAttribute('title', fmt.hover);
  contentEl.appendChild(node);
}

/**
 * OI-0305 A: this paddock window's own NPK share (Locations path) as the
 * primary NPK row of the paddock section. Unknown → "—"; partial → the
 * Locations "(partial)" marker. Shown only on 2+ paddock events with groups.
 */
function appendPaddockNpkRow(contentEl, model, testid) {
  const p = model.paddockNpk;
  if (!p || !model.npk?.hasGroups) return;
  const label = t('event.detailNpkPaddock');
  if (!p.known) {
    contentEl.appendChild(row(label, '—', testid));
    return;
  }
  const fmt = formatEventNpkValue(p, model.unitSys, { label });
  const node = row(label, fmt.text + partialSuffix({ npkPartial: p.partial }), testid);
  if (fmt.hover) node.setAttribute('title', fmt.hover);
  contentEl.appendChild(node);
}

function sectionTitle(text, testid) {
  return el('h3', {
    style: {
      fontSize: '14px',
      fontWeight: '600',
      margin: '16px 0 8px',
      color: 'var(--text)',
    },
    'data-testid': testid,
  }, [text]);
}

const SHEET_SHELL = {
  wrapId: SHEET_WRAP_ID,
  wrapTestId: 'past-event-detail-sheet',
  backdropTestId: 'past-event-detail-backdrop',
  panelTestId: 'past-event-detail-panel',
  onBackdropClick: () => closePastEventDetailSheet(),
  panelChildren: () => [
    el('div', { className: 'sheet-handle' }),
    el('div', { id: CONTENT_ID }),
  ],
};

function renderContent(model) {
  const contentEl = document.getElementById(CONTENT_ID);
  if (!contentEl) return;
  clear(contentEl);

  contentEl.appendChild(el('h2', {
    style: { fontSize: '18px', fontWeight: '600', marginBottom: 'var(--space-4)' },
    'data-testid': 'past-event-detail-title',
  }, [t(model.isOpen ? 'event.currentEventDetail' : 'event.pastEventDetail')]));

  // Key event / PW fields (Dt1): location, groups, dates
  contentEl.appendChild(sectionTitle(t('event.pastEventFields'), 'past-event-detail-fields-heading'));
  const locationRow = row(t('event.location'), model.locationName, 'past-event-detail-location');
  if (model.baleGrazed) {
    // OI-0305 D: display-only chip next to the paddock name of a stored-feed-only window.
    locationRow.querySelector('[data-testid="past-event-detail-location-value"]').appendChild(el('span', {
      style: {
        marginLeft: '8px', padding: '1px 8px', borderRadius: '10px', fontSize: '11px', fontWeight: '500',
        background: 'var(--tint-tan)', color: 'var(--on-tint-tan)',
      },
      'data-testid': 'past-event-detail-bale-grazed-chip',
    }, [t('event.baleGrazedPrefix')]));
  }
  contentEl.appendChild(locationRow);
  contentEl.appendChild(row(t('event.groups'), model.groupNames, 'past-event-detail-groups'));
  if (model.head) {
    contentEl.appendChild(row(t('event.headCount'), model.head.label, 'past-event-detail-head'));
    model.head.lines.forEach((line, i) => {
      contentEl.appendChild(noteLine(line, `past-event-detail-head-group-${i}`));
    });
  }
  contentEl.appendChild(row(
    t('event.dateOpened'),
    formatDateTime(model.dateOpened, model.timeOpened),
    'past-event-detail-opened',
  ));
  contentEl.appendChild(row(
    t('event.dateClosed'),
    model.isOpen ? t('event.active') : formatDateTime(model.dateClosed, model.timeClosed),
    'past-event-detail-closed',
  ));

  appendGroupWeights(contentEl, model);

  // Opening (pre-graze) readings
  contentEl.appendChild(sectionTitle(t('event.preGrazeObs'), 'past-event-detail-opening-heading'));
  if (!model.opening) {
    contentEl.appendChild(el('div', {
      style: { fontSize: '13px', color: 'var(--text2)', padding: '4px 0' },
      'data-testid': 'past-event-detail-opening-empty',
    }, [t('event.noObservations')]));
  } else {
    const o = model.opening;
    contentEl.appendChild(row(
      t('event.forageHeight'),
      formatHeight(o.forageHeightCm, model.unitSys),
      'past-event-detail-opening-height',
    ));
    contentEl.appendChild(row(
      t('event.forageCover'),
      o.forageCoverPct != null ? `${o.forageCoverPct}%` : '—',
      'past-event-detail-opening-cover',
    ));
    contentEl.appendChild(row(
      t('event.forageQuality'),
      dash(o.forageQuality),
      'past-event-detail-opening-quality',
    ));
    contentEl.appendChild(row(
      t('event.forageCondition'),
      formatCondition(o.forageCondition),
      'past-event-detail-opening-condition',
    ));
    contentEl.appendChild(row(
      t('event.residualBaleRings'),
      dash(o.baleRingResidueCount),
      'past-event-detail-opening-bale-rings',
    ));
    contentEl.appendChild(row(
      t('event.notes'),
      dash(o.notes),
      'past-event-detail-opening-notes',
    ));
  }

  // Closing (post-graze) readings — OI-0283 A2: hidden while the window is open.
  if (!model.isOpen) {
    contentEl.appendChild(sectionTitle(t('event.postGrazeObs'), 'past-event-detail-closing-heading'));
  }
  if (model.isOpen) {
    // Current event: no Post-Graze section.
  } else if (!model.closing) {
    contentEl.appendChild(el('div', {
      style: { fontSize: '13px', color: 'var(--text2)', padding: '4px 0' },
      'data-testid': 'past-event-detail-closing-empty',
    }, [t('event.postGrazeEmpty')]));
  } else {
    const c = model.closing;
    contentEl.appendChild(row(
      t('event.residualHeight'),
      formatHeight(c.residualHeightCm, model.unitSys),
      'past-event-detail-closing-residual',
    ));
    contentEl.appendChild(row(
      t('event.recoveryMinDays'),
      dash(c.recoveryMinDays),
      'past-event-detail-closing-recovery-min',
    ));
    contentEl.appendChild(row(
      t('event.recoveryMaxDays'),
      dash(c.recoveryMaxDays),
      'past-event-detail-closing-recovery-max',
    ));
    contentEl.appendChild(row(
      t('event.notes'),
      dash(c.notes),
      'past-event-detail-closing-notes',
    ));
  }

  renderDmiSection(contentEl, model);

  contentEl.appendChild(el('div', {
    style: { marginTop: '20px', display: 'flex', justifyContent: 'flex-end' },
  }, [
    el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'past-event-detail-close',
      onClick: () => closePastEventDetailSheet(),
    }, [t('action.close')]),
  ]));
}

function noteLine(text, testid) {
  return el('div', {
    style: { fontSize: '12px', color: 'var(--text2)', padding: '4px 0' },
    'data-testid': testid,
  }, [text]);
}

/** OI-0283 B: DMI & Grazing section (this paddock window only). */
function renderDmiSection(contentEl, model) {
  const s = model.dmiStats;
  if (!s) return;
  const us = model.unitSys;
  const title = el('h3', {
    style: { fontSize: '14px', fontWeight: '600', margin: '16px 0 8px', color: 'var(--text)' },
    'data-testid': 'past-event-detail-dmi-heading',
  }, [
    t('event.dmiGrazing'),
    model.isOpen ? el('span', {
      style: { fontSize: '12px', fontWeight: '400', color: 'var(--text2)', marginLeft: '6px' },
      'data-testid': 'past-event-detail-dmi-through-today',
    }, [`· ${t('event.throughToday')}`]) : null,
  ].filter(Boolean));
  contentEl.appendChild(title);

  if (model.eventPaddockCount > 1) {
    contentEl.appendChild(noteLine(
      t('event.thisPaddockOnly', { n: model.eventPaddockCount }),
      'past-event-detail-dmi-scope-note',
    ));
  }

  renderDmiRows(contentEl, s, us, 'past-event-detail-dmi');
  if (s.dmiBasisNote) contentEl.appendChild(noteLine(s.dmiBasisNote, 'past-event-detail-dmi-basis'));
  // OI-0291: on a single-paddock event this section is the event total, so NPK sits here.
  if (!model.eventTotalStats) appendEventNpkRow(contentEl, model, 'past-event-detail-dmi-npk');
  // OI-0305 A: on a multi-paddock event the paddock section carries its own NPK share.
  else appendPaddockNpkRow(contentEl, model, 'past-event-detail-dmi-npk-paddock');

  // #541 Sx2: event total directly below the (unchanged) paddock section.
  const e = model.eventTotalStats;
  if (e) {
    contentEl.appendChild(el('h4', {
      className: 'past-event-detail__event-total-heading',
      style: { fontSize: '13px', fontWeight: '600', margin: '12px 0 4px', color: 'var(--text)', overflowWrap: 'anywhere' },
      'data-testid': 'past-event-detail-event-total-heading',
    }, [
      t('event.eventTotalNPaddocks', { n: e.paddockCount }),
      model.isOpen ? el('span', {
        style: { fontSize: '12px', fontWeight: '400', color: 'var(--text2)', marginLeft: '6px' },
        'data-testid': 'past-event-detail-event-total-through-today',
      }, [`· ${t('event.throughToday')}`]) : null,
    ].filter(Boolean)));
    renderDmiRows(contentEl, e, us, 'past-event-detail-event-total');
    // OI-0291: event-level NPK (not a paddock share) after the last event-total DMI row.
    appendEventNpkRow(contentEl, model, 'past-event-detail-event-total-npk', {
      label: t('event.detailNpkWholeEvent', { n: e.paddockCount }),
    });
  }
}

/** DMI & Grazing field rows (paddock section and #541 Sx2 event total share them). */
function renderDmiRows(contentEl, s, us, prefix) {
  const partial = s.dmiPartial || s.dmiFeedCheckNeeded ? '~' : '';
  const dm = (kg) => (kg == null ? '—' : `${partial}${formatMeasure(kg, 'weight', { unitSystem: us })} DM`);
  const pct = (v) => (v == null ? '—%' : `${Math.round(v)}%`);
  const storedDm = (kg) => (kg == null ? '—' : `${formatMeasure(kg, 'weight', { unitSystem: us })} DM`);

  contentEl.appendChild(row(t('event.detailTotalDmi'), dm(s.totalKg), `${prefix}-total`));
  contentEl.appendChild(row(
    t('event.detailPastureDmi'),
    `${dm(s.pastureKg)} · ${pct(s.pasturePct)}`,
    `${prefix}-pasture`,
  ));
  if (s.hasArea) {
    contentEl.appendChild(row(
      t('event.detailPastureDmiPerArea'),
      s.pastureKgPerHa == null ? '—' : `${partial}${formatPerArea(s.pastureKgPerHa, 'weight', { unitSystem: us })}`,
      `${prefix}-pasture-per-area`,
    ));
  }
  contentEl.appendChild(row(
    t('event.detailStoredFeedDmi'),
    `${storedDm(s.storedKg)} · ${pct(s.feedPct)}`,
    `${prefix}-stored`,
  ));
  // OI-0343: forage AUDs ("~" on a pending-check estimate, " (partial)" when days were left out).
  const audMark = s.audsFeedCheckNeeded ? '~' : '';
  const audPartial = s.audsPartial ? t('locations.partial') : '';
  const audsRow = row(
    t('event.detailAuds'),
    s.auds == null ? '—' : `${audMark}${formatMeasure(s.auds, 'count', { unitSystem: us, decimals: 0 })}${audPartial}`,
    `${prefix}-auds`,
  );
  audsRow.title = t('event.detailAudsDefinition');
  contentEl.appendChild(audsRow);
  if (s.hasArea) {
    const perAreaRow = row(
      t('event.detailAudsPerArea'),
      s.audsPerHa == null ? '—' : `${audMark}${formatPerArea(s.audsPerHa, 'count', { unitSystem: us })}${audPartial}`,
      `${prefix}-auds-per-area`,
    );
    perAreaRow.title = t('event.detailAudsPerAreaDefinition', { area: us === 'metric' ? 'hectare' : 'acre' });
    contentEl.appendChild(perAreaRow);
  }
  contentEl.appendChild(row(t('event.detailDays'), s.days == null ? '—' : String(s.days), `${prefix}-days`));
  // OI-0285: weight note only when weights caused it; hay note when hay was not counted.
  if (s.dmiPartial && s.dmiWeightUnknown) {
    contentEl.appendChild(noteLine(t('event.detailDmiPartial'), `${prefix}-partial`));
  }
  if (s.dmiFeedCheckNeeded) {
    contentEl.appendChild(noteLine(t('event.dmiFeedCheckNeeded'), `${prefix}-feed-check`));
  }
  if (s.dmiHayUnknown) contentEl.appendChild(noteLine(t('event.dmiHayNotCounted'), `${prefix}-hay`));
  // OI-0343: why AUDs are partial (the pending line only when DMI has not already said it).
  if (s.audsPartial) contentEl.appendChild(noteLine(t('event.audsPartial'), `${prefix}-auds-partial`));
  if (s.audsHayNotCounted && !s.dmiHayUnknown) {
    contentEl.appendChild(noteLine(t('event.dmiHayNotCounted'), `${prefix}-auds-hay`));
  }
  if (s.audsFeedCheckNeeded && !s.dmiFeedCheckNeeded) {
    contentEl.appendChild(noteLine(t('event.dmiFeedCheckNeeded'), `${prefix}-auds-feed-check`));
  }
}

function groupLabel(groupId) {
  return getById('groups', groupId)?.name || t('event.unnamedGroup');
}

/** Closed group windows of this event, with Adjust weights. Omitted when none are closed. */
function appendGroupWeights(contentEl, model) {
  const windows = getAll('eventGroupWindows')
    .filter((gw) => gw.eventId === model.eventId && gw.dateLeft != null)
    .sort((a, b) => String(a.dateJoined || '').localeCompare(String(b.dateJoined || ''))
      || groupLabel(a.groupId).localeCompare(groupLabel(b.groupId)));
  if (!windows.length) return;
  contentEl.appendChild(sectionTitle(t('event.adjustWeights.sectionTitle'), 'past-event-weight-heading'));
  const ctx = weightRefreshContext(model.unitSys);
  for (const gw of windows) {
    const preview = previewClosedWindowWeight(gw, ctx);
    if (!preview) continue;
    const joined = formatShortDate(preview.dateJoined);
    const left = formatShortDate(preview.dateLeft);
    const weight = formatMeasure(preview.savedAvgWeightKg, 'weight', { unitSystem: model.unitSys });
    contentEl.appendChild(el('div', {
      'data-testid': `past-event-weight-row-${gw.id}`,
      style: { padding: '8px 0', borderBottom: '1px solid var(--border)', fontSize: '14px' },
    }, [
      el('div', { style: { fontWeight: '600' } }, [preview.groupName]),
      el('div', { style: { fontSize: '13px', color: 'var(--text2)' } }, [
        t('event.adjustWeights.rowMeta', {
          joined, left, head: preview.headCount, weight,
        }),
      ]),
      el('div', { 'data-testid': `past-event-weight-status-${gw.id}` }, [
        weightStatusText(preview.status),
      ]),
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-xs',
        'data-testid': `past-event-adjust-weights-${gw.id}`,
        'aria-label': t('event.adjustWeights.adjustAria', {
          group: preview.groupName, joined, left,
        }),
        onClick: () => openAdjustWindowWeightSheet(gw, {
          unitSystem: model.unitSys,
          onSaved: () => refreshOpenPastEventDetailSheet(),
        }),
      }, [t('event.adjustWeights.adjustButton')]),
    ]));
  }
}

function refreshOpenPastEventDetailSheet() {
  if (!lastOpen || !sheet?.isOpen()) return;
  const model = buildPastEventDetailModel(lastOpen);
  if (model) renderContent(model);
}

/**
 * Open the past-event detail sheet (Ui1).
 * @param {{ eventId: string, paddockWindowId: string }} opts
 */
export function openPastEventDetailSheet({ eventId, paddockWindowId }) {
  const model = buildPastEventDetailModel({ eventId, paddockWindowId });
  if (!model) return;
  lastOpen = { eventId, paddockWindowId };
  ensureSheetDOM(SHEET_SHELL);
  if (!sheet) sheet = new Sheet(SHEET_WRAP_ID);
  renderContent(model);
  sheet.open(model);
}

/** Close the past-event detail sheet. */
export function closePastEventDetailSheet() {
  if (sheet) sheet.close();
}

/** @returns {boolean} */
export function isPastEventDetailSheetOpen() {
  return sheet ? sheet.isOpen() : false;
}

/** Test helper: tear down sheet DOM + scroll lock. */
export function resetPastEventDetailSheet() {
  if (sheet && sheet.isOpen()) sheet.close();
  sheet = null;
  lastOpen = null;
  const wrap = document.getElementById(SHEET_WRAP_ID);
  if (wrap) wrap.remove();
  resetSheetScrollLock();
}
