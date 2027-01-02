/** @file Edit move time — OI-0288 / #582 (option B, Tim t1964s7814).
 *
 * One shared write for both ends of a move. `planEditMoveTime` is the pure
 * pre-flight (no writes): it returns the plan (rows, splits, feed rows that
 * need a choice) or a block reason. `editMoveTime` runs the pre-flight, calls
 * the injectable confirm, re-runs the pre-flight against the final choices,
 * pins every row's `updatedAt` (stale-write guard) and then writes one batch.
 *
 * Brief: session_briefs/EDIT_MOVE_TIME_582_2026-12-03.md (rulings at
 * 342e0009). No SQL, no migration, no calc change. `setEventStart` is NOT
 * taught to cascade; the dest start is rewritten here with the same
 * tied-earliest set it uses. The default write path is `runDurableWrite`;
 * `durable: false` is only for a caller already inside an outer durable
 * write, never from the event-header UI. T equal to the source start is
 * allowed (guard 1 is `cmp < 0`). When move-owned transfer rows shift to
 * T+1ms, source checks/deliveries after T are not keepable (ruling 7).
 */

import { getAll, getById, update, remove, beginBatch, endBatch, runDurableWrite } from '../../data/store.js';
import * as EventEntity from '../../entities/event.js';
import * as PaddockWindowEntity from '../../entities/event-paddock-window.js';
import * as PaddockObsEntity from '../../entities/paddock-observation.js';
import { planWindowObservationMoves } from './observation-sync.js';
import * as GroupWindowEntity from '../../entities/event-group-window.js';
import * as FeedCheckEntity from '../../entities/event-feed-check.js';
import * as FeedEntryEntity from '../../entities/event-feed-entry.js';
import { compareWindowInstants, rowInstant } from '../../utils/date-utils.js';
import { feedSnapshot } from '../../calcs/feed-pools.js';
import { isResidualRow } from '../../calcs/feed-residual.js';
import { afterObservation, poolExecutionKey } from '../feed/pool-ledger.js';
import { getEventStart, getEarliestOpenings } from './event-start.js';
import { eventDisplayName, formatWindowInstant } from './window-integrity.js';
import { t } from '../../i18n/i18n.js';
import { feedQuantityLabel } from '../../utils/feed-units.js';

const KEY = 'event.editMoveTime';

// ---------------------------------------------------------------------------
// Instants (same rule as the Reopen classifiers: dates only when a time is
// missing on either side).
// ---------------------------------------------------------------------------

const inst = (date, time) => ({ date: date || null, time: time || null });
const cmp = (a, b) => compareWindowInstants(a.date, a.time, b.date, b.time);
const same = (a, b) => cmp(a, b) === 0;
const label = (i) => formatWindowInstant(i.date, i.time);
/** Exact equality for the no-op check (clearing a time is a real change, so no date-only fallback). */
const clock = (time) => (time ? String(time).split('.')[0].padEnd(8, ':00').slice(0, 8) : null);
const exactly = (a, b) => a.date === b.date && clock(a.time) === clock(b.time);

const pwOpen = (w) => inst(w.dateOpened, w.timeOpened);
const pwEnd = (w) => (w.dateClosed ? inst(w.dateClosed, w.timeClosed) : null);
const gwJoin = (w) => inst(w.dateJoined, w.timeJoined);
const gwEnd = (w) => (w.dateLeft ? inst(w.dateLeft, w.timeLeft) : null);

/** Half-open overlap; touching at an instant is allowed. `end` null = open. */
function overlaps(openA, endA, openB, endB) {
  const aBeforeBEnd = endB == null || cmp(openA, endB) < 0;
  const bBeforeAEnd = endA == null || cmp(openB, endA) < 0;
  return aBeforeBEnd && bBeforeAEnd;
}

const isTransferKind = (entry) => entry.kind === 'pool_removal' || entry.kind === 'pool_carry';

// ---------------------------------------------------------------------------
// Block reasons
// ---------------------------------------------------------------------------

