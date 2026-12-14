/**
 * @file #437 PR D D1b-2 slice 3 — the guided settings walkthrough's typed save (brief §3.4,
 * §15 ruling 5, T16 to T18).
 *
 * `set_farm_settings({section, values, source_document?})` previews an `update` of the farm's
 * single farm_settings row, one Settings section at a time. `values` are in the farm's display
 * units and name only that section's columns. Conversion and validation are the Settings screens'
 * own functions, imported, never copied: toStoredValue / toDisplayValue with the Farm card's
 * descriptors, validateFarmSetting (the entity check every Settings save runs), validateFarmSeason,
 * the Preg check and Return to cycle validators, and the Dairy card's density check.
 *
 * Saves only on the farmer's Approve: the token is an ordinary `update` token (065 gives an
 * onboarding login a preview id and no token), labelled 'farm_settings:<section>'. Only sections
 * the farm can use are offered (T16): breeding columns for the species it runs, dairy for dairy
 * farms. The T17 list is never a field here.
 */
import { FARM_FIELD_DESCRIPTORS } from '../../settings/farm-field-descriptors.js';
import { toDisplayValue, toStoredValue, storedSettingValue, STORED_DECIMALS } from '../../settings/unit-convert.js';
import {
  validatePregCheckThresholds, validateReturnToCycleDays, PREG_CHECK_SPECIES_SECTIONS, RETURN_TO_CYCLE_SPECIES_SECTIONS,
} from '../../settings/preg-check-rules.js';
import { checkMilkDensity, DENSITY_FIELD } from '../../settings/dairy-rules.js';
import { validateFarmSeason, resolveFarmSeason } from '../../../calcs/farm-season.js';
import { DEFAULT_PREG_CHECK_BY_FAMILY, DEFAULT_RETURN_TO_CYCLE_BY_FAMILY, speciesFamily } from '../../../calcs/bull-exposure.js';
import {
  validate as validateFarmSetting, fromSupabaseShape, FIELDS, resolveDairySettings,
} from '../../../entities/farm-setting.js';
import {
  RELEASED_SCHEMA_VERSION, ARCHIVED_METRICS_SCHEMA_VERSION, DAIRY_SCHEMA_VERSION,
} from '../../../data/schema-release.js';
import { unitLabel } from '../../../utils/units-core.js';
import { ToolError } from './tools-errors.js';
import { readableColumns } from './catalog.js';

/** The typed sections, in Settings order (§15 ruling 5, Design's section ids). */
export const SETTINGS_SECTION_IDS = Object.freeze(['grazing', 'feeding', 'nutrient_prices', 'season', 'reporting', 'breeding', 'dairy']);
export const SETTINGS_SECTION_STATES = Object.freeze(['answered', 'skipped']);
export const SETTINGS_SOURCE_DOCUMENT = 'settings walkthrough';
export const settingsLabel = (section) => `farm_settings:${section}`;
const LABEL = /^farm_settings:([a-z_]+)$/;
/** The section a committed farm_settings preview saved, or null. */
export function settingsSectionOfCommit(result) {
  if (result?.status !== 'committed' || result.table !== 'farm_settings' || result.tool !== 'update') return null;
  const m = LABEL.exec(String(result.label ?? ''));
  return m && SETTINGS_SECTION_IDS.includes(m[1]) ? m[1] : null;
}

const column = (key) => FIELDS[key].sbColumn;
const DESCRIPTOR = new Map(FARM_FIELD_DESCRIPTORS.map((f) => [f.key, f]));
const measure = (key) => ({ key, kind: 'measure', descriptor: DESCRIPTOR.get(key) });
const plain = (key, kind) => ({ key, kind });
const PREG_KEYS = new Map(PREG_CHECK_SPECIES_SECTIONS.flatMap((s) => [[s.exposureKey, s.family], [s.postKey, s.family]]));
const RTC_KEYS = new Map(RETURN_TO_CYCLE_SPECIES_SECTIONS.map((s) => [s.key, s.family]));

