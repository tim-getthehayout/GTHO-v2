/**
 * @file The one time module (CALC_PRIMITIVES_FRAMEWORK brief §3 S1–S10, §4).
 *
 * Every calc that turns a start and a stop into hours, day fractions or a day
 * count calls these functions; none writes the math again (gate test
 * tests/unit/calc-primitives-gate.test.js).
 *
 * - S1 one clock: instants are the stored date + time read in the farm's zone
 *   (operations.timezone). Each function takes an optional { tz }; without it
 *   the active zone is used: a withZone() scope (connector, per request), else
 *   the client module default (set from the active operation), else the
 *   device zone.
 * - S2 one default: a missing clock is DEFAULT_UNTIMED_TIME (12:00 noon,
 *   Tim card t2166s8658), for starts, stops and feed rows alike.
 * - S3 durations are elapsed time split per local day; each day is divided
 *   by its own length (a 23 h or 25 h DST day fully present counts 1.0).
 * - S8 calendar arithmetic (addDays, eachDate, day counts) has no clock and
 *   no zone.
 *
 * Pure and store-free. Zone math uses Intl offsets for an explicit zone
 * (one cached formatter per zone, a per-(date, zone) day-bounds table).
 */

/** Tim card t2166s8658: "Assume 12 noon when no time is entered, so the day counts as half". */
export const DEFAULT_UNTIMED_TIME = '12:00';

// The one place every path reads the untimed clock from (duration, ordering,
// clamps). Tests may swap it to prove there is no second copy (spec §6.4).
let untimedClockValue = DEFAULT_UNTIMED_TIME;
/** S2: the clock a missing time resolves to (DEFAULT_UNTIMED_TIME). */
export function untimedClock() {
  return untimedClockValue;
}
/** Test hook: swap the untimed clock; null restores DEFAULT_UNTIMED_TIME. */
export function _setUntimedClockForTests(clock) {
  untimedClockValue = clock || DEFAULT_UNTIMED_TIME;
}

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;

let defaultZone = null;
let scopedZone = null;
let zoneEpoch = 0;

// The device zone is cached: building Intl.DateTimeFormat() on every call made
// every no-farm-zone day-bounds / instant call slow (Design review, Dec 13).
// It is re-read only when process.env.TZ changes (a cheap string compare;
// in the browser, where process is undefined, the zone is read once per
// session, so changing the device zone mid-session needs a page reload).
let deviceZoneCache = null;
let deviceZoneTzEnv;
function tzEnvValue() {
  const p = globalThis.process;
  return p && p.env ? p.env.TZ : undefined;
}

/** The device's IANA zone (cached; re-read when process.env.TZ changes). */
export function deviceZone() {
  const env = tzEnvValue();
  if (deviceZoneCache !== null && env === deviceZoneTzEnv) return deviceZoneCache;
  let tz;
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    tz = 'UTC';
  }
  deviceZoneCache = tz;
  deviceZoneTzEnv = env;
  return tz;
}

/** Test hook: forget the cached device zone. */
export function __resetDeviceZoneCacheForTests() {
  deviceZoneCache = null;
  deviceZoneTzEnv = undefined;
}

const validZones = new Map();
/** True for a zone Intl accepts. */
export function isValidZone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  if (validZones.has(tz)) return validZones.get(tz);
  let ok;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(0);
    ok = true;
  } catch {
    ok = false;
  }
  validZones.set(tz, ok);
  return ok;
}

/**
 * S1: the farm zone from an operation row. A null or invalid
 * operations.timezone falls back to the device zone, known: false, flagged
 * 'farm-timezone-not-set' (the connector's flag).
 * @returns {{ tz: string, known: boolean, flags: string[] }}
 */
export function farmZone(operation, device = deviceZone()) {
  const tz = operation?.timezone;
  if (isValidZone(tz)) return { tz, known: true, flags: [] };
  return { tz: isValidZone(device) ? device : 'UTC', known: false, flags: ['farm-timezone-not-set'] };
}

/**
 * Client module default (the active operation's zone). Returns true when the
 * zone changed; the caller then drops any metric memo (store.js does).
 */