/** @param {string} code @param {object} [params] */
export function blockMessage(code, params = {}) {
  switch (code) {
    case 'timeRequired': return t(`${KEY}.timeRequired`);
    case 'beforeSourceStart': return t(`${KEY}.blockedBeforeSourceStart`, params);
    case 'afterDestActivity': return t(`${KEY}.blockedAfterDestActivity`, params);
    case 'sourceActivity': return t(`${KEY}.blockedSourceActivity`, params);
    case 'laterMove': return t(`${KEY}.blockedLaterMove`, params);
    case 'overlap': return t(`${KEY}.blockedOverlap`, params);
    case 'stale': return t(`${KEY}.blockedStale`);
    case 'split': return t(`${KEY}.blockedSplit`, params);
    case 'feedChoice': return t(`${KEY}.feedNeedsChoice`, params);
    case 'invalid': return t(`${KEY}.blockedInvalid`, params);
    default: return t(`${KEY}.blockedNoMove`);
  }
}

function blk(code, params = {}) {
  return { blocked: { code, ...params, message: blockMessage(code, params) } };
}

// ---------------------------------------------------------------------------
// Links: dest.source_event_id === source.id (OI-0122). No move table.
// ---------------------------------------------------------------------------

/**
 * Move links for an event, for the detail header.
 * @param {string} eventId
 * @returns {{ sourceEventId: string|null, destEventIds: string[] }}
 */
export function getMoveLinks(eventId) {
  const evt = getById('events', eventId);
  if (!evt) return { sourceEventId: null, destEventIds: [] };
  const sourceEventId = evt.sourceEventId && getById('events', evt.sourceEventId) ? evt.sourceEventId : null;
  const destEventIds = getAll('events').filter((e) => e.sourceEventId === eventId).map((e) => e.id);
  return { sourceEventId, destEventIds };
}

/** The move is tied when the dest start instant equals the source close instant. */
export function isMoveTied(sourceEventId, destEventId) {
  const source = getById('events', sourceEventId);
  const dest = getById('events', destEventId);
  if (!source?.dateOut || !dest || dest.sourceEventId !== sourceEventId) return false;
  const start = getEventStart(destEventId);
  if (!start) return false;
  return same(inst(start.date, start.time), inst(source.dateOut, source.timeOut));
}

/**
 * From the source: the dest whose start matches the source close, else the only
 * linked dest, else a picker (`destEventId: null`, `candidates` listed).
 */
export function resolveDestForSource(sourceEventId) {
  const { destEventIds } = getMoveLinks(sourceEventId);
  if (destEventIds.length === 1) return { destEventId: destEventIds[0], candidates: destEventIds };
  const tied = destEventIds.filter((id) => isMoveTied(sourceEventId, id));
  if (tied.length === 1) return { destEventId: tied[0], candidates: destEventIds };
  return { destEventId: null, candidates: destEventIds };
}

// ---------------------------------------------------------------------------
// Pre-flight
// ---------------------------------------------------------------------------

function pickPreferred(list, preferred) {
  const hit = preferred ? list.find((x) => same(x.at, preferred)) : null;
  if (hit) return hit.at;
  return list.reduce((best, x) => (cmp(x.at, best) > 0 ? x.at : best), list[0].at);
}

/** The instant this move currently sits at on the source side (M), or null. */
function deriveOldMove({ destType, sGW, dGW, sClose, oldDestStart }) {
  const dGroupIds = new Set(dGW.map((w) => w.groupId));
  const leaves = sGW.filter((w) => w.dateLeft && dGroupIds.has(w.groupId)).map((w) => ({ w, at: gwEnd(w) }));
  const exact = leaves.filter((x) => dGW.some((d) => d.groupId === x.w.groupId && same(gwJoin(d), x.at)));
  if (exact.length) return pickPreferred(exact, sClose);
  if (destType === 'existing') return null;
  if (sClose && leaves.some((x) => same(x.at, sClose))) return sClose;
  if (leaves.length) {
    // Recovery: dest start was edited alone. Take the leave nearest to the dest start.
    const ms = (i) => Date.parse(`${i.date}T${(i.time || '00:00').slice(0, 5)}:00Z`);
    return leaves.reduce((best, x) => (
      Math.abs(ms(x.at) - ms(oldDestStart)) < Math.abs(ms(best) - ms(oldDestStart)) ? x.at : best
    ), leaves[0].at);
  }
  return sClose || null;
}

const locName = (id) => getById('locations', id)?.name || '';
const groupName = (id) => getById('groups', id)?.name || '';

function qtyLabel(qty, unit) {
  const n = Number.isFinite(qty) ? Math.round(qty * 100) / 100 : qty;
  return unit ? feedQuantityLabel(n, unit) : String(n);
}