/**
 * T17 and the other guide-only rows of §3.4: never a field of the typed save. Named so the
 * refusal says where the farmer changes it.
 */
export const GUIDE_ONLY = Object.freeze({
  unit_system: 'Settings → Units', timezone: 'not editable after sign-up', currency: 'not editable after sign-up',
  name: 'not editable after sign-up', operation_name: 'not editable after sign-up', farm_name: 'not editable here',
  area: 'not editable here', connector_share_member_names: 'Settings → Connected assistants',
  milk_grazing_offset_days: 'the Milk screen', members: 'Settings → Members', user_preferences: 'Settings → Preferences',
  home_view: 'Settings → Preferences', quick_actions: 'Settings → Preferences', field_modules: 'Settings → Field mode',
});
const isThreshold = (col) => col.startsWith('threshold_');

/** Section definitions. `fields(facts)` lists the columns the farm can use (T16). */
const SECTIONS = Object.freeze({
  grazing: {
    released: () => true,
    fields: () => [plain('recoveryRequired', 'bool'), ...['defaultAuWeightKg', 'defaultResidualHeightCm', 'defaultUtilizationPct',
      'defaultRecoveryMinDays', 'defaultRecoveryMaxDays'].map(measure)],
  },
  feeding: {
    released: () => true,
    fields: () => ['feedDayGoal', 'forageQualityScaleMin', 'forageQualityScaleMax', 'baleRingResidueDiameterCm'].map(measure),
  },
  nutrient_prices: { released: () => true, fields: () => ['nPricePerKg', 'pPricePerKg', 'kPricePerKg'].map(measure) },
  season: {
    released: (ceiling) => ceiling >= 49,
    fields: () => ['seasonStartMonth', 'seasonStartDay', 'seasonEndMonth', 'seasonEndDay'].map((k) => plain(k, 'season')),
  },
  reporting: {
    released: (ceiling) => ceiling >= ARCHIVED_METRICS_SCHEMA_VERSION,
    fields: () => [plain('includeArchivedLocationsInMetrics', 'bool')],
  },
  breeding: {
    released: (ceiling) => ceiling >= 47,
    fields: (facts, ceiling) => [
      ...PREG_CHECK_SPECIES_SECTIONS.filter((s) => facts.families.has(s.family)).flatMap((s) => [s.exposureKey, s.postKey]).map((k) => plain(k, 'preg')),
      ...(ceiling >= 48 ? RETURN_TO_CYCLE_SPECIES_SECTIONS.filter((s) => facts.families.has(s.family)).map((s) => plain(s.key, 'rtc')) : []),
    ],
  },
  dairy: {
    released: (ceiling) => ceiling >= DAIRY_SCHEMA_VERSION,
    fields: (facts) => (facts.dairy ? [plain('dairyMode', 'enum'), plain('milkKgPerL', 'density'), plain('milkTotalsMode', 'enum')] : []),
  },
});

/** Every column any section can write (for the T17 test). */
export function allSectionColumns() {
  const all = { families: new Set(['cattle', 'sheep', 'goat']), dairy: true };
  return SETTINGS_SECTION_IDS.flatMap((id) => SECTIONS[id].fields(all, RELEASED_SCHEMA_VERSION).map((f) => column(f.key)));
}

/** The sections this farm can use, in Settings order (T16). */
export function availableSections(facts, ceiling = RELEASED_SCHEMA_VERSION) {
  return SETTINGS_SECTION_IDS.filter((id) => SECTIONS[id].released(ceiling) && SECTIONS[id].fields(facts, ceiling).length > 0);
}

