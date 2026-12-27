import { feedSnapshot, isStampedFeedRow, dmKg } from '../../calcs/primitives/feed-dm.js';
import { isResidualRow } from '../../calcs/feed-residual.js';
import { npkPriceRow, npkValue } from '../../calcs/primitives/prices.js';
/** @file Reports screen — CP-48 through CP-51, CP-54. Report tabs (the calculation reference moved to Settings → Tools → Calculations, OI-0297). */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getById } from '../../data/store.js';
import { getCalcByName } from '../../utils/calc-registry.js';
import { display, formatMeasure, formatPerArea } from '../../utils/units.js';
import { fertilizerHover, ELEMENTAL_SUFFIX } from '../../calcs/fertilizer-equivalents.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { getLiveWindowHeadCount, getLiveWindowAvgWeight, groupDayDmi } from '../../calcs/window-helpers.js';
import { consumePendingReportsTab, registerReportRouteKeys } from './report-tab-state.js';
import { deriveBullExposureIntervals, damsDueWithin } from '../../calcs/bull-exposure.js';
import { renderStoredFeedReportTab } from './stored-feed-report.js';
import { renderFarmNutrientBalanceTab } from './farm-nutrient-balance.js';
import { renderResponseTab } from './fertility-response-report.js';
import { renderHayHarvestedTab } from './hay-harvested-report.js';
import { renderMapDataReport } from './map-data-report.js';
import { renderDmiByGroupReport } from './dmi-by-group-report.js';
import { renderDmiByAnimalReport } from './dmi-by-animal-report.js';
import { renderDmiForecastReport } from './dmi-forecast-report.js';
import { renderStoredFeedInventoryReport } from './stored-feed-inventory-report.js';
import { renderLocationReport } from './location-report.js';
import { renderStoredFeedTraceReport } from './stored-feed-trace-report.js';
import { formatShortDate } from '../../utils/date-format.js';
import { openPregWorksheet } from '../animals/preg-worksheet.js';
import { isCertificationCaptureReleased, isCertificationRecordsReleased } from '../../data/schema-release.js';
import { renderTreatmentsCertSection } from './cert-columns.js';
import { renderDeclaredGrazingSeasonsSection, renderSupplementLogReportSection } from './cert-records.js';
import { renderCertificationCalloutsSection } from './cert-callouts.js';
import { renderCertifierPacketReport } from './certifier-packet.js';
import {
  buildLocationMetricRows, defaultMetricWindow, residualNpkNote,
} from '../events/rotation-calendar/location-metrics.js';

/** Active tab state lives in report-tab-state.js (#377: the Feed card can pre-select a tab). */

const TABS = [
  { key: 'feed',      labelKey: 'reports.tabFeed' },
  { key: 'dmiByGroup', labelKey: 'reports.tabDmiByGroup' },
  { key: 'dmiByAnimal', labelKey: 'reports.tabDmiByAnimal' },
  { key: 'dmiForecast', labelKey: 'reports.tabDmiForecast' },
  { key: 'storedFeed', labelKey: 'reports.tabStoredFeed' },
  { key: 'npk',       labelKey: 'reports.tabNpk' },
  { key: 'farmBalance', labelKey: 'reports.tabFarmNutrientBalance' },
  { key: 'response',  labelKey: 'reports.tabResponse' },
  { key: 'mapData',   labelKey: 'reports.tabMapData' },
  { key: 'locationReport', labelKey: 'reports.tabLocationReport' },
  { key: 'hayHarvested', labelKey: 'reports.tabHayHarvested' },
  { key: 'storedFeedInventory', labelKey: 'reports.tabStoredFeedInventory' },
  { key: 'storedFeedTrace', labelKey: 'reports.tabStoredFeedTrace' },
  { key: 'animals',   labelKey: 'reports.tabAnimals' },
  { key: 'season',    labelKey: 'reports.tabSeason' },
  { key: 'certifier-packet', labelKey: 'cert.packet.cardTitle' },
  { key: 'surveys',   labelKey: 'reports.tabSurveys' },
  { key: 'weaning',   labelKey: 'reports.tabWeaning' },
];

// ---------------------------------------------------------------------------
// Main render
// ---------------------------------------------------------------------------

