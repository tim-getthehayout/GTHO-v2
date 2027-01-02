/**
 * @file Forecast DMI by group. One-day as-of snapshot. Reads existing calcs
 * and does not change them. Client UI only.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { csvFilename } from '../../utils/csv.js';
import { addDays, parseDate } from '../../utils/date-utils.js';
import { formatShortDate } from '../../utils/date-format.js';
import { withZone, calendarDaysBetween } from '../../calcs/primitives/time.js';
import {
  isMembershipLive, animalHeadCount, latestWeightForAnimal, groupDayMembers,
} from '../../calcs/primitives/animal-days.js';
import { groupDayDmi, farmDemandWindowsOn } from '../../calcs/window-helpers.js';
import { classDmiPctFor } from '../../calcs/primitives/rates.js';
import {
  calendarDateOf, calvingDateOf, lactationStatusOn, offspringWeaningAgeDays, lactatingHeadsOnLot,
} from '../../calcs/lactation.js';
import { getEventStartDate } from '../events/event-start.js';
import { formatFarmDate, readReportFarm } from './report-period.js';
import { csvExportButton, metricNumber, metricText } from './report-table.js';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const OFFSPRING_ROLES = new Set(['calf', 'lamb', 'kid']);
const WEIGHT_GAP = 'Some animals have no weight. The group forecast uses the group average weight for them, so the animal rows may not add up to the group forecast.';

const ICONS = {
  check: '\u2713',
  open: '\u25CB',
  dash: '\u2013',
  dot: '\u25CF',
  hist: '\u25F7',
  question: '?',
  archived: '\u25A0',
  event: '\u25B5',
  calf: '\u21B3',
};

function massUnit(unitSystem) {
  return unitSystem === 'metric' ? 'kg' : 'lb';
}

function isIsoDay(value) {
  if (!ISO_DAY.test(value || '')) return false;
  const parsed = parseDate(value);
  if (!(parsed instanceof Date) || Number.isNaN(parsed.getTime())) return false;
  const month = String(parsed.getUTCMonth() + 1).padStart(2, '0');
  const day = String(parsed.getUTCDate()).padStart(2, '0');
  return `${parsed.getUTCFullYear()}-${month}-${day}` === value;
}

function dayOf(value) {
  if (value == null || value === '') return null;
  const text = String(value);
  if (ISO_DAY.test(text)) return text;
  return calendarDateOf(value);
}


function calvingDayOf(value) {
  if (value == null || value === '') return null;
  const text = String(value);
  if (ISO_DAY.test(text)) return text;
  return calvingDateOf(value);
}

function cmpLabel(a, b) {
  return String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
}

function animalLabel(animal) {
  const tag = String(animal?.tagNum || '').trim();
  if (tag) return tag;
  const name = String(animal?.name || '').trim();
  if (name) return name;
  return t('reports.dmiForecastUntagged');
}

function sexCsv(sex) {
  if (sex === 'female') return 'Female';
  if (sex === 'male') return 'Male';
  return '';
}

function speciesLabelOf(species) {
  if (!species) return '';
  if (species === 'goat') return t('animal.chipGoats');
  return t(`animal.species.${species}`);
}

function classesById(animalClasses) {
  if (!animalClasses) return new Map();
  if (animalClasses instanceof Map) return animalClasses;
  if (Array.isArray(animalClasses)) return new Map(animalClasses.map((row) => [row.id, row]));
  return new Map(Object.entries(animalClasses).map(([id, row]) => [row?.id || id, row]));
}

function indexByCalf(records) {
  const map = new Map();
  for (const record of records || []) {
    if (!record?.calfId) continue;
    const list = map.get(record.calfId);
    if (list) list.push(record);
    else map.set(record.calfId, [record]);
  }
  return map;
}

function latestCalving(records) {
  let best = null;
  let bestStamp = '';
  for (const record of records || []) {
    const stamp = String(record?.calvedAt || '');
    if (!best || stamp > bestStamp) {
      best = record;
      bestStamp = stamp;
    }
  }
  return best;
}

function damIdOf(animal, byCalf) {
  if (animal?.damId) return animal.damId;
  const record = latestCalving(byCalf.get(animal?.id));
  return record?.damId || null;
}

function isOffspringRole(animal, classById) {
  if (!animal || animal.isBulk === true) return false;
  const role = classById.get(animal.classId)?.role;
  return OFFSPRING_ROLES.has(role);
}

function showsBirthRole(animal, classById) {
  const role = classById.get(animal?.classId)?.role;
  return OFFSPRING_ROLES.has(role);
}

/** Half-up to 1 decimal. 1.25 → 1.3. */
export function roundHalfUp1(n) {
  if (!Number.isFinite(n)) return null;
  const sign = n < 0 ? -1 : 1;
  return sign * Math.floor(Math.abs(n) * 10 + 0.5 + 1e-10) / 10;
}

/** Age in months from birth to asOf. Null when the birth day is missing or later. */
export function forecastAgeMonths(birthDate, asOf) {
  if (!birthDate || !asOf || birthDate > asOf) return null;
  const days = calendarDaysBetween(birthDate, asOf);
  if (!Number.isFinite(days)) return null;
  return roundHalfUp1(days / 30.4375);
}

export function resolveForecastAsOf(hash, today) {
  const raw = hash == null ? (typeof window !== 'undefined' ? (window.location.hash || '') : '') : String(hash);
  const q = raw.indexOf('?');
  const params = new URLSearchParams(q < 0 ? '' : raw.slice(q + 1));
  const value = params.get('asOf');
  if (!value || !isIsoDay(value) || (today && value > today)) return today;
  return value;
}

/** Replace the as-of query without a history entry. Today omits the query. */
export function writeForecastAsOf(asOf, today) {
  const raw = window.location.hash || '#/reports/dmiForecast';
  const q = raw.indexOf('?');
  const path = q < 0 ? raw : raw.slice(0, q);
  const next = !asOf || asOf === today ? path : `${path}?asOf=${asOf}`;
  if ((window.location.hash || '') === next) return;
  const base = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(window.history.state, '', `${base}${next}`);
}

export function dmiForecastCsvFilename(farmName, asOf) {
  return csvFilename({ farmName, reportKey: 'dmiForecast', today: asOf });
}

function pctText(n) {
  if (n == null || !Number.isFinite(Number(n))) return '\u2014';
  return String(Math.round(Number(n) * 100) / 100);
}

function dmiOf(cls, lactating) {
  const resolved = classDmiPctFor(cls, lactating);
  let csv = 'Default 2.5%';
  let text = t('reports.dmiForecastSourceDefault');
  if (resolved.source === 'lactating') {
    csv = 'Lactating class %';
    text = t('reports.dmiForecastSourceLactating');
  } else if (resolved.source === 'class') {
    csv = resolved.noLactRate ? 'Class % (no lactating % set)' : 'Class %';
    text = resolved.noLactRate
      ? `${t('reports.dmiForecastSourceClass')} ${t('reports.dmiForecastNoLactatingPct')}`
      : t('reports.dmiForecastSourceClass');
  } else if (resolved.source === 'seed') {
    csv = 'Standard class %';
    text = t('reports.dmiForecastSourceStandard');
  }
  return { pct: resolved.pct, text, csv };
}

