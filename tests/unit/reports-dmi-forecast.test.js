/**
 * Forecast DMI by group. Covers the locked brief's calculation, as-of,
 * attachment, birth-age, screen, and CSV rules.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { _reset, add } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import { groupDayDmi } from '../../src/calcs/window-helpers.js';
import { csvFilename, toCsv } from '../../src/utils/csv.js';
import { formatShortDate } from '../../src/utils/date-format.js';
import { metricNumber } from '../../src/features/reports/report-table.js';
import {
  buildDmiForecast, resolveForecastAsOf, roundHalfUp1, forecastAgeMonths,
  dmiForecastCsvModel, dmiForecastCsvFilename, renderDmiForecastView, renderDmiForecastReport,
} from '../../src/features/reports/dmi-forecast-report.js';

const AS_OF = '2026-06-15';
const TODAY = '2026-12-26';
const GAP = 'Some animals have no weight. The group forecast uses the group average weight for them, so the animal rows may not add up to the group forecast.';
const HISTORY = 'Historical snapshot. Weights, group membership and lactation are read as of this date. Class, DMI % settings and lot head counts are the current values. Pregnancy shows the current record, or Unknown when a later birth cleared it.';

beforeAll(() => setLocale('en', en));

function cowClass(extra = {}) {
  return {
    id: 'cls-cow', species: 'beef_cattle', role: 'cow', name: 'Cow',
    dmiPct: 2.5, dmiPctLactating: 3, defaultWeightKg: 500, weaningAgeDays: null, ...extra,
  };
}

function calfClass(extra = {}) {
  return {
    id: 'cls-calf', species: 'beef_cattle', role: 'calf', name: 'Calf',
    dmiPct: 3, dmiPctLactating: null, defaultWeightKg: 113, weaningAgeDays: 205, ...extra,
  };
}

function animal(id, extra = {}) {
  return {
    id, sex: 'female', active: true, isBulk: false, classId: 'cls-cow',
    tagNum: id, name: null, confirmedBred: false, confirmedBredDate: null,
    weaned: null, birthDate: null, cullDate: null, damId: null, archivedAt: null,
    bulkHeadCount: null, ...extra,
  };
}

function group(id, name, extra = {}) {
  return { id, name, archivedAt: null, ...extra };
}

function mem(animalId, groupId, dateJoined = '2020-01-01', dateLeft = null) {
  return { animalId, groupId, dateJoined, dateLeft };
}

function wt(animalId, weightKg, recordedAt) {
  return { animalId, weightKg, recordedAt };
}

function opened(groupIds) {
  return {
    events: [{ id: 'ev-open', dateIn: '2020-01-01', dateOut: null }],
    groupWindows: groupIds.map((groupId) => ({
      id: `gw-${groupId}`, eventId: 'ev-open', groupId, dateJoined: '2020-01-01', dateLeft: null,
    })),
    paddockWindows: [],
  };
}

function forecast(partial = {}) {
  const groupIds = (partial.groups || []).map((row) => row.id);
  const open = partial.events ? {} : opened(groupIds);
  return buildDmiForecast({
    asOf: AS_OF,
    today: AS_OF,
    tz: 'UTC',
    unitSystem: 'metric',
    groups: [],
    animals: [],
    memberships: [],
    animalClasses: [cowClass(), calfClass()],
    animalWeightRecords: [],
    calvingRecords: [],
    animalLactationPeriods: [],
    paddockWindows: [],
    ...open,
    ...partial,
  });
}

function sectionRows(model, groupId) {
  const section = model.groups.find((row) => row.id === groupId) || model.ungrouped;
  return section.rows;
}

function desktopRow(view, testId) {
  return view.querySelector(`[data-testid="${testId}"]`);
}

function flagParts(node) {
  return {
    icon: node.querySelector('.reports-flag-icon'),
    label: node.querySelector('.reports-flag-label'),
  };
}

describe('age rounding', () => {
  it('rounds half up to one decimal', () => {
    expect(roundHalfUp1(1.25)).toBe(1.3);
    expect(roundHalfUp1(10.25)).toBe(10.3);
    expect(forecastAgeMonths('2026-02-18', '2026-12-26')).toBe(10.2);
    expect(forecastAgeMonths('2026-12-01', '2026-12-26')).toBe(0.8);
    expect(forecastAgeMonths('2026-12-26', '2026-12-26')).toBe(0);
  });
});

describe('as-of resolution', () => {
  it('defaults to today and rejects a future or invalid day', () => {
    expect(resolveForecastAsOf('#/reports/dmiForecast', TODAY)).toBe(TODAY);
    expect(resolveForecastAsOf('#/reports/dmiForecast?asOf=2999-01-01', TODAY)).toBe(TODAY);
    expect(resolveForecastAsOf('#/reports/dmiForecast?asOf=2026-02-31', TODAY)).toBe(TODAY);
    expect(resolveForecastAsOf('#/reports/dmiForecast?asOf=not-a-date', TODAY)).toBe(TODAY);
    expect(resolveForecastAsOf('#/reports/dmiForecast?asOf=2026-06-15', TODAY)).toBe('2026-06-15');
    expect(resolveForecastAsOf('#/reports/dmiForecast?asOf=2026-12-26', TODAY)).toBe(TODAY);
  });
});

describe('group forecast rows', () => {
  it('lists individuals, a bulk lot, and a female lot split into lactating and dry', () => {
    const model = forecast({
      groups: [group('g', 'Herd')],
      animalClasses: [cowClass(), { id: 'cls-ewe', species: 'sheep', role: 'ewe', name: 'Ewe', dmiPct: 3, dmiPctLactating: 4.5, defaultWeightKg: 60 }],
      animals: [
        animal('cow', { tagNum: '12' }),
        animal('ram', { sex: 'male', isBulk: true, bulkHeadCount: 2, classId: 'cls-cow', tagNum: 'Rams', name: 'Rams' }),
        animal('ewes', { sex: 'female', isBulk: true, bulkHeadCount: 10, classId: 'cls-ewe', tagNum: '', name: 'Ewes' }),
      ],
      memberships: [mem('cow', 'g'), mem('ram', 'g'), mem('ewes', 'g')],
      animalWeightRecords: [wt('cow', 400, '2026-03-01'), wt('ram', 300, '2026-03-01'), wt('ewes', 1000, '2026-03-01')],
      animalLactationPeriods: [{ animalId: 'ewes', startDate: '2026-01-01', endDate: null, headCount: 4 }],
    });
    const rows = sectionRows(model, 'g');
    expect(rows.map((row) => row.animalId)).toEqual(['cow', 'ewes', 'ewes', 'ram']);
    const lot = rows.filter((row) => row.animalId === 'ewes');
    expect(lot.map((row) => row.heads)).toEqual([4, 6]);
    expect(lot.every((row) => row.lactation.csv === '4 of 10 lactating')).toBe(true);
    expect(lot.every((row) => row.lotHeads === 10)).toBe(true);
    expect(lot[0].dmiSource).toBe('Lactating class %');
    expect(lot[1].dmiSource).toBe('Class %');
    expect(lot[0].forecastKg).toBeCloseTo(400 * 4.5 / 100);
    expect(lot[1].forecastKg).toBeCloseTo(600 * 3 / 100);
    expect(model.groups[0].lactatingHeads).toBe(4);
  });

  it('names each DMI % source, including the lactating fallback only on a class rate', () => {
    const classes = [
      cowClass(),
      { id: 'cls-dry', species: 'beef_cattle', role: 'cow', name: 'Dry cow', dmiPct: 2.2, dmiPctLactating: null, defaultWeightKg: 400 },
      { id: 'cls-seed', species: 'beef_cattle', role: 'cow', name: 'Seed cow', dmiPct: null, dmiPctLactating: null, defaultWeightKg: 400 },
      { id: 'cls-none', species: 'other', role: 'female', name: 'Other', dmiPct: null, defaultWeightKg: 400 },
    ];
    const animals = [
      animal('lact', { classId: 'cls-cow', tagNum: '1' }),
      animal('klass', { classId: 'cls-dry', tagNum: '2' }),
      animal('nolact', { classId: 'cls-dry', tagNum: '3' }),
      animal('seed', { classId: 'cls-seed', tagNum: '4' }),
      animal('noclass', { classId: null, tagNum: '5' }),
      animal('norate', { classId: 'cls-none', tagNum: '6' }),
    ];
    const calvingRecords = [
      { damId: 'lact', calfId: 'x', calvedAt: '2026-05-01', stillbirth: false },
      { damId: 'nolact', calfId: 'y', calvedAt: '2026-05-01', stillbirth: false },
    ];
    const model = forecast({
      groups: [group('g', 'Herd')],
      animalClasses: classes,
      animals: [
        ...animals,
        animal('x', { classId: 'cls-calf', tagNum: 'x', birthDate: '2026-05-01' }),
        animal('y', { classId: 'cls-calf', tagNum: 'y', birthDate: '2026-05-01' }),
      ],
      memberships: animals.map((row) => mem(row.id, 'g')),
      animalWeightRecords: animals.map((row) => wt(row.id, 400, '2026-03-01')),
      calvingRecords,
    });
    const byId = Object.fromEntries(sectionRows(model, 'g').map((row) => [row.animalId, row]));
    expect(byId.lact.dmiSource).toBe('Lactating class %');
    expect(byId.lact.dmiPct).toBe(3);
    expect(byId.klass.dmiSource).toBe('Class %');
    expect(byId.nolact.dmiSource).toBe('Class % (no lactating % set)');
    expect(byId.seed.dmiSource).toBe('Standard class %');
    expect(byId.seed.dmiPct).toBe(2.5);
    expect(byId.noclass.dmiSource).toBe('Default 2.5%');
    expect(byId.norate.dmiSource).toBe('Default 2.5%');
    expect(byId.seed.dmiSourceCsv).toBe('Standard class %');
    expect(byId.noclass.dmiSourceCsv).toBe('Default 2.5%');
  });

  it('uses the logged weight, the class default, no weight, and the first tied record', () => {
    const model = forecast({
      groups: [group('g', 'Herd')],
      animals: [
        animal('logged', { tagNum: '1' }),
        animal('fallback', { tagNum: '2' }),
        animal('none', { classId: null, tagNum: '3' }),
        animal('tie', { tagNum: '4' }),
        animal('zero', { tagNum: '5' }),
      ],
      memberships: ['logged', 'fallback', 'none', 'tie', 'zero'].map((id) => mem(id, 'g')),
      animalWeightRecords: [
        wt('logged', 410, '2026-04-02'),
        wt('tie', 550, '2026-05-05T12:00:00.000Z'),
        wt('tie', 600, '2026-05-05T12:00:00.000Z'),
        wt('zero', 0, '2026-04-01'),
      ],
    });
    const byId = Object.fromEntries(sectionRows(model, 'g').map((row) => [row.animalId, row]));
    expect(byId.logged.weight.kind).toBe('logged');
    expect(byId.logged.weight.date).toBe('2026-04-02');
    expect(byId.logged.weight.text).toContain('April 2, 2026');
    expect(byId.fallback.weight.kind).toBe('class');
    expect(byId.fallback.weight.text).toBe('Class default');
    expect(byId.fallback.weightKg).toBe(500);
    expect(byId.none.weight.kind).toBe('none');
    expect(byId.none.weight.text).toBe('No weight');
    expect(byId.none.forecastKg).toBeNull();
    expect(byId.tie.weightKg).toBe(550);
    expect(byId.zero.weight.kind).toBe('class');
    expect(byId.zero.weightKg).toBe(500);
  });

  it('keeps the group footer on groupDayDmi and notes a missing weight', () => {
    const animals = [animal('a', { tagNum: '1' }), animal('b', { tagNum: '2' })];
    const memberships = [mem('a', 'g'), mem('b', 'g')];
    const animalWeightRecords = [wt('a', 400, '2026-03-01'), wt('b', 480, '2026-03-01')];
    const animalClasses = [cowClass()];
    const input = {
      asOf: AS_OF, today: AS_OF, tz: 'UTC', unitSystem: 'metric',
      groups: [group('g', 'Herd')], animals, memberships, animalClasses, animalWeightRecords,
      ...opened(['g']),
    };
    const model = buildDmiForecast(input);
    const demand = groupDayDmi(
      { id: 'group:g', groupId: 'g', dateLeft: null },
      AS_OF,
      { memberships, animals, animalClasses, animalWeightRecords, calvingRecords: [], animalLactationPeriods: [] },
    );
    expect(model.groups[0].forecastKg).toBeCloseTo(demand.kg);
    const sum = model.groups[0].rows.reduce((total, row) => total + row.forecastKg, 0);
    expect(sum).toBeCloseTo(model.groups[0].forecastKg);
    expect(model.groups[0].weightGap).toBe(false);

    const gap = forecast({
      groups: [group('g', 'Herd')],
      animals: [animal('a', { tagNum: '1' }), animal('b', { classId: null, tagNum: '2' })],
      memberships: [mem('a', 'g'), mem('b', 'g')],
      animalWeightRecords: [wt('a', 400, '2026-03-01')],
    });
    expect(gap.groups[0].weightGap).toBe(true);
    expect(gap.groups[0].forecastKg).toBeCloseTo(gap.groups[0].rows[0].forecastKg * 2);
    const view = renderDmiForecastView(gap, { farmName: 'Farm' });
    expect(view.querySelector('[data-testid="reports-dmi-forecast-weight-gap"]').textContent).toBe(GAP);
  });

  it('sorts groups with a numeric name order and leaves an empty group without footer numbers', () => {
    const model = forecast({
      groups: [group('b', 'Group 10'), group('a', 'Group 2'), group('e', 'Empty')],
      animals: [animal('a1')],
      memberships: [mem('a1', 'a')],
      animalWeightRecords: [wt('a1', 400, '2026-01-01')],
      ...opened(['a', 'b']),
    });
    expect(model.groups.map((row) => row.name)).toEqual(['Empty', 'Group 2', 'Group 10']);
    const view = renderDmiForecastView(model, { farmName: 'Farm' });
    const empty = view.querySelector('[data-group-id="e"]');
    expect(empty.querySelector('[data-testid="reports-dmi-forecast-empty"]').textContent).toBe('No animals in this group.');
    expect(empty.querySelector('[data-testid="reports-dmi-forecast-summary"]')).toBeNull();
    expect(empty.textContent).toContain('Not on an open event on this date');
  });
});

describe('pregnancy and lactation chips', () => {
  function herd() {
    return forecast({
      groups: [group('g', 'Herd')],
      animals: [
        animal('dated', { confirmedBred: true, confirmedBredDate: '2026-04-20', tagNum: '1' }),
        animal('missing', { confirmedBred: true, confirmedBredDate: null, tagNum: '2' }),
        animal('open', { tagNum: '3' }),
        animal('bull', { sex: 'male', tagNum: 'Bull' }),
        animal('dam', { tagNum: '4' }),
        animal('dry', { tagNum: '5' }),
        animal('lot', { sex: 'female', isBulk: true, bulkHeadCount: 8, tagNum: '', name: 'Lot', confirmedBred: true, confirmedBredDate: '2026-04-01' }),
      ],
      memberships: ['dated', 'missing', 'open', 'bull', 'dam', 'dry', 'lot'].map((id) => mem(id, 'g')),
      animalWeightRecords: ['dated', 'missing', 'open', 'bull', 'dam', 'dry', 'lot'].map((id) => wt(id, 400, '2026-03-01')),
      calvingRecords: [{ damId: 'dam', calfId: 'calf-x', calvedAt: '2026-05-01', stillbirth: false }],
      animalLactationPeriods: [{ animalId: 'lot', startDate: '2026-01-01', endDate: '2026-12-01', headCount: 3 }],
    });
  }

  it('labels confirmed, missing, open, and male pregnancy, and lactation states', () => {
    const rows = Object.fromEntries(sectionRows(herd(), 'g').map((row) => [row.label, row]));
    expect(rows['1'].pregnancy.csv).toBe('Confirmed bred');
    expect(rows['1'].pregnancy.text).toBe('Confirmed bred April 20, 2026');
    expect(rows['2'].pregnancy.text).toBe('Confirmed bred (confirm date missing)');
    expect(rows['3'].pregnancy.text).toBe('Not confirmed bred');
    expect(rows.Bull.pregnancy.text).toBe('Not applicable');
    expect(rows.Bull.lactation.text).toBe('Not applicable');
    expect(rows['4'].lactation.csv).toBe('Lactating');
    expect(rows['4'].lactation.text).toContain('Lactating since May 1, 2026');
    expect(rows['5'].lactation.text).toBe('Dry');
    expect(rows.Lot.lactation.csv).toBe('3 of 8 lactating');
    expect(rows.Lot.pregnancy.text).toBe('Confirmed bred April 1, 2026 (lot)');
    expect(rows.Lot.pregnancy.csv).toBe('Confirmed bred');
    expect(herd().groups[0].confirmedBred).toBe(3);
  });

  it('renders an icon and words for every status chip', () => {
    const view = renderDmiForecastView(herd(), { farmName: 'Farm' });
    const rows = view.querySelectorAll('tr[data-animal-id]');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      for (const cellName of ['reports-dmi-forecast-pregnancy', 'reports-dmi-forecast-lactation']) {
        const cell = row.querySelector(`[data-testid="${cellName}"]`);
        const parts = flagParts(cell);
        expect(parts.icon.textContent.length).toBeGreaterThan(0);
        expect(parts.label.textContent.length).toBeGreaterThan(0);
        expect(parts.icon.getAttribute('aria-hidden')).toBe('true');
      }
    }
  });
});

describe('who is listed', () => {
  it('lists animals not in a group and leaves them out of the grand total', () => {
    const model = forecast({
      groups: [group('g', 'Herd')],
      animals: [
        animal('in', { tagNum: '1' }),
        animal('loose', { tagNum: '9' }),
        animal('gone', { tagNum: '8', active: false }),
        animal('later', { tagNum: '7', birthDate: '2026-07-01' }),
        animal('culled-later', { tagNum: '6', cullDate: '2026-07-01', active: false }),
        animal('culled-before', { tagNum: '5', cullDate: '2026-01-01', active: false }),
      ],
      memberships: [mem('in', 'g')],
      animalWeightRecords: [wt('in', 400, '2026-01-01'), wt('loose', 300, '2026-01-01')],
    });
    expect(model.ungrouped.rows.map((row) => row.animalId).sort()).toEqual(['culled-later', 'loose']);
    expect(model.ungrouped.excluded).toBe(true);
    expect(model.grand.head).toBe(1);
    expect(model.grand.forecastKg).toBeCloseTo(model.groups[0].forecastKg);
    expect(model.ungrouped.forecastKg).toBeGreaterThan(0);
    expect(model.groups[0].forecastKg + model.ungrouped.forecastKg).toBeGreaterThan(model.grand.forecastKg);
  });

  it('drops an archived group with no live membership and shows one that still has members', () => {
    const model = forecast({
      today: TODAY,
      groups: [
        group('old', 'Old', { archivedAt: '2026-03-01' }),
        group('kept', 'Kept', { archivedAt: '2026-02-01' }),
      ],
      animals: [animal('a')],
      memberships: [mem('a', 'kept')],
      animalWeightRecords: [wt('a', 400, '2026-01-01')],
    });
    expect(model.groups.map((row) => row.id)).toEqual(['kept']);
    expect(model.groups[0].archived).toBe(true);
    expect(model.groups[0].archivedDate).toBe('2026-02-01');
    const view = renderDmiForecastView(model, { farmName: 'Farm' });
    expect(view.querySelector('[data-group-id="kept"]').textContent).toContain('Archived February 1, 2026');
    expect(view.querySelector('[data-group-id="old"]')).toBeNull();
  });
});

describe('historical as-of', () => {
  it('uses the latest weight on or before the day, then the class default', () => {
    const base = {
      groups: [group('g', 'Herd')],
      animals: [animal('a')],
      memberships: [mem('a', 'g')],
      animalWeightRecords: [wt('a', 300, '2026-05-01'), wt('a', 900, '2026-08-01')],
    };
    const past = forecast({ ...base, today: TODAY });
    expect(past.groups[0].rows[0].weightKg).toBe(300);
    const later = forecast({ ...base, asOf: '2026-09-01', today: TODAY });
    expect(later.groups[0].rows[0].weightKg).toBe(900);
    const none = forecast({
      ...base,
      asOf: '2026-01-01',
      today: TODAY,
      animalWeightRecords: [wt('a', 900, '2026-08-01')],
    });
    expect(none.groups[0].rows[0].weight.kind).toBe('class');
    expect(none.groups[0].rows[0].weightKg).toBe(500);
  });

  it('keeps the as-of group, a later cull, and drops a later join', () => {
    const model = forecast({
      today: TODAY,
      groups: [group('a', 'A'), group('b', 'B')],
      animals: [
        animal('moved'),
        animal('culled', { active: false, cullDate: '2026-08-01' }),
        animal('joined'),
      ],
      memberships: [
        mem('moved', 'a', '2020-01-01', '2026-07-01'),
        mem('moved', 'b', '2026-07-01', null),
        mem('culled', 'a'),
        mem('joined', 'b', '2026-08-01', null),
      ],
      animalWeightRecords: [wt('moved', 400, '2026-01-01'), wt('culled', 400, '2026-01-01'), wt('joined', 400, '2026-01-01')],
    });
    expect(sectionRows(model, 'a').map((row) => row.animalId).sort()).toEqual(['culled', 'moved']);
    expect(sectionRows(model, 'b').map((row) => row.animalId)).toEqual(['joined']);
    expect(sectionRows(model, 'b')[0].carriedBack).toBe(true);
  });

  it('reads lactation and lot periods as of the day', () => {
    const dam = animal('dam');
    const early = forecast({
      today: TODAY,
      groups: [group('g', 'Herd')],
      animals: [dam, animal('calf', { classId: 'cls-calf', birthDate: '2026-08-01', weaned: false })],
      memberships: [mem('dam', 'g')],
      animalWeightRecords: [wt('dam', 400, '2026-01-01')],
      calvingRecords: [{ damId: 'dam', calfId: 'calf', calvedAt: '2026-08-01', stillbirth: false }],
    });
    expect(early.groups[0].rows[0].lactation.csv).toBe('Dry');

    const still = forecast({
      today: TODAY,
      asOf: '2026-06-01',
      groups: [group('g', 'Herd')],
      animals: [dam, animal('calf', { classId: 'cls-calf', birthDate: '2026-01-01', weaned: true, weanedDate: '2026-08-01' })],
      memberships: [mem('dam', 'g')],
      animalWeightRecords: [wt('dam', 400, '2026-01-01')],
      calvingRecords: [{ damId: 'dam', calfId: 'calf', calvedAt: '2026-01-01', stillbirth: false }],
    });
    expect(still.groups[0].rows[0].lactation.csv).toBe('Lactating');

    const lot = animal('ewes', { sex: 'female', isBulk: true, bulkHeadCount: 10, classId: 'cls-ewe', tagNum: '', name: 'Ewes' });
    const covered = forecast({
      today: TODAY,
      animalClasses: [{ id: 'cls-ewe', species: 'sheep', role: 'ewe', name: 'Ewe', dmiPct: 3, dmiPctLactating: 4.5, defaultWeightKg: 60 }],
      groups: [group('g', 'Herd')],
      animals: [lot],
      memberships: [mem('ewes', 'g')],
      animalWeightRecords: [wt('ewes', 1000, '2026-01-01')],
      animalLactationPeriods: [{ animalId: 'ewes', startDate: '2026-06-01', endDate: '2026-06-15', headCount: 4 }],
    });
    expect(covered.groups[0].rows[0].lactation.csv).toBe('0 of 10 lactating');
    const openEnded = forecast({
      today: TODAY,
      animalClasses: [{ id: 'cls-ewe', species: 'sheep', role: 'ewe', name: 'Ewe', dmiPct: 3, dmiPctLactating: 4.5, defaultWeightKg: 60 }],
      groups: [group('g', 'Herd')],
      animals: [lot],
      memberships: [mem('ewes', 'g')],
      animalWeightRecords: [wt('ewes', 1000, '2026-01-01')],
      animalLactationPeriods: [{ animalId: 'ewes', startDate: '2026-06-01', endDate: '2026-06-16', headCount: 4 }],
    });
    expect(openEnded.groups[0].rows.map((row) => row.heads)).toEqual([4, 6]);
  });

  it('shows the weaning hint only at the class age, and calf left only after the calf has left', () => {
    const dam = animal('dam', { tagNum: '70' });
    const calf = animal('calf', { classId: 'cls-calf', tagNum: '2601', birthDate: '2025-11-01', weaned: false, damId: 'dam' });
    const records = [{ damId: 'dam', calfId: 'calf', calvedAt: '2025-11-01', stillbirth: false }];
    const before = forecast({
      asOf: '2026-05-01',
      today: TODAY,
      groups: [group('g', 'Herd')],
      animals: [dam, calf],
      memberships: [mem('dam', 'g'), mem('calf', 'g')],
      animalWeightRecords: [wt('dam', 400, '2026-01-01'), wt('calf', 40, '2025-11-01')],
      calvingRecords: records,
    });
    expect(before.groups[0].rows.find((row) => row.animalId === 'dam').lactation.text).not.toContain('not marked weaned');

    const unmarked = forecast({
      asOf: '2026-06-15',
      today: TODAY,
      groups: [group('g', 'Herd')],
      animals: [dam, { ...calf, cullDate: '2026-08-01' }],
      memberships: [mem('dam', 'g'), mem('calf', 'g', '2025-11-01', '2026-08-01')],
      animalWeightRecords: [wt('dam', 400, '2026-01-01'), wt('calf', 40, '2025-11-01')],
      calvingRecords: records,
    });
    const damRow = unmarked.groups[0].rows.find((row) => row.animalId === 'dam');
    expect(damRow.lactation.text).toContain('(calf not marked weaned)');
    expect(damRow.lactation.text).not.toContain('calf left');
    expect(damRow.notes).toContain('calf not marked weaned');
    expect(damRow.notes).not.toContain('calf left');

    const left = forecast({
      asOf: '2026-06-15',
      today: TODAY,
      groups: [group('g', 'Herd')],
      animals: [dam, { ...calf, cullDate: '2026-05-01', active: false }],
      memberships: [mem('dam', 'g'), mem('calf', 'g', '2025-11-01', '2026-05-01')],
      animalWeightRecords: [wt('dam', 400, '2026-01-01')],
      calvingRecords: records,
    });
    const leftRow = left.groups[0].rows.find((row) => row.animalId === 'dam');
    expect(leftRow.lactation.text).toContain('(calf left, not marked weaned)');
    expect(leftRow.notes).toContain('calf left, not marked weaned');
  });

  it('labels past pregnancy from the current record and a later birth', () => {
    const model = forecast({
      today: TODAY,
      groups: [group('g', 'Herd')],
      animals: [
        animal('early', { confirmedBred: true, confirmedBredDate: '2026-04-01', tagNum: '1' }),
        animal('nodate', { confirmedBred: true, confirmedBredDate: null, tagNum: '2' }),
        animal('later', { confirmedBred: true, confirmedBredDate: '2026-08-01', tagNum: '3' }),
        animal('cleared', { confirmedBred: false, tagNum: '4' }),
        animal('plain', { tagNum: '5' }),
        animal('bull', { sex: 'male', tagNum: 'Bull' }),
      ],
      memberships: ['early', 'nodate', 'later', 'cleared', 'plain', 'bull'].map((id) => mem(id, 'g')),
      animalWeightRecords: ['early', 'nodate', 'later', 'cleared', 'plain', 'bull'].map((id) => wt(id, 400, '2026-01-01')),
      calvingRecords: [{ damId: 'cleared', calfId: 'baby', calvedAt: '2026-09-01', stillbirth: false }],
    });
    const rows = Object.fromEntries(model.groups[0].rows.map((row) => [row.animalId, row]));
    expect(rows.early.pregnancy.csv).toBe('Confirmed bred');
    expect(rows.nodate.pregnancy.text).toContain('confirm date missing');
    expect(rows.later.pregnancy.csv).toBe('Not confirmed by this date');
    expect(rows.later.pregnancy.date).toBe('2026-08-01');
    expect(rows.cleared.pregnancy.csv).toBe('Unknown for this date');
    expect(rows.plain.pregnancy.csv).toBe('Not confirmed bred (current record)');
    expect(rows.bull.pregnancy.csv).toBe('Not applicable');
    expect(model.groups[0].confirmedBred).toBe(2);
    expect(model.groups[0].pregnancyUnknown).toBe(1);
    expect(model.historical).toBe(true);
  });

  it('shows the historical note only for a past day, and names the CSV with that day', () => {
    const past = forecast({ today: TODAY, groups: [group('g', 'Herd')] });
    const today = forecast({ asOf: TODAY, today: TODAY, groups: [group('g', 'Herd')] });
    expect(past.historical).toBe(true);
    expect(today.historical).toBe(false);
    const pastView = renderDmiForecastView(past, { farmName: 'Down East' });
    const todayView = renderDmiForecastView(today, { farmName: 'Down East' });
    expect(pastView.querySelector('[data-testid="reports-dmi-forecast-history-note"]').textContent).toBe(HISTORY);
    expect(pastView.textContent).toContain('Historical snapshot');
    expect(todayView.querySelector('[data-testid="reports-dmi-forecast-history-note"]')).toBeNull();
    expect(dmiForecastCsvFilename('Down East', past.asOf)).toBe(csvFilename({
      farmName: 'Down East', reportKey: 'dmiForecast', today: past.asOf,
    }));
    expect(dmiForecastCsvFilename('Down East', past.asOf)).toContain(past.asOf);
    expect(pastView.querySelector('[data-testid="reports-csv-export"]').dataset.filename).toContain(past.asOf);
  });
});

describe('calf attachment', () => {
  const classes = [cowClass(), calfClass(), {
    id: 'cls-heifer', species: 'beef_cattle', role: 'heifer', name: 'Heifer', dmiPct: 2.5, defaultWeightKg: 360,
  }];

  function attachedModel(animals, memberships, extra = {}) {
    return forecast({
      animalClasses: classes,
      groups: [group('g', 'Herd'), group('h', 'Other')],
      animals,
      memberships,
      animalWeightRecords: animals.map((row) => wt(row.id, row.classId === 'cls-calf' ? 40 : 400, '2026-01-01')),
      calvingRecords: extra.calvingRecords || [],
      ...extra,
    });
  }

  it('places calves under the dam by birth date, then label', () => {
    const animals = [
      animal('dam', { tagNum: '70' }),
      animal('late', { classId: 'cls-calf', tagNum: '20', birthDate: '2026-03-01', damId: 'dam' }),
      animal('early', { classId: 'cls-calf', tagNum: '10', birthDate: '2026-01-01', damId: 'dam' }),
      animal('unknown', { classId: 'cls-calf', tagNum: '5', birthDate: null, damId: 'dam' }),
      animal('sameb', { classId: 'cls-calf', tagNum: 'B', birthDate: '2026-02-01', damId: 'dam' }),
      animal('samea', { classId: 'cls-calf', tagNum: 'A', birthDate: '2026-02-01', damId: 'dam' }),
    ];
    const model = attachedModel(animals, animals.map((row) => mem(row.id, 'g')));
    expect(model.groups.find((row) => row.id === 'g').rows.map((row) => row.animalId)).toEqual([
      'dam', 'early', 'samea', 'sameb', 'late', 'unknown',
    ]);
    expect(model.groups[0].rows.filter((row) => row.animalId !== 'dam').every((row) => row.attached)).toBe(true);
    const view = renderDmiForecastView(model, { farmName: 'Farm' });
    const calf = desktopRow(view, 'reports-dmi-forecast-row-early');
    expect(calf.dataset.attached).toBe('yes');
    expect(calf.classList.contains('reports-forecast-attached')).toBe(true);
    expect(calf.querySelector('[data-testid="reports-dmi-forecast-calf-of"]').textContent).toContain('Calf of 70');
    const card = view.querySelector('[data-testid="reports-dmi-forecast-card-early"]');
    expect(card.classList.contains('reports-forecast-attached')).toBe(true);
  });

  it('keeps a calf top-level when the dam is elsewhere, culled, or missing', () => {
    const animals = [
      animal('dam', { tagNum: '70' }),
      animal('away', { classId: 'cls-calf', tagNum: '1', birthDate: '2026-01-01', damId: 'dam' }),
      animal('culldam', { tagNum: '15', cullDate: '2026-01-01', active: false }),
      animal('left', { classId: 'cls-calf', tagNum: '2', birthDate: '2026-01-02', damId: 'culldam' }),
      animal('orphan', { classId: 'cls-calf', tagNum: '3', birthDate: '2026-01-03' }),
    ];
    const model = attachedModel(animals, [
      mem('dam', 'h'),
      mem('away', 'g'),
      mem('culldam', 'g', '2020-01-01', '2026-01-01'),
      mem('left', 'g'),
      mem('orphan', 'g'),
    ]);
    const rows = model.groups.find((row) => row.id === 'g').rows;
    expect(rows.every((row) => row.attached === false)).toBe(true);
    expect(rows.find((row) => row.animalId === 'away').damNote).toBe('Dam: 70');
    expect(rows.find((row) => row.animalId === 'left').damNote).toBe('Dam: 15');
    expect(rows.find((row) => row.animalId === 'orphan').damNote).toBe('');
    const view = renderDmiForecastView(model, { farmName: 'Farm' });
    expect(view.querySelector('[data-testid="reports-dmi-forecast-row-away"] [data-testid="reports-dmi-forecast-dam-note"]').textContent).toBe('Dam: 70');
  });

  it('does not attach a grown heifer, a self-link, a two-row loop, or a second level', () => {
    const animals = [
      animal('dam', { tagNum: '70' }),
      animal('heifer', { classId: 'cls-heifer', tagNum: 'Aster', damId: 'dam' }),
      animal('self', { classId: 'cls-calf', tagNum: 'Self', birthDate: '2026-01-01', damId: 'self' }),
      animal('loopa', { classId: 'cls-calf', tagNum: 'LoopA', birthDate: '2026-01-01', damId: 'loopb' }),
      animal('loopb', { classId: 'cls-calf', tagNum: 'LoopB', birthDate: '2026-01-02', damId: 'loopa' }),
      animal('grand', { tagNum: 'Grand' }),
      animal('mid', { classId: 'cls-calf', tagNum: 'Mid', birthDate: '2024-01-01', damId: 'grand' }),
      animal('baby', { classId: 'cls-calf', tagNum: 'Baby', birthDate: '2026-02-01', damId: 'mid' }),
    ];
    const model = attachedModel(animals, animals.map((row) => mem(row.id, 'g')));
    const rows = model.groups[0].rows;
    const byId = Object.fromEntries(rows.map((row) => [row.animalId, row]));
    expect(byId.heifer.attached).toBe(false);
    expect(byId.heifer.damNote).toBe('');
    expect(byId.heifer.damLabel).toBe('70');
    expect(byId.self.attached).toBe(false);
    expect(byId.loopa.attached).toBe(false);
    expect(byId.loopb.attached).toBe(false);
    expect(byId.mid.attached).toBe(true);
    expect(byId.mid.damLabel).toBe('Grand');
    expect(byId.baby.attached).toBe(false);
    const ids = rows.map((row) => row.animalId);
    expect(ids.indexOf('baby')).toBeLessThan(ids.indexOf('grand'));
    expect(ids.indexOf('mid')).toBe(ids.indexOf('grand') + 1);
  });

  it('still attaches when the dam leaves after the as-of day, and only inside Not in a group', () => {
    const animals = [
      animal('dam', { tagNum: '70' }),
      animal('calf', { classId: 'cls-calf', tagNum: '1', birthDate: '2026-01-01', damId: 'dam' }),
      animal('loose-dam', { tagNum: '80' }),
      animal('loose-calf', { classId: 'cls-calf', tagNum: '2', birthDate: '2026-01-02', damId: 'loose-dam' }),
      animal('grouped-dam', { tagNum: '90' }),
      animal('stray', { classId: 'cls-calf', tagNum: '3', birthDate: '2026-01-03', damId: 'grouped-dam' }),
    ];
    const model = attachedModel(animals, [
      mem('dam', 'g', '2020-01-01', '2026-08-01'),
      mem('calf', 'g'),
      mem('grouped-dam', 'g'),
    ], { today: TODAY });
    expect(model.groups.find((row) => row.id === 'g').rows.find((row) => row.animalId === 'calf').attached).toBe(true);
    expect(model.ungrouped.rows.find((row) => row.animalId === 'loose-calf').attached).toBe(true);
    expect(model.ungrouped.rows.find((row) => row.animalId === 'stray').attached).toBe(false);
    expect(model.ungrouped.rows.find((row) => row.animalId === 'stray').damNote).toBe('Dam: 90');

    const later = attachedModel(animals, [
      mem('dam', 'g', '2020-01-01', '2026-08-01'),
      mem('calf', 'g'),
    ], { asOf: '2026-09-01', today: '2026-12-26' });
    const calf = later.groups.find((row) => row.id === 'g').rows.find((row) => row.animalId === 'calf');
    expect(calf.attached).toBe(false);
    expect(calf.damNote).toBe('Dam: 70');
  });

  it('does not change the group footer or the grand total', () => {
    const plain = [
      animal('dam', { tagNum: '70' }),
      animal('calf', { classId: 'cls-calf', tagNum: '1', birthDate: '2026-01-01' }),
    ];
    const linked = plain.map((row) => (row.id === 'calf' ? { ...row, damId: 'dam' } : row));
    const shared = {
      animalClasses: classes,
      groups: [group('g', 'Herd')],
      memberships: [mem('dam', 'g'), mem('calf', 'g')],
      animalWeightRecords: [wt('dam', 400, '2026-01-01'), wt('calf', 40, '2026-01-01')],
    };
    const before = forecast({ ...shared, animals: plain });
    const after = forecast({ ...shared, animals: linked });
    expect(after.groups[0].head).toBe(before.groups[0].head);
    expect(after.groups[0].forecastKg).toBeCloseTo(before.groups[0].forecastKg);
    expect(after.grand.forecastKg).toBeCloseTo(before.grand.forecastKg);
    expect(after.groups[0].rows.map((row) => row.animalId)).toEqual(['dam', 'calf']);
  });

  it('puts a calf under a bulk dam after both lot rows', () => {
    const animals = [
      animal('lot', { sex: 'female', isBulk: true, bulkHeadCount: 4, tagNum: '', name: 'Cows' }),
      animal('calf', { classId: 'cls-calf', tagNum: '1', birthDate: '2026-01-01', damId: 'lot' }),
    ];
    const model = forecast({
      groups: [group('g', 'Herd')],
      animals,
      memberships: [mem('lot', 'g'), mem('calf', 'g')],
      animalWeightRecords: [wt('lot', 1600, '2026-01-01'), wt('calf', 40, '2026-01-01')],
      animalLactationPeriods: [{ animalId: 'lot', startDate: '2026-01-01', endDate: null, headCount: 1 }],
    });
    expect(model.groups[0].rows.map((row) => `${row.animalId}:${row.heads}`)).toEqual(['lot:1', 'lot:3', 'calf:1']);
    expect(model.groups[0].rows[2].attached).toBe(true);
  });
});

describe('birth date and age', () => {
  function calfRow(extra, calvingRecords = []) {
    const calf = animal('calf', {
      classId: 'cls-calf', tagNum: '2601', birthDate: '2026-02-18', weaned: null, damId: 'dam', ...extra,
    });
    const model = forecast({
      asOf: '2026-12-26',
      today: '2026-12-26',
      groups: [group('g', 'Herd')],
      animals: [animal('dam', { tagNum: '70' }), calf],
      memberships: [mem('dam', 'g'), mem('calf', 'g')],
      animalWeightRecords: [wt('dam', 400, '2026-01-01'), wt('calf', 40, '2026-02-18')],
      calvingRecords,
    });
    return model.groups[0].rows.find((row) => row.animalId === 'calf');
  }

  it('shows born and age for an unweaned calf, including false and null', () => {
    for (const weaned of [null, false]) {
      const row = calfRow({ weaned });
      expect(row.showBirth).toBe(true);
      expect(row.ageMonths).toBe(10.2);
      expect(row.birthText).toBe(`Born ${formatShortDate('2026-02-18')} (10.2 mo)`);
    }
    const young = calfRow({ birthDate: '2026-12-01' });
    expect(young.ageMonths).toBe(0.8);
    expect(young.birthText).toBe(`Born ${formatShortDate('2026-12-01')} (0.8 mo)`);
  });

  it('keeps a later weaning, hides an earlier one, hides grown animals, and falls back to the calving day', () => {
    expect(calfRow({ weaned: true, weanedDate: '2026-12-27' }).showBirth).toBe(true);
    expect(calfRow({ weaned: true, weanedDate: '2026-12-26' }).showBirth).toBe(false);
    expect(calfRow({ weaned: true, weanedDate: '2026-05-01' }).showBirth).toBe(false);
    expect(calfRow({ weaned: true, weanedDate: null, updatedAt: null }).showBirth).toBe(false);
    const heifer = forecast({
      asOf: '2026-12-26',
      today: '2026-12-26',
      animalClasses: [cowClass(), calfClass(), { id: 'cls-heifer', species: 'beef_cattle', role: 'heifer', name: 'Heifer', dmiPct: 2.5, defaultWeightKg: 360 }],
      groups: [group('g', 'Herd')],
      animals: [animal('heifer', { classId: 'cls-heifer', tagNum: 'H', birthDate: '2024-02-18' })],
      memberships: [mem('heifer', 'g')],
      animalWeightRecords: [wt('heifer', 360, '2026-01-01')],
    });
    expect(heifer.groups[0].rows[0].showBirth).toBe(false);
    const fallback = calfRow({ birthDate: null }, [{ calfId: 'calf', damId: 'dam', calvedAt: '2026-02-18' }]);
    expect(fallback.birthDate).toBe('2026-02-18');
    expect(fallback.showBirth).toBe(true);
    expect(fallback.ageMonths).toBe(10.2);
  });
});

describe('csv', () => {
  it('writes 25 columns, row types, order, and metric or imperial numbers', () => {
    const animals = [
      animal('dam', { tagNum: '70', confirmedBred: true, confirmedBredDate: '2026-04-20' }),
      animal('calf', { classId: 'cls-calf', tagNum: '2601', birthDate: '2026-02-18', damId: 'dam' }),
    ];
    const shared = {
      asOf: '2026-12-26',
      today: '2026-12-26',
      groups: [group('g', 'Herd')],
      animalClasses: [cowClass(), calfClass()],
      animals,
      memberships: [mem('dam', 'g'), mem('calf', 'g')],
      animalWeightRecords: [wt('dam', 400, '2026-03-15'), wt('calf', 40, '2026-02-18')],
      calvingRecords: [{ damId: 'dam', calfId: 'calf', calvedAt: '2026-02-18', stillbirth: false }],
    };
    const metric = buildDmiForecast({ ...shared, unitSystem: 'metric', tz: 'UTC', ...opened(['g']) });
    const imperial = buildDmiForecast({ ...shared, unitSystem: 'imperial', tz: 'UTC', ...opened(['g']) });
    const metricCsv = dmiForecastCsvModel(metric, 'metric');
    const imperialCsv = dmiForecastCsvModel(imperial, 'imperial');
    expect(metricCsv.columns).toHaveLength(25);
    expect(metricCsv.columns.map((col) => col.header)).toEqual([
      'Row type', 'As of', 'Group', 'Animal', 'Class', 'Species', 'Sex', 'Lot head count', 'Head',
      'Pregnancy status', 'Confirmed bred date', 'Lactation status', 'Lactating since',
      'Weight (kg)', 'Weight per head (kg)', 'Weight source', 'Weight date', 'DMI % of BW', 'DMI % source',
      'Forecast daily DMI (kg DM/day)', 'Notes', 'Dam', 'Attached to dam', 'Birth date', 'Age (months)',
    ]);
    expect(imperialCsv.columns[13].header).toBe('Weight (lb)');
    expect(metricCsv.rows.map((row) => row.rowType)).toEqual(['Animal', 'Animal', 'Group summary', 'All groups']);
    expect(metricCsv.rows.map((row) => row.animal)).toEqual(['70', '2601', null, null]);
    expect(metricCsv.rows[1].attached).toBe('Yes');
    expect(metricCsv.rows[1].dam).toBe('70');
    expect(metricCsv.rows[1].birthDate).toBe('2026-02-18');
    expect(metricCsv.rows[1].ageMonths).toBe(10.2);
    expect(metricCsv.rows[0].attached).toBe('No');
    expect(metricCsv.rows[1].rowType).toBe('Animal');
    expect(metricCsv.rows.every((row) => row.animal == null || !String(row.animal).startsWith(' '))).toBe(true);
    expect(metricCsv.rows[0].weight).toBe(metricNumber(400, 'metric'));
    expect(imperialCsv.rows[0].weight).toBe(metricNumber(400, 'imperial'));
    expect(metricCsv.rows[2].forecast).toBe(metricNumber(metric.groups[0].forecastKg, 'metric'));
    expect(metricCsv.rows[3].group).toBe('All groups');
    expect(metricCsv.rows[3].head).toBe(metric.grand.head);
    expect(metricCsv.rows[3].forecast).toBe(metricNumber(metric.grand.forecastKg, 'metric'));
    const text = toCsv(metricCsv.columns, metricCsv.rows);
    expect(text.startsWith('\uFEFFRow type,As of,Group,Animal')).toBe(true);
    expect(text).not.toContain('\n 2601');
    expect(text).not.toContain(', 2601');
  });
});

describe('screen as-of controls', () => {
  const OP = '00000000-0000-0000-0000-0000000000aa';
  const FARM = '00000000-0000-0000-0000-0000000000bb';

  beforeEach(() => {
    _reset();
    localStorage.clear();
    document.body.innerHTML = '';
    add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric', timezone: 'UTC' }),
      OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
    add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
      FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
    add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
      FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  });

  it('defaults to today, falls back from a future or invalid day, and Today clears the snapshot', () => {
    window.location.hash = '#/reports/dmiForecast';
    const root = renderDmiForecastReport();
    document.body.appendChild(root);
    expect(root.dataset.asOf).toBe(root.dataset.today);
    expect(root.querySelector('[data-testid="reports-dmi-forecast-title"]').textContent).toBe('Forecast DMI by group');
    expect(root.querySelector('[data-testid="reports-dmi-forecast-history-note"]')).toBeNull();
    expect(root.querySelector('[data-testid="reports-dmi-forecast-method"]').textContent).toContain('forecast intake, not measured stored feed eaten');

    window.location.hash = '#/reports/dmiForecast?asOf=2999-01-01';
    const future = renderDmiForecastReport();
    expect(future.dataset.asOf).toBe(future.dataset.today);

    window.location.hash = '#/reports/dmiForecast?asOf=2026-02-31';
    const invalid = renderDmiForecastReport();
    expect(invalid.dataset.asOf).toBe(invalid.dataset.today);

    window.location.hash = '#/reports/dmiForecast?asOf=2020-01-15';
    const past = renderDmiForecastReport();
    document.body.appendChild(past);
    expect(past.dataset.asOf).toBe('2020-01-15');
    expect(past.querySelector('[data-testid="reports-dmi-forecast-history-note"]')).not.toBeNull();
    past.querySelector('[data-testid="reports-dmi-forecast-today"]').click();
    expect(window.location.hash).not.toContain('asOf');
    expect(past.dataset.asOf).toBe(past.dataset.today);
    expect(past.querySelector('[data-testid="reports-dmi-forecast-history-note"]')).toBeNull();
  });
});

describe('forecast snapshot presence and first group', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-02T15:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not list a later arrival with no birth date before its first evidence', () => {
    const model = forecast({
      asOf: '2026-03-31',
      today: '2027-01-02',
      events: [],
      groupWindows: [],
      groups: [group('g', 'Herd')],
      animals: [
        animal('here', { createdAt: '2026-03-01T12:00:00Z' }),
        animal('later', { createdAt: '2026-05-05T12:00:00Z' }),
      ],
      memberships: [mem('here', 'g', '2026-03-01'), mem('later', 'g', '2026-05-05')],
      animalWeightRecords: [wt('here', 400, '2026-03-01'), wt('later', 300, '2026-05-05')],
    });
    expect(sectionRows(model, 'g').map((row) => row.animalId)).toEqual(['here']);
    expect(model.ungrouped).toBeNull();
  });

  it('uses acquired_date as the arrival date when it is set', () => {
    const model = forecast({
      asOf: '2026-03-31',
      today: '2027-01-02',
      groups: [group('g', 'Herd')],
      animals: [animal('bought', { acquiredDate: '2026-05-01', birthDate: null })],
      memberships: [],
      animalWeightRecords: [wt('bought', 300, '2026-03-01')],
    });
    expect(model.ungrouped).toBeNull();
    expect(model.groups.find((row) => row.id === 'g').rows).toEqual([]);
  });

  it('carries an animal back to its first valid group before that membership starts', () => {
    const model = forecast({
      asOf: '2026-03-20',
      today: '2027-01-02',
      groups: [group('calves', 'Mixed Calves')],
      animals: [animal('penny', { birthDate: '2025-06-15' })],
      memberships: [mem('penny', 'calves', '2026-03-26', '2026-04-30')],
      animalWeightRecords: [wt('penny', 200, '2026-03-15')],
    });
    const rows = sectionRows(model, 'calves');
    expect(rows.map((row) => row.animalId)).toEqual(['penny']);
    expect(rows[0].carriedBack).toBe(true);
    expect(rows[0].notes).toContain('Group from first recorded membership');
    expect(model.ungrouped).toBeNull();
  });

  it('does not choose a reversed or same-day membership as the first group', () => {
    const model = forecast({
      asOf: '2026-03-20',
      today: '2027-01-02',
      groups: [group('cows', 'Shenk Cows'), group('culls', 'Shenk Culls')],
      animals: [animal('sh14')],
      memberships: [
        mem('sh14', 'culls', '2026-03-30', '2026-03-26'),
        mem('sh14', 'cows', '2026-03-26', '2026-03-26'),
        mem('sh14', 'culls', '2026-03-26', '2026-04-17'),
      ],
      animalWeightRecords: [wt('sh14', 250, '2026-03-15')],
    });
    expect(sectionRows(model, 'culls').map((row) => row.animalId)).toEqual(['sh14']);
    expect(model.groups.find((row) => row.id === 'cows').rows).toEqual([]);
  });

  it('does not carry a group across a recorded move', () => {
    const model = forecast({
      asOf: '2026-07-15',
      today: '2027-01-02',
      groups: [group('a', 'A'), group('b', 'B')],
      animals: [animal('moved')],
      memberships: [
        mem('moved', 'a', '2026-01-01', '2026-07-01'),
        mem('moved', 'b', '2026-08-01', null),
      ],
      animalWeightRecords: [wt('moved', 400, '2026-01-01')],
    });
    expect(model.groups.find((row) => row.id === 'a').rows).toEqual([]);
    expect(model.groups.find((row) => row.id === 'b').rows).toEqual([]);
    expect(model.ungrouped.rows.map((row) => row.animalId)).toEqual(['moved']);
  });

  it('does not list an animal culled on or before the date, or born after it when ungrouped', () => {
    const model = forecast({
      asOf: '2026-03-31',
      today: '2027-01-02',
      groups: [group('g', 'Herd')],
      animals: [
        animal('culled', { cullDate: '2026-03-31', active: false }),
        animal('unborn', { birthDate: '2026-04-02' }),
      ],
      memberships: [],
      animalWeightRecords: [wt('culled', 400, '2026-01-01')],
    });
    expect(model.ungrouped).toBeNull();
  });

  it('labels the All groups total weight in lb and kg', () => {
    const base = {
      groups: [group('g', 'Herd')],
      animals: [animal('a')],
      memberships: [mem('a', 'g')],
      animalWeightRecords: [wt('a', 400, '2026-01-01')],
    };
    const imperial = renderDmiForecastView(forecast({ ...base, unitSystem: 'imperial' }));
    const metric = renderDmiForecastView(forecast({ ...base, unitSystem: 'metric' }));
    expect(imperial.querySelector('[data-testid="reports-dmi-forecast-grand"]').textContent).toContain('lb total weight');
    expect(metric.querySelector('[data-testid="reports-dmi-forecast-grand"]').textContent).toContain('kg total weight');
  });
});