/** Reports hub categories (Phase 0). Keys are the existing tab keys, so old links map 1:1. */
const HUB_CATEGORIES = [
  { key: 'feedIntake', labelKey: 'reports.categoryFeedIntake', cards: ['feed', 'dmiByGroup', 'dmiByAnimal', 'dmiForecast'] },
  { key: 'storedFeedHarvest', labelKey: 'reports.categoryStoredFeedHarvest', cards: ['storedFeed', 'hayHarvested', 'storedFeedInventory', 'storedFeedTrace'] },
  { key: 'landNutrients', labelKey: 'reports.categoryLandNutrients', cards: ['npk', 'farmBalance', 'response', 'mapData', 'locationReport'] },
  { key: 'animals', labelKey: 'reports.categoryAnimals', cards: ['animals', 'season', 'certifier-packet', 'surveys', 'weaning'] },
];

/** Every report key that has its own `#/reports/<key>` route. */
export const REPORT_ROUTE_KEYS = TABS.map(tab => tab.key);
registerReportRouteKeys(REPORT_ROUTE_KEYS);

function recordsReleased(options) {
  return options?.certRecordsReleased ?? isCertificationRecordsReleased();
}

function isReportKey(key) {
  return typeof key === 'string' && REPORT_ROUTE_KEYS.includes(key);
}

export function reportRouteHash(key) {
  return `#/reports/${key}`;
}

/** `?tab=<key>` from the current hash query (the router strips it before matching). */
function tabFromHashQuery() {
  const raw = window.location.hash || '';
  const q = raw.indexOf('?');
  if (q < 0) return null;
  return new URLSearchParams(raw.slice(q + 1)).get('tab');
}

/** Existing per-tab content, unchanged from the tabbed Reports screen. */
function renderReportContent(key, options = {}) {
  switch (key) {
    case 'feed':      return renderFeedDmiTab();
    case 'storedFeed': return renderStoredFeedReportTab();
    case 'npk':       return renderNpkTab();
    case 'farmBalance': return renderFarmNutrientBalanceTab();
    case 'response':  return renderResponseTab();
    case 'hayHarvested': return renderHayHarvestedTab();
    case 'mapData': return renderMapDataReport();
    case 'locationReport': return renderLocationReport();
    case 'dmiByGroup': return renderDmiByGroupReport();
    case 'dmiByAnimal': return renderDmiByAnimalReport();
    case 'dmiForecast': return renderDmiForecastReport();
    case 'storedFeedInventory': return renderStoredFeedInventoryReport();
    case 'storedFeedTrace': return renderStoredFeedTraceReport();
    case 'animals':   return renderAnimalsTab();
    case 'season':    return renderSeasonTab();
    case 'certifier-packet':
      if (!recordsReleased(options)) return renderPlaceholderTab('Certifier audit packet');
      return renderCertifierPacketReport(options);
    case 'surveys':   return renderPlaceholderTab('Pasture Surveys');
    case 'weaning':   return renderPlaceholderTab('Weaning');
    default:          return null;
  }
}

/**
 * Route for `#/reports`: the Reports hub. Old links still land on their report:
 * a pending tab set by `setReportsTab` since the last hub render (one shot), or
 * a `#/reports?tab=<key>` bookmark, opens `#/reports/<key>` via replaceState.
 */
export function renderReportsScreen(container, options = {}) {
  const pending = consumePendingReportsTab();
  const queryTab = tabFromHashQuery();
  const target = isReportKey(pending) ? pending : (isReportKey(queryTab) ? queryTab : null);
  if (target) {
    window.history.replaceState(window.history.state, '', reportRouteHash(target));
    renderReportPage(container, target, options);
    return;
  }
  renderReportsHub(container, options);
}

function renderReportsHub(container, options = {}) {
  const showPacket = recordsReleased(options);
  container.appendChild(el('h1', { className: 'screen-heading' }, [t('nav.reports')]));
  const hub = el('div', { className: 'reports-hub', 'data-testid': 'reports-hub' });
  for (const cat of HUB_CATEGORIES) {
    const section = el('section', {
      className: 'reports-hub-category',
      'data-testid': `reports-hub-category-${cat.key}`,
    }, [
      el('h2', { className: 'species-header reports-hub-category-title' }, [t(cat.labelKey)]),
    ]);
    const grid = el('div', { className: 'reports-hub-grid' });
    for (const key of cat.cards) {
      if (key === 'certifier-packet' && !showPacket) continue;
      const tab = TABS.find(x => x.key === key);
      grid.appendChild(el('a', {
        href: reportRouteHash(key),
        className: 'card reports-hub-card',
        'data-testid': `reports-card-${key}`,
        'data-report-key': key,
      }, [t(tab.labelKey)]));
    }
    section.appendChild(grid);
    hub.appendChild(section);
  }
  container.appendChild(hub);
}