function weightSource(animal, records, cls, asOf) {
  const rec = records ? latestWeightForAnimal(records, animal.id, asOf) : null;
  const heads = animalHeadCount(animal);
  if (rec && typeof rec.weightKg === 'number' && rec.weightKg > 0) {
    return {
      kind: 'logged',
      date: dayOf(rec.recordedAt || rec.date),
      lotKg: rec.weightKg,
      csv: 'Logged',
    };
  }
  if (cls && typeof cls.defaultWeightKg === 'number' && cls.defaultWeightKg > 0 && heads > 0) {
    return { kind: 'class', date: null, lotKg: cls.defaultWeightKg * heads, csv: 'Class default' };
  }
  return { kind: 'none', date: null, lotKg: null, csv: 'No weight' };
}

function weightLabel(source) {
  if (source.kind === 'logged') return t('reports.dmiForecastLogged', { date: formatFarmDate(source.date) });
  if (source.kind === 'class') return t('reports.dmiForecastClassDefault');
  return t('reports.dmiForecastNoWeight');
}

function unweanedOn(animal, asOf) {
  if (!animal || animal.weaned !== true) return true;
  const day = dayOf(animal.weanedDate) || dayOf(animal.updatedAt);
  if (!day) return false;
  return day > asOf;
}

function birthDateOf(animal, byCalf) {
  if (animal.birthDate && ISO_DAY.test(animal.birthDate)) return animal.birthDate;
  const record = latestCalving(byCalf.get(animal.id));
  return record ? calvingDayOf(record.calvedAt) : null;
}

function hasLaterCalving(animal, asOf, records) {
  for (const record of records || []) {
    if (record.damId !== animal.id) continue;
    const day = calvingDayOf(record.calvedAt);
    if (day && day > asOf) return true;
  }
  return false;
}

function pregnancyOf(animal, asOf, today, records) {
  const lot = animal.isBulk === true ? ` ${t('reports.dmiForecastLotSuffix')}` : '';
  const na = {
    key: 'na', icon: ICONS.dash, text: t('reports.dmiForecastNotApplicable'), csv: 'Not applicable', date: '',
  };
  if (animal.sex === 'male') return na;
  const date = dayOf(animal.confirmedBredDate) || '';
  const historical = asOf < today;
  const dated = (key, icon, text, csv, bredDate) => ({ key, icon, text: text + lot, csv, date: bredDate || '' });
  if (!historical) {
    if (animal.confirmedBred === true && date) {
      return dated('bred', ICONS.check, t('reports.dmiForecastConfirmedDated', { date: formatFarmDate(date) }), 'Confirmed bred', date);
    }
    if (animal.confirmedBred === true) {
      return dated('bred', ICONS.check, t('reports.dmiForecastConfirmedMissing'), 'Confirmed bred', '');
    }
    return dated('open', ICONS.open, t('reports.dmiForecastNotConfirmed'), 'Not confirmed bred', '');
  }
  if (animal.confirmedBred === true && (!date || date <= asOf)) {
    if (date) return dated('bred', ICONS.check, t('reports.dmiForecastConfirmedDated', { date: formatFarmDate(date) }), 'Confirmed bred', date);
    return dated('bred', ICONS.check, t('reports.dmiForecastConfirmedMissing'), 'Confirmed bred', '');
  }
  if (animal.confirmedBred === true && date > asOf) {
    return dated('later', ICONS.hist, t('reports.dmiForecastNotByDate'), 'Not confirmed by this date', date);
  }
  if (animal.confirmedBred !== true && hasLaterCalving(animal, asOf, records)) {
    return dated('unknown', ICONS.question, t('reports.dmiForecastUnknownDate'), 'Unknown for this date', '');
  }
  return dated('current', ICONS.open, t('reports.dmiForecastNotConfirmedCurrent'), 'Not confirmed bred (current record)', '');
}

function weaningHint(animal, asOf, status, ctx, animalsById) {
  if (!status?.lactating || !status.since || animal.isBulk === true || animal.sex !== 'female') return null;
  const species = ctx.classById.get(animal.classId)?.species;
  if (species === 'dairy_cattle') return null;
  const age = offspringWeaningAgeDays(status.record, animal, {
    animals: ctx.animals, animalClasses: ctx.animalClasses,
  });
  if (age == null) return null;
  if (asOf < addDays(status.since, age)) return null;
  const cohort = (ctx.calvingRecords || []).filter((record) => (
    record.damId === animal.id && calvingDayOf(record.calvedAt) === status.since && !record.stillbirth
  ));
  const unmarked = {
    screen: t('reports.dmiForecastCalfNotWeaned'),
    csv: 'calf not marked weaned',
  };
  const left = {
    screen: t('reports.dmiForecastCalfLeft'),
    csv: 'calf left, not marked weaned',
  };
  if (!cohort.length) return unmarked;
  let anyLeft = false;
  let anyOpen = false;
  for (const record of cohort) {
    const calf = record.calfId ? animalsById.get(record.calfId) : null;
    if (calf && !unweanedOn(calf, asOf)) continue;
    const cull = calf ? dayOf(calf.cullDate) : null;
    if (cull && cull <= asOf) anyLeft = true;
    else anyOpen = true;
  }
  if (anyLeft) return left;
  if (anyOpen) return unmarked;
  return null;
}

function lactationOf(animal, member, asOf, ctx, animalsById) {
  const na = {
    icon: ICONS.dash, text: t('reports.dmiForecastNotApplicable'), csv: 'Not applicable', since: '', hint: null,
  };
  if (animal.sex === 'male') return { ...na, member: false };
  if (animal.isBulk === true && animal.sex !== 'female') return { ...na, member: false };
  if (animal.isBulk === true && animal.sex === 'female') {
    const lactating = lactatingHeadsOnLot(animal, asOf, ctx.animalLactationPeriods);
    const head = animalHeadCount(animal);
    return {
      icon: lactating > 0 ? ICONS.dot : ICONS.open,
      text: t('reports.dmiForecastLotLactating', { lactating, head }),
      csv: `${lactating} of ${head} lactating`,
      since: '',
      hint: null,
      member: member.lactating === true,
    };
  }
  const status = lactationStatusOn(animal, asOf, {
    calvingRecords: ctx.calvingRecords,
    animals: ctx.animals,
    animalClasses: ctx.animalClasses,
  });
  const hint = weaningHint(animal, asOf, status, ctx, animalsById);
  if (status.lactating) {
    const since = status.since ? formatFarmDate(status.since) : '';
    const base = t('reports.dmiForecastLactatingSince', { date: since });
    return {
      icon: ICONS.dot,
      text: hint ? `${base} ${hint.screen}` : base,
      csv: 'Lactating',
      since: status.since || '',
      hint,
      member: true,
    };
  }
  return {
    icon: ICONS.open,
    text: t('reports.dmiForecastDry'),
    csv: 'Dry',
    since: '',
    hint: null,
    member: false,
  };
}

