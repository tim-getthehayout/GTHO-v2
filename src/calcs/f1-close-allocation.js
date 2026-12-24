/** @file OI-0258 F1 close-allocation (Al1+Pd1+Mc1+Mx-a+Cv1+Sp-f(demand)+D0).
 * Pure compute-on-read. No SQL / no migration (D0). Sp-w is not implemented.
 *
 * Hay span boundaries stay feed checks (plus a virtual opening anchor so
 * opening carryover + physical deliveries + close is enough — Al1). Inside
 * each check-span, that span's hay is prorated by demand across overlapping
 * grazing (non-`no_pasture`) paddock windows (Sp-f, Mx-a). Pasture DMI for a
 * window = window demand in the span − hay share, floored at 0 (Pd1, L1).
 * Cv1 counts opening carryover once and ignores synthetic Move-wizard /
 * `sourceEventId` / `pool_carry` deliveries as net-new intake.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { untimedClock } from './primitives/time.js';
import { feedSnapshot, poolKey, poolHistory, replayFeedPools, elapsedDayShares, localInstantMs } from './feed-pools.js';
import { rowInstant } from '../utils/date-utils.js';
import { feedAllocationStamp, feedReadingAllocationInstant, paddockWindowDayShares, paddockWindowsWithHoursOnDate } from './primitives/windows.js';
import { openPaddockWindowsOnDate } from './location-type.js';
import { dmKg } from './primitives/feed-dm.js';
import { effectiveAreaHa } from './primitives/area-share.js';
import { localDayStartMs, localDayEndMs } from './partial-day-demand.js';
import { passMemo, ref, metricsPassActive } from './metrics-memo.js';
import { addDays } from '../utils/date-utils.js';

const finite = value => typeof value === 'number' && Number.isFinite(value);

function mapById(rows) {
  if (!rows) return {};
  if (!Array.isArray(rows)) return rows;
  return Object.fromEntries(rows.map(row => [row.id, row]));
}

/** True when the entry is Move-wizard / pool carry that re-records opening capture (Cv1). */
export function isSyntheticCarryoverEntry(entry) {
  return !!(entry && (entry.sourceEventId || entry.kind === 'pool_carry'));
}

function carryoverDedupeKey(entry, snap) {
  if (entry.transferId) return `transfer:${entry.transferId}`;
  return [
    'synth',
    entry.sourceEventId || '',
    entry.locationId || '',
    snap.feedTypeId || '',
    String(entry.quantity),
    snap.unit || '',
    entry.date || '',
  ].join('|');
}

export function isGrazingPaddockWindow(pw) {
  return !!pw && !pw.noPasture && !pw.no_pasture;
}

export function grazingPaddockWindowsOnDate(paddockWindows, { eventId, date } = {}) {
  return openPaddockWindowsOnDate(paddockWindows, { eventId, date }).filter(isGrazingPaddockWindow);
}

function compareStamp(a, b) {
  const stamp = (a.stamp || '').localeCompare(b.stamp || '');
  if (stamp) return stamp;
  const created = (a.createdAt || '').localeCompare(b.createdAt || '');
  if (created) return created;
  return String(a.id || '').localeCompare(String(b.id || ''));
}

/**
 * Per-pool hay spans for one event (Al1 + Mc1 + Cv1).
 * A span exists only between the virtual opening anchor and a later feed
 * check, or between two feed checks. Days after the last check stay unmeasured
 * (open events with no close stay unknown — do not invent an open-event rule).
 */
/** L1: pass-memo key for one event's hay inputs (identity of the row lists). */
function hayArgsKey(a = {}) {
  return `${a.eventId}|${a.openDate}|${a.openTime ?? null}|${a.dateOut ?? null}|${a.closeTime ?? null}|${ref(a.feedEntries)}|${ref(a.feedChecks)}|${ref(a.feedCheckItems)}|${ref(a.batches)}|${ref(a.feedTypes)}`;
}

export function f1HaySpans(args = {}) {
  return passMemo('f1HaySpans', metricsPassActive() ? hayArgsKey(args) : null, () => computeF1HaySpans(args));
}