/**
 * Locate the move between two events: which instant it sits at now (M), which
 * windows belong to it on each side. Pure read.
 * @returns {object|null} null when no move can be located
 */
function resolveMove(sourceEventId, destEventId) {
  const source = getById('events', sourceEventId);
  const dest = getById('events', destEventId);
  if (!source || !dest || source.id === dest.id) return null;
  const destType = dest.sourceEventId === source.id ? 'new' : 'existing';

  const allPW = getAll('eventPaddockWindows');
  const allGW = getAll('eventGroupWindows');
  const sPW = allPW.filter((w) => w.eventId === source.id);
  const sGW = allGW.filter((w) => w.eventId === source.id);
  const dPW = allPW.filter((w) => w.eventId === dest.id);
  const dGW = allGW.filter((w) => w.eventId === dest.id);
  const sClose = source.dateOut ? inst(source.dateOut, source.timeOut) : null;

  // Dest side: which windows are "the start" (same tied-earliest set as setEventStart).
  let oldDestStart = null;
  let earliest = [];
  if (destType === 'new') {
    earliest = getEarliestOpenings(dest.id);
    if (!earliest.length) return null;
    oldDestStart = inst(earliest[0].date, earliest[0].time);
  }
  const M = deriveOldMove({ destType, sGW, dGW, sClose, oldDestStart });
  if (!M) return null;

  const movingDestPW = destType === 'new' ? dPW.filter((w) => earliest.some((e) => e.type === 'paddock' && e.id === w.id)) : [];
  const movingGroupIds = new Set();
  for (const w of sGW) {
    if (w.dateLeft && same(gwEnd(w), M) && dGW.some((d) => d.groupId === w.groupId)) movingGroupIds.add(w.groupId);
  }
  const movingDestGW = destType === 'new'
    ? dGW.filter((w) => earliest.some((e) => e.type === 'group' && e.id === w.id))
    : dGW.filter((w) => movingGroupIds.has(w.groupId) && same(gwJoin(w), M));

  const closesSource = !!sClose && same(sClose, M);
  const movingSourcePW = closesSource ? sPW.filter((w) => w.dateClosed && same(pwEnd(w), M)) : [];
  const movingSourceGW = sGW.filter((w) => w.dateLeft && movingGroupIds.has(w.groupId) && same(gwEnd(w), M));
  const selfOwned = destType === 'new' && movingSourcePW.some((sp) => movingDestPW.some((dp) => dp.locationId === sp.locationId));

  return {
    source, dest, destType, allPW, allGW, sPW, sGW, dPW, dGW, sClose,
    oldDestStart, earliest, M, movingDestPW, movingDestGW, movingGroupIds,
    closesSource, movingSourcePW, movingSourceGW, selfOwned,
  };
}

/**
 * Where a move sits now, for pre-filling the dialog and the header entry points.
 * @returns {{ old: {date,time}, oldDestStart: object|null, destType: 'new'|'existing', tied: boolean, selfOwned: boolean }|null}
 */
export function describeMove(sourceEventId, destEventId) {
  const ctx = resolveMove(sourceEventId, destEventId);
  if (!ctx) return null;
  return {
    old: ctx.M,
    oldDestStart: ctx.oldDestStart,
    destType: ctx.destType,
    tied: ctx.destType === 'new' ? same(ctx.oldDestStart, ctx.M) : true,
    selfOwned: ctx.selfOwned,
  };
}

/**
 * Pure pre-flight. Never writes.
 *
 * @param {object} args
 * @param {string} args.sourceEventId
 * @param {string} args.destEventId
 * @param {string} args.newDate
 * @param {string|null} [args.newTime]
 * @param {Record<string, 'keep'|'redate'>} [args.feedChoices]  keyed `check:<id>` / `entry:<id>`
 * @returns {{ blocked: object } | { noop: true } | { plan: object }}
 */
