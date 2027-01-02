/**
 * @file #437 PR B P2a — what `list_tables` / `describe` report, and which columns `list` / `get`
 * may read. Brief: BOT_CONNECTOR_PR_B_2026-12-04.md §4, 060 §10.
 *
 * Columns come from the migration catalog (table-catalog.js, checked against 001–061 by the
 * PGlite harness), joined to the entity FIELDS (entity-fields.js, checked against src/entities).
 * A column or table added by a migration above the farm's schema stamp is not shown, so a read
 * never names a column the farm's database does not have yet (061 is held).
 */
import { TABLE_COLUMNS } from '../table-catalog.js';
import { ENTITY_FIELDS } from '../entity-fields.js';
import {
  READ_ONLY_TABLES, PULL_ONLY_TABLES, ARCHIVE_COLUMNS, HIDDEN_COLUMNS, SERVER_SET_COLUMNS, OWNER_ONLY_COLUMNS,
} from '../table-rules.js';
import { STAGED_COLUMNS, STAGED_TABLES } from '../../../data/schema-release.js';
import { unitLabel } from '../../../utils/units-core.js';

/** Stored weight unit, from the shared unit helper (OI-0278 lock: no unit literals here). */
const KG = unitLabel('weight', 'metric');

/** Plain unit from a column-name suffix (GTHO stores metric). Longest suffix first. */
const UNIT_SUFFIXES = [
  ['_kg_per_day', `${KG} per day`], ['_kg_per_l', `${KG} per litre`], ['_per_kg', `currency per ${KG}`],
  ['_kg_dm', `${KG} dry matter`], ['_kg', KG], ['_cm', 'cm'], ['_mm', 'mm'], ['_pct', 'percent'],
  ['_days', 'days'], ['_hours', 'hours'], ['_hectares', 'hectares'], ['_ha', 'hectares'], ['_m2', 'square metres'],
  ['_l', 'litres'], ['_au', 'animal units'],
];

function unitOf(column) {
  for (const [suffix, unit] of UNIT_SUFFIXES) if (column.endsWith(suffix)) return unit;
  return null;
}

function meaningOf(column, type) {
  if (column === 'id') return 'Row id (set by the server).';
  if (column === 'operation_id') return 'The farm operation (set by the server).';
  if (column === 'farm_id') return 'The farm. With one farm the server fills this; with more than one, pass the id from context.';
  if (column === 'created_at') return 'When the row was created.';
  if (column === 'updated_at') return 'When the row was last changed (used to detect conflicts).';
  if (column === 'archived') return 'Archived rows are hidden in the app but kept.';
  const words = column.replace(/_id$/, '').replace(/_/g, ' ');
  if (column.endsWith('_id')) return `Id of the related ${words}.`;
  if (type === 'bool') return `Whether ${words}.`;
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
}

/**
 * Column meanings that replace the generic text for one table (catalog 63). The generic
 * "Start date." / "End date." would mislead on lactation cohorts: the end is exclusive and an
 * empty end means the cohort is still lactating. Kept here, not in table-rules.js, which the
 * PGlite catalog harness also loads.
 */
const COLUMN_MEANINGS = {
  animal_lactation_periods: {
    animal_id: 'The female bulk lot (a lot of ewes, does, cows or heifers counted as a group) this cohort belongs to.',
    head_count: "Heads in this lactating cohort. Always above zero. The lot's lactating heads on a day are the sum of covering cohorts, capped at the lot's head count.",
    start_date: 'First lactating day of this cohort (inclusive).',
    end_date: 'First dry day (exclusive). Empty means still lactating. Must be after start_date.',
    calved_on: 'Original lambing, kidding or calving date of this cohort. Kept when part of the cohort is weaned. Must be on or before start_date.',
    notes: 'Free text.',
  },
  paddock_observations: {
    observed_at: "When the observation was taken. For event opening/closing observations linked to an event_paddock_windows row, this matches the window's date_opened/time_opened or date_closed/time_closed in the farm time zone (blank time = 12:00 noon); omit on insert to let the server fill it. Survey observations use the survey date.",
  },
};

const versionsAbove = (stamp, map) => Object.keys(map).map(Number).filter((v) => v > stamp);

function hiddenByStamp(table, stamp) {
  const hidden = new Set();
  for (const v of versionsAbove(stamp, STAGED_COLUMNS)) for (const c of STAGED_COLUMNS[v][table] || []) hidden.add(c);
  return hidden;
}

function tableHiddenByStamp(table, stamp) {
  return versionsAbove(stamp, STAGED_TABLES).some((v) => STAGED_TABLES[v].includes(table));
}

/** Offered table names at this farm stamp, sorted. */
export function offeredTables(stamp) {
  return Object.keys(TABLE_COLUMNS).filter((t) => !tableHiddenByStamp(t, stamp)).sort();
}

export function isOffered(table, stamp) {
  return typeof table === 'string' && Object.hasOwn(TABLE_COLUMNS, table) && !tableHiddenByStamp(table, stamp);
}

/** [{column, type, nullable, hasDefault}] the bot may read at this stamp. */
export function readableColumns(table, stamp) {
  const hidden = new Set([...(HIDDEN_COLUMNS[table] || []), ...hiddenByStamp(table, stamp)]);
  return TABLE_COLUMNS[table]
    .filter(([c]) => !hidden.has(c))
    .map(([column, type, nullable, hasDefault]) => ({ column, type, nullable, hasDefault }));
}

const hasColumn = (table, column) => TABLE_COLUMNS[table].some(([c]) => c === column);

/**
 * `writable` is true for every offered table except `operations` (Q-T1 A) and the two
 * pull-only historical tables. This replaces PR B's `pushed === true` rule so Tim's
 * "every table" lock (Q1 B, Q2 A) holds. farm_id is not a describe-time read_only column:
 * the server fills it when the operation has one farm, and the model must pass it when
 * there are several (§4.5).
 */
export function isWritableTable(table) {
  return !READ_ONLY_TABLES.includes(table) && !PULL_ONLY_TABLES.includes(table);
}

export function tableInfo(table) {
  return {
    table,
    writable: isWritableTable(table),
    archivable: isWritableTable(table) && ARCHIVE_COLUMNS.some((c) => hasColumn(table, c)),
    has_entity_module: Boolean(ENTITY_FIELDS[table]),
  };
}

export function describeTable(table, stamp) {
  const info = tableInfo(table);
  const fields = new Map((ENTITY_FIELDS[table]?.fields || []).map(([key, column, type, required]) => [column, { key, type, required }]));
  const ownerOnly = OWNER_ONLY_COLUMNS[table] || [];
  const columns = readableColumns(table, stamp).map(({ column, type, nullable, hasDefault }) => {
    const field = fields.get(column);
    return {
      column,
      field: field?.key ?? null,
      type,
      nullable,
      has_default: hasDefault,
      required: field ? field.required : !nullable && !hasDefault,
      unit: unitOf(column),
      meaning: COLUMN_MEANINGS[table]?.[column] ?? meaningOf(column, type),
      // Never supplied by the assistant: id/operation_id/timestamps, owner-only switches, read-only tables.
      // farm_id is excluded: §4.5 lets the model pass it when the operation has more than one farm.
      read_only: !info.writable || (SERVER_SET_COLUMNS.includes(column) && column !== 'farm_id') || ownerOnly.includes(column),
    };
  });
  return { ...info, read_only: !info.writable, columns };
}