function unitOf(field, unitSystem) {
  if (field.kind === 'density') return unitSystem === 'metric' ? `${unitLabel('weight', 'metric')} per L` : `${unitLabel('weight', 'imperial')} per gallon`;
  if (field.kind === 'preg' || field.kind === 'rtc') return 'days';
  if (field.kind !== 'measure') return null;
  const f = field.descriptor;
  if (f.measureType === null) return f.unitLabelKey === 'unit.pct' ? '%' : f.unitLabelKey === 'unit.days' ? 'days' : null;
  if (f.currency) return `$/${unitLabel('weight', unitSystem)}`;
  if (f.perDay) return `${unitLabel('weight', unitSystem)}/AU/day`;
  if (f.displayUnit === 'ft') return unitSystem === 'imperial' ? 'ft' : unitLabel(f.measureType, unitSystem);
  return unitLabel(f.measureType, unitSystem);
}

/**
 * Guided setup chat polish (brief 2026-12-10, item 3): a shown number rounded to the Settings
 * screen's display precision for the farm's unit system, as a number (so 3.9, not
 * 3.9370100000000003). Display and tool output only; the write path never calls this.
 */
function roundShown(value, decimals) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value;
  return Number(value.toFixed(decimals));
}
/** The Dairy card shows milk density with 2 decimals (dairy-settings.js `toFixed(2)`). */
const DENSITY_DISPLAY_DECIMALS = 2;

/** What the Settings screen shows for a field: the value in the farm's units, defaults resolved. */
function shownValue(field, record, unitSystem) {
  const v = record[field.key];
  switch (field.kind) {
    case 'measure': return roundShown(toDisplayValue(v ?? null, field.descriptor, unitSystem), field.descriptor?.precision?.[unitSystem] ?? 1);
    case 'season': {
      const s = resolveFarmSeason(record);
      return { seasonStartMonth: s.startMonth, seasonStartDay: s.startDay, seasonEndMonth: s.endMonth, seasonEndDay: s.endDay }[field.key];
    }
    case 'preg': return Number.isFinite(v) ? v : DEFAULT_PREG_CHECK_BY_FAMILY[PREG_KEYS.get(field.key)]?.[field.key.includes('Exposure') ? 'minDaysSinceExposure' : 'minDaysPostCalving'] ?? null;
    case 'rtc': return Number.isFinite(v) ? v : DEFAULT_RETURN_TO_CYCLE_BY_FAMILY[RTC_KEYS.get(field.key)] ?? null;
    case 'density': return roundShown(toDisplayValue(resolveDairySettings(record).milkKgPerL, DENSITY_FIELD, unitSystem), DENSITY_DISPLAY_DECIMALS);
    case 'enum': return resolveDairySettings(record)[field.key];
    case 'bool':
      return field.key === 'includeArchivedLocationsInMetrics' ? v !== false : v === true;
    default: return v ?? null;
  }
}

/** One section as the checklist and the model see it: columns, units and current values. */
export function describeSection(id, facts, ceiling = RELEASED_SCHEMA_VERSION) {
  return {
    section: id,
    columns: SECTIONS[id].fields(facts, ceiling).map((f) => ({
      column: column(f.key), unit: unitOf(f, facts.unitSystem), value: shownValue(f, facts.record, facts.unitSystem),
    })),
  };
}

/**
 * Reads what a section needs, as the given db (the hosted login under RLS): the farm's single
 * farm_settings row, the unit system and time zone, and the species of its classes (T16).
 */