export function setDefaultZone(tz) {
  const next = isValidZone(tz) ? tz : null;
  if (next === defaultZone) return false;
  defaultZone = next;
  // M4b: the epoch bump is redundant-but-kept. store.js notify('operations')
  // calls syncFarmZone and then bumpMetricsStoreVersion on every operations
  // change, so the metric memo is dropped even without this bump. It is kept
  // so any caller of setDefaultZone outside the store also invalidates keys
  // that include the epoch.
  zoneEpoch += 1;
  return true;
}

/** The client module default, or null when none is set. */
export function getDefaultZone() {
  return defaultZone;
}

/** Bumps whenever the module default changes (memo keys may include it). */
export function zoneEpochValue() {
  return zoneEpoch;
}

/** The zone a call uses: explicit tz, else the withZone scope, else the module default, else the device. */
export function activeZone(tz) {
  if (tz) return tz;
  if (scopedZone) return scopedZone;
  if (defaultZone) return defaultZone;
  return deviceZone();
}

/**
 * Run a synchronous computation with an explicit zone (the connector passes
 * the farm zone per request this way; nothing inside can interleave with
 * another request because the callback is synchronous).
 */
export function withZone(tz, fn) {
  const prior = scopedZone;
  scopedZone = isValidZone(tz) ? tz : null;
  try {
    const out = fn();
    // The scope must stay synchronous (Design condition): an async callback
    // would leave its awaited part outside the zone and could leak into
    // another request.
    if (out && typeof out.then === 'function') throw new TypeError('withZone callback must be synchronous');
    return out;
  } finally {
    scopedZone = prior;
  }
}

const formatters = new Map();
function formatter(tz) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

/** Wall-clock parts of an instant in a zone. */
function wallParts(ms, tz) {
  const out = { y: 0, m: 0, d: 0, h: 0, mi: 0, s: 0 };
  for (const p of formatter(tz).formatToParts(new Date(ms))) {
    if (p.type === 'year') out.y = Number(p.value);
    else if (p.type === 'month') out.m = Number(p.value);
    else if (p.type === 'day') out.d = Number(p.value);
    else if (p.type === 'hour') out.h = Number(p.value) % 24;
    else if (p.type === 'minute') out.mi = Number(p.value);
    else if (p.type === 'second') out.s = Number(p.value);
  }
  return out;
}