/** One report page: `‹ Reports` back link, the Reports heading, then the unchanged report content. */
export function renderReportPage(container, key, options = {}) {
  container.appendChild(el('a', {
    href: '#/reports',
    className: 'reports-back-link',
    'data-testid': 'reports-back-link',
    onClick: (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      const oldURL = window.location.href;
      window.history.replaceState(window.history.state, '', '#/reports');
      const HashChange = globalThis.HashChangeEvent;
      const event = typeof HashChange === 'function'
        ? new HashChange('hashchange', { oldURL, newURL: window.location.href })
        : new Event('hashchange');
      window.dispatchEvent(event);
    },
  }, [t('reports.backToReports')]));
  container.appendChild(el('h1', { className: 'screen-heading' }, [t('nav.reports')]));
  const contentEl = el('div', {
    className: 'reports-page',
    'data-testid': 'reports-tab-content',
    'data-report-key': key,
    style: { minHeight: '200px' },
  });
  const content = renderReportContent(key, options);
  if (content) contentEl.appendChild(content);
  container.appendChild(contentEl);
}

/** Render function for the exact route `#/reports/<key>`. */
export function renderReportRoute(key) {
  return function renderReportRouteForKey(container) {
    // A direct report route supersedes any pending tab left by an old-link caller.
    consumePendingReportsTab();
    renderReportPage(container, key);
  };
}

// ---------------------------------------------------------------------------
// Placeholder tabs (CP-54: Pasture Surveys, Weaning — pending implementation)
// ---------------------------------------------------------------------------