function buildAnimalRow(animal, member, asOf, today, ctx, animalsById, byCalf) {
  const source = weightSource(animal, ctx.animalWeightRecords, member.cls, asOf);
  const dmi = dmiOf(member.cls, member.lactating === true);
  const weightKg = member.weightKg > 0 ? member.weightKg : null;
  const heads = animalHeadCount(animal);
  const perHeadKg = source.kind === 'none' || source.lotKg == null
    ? null
    : (animal.isBulk === true ? (heads > 0 ? source.lotKg / heads : null) : source.lotKg);
  const birthDate = birthDateOf(animal, byCalf);
  const offspringLine = showsBirthRole(animal, ctx.classById);
  const showBirth = offspringLine && unweanedOn(animal, asOf) && !!birthDate && birthDate <= asOf;
  const ageMonths = showBirth ? forecastAgeMonths(birthDate, asOf) : null;
  const pregnancy = pregnancyOf(animal, asOf, today, ctx.calvingRecords);
  const lactation = lactationOf(animal, member, asOf, ctx, animalsById);
  const lotHeads = animal.isBulk === true ? heads : null;
  const split = animal.isBulk === true && animal.sex === 'female'
    && lactatingHeadsOnLot(animal, asOf, ctx.animalLactationPeriods) > 0
    && heads - lactatingHeadsOnLot(animal, asOf, ctx.animalLactationPeriods) > 0;
  return {
    animalId: animal.id,
    label: animalLabel(animal),
    sex: animal.sex || '',
    sexCsv: sexCsv(animal.sex),
    className: member.cls?.name || '',
    speciesLabel: speciesLabelOf(member.cls?.species),
    isBulk: animal.isBulk === true,
    lotHeads,
    heads: member.heads,
    split,
    attached: false,
    damId: null,
    damLabel: '',
    damNote: '',
    birthDate: birthDate || '',
    ageMonths,
    showBirth,
    birthText: showBirth
      ? t('reports.dmiForecastBorn', { date: formatShortDate(birthDate), age: ageMonths.toFixed(1) })
      : '',
    pregnancy,
    lactation,
    weightKg,
    perHeadKg,
    weight: { kind: source.kind, date: source.date || '', csv: source.csv, text: weightLabel(source) },
    dmiPct: dmi.pct,
    dmiSource: dmi.text,
    dmiSourceCsv: dmi.csv,
    forecastKg: weightKg == null ? null : weightKg * dmi.pct / 100,
    notes: '',
    lactatingMember: lactation.member,
  };
}

function attachmentPlan(sectionAnimals, animalsById, classById, byCalf) {
  const ids = new Set(sectionAnimals.map((animal) => animal.id));
  const damOf = new Map();
  const candidate = new Set();
  for (const animal of sectionAnimals) {
    const damId = damIdOf(animal, byCalf);
    damOf.set(animal.id, damId || null);
    if (!isOffspringRole(animal, classById)) continue;
    if (!damId || damId === animal.id || !ids.has(damId)) continue;
    const dam = animalsById.get(damId);
    if (!dam || dam.archivedAt) continue;
    candidate.add(animal.id);
  }
  const attached = new Map();
  for (const id of candidate) {
    const damId = damOf.get(id);
    if (candidate.has(damId)) continue;
    attached.set(id, damId);
  }
  return { attached, damOf, ids };
}

function applyLinks(rows, plan, animalsById, classById) {
  for (const row of rows) {
    const animal = animalsById.get(row.animalId);
    const damId = plan.damOf.get(row.animalId) || null;
    const dam = damId ? animalsById.get(damId) : null;
    row.damId = dam ? damId : null;
    row.damLabel = dam ? animalLabel(dam) : '';
    row.attached = plan.attached.get(row.animalId) === damId && !!damId;
    const outside = !!(dam && (dam.archivedAt || !plan.ids.has(damId)));
    row.damNote = isOffspringRole(animal, classById) && dam && !row.attached && outside
      ? t('reports.dmiForecastDamNote', { dam: row.damLabel })
      : '';
  }
}

function cmpBirth(a, b) {
  const ad = a.birthDate || '';
  const bd = b.birthDate || '';
  if (!ad && !bd) return 0;
  if (!ad) return 1;
  if (!bd) return -1;
  if (ad < bd) return -1;
  if (ad > bd) return 1;
  return 0;
}

function orderRows(rows, attached) {
  const blocks = [];
  const blockOf = new Map();
  for (const row of rows) {
    let block = blockOf.get(row.animalId);
    if (!block) {
      block = { animalId: row.animalId, rows: [] };
      blockOf.set(row.animalId, block);
      blocks.push(block);
    }
    block.rows.push(row);
  }
  const top = [];
  const calvesOf = new Map();
  for (const block of blocks) {
    const damId = attached.get(block.animalId);
    if (damId && blockOf.has(damId)) {
      const list = calvesOf.get(damId) || [];
      list.push(block);
      calvesOf.set(damId, list);
    } else top.push(block);
  }
  top.sort((a, b) => cmpLabel(a.rows[0].label, b.rows[0].label) || cmpLabel(a.animalId, b.animalId));
  for (const list of calvesOf.values()) {
    list.sort((a, b) => cmpBirth(a.rows[0], b.rows[0]) || cmpLabel(a.rows[0].label, b.rows[0].label) || cmpLabel(a.animalId, b.animalId));
  }
  const out = [];
  const seen = new Set();
  const push = (block) => {
    if (!block || seen.has(block.animalId)) return;
    seen.add(block.animalId);
    out.push(...block.rows);
    for (const calf of calvesOf.get(block.animalId) || []) push(calf);
  };
  for (const block of top) push(block);
  for (const block of blocks) push(block);
  return out;
}

function applyNotes(rows, onOpenEvent) {
  for (const row of rows) {
    const notes = [];
    if (row.lactation.hint) notes.push(row.lactation.hint.csv);
    if (!onOpenEvent) notes.push('not on an open event on this date');
    if (row.weight.kind === 'none') notes.push('no weight');
    if (row.damNote) notes.push(row.damNote);
    if (row.carriedBack) notes.push(t('reports.dmiForecastCarriedBack'));
    row.notes = notes.join('; ');
  }
}

function countsOf(rows) {
  let lactatingHeads = 0;
  const bred = new Set();
  const unknown = new Set();
  for (const row of rows) {
    if (row.lactatingMember) lactatingHeads += row.heads;
    if (row.pregnancy.key === 'bred') bred.add(row.animalId);
    if (row.pregnancy.key === 'unknown') unknown.add(row.animalId);
  }
  return { lactatingHeads, confirmedBred: bred.size, pregnancyUnknown: unknown.size };
}