/** Zone offset (ms, local − UTC) at an instant. */
function offsetAt(ms, tz) {
  const whole = Math.floor(ms / 1000) * 1000;
  const p = wallParts(whole, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - whole;
}

/**
 * Instant (ms) of a wall-clock time in a zone. A time in the spring-forward
 * gap moves forward (as the JS local constructor does); a repeated fall-back
 * time takes its first occurrence.
 */
function wallToMs(y, m, d, h, mi, s, frac, tz) {
  const guess = Date.UTC(y, m - 1, d, h, mi, s, frac);
  const t1 = guess - offsetAt(guess, tz);
  const t2 = guess - offsetAt(t1, tz);
  if (t1 === t2) return t1;
  const fits = (t) => {
    const p = wallParts(t, tz);
    return p.y === y && p.m === m && p.d === d && p.h === h && p.mi === mi;
  };
  const f1 = fits(t1);
  const f2 = fits(t2);
  if (f1 && f2) return Math.min(t1, t2);
  if (f1) return t1;
  if (f2) return t2;
  return Math.max(t1, t2);
}

function parseDate(date) {
  const m = DATE_RE.exec(String(date || ''));
  if (!m) return null;
  const month = Number(m[2]);
  const day = Number(m[3]);
  // A month outside 1–12 or a day outside 1–31 is not a date (it must not roll over silently).
  // A day past the month's length (02-30) still rolls over, as Date parsing did before.
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { y: Number(m[1]), m: month, d: day };
}

function parseClock(time) {
  const text = time == null ? '' : String(time).trim();
  const clock = text || untimedClock();
  const [hh = '0', mm = '0', rest = '0'] = clock.split(':');
  const [ss = '0', fr = '0'] = String(rest).split('.');
  return {
    h: Number(hh) || 0,
    mi: Number(mm) || 0,
    s: Number(ss) || 0,
    frac: Number(('0.' + fr).slice(0, 5)) * 1000 || 0,
  };
}

const boundsCache = new Map();
const BOUNDS_CACHE_MAX = 50_000;

/**
 * Farm-local day bounds of YYYY-MM-DD: { startMs, endMs, hours } (hours is 23,
 * 24 or 25 across DST).
 */
export function localDayBounds(date, { tz } = {}) {
  const zone = activeZone(tz);
  const key = zone + '|' + String(date).slice(0, 10);
  let b = boundsCache.get(key);
  if (b) return b;
  const p = parseDate(date);
  if (!p) return { startMs: NaN, endMs: NaN, hours: NaN };
  const next = new Date(Date.UTC(p.y, p.m - 1, p.d + 1));
  const startMs = wallToMs(p.y, p.m, p.d, 0, 0, 0, 0, zone);
  const endMs = wallToMs(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, 0, 0, zone);
  b = { startMs, endMs, hours: (endMs - startMs) / MS_PER_HOUR };
  if (boundsCache.size >= BOUNDS_CACHE_MAX) boundsCache.clear();
  boundsCache.set(key, b);
  return b;
}

/** Local midnight (ms) of a date in the farm zone. */
export function localDayStartMs(date, opts = {}) {
  return localDayBounds(date, opts).startMs;
}

/** Local midnight (ms) of the following date in the farm zone. */
export function localDayEndMs(date, opts = {}) {
  return localDayBounds(date, opts).endMs;
}

/** Real hours in the farm-local day (24, or 23 / 25 across DST). */
export function localHoursInDay(date, opts = {}) {
  return localDayBounds(date, opts).hours;
}

/**
 * Instant (ms) of a stored date + clock in the farm zone. A missing clock is
 * DEFAULT_UNTIMED_TIME (S2). Clocks may carry seconds and fractions.
 */
export function localInstantMs(date, time, { tz } = {}) {
  const zone = activeZone(tz);
  const p = parseDate(date);
  if (!p) return NaN;
  const c = parseClock(time);
  const b = localDayBounds(date, { tz: zone });
  const linear = b.startMs + c.h * MS_PER_HOUR + c.mi * 60_000 + c.s * 1000 + c.frac;
  // A day with no transition maps wall time linearly from midnight.
  if (b.hours === 24) return linear;
  return wallToMs(p.y, p.m, p.d, c.h, c.mi, c.s, c.frac, zone);
}

/** S2: { ms, timed } for a stored { date, time }; a missing time is DEFAULT_UNTIMED_TIME. */
export function resolveInstant({ date, time } = {}, { tz } = {}) {
  const timed = time != null && String(time).trim() !== '';
  return { ms: localInstantMs(date, timed ? time : untimedClock(), { tz }), timed };
}

/** The farm-local date (YYYY-MM-DD) of an instant. */
export function localDateOf(ms, { tz } = {}) {
  const p = wallParts(ms, activeZone(tz));
  const pad = (v) => String(v).padStart(2, '0');
  return p.y + '-' + pad(p.m) + '-' + pad(p.d);
}

/** The farm-local today. */
export function farmToday(tz, nowMs = Date.now()) {
  return localDateOf(nowMs, { tz: tz || undefined });
}

/** Real elapsed hours between two instants (0 when the span is empty). */
export function elapsedHours(startMs, endMs) {
  if (!(endMs > startMs)) return 0;
  return (endMs - startMs) / MS_PER_HOUR;
}

/** Hours of [startMs, endMs) inside one farm-local day. */
export function hoursOnDay(date, startMs, endMs, opts = {}) {
  const b = localDayBounds(date, opts);
  const from = Math.max(b.startMs, startMs);
  const to = Math.min(b.endMs, endMs);
  return to > from ? (to - from) / MS_PER_HOUR : 0;
}

/** Fraction (0–1) of one farm-local day inside [startMs, endMs). */
export function dayFraction(date, startMs, endMs, opts = {}) {
  const b = localDayBounds(date, opts);
  if (!(b.hours > 0)) return 0;
  const f = hoursOnDay(date, startMs, endMs, opts) / b.hours;
  return f >= 1 ? 1 : f;
}

/**
 * S3/S4: the span cut at farm-local midnights, one row per local day it
 * touches: [{ date, fraction, hours }], fraction = hours ÷ that day's length.
 */
export function dayFractions(startMs, endMs, { tz } = {}) {
  const zone = activeZone(tz);
  const out = [];
  if (!(endMs > startMs)) return out;
  let date = localDateOf(startMs, { tz: zone });
  for (let n = 0; n < 20000; n += 1) {
    const b = localDayBounds(date, { tz: zone });
    if (!(b.startMs < endMs)) break;
    const hours = hoursOnDay(date, startMs, endMs, { tz: zone });
    if (hours > 0) out.push({ date, fraction: Math.min(1, hours / b.hours), hours });
    date = addDays(date, 1);
  }
  return out;
}

/**
 * S3–S5 presence of one stay. open / close = { date, time } | null; a missing
 * time is the noon default; an open stay (no close) runs to the end of the
 * farm-local 'through' date (S5).
 * @returns {{ startMs: number, endMs: number, hours: number, days: number, byDate: Map<string, number> }}
 */
export function presence({ open, close = null, through = null, tz } = {}) {
  const empty = { startMs: NaN, endMs: NaN, hours: 0, days: 0, byDate: new Map() };
  if (!open?.date) return empty;
  const startMs = localInstantMs(open.date, open.time, { tz });
  let endMs;
  if (close?.date) endMs = localInstantMs(close.date, close.time, { tz });
  else if (through) endMs = localDayEndMs(through, { tz });
  else return empty;
  if (!(endMs > startMs)) return { ...empty, startMs, endMs };
  const byDate = new Map();
  let days = 0;
  for (const row of dayFractions(startMs, endMs, { tz })) {
    byDate.set(row.date, row.fraction);
    days += row.fraction;
  }
  return { startMs, endMs, hours: elapsedHours(startMs, endMs), days, byDate };
}

/** Presence days between two instants (each local day over its own length). */
export function presenceDaysBetween(startMs, endMs, { tz } = {}) {
  let days = 0;
  for (const row of dayFractions(startMs, endMs, { tz })) days += row.fraction;
  return days;
}

/**
 * The instant reached after 'days' presence days from startMs, walking
 * farm-local days each at its own length (a run-out projection at a per-day
 * rate). days <= 0 returns startMs.
 */
export function addPresenceDays(startMs, days, { tz } = {}) {
  const zone = activeZone(tz);
  if (!(days > 0) || !Number.isFinite(startMs)) return startMs;
  let left = days;
  let cur = startMs;
  let date = localDateOf(cur, { tz: zone });
  for (let n = 0; n < 200000; n += 1) {
    const b = localDayBounds(date, { tz: zone });
    const len = b.endMs - b.startMs;
    const avail = (b.endMs - cur) / len;
    if (left <= avail) return cur + left * len;
    left -= avail;
    cur = b.endMs;
    date = addDays(date, 1);
  }
  return cur;
}

// ---------------------------------------------------------------------------
// Calendar primitives (S8): date-only, no clock, no zone.
// ---------------------------------------------------------------------------

/** YYYY-MM-DD plus n calendar days (n may be negative). */
export function addDays(ymd, n) {
  const p = parseDate(ymd);
  if (!p) return 'NaN-NaN-NaN';
  const d = new Date(Date.UTC(p.y, p.m - 1, p.d + (Number(n) || 0)));
  const pad = (v) => String(v).padStart(2, '0');
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
}

/** Inclusive walk of calendar dates start..end (empty when end < start). */
export function eachDate(start, end) {
  const out = [];
  if (!start || !end || end < start) return out;
  for (let d = String(start).slice(0, 10), n = 0; d <= end && n < 20000; d = addDays(d, 1), n += 1) out.push(d);
  return out;
}

/** Calendar days from a to b, exclusive (same day = 0). */
export function calendarDaysBetween(a, b) {
  const pa = parseDate(a);
  const pb = parseDate(b);
  if (!pa || !pb) return NaN;
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / MS_PER_DAY);
}

/** S9 label count: calendar days touched, inclusive (Mar 4–9 = 6). Labels only. */
export function calendarDaysTouched(a, b) {
  const n = calendarDaysBetween(a, b);
  return Number.isFinite(n) ? n + 1 : NaN;
}

/** Test hook: clear the bounds cache and the module default. */
export function _resetTimeModule() {
  boundsCache.clear();
  __resetDeviceZoneCacheForTests();
  defaultZone = null;
  scopedZone = null;
  zoneEpoch += 1;
}
