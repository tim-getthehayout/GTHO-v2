/**
 * @file Trampled-forage NPK credit (primitive id npk.trampleCredit).
 * Computes elemental N, P, K returned to the soil from trampled standing pasture
 * on closed grazing paddock windows with a recorded close-out trample %.
 * Pure and store-free.
 */
import { HAY_NPK_DEFAULTS, hayKindFromName, orderHayKinds } from './hay-npk-defaults.js';

const mapById = (rows) => (Array.isArray(rows) ? Object.fromEntries(rows.map((r) => [r.id, r])) : (rows || {}));

const DEFAULT_COVER_PCT = 80;

function ymd(value) {
  return typeof value === 'string' && value.length >= 10 ? value.slice(0, 10) : null;
}

function instantMs(value) {
  if (!value) return Number.NEGATIVE_INFINITY;
  const t = new Date(String(value)).getTime();
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}

function compareInstants(a, b) {
  const ma = instantMs(a);
  const mb = instantMs(b);
  if (ma === mb) return 0;
  return ma > mb ? 1 : -1;
}

function latestObs(list) {
  if (!list.length) return null;
  return list.reduce((best, cur) => {
    const byObs = compareInstants(cur?.observedAt, best?.observedAt);
    if (byObs !== 0) return byObs > 0 ? cur : best;
    const byCreated = compareInstants(cur?.createdAt, best?.createdAt);
    if (byCreated !== 0) return byCreated > 0 ? cur : best;
    const byUpdated = compareInstants(cur?.updatedAt, best?.updatedAt);
    if (byUpdated !== 0) return byUpdated > 0 ? cur : best;
    return String(cur?.id || '') >= String(best?.id || '') ? cur : best;
  });
}

function isConfinement(location) {
  return location?.type === 'confinement' || location?.locationType === 'confinement';
}

/**
 * Resolve elemental N/P/K % of DM for a pasture's forage type.
 * Uses forage_types n/p/k_per_tonne_dm ÷ 10 per nutrient (kg per tonne DM -> % DM);
 * missing nutrients fall back to HAY_NPK_DEFAULTS by forage-type name, else 'mixed'.
 *
 * @param {object|null} forageType
 * @returns {{ n: number, p: number, k: number, source: 'forage_type'|'default'|'mixed', defaultKind: string|null, sources: { n: string, p: string, k: string } }}
 */
export function resolveForageNpkPercents(forageType) {
  const kind = hayKindFromName(forageType?.name) || 'mixed';
  const fallback = HAY_NPK_DEFAULTS[kind] || HAY_NPK_DEFAULTS.mixed;
  const pick = (kgPerTonne, key) => {
    const raw = kgPerTonne != null && kgPerTonne !== '' ? Number(kgPerTonne) : NaN;
    if (Number.isFinite(raw) && raw >= 0) return { value: raw / 10, src: 'forage_type' };
    return { value: fallback[key], src: 'default' };
  };
  const n = pick(forageType?.nPerTonneDm, 'n');
  const p = pick(forageType?.pPerTonneDm, 'p');
  const k = pick(forageType?.kPerTonneDm, 'k');
  const sources = { n: n.src, p: p.src, k: k.src };
  const usedDefault = n.src === 'default' || p.src === 'default' || k.src === 'default';
  const usedForage = n.src === 'forage_type' || p.src === 'forage_type' || k.src === 'forage_type';
  const source = usedDefault && usedForage ? 'mixed' : (usedForage ? 'forage_type' : 'default');
  return {
    n: n.value,
    p: p.value,
    k: k.value,
    source,
    defaultKind: usedDefault ? kind : null,
    sources,
  };
}

/**
 * Trampled-forage NPK credit for one location over [windowStart, windowEnd].
 * Callers clip windowEnd to today before calling.
 *
 * Per closed grazing paddock window pw (not confinement, not no_pasture),
 * with latest non-survey close observation c and c.tramplePct > 0:
 *   standingDm = pre.forageHeightCm * effectiveAreaHa(pw) * ((pre.forageCoverPct ?? 80) / 100) * ft.dmKgPerCmPerHa
 *   trampledDm = standingDm * c.tramplePct / 100
 *   n/p/kKg    = trampledDm * pct / 100
 *
 * Missing own pre-graze height, forage density, or area adds 0 and is reported as skipped.
 */
