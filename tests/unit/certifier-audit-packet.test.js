/**
 * Certifier audit packet. Pure selection plus the report page.
 * Run under UTC and America/New_York. Dates that must agree in both
 * process zones are taken from the operation time zone, not the device zone.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { readMainCssSource } from '../helpers/main-css-source.js';
import { _reset, add } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import { addDays, farmToday } from '../../src/calcs/primitives/time.js';
import { farmSeasonWindow } from '../../src/calcs/farm-season.js';
import {
  attachmentIndexRows,
  buildCertifierPacket,
  calloutSeasonYearsForRange,
  declaredSeasonPresets,
  defaultPacketPeriod,
  feedBatchesForPeriod,
  herdRowsForPeriod,
  offPastureWindows,
} from '../../src/calcs/certifier-audit-packet.js';
import * as dmiGroup from '../../src/calcs/dmi-by-group-report.js';
import { metricNumber } from '../../src/features/reports/report-table.js';
import { csvFilename, toCsv } from '../../src/utils/csv.js';
import { formatFarmDate } from '../../src/features/reports/report-period.js';
import { renderCertifierPacketReport } from '../../src/features/reports/certifier-packet.js';
import {
  renderReportsScreen, REPORT_ROUTE_KEYS,
} from '../../src/features/reports/index.js';
import { renderDmiByGroupReport } from '../../src/features/reports/dmi-by-group-report.js';
import { consumePendingReportsTab, setReportsTab } from '../../src/features/reports/report-tab-state.js';

const downloadCsv = vi.hoisted(() => vi.fn());
const storage = vi.hoisted(() => {
  const createSignedUrl = vi.fn();
  const from = vi.fn(() => ({ createSignedUrl }));
  return { createSignedUrl, from };
});

vi.mock('../../src/utils/csv.js', async () => {
  const actual = await vi.importActual('../../src/utils/csv.js');
  return { ...actual, downloadCsv };
});

vi.mock('../../src/data/supabase-client.js', async () => {
  const actual = await vi.importActual('../../src/data/supabase-client.js');
  return {
    ...actual,
    supabase: { storage: { from: storage.from } },
  };
});

const OP = '00000000-0000-0000-0000-0000000000aa';
const FARM = '00000000-0000-0000-0000-0000000000bb';
const ok = () => ({ valid: true });
const keep = (row) => row;

let onLine = true;

setLocale('en', en);

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  document.body.classList.remove('printing-certifier-packet');
  window.location.hash = '#/reports/certifier-packet';
  consumePendingReportsTab();
  downloadCsv.mockClear();
  storage.createSignedUrl.mockReset();
  storage.from.mockClear();
  onLine = true;
  window.print = vi.fn();
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => onLine });
});

function put(type, table, row) {
  add(type, { operationId: OP, ...row }, ok, keep, table);
}

function seedBase({ unitSystem = 'imperial', timezone = 'UTC', standards = ['nop', 'opt'] } = {}) {
  add('operations', OperationEntity.create({
    id: OP, name: 'North Farm', unitSystem, timezone, certificationStandards: standards,
  }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'North Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
}

function mount(node) {
  const root = document.createElement('main');
  document.body.appendChild(root);
  if (node) root.appendChild(node);
  return root;
}

function show(hash = '#/reports/certifier-packet') {
  window.location.hash = hash;
  return mount(renderCertifierPacketReport());
}

function q(root, id) {
  return root.querySelector(`[data-testid="${id}"]`);
}

function headersOf(csv) {
  return csv.replace(/^\uFEFF/, '').split('\r\n')[0];
}

function clickCsv(root, id) {
  downloadCsv.mockClear();
  q(root, id).click();
  expect(downloadCsv).toHaveBeenCalledTimes(1);
  return { filename: downloadCsv.mock.calls[0][0], csv: downloadCsv.mock.calls[0][1] };
}

function periodInputs(root) {
  return {
    start: q(root, 'reports-period-start').value,
    end: q(root, 'reports-period-end').value,
  };
}

const todayUtc = () => farmToday('UTC');

describe('packet module stays unregistered', () => {
  it('does not call registerCalc and the page does not use innerHTML', () => {
    const calc = readFileSync('src/calcs/certifier-audit-packet.js', 'utf8');
    const page = readFileSync('src/features/reports/certifier-packet.js', 'utf8');
    expect(calc).not.toMatch(/registerCalc\s*\(/);
    expect(calc).not.toMatch(/innerHTML\s*=/);
    expect(page).not.toMatch(/innerHTML\s*=/);
    const css = readMainCssSource();
    expect(css).toContain('#certifier-packet-print { display: none; }');
    expect(css).toContain('@page certifierPacket');
    expect(css).toContain('body.printing-certifier-packet');
    expect(css).toContain('size: Letter landscape;');
    expect(css).toMatch(/\.certifier-packet button \{\s*min-height: 44px;/);
    expect(css).toMatch(/@page \{ size: Letter portrait; margin: 0\.5in; \}/);
  });
});

describe('1. route and hub', () => {
  it('lists the packet after Season and hides it when records are not released', () => {
    expect(REPORT_ROUTE_KEYS).toContain('certifier-packet');
    seedBase();
    const open = mount(null);
    consumePendingReportsTab();
    window.location.hash = '#/reports';
    setReportsTab('certifier-packet');
    renderReportsScreen(open, { certRecordsReleased: true });
    expect(q(open, 'certifier-packet')).not.toBeNull();
    expect(q(open, 'reports-card-certifier-packet')).toBeNull();

    const hiddenPage = mount(null);
    consumePendingReportsTab();
    window.location.hash = '#/reports';
    setReportsTab('certifier-packet');
    renderReportsScreen(hiddenPage, { certRecordsReleased: false });
    expect(q(hiddenPage, 'certifier-packet')).toBeNull();
    expect(q(hiddenPage, 'reports-placeholder-certifier-audit-packet').textContent)
      .toContain('Certifier audit packet reports coming soon.');
    expect(renderCertifierPacketReport({ certRecordsReleased: false })).toBeNull();

    const hub = mount(null);
    consumePendingReportsTab();
    window.location.hash = '#/reports';
    renderReportsScreen(hub, { certRecordsReleased: true });
    const animals = [...q(hub, 'reports-hub-category-animals').querySelectorAll('[data-report-key]')]
      .map((card) => card.dataset.reportKey);
    expect(animals).toEqual(['animals', 'season', 'certifier-packet', 'surveys', 'weaning']);
    const card = q(hub, 'reports-card-certifier-packet');
    expect(card.getAttribute('href')).toBe('#/reports/certifier-packet');
    expect(card.textContent).toBe('Certifier audit packet');

    const gated = mount(null);
    consumePendingReportsTab();
    window.location.hash = '#/reports';
    renderReportsScreen(gated, { certRecordsReleased: false });
    expect(q(gated, 'reports-card-certifier-packet')).toBeNull();
    expect(q(gated, 'reports-card-season')).not.toBeNull();
  });
});

describe('declared season presets and default period', () => {
  const op = 'op-1';
  function season(year, start, end, extra = {}) {
    return { id: `${year}-${start}`, operationId: op, seasonYear: year, startDate: start, endDate: end, archivedAt: null, ...extra };
  }

  it('builds one preset per non-archived year, newest first, with a split span', () => {
    const rows = [
      season(2024, '2024-05-01', '2024-09-01'),
      season(2025, '2025-04-01', '2025-06-01'),
      season(2025, '2025-07-01', '2025-09-15'),
      season(2023, '2023-04-01', '2023-09-01', { archivedAt: '2023-12-01T00:00:00.000Z' }),
      season(2026, '2026-04-01', '2026-09-01', { operationId: 'other' }),
    ];
    expect(declaredSeasonPresets(rows, op)).toEqual([
      { seasonYear: 2025, start: '2025-04-01', end: '2025-09-15', split: true },
      { seasonYear: 2024, start: '2024-05-01', end: '2024-09-01', split: false },
    ]);
  });

  it('picks the current declared span, else the latest year, else the farm season', () => {
    const current = [
      season(2026, '2026-08-01', '2026-10-01'),
      season(2026, '2026-04-01', '2026-06-01'),
      season(2027, '2027-04-01', '2027-09-01'),
    ];
    expect(defaultPacketPeriod({
      grazingSeasons: current, operationId: op, today: '2026-07-01', farmSeason: { start: '2026-01-01', end: '2026-12-31' },
    })).toEqual({ start: '2026-04-01', end: '2026-10-01', source: 'declared' });
    expect(defaultPacketPeriod({
      grazingSeasons: [season(2028, '2028-04-01', '2028-06-01'), season(2027, '2027-05-01', '2027-08-01')],
      operationId: op, today: '2026-07-01', farmSeason: { start: '2026-01-01', end: '2026-12-31' },
    })).toEqual({ start: '2028-04-01', end: '2028-06-01', source: 'declared' });
    expect(defaultPacketPeriod({
      grazingSeasons: [], operationId: op, today: '2026-07-01', farmSeason: { start: '2026-01-01', end: '2026-12-31' },
    })).toEqual({ start: '2026-01-01', end: '2026-12-31', source: 'farm' });
  });

  it('matches a full span, including a split year, and lists overlaps without recomputing', () => {
    const rows = [
      season(2026, '2026-04-01', '2026-06-01'),
      season(2026, '2026-08-01', '2026-09-15'),
      season(2025, '2025-04-01', '2025-09-01'),
    ];
    expect(calloutSeasonYearsForRange({
      grazingSeasons: rows, operationId: op, start: '2026-04-01', end: '2026-09-15',
    })).toEqual({ match: 2026, overlapping: [2026] });
    expect(calloutSeasonYearsForRange({
      grazingSeasons: rows, operationId: op, start: '2026-05-01', end: '2026-08-15',
    })).toEqual({ match: null, overlapping: [2026] });
    expect(calloutSeasonYearsForRange({
      grazingSeasons: rows, operationId: op, start: '2024-01-01', end: '2024-02-01',
    })).toEqual({ match: null, overlapping: [] });
  });
});

describe('2 and 3. preset buttons and the default period on the page', () => {
  it('shows one button per year, marks a split, omits archived years, and writes the span', () => {
    const today = todayUtc();
    const year = Number(today.slice(0, 4));
    const start = addDays(today, -30);
    const earlyEnd = addDays(today, -10);
    const lateStart = addDays(today, 5);
    const end = addDays(today, 40);
    const futureStart = addDays(today, 80);
    const futureEnd = addDays(today, 120);
    seedBase({ standards: [] });
    put('grazingSeasons', 'grazing_seasons', {
      id: 'cur-a', seasonYear: year, startDate: start, endDate: earlyEnd, archivedAt: null,
    });
    put('grazingSeasons', 'grazing_seasons', {
      id: 'cur-b', seasonYear: year, startDate: lateStart, endDate: end, archivedAt: null,
    });
    put('grazingSeasons', 'grazing_seasons', {
      id: 'old', seasonYear: year - 1, startDate: '2020-04-01', endDate: '2020-09-01', archivedAt: '2021-01-01T00:00:00.000Z',
    });
    put('grazingSeasons', 'grazing_seasons', {
      id: 'next', seasonYear: year + 1, startDate: futureStart, endDate: futureEnd, archivedAt: null,
    });
    const root = show();
    expect(window.location.hash).toBe('#/reports/certifier-packet');
    const buttons = [...root.querySelectorAll('[data-testid^="certifier-packet-preset-"]')];
    expect(buttons.map((button) => button.getAttribute('data-testid'))).toEqual([
      `certifier-packet-preset-${year + 1}`,
      `certifier-packet-preset-${year}`,
    ]);
    expect(q(root, `certifier-packet-preset-${year - 1}`)).toBeNull();
    expect(q(root, `certifier-packet-preset-${year}`).textContent)
      .toBe(`${year}: ${formatFarmDate(start)} \u2013 ${formatFarmDate(end)} (split)`);
    expect(q(root, `certifier-packet-preset-${year}`).getAttribute('aria-pressed')).toBe('true');
    expect(q(root, `certifier-packet-preset-${year + 1}`).getAttribute('aria-pressed')).toBe('false');
    expect(periodInputs(root)).toEqual({ start, end });
    q(root, `certifier-packet-preset-${year + 1}`).click();
    expect(window.location.hash).toBe(`#/reports/certifier-packet?start=${futureStart}&end=${futureEnd}`);
    expect(periodInputs(root)).toEqual({ start: futureStart, end: futureEnd });
    expect(q(root, `certifier-packet-preset-${year + 1}`).getAttribute('aria-pressed')).toBe('true');
    expect(q(root, 'certifier-packet-seasons-table').textContent).toContain(String(year - 1));
    expect(q(root, 'certifier-packet-season-archived-old').textContent).toContain('Archived');
    expect(q(root, 'certifier-packet-season-archived-old').textContent).toContain('\u25A3');
  });

  it('uses the farm season when nothing is declared, and a URL range wins', () => {
    const today = todayUtc();
    seedBase({ standards: [] });
    const root = show();
    const farm = farmSeasonWindow(today, { farmId: FARM, operationId: OP });
    expect(periodInputs(root)).toEqual({ start: farm.start, end: farm.end });
    expect(q(root, 'certifier-packet-presets')).toBeNull();
    expect(window.location.hash).toBe('#/reports/certifier-packet');
    const custom = show(`#/reports/certifier-packet?start=${addDays(today, -5)}&end=${addDays(today, 5)}`);
    expect(periodInputs(custom)).toEqual({ start: addDays(today, -5), end: addDays(today, 5) });
  });

  it('uses the latest declared year when every season starts after today', () => {
    const today = todayUtc();
    const year = Number(today.slice(0, 4));
    const laterStart = addDays(today, 200);
    const laterEnd = addDays(today, 260);
    const soonerStart = addDays(today, 40);
    const soonerEnd = addDays(today, 80);
    seedBase({ standards: [] });
    put('grazingSeasons', 'grazing_seasons', {
      id: 'sooner', seasonYear: year, startDate: soonerStart, endDate: soonerEnd, archivedAt: null,
    });
    put('grazingSeasons', 'grazing_seasons', {
      id: 'later', seasonYear: year + 1, startDate: laterStart, endDate: laterEnd, archivedAt: null,
    });
    const root = show();
    expect(periodInputs(root)).toEqual({ start: laterStart, end: laterEnd });
    expect(window.location.hash).toBe('#/reports/certifier-packet');
  });
});

describe('4 and 5. callouts and neutral mode', () => {
  function seasonAround(today, year) {
    return {
      id: 'season-span',
      seasonYear: year,
      startDate: addDays(today, -20),
      endDate: addDays(today, 20),
      archivedAt: null,
    };
  }

  it('shows the matched year, a custom notice without pasture threshold columns, and the none notice', () => {
    const today = todayUtc();
    const year = Number(today.slice(0, 4));
    const row = seasonAround(today, year);
    seedBase({ standards: ['nop', 'opt'] });
    put('grazingSeasons', 'grazing_seasons', row);
    const matched = show(`#/reports/certifier-packet?start=${row.startDate}&end=${row.endDate}`);
    expect(q(matched, 'certifier-packet-callouts-custom')).toBeNull();
    expect(q(matched, 'certifier-packet-callouts-none')).toBeNull();
    expect(q(matched, 'certifier-packet-callouts-split')).toBeNull();
    expect(q(matched, 'reports-cert-callouts-body')).not.toBeNull();
    expect(q(matched, 'certifier-packet-pasture-groups-table').textContent).toContain('NOP pasture share');
    expect(q(matched, 'certifier-packet-pasture-animals-table').textContent).toContain('OPT pasture share');
    expect(q(matched, 'certifier-packet-nop-note').textContent)
      .toBe('Group figure. NOP judges each type and class; see the summary.');
    expect(q(matched, 'certifier-packet-csv-callouts')).not.toBeNull();

    const customStart = addDays(row.startDate, 1);
    const custom = show(`#/reports/certifier-packet?start=${customStart}&end=${row.endDate}`);
    expect(q(custom, 'certifier-packet-callouts-custom').textContent).toContain(formatFarmDate(customStart));
    expect(q(custom, 'certifier-packet-callouts-custom').textContent).toContain(formatFarmDate(row.endDate));
    expect(q(custom, 'certifier-packet-summary').textContent).toContain(`Declared grazing season ${year}`);
    expect(q(custom, 'reports-cert-callouts-body')).not.toBeNull();
    expect(q(custom, 'certifier-packet-pasture-groups-table').textContent).not.toContain('NOP pasture share');
    expect(q(custom, 'certifier-packet-pasture-animals-table').textContent).not.toContain('OPT pasture share');

    const none = show(`#/reports/certifier-packet?start=${addDays(today, -200)}&end=${addDays(today, -180)}`);
    expect(q(none, 'certifier-packet-callouts-none').textContent)
      .toContain('No declared grazing season overlaps the selected dates');
    expect(q(none, 'reports-cert-callouts-body')).toBeNull();
    const noneCsv = clickCsv(none, 'certifier-packet-csv-callouts');
    expect(headersOf(noneCsv.csv)).toBe('Season year,Standard,Check,Subject,Value,Threshold,Status,Detail');
    expect(noneCsv.csv.replace(/^\uFEFF/, '').split('\r\n')).toHaveLength(1);
  });

  it('notes a split match and still shows the pasture-share columns', () => {
    const today = todayUtc();
    const year = Number(today.slice(0, 4));
    const start = addDays(today, -40);
    const end = addDays(today, 40);
    seedBase({ standards: ['nop', 'opt'] });
    put('grazingSeasons', 'grazing_seasons', {
      id: 'split-a', seasonYear: year, startDate: start, endDate: addDays(today, -15), archivedAt: null,
    });
    put('grazingSeasons', 'grazing_seasons', {
      id: 'split-b', seasonYear: year, startDate: addDays(today, 10), endDate: end, archivedAt: null,
    });
    const root = show(`#/reports/certifier-packet?start=${start}&end=${end}`);
    expect(q(root, 'certifier-packet-callouts-split').textContent)
      .toContain('This declared season has more than one range');
    expect(q(root, 'certifier-packet-callouts-custom')).toBeNull();
    expect(q(root, 'certifier-packet-pasture-groups-table').textContent).toContain('NOP pasture share');
    expect(q(root, 'certifier-packet-pasture-animals-table').textContent).toContain('OPT pasture share');
  });

  it('shows a neutral packet with no callouts and no callouts spreadsheet', () => {
    seedBase({ standards: [] });
    const root = show('#/reports/certifier-packet?start=2026-01-01&end=2026-01-31');
    expect(q(root, 'certifier-packet-neutral').textContent).toContain('No certification standard is selected');
    expect(q(root, 'certifier-packet-header').textContent).toContain('None selected (neutral packet)');
    expect(q(root, 'certifier-packet-callouts-advisory')).toBeNull();
    expect(q(root, 'certifier-packet-csv-callouts')).toBeNull();
    expect(root.textContent).not.toContain('Threshold callouts compare records');
    for (const id of [
      'certifier-packet-summary', 'certifier-packet-herd', 'certifier-packet-pasture',
      'certifier-packet-feed', 'certifier-packet-supplements', 'certifier-packet-treatments',
      'certifier-packet-attachments', 'certifier-packet-method',
      'certifier-packet-csv-seasons', 'certifier-packet-csv-herd', 'certifier-packet-csv-pasture-groups',
      'certifier-packet-csv-pasture-animals', 'certifier-packet-csv-off-pasture',
      'certifier-packet-csv-feed-batches', 'certifier-packet-csv-feed-deliveries',
      'certifier-packet-csv-supplements', 'certifier-packet-csv-treatments',
      'certifier-packet-csv-program-status', 'certifier-packet-csv-attachments',
    ]) {
      expect(q(root, id), id).not.toBeNull();
    }
    expect(root.textContent).not.toMatch(/\bcap\b/i);
    expect(root.textContent).not.toMatch(/pass\/fail/i);
  });
});

describe('6. herd traceability', () => {
  const op = 'op-1';
  const period = { start: '2026-06-01', end: '2026-06-30' };
  function animal(id, extra) {
    return { id, operationId: op, tagNum: id, name: id, ...extra };
  }

  it('includes each qualifying animal and sorts by tag, then name', () => {
    const animals = [
      animal('out', { tagNum: '1', name: 'Outsider', birthDate: '2010-01-01' }),
      animal('born', { tagNum: '10', name: 'Born', birthDate: '2026-06-02' }),
      animal('acq', { tagNum: '3', name: 'Bought', acquiredDate: '2026-06-03' }),
      animal('cull', { tagNum: '4', name: 'Culled', cullDate: '2026-06-04', archivedAt: '2026-06-04T00:00:00.000Z' }),
      animal('dq', { tagNum: '5', name: 'Disqualified', disqualifiedAt: '2026-06-15T03:00:00.000Z' }),
      animal('mem', { tagNum: '2', name: 'Member' }),
      animal('left', { tagNum: '6', name: 'Left already' }),
      animal('dmi', { tagNum: '7', name: 'From DMI' }),
      animal('other', { tagNum: '8', name: 'Other farm', operationId: 'nope', birthDate: '2026-06-02' }),
    ];
    const rows = herdRowsForPeriod({
      animals,
      memberships: [
        { animalId: 'mem', groupId: 'g', dateJoined: '2026-05-01', dateLeft: null },
        { animalId: 'left', groupId: 'g', dateJoined: '2026-05-01', dateLeft: '2026-06-01' },
        { animalId: 'nogroup', groupId: null, dateJoined: '2026-05-01' },
      ],
      treatments: [
        { id: 't1', animalId: 'treat', operationId: op, treatedAt: '2026-06-10T15:00:00.000Z' },
      ],
      dmiAnimalIds: ['dmi', 'missing'],
      ...period,
      tz: 'UTC',
      operationId: op,
    });
    expect(rows.map((row) => row.id)).toEqual(['mem', 'acq', 'cull', 'dq', 'dmi', 'born']);
  });

  it('shows the traceability columns, the disqualified mark, and archived or culled animals', () => {
    const today = todayUtc();
    const start = addDays(today, -10);
    const end = addDays(today, 10);
    seedBase({ standards: ['nop'] });
    put('animalClasses', 'animal_classes', { id: 'class-1', name: 'Cow', species: 'beef_cattle' });
    put('animals', 'animals', {
      id: 'bessie', tagNum: '2', name: '=1+1', eid: 'EID-9', sex: 'male', classId: 'class-1',
      isBulk: false, birthDate: today, originType: 'purchased', bornRaisedUsa: true,
      sourceFarm: 'Home Place', sourceProgramStatus: 'aga_certified', acquiredDate: today,
      agaAffidavitReceived: true, agaAffidavitRef: 'AFF-1', cullDate: today, cullReason: 'Age',
      exitType: 'sold', exitDestination: 'Neighbor', disqualifiedStandards: ['nop'],
      disqualifiedAt: `${today}T12:00:00.000Z`, disqualificationReason: 'Antibiotics',
      certifierNotifiedAt: `${today}T12:00:00.000Z`, archivedAt: `${today}T12:00:00.000Z`,
    });
    put('animals', 'animals', {
      id: 'lot', tagNum: 'LOT', name: 'Lot', isBulk: true, bulkHeadCount: 4,
    });
    put('animals', 'animals', { id: 'out', tagNum: 'OUT', name: 'Outsider', birthDate: '2010-01-01' });
    put('groups', 'groups', { id: 'herd', name: 'Cow herd' });
    put('animalGroupMemberships', 'animal_group_memberships', {
      id: 'mem-lot', animalId: 'lot', groupId: 'herd', dateJoined: start, dateLeft: null,
    });
    put('certificationAttachments', 'certification_attachments', {
      id: 'att-a', subjectType: 'animal', subjectId: 'bessie', kind: 'other', label: 'Tag photo',
      fileName: 'tag.jpg', storagePath: 'op/tag.jpg', byteSize: 500, createdAt: `${today}T12:00:00.000Z`, archivedAt: null,
    });
    const root = show(`#/reports/certifier-packet?start=${start}&end=${end}`);
    const table = q(root, 'certifier-packet-herd-table');
    expect(table.textContent).toContain('=1+1');
    expect(table.textContent).toContain('EID-9');
    expect(table.textContent).toContain('Cow (Beef Cattle)');
    expect(table.textContent).toContain('Male');
    expect(table.textContent).toContain('Home Place');
    expect(table.textContent).toContain('AGA Certified');
    expect(table.textContent).toContain('AFF-1');
    expect(table.textContent).toContain('Age');
    expect(table.textContent).toContain('Sold');
    expect(table.textContent).toContain('Neighbor');
    expect(table.textContent).toContain('Antibiotics');
    expect(table.textContent).toContain('\u2298');
    expect(table.textContent).toContain('NOP');
    expect(table.textContent).toContain('Lot');
    expect(table.textContent).toContain('4');
    expect(table.textContent).not.toContain('Outsider');
    expect(q(root, 'certifier-packet-herd-archived-bessie').textContent).toContain('\u25A3');
    expect(q(root, 'certifier-packet-herd-archived-bessie').textContent).toContain('Archived');
    const csv = clickCsv(root, 'certifier-packet-csv-herd');
    expect(headersOf(csv.csv)).toBe([
      'Tag', 'Name', 'EID', 'Class', 'Sex', 'Lot head count', 'Birth date', 'Origin',
      'Born & raised USA', 'Source farm', 'Source program status', 'Acquired date',
      'AGA affidavit', 'AGA affidavit ref', 'Cull date', 'Cull reason', 'Exit type',
      'Exit destination', 'Disqualified standards', 'Disqualified date', 'Disqualification reason',
      'Certifier notified date', 'Attachments', 'Archived',
    ].join(','));
    expect(csv.csv).toContain("'=1+1");
    expect(csv.csv).not.toContain('\u2014');
    expect(csv.csv).toContain('Archived');
    expect(csv.filename).toBe(csvFilename({
      farmName: 'North Farm', reportKey: 'certifier-packet-herd', start, end,
    }));
  });
});

describe('7. pasture, days and off-pasture windows', () => {
  it('asks the DMI and day-count reports for the selected period', () => {
    const today = todayUtc();
    const start = addDays(today, -20);
    const end = addDays(today, 20);
    seedBase({ standards: ['nop'] });
    put('grazingSeasons', 'grazing_seasons', {
      id: 'season-1', seasonYear: Number(today.slice(0, 4)), startDate: start, endDate: end, archivedAt: null,
    });
    const spy = vi.spyOn(dmiGroup, 'computeDmiByGroup');
    const root = show(`#/reports/certifier-packet?start=${start}&end=${end}`);
    expect(spy).toHaveBeenCalled();
    const args = spy.mock.calls.at(-1)[0];
    expect(args.windowStart).toBe(start);
    expect(args.countedThrough).toBe(today);
    const names = (spy.mock.results.at(-1).value || []).map((row) => row.name).filter(Boolean);
    const table = q(root, 'certifier-packet-pasture-groups-table');
    for (const name of names) expect(table.textContent).toContain(name);
    spy.mockRestore();
  });

  it('keeps off-pasture rows that overlap the counted period and labels the reason', () => {
    const rows = offPastureWindows({
      operationId: 'op',
      start: '2026-06-01',
      end: '2026-06-30',
      today: '2026-06-15',
      events: [
        { id: 'e1', operationId: 'op' },
        { id: 'e2', operationId: 'op', dateOut: '2026-06-20' },
      ],
      locations: [
        { id: 'land', name: 'Dry lot', type: 'land' },
        { id: 'barn', name: 'Barn', type: 'confinement' },
        { id: 'pasture', name: 'Home pasture', type: 'land' },
      ],
      groups: [{ id: 'g', name: 'Cows' }, { id: 'h', name: 'Calves' }],
      groupWindows: [
        { id: 'gw', eventId: 'e1', groupId: 'g', dateJoined: '2026-06-01', dateLeft: '2026-06-10' },
        { id: 'gw2', eventId: 'e1', groupId: 'h', dateJoined: '2026-06-08', dateLeft: null },
      ],
      paddockWindows: [
        { id: 'dry', eventId: 'e1', locationId: 'land', dateOpened: '2026-06-01', dateClosed: '2026-06-05', noPasture: true },
        { id: 'barn', eventId: 'e1', locationId: 'barn', dateOpened: '2026-06-06', dateClosed: '2026-06-08' },
        { id: 'weather', eventId: 'e2', locationId: 'land', dateOpened: '2026-06-10', dateClosed: null, confinementReason: 'inclement_weather' },
        { id: 'note', eventId: 'e2', locationId: 'land', dateOpened: '2026-06-12', dateClosed: '2026-06-12', confinementNote: '  Sorting  ' },
        { id: 'edge', eventId: 'e1', locationId: 'land', dateOpened: '2026-06-30', dateClosed: '2026-06-30', noPasture: true },
        { id: 'after', eventId: 'e1', locationId: 'land', dateOpened: '2026-07-01', dateClosed: '2026-07-02', noPasture: true },
        { id: 'graze', eventId: 'e1', locationId: 'pasture', dateOpened: '2026-06-01', dateClosed: '2026-06-20' },
      ],
    });
    expect(rows.map((row) => row.id)).toEqual(['dry', 'barn', 'weather', 'note', 'edge']);
    expect(rows[0].groups).toEqual(['Cows']);
    expect(rows[0].locationType).toBe('land_stored');
    expect(rows[1].locationType).toBe('confinement');
    expect(rows[2].open).toBe(true);
    expect(rows[2].reason).toBe('inclement_weather');
    expect(rows[3].note).toBe('Sorting');

    const today = todayUtc();
    const start = addDays(today, -10);
    const end = addDays(today, 10);
    seedBase({ standards: [] });
    put('locations', 'locations', { id: 'land', name: 'Dry lot', type: 'land' });
    put('events', 'events', { id: 'e1', name: 'Stay' });
    put('groups', 'groups', { id: 'g', name: 'Cows' });
    put('eventGroupWindows', 'event_group_windows', {
      id: 'gw', eventId: 'e1', groupId: 'g', dateJoined: start, dateLeft: end,
    });
    put('eventPaddockWindows', 'event_paddock_windows', {
      id: 'dry', eventId: 'e1', locationId: 'land', dateOpened: start, dateClosed: today,
      noPasture: true, confinementReason: 'inclement_weather', confinementNote: 'Ice',
    });
    const root = show(`#/reports/certifier-packet?start=${start}&end=${end}`);
    const table = q(root, 'certifier-packet-off-pasture-table');
    expect(table.textContent).toContain('Dry lot');
    expect(table.textContent).toContain('Land (100% stored feed)');
    expect(table.textContent).toContain('Cows');
    expect(table.textContent).toContain('Inclement weather');
    expect(table.textContent).toContain('Ice');
    const csv = clickCsv(root, 'certifier-packet-csv-off-pasture');
    expect(headersOf(csv.csv)).toBe('Paddock / location,Location type,Groups,Start,End,Reason,Note');
    expect(csv.csv).toContain('Inclement weather');
    expect(csv.csv).not.toContain('\u2014');
  });

  it('clips off-pasture rows to countedThrough and still overlaps callouts on the selected end', () => {
    const packet = buildCertifierPacket({
      operation: { id: 'op', name: 'North', timezone: 'UTC', certificationStandards: ['nop'] },
      operationId: 'op',
      period: {
        start: '2026-05-01', end: '2026-07-01', countedThrough: '2026-06-01', clipped: true, invalid: false,
      },
      today: '2026-06-01',
      tz: 'UTC',
      grazingSeasons: [{
        id: 's', operationId: 'op', seasonYear: 2026, startDate: '2026-06-15', endDate: '2026-07-15', archivedAt: null,
      }],
      events: [{ id: 'e', operationId: 'op' }],
      locations: [{ id: 'l', name: 'Lot', type: 'land' }],
      paddockWindows: [
        { id: 'past', eventId: 'e', locationId: 'l', dateOpened: '2026-05-20', dateClosed: '2026-05-25', noPasture: true, operationId: 'op' },
        { id: 'future', eventId: 'e', locationId: 'l', dateOpened: '2026-06-20', dateClosed: '2026-06-25', noPasture: true, operationId: 'op' },
      ],
    });
    expect(packet.calloutYears.overlapping).toEqual([2026]);
    expect(packet.calloutYears.match).toBeNull();
    expect(packet.sections.offPasture.map((row) => row.id)).toEqual(['past']);
  });
});

describe('8. feed batches', () => {
  it('includes fed, purchased and supplement-linked batches, drops pool kinds, and sums dry matter', () => {
    const batches = [
      { id: 'fed', operationId: 'op', name: 'Fed hay', batchNumber: '2', weightPerUnitKg: 1, dmPct: 100, unit: 'kg', purchaseDate: '2020-01-01', archived: false },
      { id: 'bought', operationId: 'op', name: 'Bought', batchNumber: '3', purchaseDate: '2026-06-04', archived: true, grainFreeAttested: true, organicCertified: false, forageCropStage: 'vegetative', supplier: 'Mill Co', supplierAttestationRef: 'REF-1', organicCertificateRef: 'OC-1' },
      { id: 'linked', operationId: 'op', name: 'Mineral', batchNumber: '4', purchaseDate: '2020-01-01' },
      { id: 'pool', operationId: 'op', name: 'Pool only', purchaseDate: '2020-01-01' },
      { id: 'old', operationId: 'op', name: 'Old', purchaseDate: '2020-01-01' },
    ];
    const rows = feedBatchesForPeriod({
      operationId: 'op',
      start: '2026-06-01',
      end: '2026-06-30',
      batches,
      feedEntries: [
        { batchId: 'fed', date: '2026-06-02', quantity: 10 },
        { batchId: 'fed', date: '2026-06-03', quantity: 5, kind: 'pool_carry' },
        { batchId: 'pool', date: '2026-06-02', quantity: 8, kind: 'pool_removal' },
        { batchId: 'old', date: '2026-05-01', quantity: 3 },
      ],
      supplementLogs: [
        { id: 's', operationId: 'op', batchId: 'linked', fedOn: '2026-06-05' },
      ],
    });
    expect(rows.map((row) => row.batch.id)).toEqual(['bought', 'fed', 'linked']);
    expect(rows.find((row) => row.batch.id === 'fed').dmKg).toBe(10);
    expect(rows.find((row) => row.batch.id === 'bought').dmKg).toBeNull();
  });

  it('shows attestations, the archived mark, and the dry-matter total on the page', () => {
    const today = todayUtc();
    const start = addDays(today, -5);
    const end = addDays(today, 5);
    seedBase({ unitSystem: 'metric', standards: [] });
    put('feedTypes', 'feed_types', { id: 'ft', name: 'Orchard grass', category: 'hay' });
    put('batches', 'batches', {
      id: 'fed', name: 'Meadow hay', batchNumber: '12', feedTypeId: 'ft', source: 'purchase',
      supplier: 'Mill Co', supplierAttestationRef: 'REF-1', forageCropStage: 'vegetative',
      grainFreeAttested: true, organicCertified: false, organicCertificateRef: 'OC-1',
      weightPerUnitKg: 1, dmPct: 100, unit: 'kg', purchaseDate: '2020-01-01', archived: false,
    });
    put('batches', 'batches', {
      id: 'old', name: 'Old hay', batchNumber: '9', purchaseDate: today, archived: true,
    });
    put('eventFeedEntries', 'event_feed_entries', {
      id: 'entry', batchId: 'fed', date: today, quantity: 10,
    });
    const root = show(`#/reports/certifier-packet?start=${start}&end=${end}`);
    const table = q(root, 'certifier-packet-feed-batches-table');
    expect(table.textContent).toContain('Meadow hay');
    expect(table.textContent).toContain('12');
    expect(table.textContent).toContain('Orchard grass');
    expect(table.textContent).toContain('Hay');
    expect(table.textContent).toContain('Purchase');
    expect(table.textContent).toContain('Mill Co');
    expect(table.textContent).toContain('REF-1');
    expect(table.textContent).toContain('Vegetative');
    expect(table.textContent).toContain('Yes');
    expect(table.textContent).toContain('No');
    expect(table.textContent).toContain('OC-1');
    expect(table.textContent).toContain('Old hay');
    expect(q(root, 'certifier-packet-batch-archived-old').textContent).toContain('Archived');
    const csv = clickCsv(root, 'certifier-packet-csv-feed-batches');
    expect(headersOf(csv.csv)).toBe([
      'Batch', 'Batch #', 'Feed type', 'Feed category', 'Source', 'Supplier', 'Supplier ref',
      'Crop stage', 'Grain-free', 'Organic', 'Organic cert ref', 'DM fed in period (kg)',
      'Attachments', 'Archived',
    ].join(','));
    expect(csv.csv).toContain(String(metricNumber(10, 'metric')));
    expect(csv.csv).not.toContain('\u2014');
  });

  it.each(['imperial', 'metric'])('labels pasture dry matter in %s', (unitSystem) => {
    const today = todayUtc();
    seedBase({ unitSystem, standards: [] });
    const root = show(`#/reports/certifier-packet?start=${addDays(today, -3)}&end=${addDays(today, 3)}`);
    const unit = unitSystem === 'imperial' ? 'lbs' : 'kg';
    const text = q(root, 'certifier-packet-pasture-groups-table').textContent;
    expect(text).toContain(`Pasture DM (${unit})`);
    expect(text).toContain(`Stored feed DM (${unit})`);
    expect(text).toContain(`Total DM (${unit})`);
    expect(text).toContain('Flags');
  });
});

describe('9. supplements', () => {
  it('lists the period newest first, marks archives, and does not judge a daily limit', () => {
    const today = todayUtc();
    const start = addDays(today, -10);
    const end = today;
    seedBase({ standards: ['opt'] });
    put('animals', 'animals', { id: 'cow', tagNum: '2', name: 'Bessie' });
    put('groups', 'groups', { id: 'g', name: 'Cows' });
    put('batches', 'batches', { id: 'b', name: 'Mineral bag', batchNumber: '1' });
    put('supplementLogs', 'supplement_logs', {
      id: 'early', fedOn: addDays(today, -4), fedTime: '08:00', supplementName: 'Early mineral',
      supplementKind: 'mineral_vitamin', amount: 2, unit: 'kg', animalId: 'cow', groupId: 'g',
      headCount: 10, batchId: 'b', receiptRef: 'R-1', archivedAt: null,
    });
    put('supplementLogs', 'supplement_logs', {
      id: 'late', fedOn: today, fedTime: '09:00', supplementName: 'Late mineral',
      supplementKind: 'mineral_vitamin', amount: 4, unit: 'kg', headCount: 10, archivedAt: `${today}T12:00:00.000Z`,
    });
    put('supplementLogs', 'supplement_logs', {
      id: 'outside', fedOn: addDays(today, -40), supplementName: 'Old mineral', supplementKind: 'other', amount: 1, unit: 'kg',
    });
    const root = show(`#/reports/certifier-packet?start=${start}&end=${end}`);
    expect(q(root, 'certifier-packet-supplement-note').textContent)
      .toBe('Shown as recorded. Supplement daily limits are not checked by GTHO.');
    const body = [...q(root, 'certifier-packet-supplements-table').querySelectorAll('tbody tr')];
    expect(body[0].textContent).toContain('Late mineral');
    expect(body[1].textContent).toContain('Early mineral');
    expect(q(root, 'certifier-packet-supplements-table').textContent).not.toContain('Old mineral');
    expect(body[0].textContent).toContain('Mineral / vitamin');
    expect(q(root, 'certifier-packet-supplement-archived-late').textContent).toContain('Archived');
    const csv = clickCsv(root, 'certifier-packet-csv-supplements');
    expect(headersOf(csv.csv)).toBe([
      'Date', 'Time', 'Supplement', 'Kind', 'Amount', 'Unit', 'Animal / lot', 'Group',
      'Head count', 'Per head', 'Batch', 'Receipt ref', 'Attachments', 'Archived',
    ].join(','));
    expect(csv.csv).not.toMatch(/\bcap\b/i);
    expect(csv.csv).not.toMatch(/pass\/fail/i);
    expect(root.textContent).not.toMatch(/\bcap\b/i);
    const headers = [...q(root, 'certifier-packet-supplements-table').querySelectorAll('th')].map((th) => th.textContent);
    expect(headers).not.toContain('Cap');
    expect(headers).not.toContain('Status');
  });
});

describe('10. treatments and program status', () => {
  it('filters treatments by the operation time zone and keeps current program status only', () => {
    const animals = [
      { id: 'ny', operationId: 'op', tagNum: '1', name: 'Ny' },
      { id: 'held', operationId: 'op', tagNum: '2', name: 'Held', disqualifiedStandards: ['nop'], disqualifiedAt: '2020-01-01T12:00:00.000Z' },
      { id: 'told', operationId: 'op', tagNum: '3', name: 'Told', certifierNotifiedAt: '2026-06-14T12:00:00.000Z' },
      { id: 'old', operationId: 'op', tagNum: '4', name: 'Old', disqualifiedAt: '2020-01-01T12:00:00.000Z', disqualifiedStandards: ['aga'] },
    ];
    const treatments = [
      { id: 'edge', animalId: 'ny', operationId: 'op', treatedAt: '2026-06-15T03:00:00.000Z', product: 'Edge' },
    ];
    const ny = buildCertifierPacket({
      operationId: 'op',
      operation: { id: 'op', timezone: 'America/New_York', certificationStandards: [] },
      tz: 'America/New_York',
      period: { start: '2026-06-14', end: '2026-06-14', countedThrough: '2026-06-14', invalid: false },
      animals,
      treatments,
      memberships: [{ animalId: 'held', groupId: 'g', dateJoined: '2026-01-01', dateLeft: null }],
    });
    expect(ny.sections.treatments.map((row) => row.id)).toEqual(['edge']);
    expect(ny.sections.programStatus.map((row) => row.id).sort()).toEqual(['held', 'told']);
    const utc = buildCertifierPacket({
      operationId: 'op',
      operation: { id: 'op', timezone: 'UTC', certificationStandards: [] },
      tz: 'UTC',
      period: { start: '2026-06-14', end: '2026-06-14', countedThrough: '2026-06-14', invalid: false },
      animals,
      treatments,
      memberships: [],
    });
    expect(utc.sections.treatments).toEqual([]);
    expect(utc.sections.herd).toEqual([]);
    expect(utc.sections.programStatus.map((row) => row.id)).toEqual(['told']);
  });

  it('shows the farm-zone treatment date and the current-status note', () => {
    seedBase({ timezone: 'America/New_York', standards: ['nop'] });
    put('animals', 'animals', {
      id: 'cow', tagNum: '8', name: 'Bessie', disqualifiedStandards: ['nop'],
      disqualifiedAt: '2026-06-14T12:00:00.000Z', disqualificationReason: 'Treated',
    });
    put('treatmentTypes', 'treatment_types', { id: 'tt', name: 'Antibiotic' });
    put('animalTreatments', 'animal_treatments', {
      id: 'tx', animalId: 'cow', treatmentTypeId: 'tt', treatedAt: '2026-06-15T03:00:00.000Z',
      product: 'Pen', treatmentClass: 'antibiotic', receiptRef: 'RX-1',
      archivedAt: '2026-06-15T12:00:00.000Z',
    });
    const root = show('#/reports/certifier-packet?start=2026-06-14&end=2026-06-14');
    const table = q(root, 'certifier-packet-treatments-table');
    expect(table.textContent).toContain('June 14, 2026');
    expect(table.querySelector('tbody td:nth-child(2)').textContent).toBe('8');
    expect(table.textContent).toContain('Antibiotic');
    expect(table.textContent).toContain('Pen');
    expect(table.textContent).toContain('RX-1');
    expect(q(root, 'certifier-packet-treatment-archived-tx').textContent).toContain('Archived');
    expect(q(root, 'certifier-packet-program-note').textContent)
      .toBe('GTHO keeps the current program status only; earlier status changes are not stored separately.');
    expect(q(root, 'certifier-packet-program-status-table').querySelector('tbody td').textContent).toBe('8');
    const csv = clickCsv(root, 'certifier-packet-csv-treatments');
    expect(headersOf(csv.csv)).toBe('Date,Animal,Treatment type,Product,Treatment class,Receipt ref,Attachments,Archived');
    expect(csv.csv).toContain('2026-06-14');
    expect(csv.csv).not.toContain('\u2014');
    const program = clickCsv(root, 'certifier-packet-csv-program-status');
    expect(headersOf(program.csv)).toBe('Animal,Disqualified standards,Disqualified date,Disqualification reason,Certifier notified date,Archived');
  });
});

describe('11. attachments', () => {
  it('keeps operation files, section subjects, and overlapping seasons', () => {
    const seasons = [
      { id: 'in', operationId: 'op', seasonYear: 2026, startDate: '2026-06-01', endDate: '2026-06-30' },
      { id: 'out', operationId: 'op', seasonYear: 2024, startDate: '2024-06-01', endDate: '2024-06-30' },
      { id: 'span', operationId: 'op', seasonYear: 2026, startDate: '2026-06-20', endDate: '2026-07-20' },
      { id: 'later', operationId: 'op', seasonYear: 2025, startDate: '2025-08-01', endDate: '2025-08-31' },
    ];
    const rows = attachmentIndexRows({
      operationId: 'op',
      grazingSeasons: seasons,
      start: '2026-06-01',
      end: '2026-06-30',
      attachments: [
        { id: 'op-file', operationId: 'op', subjectType: 'operation', subjectId: 'op' },
        { id: 'cow-file', operationId: 'op', subjectType: 'animal', subjectId: 'cow' },
        { id: 'stray', operationId: 'op', subjectType: 'animal', subjectId: 'stray' },
        { id: 'batch-file', operationId: 'op', subjectType: 'batch', subjectId: 'batch' },
        { id: 'tx-file', operationId: 'op', subjectType: 'treatment', subjectId: 'tx' },
        { id: 'sup-file', operationId: 'op', subjectType: 'supplement_log', subjectId: 'sup' },
        { id: 'season-listed', operationId: 'op', subjectType: 'grazing_season', subjectId: 'out' },
        { id: 'season-span', operationId: 'op', subjectType: 'grazing_season', subjectId: 'span' },
        { id: 'season-later', operationId: 'op', subjectType: 'grazing_season', subjectId: 'later' },
        { id: 'other-op', operationId: 'nope', subjectType: 'operation', subjectId: 'nope' },
      ],
    }, {
      animals: new Set(['cow']),
      batches: new Set(['batch']),
      treatments: new Set(['tx']),
      supplements: new Set(['sup']),
      seasons: new Set(['in', 'out']),
    });
    expect(rows.map((row) => row.id)).toEqual([
      'op-file', 'cow-file', 'batch-file', 'tx-file', 'sup-file', 'season-listed', 'season-span',
    ]);
  });

  it('downloads with a five-minute signed URL, and offline or a missing file uses an alert', async () => {
    const today = todayUtc();
    seedBase({ standards: [] });
    put('certificationAttachments', 'certification_attachments', {
      id: 'file-1', subjectType: 'operation', subjectId: OP, kind: 'organic_certificate',
      label: 'Certificate', fileName: 'certificate.pdf', storagePath: 'ops/certificate.pdf',
      byteSize: 1048576, createdAt: `${today}T12:00:00.000Z`, archivedAt: `${today}T12:00:00.000Z`,
    });
    const root = show(`#/reports/certifier-packet?start=${addDays(today, -2)}&end=${addDays(today, 2)}`);
    expect(q(root, 'certifier-packet-attachments-note').textContent).toContain('stored privately');
    expect(q(root, 'certifier-packet-attachments-table').textContent).toContain('1.0 MB');
    expect(q(root, 'certifier-packet-attachment-archived-file-1').textContent).toContain('Archived');
    const button = q(root, 'certifier-packet-attachment-download-file-1');
    expect(button.textContent).toBe('Download');

    onLine = false;
    button.click();
    expect(storage.createSignedUrl).not.toHaveBeenCalled();
    expect(q(root, 'certifier-packet-attachment-error-file-1').getAttribute('role')).toBe('alert');
    expect(q(root, 'certifier-packet-attachment-error-file-1').textContent)
      .toContain('Connect to the internet to upload or open attachments.');

    onLine = true;
    storage.createSignedUrl.mockResolvedValueOnce({ data: null, error: { message: 'missing' } });
    button.click();
    await vi.waitFor(() => {
      expect(q(root, 'certifier-packet-attachment-error-file-1').textContent).toContain('File not available');
    });
    expect(q(root, 'certifier-packet-attachment-error-file-1').getAttribute('role')).toBe('alert');
    expect(storage.from).toHaveBeenCalledWith('certification-attachments');
    expect(storage.createSignedUrl).toHaveBeenCalledWith('ops/certificate.pdf', 300, { download: 'certificate.pdf' });

    storage.createSignedUrl.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    button.click();
    await vi.waitFor(() => {
      expect(q(root, 'certifier-packet-attachment-error-file-1').textContent)
        .toContain('Connect to the internet to upload or open attachments.');
    });

    storage.createSignedUrl.mockResolvedValueOnce({ data: { signedUrl: 'https://example.com/signed' }, error: null });
    button.click();
    await vi.waitFor(() => {
      expect(storage.createSignedUrl).toHaveBeenCalledTimes(3);
    });
    const csv = clickCsv(root, 'certifier-packet-csv-attachments');
    expect(headersOf(csv.csv)).toBe('Record type,Record,Document kind,Label,File name,Size,Uploaded,Archived');
    expect(csv.csv).not.toContain('http');
    expect(csv.csv).not.toContain('Download');
    expect(csv.csv).not.toContain('\u2014');
    expect(csv.csv).toContain('certificate.pdf');
    expect(csv.csv).toContain('Organic certificate');
  });
});

describe('12. spreadsheets', () => {
  it('uses the section file names and exact headers, with an empty file still offered', () => {
    const today = todayUtc();
    const start = addDays(today, -4);
    const end = addDays(today, 4);
    seedBase({ unitSystem: 'metric', standards: ['nop', 'opt'] });
    put('grazingSeasons', 'grazing_seasons', {
      id: 'season', seasonYear: Number(today.slice(0, 4)), startDate: start, endDate: end, archivedAt: null, notes: 'Spring',
    });
    const root = show(`#/reports/certifier-packet?start=${start}&end=${end}`);
    const unit = 'kg';
    const files = {
      'certifier-packet-csv-callouts': {
        key: 'certifier-packet-callouts',
        header: 'Season year,Standard,Check,Subject,Value,Threshold,Status,Detail',
      },
      'certifier-packet-csv-seasons': {
        key: 'certifier-packet-seasons',
        header: 'Year,Start,End,Days,Notes,Attachments,Archived',
      },
      'certifier-packet-csv-pasture-groups': {
        key: 'certifier-packet-pasture-groups',
        header: `Group,Head (end of period),Pasture DM (${unit}),Stored feed DM (${unit}),Total DM (${unit}),% DMI from pasture,Days counted,Pasture days,Stored-only days,Flags,NOP pasture share`,
      },
      'certifier-packet-csv-pasture-animals': {
        key: 'certifier-packet-pasture-animals',
        header: `Animal,Group(s) in period,Days in group,Pasture DM (${unit}),Stored feed DM (${unit}),Total DM (${unit}),% DMI from pasture,Pasture days,Stored-only days,Flags,Attachments,Archived,OPT pasture share`,
      },
      'certifier-packet-csv-feed-deliveries': {
        key: 'certifier-packet-feed-deliveries',
        header: 'Batch,Batch #,Delivery date,Delivery location,Came from storage,Amount,Amount unit,Groups there',
      },
    };
    for (const [id, spec] of Object.entries(files)) {
      const file = clickCsv(root, id);
      expect(headersOf(file.csv), id).toBe(spec.header);
      expect(file.csv, id).not.toContain('\u2014');
      expect(file.filename, id).toBe(csvFilename({
        farmName: 'North Farm', reportKey: spec.key, start, end,
      }));
    }
    const guarded = toCsv(
      [{ key: 'name', header: 'Name', type: 'text' }],
      [{ name: '=1+1' }],
    );
    expect(guarded).toContain("'=1+1");
    const empty = clickCsv(root, 'certifier-packet-csv-feed-deliveries');
    expect(empty.csv.replace(/^\uFEFF/, '').split('\r\n')).toHaveLength(1);
    expect(q(root, 'certifier-packet-method')).not.toBeNull();
    expect(root.textContent).toContain('Dry matter intake (DMI) is each animal');
    expect(root.textContent).toContain('Pasture DM is implied pasture intake');
    expect(root.textContent).toContain('Pasture days are days the animal or group was on a paddock');
    expect(root.textContent).toContain('Threshold callouts compare records with the standards');
    expect(root.textContent).toContain('Archived records are kept for certification history');
  });
});

describe('13. print', () => {
  it('prints the eight sections without controls, then removes the root', () => {
    seedBase({ standards: ['nop'] });
    const root = show('#/reports/certifier-packet?start=2026-06-01&end=2026-06-30');
    q(root, 'certifier-packet-print').click();
    const printed = document.getElementById('certifier-packet-print');
    expect(printed).not.toBeNull();
    expect(document.body.classList.contains('printing-certifier-packet')).toBe(true);
    expect(window.print).toHaveBeenCalledTimes(1);
    expect(printed.querySelector('[data-testid="certifier-packet-header"]')).not.toBeNull();
    for (const id of [
      'certifier-packet-summary', 'certifier-packet-herd', 'certifier-packet-pasture',
      'certifier-packet-feed', 'certifier-packet-supplements', 'certifier-packet-treatments',
      'certifier-packet-attachments', 'certifier-packet-method',
    ]) {
      expect(printed.querySelector(`[data-testid="${id}"]`), id).not.toBeNull();
    }
    expect(printed.querySelector('button')).toBeNull();
    expect(printed.querySelector('[data-testid="reports-period"]')).toBeNull();
    expect(printed.querySelector('[data-testid="certifier-packet-presets"]')).toBeNull();
    expect(printed.querySelector('.reports-sort-ind')).toBeNull();
    expect(printed.querySelector('[data-testid^="certifier-packet-attachment-download-"]')).toBeNull();
    window.dispatchEvent(new Event('afterprint'));
    expect(document.getElementById('certifier-packet-print')).toBeNull();
    expect(document.body.classList.contains('printing-certifier-packet')).toBe(false);

    q(root, 'certifier-packet-print').click();
    expect(document.getElementById('certifier-packet-print')).not.toBeNull();
    window.location.hash = '#/reports';
    window.dispatchEvent(new Event('hashchange'));
    expect(document.getElementById('certifier-packet-print')).toBeNull();
    expect(document.body.classList.contains('printing-certifier-packet')).toBe(false);
  });

  it('disables print when the range is invalid', () => {
    seedBase();
    const root = show('#/reports/certifier-packet?start=2026-06-20&end=2026-06-01');
    const button = q(root, 'certifier-packet-print');
    expect(button.disabled).toBe(true);
    expect(q(root, 'reports-period-empty')).not.toBeNull();
    button.click();
    expect(document.getElementById('certifier-packet-print')).toBeNull();
    expect(window.print).not.toHaveBeenCalled();
  });
});

describe('14. existing reports stay on their own columns', () => {
  it('does not add a pasture-share callout to DMI by group unless that report matched a season', () => {
    seedBase({ standards: ['nop'] });
    window.location.hash = '#/reports/dmiByGroup';
    const node = renderDmiByGroupReport();
    expect(node.textContent || '').not.toContain('Certifier audit packet');
    expect(node.querySelector('[data-testid="reports-dmi-group-nop-callout"]')).toBeNull();
    const groupSrc = readFileSync('src/features/reports/dmi-by-group-report.js', 'utf8');
    const animalSrc = readFileSync('src/features/reports/dmi-by-animal-report.js', 'utf8');
    expect(groupSrc).not.toContain('certifier-packet');
    expect(animalSrc).not.toContain('certifier-packet');
  });
});

describe('packet builder notes', () => {
  it('records history, unallocated and lot coverage only when those rows exist', () => {
    const packet = buildCertifierPacket({
      operation: { id: 'op', name: 'North', certificationStandards: ['nop'] },
      operationId: 'op',
      period: { start: '2026-06-01', end: '2026-06-30', countedThrough: '2026-06-30', invalid: false },
      tz: 'UTC',
      animalRows: [{ animalId: 'lot', name: 'Lot', isBulk: true }],
      historicalGroups: [{ label: 'Winter' }],
      unallocated: [{ reason: 'unknown', days: 1 }],
      groupRows: [],
    });
    expect(packet.notes).toEqual(['history', 'groupHistory', 'unallocated', 'lot']);
    expect(packet.neutral).toBe(false);
    expect(packet.header.standards).toEqual(['nop']);
  });
});

describe('Certifier audit packet callouts CSV button deduplication', () => {
  it('renders only the packet callouts CSV button and omits the inner Season callouts CSV button', () => {
    seedBase({ standards: ['nop', 'opt'] });
    put('grazingSeasons', 'grazing_seasons', {
      id: 'gs-dedup-2026', seasonYear: 2026, startDate: '2026-04-15', endDate: '2026-10-31',
    });
    const root = show('#/reports/certifier-packet?start=2026-04-15&end=2026-10-31');
    expect(q(root, 'certifier-packet-csv-callouts')).toBeTruthy();
    expect(q(root, 'reports-cert-callouts-csv')).toBeNull();
  });
});