function rowsForMembers(members, asOf, today, ctx, animalsById, classById, byCalf) {
  const sectionAnimals = [];
  const seen = new Set();
  const built = [];
  for (const member of members) {
    const animal = animalsById.get(member.animalId);
    if (!animal) continue;
    if (!seen.has(animal.id)) {
      seen.add(animal.id);
      sectionAnimals.push(animal);
    }
    built.push(buildAnimalRow(animal, member, asOf, today, ctx, animalsById, byCalf));
  }
  const plan = attachmentPlan(sectionAnimals, animalsById, classById, byCalf);
  applyLinks(built, plan, animalsById, classById);
  return orderRows(built, plan.attached);
}

function singleMember(animal, asOf, ctx) {
  const heads = animalHeadCount(animal);
  if (heads <= 0) return [];
  const cls = animal.classId ? (ctx.classById.get(animal.classId) || null) : null;
  const rec = ctx.animalWeightRecords ? latestWeightForAnimal(ctx.animalWeightRecords, animal.id, asOf) : null;
  let weightKg = null;
  if (rec && typeof rec.weightKg === 'number' && rec.weightKg > 0) weightKg = rec.weightKg;
  else if (cls && typeof cls.defaultWeightKg === 'number' && cls.defaultWeightKg > 0) weightKg = cls.defaultWeightKg * heads;
  const lactating = lactationStatusOn(animal, asOf, {
    calvingRecords: ctx.calvingRecords, animals: ctx.animals, animalClasses: ctx.animalClasses,
  }).lactating;
  return [{ animalId: animal.id, heads, weightKg, cls, lactating }];
}

function ungroupedLotMembers(animal, asOf, ctx) {
  const groupId = `__ungrouped__${animal.id}`;
  const gw = { id: `group:${groupId}`, groupId, dateLeft: null };
  const local = {
    ...ctx,
    memberships: [{ groupId, animalId: animal.id, dateJoined: '0001-01-01', dateLeft: null }],
  };
  return groupDayMembers(gw, asOf, { ...local, calvingRecords: local.calvingRecords });
}


function isReversedMembership(m) {
  return !!(m?.dateLeft && m?.dateJoined && m.dateLeft <= m.dateJoined);
}

function validMembershipsFor(animalId, memberships) {
  return (memberships || [])
    .filter((m) => m && m.animalId === animalId && m.groupId && m.dateJoined && !isReversedMembership(m))
    .slice()
    .sort((a, b) => cmpLabel(a.dateJoined, b.dateJoined) || cmpLabel(a.id, b.id));
}

function weightDayOf(record) {
  const stamp = record?.recordedAt || record?.date || '';
  const day = String(stamp).slice(0, 10);
  return ISO_DAY.test(day) ? day : dayOf(stamp);
}

function groupStayCovers(groupId, asOf, windows) {
  for (const w of windows || []) {
    if (!w || w.groupId !== groupId || !w.dateJoined) continue;
    if (w.dateJoined > asOf) continue;
    if (w.dateLeft && w.dateLeft <= asOf) continue;
    return true;
  }
  return false;
}

/** On the farm on asOf. Birth and departure rules stay as they were. */
function presentOnFarm(animal, asOf, ctx) {
  if (!animal?.id) return false;
  const acquired = dayOf(animal.acquiredDate);
  if (acquired) return acquired <= asOf;
  if (animal.birthDate && ISO_DAY.test(animal.birthDate)) return true;

  const evidence = [];
  for (const w of ctx.animalWeightRecords || []) {
    if (w.animalId !== animal.id) continue;
    const day = weightDayOf(w);
    if (day) evidence.push(day);
  }
  for (const m of ctx.memberships || []) {
    if (m.animalId !== animal.id) continue;
    const day = dayOf(m.dateJoined);
    if (day) evidence.push(day);
  }
  for (const c of ctx.calvingRecords || []) {
    if (c.calfId !== animal.id) continue;
    const day = calvingDayOf(c.calvedAt);
    if (day) evidence.push(day);
  }
  const earliest = validMembershipsFor(animal.id, ctx.memberships)[0];
  if (earliest && groupStayCovers(earliest.groupId, asOf, ctx.groupWindows)) return true;
  if (evidence.some((day) => day <= asOf)) return true;
  if (evidence.length) return false;
  const created = dayOf(animal.createdAt);
  if (!created) return true;
  return created <= asOf;
}

function carriedMemberships(animals, memberships, asOf, present) {
  const extra = [];
  const carried = new Set();
  for (const animal of animals || []) {
    if (!present.has(animal.id)) continue;
    if (animal.birthDate && ISO_DAY.test(animal.birthDate) && animal.birthDate > asOf) continue;
    const mine = validMembershipsFor(animal.id, memberships);
    if (!mine.length) continue;
    const first = mine[0];
    if (!(asOf < first.dateJoined)) continue;
    const live = (memberships || []).some((m) => m.animalId === animal.id && isMembershipLive(m, m.groupId, asOf));
    if (live) continue;
    extra.push({
      id: 'carried-' + animal.id,
      animalId: animal.id,
      groupId: first.groupId,
      dateJoined: animal.birthDate && ISO_DAY.test(animal.birthDate) ? animal.birthDate : '0001-01-01',
      dateLeft: first.dateJoined,
      carriedBack: true,
    });
    carried.add(animal.id);
  }
  return { extra, carried };
}

function presentUngrouped(animal, asOf, liveIds, present) {
  if (!animal?.id || liveIds.has(animal.id)) return false;
  if (present && !present.has(animal.id)) return false;
  if (animal.birthDate && ISO_DAY.test(animal.birthDate) && animal.birthDate > asOf) return false;
  const cull = dayOf(animal.cullDate);
  if (cull) return cull > asOf;
  return animal.active !== false;
}

function decorateEvents(events) {
  return (events || []).map((event) => {
    if (event?.dateIn || !event?.id) return event;
    const dateIn = getEventStartDate(event.id);
    return dateIn ? { ...event, dateIn } : event;
  });
}

function openGroupIds(asOf, input) {
  const events = decorateEvents(input.events);
  const groupWindows = input.groupWindows || [];
  if (!events.length || !groupWindows.length) return new Set();
  const { windows } = farmDemandWindowsOn(asOf, {
    groupWindows,
    events,
    groups: input.groups || [],
    paddockWindows: input.paddockWindows || [],
  });
  return new Set(windows.map((gw) => gw.groupId).filter(Boolean));
}