export async function loadSettingsFacts(db, operationId, nowMs = Date.now()) {
  const rows = await db.select('farm_settings', new URLSearchParams({ select: readableColumns('farm_settings', RELEASED_SCHEMA_VERSION).map((c) => c.column).join(','), operation_id: `eq.${operationId}`, limit: '2' }));
  if (!rows.length) throw new ToolError('not_found', 'This farm has no farm settings yet.');
  if (rows.length > 1) throw new ToolError('validation', 'This operation has more than one farm: change its settings on the Settings screen.');
  const [operation] = await db.select('operations', new URLSearchParams({ select: 'id,unit_system,timezone', id: `eq.${operationId}`, limit: '1' }));
  const classes = await db.select('animal_classes', new URLSearchParams({ select: 'species,archived', operation_id: `eq.${operationId}` }));
  const live = classes.filter((c) => c.archived !== true);
  const record = fromSupabaseShape(rows[0]);
  const families = new Set(live.map((c) => speciesFamily(c.species)).filter(Boolean));
  const dairyMode = resolveDairySettings(record).dairyMode;
  return {
    row: rows[0], record, unitSystem: operation?.unit_system === 'metric' ? 'metric' : 'imperial',
    today: farmToday(operation?.timezone, nowMs), families,
    // T16: a dairy farm runs dairy cattle (classes seeded from the bootstrap species) or has dairy features on.
    dairy: dairyMode === 'on' || live.some((c) => c.species === 'dairy_cattle'),
  };
}

function farmToday(timezone, nowMs) {
  if (timezone) {
    try {
      const text = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs));
      if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    } catch { /* fall through */ }
  }
  return new Date(nowMs).toISOString().slice(0, 10);
}

const refuse = (message) => { throw new ToolError('not_writable', message); };

/**
 * The section's changes in stored values, checked exactly as the Settings screen checks them.
 * @returns {{changes: Record<string, unknown>, errors: Array<{column: string|null, message: string}>, fields: object[]}}
 */
