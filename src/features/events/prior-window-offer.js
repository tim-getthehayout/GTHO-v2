/** @file Group overlap prevention (a): when the move or place wizard starts a
 * group somewhere new while that group still has a stay in another event that
 * runs past the new start, offer (default on) to end that stay at the new start.
 * Brief session_briefs/GROUP_OVERLAP_PREVENTION_2026-12-10.md §3.1. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getById, add, update, closeGroupWindow, closePaddockWindow, beginBatch, endBatch } from '../../data/store.js';
import { windowBoundaryIso } from '../../calcs/primitives/observation-timestamp.js';
import { syncWindowObservations } from './observation-sync.js';
import * as GroupWindowEntity from '../../entities/event-group-window.js';
import * as PaddockWindowEntity from '../../entities/event-paddock-window.js';
import * as EventEntity from '../../entities/event.js';
import * as FeedCheckEntity from '../../entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../entities/event-feed-check-item.js';
import { compareWindowInstants } from '../../utils/date-utils.js';
import { formatShortDate } from '../../utils/date-format.js';
import { classifyPaddockWindowsForClose } from '../../calcs/window-close-rules.js';
import { getLiveRemainingForMove } from '../../calcs/feed-state.js';
import { poolWritesEnabled, liveFeedPools, writePoolCheck } from '../feed/pool-ledger.js';
import { poolDisplayMode } from '../../calcs/feed-pools.js';
import { eventDisplayName } from './window-integrity.js';
import { createObservation } from './index.js';
import { isConfinementLocation } from './confinement-forage-ui.js';
import { isNoPasturePw } from './no-pasture.js';

/**
 * Prior stays to offer to end: windows of these groups in another event that
 * joined strictly before the new start and are still open (and their event is
 * still open at the start) or leave strictly after it. Date and time compare as
 * compareWindowInstants (untimed on one date = same instant), so same-day
 * untimed pairs, same-start pairs, an exact-touch handoff and a backdated start
 * get no offer. Windows whose event is gone (deleted) or flagged archived are
 * skipped. (Events carry no archive column today; the flag check is defensive.)
 */
export function findPriorWindowsToEnd({ groupIds = [], startDate, startTime = null, excludeEventIds = [], windows = null } = {}) {
  if (!startDate) return [];
  const ids = new Set(groupIds.filter(Boolean));
  const excluded = new Set(excludeEventIds.filter(Boolean));
  const out = [];
  for (const gw of windows || getAll('eventGroupWindows')) {
    if (!ids.has(gw.groupId) || excluded.has(gw.eventId)) continue;
    const event = getById('events', gw.eventId);
    if (!event || event.archived || event.archivedAt || event.deletedAt) continue;
    if (!gw.dateJoined || compareWindowInstants(gw.dateJoined, gw.timeJoined, startDate, startTime) >= 0) continue;
    if (gw.dateLeft) {
      if (compareWindowInstants(gw.dateLeft, gw.timeLeft, startDate, startTime) <= 0) continue;
    } else if (event.dateOut && compareWindowInstants(event.dateOut, event.timeOut, startDate, startTime) <= 0) {
      continue;
    }
    out.push(gw);
  }
  return out.sort((a, b) => (a.dateJoined || '').localeCompare(b.dateJoined || '') || String(a.id).localeCompare(String(b.id)));
}

/** The offer line for one prior stay (group, other event's paddocks, its start date). */
export function priorWindowOfferText(gw) {
  return t('event.priorWindowOffer', {
    group: getById('groups', gw.groupId)?.name || t('event.unnamedGroup'),
    location: eventDisplayName(gw.eventId),
    date: formatShortDate(gw.dateJoined),
  });
}

/**
 * Fill the offer container: one ticked checkbox per prior stay. declined is
 * the set of window ids the farmer unticked (kept across re-renders).
 */
export function renderPriorWindowOffers(container, priors, declined, onChange, testIdPrefix = 'prior-window-offer') {
  clear(container);
  container.hidden = !priors.length;
  for (const gw of priors) {
    const box = el('input', { type: 'checkbox', 'data-testid': testIdPrefix + '-' + gw.id });
    box.checked = !declined.has(gw.id);
    box.addEventListener('change', () => {
      if (box.checked) declined.delete(gw.id);
      else declined.add(gw.id);
      onChange?.();
    });
    container.appendChild(el('label', {
      className: 'form-hint prior-window-offer',
      style: { display: 'flex', gap: 'var(--space-2)', alignItems: 'flex-start', marginTop: 'var(--space-2)' },
    }, [box, el('span', {}, [priorWindowOfferText(gw)])]));
  }
}

/** Group ids whose offer is ticked (their OI-0233 (c) warning is hidden). */
export function acceptedOfferGroupIds(priors, declined) {
  // A group's two-places warning hides only when every one of its prior stays is ticked.
  const groups = new Set(priors.map(gw => gw.groupId));
  for (const gw of priors) if (declined.has(gw.id)) groups.delete(gw.groupId);
  return groups;
}

