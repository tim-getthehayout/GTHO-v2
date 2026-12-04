/** @file #613 — no_pasture DMI-8 estimated cascade must not invent pasture. */
import { describe, it, expect, beforeAll } from 'vitest';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import '../../src/calcs/feed-forage.js';
import { projectEventFeedDays } from '../../src/calcs/event-feed-days.js';
import { renderDmiChart } from '../../src/ui/dmi-chart.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';

const EVT = 'evt-613-bale';
const PRIOR = 'evt-613-prior';
const LOC = 'loc-613-j';
const LOC_G = 'loc-613-g';
const PW = 'pw-613-j';
const PW_PRIOR = 'pw-613-prior';
const PW_G = 'pw-613-g';
const PW_N = 'pw-613-n';

const DATE_IN = '2026-12-01';
const CHECK_DATE = '2026-12-03';
const AFTER_DATE = '2026-12-04';
const MEASURED_DATE = '2026-12-02';

const haySnap = {
  kind: 'inventory_feeding',
  feedTypeId: 'hay-613',
  unitSnapshot: 'bale',
  weightPerUnitKgSnapshot: 500,
  dmPctSnapshot: 80,
};

function dmBales(n) {
  return n * 500 * 0.8;
}

const stalePriorObs = {
  id: 'obs-613-prior',
  locationId: LOC,
  type: 'open',
  source: 'event',
  sourceId: PW_PRIOR,
  forageHeightCm: 20.3,
  forageCoverPct: 90,
  createdAt: '2026-11-23T12:00:00Z',
};

const grazingObs = {
  id: 'obs-613-g',
  locationId: LOC_G,
  type: 'open',
  source: 'event',
  sourceId: PW_G,
  forageHeightCm: 25,
  forageCoverPct: 80,
  createdAt: '2026-12-01T10:30:00Z',
};

function landLoc(id = LOC, overrides = {}) {
  return { [id]: { type: 'land', areaHa: 4, areaHectares: 4, ...overrides } };
}

function forageType(id = LOC) {
  return { [id]: { dmKgPerCmPerHa: 110, minResidualHeightCm: 5, utilizationPct: 100 } };
}

function baleCtx(overrides = {}) {
  return {
    event: { id: EVT, dateIn: DATE_IN, timeIn: '10:30', dateOut: null, sourceEventId: null },
    date: CHECK_DATE,
    groupWindows: [{
      id: 'gw-613-1', eventId: EVT, groupId: 'grp-613-1',
      headCount: 20, avgWeightKg: 500, animalClassId: null,
      dateJoined: DATE_IN, dateLeft: null,
    }],
    memberships: null, animals: [], animalWeightRecords: [],
    feedEntries: [{
      id: 'fe-613-1', eventId: EVT, locationId: LOC,
      date: DATE_IN, time: '10:45', quantity: 16, entryType: 'delivery',
      ...haySnap,
    }],
    feedChecks: [{ id: 'fc-613-1', eventId: EVT, date: CHECK_DATE, time: '15:52' }],
    feedCheckItems: [{
      id: 'fci-613-1', feedCheckId: 'fc-613-1', locationId: LOC, batchId: null,
      remainingQuantity: 8.1, ...haySnap,
    }],
    batches: {},
    paddockWindows: [{
      id: PW, eventId: EVT, locationId: LOC,
      dateOpened: DATE_IN, dateClosed: null, areaPct: 100, noPasture: true,
    }],
    observations: [stalePriorObs],
    forageTypes: forageType(),
    locations: landLoc(),
    animalClasses: {},
    ...overrides,
  };
}

function run(date, overrides = {}) {
  return getCalcByName('DMI-8').fn({ ...baleCtx(overrides), date });
}

// jsdom serializes #A5C56B / #C2DB9B to rgb(), so a hex-only query never
// matches a real segment. Scope to day columns: the always-on "grazing"
// legend swatch is a span with the same solid color and a non-zero height.
const PASTURE_BG = /#A5C56B|#C2DB9B|rgb\(\s*165,\s*197,\s*107\s*\)|rgb\(\s*194,\s*219,\s*155\s*\)/i;

function pastureSegmentHeights(chartEl) {
  return [...chartEl.querySelectorAll('[data-dmi-date] div')]
    .filter((d) => PASTURE_BG.test(d.style?.background || d.style?.backgroundImage || ''))
    .map((d) => Number.parseFloat(d.style.height) || 0)
    .filter((h) => h > 0);
}