function computeF1HaySpans({
  eventId,
  openDate,
  openTime = null,
  feedEntries = [],
  feedChecks = [],
  feedCheckItems = [],
  batches = {},
  feedTypes = {},
  dateOut = null,
  closeTime = null,
} = {}) {
  const batchMap = mapById(batches);
  const typeMap = mapById(feedTypes);
  const entries = (feedEntries || []).filter(row => row.eventId === eventId);
  const checks = (feedChecks || []).filter(row => row.eventId === eventId).slice().sort((a, b) => compareStamp({
    stamp: rowInstant(a.date, a.time), createdAt: a.createdAt, id: a.id,
  }, {
    stamp: rowInstant(b.date, b.time), createdAt: b.createdAt, id: b.id,
  }));
  const checkIds = new Set(checks.map(row => row.id));
  const items = (feedCheckItems || []).filter(row => checkIds.has(row.feedCheckId));
  const identities = new Map();
  const remember = (row, snap) => {
    if (!snap.feedTypeId) return;
    const id = { eventId, locationId: row.locationId, feedTypeId: snap.feedTypeId };
    identities.set(poolKey(id), id);
  };
  for (const row of entries) remember(row, feedSnapshot(row, batchMap));
  for (const row of items) remember(row, feedSnapshot(row, batchMap));

  const empty = {
    identities, entries, checks, items, batches: batchMap, feedTypes: typeMap,
    opening: new Map(), poolSpans: [], eventSpans: [],
  };
  if (!openDate || !identities.size) return empty;

  const seenCarry = new Set();
  const opening = new Map();
  for (const row of entries.filter(isSyntheticCarryoverEntry)) {
    const snap = feedSnapshot(row, batchMap);
    if (!snap.feedTypeId) continue;
    const key = poolKey({ eventId, locationId: row.locationId, feedTypeId: snap.feedTypeId });
    const dedupe = carryoverDedupeKey(row, snap);
    if (seenCarry.has(dedupe)) continue;
    seenCarry.add(dedupe);
    const qty = Number(row.quantity);
    const sign = row.entryType === 'removal' ? -1 : 1;
    const dm = dmKg(sign * (finite(qty) ? qty : NaN), snap);
    const cur = opening.get(key) || { dm: 0, unknown: false };
    if (dm == null) cur.unknown = true;
    else if (!cur.unknown) cur.dm += dm;
    opening.set(key, cur);
  }

  const openStamp = rowInstant(openDate, openTime);
  const openMs = localInstantMs(openDate, openTime);

  const remainingAtCheck = (check, key) => {
    const children = items.filter((row) => {
      if (row.feedCheckId !== check.id) return false;
      const snap = feedSnapshot(row, batchMap);
      return snap.feedTypeId && poolKey({ eventId, locationId: row.locationId, feedTypeId: snap.feedTypeId }) === key;
    });
    if (!children.length) return null;
    let dm = 0;
    for (const child of children) {
      const value = dmKg(Number(child.remainingQuantity), feedSnapshot(child, batchMap));
      if (value == null) return { dm: null, unknown: true };
      dm += value;
    }
    return { dm, unknown: false };
  };

  const intervalIntake = (key, prev, next) => {
    let delivered = 0;
    for (const row of entries) {
      if (isSyntheticCarryoverEntry(row)) continue;
      const snap = feedSnapshot(row, batchMap);
      if (!snap.feedTypeId) continue;
      if (poolKey({ eventId, locationId: row.locationId, feedTypeId: snap.feedTypeId }) !== key) continue;
      const stamp = feedAllocationStamp(row, openDate, openTime);
      // A check ends the span before a same-stamp delivery. A synthetic close
      // (no closing count) still counts a delivery at the close instant.
      const endInclusive = next.synthetic === true || !next.check;
      const inSpan = stamp >= prev.stamp && (endInclusive ? stamp <= next.stamp : stamp < next.stamp);
      if (!inSpan) continue;
      const qty = Number(row.quantity);
      const sign = row.entryType === 'removal' ? -1 : 1;
      const dm = dmKg(sign * (finite(qty) ? qty : NaN), snap);
      if (dm == null) return { dm: null, unknown: true };
      delivered += dm;
    }
    if (prev.unknown || next.unknown || prev.dm == null || next.dm == null) return { dm: null, unknown: true };
    return { dm: Math.max(0, prev.dm + delivered - next.dm), unknown: false };
  };

  // #541 R3: the first non-synthetic delivery into an empty pool, when it is
  // after the event open and no reading of that pool comes before it.
  const firstIntakeAnchor = (key) => {
    let first = null;
    for (const row of entries) {
      if (isSyntheticCarryoverEntry(row) || row.entryType === 'removal') continue;
      if (!(Number(row.quantity) > 0)) continue;
      const snap = feedSnapshot(row, batchMap);
      if (!snap.feedTypeId) continue;
      if (poolKey({ eventId, locationId: row.locationId, feedTypeId: snap.feedTypeId }) !== key) continue;
      const stamp = feedAllocationStamp(row, openDate, openTime);
      if (!first || stamp < first.stamp) first = { date: row.date, time: row.time ?? null, stamp };
    }
    if (!first || first.stamp <= openStamp) return null;
    // A reading before 'first' (which is after the open) suppresses the
    // anchor. No open-day clamp here: it would only lift a pre-open reading to
    // the open, still before 'first', so the comparison cannot change.
    for (const check of checks) {
      const stamp = rowInstant(check.date, check.time);
      if (stamp >= first.stamp) continue;
      if (remainingAtCheck(check, key)) return null;
    }
    return first;
  };

  const poolSpans = [];
  const readingsByKey = new Map();
  const spansByKey = new Map();
  const finalDmByKey = new Map();
  for (const [key] of identities) {
    const openRem = opening.get(key) || { dm: 0, unknown: false };
    // #541 R3: a pool with a known-0 opening (no carryover) held nothing until its
    // first real delivery, so its first span starts there, not at the event open.
    const start = opening.has(key) ? null : firstIntakeAnchor(key);
    const anchors = [start ? {
      date: start.date, time: start.time, stamp: start.stamp, ms: localInstantMs(start.date, start.time),
      dm: 0, unknown: false, virtual: true,
    } : {
      date: openDate, time: openTime, stamp: openStamp, ms: openMs,
      dm: openRem.dm, unknown: openRem.unknown, virtual: true,
    }];
    // §13.11 (closed events only): the closing count is the pool's final reading
    // (C1) and a pool with none counts as fully eaten at the close (C3).
    let rows = [];
    for (const check of checks) {
      const rem = remainingAtCheck(check, key);
      if (rem) rows.push({ check, rem });
    }
    let closing = null;
    if (dateOut) {
      // C1/C3: readings dated after the close date are left out.
      rows = rows.filter(row => row.check.date <= dateOut);
      for (const row of rows) {
        if (row.check.isCloseReading === true && row.check.date === dateOut) closing = row;
      }
      if (closing && !closing.check.time) {
        // C1: an untimed closing count comes after every other reading of the close date.
        rows = rows.filter(row => row !== closing).concat(closing);
      } else if (closing) {
        // C1: readings that sort after a timed closing count are left out.
        rows = rows.slice(0, rows.indexOf(closing) + 1);
      }
    }
    for (const row of rows) {
      const { check, rem } = row;
      const prev = anchors[anchors.length - 1];
      let at = { date: check.date, time: check.time, ...feedReadingAllocationInstant(check, openDate, openTime) };
      // A closing count placed last must not read before the readings it follows.
      if (row === closing && at.stamp < prev.stamp) at = { date: prev.date, time: prev.time, stamp: prev.stamp, ms: prev.ms };
      anchors.push({
        date: at.date, time: at.time, stamp: at.stamp, ms: at.ms,
        dm: rem.dm, unknown: rem.unknown, virtual: false, check,
      });
    }
    if (dateOut && !closing) {
      // C3: no closing count, so everything delivered counts as eaten by the close.
      const prev = anchors[anchors.length - 1];
      const closeStamp = rowInstant(dateOut, closeTime);
      const closeMs = localInstantMs(dateOut, closeTime);
      const late = prev.stamp > closeStamp;
      anchors.push({
        date: late ? prev.date : dateOut, time: late ? prev.time : closeTime,
        stamp: late ? prev.stamp : closeStamp, ms: late ? prev.ms : closeMs,
        dm: 0, unknown: false, virtual: false, synthetic: true,
      });
    }
    readingsByKey.set(key, anchors);
    const keySpans = [];
    spansByKey.set(key, keySpans);
    const last = anchors[anchors.length - 1];
    finalDmByKey.set(key, last.unknown ? null : last.dm);
    for (let i = 0; i + 1 < anchors.length; i += 1) {
      const part = intervalIntake(key, anchors[i], anchors[i + 1]);
      keySpans.push({
        key,
        startDate: anchors[i].date,
        startTime: anchors[i].time,
        endDate: anchors[i + 1].date,
        endTime: anchors[i + 1].time,
        startMs: anchors[i].ms,
        endMs: anchors[i + 1].ms,
        startStamp: anchors[i].stamp,
        endStamp: anchors[i + 1].stamp,
        dm: part.dm,
        unknown: part.unknown,
      });
    }
  }

  // §13.11 C6 (closed events only): hay recorded as carried to the next stay counts as moved, not eaten.
  let unattributedCarries = [];
  if (dateOut) {
    const carried = carriedOutByPool({ eventId, feedEntries, batchMap, identities, finalDmByKey, spansByKey });
    unattributedCarries = carried.unattributed;
    for (const [key, dm] of carried.byKey) subtractCarriedOut(spansByKey.get(key) || [], dm);
  }
  for (const spans of spansByKey.values()) poolSpans.push(...spans);

  const eventSpans = mergePoolSpans(poolSpans);
  return {
    identities, entries, checks, items, batches: batchMap, feedTypes: typeMap,
    opening, poolSpans, eventSpans, readingsByKey, closed: !!dateOut, unattributedCarries,
    input: { eventId, entries, checks, items, batches: batchMap, feedTypes: typeMap },
  };
}

