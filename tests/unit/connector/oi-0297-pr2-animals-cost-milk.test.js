/**
 * @file OI-0297 P2–P4 PR-2 (animals + cost + milk) comprehensive parity, DST/TZ,
 * envelope, look-only, two-farm isolation, dairy gate, missing NPK price, forage-only AUD,
 * bulk/lactation-aware groupDayDmi, and store-free import-walk tests.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import {
  runToolCall, TOOL_NAMES, CONNECTOR_ONLY_TOOL_NAMES, ONBOARDING_TOOL_NAMES,
} from '../../../src/features/connector/server/tools.js';
import {
  NAMED_READ_NAMES, NAMED_READ_DEFS, CALC_IDS,
} from '../../../src/features/connector/server/named-reads.js';
import { READ_TOOLS } from '../../../src/features/connector/activity-data.js';
import { TOOL_VERSION } from '../../../src/features/connector/server/config.js';
import { MAX_READ_ROWS } from '../../../src/features/connector/server/read-rows.js';
import { ENTITY_MODULES } from '../../../src/features/connector/server/entity-modules.js';
import {
  buildLocationMetricRows, aggregatePeriodTotals,
} from '../../../src/features/events/rotation-calendar/location-metrics.js';
import { computeEventNpkToDateCore } from '../../../src/calcs/event-npk-core.js';
import { groupDayDmi } from '../../../src/calcs/window-helpers.js';
import { getLiveWindowHeadCount } from '../../../src/calcs/primitives/animal-days.js';
import { lactationStatusOn } from '../../../src/calcs/lactation.js';
import {
  deriveBullExposureIntervals, dueBandForFemale, isPregnancyCheckMember, includedIntervalsForFemale,
} from '../../../src/calcs/bull-exposure.js';
import {
  perPickupTotals, spreadDailyTotals, milkingGrazingOn, summarizeGrazingBlocks,
} from '../../../src/features/milk/milk-calcs.js';
import { npkPriceRow } from '../../../src/calcs/primitives/prices.js';
import { getAllCalcs, getCalcByName } from '../../../src/utils/calc-registry.js';
import { catalogCounts } from '../../../src/utils/calc-catalog.js';
import { convert, formatMeasure, formatPerArea } from '../../../src/utils/units-core.js';
import { withZone } from '../../../src/calcs/primitives/time.js';
import { inMetricsPass } from '../../../src/calcs/metrics-memo.js';
import '../../../src/calcs/register-all.js';

const uid = (fam, n) => `00000000-0000-4000-8000-${String(fam).padStart(4, '0')}${String(n).padStart(8, '0')}`;

function inProcessZone(tz, fn) {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  }
}

function makeFakeDb({
  opId,
  farmName = 'Test Farm',
  tables = {},
  schemaVersion = 74,
  accessLevel = 'look_only',
  failTooLargeTable = null,
}) {
  const calls = [];
  const db = {
    actorUserId: uid(9, 1),
    async rpc(name, params) {
      calls.push({ rpc: name, params });
      if (name === 'connector_begin_call') {
        return {
          call_id: uid(9, calls.length + 10),
          allowed: true,
          refusal: null,
          farm: { operation_id: opId, operation_name: farmName, farms: [] },
          connection: {
            id: uid(9, 2), kind: 'farm_assistant', label: 'FA',
            client: 'grok_bot', access_level: accessLevel,
          },
          onboarding_session: null,
          schema_version: schemaVersion,
        };
      }
      return null;
    },
    async select(table, params) {
      if (failTooLargeTable && table === failTooLargeTable) {
        const limit = Number(params.get('limit') || 500);
        const offset = Number(params.get('offset') || 0);
        const remaining = MAX_READ_ROWS + 1 - offset;
        const count = Math.max(0, Math.min(limit, remaining));
        return Array.from({ length: count }, (_, i) => ({ id: uid(8, offset + i + 1), operation_id: opId }));
      }
      const list = tables[table] ?? [];
      const offset = Number(params.get('offset') || 0);
      const limit = Number(params.get('limit') || 500);
      return list.slice(offset, offset + limit);
    },
  };
  return { db, calls };
}

function buildFixture({
  unitSystem = 'imperial',
  timezone = 'America/New_York',
  dairyMode = 'on',
  includeNpkPrices = true,
  includeStoredHayCheck = false,
  windowSpan = 'summer',
} = {}) {
  const OP = uid(1, 1);
  const FARM = uid(1, 2);
  const LOC1 = uid(2, 1);
  const CLS_COW = uid(3, 1);
  const CLS_CALF = uid(3, 2);
  const CLS_BULL = uid(3, 3);
  const CLS_DAIRY = uid(3, 4);
  const GRP1 = uid(4, 1);
  const COW1 = uid(5, 1);
  const LOT1 = uid(5, 2);
  const CALF1 = uid(5, 3);
  const BULL1 = uid(5, 4);
  const EV1 = uid(6, 1);
  const PW1 = uid(6, 2);
  const GW1 = uid(6, 3);
  const FT1 = uid(7, 1);
  const BATCH1 = uid(7, 2);
  const BATCH2 = uid(7, 3);
  const FE1 = uid(7, 4);
  const FE2 = uid(7, 5);
  const PRICE1 = uid(7, 6);
  const PICKUP1 = uid(8, 1);
  const PICKUP2 = uid(8, 2);
  const FEEDING1 = uid(8, 3);
  const FEEDING2 = uid(8, 4);

  const dateOpen = windowSpan === 'spring'
    ? '2026-03-06'
    : windowSpan === 'fall'
      ? '2026-10-30'
      : '2026-06-01';
  const dateClose = windowSpan === 'spring'
    ? '2026-03-10'
    : windowSpan === 'fall'
      ? '2026-11-03'
      : '2026-06-05';
  const asOf = windowSpan === 'spring'
    ? '2026-03-12'
    : windowSpan === 'fall'
      ? '2026-11-05'
      : '2026-06-15';

  const toSb = (table, rec) => ENTITY_MODULES[table].toSupabaseShape(rec);
  const fromSb = (table, row) => ENTITY_MODULES[table].fromSupabaseShape(row);

  const tables = {
    operations: [toSb('operations', { id: OP, name: 'Down East Test', timezone, unitSystem })],
    farms: [toSb('farms', { id: FARM, operationId: OP, name: 'Main Farm' })],
    farm_settings: [toSb('farm_settings', {
      id: uid(1, 3), operationId: OP, farmId: FARM,
      unitSystem, dairyMode, milkGrazingOffsetDays: 1,
      pregCheckMinDaysSinceExposureCattle: 35,
      pregCheckMinDaysPostCalvingCattle: 45,
    })],
    locations: [toSb('locations', {
      id: LOC1, operationId: OP, farmId: FARM,
      name: 'North Pasture', type: 'land', landUse: 'pasture', areaHectares: 10, archived: false,
    })],
    animal_classes: [
      toSb('animal_classes', {
        id: CLS_COW, operationId: OP, name: 'Beef Cow', species: 'beef_cattle', role: 'cow',
        defaultWeightKg: 550, dmiPct: 2.0, dmiPctLactating: 2.8, weaningAgeDays: 205,
      }),
      toSb('animal_classes', {
        id: CLS_CALF, operationId: OP, name: 'Beef Calf', species: 'beef_cattle', role: 'calf',
        defaultWeightKg: 120, dmiPct: 2.5, dmiPctLactating: 2.5, weaningAgeDays: 180,
      }),
      toSb('animal_classes', {
        id: CLS_BULL, operationId: OP, name: 'Beef Bull', species: 'beef_cattle', role: 'bull',
        defaultWeightKg: 800, dmiPct: 2.0, dmiPctLactating: 2.0,
      }),
      toSb('animal_classes', {
        id: CLS_DAIRY, operationId: OP, name: 'Dairy Cow', species: 'dairy_cattle', role: 'cow',
        defaultWeightKg: 600, dmiPct: 2.2, dmiPctLactating: 3.2,
      }),
    ],
    groups: [toSb('groups', {
      id: GRP1, operationId: OP, name: 'Main Herd', isMilking: true, archived: false,
    })],
    animals: [
      toSb('animals', {
        id: COW1, operationId: OP, name: 'Bessie', tagNum: '101',
        classId: dairyMode === 'off' ? CLS_COW : CLS_DAIRY,
        sex: 'female', active: true, isBulk: false,
      }),
      toSb('animals', {
        id: LOT1, operationId: OP, name: 'Dry Cow Lot', tagNum: 'LOT-1',
        classId: CLS_COW, sex: 'female', active: true, isBulk: true, bulkHeadCount: 12,
      }),
      toSb('animals', {
        id: CALF1, operationId: OP, name: 'Calf 101A', tagNum: '101A',
        classId: CLS_CALF, sex: 'female', active: true, isBulk: false,
        birthDate: '2026-04-01', weaned: false,
      }),
      toSb('animals', {
        id: BULL1, operationId: OP, name: 'Brutus', tagNum: 'B1',
        classId: CLS_BULL, sex: 'male', active: true, isBulk: false,
      }),
    ],
    animal_weight_records: [
      toSb('animal_weight_records', { id: uid(5, 21), operationId: OP, animalId: COW1, weightKg: 620, recordedAt: '2026-02-01T12:00:00Z' }),
      toSb('animal_weight_records', { id: uid(5, 22), operationId: OP, animalId: LOT1, weightKg: 540, recordedAt: '2026-02-01T12:00:00Z' }),
    ],
    animal_group_memberships: [
      toSb('animal_group_memberships', { id: uid(5, 31), operationId: OP, groupId: GRP1, animalId: COW1, dateJoined: '2026-01-01', dateLeft: null }),
      toSb('animal_group_memberships', { id: uid(5, 32), operationId: OP, groupId: GRP1, animalId: LOT1, dateJoined: '2026-01-01', dateLeft: null }),
      toSb('animal_group_memberships', { id: uid(5, 33), operationId: OP, groupId: GRP1, animalId: CALF1, dateJoined: '2026-04-01', dateLeft: null }),
      toSb('animal_group_memberships', { id: uid(5, 34), operationId: OP, groupId: GRP1, animalId: BULL1, dateJoined: '2026-04-20', dateLeft: '2026-05-05' }),
    ],
    animal_calving_records: [
      toSb('animal_calving_records', {
        id: uid(5, 41), operationId: OP, damId: COW1, calfId: CALF1,
        calvedAt: '2026-04-01T14:00:00Z', stillbirth: false, driedOffDate: null,
      }),
    ],
    animal_breeding_records: [],
    animal_lactation_periods: [],
    events: [toSb('events', {
      id: EV1, operationId: OP, farmId: FARM, dateIn: dateOpen, dateOut: dateClose,
    })],
    event_paddock_windows: [toSb('event_paddock_windows', {
      id: PW1, operationId: OP, eventId: EV1, locationId: LOC1,
      dateOpened: dateOpen, dateClosed: dateClose, areaPct: 100,
    })],
    event_group_windows: [toSb('event_group_windows', {
      id: GW1, operationId: OP, eventId: EV1, groupId: GRP1,
      dateJoined: dateOpen, dateLeft: dateClose, headCount: 15, avgWeightKg: 520,
    })],
    feed_types: [toSb('feed_types', {
      id: FT1, operationId: OP, name: 'Mixed Grass Hay', category: 'hay', defaultDmPct: 85,
    })],
    forage_types: [],
    batches: [
      toSb('batches', {
        id: BATCH1, operationId: OP, feedTypeId: FT1, name: 'First Cut Bales',
        quantity: 50, unit: 'round_bale', weightPerUnitKg: 400, costPerUnit: 65, archived: false,
      }),
      toSb('batches', {
        id: BATCH2, operationId: OP, feedTypeId: FT1, name: 'Unpriced Bales',
        quantity: 20, unit: 'round_bale', weightPerUnitKg: 400, costPerUnit: null, archived: false,
      }),
    ],
    batch_nutritional_profiles: [],
    event_feed_entries: [
      toSb('event_feed_entries', {
        id: FE1, operationId: OP, eventId: EV1, batchId: BATCH1, locationId: LOC1,
        date: dateOpen, quantity: 4,
      }),
      ...(includeStoredHayCheck ? [
        toSb('event_feed_entries', {
          id: FE2, operationId: OP, eventId: EV1, batchId: BATCH2, locationId: LOC1,
          date: dateOpen, quantity: 2,
        }),
      ] : []),
    ],
    event_feed_checks: [],
    event_feed_check_items: [],
    npk_price_history: includeNpkPrices ? [
      toSb('npk_price_history', {
        id: PRICE1, operationId: OP, farmId: FARM,
        effectiveDate: '2026-01-15', nPricePerKg: 1.5, pPricePerKg: 2.2, kPricePerKg: 0.9,
      }),
    ] : [],
    milk_pickups: [
      toSb('milk_pickups', {
        id: PICKUP1, operationId: OP, farmId: FARM,
        pickedUpAt: `${dateOpen}T13:00:00Z`, weightKg: 420,
      }),
      toSb('milk_pickups', {
        id: PICKUP2, operationId: OP, farmId: FARM,
        pickedUpAt: `${dateClose}T13:00:00Z`, weightKg: 840,
      }),
    ],
    calf_milk_feedings: [
      toSb('calf_milk_feedings', {
        id: FEEDING1, operationId: OP, farmId: FARM,
        fedAt: `${dateOpen}T16:00:00Z`, volumeL: 12, kgPerLSnapshot: 1.03,
      }),
      toSb('calf_milk_feedings', {
        id: FEEDING2, operationId: OP, farmId: FARM,
        fedAt: `${dateClose}T18:00:00Z`, volumeL: 10, kgPerLSnapshot: 1.03,
      }),
    ],
  };

  const app = Object.fromEntries(
    Object.entries(tables).map(([t, list]) => [t, list.map((r) => fromSb(t, r))])
  );

  return {
    OP, FARM, LOC1, GRP1, COW1, LOT1, CALF1, BULL1, EV1, BATCH1, BATCH2,
    dateOpen, dateClose, asOf, tables, app,
  };
}

describe('OI-0297 P2–P4 PR-2: tool list, version, counts, schemas, and onboarding isolation', () => {
  it('bumps TOOL_VERSION to 14, exposes 14 named reads on gtho-mcp, zero planned calcs, and leaves onboarding unchanged', () => {
    expect(TOOL_VERSION).toBe('16');
    expect(NAMED_READ_NAMES).toHaveLength(16);
    for (const name of ['group_metrics', 'farm_costs', 'milk_summary']) {
      expect(NAMED_READ_NAMES).toContain(name);
      expect(TOOL_NAMES).toContain(name);
      expect(CONNECTOR_ONLY_TOOL_NAMES).toContain(name);
      expect(READ_TOOLS).toContain(name);
      expect(ONBOARDING_TOOL_NAMES).not.toContain(name);
    }

    const counts = catalogCounts(getAllCalcs());
    expect(counts.planned).toBe(0);
    expect(counts.missing).toBe(0);
    expect(counts.total).toBe(86);
    expect(counts.readable).toBe(76);
    expect(counts.folded).toBe(10);

    // Every new tool schema has intent first and additionalProperties: false
    for (const name of ['group_metrics', 'farm_costs', 'milk_summary']) {
      const def = NAMED_READ_DEFS.find((d) => d.name === name);
      expect(def, name).toBeTruthy();
      expect(Object.keys(def.inputSchema.properties)[0]).toBe('intent');
      expect(def.inputSchema.additionalProperties).toBe(false);
    }

    // Guide lists all 3 new tools
    const guideText = readFileSync(resolve('src/features/connector/server/assistant-guide.js'), 'utf8');
    for (const name of ['group_metrics', 'farm_costs', 'milk_summary']) {
      expect(guideText).toContain(name);
    }
  });
});

describe('group_metrics parity, bulk/lactation groupDayDmi, forage-only AUDs, and REP-1', () => {
  it('matches groupDayDmi, getLiveWindowHeadCount, Locations forage AUDs, ANI-3, ANI-LAC, and REP-1 with toBe equality (imperial & metric)', async () => {
    for (const unitSystem of ['imperial', 'metric']) {
      const fx = buildFixture({ unitSystem });
      const { db, calls } = makeFakeDb({ opId: fx.OP, tables: fx.tables });

      const out = await runToolCall({
        name: 'group_metrics',
        args: {
          intent: 'group metrics check',
          scope: 'group',
          group_id: fx.GRP1,
          window_start: fx.dateOpen,
          window_end: fx.dateClose,
          as_of: fx.asOf,
        },
        db,
      });

      expect(out.isError).toBe(false);
      expect(calls.some((c) => c.rpc === 'connector_begin_call')).toBe(true);
      expect(calls.some((c) => c.rpc === 'connector_finish_call')).toBe(true);

      const res = out.envelope.result;
      expect(res.calc_ids).toEqual([...CALC_IDS.group_metrics]);
      expect(res.unit_system).toBe(unitSystem);
      expect(res.items).toHaveLength(1);
      const row = res.items[0];

      // Compute app screen reference inside the same farm zone
      const ref = withZone('America/New_York', () => inMetricsPass(() => {
        const classesById = Object.fromEntries(fx.app.animal_classes.map((c) => [c.id, c]));
        const liveGw = { id: `group:${fx.GRP1}`, groupId: fx.GRP1, dateLeft: null, headCount: null, avgWeightKg: null };
        const liveHead = getLiveWindowHeadCount(liveGw, {
          memberships: fx.app.animal_group_memberships,
          animals: fx.app.animals,
          now: fx.dateClose,
        });
        const d = groupDayDmi(liveGw, fx.dateClose, {
          memberships: fx.app.animal_group_memberships,
          animals: fx.app.animals,
          animalClasses: classesById,
          animalWeightRecords: fx.app.animal_weight_records,
          calvingRecords: fx.app.animal_calving_records,
          animalLactationPeriods: fx.app.animal_lactation_periods,
        });
        const locRows = buildLocationMetricRows(fx.app.locations, {
          events: fx.app.events,
          paddockWindows: fx.app.event_paddock_windows,
          groupWindows: fx.app.event_group_windows,
          memberships: fx.app.animal_group_memberships,
          animals: fx.app.animals,
          animalClasses: fx.app.animal_classes,
          animalWeightRecords: fx.app.animal_weight_records,
          calvingRecords: fx.app.animal_calving_records,
          animalLactationPeriods: fx.app.animal_lactation_periods,
          locations: fx.app.locations,
          feedEntries: fx.app.event_feed_entries,
          feedChecks: fx.app.event_feed_checks,
          feedCheckItems: fx.app.event_feed_check_items,
          batches: fx.app.batches,
          feedTypes: fx.app.feed_types,
          forageTypes: fx.app.forage_types,
          batchNutritionalProfiles: fx.app.batch_nutritional_profiles,
          farmSettings: fx.app.farm_settings[0],
          windowStart: fx.dateOpen,
          windowEnd: fx.dateClose,
          today: fx.asOf,
        });
        const intervals = deriveBullExposureIntervals({
          animals: fx.app.animals,
          animalClasses: fx.app.animal_classes,
          memberships: fx.app.animal_group_memberships,
          eventGroupWindows: fx.app.event_group_windows,
        });
        const cow = fx.app.animals.find((a) => a.id === fx.COW1);
        const cowClass = classesById[cow.classId];
        const cowLac = lactationStatusOn(cow, fx.dateClose, {
          calvingRecords: fx.app.animal_calving_records,
          animals: fx.app.animals,
          animalClasses: fx.app.animal_classes,
        });
        const pregDue = isPregnancyCheckMember({
          animal: cow, animalClass: cowClass, intervals,
          calvingRecords: fx.app.animal_calving_records,
          farmSettings: fx.app.farm_settings[0], asOfDate: fx.asOf,
        });
        const dueBand = dueBandForFemale({
          animal: cow, animalClass: cowClass, intervals,
          breedingRecords: fx.app.animal_breeding_records,
          calvingRecords: fx.app.animal_calving_records,
          farmSettings: fx.app.farm_settings[0], asOfDate: fx.asOf,
        });
        return { liveHead, d, locRows, intervals, cowLac, pregDue, dueBand };
      }));

      // Bulk lot (12 head) + Bessie (1) + Calf (1) = 14 head on 2026-06-05 (bull left 2026-05-05)
      expect(row.head_count).toBe(14);
      expect(row.head_count).toBe(ref.liveHead);
      expect(row.avg_weight_kg).toBe(ref.d.avgWeightKg);
      expect(row.daily_dmi_target_kg).toBe(ref.d.kg);
      expect(row.au).toBe(getCalcByName('ANI-AU').fn({ headCount: ref.d.head, avgWeightKg: ref.d.avgWeightKg }));

      // Forage-only AUDs (OI-0343): exact parity with Locations metric row
      expect(row.forage_auds.forage_only).toBe(true);
      expect(row.forage_auds.auds).toBe(ref.locRows[0].auds);
      expect(row.forage_auds.partial).toBe(ref.locRows[0].audsPartial);
      expect(row.forage_auds.excluded_au_days).toBe(ref.locRows[0].audsExcludedAuDays);
      const areaAcres = convert(10, 'area', 'imperial');
      expect(row.forage_auds.auds_per_acre).toBe(ref.locRows[0].auds / areaAcres);

      // ANI-LAC: Bessie lactating (1 head), Dry Cow Lot (12 head) + Calf (1 head) = 13 dry
      expect(ref.cowLac.lactating).toBe(true);
      expect(row.lactation.lactating_head).toBe(1);
      expect(row.lactation.dry_head).toBe(13);

      // ANI-3: Calf 101A born 2026-04-01 + 180 days = 2026-09-28
      expect(row.weaning_targets).toHaveLength(1);
      expect(row.weaning_targets[0].target_weaning_date).toBe('2026-09-28');

      // REP-1: Bessie exposed to Brutus 2026-04-20..2026-05-05
      const cowRepro = row.reproduction.females.find((f) => f.animal_id === fx.COW1);
      expect(cowRepro.preg_check_due).toBe(ref.pregDue);
      expect(cowRepro.due_window.earliest_due).toBe(ref.dueBand.earliestDue);
      expect(cowRepro.due_window.latest_due).toBe(ref.dueBand.latestDue);

      // Display strings match units-core.js
      expect(row.display.avg_weight).toBe(formatMeasure(row.avg_weight_kg, 'weight', { unitSystem, decimals: 1 }));
      expect(row.display.daily_dmi_target).toBe(formatMeasure(row.daily_dmi_target_kg, 'weight', { unitSystem, decimals: 1 }));
      expect(row.display.auds_per_area).toBe(formatPerArea(row.forage_auds.auds_per_ha, 'count', { unitSystem, decimals: 1 }));
    }
  });

  it('supports scope: animal and enforces two-farm isolation and unknown-arg rejection', async () => {
    const fx = buildFixture();
    const { db } = makeFakeDb({ opId: fx.OP, tables: fx.tables });

    const out = await runToolCall({
      name: 'group_metrics',
      args: { intent: 'one animal', scope: 'animal', animal_id: fx.COW1, as_of: fx.asOf },
      db,
    });
    expect(out.isError).toBe(false);
    expect(out.envelope.result.items).toHaveLength(1);
    expect(out.envelope.result.items[0].animal_id).toBe(fx.COW1);
    expect(out.envelope.result.items[0].lactation.lactating).toBe(true);

    // Other farm's group_id / animal_id -> not_found
    const nfGroup = await runToolCall({
      name: 'group_metrics',
      args: { intent: 'other farm group', group_id: uid(99, 1) },
      db,
    });
    expect(nfGroup.isError).toBe(true);
    expect(nfGroup.envelope.error.code).toBe('not_found');

    const nfAnimal = await runToolCall({
      name: 'group_metrics',
      args: { intent: 'other farm animal', scope: 'animal', animal_id: uid(99, 2) },
      db,
    });
    expect(nfAnimal.isError).toBe(true);
    expect(nfAnimal.envelope.error.code).toBe('not_found');
    // Unknown arg rejected
    const badArg = await runToolCall({
      name: 'group_metrics',
      args: { intent: 'bad', bogus: true },
      db,
    });
    expect(badArg.isError).toBe(true);
    expect(badArg.envelope.error.code).toBe('validation');

    // too_large guard
    const { db: bigDb } = makeFakeDb({ opId: fx.OP, tables: fx.tables, failTooLargeTable: 'animals' });
    const bigOut = await runToolCall({
      name: 'group_metrics',
      args: { intent: 'too large' },
      db: bigDb,
    });
    expect(bigOut.isError).toBe(true);
    expect(bigOut.envelope.error.code).toBe('too_large');
  });
});

describe('farm_costs parity (feed CST-1, npk_value NPK-2/CST-3, batches CST-2) and npk-price-missing', () => {
  it('matches CST-1, CST-2, NPK-2, and CST-3 with toBe equality and handles missing NPK prices', async () => {
    const fx = buildFixture({ includeStoredHayCheck: true });
    const { db } = makeFakeDb({ opId: fx.OP, tables: fx.tables });

    // 1. section: feed (CST-1) — 4 bales * $65 = $260 + 2 unpriced bales -> partial: true + feed-batch-cost-missing
    const feedOut = await runToolCall({
      name: 'farm_costs',
      args: { intent: 'feed cost', section: 'feed', window_start: fx.dateOpen, window_end: fx.dateClose, as_of: fx.asOf },
      db,
    });
    expect(feedOut.isError).toBe(false);
    expect(feedOut.envelope.result.calc_ids).toEqual([...CALC_IDS.farm_costs]);
    expect(feedOut.envelope.result.items).toHaveLength(1);
    expect(feedOut.envelope.result.items[0].cost_usd).toBe(260);
    expect(feedOut.envelope.result.items[0].partial).toBe(true);
    expect(feedOut.envelope.result.unknown).toContain('feed-batch-cost-missing');

    // 2. section: batches (CST-2)
    const batchOut = await runToolCall({
      name: 'farm_costs',
      args: { intent: 'batch costs', section: 'batches', as_of: fx.asOf },
      db,
    });
    expect(batchOut.isError).toBe(false);
    const b1 = batchOut.envelope.result.items.find((b) => b.batch_id === fx.BATCH1);
    const b2 = batchOut.envelope.result.items.find((b) => b.batch_id === fx.BATCH2);
    expect(b1.cost_per_unit_usd).toBe(65);
    expect(b1.total_cost_usd).toBe(3250);
    expect(b2.cost_per_unit_usd).toBeNull();
    expect(batchOut.envelope.result.unknown).toContain('batch-cost-missing');

    // 3. section: npk_value (NPK-2 + CST-3) with prices present
    const npkOut = await runToolCall({
      name: 'farm_costs',
      args: { intent: 'npk value', section: 'npk_value', window_start: fx.dateOpen, window_end: fx.dateClose, as_of: fx.asOf },
      db,
    });
    expect(npkOut.isError).toBe(false);
    const refNpk = withZone('America/New_York', () => inMetricsPass(() => {
      const priceRow = npkPriceRow(fx.app.npk_price_history);
      const evNpk = computeEventNpkToDateCore(fx.app.events[0], {
        events: fx.app.events,
        groupWindows: fx.app.event_group_windows,
        paddockWindows: fx.app.event_paddock_windows,
        memberships: fx.app.animal_group_memberships,
        animals: fx.app.animals,
        animalClasses: fx.app.animal_classes,
        animalWeightRecords: fx.app.animal_weight_records,
        npkPriceHistory: fx.app.npk_price_history,
      }, { today: fx.asOf });
      const locRows = buildLocationMetricRows(fx.app.locations, {
        events: fx.app.events,
        paddockWindows: fx.app.event_paddock_windows,
        groupWindows: fx.app.event_group_windows,
        memberships: fx.app.animal_group_memberships,
        animals: fx.app.animals,
        animalClasses: fx.app.animal_classes,
        animalWeightRecords: fx.app.animal_weight_records,
        calvingRecords: fx.app.animal_calving_records,
        animalLactationPeriods: fx.app.animal_lactation_periods,
        locations: fx.app.locations,
        feedEntries: fx.app.event_feed_entries,
        feedChecks: fx.app.event_feed_checks,
        feedCheckItems: fx.app.event_feed_check_items,
        batches: fx.app.batches,
        feedTypes: fx.app.feed_types,
        forageTypes: fx.app.forage_types,
        batchNutritionalProfiles: fx.app.batch_nutritional_profiles,
        farmSettings: fx.app.farm_settings[0],
        windowStart: fx.dateOpen,
        windowEnd: fx.dateClose,
        today: fx.asOf,
      });
      const totals = aggregatePeriodTotals(locRows);
      const periodVal = getCalcByName('NPK-2').fn({
        nKg: totals.nKg, pKg: totals.pKg, kKg: totals.kKg,
        nPricePerKg: priceRow.nPricePerKg, pPricePerKg: priceRow.pPricePerKg, kPricePerKg: priceRow.kPricePerKg,
      });
      return { evNpk, periodVal };
    }));
    expect(npkOut.envelope.result.items[0].value_usd).toBe(refNpk.evNpk.value);
    expect(npkOut.envelope.result.farm_period.value_usd).toBe(refNpk.periodVal);

    // 4. Missing NPK prices -> unknown: ['npk-price-missing'], values null (never 0)
    const fxNoPrice = buildFixture({ includeNpkPrices: false });
    const { db: dbNoPrice } = makeFakeDb({ opId: fxNoPrice.OP, tables: fxNoPrice.tables });
    const noPriceOut = await runToolCall({
      name: 'farm_costs',
      args: { intent: 'npk no price', section: 'npk_value', window_start: fxNoPrice.dateOpen, window_end: fxNoPrice.dateClose, as_of: fxNoPrice.asOf },
      db: dbNoPrice,
    });
    expect(noPriceOut.isError).toBe(false);
    expect(noPriceOut.envelope.result.unknown).toContain('npk-price-missing');
    expect(noPriceOut.envelope.result.farm_period.value_usd).toBeNull();
    expect(noPriceOut.envelope.result.items[0].value_usd).toBeNull();

    // 5. Other farm's event_id -> not_found
    const nfEv = await runToolCall({
      name: 'farm_costs',
      args: { intent: 'other event', event_id: uid(99, 9) },
      db,
    });
    expect(nfEv.isError).toBe(true);
    expect(nfEv.envelope.error.code).toBe('not_found');
  });
});

describe('milk_summary parity (MLK-1) and dairy_off gate', () => {
  it('returns unknown: [dairy_off] and empty items when dairy is not visible', async () => {
    const fx = buildFixture({ dairyMode: 'off' });
    const { db } = makeFakeDb({ opId: fx.OP, tables: fx.tables });
    const out = await runToolCall({
      name: 'milk_summary',
      args: { intent: 'milk check', section: 'pickups', window_start: fx.dateOpen, window_end: fx.dateClose, as_of: fx.asOf },
      db,
    });
    expect(out.isError).toBe(false);
    expect(out.envelope.result.dairy_visible).toBe(false);
    expect(out.envelope.result.unknown).toEqual(['dairy_off']);
    expect(out.envelope.result.items).toEqual([]);
  });

  it('matches perPickupTotals, spreadDailyTotals, milkingGrazingOn, and summarizeGrazingBlocks with toBe equality', async () => {
    for (const unitSystem of ['imperial', 'metric']) {
      const fx = buildFixture({ unitSystem, dairyMode: 'on' });
      const { db } = makeFakeDb({ opId: fx.OP, tables: fx.tables });

      const ref = withZone('America/New_York', () => ({
        pickups: perPickupTotals(fx.app.milk_pickups, fx.app.calf_milk_feedings),
        daily: [...spreadDailyTotals(fx.app.milk_pickups, fx.app.calf_milk_feedings).values()].sort((a, b) => a.date.localeCompare(b.date)),
        grazing: milkingGrazingOn(fx.dateClose, {
          offsetDays: 1,
          groups: fx.app.groups,
          groupWindows: fx.app.event_group_windows,
          paddockWindows: fx.app.event_paddock_windows,
          locations: fx.app.locations,
          today: fx.asOf,
        }),
      }));

      const pOut = await runToolCall({
        name: 'milk_summary',
        args: { intent: 'pickups', section: 'pickups', window_start: fx.dateOpen, window_end: fx.dateClose, as_of: fx.asOf },
        db,
      });
      expect(pOut.isError).toBe(false);
      expect(pOut.envelope.result.calc_ids).toEqual(['MLK-1']);
      expect(pOut.envelope.result.items).toHaveLength(ref.pickups.rows.length);
      expect(pOut.envelope.result.items[0].total_kg).toBe(ref.pickups.rows[0].totalKg);
      expect(pOut.envelope.result.items[0].kg_per_day).toBe(ref.pickups.rows[0].kgPerDay);
      expect(pOut.envelope.result.items[0].display.total).toBe(
        formatMeasure(ref.pickups.rows[0].totalKg, 'weight', { unitSystem, decimals: 1 })
      );
      expect(pOut.envelope.result.since_last[0].calf_kg).toBe(ref.pickups.sinceLast[0].calfKg);

      const dOut = await runToolCall({
        name: 'milk_summary',
        args: { intent: 'daily', section: 'daily', window_start: fx.dateOpen, window_end: fx.dateClose, as_of: fx.asOf },
        db,
      });
      expect(dOut.isError).toBe(false);
      expect(dOut.envelope.result.items).toHaveLength(ref.daily.length);
      for (let i = 0; i < ref.daily.length; i++) {
        expect(dOut.envelope.result.items[i].date).toBe(ref.daily[i].date);
        expect(dOut.envelope.result.items[i].total_kg).toBe(ref.daily[i].totalKg);
        expect(dOut.envelope.result.items[i].estimated).toBe(ref.daily[i].estimated);
      }

      const gOut = await runToolCall({
        name: 'milk_summary',
        args: { intent: 'grazing', section: 'grazing', window_start: fx.dateOpen, window_end: fx.dateClose, as_of: fx.asOf },
        db,
      });
      expect(gOut.isError).toBe(false);
      const lastDay = gOut.envelope.result.items.find((x) => x.milk_date === fx.dateClose);
      expect(lastDay.grazing_date).toBe(ref.grazing.grazingDate);
      expect(lastDay.summary).toEqual(
        summarizeGrazingBlocks(ref.grazing.blocks).map((s) => ({
          group_ids: s.groupIds,
          group_names: s.groupNames,
          paddocks: s.paddocks.map((p) => ({ location_id: p.locationId, location_name: p.locationName })),
        }))
      );
    }
  });
});

describe('Time-zone & DST parity (§1.3: TZ=UTC vs TZ=America/New_York across 2026-03-08 & 2026-11-01 + missing zone)', () => {
  for (const span of ['spring', 'fall']) {
    it(`produces identical results across TZ=UTC and TZ=America/New_York on ${span} DST boundary`, async () => {
      const fx = buildFixture({ windowSpan: span });
      const runAll = async () => {
        const { db } = makeFakeDb({ opId: fx.OP, tables: fx.tables });
        const gm = await runToolCall({
          name: 'group_metrics',
          args: { intent: 'dst', window_start: fx.dateOpen, window_end: fx.dateClose, as_of: fx.asOf },
          db,
        });
        const fc = await runToolCall({
          name: 'farm_costs',
          args: { intent: 'dst', section: 'npk_value', window_start: fx.dateOpen, window_end: fx.dateClose, as_of: fx.asOf },
          db,
        });
        const ms = await runToolCall({
          name: 'milk_summary',
          args: { intent: 'dst', section: 'daily', window_start: fx.dateOpen, window_end: fx.dateClose, as_of: fx.asOf },
          db,
        });
        return {
          gm: gm.envelope.result,
          fc: fc.envelope.result,
          ms: ms.envelope.result,
        };
      };

      const inUtc = await inProcessZone('UTC', runAll);
      const inNy = await inProcessZone('America/New_York', runAll);
      expect(inUtc).toEqual(inNy);
    });
  }

  it('flags farm-timezone-not-set and falls back to UTC when operations.timezone is missing', async () => {
    const fx = buildFixture({ timezone: null });
    const { db } = makeFakeDb({ opId: fx.OP, tables: fx.tables });
    const out = await runToolCall({
      name: 'group_metrics',
      args: { intent: 'missing tz' },
      db,
    });
    expect(out.isError).toBe(false);
    expect(out.envelope.result.unknown).toContain('farm-timezone-not-set');
  });
});

describe('S5 store-free import walk and zero rate/factor literals in PR-2 handlers', () => {
  it('reaches no browser store, preferences, units.js, or DOM helper from any PR-2 handler', () => {
    const forbidden = [
      'src/data/store.js',
      'src/utils/preferences.js',
      'src/utils/units.js',
      'src/ui/dom.js',
    ];
    const visited = new Set();
    const walk = (absFile) => {
      if (visited.has(absFile)) return;
      visited.add(absFile);
      const text = readFileSync(absFile, 'utf8');
      for (const m of text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
        const spec = m[1];
        if (!spec.startsWith('.')) continue;
        const target = resolve(dirname(absFile), spec);
        walk(target);
      }
    };
    for (const rel of [
      'src/features/connector/server/group-metrics.js',
      'src/features/connector/server/farm-costs.js',
      'src/features/connector/server/milk-summary.js',
      'src/features/connector/server/named-reads.js',
    ]) {
      walk(resolve(rel));
    }
    const hits = [...visited].filter((p) => forbidden.some((f) => p.endsWith(f)));
    expect(hits).toEqual([]);
  });

  it('contains no hardcoded conversion or excretion rate literals in PR-2 handlers', () => {
    for (const rel of [
      'src/features/connector/server/group-metrics.js',
      'src/features/connector/server/farm-costs.js',
      'src/features/connector/server/milk-summary.js',
    ]) {
      const text = readFileSync(resolve(rel), 'utf8');
      expect(text, rel).not.toMatch(/\b(453\.6|2\.20462|2\.47105|0\.35|0\.08|0\.25)\b/);
    }
  });
});

/** Clone a fixture table set and append camelCase records through the real entity mapper. */
function addRows(tables, table, recs) {
  const next = { ...tables, [table]: [...(tables[table] || [])] };
  for (const rec of recs) next[table].push(ENTITY_MODULES[table].toSupabaseShape(rec));
  return next;
}
function appRows(tables, table) {
  return (tables[table] || []).map((r) => ENTITY_MODULES[table].fromSupabaseShape(r));
}

