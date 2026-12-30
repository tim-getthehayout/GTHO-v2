/**
 * @file The calc primitive ids. A registered calc lists the ids it is built on
 * (registerCalc primitives field); calcMetadata, the Calculations screen
 * ("Built on") and the connector calc_catalog read return them. Check 7 in
 * tests/unit/calc-catalog-sync.test.js keeps the lists honest per file.
 * module is the file under src/calcs/primitives/ that implements the id.
 */
export const PRIMITIVES = Object.freeze([
  { id: 'time.presence', module: 'time.js', label: 'Presence time between start and stop' },
  { id: 'time.dayFractions', module: 'time.js', label: 'Share of each local day' },
  { id: 'time.calendar', module: 'time.js', label: 'Farm-zone calendar dates' },
  { id: 'windows.span', module: 'windows.js', label: 'Event and window spans' },
  { id: 'windows.activeOnDay', module: 'windows.js', label: 'Window active on a day' },
  { id: 'windows.dedupe', module: 'windows.js', label: 'One window per group per day' },
  { id: 'windows.groupPresence', module: 'windows.js', label: 'Group presence on a day' },
  { id: 'animal.headWeight', module: 'animal-days.js', label: 'Head and live weight' },
  { id: 'animal.bwDays', module: 'animal-days.js', label: 'Group slices per event-day' },
  { id: 'animal.au', module: 'animal-days.js', label: 'Animal units' },
  { id: 'area.effectiveHa', module: 'area-share.js', label: 'Effective paddock area' },
  { id: 'area.share', module: 'area-share.js', label: 'Strip share' },
  { id: 'feed.dmKg', module: 'feed-dm.js', label: 'Stored-feed dry matter' },
  { id: 'feed.npkPct', module: 'nutrient-pct.js', label: 'Feed N/P/K percents' },
  { id: 'rates.excretion', module: 'rates.js', label: 'Excretion rates per group-day' },
  { id: 'rates.dmiPct', module: 'rates.js', label: 'Class DMI %' },
  { id: 'npk.deposition', module: 'npk-deposition.js', label: 'NPK deposition' },
  { id: 'npk.storedShare', module: 'stored-share.js', label: 'Stored-feed share of a day' },
  { id: 'npk.residualCredit', module: 'hay-credit.js', label: 'Leftover-hay NPK credit' },
  { id: 'npk.trampleCredit', module: 'trample-credit.js', label: 'Trampled-forage NPK credit' },
  { id: 'prices.npk', module: 'prices.js', label: 'NPK price row and value' },
]);

/** Every primitive id. */
export const PRIMITIVE_IDS = Object.freeze(PRIMITIVES.map(p => p.id));

/** The ids a primitive module implements (by file name, e.g. 'feed-dm.js'). */
export function primitiveIdsOfModule(file) {
  return PRIMITIVES.filter(p => p.module === file).map(p => p.id);
}