export function trampleCredit(locationId, {
  location = null,
  locations = [],
  windowStart,
  windowEnd,
  paddockWindows = [],
  observations = [],
  forageTypes = {},
  eventIds = null,
} = {}) {
  const loc = location || (Array.isArray(locations) ? locations.find((l) => l.id === locationId) : null);
  const ftMap = mapById(forageTypes);
  const eventSet = eventIds == null ? null : (eventIds instanceof Set ? eventIds : new Set(eventIds));

  let nKg = 0;
  let pKg = 0;
  let kKg = 0;
  let trampledDmKg = 0;
  let counted = 0;
  let skippedNoPreGraze = 0;
  let skippedNoForageDensity = 0;
  let skippedNoArea = 0;
  const readingSources = [];
  const kindIds = [];
  const readings = [];

  if (!loc || isConfinement(loc)) {
    return {
      nKg: 0, pKg: 0, kKg: 0, trampledDmKg: 0, counted: 0,
      skipped: 0, skippedNoPreGraze: 0, skippedNoForageDensity: 0, skippedNoArea: 0,
      source: 'none', defaultKinds: [], readings: [],
    };
  }

  const obsList = Array.isArray(observations) ? observations : [];

  for (const pw of paddockWindows || []) {
    if (!pw || pw.locationId !== locationId) continue;
    if (pw.noPasture) continue;
    if (eventSet && !eventSet.has(pw.eventId)) continue;
    const dateClosed = ymd(pw.dateClosed);
    if (!dateClosed) continue;
    if (windowStart && dateClosed < windowStart) continue;
    if (windowEnd && dateClosed > windowEnd) continue;

    // Latest non-survey close observation for this window.
    const closeObs = latestObs(obsList.filter(
      (o) => o && o.sourceId === pw.id && o.type === 'close' && o.source !== 'survey',
    ));
    if (!closeObs || closeObs.tramplePct == null || closeObs.tramplePct === '') continue;
    const pct = Number(closeObs.tramplePct);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) continue;

    // Window's own pre-graze observation only (no fallback to other stays on the paddock).
    const preObs = latestObs(obsList.filter(
      (o) => o && o.sourceId === pw.id && o.type === 'open' && o.source === 'event',
    ));
    const heightCm = preObs?.forageHeightCm != null && preObs.forageHeightCm !== ''
      ? Number(preObs.forageHeightCm)
      : NaN;
    if (!Number.isFinite(heightCm) || heightCm <= 0) {
      skippedNoPreGraze += 1;
      continue;
    }

    const ft = loc.forageTypeId ? ftMap[loc.forageTypeId] : null;
    const density = ft?.dmKgPerCmPerHa != null && ft.dmKgPerCmPerHa !== ''
      ? Number(ft.dmKgPerCmPerHa)
      : NaN;
    if (!ft || !Number.isFinite(density) || density <= 0) {
      skippedNoForageDensity += 1;
      continue;
    }

    const locAreaHa = Number(loc.areaHectares ?? loc.areaHa);
    const areaPct = pw.areaPct != null && pw.areaPct !== '' && Number.isFinite(Number(pw.areaPct))
      ? Number(pw.areaPct)
      : 100;
    const effectiveAreaHa = Number.isFinite(locAreaHa) && locAreaHa > 0 ? locAreaHa * (areaPct / 100) : NaN;
    if (!Number.isFinite(effectiveAreaHa) || effectiveAreaHa <= 0) {
      skippedNoArea += 1;
      continue;
    }

    const coverRaw = preObs.forageCoverPct != null && preObs.forageCoverPct !== ''
      ? Number(preObs.forageCoverPct)
      : DEFAULT_COVER_PCT;
    const coverPct = Number.isFinite(coverRaw) ? Math.max(0, Math.min(100, coverRaw)) : DEFAULT_COVER_PCT;

    const standingDm = heightCm * effectiveAreaHa * (coverPct / 100) * density;
    const trampledDm = standingDm * (pct / 100);
    const npk = resolveForageNpkPercents(ft);

    const nPart = trampledDm * (npk.n / 100);
    const pPart = trampledDm * (npk.p / 100);
    const kPart = trampledDm * (npk.k / 100);

    trampledDmKg += trampledDm;
    nKg += nPart;
    pKg += pPart;
    kKg += kPart;
    counted += 1;
    readingSources.push(npk.source);
    if (npk.defaultKind) kindIds.push(npk.defaultKind);
    readings.push({
      pwId: pw.id,
      eventId: pw.eventId ?? null,
      locationId,
      dateClosed,
      tramplePct: pct,
      standingDmKg: standingDm,
      trampledDmKg: trampledDm,
      nKg: nPart,
      pKg: pPart,
      kKg: kPart,
      source: npk.source,
      defaultKind: npk.defaultKind,
    });
  }

  const source = readingSources.length === 0
    ? 'none'
    : (readingSources.every((s) => s === readingSources[0]) ? readingSources[0] : 'mixed');

  return {
    nKg,
    pKg,
    kKg,
    trampledDmKg,
    counted,
    skipped: skippedNoPreGraze + skippedNoForageDensity + skippedNoArea,
    skippedNoPreGraze,
    skippedNoForageDensity,
    skippedNoArea,
    source,
    defaultKinds: orderHayKinds(kindIds),
    readings,
  };
}