function blankSection(group, openIds) {
  return {
    id: group.id,
    name: group.name || '',
    kind: 'group',
    archived: !!group.archivedAt,
    archivedDate: group.archivedAt ? dayOf(group.archivedAt) : null,
    onOpenEvent: openIds.has(group.id),
    empty: true,
    head: 0,
    totalWeightKg: 0,
    avgWeightKg: null,
    dmiPct: null,
    forecastKg: 0,
    lactatingHeads: 0,
    confirmedBred: 0,
    pregnancyUnknown: 0,
    weightGap: false,
    excluded: false,
    rows: [],
  };
}

function computeForecast(input) {
  const asOf = input.asOf;
  const today = input.today || asOf;
  const unitSystem = input.unitSystem === 'metric' ? 'metric' : 'imperial';
  const groups = input.groups || [];
  const animals = input.animals || [];
  const memberships = input.memberships || [];
  const animalsById = new Map(animals.map((animal) => [animal.id, animal]));
  const classById = classesById(input.animalClasses);
  const ctx = {
    memberships,
    animals,
    animalClasses: input.animalClasses || [],
    animalWeightRecords: input.animalWeightRecords || [],
    calvingRecords: input.calvingRecords || [],
    animalLactationPeriods: input.animalLactationPeriods || [],
    classById,
  };
  const byCalf = indexByCalf(ctx.calvingRecords);
  const openIds = openGroupIds(asOf, input);
  const presenceCtx = { ...ctx, groupWindows: input.groupWindows || [] };
  const present = new Set();
  for (const animal of animals) {
    if (presentOnFarm(animal, asOf, presenceCtx)) present.add(animal.id);
  }
  const carriedInfo = carriedMemberships(animals, memberships, asOf, present);
  const reportMemberships = memberships
    .filter((m) => m?.animalId && present.has(m.animalId))
    .concat(carriedInfo.extra);
  ctx.memberships = reportMemberships;
  const liveIds = new Set();
  for (const membership of reportMemberships) {
    if (!membership?.animalId || !membership.groupId) continue;
    if (isMembershipLive(membership, membership.groupId, asOf)) liveIds.add(membership.animalId);
  }

  const sections = [];
  const sorted = groups.slice().sort((a, b) => cmpLabel(a.name, b.name) || cmpLabel(a.id, b.id));
  for (const group of sorted) {
    const live = reportMemberships.some((membership) => isMembershipLive(membership, group.id, asOf));
    if (group.archivedAt && !live) continue;
    const gw = { id: `group:${group.id}`, groupId: group.id, dateLeft: null };
    const members = groupDayMembers(gw, asOf, { ...ctx, calvingRecords: ctx.calvingRecords });
    if (!members.length) {
      sections.push(blankSection(group, openIds));
      continue;
    }
    const demand = groupDayDmi(gw, asOf, { ...ctx, calvingRecords: ctx.calvingRecords });
    const rows = rowsForMembers(members, asOf, today, ctx, animalsById, classById, byCalf);
    for (const row of rows) row.carriedBack = carriedInfo.carried.has(row.animalId);
    applyNotes(rows, openIds.has(group.id));
    const counts = countsOf(rows);
    sections.push({
      id: group.id,
      name: group.name || '',
      kind: 'group',
      archived: !!group.archivedAt,
      archivedDate: group.archivedAt ? dayOf(group.archivedAt) : null,
      onOpenEvent: openIds.has(group.id),
      empty: false,
      head: demand.head || 0,
      totalWeightKg: (demand.head || 0) * (demand.avgWeightKg || 0),
      avgWeightKg: demand.avgWeightKg,
      dmiPct: demand.dmiPct,
      forecastKg: demand.kg,
      ...counts,
      weightGap: members.some((member) => !(member.weightKg > 0)),
      excluded: false,
      rows,
    });
  }

  const looseMembers = [];
  for (const animal of animals) {
    if (!presentUngrouped(animal, asOf, liveIds, present)) continue;
    if (animal.isBulk === true && animal.sex === 'female') looseMembers.push(...ungroupedLotMembers(animal, asOf, ctx));
    else looseMembers.push(...singleMember(animal, asOf, ctx));
  }
  let ungrouped = null;
  if (looseMembers.length) {
    const rows = rowsForMembers(looseMembers, asOf, today, ctx, animalsById, classById, byCalf);
    applyNotes(rows, true);
    const counts = countsOf(rows);
    const head = rows.reduce((sum, row) => sum + (row.heads || 0), 0);
    const weighed = rows.every((row) => row.weightKg > 0);
    const totalWeightKg = rows.reduce((sum, row) => sum + (row.weightKg > 0 ? row.weightKg : 0), 0);
    const forecastKg = rows.reduce((sum, row) => sum + (row.forecastKg == null ? 0 : row.forecastKg), 0);
    ungrouped = {
      id: 'ungrouped',
      name: t('reports.dmiForecastNotInGroup'),
      kind: 'ungrouped',
      archived: false,
      archivedDate: null,
      onOpenEvent: true,
      empty: false,
      head,
      totalWeightKg,
      avgWeightKg: weighed && head > 0 ? totalWeightKg / head : null,
      dmiPct: null,
      forecastKg,
      ...counts,
      weightGap: false,
      excluded: true,
      rows,
    };
  }

  const grand = {
    head: 0,
    totalWeightKg: 0,
    forecastKg: 0,
    lactatingHeads: 0,
    confirmedBred: 0,
    pregnancyUnknown: 0,
  };
  for (const section of sections) {
    grand.head += section.head || 0;
    grand.totalWeightKg += section.totalWeightKg || 0;
    grand.forecastKg += section.forecastKg || 0;
    grand.lactatingHeads += section.lactatingHeads || 0;
    grand.confirmedBred += section.confirmedBred || 0;
    grand.pregnancyUnknown += section.pregnancyUnknown || 0;
  }

  return {
    asOf,
    today,
    historical: asOf < today,
    unitSystem,
    unit: massUnit(unitSystem),
    groups: sections,
    ungrouped,
    grand,
  };
}

export function buildDmiForecast(input = {}) {
  const tz = input.tz || 'UTC';
  return withZone(tz, () => computeForecast(input));
}

function num(value, unitSystem) {
  if (value == null || !Number.isFinite(Number(value))) return null;
  return metricNumber(Number(value), unitSystem);
}

function summaryNotes(section) {
  const notes = [];
  if (section.weightGap) notes.push(WEIGHT_GAP);
  if (!section.onOpenEvent && !section.excluded) notes.push('not on an open event on this date');
  if (section.pregnancyUnknown > 0) notes.push(`${section.pregnancyUnknown} pregnancy unknown`);
  return notes.join('; ');
}

