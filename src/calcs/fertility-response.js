/**
 * @file OI-0300 phase A — Lagged NPK vs Pasture DM Eaten (FOR-7 & FOR-8).
 * Pure, store-free calculation module shared by the connector read
 * `paddock_fertility_response` and the Reports → Response tab.
 */
import { registerCalc, getCalcByName } from '../utils/calc-registry.js';
import { addDays, calendarDaysBetween, withZone } from './primitives/time.js';
import { residualCredit } from './primitives/hay-credit.js';
import { resolveFarmSeason } from './farm-season.js';
import { periodContaining } from './budget-period.js';
import { inMetricsPass } from './metrics-memo.js';
import { computeBaleNpk } from './bale-npk.js';
import { pickPreGraze } from './feed-forage.js';
import {
  computeLocationMetrics,
  eventAllocationForMetrics,
  filterMetricLocations,
  isManagementLocation,
  deriveEventStartDate,
} from '../features/events/rotation-calendar/location-metrics.js';
import { closeObservationForWindow } from '../features/events/rotation-calendar/readiness.js';

export const FERTILITY_RESPONSE_THRESHOLDS = Object.freeze({
  SUPPLEMENTED_CAUTION_PCT: 25,
  SUPPLEMENTED_EXCLUDED_PCT: 50,
  HAY_GAP_EXCLUDED_PCT: 25,
  MIN_PASTURE_DAYS: 7,
  MIN_VALID_FOR_MEDIAN: 3,
  MIN_VALID_FOR_CORRELATION: 5,
  FIXED_STAY_MIN_VISITS: 3,
  FIXED_STAY_TOLERANCE_DAYS: 1,
  READINGS_AGREE_MIN: 0.65,
  READINGS_AGREE_MAX: 1.35,
  DEFAULT_LAG_MONTHS: 12,
  MIN_LAG_MONTHS: 6,
  MAX_LAG_MONTHS: 24,
});

export const ASSUMPTION_BANNER =
  'Pasture DM eaten tracks forage availability only when animals are moved because grass is used up and hay is recorded on days it is fed. Comparisons are within one season across paddocks; soil, forage mix, rest, and weather differences are not controlled.';

export const CORRELATION_NOTE = 'One season, not proof.';

