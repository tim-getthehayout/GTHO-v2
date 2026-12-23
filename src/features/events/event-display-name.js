/** Paddock-name label for an event. Never an id. No store import (store calls this). */
import { t } from '../../i18n/i18n.js';

/**
 * Live windows first, then open date and time. Names are deduped.
 * @param {string} eventId
 * @param {object[]} paddockWindows
 * @param {(locationId: string) => string|null|undefined} locationName
 */
export function eventDisplayNameFrom(eventId, paddockWindows, locationName) {
  const lookup = typeof locationName === 'function' ? locationName : () => null;
  const windows = (paddockWindows || [])
    .filter((w) => w.eventId === eventId)
    .sort((a, b) => {
      const aOpen = a.dateClosed ? 1 : 0;
      const bOpen = b.dateClosed ? 1 : 0;
      if (aOpen !== bOpen) return aOpen - bOpen;
      return (a.dateOpened || '').localeCompare(b.dateOpened || '')
        || (a.timeOpened || '').localeCompare(b.timeOpened || '');
    });
  const seen = new Set();
  const names = [];
  for (const w of windows) {
    const name = lookup(w.locationId);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  if (names.length) return names.join(', ');
  return t('event.unnamedEvent');
}