function animalCsvRow(section, row, model, unitSystem) {
  return {
    rowType: 'Animal',
    asOf: model.asOf,
    group: section.name,
    animal: row.label,
    className: row.className,
    species: row.speciesLabel,
    sex: row.sexCsv,
    lotHeads: row.lotHeads,
    head: row.heads,
    pregnancy: row.pregnancy.csv,
    bredDate: row.pregnancy.date || null,
    lactation: row.lactation.csv,
    lactatingSince: row.lactation.since || null,
    weight: num(row.weightKg, unitSystem),
    weightPerHead: num(row.perHeadKg, unitSystem),
    weightSource: row.weight.csv,
    weightDate: row.weight.date || null,
    dmiPct: row.dmiPct,
    dmiSource: row.dmiSourceCsv,
    forecast: num(row.forecastKg, unitSystem),
    notes: row.notes,
    dam: row.damLabel || null,
    attached: row.attached ? 'Yes' : 'No',
    birthDate: row.showBirth ? row.birthDate : null,
    ageMonths: row.showBirth ? row.ageMonths : null,
  };
}

function summaryCsvRow(section, model, unitSystem) {
  const empty = section.empty;
  return {
    rowType: 'Group summary',
    asOf: model.asOf,
    group: section.name,
    animal: null,
    className: null,
    species: null,
    sex: null,
    lotHeads: null,
    head: section.head,
    pregnancy: `${section.confirmedBred} confirmed bred`,
    bredDate: null,
    lactation: `${section.lactatingHeads} lactating`,
    lactatingSince: null,
    weight: empty ? null : num(section.totalWeightKg, unitSystem),
    weightPerHead: empty || section.avgWeightKg == null ? null : num(section.avgWeightKg, unitSystem),
    weightSource: null,
    weightDate: null,
    dmiPct: empty ? null : section.dmiPct,
    dmiSource: null,
    forecast: empty ? null : num(section.forecastKg, unitSystem),
    notes: summaryNotes(section),
    dam: null,
    attached: null,
    birthDate: null,
    ageMonths: null,
  };
}

export function dmiForecastCsvModel(model, unitSystem = model?.unitSystem) {
  const unit = massUnit(unitSystem);
  const columns = [
    { header: 'Row type', key: 'rowType' },
    { header: 'As of', key: 'asOf' },
    { header: 'Group', key: 'group' },
    { header: 'Animal', key: 'animal' },
    { header: 'Class', key: 'className' },
    { header: 'Species', key: 'species' },
    { header: 'Sex', key: 'sex' },
    { header: 'Lot head count', key: 'lotHeads', type: 'number' },
    { header: 'Head', key: 'head', type: 'number' },
    { header: 'Pregnancy status', key: 'pregnancy' },
    { header: 'Confirmed bred date', key: 'bredDate' },
    { header: 'Lactation status', key: 'lactation' },
    { header: 'Lactating since', key: 'lactatingSince' },
    { header: `Weight (${unit})`, key: 'weight', type: 'number' },
    { header: `Weight per head (${unit})`, key: 'weightPerHead', type: 'number' },
    { header: 'Weight source', key: 'weightSource' },
    { header: 'Weight date', key: 'weightDate' },
    { header: 'DMI % of BW', key: 'dmiPct', type: 'number' },
    { header: 'DMI % source', key: 'dmiSource' },
    { header: `Forecast daily DMI (${unit} DM/day)`, key: 'forecast', type: 'number' },
    { header: 'Notes', key: 'notes' },
    { header: 'Dam', key: 'dam' },
    { header: 'Attached to dam', key: 'attached' },
    { header: 'Birth date', key: 'birthDate' },
    { header: 'Age (months)', key: 'ageMonths', type: 'number' },
  ];
  const rows = [];
  const sections = [...(model?.groups || [])];
  if (model?.ungrouped) sections.push(model.ungrouped);
  for (const section of sections) {
    for (const row of section.rows) rows.push(animalCsvRow(section, row, model, unitSystem));
    rows.push(summaryCsvRow(section, model, unitSystem));
  }
  const grand = model?.grand || {};
  const grandNotes = grand.pregnancyUnknown > 0 ? `${grand.pregnancyUnknown} pregnancy unknown` : '';
  rows.push({
    rowType: 'All groups',
    asOf: model?.asOf || '',
    group: 'All groups',
    animal: null,
    className: null,
    species: null,
    sex: null,
    lotHeads: null,
    head: grand.head || 0,
    pregnancy: `${grand.confirmedBred || 0} confirmed bred`,
    bredDate: null,
    lactation: `${grand.lactatingHeads || 0} lactating`,
    lactatingSince: null,
    weight: num(grand.totalWeightKg, unitSystem),
    weightPerHead: grand.head > 0 ? num(grand.totalWeightKg / grand.head, unitSystem) : null,
    weightSource: null,
    weightDate: null,
    dmiPct: null,
    dmiSource: null,
    forecast: num(grand.forecastKg, unitSystem),
    notes: grandNotes,
    dam: null,
    attached: null,
    birthDate: null,
    ageMonths: null,
  });
  return { columns, rows };
}

function flag(icon, text, kind) {
  return el('span', { className: `reports-flag reports-flag-${kind || 'status'}` }, [
    el('span', { className: 'reports-flag-icon', 'aria-hidden': 'true' }, [icon]),
    el('span', { className: 'reports-flag-label' }, [text]),
  ]);
}

function rowDomId(row, prefix) {
  const base = `${prefix}-${row.animalId}`;
  if (!row.split) return base;
  return `${base}-${row.lactatingMember ? 'lactating' : 'dry'}`;
}

function animalBits(row) {
  const bits = [el('div', {}, [row.label])];
  if (row.isBulk && row.lotHeads != null) {
    bits.push(el('div', { className: 'reports-forecast-subtle' }, [
      t('reports.dmiAnimalBulkHeads', { count: row.lotHeads }),
    ]));
  }
  if (row.attached) {
    bits.push(el('div', { 'data-testid': 'reports-dmi-forecast-calf-of' }, [
      flag(ICONS.calf, t('reports.dmiForecastCalfOf', { dam: row.damLabel }), 'calf'),
    ]));
  }
  if (row.showBirth) {
    bits.push(el('div', { className: 'reports-forecast-subtle', 'data-testid': 'reports-dmi-forecast-born' }, [row.birthText]));
  }
  if (row.damNote) {
    bits.push(el('div', { className: 'reports-forecast-subtle', 'data-testid': 'reports-dmi-forecast-dam-note' }, [row.damNote]));
  }
  if (row.carriedBack) {
    bits.push(el('div', { className: 'reports-forecast-subtle', 'data-testid': 'reports-dmi-forecast-carried' }, [
      flag(ICONS.hist, t('reports.dmiForecastCarriedBack'), 'carried'),
    ]));
  }
  return bits;
}

function weightBits(row, unitSystem) {
  if (row.weightKg == null) return { text: '\u2014', perHead: null };
  const text = metricText(row.weightKg, unitSystem);
  const perHead = row.isBulk && row.perHeadKg != null
    ? t('reports.dmiAnimalPerHead', { amount: metricText(row.perHeadKg, unitSystem) })
    : null;
  return { text, perHead };
}