function writeCloseReading(eventId, operationId, date, time) {
  const feedEntries = getAll('eventFeedEntries').filter(e => e.eventId === eventId);
  if (!feedEntries.length) return;
  if (poolWritesEnabled()) {
    const readings = [...liveFeedPools(eventId, date, time)].map(([, pool]) => ({
      feedTypeId: pool.feedTypeId, locationId: pool.locationId, unit: poolDisplayMode(pool).unit, remainingQuantity: pool.q ?? NaN,
    }));
    if (readings.length) writePoolCheck({ operationId, eventId, date, time, readings, isCloseReading: true });
    return;
  }
  const check = FeedCheckEntity.create({ operationId, eventId, date, time, isCloseReading: true });
  add('eventFeedChecks', check, FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
  const live = getLiveRemainingForMove(eventId);
  const seen = new Set();
  for (const entry of feedEntries) {
    const key = entry.batchId + '|' + entry.locationId;
    if (seen.has(key)) continue;
    seen.add(key);
    const item = FeedCheckItemEntity.create({
      operationId, feedCheckId: check.id, batchId: entry.batchId, locationId: entry.locationId, remainingQuantity: live[key] ?? 0,
    });
    add('eventFeedCheckItems', item, FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
  }
}

/**
 * The event's close reading follows the close, as the Dec 10 data fix did: an
 * existing close reading dated after the new start (the old close) is re-dated
 * to the start with its values kept; a new one is written only when the event
 * has none. Same check rows on the feed-pool and the older feed-check paths.
 */
function moveOrWriteCloseReading(eventId, operationId, date, time) {
  const existing = getAll('eventFeedChecks').filter(c => c.eventId === eventId && c.isCloseReading
    && compareWindowInstants(c.date, c.time, date, time) > 0);
  if (!existing.length) {
    const hasReading = getAll('eventFeedChecks').some(c => c.eventId === eventId && c.isCloseReading);
    if (!hasReading) writeCloseReading(eventId, operationId, date, time);
    return;
  }
  for (const check of existing) {
    update('eventFeedChecks', check.id, { date, time }, FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
  }
}

/**
 * End the accepted prior stays at the new start. Call inside the wizard's
 * beginBatch / endBatch. An open window closes with live head and weight (no
 * toast); a window that already leaves later is trimmed to the start. When the
 * event has no group left past the start (OI-0066 last-group rule), it closes at
 * the start too (an open event), or is trimmed back to the start (an event that
 * was closed later): the close reading (#453; the live remaining, as a move close
 * writes when no feed is moved), its paddock windows open past the start (an open
 * one closes with a close observation, a later close is clamped) and the event's
 * date out and time out. If other groups remain in the event it is left alone.
 * @returns {string[]} ids of the group windows written
 */
export function applyPriorWindowEnds(priors, date, time, { operationId } = {}) {
  const written = [];
  const touchedEvents = new Set();
  for (const gw of priors || []) {
    const current = getById('eventGroupWindows', gw.id) || gw;
    if (!current.dateLeft) {
      closeGroupWindow(current.groupId, current.eventId, date, time, { windowId: current.id, toast: false });
    } else {
      update('eventGroupWindows', current.id, { dateLeft: date, timeLeft: time },
        GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    }
    written.push(current.id);
    touchedEvents.add(current.eventId);
  }
  for (const eventId of touchedEvents) {
    const event = getById('events', eventId);
    if (!event) continue;
    // An event already closed at or before the start is left alone; one closed
    // later (a trimmed stay was its last group) is trimmed back to the start.
    if (event.dateOut && compareWindowInstants(event.dateOut, event.timeOut, date, time) <= 0) continue;
    // Another group still in the event past the start keeps the event as it is.
    const stays = getAll('eventGroupWindows').some(w => w.eventId === eventId
      && (!w.dateLeft || compareWindowInstants(w.dateLeft, w.timeLeft, date, time) > 0));
    if (stays) continue;
    const opId = operationId || event.operationId;
    moveOrWriteCloseReading(eventId, opId, date, time);
    const plan = classifyPaddockWindowsForClose(getAll('eventPaddockWindows').filter(w => w.eventId === eventId), date, time);
    beginBatch();
    try {
      const closedAt = windowBoundaryIso({ dateClosed: date, timeClosed: time }, 'close');
      for (const pw of plan.toClose) {
        closePaddockWindow(pw.locationId, eventId, date, time);
        if (!(isConfinementLocation(getById('locations', pw.locationId)) || isNoPasturePw(pw))) {
          createObservation(opId, pw.locationId, 'close', pw.id, closedAt, {});
        }
      }
      for (const pw of plan.toClamp) {
        const oldPw = getById('eventPaddockWindows', pw.id) || pw;
        update('eventPaddockWindows', pw.id, { dateClosed: date, timeClosed: time },
          PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
        syncWindowObservations(oldPw, { ...oldPw, dateClosed: date, timeClosed: time });
      }
      update('events', eventId, { dateOut: date, timeOut: time }, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    } finally {
      endBatch();
    }
  }
  return written;
}