/**
 * §13.11 C6.1: the carried-out DM of each pool of a closed event. A legacy Move-wizard carry is a delivery
 * on the next stay with sourceEventId = this event, no transferId and no pool_* kind; the old stay has no
 * removal row for it. Pool-transfer pairs (pool_removal / pool_carry) are already netted in the deliveries
 * and are never read here. Attribution order: the carry's own location, the only pool of that feed type, the
 * one pool whose final reading equals the amount, the one pool whose final reading is 0.
 * 5. Else (rev 7, C6.6) the carry is split across this event's pools of that feed type in proportion to
 *    their final readings, or, when all of those are 0, in proportion to their eaten-before-carry amounts.
 * Returns { byKey: Map<poolKey, dm>, unattributed: row[] } (unattributed = nothing to subtract from).
 */
function carriedOutByPool({ eventId, feedEntries, batchMap, identities, finalDmByKey, spansByKey }) {
  const byKey = new Map();
  const unattributed = [];
  const rows = (feedEntries || []).filter(row => row.sourceEventId === eventId && row.eventId !== eventId
    && !row.transferId && row.kind !== 'pool_carry' && row.kind !== 'pool_removal' && row.entryType !== 'removal');
  for (const row of rows) {
    const snap = feedSnapshot(row, batchMap);
    const qty = Number(row.quantity);
    const dm = snap.feedTypeId ? dmKg(finite(qty) ? qty : NaN, snap) : null;
    if (dm == null || !(dm > 0)) { unattributed.push(row); continue; }
    const ofType = [...identities.entries()].filter(([, id]) => id.feedTypeId === snap.feedTypeId);
    const only = list => (list.length === 1 ? list[0][0] : null);
    const key = only(ofType.filter(([, id]) => id.locationId === row.locationId))
      ?? only(ofType)
      ?? only(ofType.filter(([k]) => { const v = finalDmByKey.get(k); return v != null && Math.abs(v - dm) < 1e-6; }))
      ?? only(ofType.filter(([k]) => finalDmByKey.get(k) === 0));
    if (key != null) {
      byKey.set(key, (byKey.get(key) || 0) + dm);
      continue;
    }
    // C6.6: split the unmatched carry; shares sum to dm, and nothing is subtracted when no weight is positive.
    const shares = splitUnmatchedCarry(ofType.map(([k]) => k), dm, finalDmByKey, spansByKey);
    if (!shares.size) { unattributed.push(row); continue; }
    for (const [k, share] of shares) byKey.set(k, (byKey.get(k) || 0) + share);
  }
  return { byKey, unattributed };
}