function summaryLines(section, unitSystem) {
  const counts = section.pregnancyUnknown > 0
    ? t('reports.dmiForecastCountsUnknown', {
      lactating: section.lactatingHeads, bred: section.confirmedBred, unknown: section.pregnancyUnknown,
    })
    : t('reports.dmiForecastCounts', { lactating: section.lactatingHeads, bred: section.confirmedBred });
  return [
    [t('reports.dmiForecastHeadLine'), String(section.head)],
    [t('reports.dmiForecastTotalWeight'), metricText(section.totalWeightKg, unitSystem)],
    [t('reports.dmiForecastAvgWeight'), section.avgWeightKg == null ? '\u2014' : metricText(section.avgWeightKg, unitSystem)],
    [t('reports.dmiForecastEffectivePct'), pctText(section.dmiPct)],
    [t('reports.dmiForecastGroupForecast'), metricText(section.forecastKg, unitSystem)],
    [counts, ''],
  ];
}

function summaryNode(section, unitSystem) {
  const list = el('ul', { className: 'reports-forecast-summary-list' });
  for (const [label, value] of summaryLines(section, unitSystem)) {
    list.appendChild(el('li', {}, [value ? `${label}: ${value}` : label]));
  }
  const kids = [
    el('h3', { className: 'reports-group-heading' }, [t('reports.dmiForecastSummary', { name: section.name })]),
    list,
  ];
  if (section.weightGap) {
    kids.push(el('p', { className: 'reports-note', 'data-testid': 'reports-dmi-forecast-weight-gap' }, [
      t('reports.dmiForecastWeightGap'),
    ]));
  }
  return el('div', { className: 'reports-forecast-summary', 'data-testid': 'reports-dmi-forecast-summary' }, kids);
}

function desktopTable(section, unitSystem) {
  const unit = massUnit(unitSystem);
  const headers = [
    t('reports.colAnimal'),
    t('reports.dmiForecastColClass'),
    t('reports.dmiForecastColHead'),
    t('reports.dmiForecastColPregnancy'),
    t('reports.dmiForecastColLactation'),
    t('reports.dmiForecastColWeight', { unit }),
    t('reports.dmiForecastColWeightSource'),
    t('reports.dmiForecastColDmiPct'),
    t('reports.dmiForecastColDmiSource'),
    t('reports.dmiForecastColForecast', { unit }),
  ];
  const head = el('tr');
  for (const header of headers) head.appendChild(el('th', { scope: 'col' }, [header]));
  const body = el('tbody');
  for (const row of section.rows) {
    const shown = weightBits(row, unitSystem);
    const tr = el('tr', {
      className: row.attached ? 'reports-forecast-attached' : '',
      'data-testid': rowDomId(row, 'reports-dmi-forecast-row'),
      'data-animal-id': row.animalId,
      'data-attached': row.attached ? 'yes' : 'no',
    });
    const animal = el('td');
    for (const bit of animalBits(row)) animal.appendChild(bit);
    const klass = el('td');
    klass.appendChild(document.createTextNode(row.className || '\u2014'));
    if (row.speciesLabel) {
      klass.appendChild(el('div', { className: 'reports-forecast-subtle' }, [row.speciesLabel]));
    }
    const weight = el('td');
    weight.appendChild(document.createTextNode(shown.text));
    if (shown.perHead) weight.appendChild(el('div', { className: 'reports-forecast-subtle' }, [shown.perHead]));
    const cells = [
      animal,
      klass,
      el('td', {}, [String(row.heads)]),
      el('td', { 'data-testid': 'reports-dmi-forecast-pregnancy' }, [flag(row.pregnancy.icon, row.pregnancy.text, row.pregnancy.key)]),
      el('td', { 'data-testid': 'reports-dmi-forecast-lactation' }, [flag(row.lactation.icon, row.lactation.text, 'lactation')]),
      weight,
      el('td', {}, [row.weight.text]),
      el('td', {}, [pctText(row.dmiPct)]),
      el('td', {}, [row.dmiSource]),
      el('td', {}, [row.forecastKg == null ? '\u2014' : metricText(row.forecastKg, unitSystem)]),
    ];
    for (const cell of cells) tr.appendChild(cell);
    body.appendChild(tr);
  }
  const table = el('table', { className: 'reports-table reports-forecast-table' }, [
    el('thead', {}, [head]),
    body,
  ]);
  return el('div', {
    className: 'reports-table-scroll',
    tabindex: '0',
    'aria-label': t('reports.tableScrollLabel'),
  }, [table]);
}

function mobileCards(section, unitSystem) {
  const unit = massUnit(unitSystem);
  const cards = [];
  for (const row of section.rows) {
    const shown = weightBits(row, unitSystem);
    const card = el('article', {
      className: `reports-forecast-card${row.attached ? ' reports-forecast-attached' : ''}`,
      'data-testid': rowDomId(row, 'reports-dmi-forecast-card'),
      'data-animal-id': row.animalId,
      'data-attached': row.attached ? 'yes' : 'no',
    });
    const line1 = el('p', { className: 'reports-forecast-line' });
    line1.appendChild(document.createTextNode(row.label));
    if (row.className || row.speciesLabel) {
      line1.appendChild(document.createTextNode(` · ${[row.className, row.speciesLabel].filter(Boolean).join(' ')}`));
    }
    card.appendChild(line1);
    if (row.isBulk && row.lotHeads != null) {
      card.appendChild(el('p', { className: 'reports-forecast-subtle reports-forecast-line' }, [
        t('reports.dmiAnimalBulkHeads', { count: row.lotHeads }),
      ]));
    }
    if (row.attached) {
      card.appendChild(el('div', { 'data-testid': 'reports-dmi-forecast-calf-of' }, [
        flag(ICONS.calf, t('reports.dmiForecastCalfOf', { dam: row.damLabel }), 'calf'),
      ]));
    }
    if (row.showBirth) {
      card.appendChild(el('p', { className: 'reports-forecast-subtle reports-forecast-line', 'data-testid': 'reports-dmi-forecast-born' }, [row.birthText]));
    }
    card.appendChild(el('div', { className: 'reports-flag-row' }, [
      flag(row.pregnancy.icon, row.pregnancy.text, row.pregnancy.key),
      flag(row.lactation.icon, row.lactation.text, 'lactation'),
    ]));
    const weightLine = shown.perHead ? `${shown.text} (${shown.perHead})` : shown.text;
    card.appendChild(el('p', { className: 'reports-forecast-line' }, [
      `${t('reports.dmiForecastWeightLabel')} (${unit}): ${weightLine} · ${row.weight.text}`,
    ]));
    card.appendChild(el('p', { className: 'reports-forecast-line' }, [
      `${t('reports.dmiForecastDmiLabel')}: ${pctText(row.dmiPct)} · ${row.dmiSource}`,
    ]));
    card.appendChild(el('p', { className: 'reports-forecast-line' }, [
      `${t('reports.dmiForecastDailyLabel')} (${unit} DM/day): ${row.forecastKg == null ? '\u2014' : metricText(row.forecastKg, unitSystem)}`,
    ]));
    if (row.damNote) {
      card.appendChild(el('p', { className: 'reports-forecast-subtle reports-forecast-line', 'data-testid': 'reports-dmi-forecast-dam-note' }, [row.damNote]));
    }
    if (row.carriedBack) {
      card.appendChild(el('p', { className: 'reports-forecast-subtle reports-forecast-line', 'data-testid': 'reports-dmi-forecast-carried' }, [
        flag(ICONS.hist, t('reports.dmiForecastCarriedBack'), 'carried'),
      ]));
    }
    cards.push(card);
  }
  return cards;
}

