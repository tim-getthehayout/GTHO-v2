import { localInstantMs } from '../../calcs/primitives/time.js';
/** DOM/store-free grazing evidence shared by the map popup and server reads. */
export function lastClosedGraze(locationId, sourceWindows, { tz } = {}) {
  const windows = (sourceWindows || []).filter((w) => w.locationId === locationId && w.dateClosed);
  if (!windows.length) return null;
  // Latest close instant in the farm zone; a missing close time is
  // DEFAULT_UNTIMED_TIME (noon), the shared time standard. tz is explicit on
  // the connector's async port path (never the module default).
  const at = (w) => localInstantMs(w.dateClosed, w.timeClosed, { tz });
  windows.sort((a, b) => at(b) - at(a));
  return windows[0];
}