describe('#613 no_pasture DMI-8 estimated cascade', () => {
  let dmi8;
  let for4;

  beforeAll(() => {
    setLocale('en', enLocale.default || enLocale);
    dmi8 = getCalcByName('DMI-8');
    for4 = getCalcByName('FOR-4');
  });

  it('is registered', () => {
    expect(dmi8).toBeDefined();
    expect(dmi8.name).toBe('DMI-8');
  });

  describe('no-pasture event with a stale prior-event pre-graze', () => {
    it('last-check day and following days have no pasture segment', () => {
      for (const date of [CHECK_DATE, AFTER_DATE]) {
        const result = run(date);
        expect(result.status).not.toBe('no_pasture_data');
        expect(result.pastureDmiKg).toBe(0);
        expect(result.remainingPastureDmKg).toBe(0);
        expect(result.storedDmiKg).toBeGreaterThan(0);
        expect(result.deficitKg).toBe(0);
      }
    });

    it('does not show a green pasture hatch on the last-check or following day', () => {
      const days = [MEASURED_DATE, CHECK_DATE, AFTER_DATE].map((date, i) => ({
        date,
        label: ['Wed', 'Thu', 'Fri'][i],
        result: run(date),
      }));
      expect(days[0].result.status).toBe('actual');
      expect(days[0].result.pastureDmiKg).toBe(0);
      // Last-check and following days are the estimated cascade (#620). Pinning
      // pastureDmiKg here is what fails on pre-#620 main; the measured day was
      // already 0 via Al1, and [].every() would also pass if the hatch query
      // found no elements.
      expect(days[1].result.pastureDmiKg).toBe(0);
      expect(days[2].result.pastureDmiKg).toBe(0);
      const chart = renderDmiChart(days, 'metric');
      expect(pastureSegmentHeights(chart)).toEqual([]);

      const grazingDays = [MEASURED_DATE, CHECK_DATE, AFTER_DATE].map((date, i) => ({
        date,
        label: ['Wed', 'Thu', 'Fri'][i],
        result: run(date, {
          paddockWindows: [{
            id: PW, eventId: EVT, locationId: LOC,
            dateOpened: DATE_IN, dateClosed: null, areaPct: 100, noPasture: false,
          }],
        }),
      }));
      expect(grazingDays[1].result.pastureDmiKg).toBeGreaterThan(0);
      expect(grazingDays[2].result.pastureDmiKg).toBeGreaterThan(0);
      const grazingChart = renderDmiChart(grazingDays, 'metric');
      expect(pastureSegmentHeights(grazingChart).length).toBeGreaterThan(0);
    });

    it('measured days stay stored-only with no pasture (Al1 / Mt1 unchanged)', () => {
      const result = run(MEASURED_DATE);
      expect(result.status).toBe('actual');
      expect(result.pastureDmiKg).toBe(0);
      expect(result.storedDmiKg).toBeGreaterThan(0);
    });

    it('skips the pre-graze gate when the flagged window has no observation', () => {
      const result = run(CHECK_DATE, { observations: [] });
      expect(result.status).not.toBe('no_pasture_data');
      expect(result.pastureDmiKg).toBe(0);
    });

    it('honours snake_case no_pasture on the window', () => {
      const result = run(CHECK_DATE, {
        paddockWindows: [{
          id: PW, eventId: EVT, locationId: LOC,
          dateOpened: DATE_IN, dateClosed: null, areaPct: 100, no_pasture: true,
        }],
      });
      expect(result.status).not.toBe('no_pasture_data');
      expect(result.pastureDmiKg).toBe(0);
      expect(result.remainingPastureDmKg).toBe(0);
    });

    it('does not count phantom pasture in FOR-4 days remaining', () => {
      const ctx = baleCtx();
      const lastCheck = run(CHECK_DATE);
      const projected = projectEventFeedDays({
        dmi8Fn: dmi8.fn,
        for4Fn: for4.fn,
        ctx,
        today: CHECK_DATE,
      });
      expect(projected.visible).toBe(true);
      expect(projected.remainingPastureDmKg).toBe(0);
      expect(projected.days).toBeCloseTo(lastCheck.remainingStoredDmKg / lastCheck.dailyDemandKg, 8);
      expect(projected.days).toBeCloseTo(
        for4.fn({
          remainingStoredDmKg: lastCheck.remainingStoredDmKg,
          forageEstimateKg: 0,
          groupDmiKgPerDay: lastCheck.dailyDemandKg,
        }),
        8,
      );
      // Stale pre-graze would have seeded thousands of kg DM (15.3 cm × 4 ha × 110).
      expect(projected.days).toBeLessThan(dmBales(8.1) / 250 + 1);
    });
  });

  describe('normal grazing event unchanged', () => {
    const ownObs = {
      id: 'obs-613-own',
      locationId: LOC,
      type: 'open',
      source: 'event',
      sourceId: PW,
      forageHeightCm: 25,
      forageCoverPct: 80,
      createdAt: '2026-12-01T10:30:00Z',
    };
    const grazingPw = [{
      id: PW, eventId: EVT, locationId: LOC,
      dateOpened: DATE_IN, dateClosed: null, areaPct: 100, noPasture: false,
    }];

    it('still estimates pasture on the last-check and following days', () => {
      for (const date of [CHECK_DATE, AFTER_DATE]) {
        const result = run(date, { paddockWindows: grazingPw, observations: [ownObs] });
        expect(result.status).not.toBe('no_pasture_data');
        expect(result.pastureDmiKg).toBeGreaterThan(0);
        expect(result.remainingPastureDmKg).toBeGreaterThan(0);
      }
    });

    it('is unchanged when a stale prior-event observation is also present', () => {
      for (const date of [CHECK_DATE, AFTER_DATE]) {
        const withOwn = run(date, { paddockWindows: grazingPw, observations: [ownObs] });
        const withStale = run(date, { paddockWindows: grazingPw, observations: [ownObs, stalePriorObs] });
        expect(withStale).toEqual(withOwn);
      }
    });
  });

  describe('mixed flagged + grazing windows', () => {
    function mixedOverrides(extra = {}) {
      return {
        paddockWindows: [
          {
            id: PW_G, eventId: EVT, locationId: LOC_G,
            dateOpened: DATE_IN, dateClosed: null, areaPct: 100, noPasture: false,
          },
          {
            id: PW_N, eventId: EVT, locationId: LOC,
            dateOpened: DATE_IN, dateClosed: null, areaPct: 100, noPasture: true,
          },
        ],
        locations: { ...landLoc(LOC_G), ...landLoc(LOC) },
        forageTypes: { ...forageType(LOC_G), ...forageType(LOC) },
        observations: [grazingObs, stalePriorObs],
        ...extra,
      };
    }

    function grazingOnlyOverrides() {
      return {
        paddockWindows: [{
          id: PW_G, eventId: EVT, locationId: LOC_G,
          dateOpened: DATE_IN, dateClosed: null, areaPct: 100, noPasture: false,
        }],
        locations: landLoc(LOC_G),
        forageTypes: forageType(LOC_G),
        observations: [grazingObs],
      };
    }

    it('does not add the flagged window\'s stale pre-graze to the pasture pool', () => {
      for (const date of [CHECK_DATE, AFTER_DATE]) {
        const mixed = run(date, mixedOverrides());
        const grazingOnly = run(date, grazingOnlyOverrides());
        expect(mixed.status).not.toBe('no_pasture_data');
        expect(mixed.pastureDmiKg).toBeCloseTo(grazingOnly.pastureDmiKg, 8);
        expect(mixed.remainingPastureDmKg).toBeCloseTo(grazingOnly.remainingPastureDmKg, 8);
        expect(mixed.storedDmiKg).toBeCloseTo(grazingOnly.storedDmiKg, 8);
      }
    });

    it('does not demand a pre-graze on the flagged window of a mixed event', () => {
      const result = run(CHECK_DATE, mixedOverrides({
        observations: [grazingObs],
        forageTypes: forageType(LOC_G),
      }));
      expect(result.status).not.toBe('no_pasture_data');
      expect(result.pastureDmiKg).toBeGreaterThan(0);
    });

    it('still gates a mixed event when the grazing window is missing its pre-graze', () => {
      const result = run(CHECK_DATE, mixedOverrides({ observations: [stalePriorObs] }));
      expect(result.status).toBe('no_pasture_data');
      expect(result.reason).toBe('missing_observation');
      expect(result.pwId).toBe(PW_G);
    });
  });
});