function sectionNode(section, unitSystem) {
  const testId = section.kind === 'ungrouped' ? 'reports-dmi-forecast-ungrouped' : 'reports-dmi-forecast-group';
  const headKids = [t('reports.dmiForecastGroupHead', { name: section.name, head: section.head })];
  const flags = [];
  if (section.archived) {
    flags.push(flag(ICONS.archived, t('reports.dmiForecastArchived', { date: formatFarmDate(section.archivedDate) }), 'archived'));
  }
  if (!section.onOpenEvent && !section.excluded) {
    flags.push(flag(ICONS.event, t('reports.dmiForecastNotOnEvent'), 'event'));
  }
  const desktopKids = [desktopTable(section, unitSystem)];
  const mobileKids = mobileCards(section, unitSystem);
  if (section.empty) {
    const empty = el('p', { 'data-testid': 'reports-dmi-forecast-empty' }, [t('reports.dmiForecastEmpty')]);
    desktopKids.push(empty);
    mobileKids.push(el('p', { 'data-testid': 'reports-dmi-forecast-empty' }, [t('reports.dmiForecastEmpty')]));
  } else {
    desktopKids.push(summaryNode(section, unitSystem));
    mobileKids.push(summaryNode(section, unitSystem));
  }
  return el('section', {
    'data-testid': testId,
    'data-group-id': section.id,
    'data-group-name': section.name,
  }, [
    el('h2', { className: 'reports-group-heading' }, headKids),
    flags.length ? el('div', { className: 'reports-flag-row' }, flags) : null,
    el('div', { className: 'reports-forecast-desktop' }, desktopKids),
    el('div', { className: 'reports-forecast-mobile' }, mobileKids),
  ]);
}

function fillForecast(root, model, { farmName = '', onAsOfChange, onToday } = {}) {
  clear(root);
  root.dataset.today = model.today || '';
  root.dataset.asOf = model.asOf || '';
  const unitSystem = model.unitSystem;
  const input = el('input', {
    type: 'date',
    className: 'reports-period-input',
    'data-testid': 'reports-dmi-forecast-asof',
    max: model.today,
    'aria-label': t('reports.dmiForecastAsOfLabel'),
    onChange: (event) => {
      if (!event.target.isConnected || !onAsOfChange) return;
      onAsOfChange(event.target.value);
    },
  });
  input.value = model.asOf || '';
  const csv = dmiForecastCsvModel(model, unitSystem);
  const filename = dmiForecastCsvFilename(farmName, model.asOf);
  const button = csvExportButton({ filename, columns: csv.columns, rows: csv.rows });
  button.dataset.filename = filename;
  const asOfKids = [
    el('span', {}, [t('reports.dmiForecastAsOf', { date: formatFarmDate(model.asOf) })]),
  ];
  if (model.historical) asOfKids.push(flag(ICONS.hist, t('reports.dmiForecastHistorical'), 'historical'));
  const bar = el('div', { className: 'reports-period', 'data-testid': 'reports-dmi-forecast-asof-line' }, [
    ...asOfKids,
    el('label', { className: 'reports-period-label' }, [t('reports.dmiForecastAsOfLabel'), input]),
    el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      'data-testid': 'reports-dmi-forecast-today',
      onClick: () => { if (onToday) onToday(); },
    }, [t('reports.dmiForecastToday')]),
  ]);
  root.appendChild(el('h2', { className: 'reports-title', 'data-testid': 'reports-dmi-forecast-title' }, [
    t('reports.dmiForecastTitle'),
  ]));
  root.appendChild(bar);
  root.appendChild(button);
  root.appendChild(el('p', { className: 'reports-note', 'data-testid': 'reports-dmi-forecast-method' }, [
    t('reports.dmiForecastMethod'),
  ]));
  if (model.historical) {
    root.appendChild(el('p', { className: 'reports-note', 'data-testid': 'reports-dmi-forecast-history-note' }, [
      t('reports.dmiForecastHistoricalNote'),
    ]));
  }
  root.appendChild(el('p', { 'data-testid': 'reports-dmi-forecast-grand' }, [
    t('reports.dmiForecastGrand', {
      head: model.grand.head,
      weight: metricText(model.grand.totalWeightKg, unitSystem),
      massUnit: massUnit(unitSystem),
      amount: metricText(model.grand.forecastKg, unitSystem),
      unit: model.unit,
    }),
  ]));
  for (const section of model.groups) root.appendChild(sectionNode(section, unitSystem));
  if (model.ungrouped) root.appendChild(sectionNode(model.ungrouped, unitSystem));
}

export function renderDmiForecastView(model, opts) {
  const root = el('div', { className: 'reports-forecast', 'data-testid': 'reports-dmi-forecast' });
  fillForecast(root, model, opts);
  return root;
}

function loadInput(farm, asOf) {
  return {
    asOf,
    today: farm.today,
    tz: farm.tz,
    unitSystem: farm.unitSystem,
    groups: getAll('groups') || [],
    animals: getAll('animals') || [],
    memberships: getAll('animalGroupMemberships') || [],
    animalClasses: getAll('animalClasses') || [],
    animalWeightRecords: getAll('animalWeightRecords') || [],
    calvingRecords: getAll('animalCalvingRecords') || [],
    animalLactationPeriods: getAll('animalLactationPeriods') || [],
    events: getAll('events') || [],
    groupWindows: getAll('eventGroupWindows') || [],
    paddockWindows: getAll('eventPaddockWindows') || [],
  };
}

export function renderDmiForecastReport() {
  const root = el('div', { className: 'reports-forecast', 'data-testid': 'reports-dmi-forecast' });
  const paint = () => {
    const farm = readReportFarm();
    const asOf = resolveForecastAsOf(window.location.hash, farm.today);
    const model = buildDmiForecast(loadInput(farm, asOf));
    fillForecast(root, model, {
      farmName: farm.farmName,
      onAsOfChange: (value) => {
        const next = resolveForecastAsOf(`?asOf=${value}`, farm.today);
        writeForecastAsOf(next, farm.today);
        paint();
      },
      onToday: () => {
        writeForecastAsOf(farm.today, farm.today);
        paint();
      },
    });
  };
  paint();
  return root;
}