function renderPlaceholderTab(tabName) {
  return el('div', {
    'data-testid': `reports-placeholder-${tabName.toLowerCase().replace(/\s+/g, '-')}`,
    style: { padding: 'var(--space-8)', textAlign: 'center' },
  }, [
    el('p', { style: { color: 'var(--text2)' } }, [
      `${tabName} reports coming soon.`,
    ]),
  ]);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function statCard(label, value, testId) {
  return el('div', {
    className: 'card',
    'data-testid': testId,
    style: { padding: '12px 16px', marginBottom: 'var(--space-3)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  }, [
    el('span', { style: { color: 'var(--text2)', fontSize: '13px' } }, [label]),
    el('span', { style: { fontWeight: '700', fontSize: '15px' } }, [value]),
  ]);
}

function sectionHeading(text) {
  return el('div', { className: 'species-header', style: { marginTop: 'var(--space-4)' } }, [text]);
}

function emptyState(msgKey) {
  return el('p', { className: 'form-hint', style: { fontStyle: 'italic' } }, [t(msgKey)]);
}

// ---------------------------------------------------------------------------
// CP-48: Feed & DMI tab
// ---------------------------------------------------------------------------

/** #615 F1: report DM totals use the shared stamped-row rule instead of `fe.kind` alone. */
export function reportFeedEntryTotals(feedEntries, batches, checks = []) {
  let totalDmKg = 0;
  let unknownPoolDm = false;
  const costEntries = [];
  const batchMap = new Map((batches || []).map(b => [b.id, b]));
  for (const fe of feedEntries || []) {
    if (isResidualRow(fe, { checks, entries: feedEntries })) continue;
    const batch = batchMap.get(fe.batchId);
    if (isStampedFeedRow(fe)) {
      const snap = feedSnapshot(fe, batches);
      if (snap.weight != null && snap.dmPct != null) {
        totalDmKg += dmKg((fe.kind === 'pool_removal' ? -1 : 1) * Number(fe.quantity), snap) ?? 0;
      } else {
        unknownPoolDm = true;
      }
      if (fe.kind === 'inventory_feeding' || (!fe.kind && batch)) {
        costEntries.push({ qtyUnits: fe.quantity, costPerUnit: batch?.costPerUnit ?? 0 });
      }
    } else if (batch) {
      // Legacy unstamped row: weight defaults to 1 and DM % to 0 here only (feed.dmKg).
      totalDmKg += dmKg(Number(fe.quantity), { weight: batch.weightPerUnitKg ?? 1, dmPct: batch.dmPct ?? 0 }) ?? 0;
      costEntries.push({ qtyUnits: fe.quantity, costPerUnit: batch.costPerUnit ?? 0 });
    }
  }
  return { totalDmKg, unknownPoolDm, costEntries };
}

function renderFeedDmiTab() {
  const wrap = el('div', { 'data-testid': 'reports-feed-dmi' });

  const feedEntries = getAll('eventFeedEntries');
  const batches = getAll('batches');
  const events = getAll('events');
  const groupWindows = getAll('eventGroupWindows');
  const animalClasses = getAll('animalClasses');
  const memberships = getAll('animalGroupMemberships');
  const animals = getAll('animals');
  const animalWeightRecords = getAll('animalWeightRecords');
  const calvingRecords = getAll('animalCalvingRecords');
  const animalLactationPeriods = getAll('animalLactationPeriods');
  const todayStr = getLocalTodayStr();
  const unitSys = getUnitSystem();

  const dmi2 = getCalcByName('DMI-2');
  const cst1 = getCalcByName('CST-1');

  if (!feedEntries.length) {
    wrap.appendChild(emptyState('reports.noFeedData'));
    const supplementEarly = renderSupplementLogReportSection({ certRecordsReleased: isCertificationRecordsReleased() });
    if (supplementEarly) wrap.appendChild(supplementEarly);
    return wrap;
  }

  // Totals
  let totalCost = 0;
  const feedChecks = getAll('eventFeedChecks');
  const { totalDmKg, unknownPoolDm, costEntries } = reportFeedEntryTotals(feedEntries, batches, feedChecks);

  if (cst1) {
    totalCost = cst1.fn({ entries: costEntries });
  }

  wrap.appendChild(sectionHeading(t('reports.totals')));
  wrap.appendChild(statCard(
    t('reports.totalFeedDelivered'),
    `${feedEntries.filter(row=>row.kind ? row.kind==='inventory_feeding' : row.entryType!=='removal').length} ${t('reports.deliveries')}`,
    'reports-feed-total-deliveries',
  ));
  wrap.appendChild(statCard(
    t('reports.totalDmConsumed'),
    unknownPoolDm ? '—' : `${display(totalDmKg, 'weight', unitSys, 1)} DM`,
    'reports-feed-total-dm',
  ));
  wrap.appendChild(statCard(
    t('reports.totalFeedCost'),
    `$${totalCost.toFixed(2)}`,
    'reports-feed-total-cost',
  ));

  // Group-by-group DMI breakdown
  wrap.appendChild(sectionHeading(t('reports.dmiByGroup')));

  const groupsWithEntries = new Map(); // groupId → { name, totalDmiKgPerDay }

  for (const event of events) {
    const gws = groupWindows.filter(gw => gw.eventId === event.id);
    for (const gw of gws) {
      const group = getById('groups', gw.groupId);
      if (!group) continue;
      const now = gw.dateLeft || event.dateOut || todayStr;
      const liveHead = getLiveWindowHeadCount(gw, { memberships, animals, now });
      const liveAvg = getLiveWindowAvgWeight(gw, { memberships, animals, animalClasses, animalWeightRecords, now });

      let groupDmi = 0;
      if (dmi2) {
        // OI-0279: per-class DMI % from the group's member mix.
        groupDmi = groupDayDmi(gw, now, { memberships, animals, animalClasses, animalWeightRecords, calvingRecords, animalLactationPeriods, head: liveHead, avgWeightKg: liveAvg }).kg;
      }

      const existing = groupsWithEntries.get(gw.groupId);
      if (existing) {
        existing.totalDmiKgPerDay += groupDmi;
      } else {
        groupsWithEntries.set(gw.groupId, { name: group.name, totalDmiKgPerDay: groupDmi });
      }
    }
  }

  if (groupsWithEntries.size === 0) {
    wrap.appendChild(emptyState('reports.noGroupData'));
  } else {
    for (const [groupId, info] of groupsWithEntries) {
      wrap.appendChild(statCard(
        info.name,
        `${display(info.totalDmiKgPerDay, 'weight', unitSys, 1)}/day DMI target`,
        `reports-feed-group-${groupId}`,
      ));
    }
  }

  const supplementSection = renderSupplementLogReportSection({ certRecordsReleased: isCertificationRecordsReleased() });
  if (supplementSection) wrap.appendChild(supplementSection);

  return wrap;
}

// OI-0301: the device-remembered Locations period (Pb, `gtho_v2_locations_metric_window`
// in calendar-state.js). Read from device storage, not the in-memory calendar state,
// because that state is only restored from storage when Locations mounts
// (`readStateFromUrl`), so a Reports visit before Locations would miss the pick.
const LOCATIONS_METRIC_WINDOW_KEY = 'gtho_v2_locations_metric_window';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function readRememberedLocationsWindow() {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(LOCATIONS_METRIC_WINDOW_KEY) ?? 'null');
    if (saved && ISO_DATE_RE.test(saved.start) && ISO_DATE_RE.test(saved.end) && saved.end >= saved.start) {
      return { start: saved.start, end: saved.end };
    }
  } catch { /* device storage unavailable or malformed → farm season */ }
  return null;
}