export function planEditMoveTime({ sourceEventId, destEventId, newDate, newTime = null, feedChoices = {} }) {
  const ctx = resolveMove(sourceEventId, destEventId);
  if (!ctx || !newDate) return blk('noMove');
  const {
    source, dest, destType, allPW, allGW, sPW, sGW, dPW, dGW,
    oldDestStart, M, movingDestPW, movingDestGW, movingGroupIds,
    closesSource, movingSourcePW, movingSourceGW, selfOwned,
  } = ctx;
  const T = inst(newDate, newTime === '' ? null : newTime);

  if (exactly(T, M) && (destType === 'existing' || exactly(T, oldDestStart))) return { noop: true };

  if (selfOwned && !T.time) return blk('timeRequired');

  // Guard 1: T may not be earlier than the source event's start. Equality is
  // allowed (the compare is `< 0`, not `<= 0`).
  const sStart = getEventStart(source.id);
  if (sStart && cmp(T, inst(sStart.date, sStart.time)) < 0) return blk('beforeSourceStart', { start: label(inst(sStart.date, sStart.time)) });

  // --- Change maps -----------------------------------------------------------
  const pwChanges = new Map(); // id -> changes
  const gwChanges = new Map();
  const deletedGW = new Map(); // id -> row
  const merge = (map, id, changes) => map.set(id, { ...(map.get(id) || {}), ...changes });

  for (const w of movingSourcePW) {
    const zero = same(pwOpen(w), M);
    merge(pwChanges, w.id, zero
      ? { dateOpened: T.date, timeOpened: T.time, dateClosed: T.date, timeClosed: T.time }
      : { dateClosed: T.date, timeClosed: T.time });
  }
  for (const w of movingSourceGW) {
    const zero = same(gwJoin(w), M);
    merge(gwChanges, w.id, zero
      ? { dateJoined: T.date, timeJoined: T.time, dateLeft: T.date, timeLeft: T.time }
      : { dateLeft: T.date, timeLeft: T.time });
  }
  for (const w of movingDestPW) merge(pwChanges, w.id, { dateOpened: T.date, timeOpened: T.time });
  for (const w of movingDestGW) merge(gwChanges, w.id, { dateJoined: T.date, timeJoined: T.time });

  // --- Recording-date residual splits (section 4.2) --------------------------
  const splitMerges = [];
  for (const gid of movingGroupIds) {
    const wins = sGW.filter((w) => w.groupId === gid)
      .sort((a, b) => cmp(gwJoin(a), gwJoin(b)) || (a.createdAt || '').localeCompare(b.createdAt || ''));
    const zeroAtM = (w) => same(gwJoin(w), M) && w.dateLeft && same(gwEnd(w), M);
    const after = wins.filter((w) => !zeroAtM(w) && cmp(gwJoin(w), T) > 0);
    if (!after.length) continue;
    const residual = new Set(after.map((w) => w.id));
    let keeper = null;
    for (const w of after) {
      const pred = wins.find((p) => p.id !== w.id && p.dateLeft === w.dateJoined && (p.timeLeft || null) === (w.timeJoined || null));
      const succ = after.find((n) => n.id !== w.id && n.dateJoined === w.dateLeft && (n.timeJoined || null) === (w.timeLeft || null));
      const endsAtMove = !!w.dateLeft && same(gwEnd(w), M);
      const predOk = !!pred && (residual.has(pred.id) || cmp(gwJoin(pred), T) <= 0);
      if (w.timeJoined || !predOk || !(endsAtMove || succ)) return blk('split', { name: groupName(gid) });
      if (pred && !residual.has(pred.id)) keeper = pred;
    }
    if (!keeper) return blk('split', { name: groupName(gid) });
    for (const w of after) { deletedGW.set(w.id, w); gwChanges.delete(w.id); }
    merge(gwChanges, keeper.id, { dateLeft: T.date, timeLeft: T.time });
    splitMerges.push({ groupId: gid, name: groupName(gid), keeperId: keeper.id, removedIds: after.map((w) => w.id) });
  }

  // --- Final state ------------------------------------------------------------
  const finalPW = allPW.map((w) => (pwChanges.has(w.id) ? { ...w, ...pwChanges.get(w.id) } : w));
  const finalGW = allGW.filter((w) => !deletedGW.has(w.id)).map((w) => (gwChanges.has(w.id) ? { ...w, ...gwChanges.get(w.id) } : w));

  // Guard 4: before any later move from the dest, and before the dest's own close.
  const laterBounds = [];
  if (dest.dateOut) laterBounds.push(inst(dest.dateOut, dest.timeOut));
  for (const e of getAll('events')) {
    if (e.sourceEventId !== dest.id || e.id === source.id) continue;
    const st = getEventStart(e.id);
    if (st) laterBounds.push(inst(st.date, st.time));
  }
  for (const b of laterBounds) {
    if (cmp(T, b) >= 0) return blk('laterMove', { when: label(b) });
  }

  // Guard 3: before the dest's next activity that is not this move.
  if (destType === 'new') {
    const movingIds = new Set([...movingDestPW, ...movingDestGW].map((w) => w.id));
    for (const w of dPW) {
      if (movingIds.has(w.id) || cmp(pwOpen(w), oldDestStart) <= 0 || cmp(pwOpen(w), T) >= 0) continue;
      return blk('afterDestActivity', { name: locName(w.locationId), when: label(pwOpen(w)) });
    }
    for (const w of dGW) {
      if (movingIds.has(w.id) || cmp(gwJoin(w), oldDestStart) <= 0 || cmp(gwJoin(w), T) >= 0) continue;
      return blk('afterDestActivity', { name: groupName(w.groupId), when: label(gwJoin(w)) });
    }
  }

  // Guard 2 + 6: source activity that stays must still fit; no leave-before-join.
  const sFinalPW = finalPW.filter((w) => w.eventId === source.id);
  const sFinalGW = finalGW.filter((w) => w.eventId === source.id);
  for (const w of sFinalPW) {
    const end = pwEnd(w);
    if (end && cmp(end, T) > 0) return blk('sourceActivity', { name: locName(w.locationId), when: label(end) });
    if (closesSource && cmp(pwOpen(w), T) > 0) return blk('sourceActivity', { name: locName(w.locationId), when: label(pwOpen(w)) });
  }
  for (const w of sFinalGW) {
    const end = gwEnd(w);
    if (end && cmp(end, T) > 0) return blk('sourceActivity', { name: groupName(w.groupId), when: label(end) });
    if (closesSource && cmp(gwJoin(w), T) > 0) return blk('sourceActivity', { name: groupName(w.groupId), when: label(gwJoin(w)) });
  }
  for (const w of finalPW.filter((x) => pwChanges.has(x.id))) {
    const end = pwEnd(w);
    if (end && cmp(end, pwOpen(w)) < 0) {
      return blk(w.eventId === dest.id ? 'afterDestActivity' : 'sourceActivity', { name: locName(w.locationId), when: label(pwOpen(w)) });
    }
  }
  for (const w of finalGW.filter((x) => gwChanges.has(x.id))) {
    const end = gwEnd(w);
    if (end && cmp(end, gwJoin(w)) < 0) {
      return blk(w.eventId === dest.id ? 'afterDestActivity' : 'sourceActivity', { name: groupName(w.groupId), when: label(gwJoin(w)) });
    }
  }

  // Guards 5 + 7: no same-event or cross-event overlap (paddock) and no overlap
  // of the same group (any event) after the write. Touching at T is allowed.
  for (const w of finalPW.filter((x) => pwChanges.has(x.id))) {
    for (const o of finalPW) {
      if (o.id === w.id || o.locationId !== w.locationId) continue;
      if (overlaps(pwOpen(w), pwEnd(w), pwOpen(o), pwEnd(o))) return blk('overlap', { name: locName(w.locationId) });
    }
  }
  for (const w of finalGW.filter((x) => gwChanges.has(x.id))) {
    for (const o of finalGW) {
      if (o.id === w.id || o.groupId !== w.groupId) continue;
      if (overlaps(gwJoin(w), gwEnd(w), gwJoin(o), gwEnd(o))) return blk('overlap', { name: groupName(w.groupId) });
    }
  }

  // Entity validation up front, so a bad row cannot half-apply a batch.
  for (const [id, changes] of pwChanges) {
    const row = { ...getById('eventPaddockWindows', id), ...changes };
    if (!PaddockWindowEntity.validate(row).valid) return blk('invalid', { name: locName(row.locationId) });
  }
  for (const [id, changes] of gwChanges) {
    const row = { ...getById('eventGroupWindows', id), ...changes };
    if (!GroupWindowEntity.validate(row).valid) return blk('invalid', { name: groupName(row.groupId) });
  }

  // --- Feed rows --------------------------------------------------------------
  const allChecks = getAll('eventFeedChecks');
  const allItems = getAll('eventFeedCheckItems');
  const allEntries = getAll('eventFeedEntries');
  const batches = getAll('batches');
  const rowAt = (r) => rowInstant(r.date, r.time);
  const tKey = rowInstant(T.date, T.time);

  // Move-owned feed transfer rows (source pool_removal at the close, dest pool_carry).
  const removalLo = rowInstant(M.date, M.time);
  const removalHi = (() => { const a = afterObservation(M.date, M.time); return rowInstant(a.date, a.time); })();
  const residualRow = (entry) => isResidualRow(entry, { checks: allChecks, entries: allEntries });
  const removals = allEntries.filter((e) => e.eventId === source.id && e.kind === 'pool_removal'
    && e.destinationEventId === dest.id && rowAt(e) >= removalLo && rowAt(e) <= removalHi
    && !residualRow(e));
  const transferIds = new Set(removals.map((e) => e.transferId).filter(Boolean));
  const carries = allEntries.filter((e) => e.eventId === dest.id && e.kind === 'pool_carry'
    && e.sourceEventId === source.id && transferIds.has(e.transferId));
  const transferRows = [...removals, ...carries];
  const transferIdSet = new Set(transferRows.map((e) => e.id));
  // Keep would place a later source check after the shifted removal (T+1ms).
  // Pool replay ignores date_out, so that check becomes the residual and can
  // put hay back on the closed source after the carry. Offer only redate or
  // change T when transfer rows are in the plan (PR #590 ruling 7).
  const keepable = transferRows.length === 0;

  const closeReadings = closesSource
    ? allChecks.filter((c) => c.eventId === source.id && c.isCloseReading && same(inst(c.date, c.time), M))
    : [];
  const closeReadingIds = new Set(closeReadings.map((c) => c.id));

  const choices = [];
  const describeCheck = (c) => t(`${KEY}.feedRowCheck`, { when: label(inst(c.date, c.time)) });
  const describeEntry = (e) => t(`${KEY}.feedRowEntry`, {
    qty: qtyLabel(e.quantity, e.unitSnapshot), when: label(inst(e.date, e.time)),
  });
  const closeItemQty = new Map();
  for (const c of closeReadings) {
    for (const it of allItems.filter((i) => i.feedCheckId === c.id)) {
      closeItemQty.set(`${feedSnapshot(it, batches).feedTypeId}|${it.locationId}`, it.remainingQuantity);
    }
  }
  if (closesSource) {
    for (const c of allChecks) {
      if (c.eventId !== source.id || closeReadingIds.has(c.id) || rowAt(c) <= tKey) continue;
      let warning = null;
      if (keepable) {
        for (const it of allItems.filter((i) => i.feedCheckId === c.id)) {
          const snap = feedSnapshot(it, batches);
          const base = closeItemQty.get(`${snap.feedTypeId}|${it.locationId}`);
          if (base != null && Math.abs(base - it.remainingQuantity) > 1e-9) {
            warning = t(`${KEY}.feedLeftoverWarning`, { qty: qtyLabel(it.remainingQuantity, snap.unit) });
            break;
          }
        }
      }
      choices.push({ key: `check:${c.id}`, kind: 'check', row: c, redatable: true, keepable, description: describeCheck(c), warning, choice: feedChoices[`check:${c.id}`] || null });
    }
    for (const e of allEntries) {
      if (e.eventId !== source.id || transferIdSet.has(e.id) || rowAt(e) <= tKey || residualRow(e)) continue;
      choices.push({ key: `entry:${e.id}`, kind: 'entry', row: e, redatable: !isTransferKind(e), keepable, description: describeEntry(e), warning: null, choice: feedChoices[`entry:${e.id}`] || null });
    }
  }
  // Dest rows already recorded before the new start (new-event dest only).
  if (destType === 'new') {
    const anchorKey = rowInstant(oldDestStart.date, oldDestStart.time);
    for (const c of allChecks) {
      if (c.eventId !== dest.id || rowAt(c) < anchorKey || rowAt(c) >= tKey) continue;
      return blk('afterDestActivity', { name: describeCheck(c), when: label(inst(c.date, c.time)) });
    }
    for (const e of allEntries) {
      if (e.eventId !== dest.id || transferIdSet.has(e.id) || rowAt(e) < anchorKey || rowAt(e) >= tKey) continue;
      return blk('afterDestActivity', { name: describeEntry(e), when: label(inst(e.date, e.time)) });
    }
  }
  for (const ch of choices) {
    if (ch.choice === 'redate' && !ch.redatable) return blk('feedChoice', { description: ch.description });
    if (ch.choice === 'keep' && !ch.keepable) return blk('feedChoice', { description: ch.description });
  }
  const pending = choices.filter((ch) => {
    if (ch.choice === 'redate' && ch.redatable) return false;
    if (ch.choice === 'keep' && ch.keepable) return false;
    return true;
  });

  // Feed row writes.
  const checkChanges = new Map();
  const entryChanges = new Map();
  for (const c of closeReadings) checkChanges.set(c.id, { date: T.date, time: T.time });
  for (const ch of choices) {
    if (ch.choice !== 'redate') continue;
    (ch.kind === 'check' ? checkChanges : entryChanges).set(ch.row.id, { date: T.date, time: T.time });
  }
  const arrival = afterObservation(T.date, T.time);
  // Removal and carry both sit one tick after T, as the Move wizard writes them
  // for a tied move, so the pair keeps its order.
  for (const e of transferRows) entryChanges.set(e.id, { date: arrival.date, time: arrival.time });
  for (const [id, changes] of checkChanges) {
    for (const e of allEntries) {
      if (residualRow(e) && e.transferId === id) entryChanges.set(e.id, { date: changes.date, time: changes.time });
    }
  }
  for (const [id, changes] of checkChanges) {
    if (!FeedCheckEntity.validate({ ...getById('eventFeedChecks', id), ...changes }).valid) return blk('invalid', { name: id });
  }
  for (const [id, changes] of entryChanges) {
    if (!FeedEntryEntity.validate({ ...getById('eventFeedEntries', id), ...changes }).valid) return blk('invalid', { name: id });
  }

  // --- Source event row -------------------------------------------------------
  const eventChanges = closesSource ? { dateOut: T.date, timeOut: T.time } : null;
  if (eventChanges && !EventEntity.validate({ ...source, ...eventChanges }).valid) return blk('invalid', { name: source.id });

  // --- Linked paddock observations (OI-0369) ----------------------------------
  const obsChanges = new Map();
  for (const [pwId, changes] of pwChanges) {
    const oldPw = getById('eventPaddockWindows', pwId);
    if (!oldPw) continue;
    for (const { obs, observedAt } of planWindowObservationMoves(oldPw, { ...oldPw, ...changes })) {
      obsChanges.set(obs.id, { observedAt });
    }
  }
  for (const [id, changes] of obsChanges) {
    if (!PaddockObsEntity.validate({ ...getById('paddockObservations', id), ...changes }).valid) return blk('invalid', { name: id });
  }

  // --- Stale-write pins -------------------------------------------------------
  const pins = {};
  const pin = (type, row) => { pins[`${type}:${row.id}`] = row.updatedAt || ''; };
  pin('events', source); pin('events', dest);
  for (const id of pwChanges.keys()) pin('eventPaddockWindows', getById('eventPaddockWindows', id));
  for (const id of obsChanges.keys()) pin('paddockObservations', getById('paddockObservations', id));
  for (const id of gwChanges.keys()) pin('eventGroupWindows', getById('eventGroupWindows', id));
  for (const w of deletedGW.values()) pin('eventGroupWindows', w);
  for (const id of checkChanges.keys()) pin('eventFeedChecks', getById('eventFeedChecks', id));
  for (const id of entryChanges.keys()) pin('eventFeedEntries', getById('eventFeedEntries', id));
  for (const ch of choices) pin(ch.kind === 'check' ? 'eventFeedChecks' : 'eventFeedEntries', ch.row);
  // A row that appeared on either event since the pre-flight is also stale.
  const affectedPwIds = new Set([...sPW, ...dPW].map((w) => w.id));
  pins.sig = JSON.stringify({
    pw: [...sPW, ...dPW].map((w) => w.id).sort(),
    po: getAll('paddockObservations').filter((o) => o && o.source === 'event' && affectedPwIds.has(o.sourceId)).map((o) => o.id).sort(),
    gw: [...sGW, ...dGW].map((w) => w.id).sort(),
    fc: allChecks.filter((c) => c.eventId === source.id || c.eventId === dest.id).map((c) => c.id).sort(),
    fe: allEntries.filter((e) => e.eventId === source.id || e.eventId === dest.id).map((e) => e.id).sort(),
  });

  // --- Confirm summary --------------------------------------------------------
  const sourcePaddockNames = [...new Set(movingSourcePW.map((w) => locName(w.locationId)).filter(Boolean))];
  const groupNames = [...new Set([...movingSourceGW.map((w) => groupName(w.groupId)), ...splitMerges.map((m) => m.name)].filter(Boolean))];
  const closeWhere = [...new Set(closeReadings.flatMap((c) => allItems.filter((i) => i.feedCheckId === c.id).map((i) => locName(i.locationId))).filter(Boolean))];
  const summary = {
    old: M,
    oldLabel: label(M),
    oldDestStart,
    next: T,
    newLabel: label(T),
    destType,
    tied: destType === 'new' ? same(oldDestStart, M) : true,
    selfOwned,
    sourceName: eventDisplayName(source.id),
    destName: eventDisplayName(dest.id),
    closesSource,
    paddockCount: movingSourcePW.length,
    paddockNames: sourcePaddockNames,
    groupLeaveCount: movingSourceGW.length + splitMerges.length,
    groupNames,
    closeReading: closeReadings.length > 0,
    closeWhere,
    destStart: destType === 'new',
    destWindowCount: movingDestPW.length + movingDestGW.length,
    splitMerges: splitMerges.map((m) => ({ name: m.name })),
    transferCount: transferRows.length,
  };

  return {
    plan: {
      sourceId: source.id,
      destId: dest.id,
      operationId: source.operationId,
      destType,
      old: M,
      oldDestStart,
      next: T,
      selfOwned,
      eventChanges,
      pwChanges, obsChanges, gwChanges, deletedGW,
      checkChanges, entryChanges,
      choices, pending,
      pins,
      summary,
    },
  };
}