/** Eaten-before-carry of a pool: the DM of its spans (delivered - final reading), never below 0. */
function poolEatenDm(spans) {
  let sum = 0;
  for (const span of spans || []) {
    if (span.unknown || span.dm == null) continue;
    sum += Math.max(0, span.dm);
  }
  return sum;
}

/**
 * C6.6 (rev 7): shares of an unmatched legacy carry over the candidate pools of its feed type.
 * (a) by final reading when any is above 0; (b) else by eaten-before-carry; (c) else nothing.
 * Returns Map<poolKey, shareDm>.
 */
function splitUnmatchedCarry(keys, dm, finalDmByKey, spansByKey) {
  const shares = new Map();
  if (!keys.length) return shares;
  let weights = keys.map((k) => {
    const v = finalDmByKey.get(k);
    return v != null && Number.isFinite(v) ? Math.max(0, v) : 0;
  });
  let total = weights.reduce((sum, w) => sum + w, 0);
  if (!(total > 0)) {
    weights = keys.map(k => poolEatenDm(spansByKey.get(k)));
    total = weights.reduce((sum, w) => sum + w, 0);
  }
  if (!(total > 0)) return shares;
  keys.forEach((k, i) => { if (weights[i] > 0) shares.set(k, dm * weights[i] / total); });
  return shares;
}

/** §13.11 C6.2: take carried-out DM off a pool's spans from the last (nearest the close) backward, never below 0 per span. */
function subtractCarriedOut(spans, carriedDm) {
  let left = carriedDm;
  for (let i = spans.length - 1; i >= 0 && left > 0; i -= 1) {
    const span = spans[i];
    if (span.unknown || span.dm == null) continue;
    const take = Math.min(span.dm, left);
    span.dm -= take;
    left -= take;
  }
}

function mergePoolSpans(poolSpans) {
  const groups = new Map();
  for (const span of poolSpans) {
    const id = `${span.startStamp}|${span.endStamp}`;
    const cur = groups.get(id) || {
      startDate: span.startDate, startTime: span.startTime,
      endDate: span.endDate, endTime: span.endTime,
      startMs: span.startMs, endMs: span.endMs,
      startStamp: span.startStamp, endStamp: span.endStamp,
      dm: 0, unknown: false,
    };
    if (span.unknown || span.dm == null) cur.unknown = true;
    else if (!cur.unknown) cur.dm += span.dm;
    groups.set(id, cur);
  }
  return [...groups.values()].sort((a, b) => a.startStamp.localeCompare(b.startStamp) || a.endStamp.localeCompare(b.endStamp));
}

function poolHoldsOnDate(history, input, key, date) {
  const after = replayFeedPools(input, { through: rowInstant(date, '23:59:59.999') });
  const pool = after.get(key);
  return !!pool && (pool.m == null || pool.m !== 0 || (pool.q != null && pool.q !== 0));
}

/**
 * Measured hay status for one event on one date (F1 / Al1).
 * OI-0285 B: an `unknown` day carries `pendingCheck: true` when the only reason
 * is that a pool still holds feed past its latest reading (no feed check since —
 * nothing to measure yet). A span with a missing unit / DM stays plain unknown.
 * Callers that do not read `pendingCheck` see the same result as before.
 * @returns {{ kind: 'none' } | { kind: 'measured', dmKg: number } | { kind: 'unknown', pendingCheck: boolean }}
 */
