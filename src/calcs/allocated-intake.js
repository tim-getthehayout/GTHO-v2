/**
 * @file Pasture DM eaten and stored DM fed over a window, from the one event-wide
 * F1 allocation the Locations paddock rows use. Extracted from herd-intake so
 * Reports → DMI by group and the herd_intake group scope stay the same function.
 * Pure: no store, no preferences, no browser units.
 */
import { eventAllocationForMetrics, eventDayDemandRows } from '../features/events/rotation-calendar/location-metrics.js';

/** One locations map per locations-array identity. baseAllocKey includes that map. */
const locationsByIdByLocations = new WeakMap();

function locationsByIdFor(locations) {
  if (locations == null || typeof locations !== 'object') return new Map([]);
  const cached = locationsByIdByLocations.get(locations);
  if (cached) return cached;
  const map = new Map(locations.map((l) => [l.id, l]));
  locationsByIdByLocations.set(locations, map);
  return map;
}

/**
 * Event / group pasture DM eaten and stored DM fed over [windowStart, countedThrough].
 * A day counts when the event's paddock share pool is non-empty and the day has
 * need or hay. An unknown-hay day (not an open event's pending check) adds nothing
 * and marks the figure partial. A group takes its share of each event day by its
 * share of that day's event demand. Historical winter rows (045) are not an input.
 * @param {{ events: object[], metricCtx: object, windowStart: string, countedThrough: string, groupId?: string|null }} args
 */
export function allocatedIntake({ events, metricCtx, windowStart, countedThrough, groupId = null }) {
  const locationsById = locationsByIdFor(metricCtx.locations);
  const allocCtx = { ...metricCtx, locationsById, linkEvents: metricCtx.events };
  const through = countedThrough;
  let pasture = 0;
  let stored = 0;
  let counted = 0;
  let unknownDays = 0;
  let pendingDays = 0;
  for (const ev of events) {
    if (groupId && !(metricCtx.groupWindows || []).some((gw) => gw.eventId === ev.id && gw.groupId === groupId)) continue;
    const alloc = eventAllocationForMetrics(ev, allocCtx);
    if (!alloc?.dates?.length) continue;
    const rowsOn = groupId ? (() => {
      const cache = new Map();
      return (date) => {
        if (!cache.has(date)) cache.set(date, eventDayDemandRows(ev.id, date, { ...allocCtx, event: ev }));
        return cache.get(date);
      };
    })() : null;
    for (const date of alloc.dates) {
      if (date < windowStart || date > through) continue;
      const day = alloc.byDate.get(date);
      if (!day) continue;
      const sharePool = day.noPastureOnly ? (day.flagged || []) : day.grazing;
      if (!sharePool.length) continue;
      if (!(day.need > 0) && !(day.hay > 0)) continue;
      let share = 1;
      if (groupId) {
        const rows = rowsOn(date);
        let total = 0;
        let mine = 0;
        for (const row of rows) {
          total += row.need;
          if (row.groupWindow?.groupId === groupId) mine += row.need;
        }
        share = total > 0 ? mine / total : 0;
        if (!(share > 0)) continue;
      }
      if (day.kind === 'unknown' && !(day.pendingCheck && !ev.dateOut)) {
        unknownDays += 1;
        continue;
      }
      if (day.kind === 'unknown') pendingDays += 1;
      pasture += (day.noPastureOnly ? 0 : day.pasture) * share;
      stored += day.hay * share;
      counted += 1;
    }
  }
  const known = counted > 0 || unknownDays === 0;
  return {
    pastureKg: known ? pasture : null,
    storedKg: known ? stored : null,
    known,
    partial: counted > 0 && unknownDays > 0,
    hayUnknown: unknownDays > 0,
    feedCheckNeeded: pendingDays > 0,
    countedDays: counted,
  };
}