/**
 * OI-0301: Reports → NPK window = the Locations window: the device-remembered
 * Locations pick, else the farm season containing today (`defaultMetricWindow`).
 * Reports has no picker of its own (CALCS brief §13).
 */
export function reportsNpkWindow(today = getLocalTodayStr(), farmSettings = null) {
  return readRememberedLocationsWindow() ?? defaultMetricWindow(today, farmSettings);
}

/** Store rows `buildLocationMetricRows` reads (same sets the Locations grid passes). */
function locationMetricsCtxFromStore(windowStart, windowEnd, today, farmSettings) {
  return {
    windowStart,
    windowEnd,
    today,
    farmSettings,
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

// ---------------------------------------------------------------------------
// CP-49: NPK Fertility tab — OI-0301: per-paddock N/P/K from the Locations rows
// (`buildLocationMetricRows`), so Reports and Locations show one NPK per paddock.
// ---------------------------------------------------------------------------

function renderNpkTab() {
  const wrap = el('div', { 'data-testid': 'reports-npk' });

  const soilTests = getAll('soilTests');
  const npkPrices = getAll('npkPriceHistory');
  const todayStr = getLocalTodayStr();
  const farmSettings = getAll('farmSettings')[0] || null;

  // Current NPK prices: the newest price row (prices.npk, Tim Q1 A).
  const currentPrices = npkPriceRow(npkPrices);

  // OI-0301: same rows, same window as Locations (open + closed events, area-weighted
  // daily share, leftover hay per OI-0276). No closed-event / equal-share loop.
  const { start: windowStart, end: windowEnd } = reportsNpkWindow(todayStr, farmSettings);
  const metricRows = buildLocationMetricRows(
    getAll('locations'),
    locationMetricsCtxFromStore(windowStart, windowEnd, todayStr, farmSettings),
  );

  wrap.appendChild(sectionHeading(t('reports.npkByPaddock')));
  // OI-0301: period text line (no picker). Design ruling 1: screen text uses
  // formatShortDate ("Mar 1, 26"); the ISO window stays in data-window-start/-end.
  wrap.appendChild(el('div', {
    className: 'ft-row-detail',
    'data-testid': 'reports-npk-period',
    dataset: { windowStart, windowEnd },
  }, [t('reports.periodLine', { start: formatShortDate(windowStart), end: formatShortDate(windowEnd) })]));
  const unitSys = getUnitSystem();
  const npkText = (kg) => formatMeasure(kg, 'npk', { unitSystem: unitSys });
  const perAreaText = (perHa) => formatPerArea(perHa, 'npk', { unitSystem: unitSys });

  if (metricRows.length === 0) {
    wrap.appendChild(emptyState('reports.noNpkData'));
  } else {
    for (const row of metricRows) {
      const locId = row.locationId;
      // NPK-2 from the corrected (Locations) kg.
      const totalValue = npkValue({ nKg: row.nKg, pKg: row.pKg, kKg: row.kKg }, currentPrices) ?? 0;

      const nutrient = (label, kg, perHa) => {
        const perArea = row.hasArea && perHa != null ? ` (${perAreaText(perHa)})` : '';
        return `${label}: ${npkText(kg)}${perArea}`;
      };
      const npkUnknown = row.nKg == null || row.pKg == null || row.kKg == null;
      const hayNote = residualNpkNote(row);
      const fertNote = fertilizerHover(row.pKg, row.kKg, { unitSystem: unitSys });
      const title = [hayNote, fertNote].filter(Boolean).join('. ');

      wrap.appendChild(el('div', {
        className: 'card',
        'data-testid': `reports-npk-paddock-${locId}`,
        style: { padding: '12px 16px', marginBottom: 'var(--space-3)' },
      }, [
        el('div', { style: { fontWeight: '600', marginBottom: '4px' } }, [row.locationName || locId]),
        // OI-0278 S4 row 43 (pulled forward by #462): farm unit via the helper.
        // #462: elemental label + P₂O₅ / K₂O hover. OI-0276: leftover-hay skip note.
        el('div', {
          className: 'ft-row-detail',
          'data-testid': `reports-npk-line-${locId}`,
          title: title || undefined,
          dataset: {
            nKg: row.nKg ?? '',
            pKg: row.pKg ?? '',
            kKg: row.kKg ?? '',
            nPerHa: row.nPerHa ?? '',
            pPerHa: row.pPerHa ?? '',
            kPerHa: row.kPerHa ?? '',
            ...(hayNote ? { residualNote: 'true' } : {}),
          },
        }, [
          `${nutrient('N', row.nKg, row.nPerHa)} · ${nutrient('P', row.pKg, row.pPerHa)} · ${nutrient('K', row.kKg, row.kPerHa)} ${ELEMENTAL_SUFFIX}`,
        ]),
        el('div', { className: 'ft-row-detail', 'data-testid': `reports-npk-value-${locId}` }, [
          // Design review N3 for PR #706: unknown NPK (null kg) shows "—", not $0.00.
          // A known 0.0 NPK is a real zero and still shows $0.00.
          `${t('reports.fertilizerValue')}: ${npkUnknown ? '—' : `$${totalValue.toFixed(2)}`}`,
        ]),
      ]));
    }
  }

  // Soil test comparison
  wrap.appendChild(sectionHeading(t('reports.soilTests')));

  if (!soilTests.length) {
    wrap.appendChild(emptyState('reports.noSoilTestData'));
  } else {
    // Latest soil test per location
    const latestByLocation = new Map();
    for (const st of soilTests) {
      const existing = latestByLocation.get(st.locationId);
      if (!existing || (st.testDate ?? '') > (existing.testDate ?? '')) {
        latestByLocation.set(st.locationId, st);
      }
    }

    for (const [locId, st] of latestByLocation) {
      const loc = getById('locations', locId);
      wrap.appendChild(el('div', {
        className: 'card',
        'data-testid': `reports-soil-test-${locId}`,
        style: { padding: '12px 16px', marginBottom: 'var(--space-3)' },
      }, [
        el('div', { style: { fontWeight: '600', marginBottom: '4px' } }, [loc?.name ?? locId]),
        el('div', { className: 'ft-row-detail' }, [
          `${t('reports.tested')}: ${st.testDate ?? '—'} · pH: ${st.ph ?? '—'}`,
        ]),
        el('div', { className: 'ft-row-detail' }, [
          `OM: ${st.organicMatterPct ?? '—'}% · CEC: ${st.cec ?? '—'}`,
        ]),
      ]));
    }
  }

  return wrap;
}

// ---------------------------------------------------------------------------
// CP-50: Animal Performance tab
// ---------------------------------------------------------------------------

function renderAnimalsTab() {
  const wrap = el('div', { 'data-testid': 'reports-animals' });
  const unitSys = getUnitSystem();

  const animals = getAll('animals');
  const weightRecords = getAll('animalWeightRecords');
  const bcsScores = getAll('animalBcsScores');
  const treatments = getAll('animalTreatments');
  const breedingRecords = getAll('animalBreedingRecords');
  const animalClasses = getAll('animalClasses');

  // Latest weight per animal
  wrap.appendChild(sectionHeading(t('reports.weightTrends')));

  if (!weightRecords.length) {
    wrap.appendChild(emptyState('reports.noWeightData'));
  } else {
    const latestWeights = new Map();
    for (const wr of weightRecords) {
      const existing = latestWeights.get(wr.animalId);
      if (!existing || (wr.date ?? '') > (existing.date ?? '')) {
        latestWeights.set(wr.animalId, wr);
      }
    }

    let totalWeight = 0;
    let count = 0;
    for (const [, wr] of latestWeights) {
      totalWeight += wr.weightKg ?? 0;
      count++;
    }
    const avgWeight = count > 0 ? totalWeight / count : 0;

    wrap.appendChild(statCard(
      t('reports.animalsWeighed'),
      `${count} / ${animals.length}`,
      'reports-animals-weighed-count',
    ));
    wrap.appendChild(statCard(
      t('reports.avgWeight'),
      display(avgWeight, 'weight', unitSys, 1),
      'reports-animals-avg-weight',
    ));
  }

  // BCS summary by class
  wrap.appendChild(sectionHeading(t('reports.bcsSummary')));

  if (!bcsScores.length) {
    wrap.appendChild(emptyState('reports.noBcsData'));
  } else {
    // Latest BCS per animal, then average by class
    const latestBcs = new Map();
    for (const bs of bcsScores) {
      const existing = latestBcs.get(bs.animalId);
      if (!existing || (bs.date ?? '') > (existing.date ?? '')) {
        latestBcs.set(bs.animalId, bs);
      }
    }

    const bcsByClass = new Map(); // classId → [score, ...]
    for (const [animalId, bs] of latestBcs) {
      const animal = getById('animals', animalId);
      if (!animal) continue;
      const classId = animal.classId ?? 'unclassified';
      const bucket = bcsByClass.get(classId) ?? [];
      bucket.push(bs.score);
      bcsByClass.set(classId, bucket);
    }

    for (const [classId, scores] of bcsByClass) {
      const cls = animalClasses.find(ac => ac.id === classId);
      const avg = scores.reduce((s, v) => s + v, 0) / scores.length;
      wrap.appendChild(statCard(
        cls?.name ?? t('reports.unclassified'),
        `${t('reports.avgBcs')}: ${avg.toFixed(1)} (n=${scores.length})`,
        `reports-bcs-class-${classId}`,
      ));
    }
  }

  // Treatment count by category
  wrap.appendChild(sectionHeading(t('reports.treatmentLog')));

  if (!treatments.length) {
    wrap.appendChild(emptyState('reports.noTreatmentData'));
  } else {
    const treatmentCategories = getAll('treatmentCategories');
    const treatmentTypes = getAll('treatmentTypes');
    const catMap = new Map(treatmentCategories.map(c => [c.id, c]));
    const typeMap = new Map(treatmentTypes.map(tt => [tt.id, tt]));
    const countByCat = new Map();

    for (const tx of treatments) {
      const ttype = typeMap.get(tx.treatmentTypeId);
      const catId = ttype?.categoryId ?? 'uncategorized';
      countByCat.set(catId, (countByCat.get(catId) ?? 0) + 1);
    }

    for (const [catId, count] of countByCat) {
      const cat = catMap.get(catId);
      wrap.appendChild(statCard(
        cat?.name ?? t('reports.uncategorized'),
        `${count} ${t('reports.treatments')}`,
        `reports-treatments-cat-${catId}`,
      ));
    }
  }

  if (isCertificationCaptureReleased() && treatments.length > 0) {
    renderTreatmentsCertSection(wrap, treatments, { certRecordsReleased: isCertificationRecordsReleased() });
  }

  // Breeding status summary
  wrap.appendChild(sectionHeading(t('reports.breedingStatus')));
  wrap.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-outline btn-xs',
    'data-testid': 'reports-preg-worksheet',
    style: { marginBottom: 'var(--space-3)' },
    onClick: () => openPregWorksheet({ pregnancyCheckOn: false, species: new Set(), groupIds: new Set() }),
  }, [t('animal.pregWorksheet')]));

  if (!breedingRecords.length) {
    wrap.appendChild(emptyState('reports.noBreedingData'));
  } else {
    const confirmed = breedingRecords.filter(b => b.confirmedDate).length;
    const pending = breedingRecords.length - confirmed;
    wrap.appendChild(statCard(t('reports.breedingConfirmed'), String(confirmed), 'reports-breeding-confirmed'));
    wrap.appendChild(statCard(t('reports.breedingPending'), String(pending), 'reports-breeding-pending'));
  }

  // #545: dams, not records, from the same due row as Animals (Cy + Eb in dueBandForFemale).
  // The due card is shown even when there are no breeding records (exposure-only dams, rule 3b).
  // Confirmed / Pending keep the existing empty-state when there are no records.
  const reportAnimals = getAll('animals');
  const dueInNext30 = damsDueWithin({
    animals: reportAnimals,
    animalClasses,
    intervals: deriveBullExposureIntervals({
      animals: reportAnimals,
      animalClasses,
      memberships: getAll('animalGroupMemberships'),
      eventGroupWindows: getAll('eventGroupWindows'),
      cattleOnly: false,
    }),
    breedingRecords,
    calvingRecords: getAll('animalCalvingRecords'),
    animalLactationPeriods: getAll('animalLactationPeriods'),
    farmSettings: getAll('farmSettings')[0] || null,
    asOfDate: getLocalTodayStr(),
    days: 30,
  }).length;
  wrap.appendChild(statCard(t('reports.calvingDue30d'), String(dueInNext30), 'reports-calving-due'));

  return wrap;
}