export function f1MeasuredHayOnEventDay(args) {
  return passMemo('f1MeasuredHay', metricsPassActive() ? `${hayArgsKey(args)}|${args.date}` : null,
    () => computeF1MeasuredHayOnEventDay(args));
}

function computeF1MeasuredHayOnEventDay(args) {
  const { date } = args;
  const spans = f1HaySpans(args);
  if (!spans.identities.size) return { kind: 'none' };
  const history = poolHistory(spans.input);
  let dmKg = 0;
  let measured = 0;
  let active = 0;
  let unknown = false;
  let hardUnknown = false; // OI-0285 B: a missing unit / DM, not just "no check yet"
  for (const key of spans.identities.keys()) {
    const readings = (spans.readingsByKey.get(key) || []).map(row => ({ date: row.date, time: row.time }));
    // §13.11: on a closed event every pool ends on a final reading (the closing count, or 0 left at
    // the close), so no later reading is needed to measure its last days; nothing is held after it.
    if (spans.closed && readings.length) readings.push({ date: '2999-12-31', time: null });
    const shares = elapsedDayShares(readings, date);
    const holds = poolHoldsOnDate(history, spans.input, key, date);
    if (!shares) {
      if (holds) unknown = true;
      continue;
    }
    active += 1;
    const poolSpans = spans.poolSpans.filter(span => span.key === key);
    let value = 0;
    let partUnknown = false;
    for (const { index, share } of shares) {
      // elapsedDayShares indexes intervals between the pool's readings, which
      // match poolSpans in the same order (virtual open + checks that include
      // this pool).
      const span = poolSpans[index];
      if (!span && spans.closed && index === poolSpans.length) continue; // after the final reading
      if (!span || span.unknown || span.dm == null) { partUnknown = true; break; }
      value += span.dm * share;
    }
    if (partUnknown) {
      unknown = true;
      hardUnknown = true;
      continue;
    }
    measured += 1;
    dmKg += value;
  }
  if (unknown) return { kind: 'unknown', pendingCheck: !hardUnknown };
  if (active === 0) return holdsAny(spans, date) ? { kind: 'unknown', pendingCheck: true } : { kind: 'none' };
  if (measured !== active) return { kind: 'unknown', pendingCheck: false };
  return { kind: 'measured', dmKg };
}

function holdsAny(spans, date) {
  const history = poolHistory(spans.input);
  for (const key of spans.identities.keys()) {
    if (poolHoldsOnDate(history, spans.input, key, date)) return true;
  }
  return false;
}

/** How event-level daily hay treats days whose only open windows are no_pasture.
 * Locations F1 does not set this; it keeps Mx-a (grazing windows only).
 * - 'span-fallback' (al1EventDayAllocation default): include those days only
 *   when the span has no grazing day (all-no_pasture / OI-0256 Mt1). Mixed
 *   spans keep hay on grazing days only (pending Tim).
 * - 'always': also spread hay onto no_pasture-only days in a mixed span.
 */
export const NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK = 'span-fallback';
export const NO_PASTURE_ONLY_DAY_HAY_ALWAYS = 'always';

/**
 * #541 Ch1: paddock windows open on `date`, plus (on the event close date) the
 * windows that close then at or after the close time — they graze the close
 * day up to the close. Mid-event sub-moves stay day-granular (R6).
 */
export function eventWindowsOnDate(paddockWindows, { eventId, date, dateOut, closeTime }) {
  const open = openPaddockWindowsOnDate(paddockWindows, { eventId, date });
  if (!dateOut || date !== dateOut) return open;
  const ids = new Set(open.map(pw => pw.id));
  for (const pw of paddockWindows || []) {
    if (pw.eventId !== eventId || ids.has(pw.id) || pw.dateClosed !== date) continue;
    if ((pw.dateOpened || '9999-12-31') > date) continue;
    if (pw.timeClosed && closeTime && pw.timeClosed < closeTime) continue;
    open.push(pw);
  }
  return open;
}

/**
 * #579 / OI-0287: pasture kg to carry from a closing event's hay-over-need on
 * the move day to the new event's pasture, for one moved group. Pure; never
 * mutates the day records. 0 when the surplus or the deficit is missing, hay
 * is unknown, the destination day is not counted, or the destination is
 * no_pasture-only.
 */
export function moveDayCarryKg({ fromDay, toDay, fromShare, toShare, toEventOpen } = {}) {
  if (!fromDay || !toDay) return 0;
  if (fromDay.kind === 'unknown') return 0;
  const toCounted = !(toDay.kind === 'unknown' && !(toDay.pendingCheck && toEventOpen));
  if (!toCounted) return 0;
  if (toDay.noPastureOnly || !(toDay.grazing && toDay.grazing.length)) return 0;
  const hayOver = Number(fromDay.hayOver) || 0;
  const pasture = Number(toDay.pasture) || 0;
  const fs = Number(fromShare) || 0;
  const ts = Number(toShare) || 0;
  if (!(hayOver > 0) || !(pasture > 0) || !(fs > 0) || !(ts > 0)) return 0;
  const carry = Math.min(hayOver * fs, pasture * ts);
  return carry > 0 ? carry : 0;
}

