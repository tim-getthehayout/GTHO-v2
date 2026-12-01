/** @file #533 MAP-2 fixtures: plain-object store rows, a 10-head herd and a hay feed type. */

export const TODAY = '2026-11-24';
export const WINDOW = { windowStart: '2026-10-01', windowEnd: '2027-09-30' };
/** 10 head × 453.6 kg × 2.5% DMI. */
export const DAY_KG = 10 * 453.6 * 0.025;
export const BALE_DM_KG = 500 * 0.85;

export const cls = { id: 'ac1', species: 'beef_cattle', dmiPct: 2.5, excretionNRate: 0.145, excretionPRate: 0.041, excretionKRate: 0.136 };
export const animals = Array.from({ length: 10 }, (_, i) => ({ id: `a${i}`, classId: 'ac1', archived: false, status: 'active' }));
export const hayType = { id: 'hay', unit: 'bale', nPct: 1.5, pPct: 0.2, kPct: 1.0, dmPct: 85 };

export const loc = (id, over = {}) => ({ id, name: id, type: 'land', landUse: 'pasture', areaHectares: 4, ...over });
export const event = (id, dateOut = null) => ({ id, dateOut });
/** A paddock window; flagged (100% stored feed) unless `noPasture: false`. */
export const pw = (id, eventId, locationId, dateOpened, dateClosed = null, over = {}) => ({
  id, eventId, locationId, dateOpened, dateClosed, areaPct: 100, noPasture: true, ...over,
});
export const gw = (id, eventId, dateJoined, dateLeft = null) => ({
  id, eventId, groupId: 'g1', animalClassId: 'ac1', dateJoined, dateLeft, headCount: 10, avgWeightKg: 453.6,
});
/** `quantity` bales fed on `date` at 08:00. */
export const bales = (eventId, locationId, date, quantity = 2, over = {}) => ({
  id: `fe-${eventId}-${locationId}-${date}`, eventId, locationId, date, time: '08:00', quantity,
  weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85, kind: 'inventory_feeding', feedTypeId: 'hay', ...over,
});
/** A feed check at the start of `date` with `remaining` bales left. */
export const check = (eventId, locationId, date, remaining, { close = false } = {}) => ({
  feedChecks: [{ id: `fc-${eventId}-${date}`, eventId, date, time: '00:00', isCloseReading: close }],
  feedCheckItems: [{
    id: `fci-${eventId}-${date}`, feedCheckId: `fc-${eventId}-${date}`, locationId, feedTypeId: 'hay',
    remainingQuantity: remaining, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85,
  }],
});

/**
 * Build a ctx for `computeLocationMetrics` / `computeBaleGrazed`.
 * @param {object} p `{ locations, events, paddockWindows, groupWindows, feedEntries, checks: [check(...)], today, ... }`
 */
export function ctxOf({
  locations = [], events = [], paddockWindows = [], groupWindows = [], feedEntries = [], checks = [], today = TODAY,
  windowStart = WINDOW.windowStart, windowEnd = WINDOW.windowEnd,
} = {}) {
  return {
    windowStart,
    windowEnd,
    today,
    events,
    paddockWindows,
    groupWindows,
    memberships: animals.map(a => ({ id: `m${a.id}`, animalId: a.id, groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null })),
    animals: [...animals],
    animalClasses: [cls],
    animalWeightRecords: animals.map(a => ({ animalId: a.id, weightKg: 453.6, recordedAt: '2026-09-01' })),
    locations,
    observations: [],
    feedEntries,
    feedChecks: checks.flatMap(c => c.feedChecks),
    feedCheckItems: checks.flatMap(c => c.feedCheckItems),
    batches: [],
    feedTypes: feedEntries.length ? [hayType] : [],
    batchNutritionalProfiles: [],
  };
}

/** The closed bale-grazing event used by most tests: L1 flagged Oct 1–10 (closes Oct 11), 2 bales out, 1 left at close. */
export function closedBaleEvent({ locationId = 'L1', eventId = 'ev1', left = 1 } = {}) {
  return {
    events: [event(eventId, '2026-10-11')],
    paddockWindows: [pw(`pw-${eventId}`, eventId, locationId, '2026-10-01', '2026-10-11')],
    groupWindows: [gw(`gw-${eventId}`, eventId, '2026-10-01', '2026-10-11')],
    feedEntries: [bales(eventId, locationId, '2026-10-01')],
    checks: [check(eventId, locationId, '2026-10-11', left, { close: true })],
  };
}

/**
 * Two flagged events overlapping on L1: ev1 (group g1) Oct 1–10, ev2 (group g2) Oct 6–15, so Oct 6–10 has two
 * contributors. ev1 always has 2 bales out and 1 left (425 kg DM); `ev2Feed` is ev2's feed entries and ev2 closes
 * with 1 bale left. Known: ev2 also fed 2 bales (425 kg DM). Unknown: ev2's bale weight / DM are missing.
 */
export function overlapCtx({ unknown = false, locations = [loc('L1')] } = {}) {
  const ev2Feed = [bales('ev2', 'L1', '2026-10-06', 2, unknown ? { weightPerUnitKgSnapshot: null, dmPctSnapshot: null } : {})];
  const c = ctxOf({
    locations,
    events: [event('ev1', '2026-10-11'), event('ev2', '2026-10-16')],
    paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11'), pw('p2', 'ev2', 'L1', '2026-10-06', '2026-10-16')],
    groupWindows: [gw('w1', 'ev1', '2026-10-01', '2026-10-11'), { ...gw('w2', 'ev2', '2026-10-06', '2026-10-16'), groupId: 'g2' }],
    feedEntries: [bales('ev1', 'L1', '2026-10-01'), ...ev2Feed],
    checks: [check('ev1', 'L1', '2026-10-11', 1, { close: true }), check('ev2', 'L1', '2026-10-16', 1, { close: true })],
  });
  for (let i = 0; i < 10; i++) {
    c.animals.push({ id: `b${i}`, classId: 'ac1', archived: false, status: 'active' });
    c.memberships.push({ id: `mb${i}`, animalId: `b${i}`, groupId: 'g2', dateJoined: '2026-01-01', dateLeft: null });
    c.animalWeightRecords.push({ animalId: `b${i}`, weightKg: 453.6, recordedAt: '2026-09-01' });
  }
  return c;
}
