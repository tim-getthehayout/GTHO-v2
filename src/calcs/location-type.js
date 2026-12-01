/** @file Classify locations by `location.type` (OI-0209). */

export function isConfinementLocation(loc) {
  return loc?.type === 'confinement';
}

/**
 * Open paddock windows on `date` for an event (inclusive open, exclusive close).
 */
export function openPaddockWindowsOnDate(paddockWindows = [], { eventId, date } = {}) {
  return (paddockWindows || []).filter((pw) => {
    if (eventId && pw.eventId !== eventId) return false;
    return (pw.dateOpened || '9999-12-31') <= date
      && (!pw.dateClosed || pw.dateClosed > date);
  });
}

const addDaysIso = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * #533 MAP-2: the distinct farm-local days in [windowStart, min(windowEnd, today)] on which `locationId`
 * has at least one open 100% stored feed (`no_pasture`) window. Same open rule as
 * `openPaddockWindowsOnDate` (open inclusive, close exclusive; a window opened and closed the same
 * day adds none; no `dateOpened` is never open). Two flagged windows open the same day count once.
 * @returns {Set<string>} YYYY-MM-DD days
 */
export function baleGrazedDays(paddockWindows = [], locationId, { windowStart, windowEnd, today } = {}) {
  const days = new Set();
  if (!locationId || !windowStart || !windowEnd) return days;
  const last = today && today < windowEnd ? today : windowEnd;
  for (const pw of paddockWindows || []) {
    if (pw.locationId !== locationId || !pw.noPasture || !pw.dateOpened) continue;
    const from = pw.dateOpened > windowStart ? pw.dateOpened : windowStart;
    // Close is exclusive: the last open day is the day before `dateClosed`.
    const lastOpen = pw.dateClosed ? addDaysIso(pw.dateClosed, -1) : last;
    const to = lastOpen < last ? lastOpen : last;
    for (let d = from; d <= to; d = addDaysIso(d, 1)) days.add(d);
  }
  return days;
}

function locFrom(locations, locationId) {
  if (!locations) return null;
  if (typeof locations.get === 'function') return locations.get(locationId);
  if (Array.isArray(locations)) return locations.find((l) => l.id === locationId) || null;
  return locations[locationId] || null;
}

/** True when every open window on `date` is a confinement location. */
export function isPureConfinementOnDate({ paddockWindows, locations, eventId, date } = {}) {
  const open = openPaddockWindowsOnDate(paddockWindows, { eventId, date });
  if (!open.length) return false;
  return open.every((pw) => isConfinementLocation(locFrom(locations, pw.locationId)));
}

export function hasInvalidFeedConversion(feedEntries = [], feedCheckItems = [], batches = {}) {
  function invalidBatch(batchId) {
    const b = batches?.[batchId];
    const weight = Number(b?.weightPerUnitKg);
    const dm = Number(b?.dmPct);
    return !b || !Number.isFinite(weight) || weight <= 0 || !Number.isFinite(dm) || dm <= 0;
  }
  for (const entry of feedEntries || []) {
    if (entry?.batchId && invalidBatch(entry.batchId)) return true;
  }
  for (const item of feedCheckItems || []) {
    if (item?.batchId && invalidBatch(item.batchId)) return true;
  }
  return false;
}