const allocCache = new WeakMap();

/**
 * #541 R1–R5 + Ch1: one event-wide pasture / hay allocation that every surface
 * reads (Locations F1, past blocks, past event sheet, Period totals, Home,
 * MAP-1, DMI-8 Actual bars, OI-0280, stored-feed eaten).
 *
 * Timeline: the event open instant → the close instant (Ch1: close time; an
 * untimed close counts 0 h) or the end of `through` for an open event, cut at
 * local midnights (R5: the open day counts from its open time on every path).
 * Need(d) = full-day demand(d) × the day's share inside the timeline.
 * Each pool's known hay spans (R3: an empty pool starts at its first delivery)
 * are spread over their own overlap with each day by need on grazing days
 * (Sp-f per pool, Mx-a), then summed per day (R2, sweep-line: no demand is
 * counted twice when spans of different pools overlap). Per day:
 * pasture = max(0, need − hay) on grazing days (0 on no_pasture-only days, Mt1);
 * hayOverNeed = max(0, hay − need), reported, never netted.
 * Per paddock window on a day: × its effective-area share among grazing
 * windows, or among flagged windows on a no_pasture-only day (#569 / MAP-2
 * `stripShareForLocation`).
 *
 * `demandByDate` = the day amount per date (part B: each group window's kg ×
 * its presence that day inside the event span; ruling 2). `noPastureOnlyDayHay` is the OI-0260 event-chart
 * option. Locations and MAP-2 use 'span-fallback' so a flagged-only event
 * assigns hay to its no_pasture-only days (#569). Mixed days stay Mx-a.
 * Cached per pass, and per `demandByDate` object outside a pass.
 * @returns {{ dates: string[], byDate: Map<string, object>, storedFeedDmiKg: number,
 *   hayOverNeedKg: number, pastureDmiKg: number, needKg: number, rates: object[],
 *   openMs: number|null, endMs: number|null }}
 */
export function eventDmiAllocation(args = {}) {
  const key = allocKey(args);
  const cacheHost = args.demandByDate && typeof args.demandByDate === 'object' ? args.demandByDate : null;
  return passMemo('eventDmiAllocation', metricsPassActive() ? key : null, () => {
    if (!cacheHost) return computeEventDmiAllocation(args);
    let bucket = allocCache.get(cacheHost);
    if (!bucket) { bucket = new Map(); allocCache.set(cacheHost, bucket); }
    if (!bucket.has(key)) bucket.set(key, computeEventDmiAllocation(args));
    return bucket.get(key);
  });
}

function allocKey(a = {}) {
  return `${hayArgsKey(a.hayArgs || {})}|${a.dateOut ?? null}|${a.closeTime ?? null}|${a.through ?? null}`
    + `|${ref(a.demandByDate)}|${ref(a.paddockWindows)}|${ref(a.locationsById)}|${a.noPastureOnlyDayHay ?? null}`;
}

