/** @file #655 (OI-0295) J3-3 regression fixture, rows trimmed to event 68bc35e1
 * (Design brief session_briefs/FEED_BARS_MEASURED_CONSUMPTION_2026-12-06.md §2).
 * 50 head, one no_pasture window on J3 - 3 opened Dec 1 10:30; 16 bales Dec 1
 * 10:45 and 1 bale Dec 4 3:00 PM; checks Dec 3 3:52 PM = 8.1 bales left and
 * Dec 4 2:19 PM = 4.64 left. One bale = 272.16 kg x 90% = 244.94 kg DM (540 lb).
 * Calculated need (DMI-8 dailyDemand) = 494 kg = 1,089 lb DM/day.
 */
export const J33_EVT = 'evt-j33-655';
export const J33_LOC = 'loc-j33-655';
export const J33_LB = 2.20462262185;

const snap = {
  kind: 'inventory_feeding',
  feedTypeId: 'hay-j33',
  unitSnapshot: 'bale',
  weightPerUnitKgSnapshot: 272.16,
  dmPctSnapshot: 90,
};

/** DMI-8 input for `date`. `overrides` replaces any key (e.g. feedChecks, paddockWindows). */
export function j33Ctx(date, overrides = {}) {
  return {
    event: { id: J33_EVT, dateIn: '2026-12-01', timeIn: '10:30', dateOut: null, sourceEventId: null },
    date,
    groupWindows: [{
      id: 'gw-j33', eventId: J33_EVT, groupId: 'grp-j33', headCount: 50, avgWeightKg: 395.2,
      animalClassId: null, dateJoined: '2026-12-01', dateLeft: null,
    }],
    memberships: null, animals: [], animalWeightRecords: [],
    feedEntries: [
      { id: 'fe-j33-1', eventId: J33_EVT, locationId: J33_LOC, date: '2026-12-01', time: '10:45', quantity: 16, entryType: 'delivery', ...snap },
      { id: 'fe-j33-2', eventId: J33_EVT, locationId: J33_LOC, date: '2026-12-04', time: '15:00', quantity: 1, entryType: 'delivery', ...snap },
    ],
    feedChecks: [
      { id: 'fc-j33-1', eventId: J33_EVT, date: '2026-12-03', time: '15:52' },
      { id: 'fc-j33-2', eventId: J33_EVT, date: '2026-12-04', time: '14:19' },
    ],
    feedCheckItems: [
      { id: 'fci-j33-1', feedCheckId: 'fc-j33-1', locationId: J33_LOC, batchId: null, remainingQuantity: 8.1, ...snap },
      { id: 'fci-j33-2', feedCheckId: 'fc-j33-2', locationId: J33_LOC, batchId: null, remainingQuantity: 4.64, ...snap },
    ],
    batches: {},
    paddockWindows: [{
      id: 'pw-j33', eventId: J33_EVT, locationId: J33_LOC,
      dateOpened: '2026-12-01', dateClosed: null, areaPct: 100, noPasture: true,
    }],
    observations: [],
    forageTypes: { [J33_LOC]: { dmKgPerCmPerHa: 110, minResidualHeightCm: 5, utilizationPct: 100 } },
    locations: { [J33_LOC]: { type: 'land', areaHa: 4, areaHectares: 4 } },
    animalClasses: {},
    ...overrides,
  };
}