export function sectionChanges(section, values, facts, ceiling = RELEASED_SCHEMA_VERSION) {
  if (!SETTINGS_SECTION_IDS.includes(section)) throw new ToolError('validation', `section must be one of ${SETTINGS_SECTION_IDS.join(', ')}.`);
  if (!availableSections(facts, ceiling).includes(section)) {
    throw new ToolError('not_writable', section === 'dairy' ? 'This farm does not run dairy: the dairy section is not offered.'
      : `The ${section} section is not offered on this farm.`);
  }
  if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length) {
    throw new ToolError('validation', 'values must name at least one column of the section.');
  }
  const fields = SECTIONS[section].fields(facts, ceiling);
  const byColumn = new Map(fields.map((f) => [column(f.key), f]));
  for (const col of Object.keys(values)) {
    if (byColumn.has(col)) continue;
    if (Object.hasOwn(GUIDE_ONLY, col)) refuse(`${col} is not changed by the assistant: ${GUIDE_ONLY[col]}.`);
    if (isThreshold(col)) refuse(`${col} is not changed by the assistant.`);
    refuse(`${String(col).slice(0, 64)} is not a column of the ${section} section on this farm.`);
  }

  const { unitSystem, record } = facts;
  const changes = {};
  const errors = [];
  const given = (f) => Object.hasOwn(values, column(f.key));
  for (const f of fields.filter(given)) {
    const v = values[column(f.key)];
    if (f.kind === 'measure') {
      // The Farm card: an empty field saves null (the column default); a number converts with the descriptor.
      if (v === null) changes[f.key] = null;
      else if (typeof v === 'number' && Number.isFinite(v)) {
        // Driver 0.4.3 (Design ruling on the units check): a value that shows the same as the current one
        // at the farm's display precision is unchanged and is left out, so it is never on the card as a
        // change and never written; a real change is stored at the column's stored precision.
        const got = storedSettingValue(v, record[f.key] ?? null, f.descriptor, unitSystem, {
          storedDecimals: STORED_DECIMALS[f.key], displayDecimals: f.descriptor?.precision?.[unitSystem] ?? 1,
        });
        if (!got.unchanged) changes[f.key] = got.value;
      }
      else errors.push({ column: column(f.key), message: `${column(f.key)} must be a number in the farm's units.` });
    } else if (f.kind === 'bool') {
      if (typeof v === 'boolean') changes[f.key] = v;
      else errors.push({ column: column(f.key), message: `${column(f.key)} must be true or false.` });
    } else if (f.kind === 'enum') {
      changes[f.key] = v;
    }
  }

  // Season: the Farm card validates all four values (current ones for any not given) and saves the normalized four.
  if (section === 'season') {
    const merged = Object.fromEntries(fields.map((f) => [f.key, given(f) ? values[column(f.key)] : shownValue(f, record, unitSystem)]));
    const check = validateFarmSeason(merged, facts.today);
    if (check.valid) Object.assign(changes, check.normalized);
    else for (const message of check.errors) errors.push({ column: null, message });
  }
  // Breeding: each card validates every species' values (current or default for any not given).
  if (section === 'breeding') {
    const all = (sections, keysOf, defaultOf) => Object.fromEntries(sections.flatMap((s) => keysOf(s).map((k) => {
      const col = column(k);
      return [k, Object.hasOwn(values, col) && byColumn.has(col) ? values[col] : (Number.isFinite(record[k]) ? record[k] : defaultOf(s, k))];
    })));
    const pregGiven = fields.some((f) => f.kind === 'preg' && given(f));
    const rtcGiven = fields.some((f) => f.kind === 'rtc' && given(f));
    if (pregGiven) {
      const check = validatePregCheckThresholds(all(PREG_CHECK_SPECIES_SECTIONS, (s) => [s.exposureKey, s.postKey],
        (s, k) => DEFAULT_PREG_CHECK_BY_FAMILY[s.family][k === s.exposureKey ? 'minDaysSinceExposure' : 'minDaysPostCalving']));
      if (check.valid) for (const f of fields) if (f.kind === 'preg' && given(f)) changes[f.key] = check.normalized[f.key];
      if (!check.valid) for (const message of check.errors) errors.push({ column: null, message });
    }
    if (rtcGiven) {
      const check = validateReturnToCycleDays(all(RETURN_TO_CYCLE_SPECIES_SECTIONS, (s) => [s.key], (s) => s.defaultDays));
      if (check.valid) for (const f of fields) if (f.kind === 'rtc' && given(f)) changes[f.key] = check.normalized[f.key];
      if (!check.valid) for (const message of check.errors) errors.push({ column: null, message });
    }
  }
  // Dairy: the Dairy card's density check (> 0, the exact factor kept when unchanged).
  const density = fields.find((f) => f.kind === 'density');
  if (density && given(density)) {
    const check = checkMilkDensity(values[column(density.key)], resolveDairySettings(record).milkKgPerL, unitSystem);
    if (check.valid) changes.milkKgPerL = check.milkKgPerL;
    else errors.push({ column: column(density.key), message: 'Milk density must be greater than 0.' });
  }

  // Every Settings save runs the entity check on the merged record (store update → validateFarmSetting).
  const checked = validateFarmSetting({ ...record, ...changes });
  if (!checked.valid) for (const message of checked.errors) errors.push({ column: null, message });
  return { changes, errors, fields };
}

/** The section's columns before and after, in the farm's units (the settings card). */
export function sectionCard(section, fields, facts, changes) {
  const after = { ...facts.record, ...changes };
  return {
    section,
    unit_system: facts.unitSystem,
    columns: fields.map((f) => {
      const before = shownValue(f, facts.record, facts.unitSystem);
      const next = shownValue(f, after, facts.unitSystem);
      return { column: column(f.key), unit: unitOf(f, facts.unitSystem), before, after: next, changed: Object.hasOwn(changes, f.key) && JSON.stringify(facts.record[f.key] ?? null) !== JSON.stringify(changes[f.key] ?? null) };
    }),
  };
}

/** Entity-key changes → farm_settings columns. */
export const changesToColumns = (changes) => Object.fromEntries(Object.entries(changes).map(([k, v]) => [column(k), v]));

export const VALIDATORS_FOR_TEST = Object.freeze({
  validateFarmSetting, validateFarmSeason, validatePregCheckThresholds, validateReturnToCycleDays, checkMilkDensity, toStoredValue, toDisplayValue,
});