function computeEventDmiAllocation({
  hayArgs = {},
  dateOut = null,
  closeTime = null,
  through = null,
  demandByDate = new Map(),
  paddockWindows = [],
  locationsById = new Map(),
  noPastureOnlyDayHay = null,
} = {}) {
  const out = {
    dates: [], byDate: new Map(), storedFeedDmiKg: 0, hayOverNeedKg: 0, pastureDmiKg: 0, needKg: 0,
    rates: [], openMs: null, endMs: null,
  };
  const { eventId, openDate } = hayArgs;
  const lastDate = dateOut || through;
  if (!eventId || !openDate || !lastDate || lastDate < openDate) return out;
  // Brief §3.6 E @ 9af54f04, card t2166s8658: a missing event open or close
  // time is DEFAULT_UNTIMED_TIME (noon), so that day counts half. The event
  // open anchor (hayArgs.openTime) takes the noon default too (Design review
  // comment 4335 on PR #707). The hay-span pool anchors inside
  // computeF1HaySpans are unchanged (rowInstant midnight; DMI-5, OI-0309).
  const openMs = localInstantMs(openDate, hayArgs.openTime || untimedClock());
  const endMs = dateOut
    ? localInstantMs(dateOut, closeTime || untimedClock())
    : localDayEndMs(through);
  out.openMs = openMs;
  out.endMs = endMs;
  const demandOf = date => Number(demandByDate.get?.(date) ?? demandByDate[date] ?? 0) || 0;

  const days = [];
  for (let date = openDate, n = 0; date <= lastDate && n < 2000; date = addDays(date, 1), n += 1) {
    const dayStart = localDayStartMs(date);
    const dayEnd = localDayEndMs(date);
    const len = dayEnd - dayStart;
    const from = Math.max(dayStart, openMs);
    const to = Math.min(dayEnd, endMs);
    const frac = to > from && len > 0 ? (to - from) / len : 0;
    // Part B (ruling 6, set 2 wiring): amounts use every strip with hours on
    // the day (the old strip on a sub-move day to its close instant).
    const open = paddockWindowsWithHoursOnDate(paddockWindows, { eventId, date, dateOut: dateOut ?? null, closeTime: closeTime ?? null });
    const grazing = open.filter(isGrazingPaddockWindow);
    const flagged = open.filter(pw => !isGrazingPaddockWindow(pw));
    const noPastureOnly = !grazing.length && open.length > 0;
    // Grazing days (including mixed): share among grazing windows (Mx-a).
    // Flagged-only days: share among flagged windows (MAP-2 stripShareForLocation).
    const sharePool = noPastureOnly ? flagged : grazing;
    // Ruling 6: hours per strip, then the area share inside overlapping strips.
    const shares = paddockWindowDayShares(sharePool, date, pw => effectiveAreaHa(pw, locationsById), { dateOut: dateOut ?? null, closeTime: closeTime ?? null });
    const shareByPw = new Map();
    sharePool.forEach((pw) => { shareByPw.set(pw.id, shares.get(pw) || 0); });
    // Part B (ruling 2): demandByDate is the day amount (each group's kg times
    // its own presence that day, cut to this event's span), so it is not
    // multiplied by the event fraction again; a day with no event time has none.
    const demand = frac > 0 ? demandOf(date) : 0;
    const day = {
      date, dayStart, dayEnd, len, from, to, frac, demand,
      need: demand, hay: 0, pasture: 0, hayOver: 0,
      grazing, flagged, noPastureOnly, shareByPw, kind: 'none', pendingCheck: false,
    };
    days.push(day);
    out.dates.push(date);
    out.byDate.set(date, day);
  }

  // §13.11: the hay readings of a closed event are cut at its close.
  const closedHayArgs = dateOut ? { ...hayArgs, dateOut, closeTime } : hayArgs;
  const spans = f1HaySpans(closedHayArgs);
  const includeAlways = noPastureOnlyDayHay === NO_PASTURE_ONLY_DAY_HAY_ALWAYS;
  const includeFallback = noPastureOnlyDayHay === NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK;
  for (const span of spans.poolSpans || []) {
    if (span.unknown || span.dm == null || !(span.dm > 0)) continue;
    const grazingParts = [];
    const npParts = [];
    for (const day of days) {
      if (!(day.demand > 0)) continue;
      const ov = Math.min(span.endMs, day.to) - Math.max(span.startMs, day.from);
      if (!(ov > 0)) continue;
      // Ruling 14: the day's need accrues evenly over the event-present
      // interval [from, to] (an approximation inside a handoff day; per-day
      // and per-event totals stay exact).
      const w = day.demand * ov / (day.to - day.from);
      if (day.grazing.length) grazingParts.push({ day, w });
      else if (day.noPastureOnly) npParts.push({ day, w });
    }
    const useNp = includeAlways || (includeFallback && grazingParts.length === 0);
    const parts = useNp ? grazingParts.concat(npParts) : grazingParts;
    const total = parts.reduce((sum, part) => sum + part.w, 0);
    if (!(total > 0)) continue;
    const rate = span.dm / total;
    out.rates.push({ startMs: span.startMs, endMs: span.endMs, rate, includeNoPasture: useNp });
    for (const part of parts) part.day.hay += part.w * rate;
  }

  const kindOf = spans.identities.size
    ? date => f1MeasuredHayOnEventDay({ ...closedHayArgs, date })
    : () => ({ kind: 'none' });
  for (const day of days) {
    const info = kindOf(day.date);
    day.kind = info.kind;
    day.pendingCheck = !!info.pendingCheck;
    // Float tidy (1e-9 kg): spreading by need × overlap / day length leaves
    // ulp noise (180 → 179.99999999999997) that would leak into exact readings.
    day.hay = tidyKg(day.hay);
    day.need = tidyKg(day.need);
    day.pasture = day.grazing.length ? Math.max(0, day.need - day.hay) : 0;
    day.hayOver = Math.max(0, day.hay - day.need);
    out.storedFeedDmiKg += day.hay;
    out.hayOverNeedKg += day.hayOver;
    out.needKg += day.need;
    if (day.kind !== 'unknown') out.pastureDmiKg += day.pasture;
  }
  return out;
}

/**
 * #541 R2 elementary slices: need, hay, per-day-floored pasture and hay over
 * need of one allocation between two instants (OI-0280 cuts its window inside
 * a day). Per day: slice need = demand × hours / day hours; slice hay = Σ pool
 * span rate × slice need inside that span. Days whose kind is in `skipKinds`
 * are left out. Returns per-day rows too.
 */
function tidyKg(x) {
  return Number.isFinite(x) ? Math.round(x * 1e9) / 1e9 : x;
}

