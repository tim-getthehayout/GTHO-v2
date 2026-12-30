/**
 * @file NPK-T — Trampled forage NPK credit for one paddock over a date window.
 * Wraps the pure primitive npk.trampleCredit and clips the window end to today.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import { trampleCredit } from './primitives/trample-credit.js';

export function computeTrampleNpk({
  locationId,
  location = null,
  locations = [],
  windowStart,
  windowEnd,
  today = getLocalTodayStr(),
  paddockWindows = [],
  observations = [],
  forageTypes = [],
  eventIds = null,
} = {}) {
  const end = windowEnd && today && windowEnd > today ? today : (windowEnd || today);
  return trampleCredit(locationId || location?.id, {
    location,
    locations,
    windowStart,
    windowEnd: end,
    paddockWindows,
    observations,
    forageTypes,
    eventIds,
  });
}

registerCalc({
  name: 'NPK-T',
  primitives: ['npk.trampleCredit', 'time.calendar'],
  title: 'Trampled forage NPK',
  category: 'npk',
  description: 'Elemental N, P, and K returned to the soil from trampled standing pasture on closed grazing paddock windows with a recorded close-out Trampled (%). Does not change pasture DM eaten.',
  formula: 'Per closed grazing paddock window (not confinement, not no_pasture) with date_closed in [windowStart, min(windowEnd, today)] and close trample_pct > 0: standingDm = own pre-graze height × effectiveArea × (cover ?? 80)% × forage density; trampledDm = standingDm × trample_pct ÷ 100; N/P/K = trampledDm × (% ÷ 100) using forage_type n/p/k_per_tonne_dm ÷ 10 per nutrient, falling back to HAY_NPK_DEFAULTS by forage-type name (else mixed). Missing own pre-graze, density, or area adds 0 and is reported as skipped.',
  source: 'GTHO rule',
  ruling: 'Tim card t2823s11154 (all A); TRAMPLE_PERCENT_CLOSEOUT_SCOPE_2026-12-29.md §3, §7',
  specRef: 'V2_CALCULATION_SPEC.md §4.1',
  screens: ['Locations', 'Map', 'Reports'],
  connector: { tools: ['paddock_imported_fertility', 'paddock_nutrient_deposition'] },
  inputs: [
    { name: 'locationId', type: 'string', unit: 'location id' },
    { name: 'location', type: 'object', unit: 'location with areaHectares and forageTypeId' },
    { name: 'windowStart', type: 'date', unit: 'YYYY-MM-DD' },
    { name: 'windowEnd', type: 'date', unit: 'YYYY-MM-DD' },
    { name: 'today', type: 'date', unit: 'YYYY-MM-DD' },
    { name: 'paddockWindows', type: 'object[]', unit: 'event_paddock_windows' },
    { name: 'observations', type: 'object[]', unit: 'paddock_observations' },
    { name: 'forageTypes', type: 'object[]', unit: 'forage_types' },
  ],
  output: { type: 'object', unit: 'kg N/P/K + skipped counts' },
  example: {
    inputs: {
      locationId: 'north',
      location: { id: 'north', type: 'land', areaHectares: 4, forageTypeId: 'ft1' },
      windowStart: '2026-05-01',
      windowEnd: '2026-05-31',
      today: '2026-05-31',
      paddockWindows: [{ id: 'pw1', locationId: 'north', dateClosed: '2026-05-05', areaPct: 100, noPasture: false }],
      observations: [
        { sourceId: 'pw1', type: 'open', source: 'event', observedAt: '2026-05-01T08:00:00Z', forageHeightCm: 20, forageCoverPct: 80 },
        { sourceId: 'pw1', type: 'close', source: 'event', observedAt: '2026-05-05T16:00:00Z', tramplePct: 33 },
      ],
      forageTypes: [{ id: 'ft1', name: 'Tall Fescue', dmKgPerCmPerHa: 150 }],
    },
    output: { nKg: 66.528, pKg: 12.0384, kKg: 62.7264, counted: 1, skipped: 0 },
  },
  fn: computeTrampleNpk,
});