// ---------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------

function applyPlan(plan) {
  beginBatch();
  try {
    if (plan.eventChanges) {
      update('events', plan.sourceId, plan.eventChanges, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    }
    for (const [id, changes] of plan.pwChanges) {
      update('eventPaddockWindows', id, changes, PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
    }
    for (const [id, changes] of plan.obsChanges || []) {
      update('paddockObservations', id, changes, PaddockObsEntity.validate, PaddockObsEntity.toSupabaseShape, 'paddock_observations');
    }
    for (const [id, changes] of plan.gwChanges) {
      update('eventGroupWindows', id, changes, GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    }
    for (const id of plan.deletedGW.keys()) remove('eventGroupWindows', id, 'event_group_windows');
    for (const [id, changes] of plan.checkChanges) {
      update('eventFeedChecks', id, changes, FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
    }
    for (const [id, changes] of plan.entryChanges) {
      update('eventFeedEntries', id, changes, FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
    }
  } finally {
    endBatch();
  }
  return plan.sourceId;
}

const pinsSignature = (pins) => JSON.stringify(Object.entries(pins).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/**
 * Edit move time: one atomic write for both ends of a move.
 *
 * @param {object} args  see `planEditMoveTime`
 * @param {object} [opts]
 * @param {(plan: object) => (boolean|{ feedChoices?: object }|Promise<boolean|{ feedChoices?: object }>)} [opts.confirm]
 *   Injectable confirm (the assistant / review path calls the same function).
 *   Falsy -> `{ cancelled: true }` and nothing is written. An object may carry
 *   `feedChoices` for the rows that need a keep / redate choice.
 * @param {boolean} [opts.durable=true]  default true (`runDurableWrite`). Set
 *   false only when the caller is already inside an outer durable write (the
 *   assistant / review path). Never pass false from the event-header UI.
 * @returns {Promise<{ updated: true } | { unchanged: true } | { cancelled: true } | { blocked: object }>}
 */
export async function editMoveTime(args, opts = {}) {
  const first = planEditMoveTime(args);
  if (first.blocked) return first;
  if (first.noop) return { unchanged: true };

  let feedChoices = { ...(args.feedChoices || {}) };
  if (typeof opts.confirm === 'function') {
    const answer = await Promise.resolve(opts.confirm(first.plan));
    if (!answer) return { cancelled: true };
    if (typeof answer === 'object' && answer.feedChoices) feedChoices = { ...feedChoices, ...answer.feedChoices };
  }

  // Re-run against the final choices and the store as it is now; any row that
  // changed since the first pass (sync, another device) aborts with no writes.
  const again = planEditMoveTime({ ...args, feedChoices });
  if (again.blocked) return again;
  if (again.noop) return { unchanged: true };
  if (pinsSignature(again.plan.pins) !== pinsSignature(first.plan.pins)) return blk('stale');
  if (again.plan.pending.length) return blk('feedChoice', { description: again.plan.pending[0].description });

  const plan = again.plan;
  if (opts.durable === false) applyPlan(plan);
  else runDurableWrite(poolExecutionKey(plan.operationId, 'edit-move-time'), () => applyPlan(plan));
  return { updated: true };
}