export function eventAllocationSlice(alloc, fromMs, toMs, { skipKinds = ['unknown'] } = {}) {
  const rows = [];
  let need = 0, hay = 0, pasture = 0, hayOver = 0, days = 0;
  for (const date of alloc?.dates || []) {
    const day = alloc.byDate.get(date);
    if (skipKinds.includes(day.kind)) continue;
    const a = Math.max(day.from, fromMs);
    const b = Math.min(day.to, toMs);
    if (!(b > a)) continue;
    const present = day.to - day.from;
    const dayNeed = present > 0 ? day.demand * (b - a) / present : 0;
    let dayHay = 0;
    if (day.grazing.length || day.noPastureOnly) {
      for (const r of alloc.rates) {
        if (!day.grazing.length && !r.includeNoPasture) continue;
        const ov = Math.min(b, r.endMs) - Math.max(a, r.startMs);
        if (ov > 0 && present > 0) dayHay += r.rate * day.demand * ov / present;
      }
    }
    const dayPasture = day.grazing.length ? Math.max(0, dayNeed - dayHay) : 0;
    const frac = (b - a) / day.len;
    rows.push({ date, need: dayNeed, hay: dayHay, pasture: dayPasture, hayOver: Math.max(0, dayHay - dayNeed), frac, day });
    need += dayNeed; hay += dayHay; pasture += dayPasture; hayOver += Math.max(0, dayHay - dayNeed); days += frac;
  }
  return { need, hay, pasture, hayOver, days, rows };
}

/**
 * OI-0260 event-level daily hay/pasture for the DMI-8 bars and stored-feed
 * eaten. #541: read from the one event-wide allocation (`eventDmiAllocation`),
 * not per span. Kind follows f1MeasuredHayOnEventDay (measured / unknown /
 * none). `noPastureOnlyDayHay` (default 'span-fallback') is the event-chart
 * switch for no_pasture-only days. `dateOut` / `closeTime` / `through` set the
 * timeline end (Ch1); without them the last of `dates` is the end of an open
 * timeline. No SQL.
 */
export function al1EventDayAllocation({
  date,
  dates = [],
  hayArgs,
  demandByDate = new Map(),
  paddockWindows = [],
  locationsById = new Map(),
  noPastureOnlyDayHay = NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK,
  dateOut = null,
  closeTime = null,
  through = null,
} = {}) {
  const metricDates = dates.length ? dates : [date];
  const last = metricDates.reduce((max, d) => (d > max ? d : max), metricDates[0]);
  const alloc = eventDmiAllocation({
    hayArgs,
    dateOut,
    closeTime,
    through: dateOut ? null : (through || last),
    demandByDate,
    paddockWindows,
    locationsById,
    noPastureOnlyDayHay,
  });
  const day = alloc.byDate.get(date);
  const kind = day ? day.kind : f1MeasuredHayOnEventDay({ ...hayArgs, date }).kind;
  if (kind !== 'measured') return { kind, storedDmiKg: null, pastureDmiKg: null };
  if (!day) return { kind: 'measured', storedDmiKg: 0, pastureDmiKg: 0 };
  // Mt1: no_pasture-only days hold no pasture.
  return { kind: 'measured', storedDmiKg: day.hay, pastureDmiKg: day.noPastureOnly ? 0 : day.pasture };
}

registerCalc({
  name: 'FED-27',
  title: 'Hay Prorated by Demand at Close',
  category: 'feed',
  formula: 'hay_allocated(paddock, day) = delivered_minus_residual_dm_kg × (day_demand_share / total_span_demand)',
  description: 'Prorates delivered stored feed (minus residual at close) across event days and paddocks by daily herd demand.',
  inputs: [
    { name: 'args', type: 'object', unit: 'event feed allocation context' },
  ],
  output: { type: 'object', unit: 'kg DM by day/paddock' },
  source: 'GTHO rule',
  ruling: 'F1 close allocation (f1-close-allocation.js) — closing count is final; carried hay moves, not eaten.',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['Locations', 'Dashboard — Event detail', 'Feed Budget'],
  primitives: ['time.presence', 'windows.span', 'feed.dmKg', 'area.effectiveHa'],
  example: { inputs: {"eventId": "ev", "openDate": "2026-11-01", "feedEntries": [{"id": "fe", "eventId": "ev", "locationId": "C", "date": "2026-11-01", "time": "00:00", "quantity": 4, "weightPerUnitKgSnapshot": 500, "dmPctSnapshot": 85, "kind": "inventory_feeding", "feedTypeId": "hay"}], "feedChecks": [{"id": "fc0", "eventId": "ev", "date": "2026-11-05", "time": "00:00", "isCloseReading": false}], "feedCheckItems": [{"id": "fci0", "feedCheckId": "fc0", "locationId": "C", "feedTypeId": "hay", "remainingQuantity": 3, "weightPerUnitKgSnapshot": 500, "dmPctSnapshot": 85}]}, output: { poolSpans: [{ key: 'ev|C|hay', startDate: '2026-11-01', endDate: '2026-11-05', dm: 425, unknown: false }], eventSpans: [{ startDate: '2026-11-01', endDate: '2026-11-05', dm: 425, unknown: false }], closed: false } },
  connector: { tools: ['herd_intake'] },
  fn: (args) => f1HaySpans(args),
});