export const FLAG_LEGEND = Object.freeze({
  fixed_stay_suspected: 'Every visit in the season had a similar stay length (±1 day across 3+ visits); moves may be calendar-driven.',
  hay_record_gap: 'Missing hay reading or open event with feed out and no feed check (>25% of pasture days excludes the row).',
  supplemented: 'Stored feed exceeded 25% of DM eaten on grazing days (>50% excludes the row).',
  too_few_days: 'Fewer than 7 pasture grazing days in the season (row excluded).',
  weights_missing: 'One or more animal weight slices were missing (excluded if no known weight slice remains).',
  season_in_progress: 'Season has not ended yet; figures are partial and not yet comparable across paddocks.',
  no_area: 'Paddock has no usable area (row excluded).',
  no_pasture_days: 'No pasture grazing days in the season (row excluded).',
  small_sample: 'Fewer than 5 valid paddocks in the season (index needs ≥3; correlation needs ≥5).',
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidYmd(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function ymdClamped(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(Math.min(day, daysInMonth(year, month)))}`;
}

/**
 * Subtract `months` calendar months from a YYYY-MM-DD date, clamping to the
 * target month's last day (e.g. 2027-08-31 − 6 mo → 2027-02-28; 2024-08-31 − 6 mo → 2024-02-29).
 */
export function subtractMonthsClamped(dateStr, months) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const total = y * 12 + (m - 1) - months;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12 + 1;
  return ymdClamped(ny, nm, d);
}

/**
 * Resolve the target grazing season for the response view.
 * Precedence:
 *   1. Explicit season_start + season_end (both or neither, valid, end >= start)
 *   2. year (integer) — farm season whose start falls in that calendar year
 *   3. season: 'current' → season containing farm today; default / 'last_completed' → prior completed season
 */
export function resolveResponseSeason({ season_start, season_end, year, season } = {}, farmSettings, today) {
  const hasStart = season_start !== undefined && season_start !== null && season_start !== '';
  const hasEnd = season_end !== undefined && season_end !== null && season_end !== '';
  if (hasStart || hasEnd) {
    if (!hasStart || !hasEnd) {
      throw new Error('season_start and season_end must be provided together.');
    }
    if (!isValidYmd(season_start) || !isValidYmd(season_end)) {
      throw new Error('season_start and season_end must be valid YYYY-MM-DD dates.');
    }
    if (season_end < season_start) {
      throw new Error('season_end must be on or after season_start.');
    }
    return {
      start: season_start,
      end: season_end,
      in_progress: today < season_end,
      source: 'explicit',
    };
  }

  const def = resolveFarmSeason(farmSettings);
  if (year !== undefined && year !== null) {
    if (typeof year !== 'number' || !Number.isInteger(year) || year < 1900 || year > 2100) {
      throw new Error('year must be an integer between 1900 and 2100.');
    }
    const start = ymdClamped(year, def.startMonth, def.startDay);
    const wraps = def.endMonth < def.startMonth
      || (def.endMonth === def.startMonth && def.endDay < def.startDay);
    const end = ymdClamped(wraps ? year + 1 : year, def.endMonth, def.endDay);
    return {
      start,
      end,
      in_progress: today < end,
      source: 'year',
    };
  }

  const cur = periodContaining(today, def);
  if (season === 'current') {
    return {
      start: cur.start,
      end: cur.end,
      in_progress: today < cur.end,
      source: 'current',
    };
  }

  if (season !== undefined && season !== null && season !== 'last_completed') {
    throw new Error("season must be 'current' or 'last_completed'.");
  }

  const lastCompleted = today >= cur.end ? cur : periodContaining(addDays(cur.start, -1), def);
  return {
    start: lastCompleted.start,
    end: lastCompleted.end,
    in_progress: today < lastCompleted.end,
    source: 'last_completed',
  };
}

/** Step one farm season backward (delta = -1) or forward (delta = +1) from a season start date. */
export function stepResponseSeason(currentSeasonStart, delta, farmSettings, today) {
  const startYear = Number(currentSeasonStart.slice(0, 4)) + delta;
  return resolveResponseSeason({ year: startYear }, farmSettings, today);
}

/** Median of finite numeric values; null when fewer than minCount values. */
export function medianOf(values, minCount = FERTILITY_RESPONSE_THRESHOLDS.MIN_VALID_FOR_MEDIAN) {
  const nums = (values || []).filter((v) => Number.isFinite(v)).slice().sort((a, b) => a - b);
  if (nums.length < minCount) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

/** Pearson correlation r over [{ x, y }] pairs; null if fewer than minPairs or zero variance. */
export function pearsonCorrelation(pairs, minPairs = FERTILITY_RESPONSE_THRESHOLDS.MIN_VALID_FOR_CORRELATION) {
  const valid = (pairs || []).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
  if (valid.length < minPairs) return null;
  const n = valid.length;
  let sx = 0; let sy = 0;
  for (const p of valid) { sx += p.x; sy += p.y; }
  const mx = sx / n;
  const my = sy / n;
  let num = 0; let dx2 = 0; let dy2 = 0;
  for (const p of valid) {
    const dx = p.x - mx;
    const dy = p.y - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const denom = Math.sqrt(dx2 * dy2);
  if (!(denom > 0)) return null;
  return num / denom;
}

function minDate(a, b) {
  return a <= b ? a : b;
}

/**
 * Inspect the F1 allocation days for a paddock over [seasonStart, through] to derive:
 * - counted pasture dates (sorted, flagged-only excluded)
 * - pasture-day hay & pasture DM sums (flagged-only bale days excluded from both!)
 * - hay gap day counts (voided hay-unknown + open-event pending check)
 * - grazing visits (events with >=1 pasture day), stay lengths, rest days
 */
function inspectSeasonPastureDays(location, ctx, seasonStart, through, today) {
  const {
    events = [],
    paddockWindows = [],
    groupWindows = [],
    memberships = [],
    animals = [],
    animalClasses = [],
    animalWeightRecords = [],
    calvingRecords = [],
    animalLactationPeriods = [],
    locations = [],
    feedEntries = [],
    feedChecks = [],
    feedCheckItems = [],
    batches = [],
    feedTypes = [],
  } = ctx;

  const isMine = (pw) => pw.locationId === location.id;
  const locPws = paddockWindows.filter(isMine);
  const eventsById = new Map(events.map((e) => [e.id, e]));
  const touchedEventIds = new Set(locPws.map((pw) => pw.eventId));

  const allocCtx = {
    today,
    paddockWindows,
    groupWindows,
    memberships,
    animals,
    animalClasses,
    animalWeightRecords,
    calvingRecords,
    animalLactationPeriods,
    locations,
    feedEntries,
    feedChecks,
    feedCheckItems,
    batches,
    feedTypes,
    events,
  };

  const countedDatesSet = new Set();
  let pastureHayKg = 0;
  let pastureDmForShareKg = 0;
  let voidedHayUnknownPastureDays = 0;
  let pendingCheckPastureDays = 0;
  const visits = [];

  for (const eventId of touchedEventIds) {
    const event = eventsById.get(eventId);
    if (!event) continue;
    const alloc = eventAllocationForMetrics(event, allocCtx);
    if (!alloc.dates.length) continue;

    const visitDates = [];
    const visitPwIds = new Set();
    for (const date of alloc.dates) {
      if (date < seasonStart || date > through) continue;
      const day = alloc.byDate.get(date);
      if (day.noPastureOnly) continue; // §2.4: flagged-only bale days excluded from both hay & denominator
      let share = 0;
      for (const pw of day.grazing) {
        if (isMine(pw)) {
          const s = day.shareByPw.get(pw.id) || 0;
          if (s > 0) {
            share += s;
            visitPwIds.add(pw.id);
          }
        }
      }
      if (!(share > 0)) continue;
      if (!(day.need > 0) && !(day.hay > 0)) continue;

      if (day.kind === 'unknown' && !(day.pendingCheck && !event.dateOut)) {
        voidedHayUnknownPastureDays += 1;
        continue;
      }
      if (day.kind === 'unknown') {
        pendingCheckPastureDays += 1;
      }

      pastureDmForShareKg += day.pasture * share;
      pastureHayKg += day.hay * share;
      if (day.need > 0) {
        countedDatesSet.add(date);
        visitDates.push(date);
      }
    }

    if (visitDates.length > 0) {
      visitDates.sort();
      const eventPws = locPws.filter((pw) => pw.eventId === eventId && visitPwIds.has(pw.id));
      const openDates = eventPws.map((pw) => pw.dateOpened).filter(Boolean).sort();
      const closeDates = eventPws.map((pw) => pw.dateClosed).filter(Boolean).sort();
      const openDate = openDates[0] || deriveEventStartDate(event.id, { paddockWindows, groupWindows, event }) || visitDates[0];
      const closeDate = closeDates[closeDates.length - 1] || event.dateOut || visitDates[visitDates.length - 1];
      visits.push({
        eventId,
        paddockWindows: eventPws,
        firstDate: visitDates[0],
        lastDate: visitDates[visitDates.length - 1],
        openDate,
        closeDate,
        stayDays: visitDates.length,
      });
    }
  }

  visits.sort((a, b) => a.firstDate.localeCompare(b.firstDate) || a.eventId.localeCompare(b.eventId));
  const countedDates = [...countedDatesSet].sort();

  let restDaysMean = null;
  if (visits.length >= 2) {
    const rests = [];
    for (let i = 1; i < visits.length; i += 1) {
      const gap = calendarDaysBetween(visits[i - 1].closeDate, visits[i].openDate);
      if (Number.isFinite(gap)) rests.push(Math.max(0, gap));
    }
    if (rests.length > 0) {
      restDaysMean = rests.reduce((s, v) => s + v, 0) / rests.length;
    }
  }

  const hayGapDays = voidedHayUnknownPastureDays + pendingCheckPastureDays;
  const totalPastureDaysForGap = countedDates.length + voidedHayUnknownPastureDays;

  return {
    countedDates,
    pastureHayKg,
    pastureDmForShareKg,
    voidedHayUnknownPastureDays,
    pendingCheckPastureDays,
    hayGapDays,
    totalPastureDaysForGap,
    visits,
    restDaysMean,
  };
}

/**
 * Optional pre/post forage readings check (§2.6, T10).
 * Uses exact open reading (pickPreGraze with sourceId === pw.id), closeObservationForWindow,
 * registered FOR-1, and computeLocationMetrics(..., { onlyPaddockWindowId: pw.id }).
 */
function computeReadingsCheck(location, ctx, visits, seasonStart, through, today) {
  const observations = ctx.observations || ctx.paddockObservations || [];
  if (!observations.length || !visits.length) return null;
  const areaHa = Number(location.areaHectares);
  if (!(areaHa > 0)) return null;

  const for1 = getCalcByName('FOR-1')?.fn;
  if (!for1) return null;

  const forageTypesList = Array.isArray(ctx.forageTypes)
    ? ctx.forageTypes
    : Object.values(ctx.forageTypes || {});
  const ftById = new Map(forageTypesList.map((ft) => [ft.id, ft]));
  const ft = location.forageTypeId ? ftById.get(location.forageTypeId) : null;
  const dmKgPerCmPerHa = Number(ft?.dmKgPerCmPerHa);
  if (!(dmKgPerCmPerHa > 0)) return null;
  const residualHeightCm = Number.isFinite(Number(ft?.minResidualHeightCm)) ? Number(ft.minResidualHeightCm) : 5;

  const checks = [];
  for (const visit of visits) {
    for (const pw of visit.paddockWindows) {
      const pre = pickPreGraze(pw, observations);
      if (!pre || pre.sourceId !== pw.id) continue;
      const post = closeObservationForWindow(pw, observations);
      if (!post) continue;
      const preHeight = Number(pre.forageHeightCm);
      const postHeight = Number(post.residualHeightCm);
      if (!Number.isFinite(preHeight) || !Number.isFinite(postHeight)) continue;

      const areaPct = Number.isFinite(Number(pw.areaPct)) && Number(pw.areaPct) > 0 ? Number(pw.areaPct) : 100;
      const preCover = Number.isFinite(Number(pre.forageCoverPct)) ? Number(pre.forageCoverPct) : 80;
      const postCover = Number.isFinite(Number(post.forageCoverPct)) ? Number(post.forageCoverPct) : preCover;

      const preDm = for1({
        forageHeightCm: preHeight,
        residualHeightCm,
        areaHectares: areaHa,
        areaPct,
        coverPct: preCover,
        dmKgPerCmPerHa,
      });
      const postDm = for1({
        forageHeightCm: postHeight,
        residualHeightCm,
        areaHectares: areaHa,
        areaPct,
        coverPct: postCover,
        dmKgPerCmPerHa,
      });
      const removedDm = preDm - postDm;

      const visitMetrics = computeLocationMetrics(location, {
        ...ctx,
        windowStart: seasonStart,
        windowEnd: through,
        today,
        onlyPaddockWindowId: pw.id,
      });
      const eatenDm = visitMetrics.dmiKg;
      if (!(eatenDm > 0)) continue;

      const ratio = removedDm / eatenDm;
      const verdict = ratio >= FERTILITY_RESPONSE_THRESHOLDS.READINGS_AGREE_MIN
        && ratio <= FERTILITY_RESPONSE_THRESHOLDS.READINGS_AGREE_MAX
        ? 'agrees'
        : 'disagrees';

      checks.push({
        paddock_window_id: pw.id,
        event_id: pw.eventId,
        pre_dm_kg: preDm,
        post_dm_kg: postDm,
        removed_dm_kg: removedDm,
        dm_eaten_kg: eatenDm,
        ratio,
        verdict,
      });
    }
  }

  if (!checks.length) return null;
  return {
    ratio: checks[0].ratio,
    verdict: checks.every((c) => c.verdict === 'agrees') ? 'agrees' : 'disagrees',
    visits: checks,
  };
}

/**
 * Compute FOR-7 (Pasture DM Utilised — production proxy) for one eligible paddock over a season.
 */
export function computePastureProductionProxy(location, ctx, { seasonStart, seasonEnd, today }) {
  const through = minDate(seasonEnd, today);
  const seasonMetrics = computeLocationMetrics(location, {
    ...ctx,
    windowStart: seasonStart,
    windowEnd: seasonEnd,
    today,
  });

  const detail = inspectSeasonPastureDays(location, ctx, seasonStart, through, today);
  const pastureDays = seasonMetrics.countedDays;
  const dmKg = seasonMetrics.dmiKg;
  const dmPerHa = seasonMetrics.dmiPerHa;
  const pastureAuds = seasonMetrics.pastureAuds;
  const pastureAudsPerHa = seasonMetrics.pastureAudsPerHa;
  const dmPerAudKg = (dmKg != null && pastureAuds != null && pastureAuds > 0)
    ? dmKg / pastureAuds
    : null;

  let firstVisitDmPerHa = null;
  if (detail.visits.length > 0 && seasonMetrics.hasArea) {
    let firstVisitDmKg = 0;
    let firstVisitAnyKnown = false;
    for (const pw of detail.visits[0].paddockWindows) {
      const vm = computeLocationMetrics(location, {
        ...ctx,
        windowStart: seasonStart,
        windowEnd: through,
        today,
        onlyPaddockWindowId: pw.id,
      });
      if (vm.dmiKg != null) {
        firstVisitDmKg += vm.dmiKg;
        firstVisitAnyKnown = true;
      }
    }
    if (firstVisitAnyKnown) {
      firstVisitDmPerHa = firstVisitDmKg / Number(location.areaHectares);
    }
  }

  const shareDenom = detail.pastureDmForShareKg + detail.pastureHayKg;
  const storedFeedSharePct = shareDenom > 0
    ? (detail.pastureHayKg / shareDenom) * 100
    : (pastureDays > 0 ? 0 : null);

  return {
    seasonMetrics,
    detail,
    pasture_dm_eaten_kg: dmKg,
    pasture_dm_eaten_per_ha: dmPerHa,
    pasture_auds: pastureAuds,
    pasture_auds_per_ha: pastureAudsPerHa,
    dm_per_aud_kg: dmPerAudKg,
    first_visit_dm_per_ha: firstVisitDmPerHa,
    grazing_visits: detail.visits.length,
    pasture_days: pastureDays,
    rest_days_mean: detail.restDaysMean,
    stored_feed_share_pct: storedFeedSharePct,
  };
}

/**
 * Shared pure helper for FOR-8: Lagged NPK vs Pasture DM Eaten (fertility response).
 * Called identically by the connector read `paddock_fertility_response` and the Reports → Response tab.
 */
export function computeFertilityResponse(ctx, {
  season_start,
  season_end,
  year,
  season,
  anchor = 'first_graze',
  lag_months = FERTILITY_RESPONSE_THRESHOLDS.DEFAULT_LAG_MONTHS,
  location_ids = null,
  today,
  tz = 'UTC',
} = {}) {
  if (anchor !== 'first_graze' && anchor !== 'season_start') {
    throw new Error("anchor must be 'first_graze' or 'season_start'.");
  }
  if (typeof lag_months !== 'number' || !Number.isInteger(lag_months)
    || lag_months < FERTILITY_RESPONSE_THRESHOLDS.MIN_LAG_MONTHS
    || lag_months > FERTILITY_RESPONSE_THRESHOLDS.MAX_LAG_MONTHS) {
    throw new Error(`lag_months must be an integer between ${FERTILITY_RESPONSE_THRESHOLDS.MIN_LAG_MONTHS} and ${FERTILITY_RESPONSE_THRESHOLDS.MAX_LAG_MONTHS}.`);
  }

  return withZone(tz, () => inMetricsPass(() => {
    const farmSettings = ctx.farmSettings ?? null;
    const resolvedSeason = resolveResponseSeason({ season_start, season_end, year, season }, farmSettings, today);
    const locations = ctx.locations || [];
    const targetLocs = Array.isArray(location_ids) && location_ids.length > 0
      ? location_ids.map((id) => locations.find((l) => l.id === id)).filter(Boolean)
      : filterMetricLocations(locations, farmSettings);

    const rows = targetLocs.map((loc) => {
      const eligible = isManagementLocation(loc, { includeArchived: true });
      const areaHa = Number(loc.areaHectares);
      const hasArea = Number.isFinite(areaHa) && areaHa > 0;

      if (!eligible) {
        return {
          location_id: loc.id,
          name: loc.name || '',
          archived: Boolean(loc.archived),
          eligible: false,
          area_hectares: hasArea ? areaHa : null,
          season_start: resolvedSeason.start,
          season_end: resolvedSeason.end,
          anchor_date: null,
          lag_window: null,
          npk_prior: null,
          npk_prior_bale: null,
          npk_in_season: null,
          leftover_npk_source: 'none',
          default_kinds: [],
          pasture_dm_eaten_kg: null,
          pasture_dm_eaten_per_ha: null,
          pasture_auds: null,
          pasture_auds_per_ha: null,
          dm_per_aud_kg: null,
          first_visit_dm_per_ha: null,
          grazing_visits: 0,
          pasture_days: 0,
          rest_days_mean: null,
          stored_feed_share_pct: null,
          production_index: null,
          flags: [],
          status: 'excluded',
          readings_check: null,
          partial: false,
        };
      }

      const proxy = computePastureProductionProxy(loc, ctx, {
        seasonStart: resolvedSeason.start,
        seasonEnd: resolvedSeason.end,
        today,
      });
      const sm = proxy.seasonMetrics;
      const detail = proxy.detail;

      // Flags and status (§2.5, Draft §3.2)
      const flags = [];
      let excluded = false;

      if (!sm.hasArea) {
        flags.push('no_area');
        excluded = true;
      }
      if (proxy.pasture_days === 0) {
        flags.push('no_pasture_days');
        excluded = true;
      } else if (proxy.pasture_days < FERTILITY_RESPONSE_THRESHOLDS.MIN_PASTURE_DAYS) {
        flags.push('too_few_days');
        excluded = true;
      }

      if (sm.dmiWeightUnknown) {
        flags.push('weights_missing');
        if (sm.dmiKg == null) excluded = true;
      }

      const hasHayGap = sm.dmiHayUnknown || sm.dmiFeedCheckNeeded || detail.hayGapDays > 0;
      if (hasHayGap) {
        flags.push('hay_record_gap');
        const gapPct = detail.totalPastureDaysForGap > 0
          ? (detail.hayGapDays / detail.totalPastureDaysForGap) * 100
          : 0;
        if (gapPct > FERTILITY_RESPONSE_THRESHOLDS.HAY_GAP_EXCLUDED_PCT) {
          excluded = true;
        }
      }

      if (proxy.stored_feed_share_pct != null
        && proxy.stored_feed_share_pct > FERTILITY_RESPONSE_THRESHOLDS.SUPPLEMENTED_CAUTION_PCT) {
        flags.push('supplemented');
        if (proxy.stored_feed_share_pct > FERTILITY_RESPONSE_THRESHOLDS.SUPPLEMENTED_EXCLUDED_PCT) {
          excluded = true;
        }
      }

      if (detail.visits.length >= FERTILITY_RESPONSE_THRESHOLDS.FIXED_STAY_MIN_VISITS) {
        const stays = detail.visits.map((v) => v.stayDays);
        const span = Math.max(...stays) - Math.min(...stays);
        if (span <= FERTILITY_RESPONSE_THRESHOLDS.FIXED_STAY_TOLERANCE_DAYS) {
          flags.push('fixed_stay_suspected');
        }
      }

      if (resolvedSeason.in_progress) {
        flags.push('season_in_progress');
      }

      const status = excluded ? 'excluded' : (flags.length > 0 ? 'caution' : 'ok');

      // Anchor & lag window (§3)
      let anchorDate = null;
      let lagWindow = null;
      let npkPrior = null;
      let npkPriorBale = null;
      let npkInSeason = null;
      let leftoverNpkSource = 'none';
      let defaultKinds = [];

      if (proxy.pasture_days > 0) {
        anchorDate = anchor === 'season_start' ? resolvedSeason.start : detail.countedDates[0];
        const lagStart = subtractMonthsClamped(anchorDate, lag_months);
        const lagEnd = addDays(anchorDate, -1);
        lagWindow = { start: lagStart, end: lagEnd };

        const priorMetrics = computeLocationMetrics(loc, {
          ...ctx,
          windowStart: lagStart,
          windowEnd: lagEnd,
          today,
        });
        const priorResidual = residualCredit(loc.id, {
          windowStart: lagStart,
          windowEnd: minDate(lagEnd, today),
          events: ctx.events,
          feedChecks: ctx.feedChecks,
          feedCheckItems: ctx.feedCheckItems,
          feedEntries: ctx.feedEntries,
          batches: ctx.batches,
          feedTypes: ctx.feedTypes,
          forageTypes: ctx.forageTypes,
          batchNutritionalProfiles: ctx.batchNutritionalProfiles,
        });

        leftoverNpkSource = priorResidual.source;
        defaultKinds = priorResidual.defaultKinds || [];

        npkPrior = {
          known: priorMetrics.npkKnown,
          partial: priorMetrics.npkPartial,
          n_kg: priorMetrics.nKg,
          p_kg: priorMetrics.pKg,
          k_kg: priorMetrics.kKg,
          n_per_ha: priorMetrics.nPerHa,
          p_per_ha: priorMetrics.pPerHa,
          k_per_ha: priorMetrics.kPerHa,
          manure: priorMetrics.npkKnown
            ? {
                n_kg: priorMetrics.nKg - priorResidual.nKg,
                p_kg: priorMetrics.pKg - priorResidual.pKg,
                k_kg: priorMetrics.kKg - priorResidual.kKg,
              }
            : { n_kg: null, p_kg: null, k_kg: null },
          leftover_hay: {
            n_kg: priorResidual.nKg,
            p_kg: priorResidual.pKg,
            k_kg: priorResidual.kKg,
            source: priorResidual.source,
            default_kinds: defaultKinds,
          },
        };

        const baleNpk = computeBaleNpk(loc, {
          ...ctx,
          windowStart: lagStart,
          windowEnd: lagEnd,
          today,
        });
        npkPriorBale = {
          known: baleNpk.known,
          partial: baleNpk.partial,
          n_kg: baleNpk.nKg,
          p_kg: baleNpk.pKg,
          k_kg: baleNpk.kKg,
          n_per_ha: baleNpk.nPerHa,
          p_per_ha: baleNpk.pPerHa,
          k_per_ha: baleNpk.kPerHa,
          bale_days: priorMetrics.baleDays ?? 0,
        };

        const inSeasonEnd = minDate(resolvedSeason.end, today);
        const inSeasonMetrics = computeLocationMetrics(loc, {
          ...ctx,
          windowStart: anchorDate,
          windowEnd: inSeasonEnd,
          today,
        });
        npkInSeason = {
          known: inSeasonMetrics.npkKnown,
          partial: inSeasonMetrics.npkPartial,
          n_kg: inSeasonMetrics.nKg,
          p_kg: inSeasonMetrics.pKg,
          k_kg: inSeasonMetrics.kKg,
          n_per_ha: inSeasonMetrics.nPerHa,
          p_per_ha: inSeasonMetrics.pPerHa,
          k_per_ha: inSeasonMetrics.kPerHa,
        };
      }

      const through = minDate(resolvedSeason.end, today);
      const readingsCheck = proxy.pasture_days > 0
        ? computeReadingsCheck(loc, ctx, detail.visits, resolvedSeason.start, through, today)
        : null;

      return {
        location_id: loc.id,
        name: loc.name || '',
        archived: Boolean(loc.archived),
        eligible: true,
        area_hectares: hasArea ? areaHa : null,
        season_start: resolvedSeason.start,
        season_end: resolvedSeason.end,
        anchor_date: anchorDate,
        lag_window: lagWindow,
        npk_prior: npkPrior,
        npk_prior_bale: npkPriorBale,
        npk_in_season: npkInSeason,
        leftover_npk_source: leftoverNpkSource,
        default_kinds: defaultKinds,
        pasture_dm_eaten_kg: excluded ? null : proxy.pasture_dm_eaten_kg,
        pasture_dm_eaten_per_ha: excluded ? null : proxy.pasture_dm_eaten_per_ha,
        pasture_auds: excluded ? null : proxy.pasture_auds,
        pasture_auds_per_ha: excluded ? null : proxy.pasture_auds_per_ha,
        dm_per_aud_kg: excluded ? null : proxy.dm_per_aud_kg,
        first_visit_dm_per_ha: excluded ? null : proxy.first_visit_dm_per_ha,
        grazing_visits: proxy.grazing_visits,
        pasture_days: proxy.pasture_days,
        rest_days_mean: proxy.rest_days_mean,
        stored_feed_share_pct: proxy.stored_feed_share_pct,
        production_index: null,
        flags,
        status,
        readings_check: readingsCheck,
        partial: Boolean(sm.dmiPartial || npkPrior?.partial),
      };
    });

    // Valid paddocks: eligible, status ok or caution, non-null pasture_dm_eaten_per_ha
    const validRows = rows.filter(
      (r) => r.eligible && (r.status === 'ok' || r.status === 'caution') && r.pasture_dm_eaten_per_ha != null,
    );
    const medianDmPerHa = medianOf(
      validRows.map((r) => r.pasture_dm_eaten_per_ha),
      FERTILITY_RESPONSE_THRESHOLDS.MIN_VALID_FOR_MEDIAN,
    );

    if (medianDmPerHa != null && medianDmPerHa > 0) {
      for (const r of validRows) {
        r.production_index = r.pasture_dm_eaten_per_ha / medianDmPerHa;
      }
    }

    const smallSample = validRows.length < FERTILITY_RESPONSE_THRESHOLDS.MIN_VALID_FOR_CORRELATION;
    const rN = smallSample ? null : pearsonCorrelation(
      validRows.map((r) => ({ x: r.npk_prior?.n_per_ha, y: r.pasture_dm_eaten_per_ha })),
    );
    const rP = smallSample ? null : pearsonCorrelation(
      validRows.map((r) => ({ x: r.npk_prior?.p_per_ha, y: r.pasture_dm_eaten_per_ha })),
    );
    const rK = smallSample ? null : pearsonCorrelation(
      validRows.map((r) => ({ x: r.npk_prior?.k_per_ha, y: r.pasture_dm_eaten_per_ha })),
    );

    const farm_summary = {
      valid_paddocks: validRows.length,
      median_dm_per_ha: medianDmPerHa,
      r: rN,
      r_p: rP,
      r_k: rK,
      small_sample: smallSample,
      correlation_note: (rN != null || rP != null || rK != null) ? CORRELATION_NOTE : null,
    };

    return {
      season: resolvedSeason,
      anchor_mode: anchor,
      lag_months,
      rows,
      farm_summary,
      assumption: ASSUMPTION_BANNER,
      flag_legend: FLAG_LEGEND,
    };
  }));
}

// ---------------------------------------------------------------------------
// Calc registry entries: FOR-7 and FOR-8
// ---------------------------------------------------------------------------

registerCalc({
  name: 'FOR-7',
  primitives: ['time.calendar'],
  title: 'Pasture DM Utilised (production proxy)',
  category: 'forage',
  description: 'Season pasture DM eaten per paddock (stored feed already subtracted), normalised by area and pasture AU-days. This figure is pasture DM eaten (a proxy), measured from animal intake, not cut forage.',
  formula: 'pasture_dm_eaten_per_ha = pasture_dm_eaten_kg / area_ha; dm_per_aud_kg = pasture_dm_eaten_kg / pasture_auds; stored_feed_share_pct = hay_on_grazing_days / (pasture_dm_eaten_kg + hay_on_grazing_days) * 100',
  source: 'GTHO rule',
  ruling: 'Tim t2125u / t2126u (Dec 10, 2026); anchor Design default A',
  specRef: 'V2_CALCULATION_SPEC.md §4.3',
  screens: ['Reports'],
  connector: { tools: ['paddock_fertility_response'] },
  inputs: [
    { name: 'pastureDmEatenKg', type: 'number', unit: 'kg DM' },
    { name: 'areaHectares', type: 'number', unit: 'ha' },
    { name: 'pastureAuds', type: 'number', unit: 'AU-days' },
    { name: 'hayOnGrazingDaysKg', type: 'number', unit: 'kg DM' },
  ],
  output: { type: 'object', unit: 'kg DM/ha' },
  example: {
    inputs: { pastureDmEatenKg: 6800, areaHectares: 4, pastureAuds: 567, hayOnGrazingDaysKg: 0 },
    output: {
      pasture_dm_eaten_kg: 6800,
      pasture_dm_eaten_per_ha: 1700,
      pasture_auds: 567,
      pasture_auds_per_ha: 141.75,
      dm_per_aud_kg: 11.99,
      stored_feed_share_pct: 0,
    },
  },
  fn({ pastureDmEatenKg, areaHectares, pastureAuds, hayOnGrazingDaysKg = 0 }) {
    const hasArea = Number.isFinite(areaHectares) && areaHectares > 0;
    const dmPerHa = hasArea && pastureDmEatenKg != null ? pastureDmEatenKg / areaHectares : null;
    const audsPerHa = hasArea && pastureAuds != null ? pastureAuds / areaHectares : null;
    const dmPerAud = pastureDmEatenKg != null && pastureAuds > 0 ? pastureDmEatenKg / pastureAuds : null;
    const denom = (pastureDmEatenKg || 0) + (hayOnGrazingDaysKg || 0);
    const storedShare = denom > 0 ? ((hayOnGrazingDaysKg || 0) / denom) * 100 : 0;
    return {
      pasture_dm_eaten_kg: pastureDmEatenKg,
      pasture_dm_eaten_per_ha: dmPerHa,
      pasture_auds: pastureAuds,
      pasture_auds_per_ha: audsPerHa,
      dm_per_aud_kg: dmPerAud,
      stored_feed_share_pct: storedShare,
    };
  },
});

registerCalc({
  name: 'FOR-8',
  primitives: ['time.calendar', 'npk.residualCredit'],
  title: 'Lagged NPK vs Pasture DM Eaten (fertility response)',
  category: 'forage',
  description: 'Pairs each eligible paddock’s prior-window animal-deposited NPK (manure plus leftover hay) with its season pasture DM eaten per area, relative index against the farm median, validity flags, and within-season N/P/K correlation.',
  formula: 'lag_window = [anchor - lag_months, anchor - 1 day]; relative_index = pasture_dm_eaten_per_ha / median(valid pasture_dm_eaten_per_ha); r = pearson(prior_n_per_ha, pasture_dm_eaten_per_ha) when valid >= 5',
  source: 'GTHO rule',
  ruling: 'Tim t2125u / t2126u (Dec 10, 2026); anchor Design default A',
  specRef: 'V2_CALCULATION_SPEC.md §4.3',
  screens: ['Reports'],
  connector: { tools: ['paddock_fertility_response'] },
  inputs: [
    { name: 'pastureDmPerHa', type: 'number', unit: 'kg DM/ha' },
    { name: 'validDmPerHaList', type: 'array', unit: 'kg DM/ha' },
    { name: 'anchorDate', type: 'date', unit: 'YYYY-MM-DD' },
    { name: 'lagMonths', type: 'number', unit: 'months' },
  ],
  output: { type: 'object', unit: 'ratio' },
  example: {
    inputs: {
      pastureDmPerHa: 1700,
      validDmPerHaList: [1100, 1250, 1300, 1500, 1700],
      anchorDate: '2027-05-10',
      lagMonths: 12,
    },
    output: {
      lag_start: '2026-05-10',
      lag_end: '2027-05-09',
      median_dm_per_ha: 1300,
      production_index: 1.31,
    },
  },
  fn({ pastureDmPerHa, validDmPerHaList = [], anchorDate, lagMonths = 12 }) {
    const lagStart = subtractMonthsClamped(anchorDate, lagMonths);
    const lagEnd = addDays(anchorDate, -1);
    const med = medianOf(validDmPerHaList);
    return {
      lag_start: lagStart,
      lag_end: lagEnd,
      median_dm_per_ha: med,
      production_index: med != null && med > 0 ? pastureDmPerHa / med : null,
    };
  },
});