describe('Design BLOCK #4875 regressions B1-B6 (real entity mappers)', () => {
  const OP = uid(1, 1);
  const CALL = (db, name, args) => runToolCall({ name, args: { intent: 'regression', ...args }, db });

  it('fixtures round-trip real field names (tagNum, dmiPct, volumeL x kgPerLSnapshot)', () => {
    const fx = buildFixture();
    expect(fx.app.animals.find((a) => a.id === fx.COW1).tagNum).toBe('101');
    expect(fx.app.animal_classes.find((c) => c.role === 'cow' && c.species === 'beef_cattle').dmiPct).toBe(2.0);
    const calfKg = fx.app.calf_milk_feedings.map((f) => f.volumeL * f.kgPerLSnapshot);
    expect(calfKg).toEqual([12 * 1.03, 10 * 1.03]);
  });

  it('non-zero calf milk: pickup totals include calf feedings (volumeL x kgPerLSnapshot)', async () => {
    const fx = buildFixture({ dairyMode: 'on' });
    const { db } = makeFakeDb({ opId: fx.OP, tables: fx.tables });
    const out = await CALL(db, 'milk_summary', { section: 'pickups', window_start: fx.dateOpen, window_end: fx.dateClose, as_of: fx.asOf });
    expect(out.isError).toBe(false);
    const items = out.envelope.result.items;
    expect(items).toHaveLength(2);
    // Newest first: pickup 2 (840 kg, 2026-06-05) has feeding 1 (12 L x 1.03) since pickup 1.
    expect(items[0].pickup_kg).toBe(840);
    expect(items[0].calf_kg).toBe(12 * 1.03);
    expect(items[0].total_kg).toBe(840 + 12 * 1.03);
    expect(items[1].calf_kg).toBe(0);
    expect(out.envelope.result.since_last[0].calf_kg).toBe(10 * 1.03);
    const ref = perPickupTotals(fx.app.milk_pickups, fx.app.calf_milk_feedings);
    expect(items[0].total_kg).toBe(ref.rows[0].totalKg);
  });

  it('B1: bulk lot weight record is the lot total in animal scope; class default stays per head', async () => {
    const fx = buildFixture();
    const CLS = uid(3, 11);
    const LOT = uid(5, 11);
    const LOT_DEF = uid(5, 12);
    let tables = addRows(fx.tables, 'animal_classes', [
      { id: CLS, operationId: OP, name: 'Lot Cows', species: 'beef_cattle', role: 'cow', defaultWeightKg: 500, dmiPct: 2.2 },
    ]);
    tables = addRows(tables, 'animals', [
      { id: LOT, operationId: OP, name: 'Ten Head Lot', classId: CLS, sex: 'female', active: true, isBulk: true, bulkHeadCount: 10 },
      { id: LOT_DEF, operationId: OP, name: 'Default Lot', classId: CLS, sex: 'female', active: true, isBulk: true, bulkHeadCount: 10 },
    ]);
    tables = addRows(tables, 'animal_weight_records', [
      { id: uid(5, 51), operationId: OP, animalId: LOT, weightKg: 5000, recordedAt: '2026-06-01T12:00:00Z' },
    ]);
    const { db } = makeFakeDb({ opId: fx.OP, tables });

    const out = await CALL(db, 'group_metrics', { scope: 'animal', animal_id: LOT, as_of: fx.asOf });
    expect(out.isError).toBe(false);
    const row = out.envelope.result.items[0];
    expect(row.head_count).toBe(10);
    expect(row.weight_kg).toBe(500);
    expect(row.total_weight_kg).toBe(5000);
    expect(row.au).toBe(getCalcByName('ANI-AU').fn({ headCount: 10, avgWeightKg: 500 }));
    expect(Number(row.au.toFixed(2))).toBe(11.02);
    expect(row.daily_dmi_target_kg).toBe(getCalcByName('ANI-1').fn({ entries: [{ headCount: 10, avgWeightKg: 500, dmiPct: 2.2 }] }).totalDmiKgPerDay);
    expect(row.daily_dmi_target_kg).toBeCloseTo(110, 9);

    const def = await CALL(db, 'group_metrics', { scope: 'animal', animal_id: LOT_DEF, as_of: fx.asOf });
    const drow = def.envelope.result.items[0];
    expect(drow.weight_kg).toBe(500);
    expect(drow.total_weight_kg).toBe(5000);
    expect(Number(drow.au.toFixed(2))).toBe(11.02);
    expect(drow.daily_dmi_target_kg).toBeCloseTo(110, 9);
  });

  it('B2: unknown weight is null plus a reason code, never 0 (animal and group scope)', async () => {
    const fx = buildFixture();
    const CLS = uid(3, 12);
    const A = uid(5, 13);
    const G = uid(4, 12);
    let tables = addRows(fx.tables, 'animal_classes', [
      { id: CLS, operationId: OP, name: 'No Default', species: 'beef_cattle', role: 'cow', defaultWeightKg: null, dmiPct: 2.0 },
    ]);
    tables = addRows(tables, 'groups', [{ id: G, operationId: OP, name: 'Unweighed Herd', archived: false }]);
    tables = addRows(tables, 'animals', [
      { id: A, operationId: OP, name: 'Unweighed', classId: CLS, sex: 'female', active: true, isBulk: false },
    ]);
    tables = addRows(tables, 'animal_group_memberships', [
      { id: uid(5, 61), operationId: OP, groupId: G, animalId: A, dateJoined: '2026-01-01', dateLeft: null },
    ]);
    expect(appRows(tables, 'animal_classes').find((c) => c.id === CLS).defaultWeightKg).toBeNull();
    const { db } = makeFakeDb({ opId: fx.OP, tables });

    const aOut = await CALL(db, 'group_metrics', { scope: 'animal', animal_id: A, as_of: fx.asOf });
    expect(aOut.isError).toBe(false);
    const arow = aOut.envelope.result.items[0];
    expect(arow.weight_kg).toBeNull();
    expect(arow.total_weight_kg).toBeNull();
    expect(arow.au).toBeNull();
    expect(arow.daily_dmi_target_kg).toBeNull();
    expect(aOut.envelope.result.unknown).toContain('animal-weight-unknown');

    const gOut = await CALL(db, 'group_metrics', { scope: 'group', group_id: G, as_of: fx.asOf });
    expect(gOut.isError).toBe(false);
    const grow = gOut.envelope.result.items[0];
    expect(grow.head_count).toBe(1);
    expect(grow.avg_weight_kg).toBeNull();
    expect(grow.total_weight_kg).toBeNull();
    expect(grow.au).toBeNull();
    expect(grow.daily_dmi_target_kg).toBeNull();
    expect(gOut.envelope.result.unknown).toContain('group-weight-unknown');
  });

  it('B3: dateLeft is exclusive, so a move day counts once and group days sum to animal days', async () => {
    const fx = buildFixture();
    const H1 = uid(4, 21);
    const H2 = uid(4, 22);
    const M = uid(5, 21 + 100);
    let tables = addRows(fx.tables, 'groups', [
      { id: H1, operationId: OP, name: 'Herd 1', archived: false },
      { id: H2, operationId: OP, name: 'Herd 2', archived: false },
    ]);
    tables = addRows(tables, 'animals', [
      { id: M, operationId: OP, name: 'Mover', classId: uid(3, 1), sex: 'female', active: true, isBulk: false },
    ]);
    tables = addRows(tables, 'animal_group_memberships', [
      { id: uid(5, 71), operationId: OP, groupId: H1, animalId: M, dateJoined: '2026-06-01', dateLeft: '2026-06-06' },
      { id: uid(5, 72), operationId: OP, groupId: H2, animalId: M, dateJoined: '2026-06-06', dateLeft: null },
    ]);
    const { db } = makeFakeDb({ opId: fx.OP, tables });
    const win = { window_start: '2026-06-01', window_end: '2026-06-10', as_of: '2026-06-15' };

    const g1 = await CALL(db, 'group_metrics', { scope: 'group', group_id: H1, ...win });
    const g2 = await CALL(db, 'group_metrics', { scope: 'group', group_id: H2, ...win });
    const an = await CALL(db, 'group_metrics', { scope: 'animal', animal_id: M, ...win });
    expect(g1.envelope.result.items[0].animal_days).toBe(5);
    expect(g2.envelope.result.items[0].animal_days).toBe(5);
    expect(an.envelope.result.items[0].animal_days).toBe(10);
    expect(g1.envelope.result.items[0].animal_days + g2.envelope.result.items[0].animal_days)
      .toBe(an.envelope.result.items[0].animal_days);
  });

  it('B4: REP-1 exposure_intervals carry real exposureStart, exposureEnd and bullId', async () => {
    const fx = buildFixture();
    const { db } = makeFakeDb({ opId: fx.OP, tables: fx.tables });
    const out = await CALL(db, 'group_metrics', { scope: 'group', group_id: fx.GRP1, as_of: fx.asOf });
    expect(out.isError).toBe(false);
    const intervals = withZone('America/New_York', () => deriveBullExposureIntervals({
      animals: fx.app.animals,
      animalClasses: fx.app.animal_classes,
      memberships: fx.app.animal_group_memberships,
      eventGroupWindows: fx.app.event_group_windows,
    }));
    const real = includedIntervalsForFemale(intervals, fx.COW1);
    expect(real.length).toBeGreaterThan(0);
    expect(real[0].exposureStart).toBeTruthy();
    expect(real[0].bullId).toBe(fx.BULL1);
    const cow = out.envelope.result.items[0].reproduction.females.find((f) => f.animal_id === fx.COW1);
    expect(cow.exposure_intervals).toHaveLength(real.length);
    cow.exposure_intervals.forEach((iv, i) => {
      expect(iv.start).toBe(real[i].exposureStart);
      expect(iv.end).toBe(real[i].exposureEnd ?? null);
      expect(iv.male_id).toBe(real[i].bullId);
      expect(iv.start).not.toBeNull();
      expect(iv.male_id).not.toBeNull();
    });
  });

  it('B5: unnamed tagged animal returns its tagNum, not null', async () => {
    const fx = buildFixture();
    const A = uid(5, 31 + 100);
    const tables = addRows(fx.tables, 'animals', [
      { id: A, operationId: OP, name: null, tagNum: 'T-101', classId: uid(3, 1), sex: 'female', active: true, isBulk: false },
    ]);
    expect(appRows(tables, 'animals').find((a) => a.id === A).tagNum).toBe('T-101');
    const { db } = makeFakeDb({ opId: fx.OP, tables });
    const out = await CALL(db, 'group_metrics', { scope: 'animal', animal_id: A, as_of: fx.asOf });
    expect(out.isError).toBe(false);
    expect(out.envelope.result.items[0].name).toBe('T-101');
  });

  it('B6: pool carry/removal cost 0 (not missing); legacy removal subtracts', async () => {
    const fx = buildFixture();
    const EV_POOL = uid(6, 11);
    const EV_REM = uid(6, 12);
    let tables = addRows(fx.tables, 'events', [
      { id: EV_POOL, operationId: OP, farmId: fx.FARM, dateIn: fx.dateOpen, dateOut: fx.dateClose },
      { id: EV_REM, operationId: OP, farmId: fx.FARM, dateIn: fx.dateOpen, dateOut: fx.dateClose },
    ]);
    tables = addRows(tables, 'event_feed_entries', [
      {
        id: uid(7, 41), operationId: OP, eventId: EV_POOL, batchId: null, locationId: fx.LOC1,
        date: fx.dateOpen, quantity: 2, kind: 'pool_carry', entryType: 'delivery', feedTypeId: uid(7, 1),
        transferId: uid(7, 51), unitSnapshot: 'round_bale', weightPerUnitKgSnapshot: 400, dmPctSnapshot: 85,
      },
      {
        id: uid(7, 42), operationId: OP, eventId: EV_POOL, batchId: null, locationId: fx.LOC1,
        date: fx.dateClose, quantity: 1, kind: 'pool_removal', entryType: 'removal', feedTypeId: uid(7, 1),
        transferId: uid(7, 52), unitSnapshot: 'round_bale', weightPerUnitKgSnapshot: 400, dmPctSnapshot: 85,
        destinationType: 'batch', returnBatchId: fx.BATCH1, returnStorageLocationId: fx.LOC1,
      },
      { id: uid(7, 43), operationId: OP, eventId: EV_REM, batchId: fx.BATCH1, locationId: fx.LOC1, date: fx.dateOpen, quantity: 4, entryType: 'delivery' },
      {
        id: uid(7, 44), operationId: OP, eventId: EV_REM, batchId: fx.BATCH1, locationId: fx.LOC1,
        date: fx.dateClose, quantity: 1, entryType: 'removal', destinationType: 'batch',
      },
    ]);
    const poolRows = appRows(tables, 'event_feed_entries').filter((e) => e.eventId === EV_POOL);
    expect(poolRows.map((e) => e.kind).sort()).toEqual(['pool_carry', 'pool_removal']);
    const remRows = appRows(tables, 'event_feed_entries').filter((e) => e.eventId === EV_REM);
    expect(remRows.map((e) => e.entryType).sort()).toEqual(['delivery', 'removal']);
    const { db } = makeFakeDb({ opId: fx.OP, tables });

    const pool = await CALL(db, 'farm_costs', { section: 'feed', event_id: EV_POOL, window_start: fx.dateOpen, window_end: fx.dateClose, as_of: fx.asOf });
    expect(pool.isError, JSON.stringify(pool.envelope)).toBe(false);
    const prow = pool.envelope.result.items[0];
    expect(prow.cost_usd).toBe(0);
    expect(prow.missing_cost_entries).toBe(0);
    expect(prow.partial).toBe(false);
    expect(pool.envelope.result.unknown).not.toContain('feed-batch-cost-missing');

    const rem = await CALL(db, 'farm_costs', { section: 'feed', event_id: EV_REM, window_start: fx.dateOpen, window_end: fx.dateClose, as_of: fx.asOf });
    expect(rem.isError).toBe(false);
    expect(rem.envelope.result.items[0].cost_usd).toBe(195);
  });
});