// ---------------------------------------------------------------------------
// CP-51: Season Summary tab
// ---------------------------------------------------------------------------

function renderSeasonTab() {
  const wrap = el('div', { 'data-testid': 'reports-season' });
  const unitSys = getUnitSystem();

  const feedEntries = getAll('eventFeedEntries');
  const observations = getAll('paddockObservations');
  const batches = getAll('batches');

  const cst1 = getCalcByName('CST-1');

  // AUDs by paddock: the Locations forage AUDs (AU × presence days × (1 − stored share) ×
  // area share, per day; OI-0343), same rows and window as Locations and the NPK tab.
  wrap.appendChild(sectionHeading(t('reports.audsByPaddock')));
  wrap.appendChild(el('div', {
    className: 'ft-row-detail',
    'data-testid': 'reports-season-auds-definition',
  }, [t('reports.audsDefinition')]));

  const todayStr = getLocalTodayStr();
  const farmSettings = getAll('farmSettings')[0] || null;
  const { start: windowStart, end: windowEnd } = reportsNpkWindow(todayStr, farmSettings);
  const audRows = buildLocationMetricRows(
    getAll('locations'),
    locationMetricsCtxFromStore(windowStart, windowEnd, todayStr, farmSettings),
  );
  wrap.appendChild(el('div', {
    className: 'ft-row-detail',
    'data-testid': 'reports-season-auds-period',
    dataset: { windowStart, windowEnd },
  }, [t('reports.periodLine', { start: formatShortDate(windowStart), end: formatShortDate(windowEnd) })]));

  if (audRows.length === 0) {
    wrap.appendChild(emptyState('reports.noEventData'));
  } else {
    for (const row of audRows) {
      const value = row.audsKnown && row.auds != null ? row.auds.toFixed(1) : '\u2014';
      // OI-0343 §3.7: known sum + " (partial)" when unknown-hay days were left out.
      const partial = value !== '\u2014' && row.audsPartial ? t('locations.partial') : '';
      const card = statCard(
        row.locationName,
        `${value} ${t('reports.auds')}${partial}`,
        `reports-season-auds-${row.locationId}`,
      );
      if (partial) {
        card.title = [t('event.audsPartial'), row.audsHayNotCounted ? t('event.dmiHayNotCounted') : null]
          .filter(Boolean).join(' ');
      }
      wrap.appendChild(card);
    }
  }

  // Feed cost totals
  wrap.appendChild(sectionHeading(t('reports.feedCostTotals')));

  const batchMap = new Map(batches.map(b => [b.id, b]));
  let totalCost = 0;
  const costEntries = feedEntries.map(fe => {
    const batch = batchMap.get(fe.batchId);
    return { qtyUnits: fe.quantity, costPerUnit: fe.kind === 'pool_carry' || fe.kind === 'pool_removal' ? 0 : batch?.costPerUnit ?? 0 };
  });

  if (cst1 && costEntries.length) {
    totalCost = cst1.fn({ entries: costEntries });
  }

  wrap.appendChild(statCard(
    t('reports.totalFeedCost'),
    `$${totalCost.toFixed(2)}`,
    'reports-season-feed-cost',
  ));

  // Forage survey trends (from paddock observations)
  wrap.appendChild(sectionHeading(t('reports.forageTrends')));

  if (!observations.length) {
    wrap.appendChild(emptyState('reports.noSurveyData'));
  } else {
    // Average forage height and quality per location, from latest observation
    const latestByLoc = new Map();
    for (const obs of observations) {
      if (!obs.locationId) continue;
      const existing = latestByLoc.get(obs.locationId);
      if (!existing || (obs.observedAt ?? '') > (existing.observedAt ?? '')) {
        latestByLoc.set(obs.locationId, obs);
      }
    }

    for (const [locId, obs] of latestByLoc) {
      const loc = getById('locations', locId);
      const heightDisplay = obs.forageHeightCm != null
        ? display(obs.forageHeightCm, 'length', unitSys, 1)
        : '—';
      wrap.appendChild(el('div', {
        className: 'card',
        'data-testid': `reports-season-forage-${locId}`,
        style: { padding: '12px 16px', marginBottom: 'var(--space-3)' },
      }, [
        el('div', { style: { fontWeight: '600', marginBottom: '4px' } }, [loc?.name ?? locId]),
        el('div', { className: 'ft-row-detail' }, [
          `${t('reports.latestSurvey')}: ${obs.observedAt?.slice(0, 10) ?? '—'}`,
        ]),
        el('div', { className: 'ft-row-detail' }, [
          `${t('reports.forageHeight')}: ${heightDisplay} · ${t('reports.cover')}: ${obs.forageCoverPct != null ? obs.forageCoverPct + '%' : '—'}`,
        ]),
        obs.forageQuality != null
          ? el('div', { className: 'ft-row-detail' }, [
              `${t('reports.quality')}: ${obs.forageQuality}`,
            ])
          : null,
      ].filter(Boolean)));
    }
  }

  const grazingSection = renderDeclaredGrazingSeasonsSection({ certRecordsReleased: isCertificationRecordsReleased() });
  if (grazingSection) wrap.appendChild(grazingSection);
  const callouts = renderCertificationCalloutsSection({ certRecordsReleased: isCertificationRecordsReleased() });
  if (callouts) wrap.appendChild(callouts);

  return wrap;
}
