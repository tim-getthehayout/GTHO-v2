/**
 * @file #437 PR D Phase 2 D3a — the server row builder (brief §4.3, §4.5, §4.6, §13.2 seams 1–3, 5).
 * Code, not the model, turns every row of a confirmed mapping into a plain ROW SET: map, convert
 * units to metric, parse dates, check references by name, validate, dedupe. It never creates a
 * preview and never splits into 400-row runs (that is card-emitter.js), so D3-M1 can write the
 * same row set into its draft table. References stay by name here; ids are resolved at emission.
 */
import { ENTITY_MODULES } from '../../connector/server/entity-modules.js';
import { describeTable } from '../../connector/server/catalog.js';
import { existingIndex, findDuplicates } from './dedupe.js';
import { convert } from '../../../utils/units-core.js';

/** §3: tables a file may fill in Phase 2. animal_classes and forage_types are reference only. */
export const UPLOAD_TABLES = Object.freeze(['locations', 'groups', 'animals', 'feed_types', 'batches']);
/** Reference columns, matched by name (case and spacing ignored) to an existing row. */
export const REF_COLUMNS = Object.freeze({
  class_id: 'animal_classes', forage_type_id: 'forage_types', feed_type_id: 'feed_types', farm_id: 'farms',
});
/** Animals only: the group a row joins (memberships after the animals card) and its join date. */
export const PSEUDO_FIELDS = Object.freeze({ animals: Object.freeze(['group', 'date_joined']) });
/** Not filled from a file in Phase 2 (brief §10: dam and sire links deferred). */
const DEFERRED = new Set(['dam_id', 'sire_animal_id', 'sire_ai_bull_id']);
export const DATE_FORMATS = Object.freeze(['YYYY-MM-DD', 'M/D/Y', 'D/M/Y']);
export const CELL_MAX_CHARS = 500;

/** The fields a mapping may target for a table: [{column, type, unit_kind, ref}] (describe's writable columns). */
export function mappableFields(table, stamp) {
  if (!UPLOAD_TABLES.includes(table)) return [];
  const cols = describeTable(table, stamp).columns.filter((c) => (!c.read_only || c.column === 'farm_id') && !DEFERRED.has(c.column))
    .filter((c) => c.type !== 'uuid' || Object.hasOwn(REF_COLUMNS, c.column))
    .filter((c) => !['json', 'jsonb'].includes(c.type));
  const out = cols.map((c) => ({
    column: c.column, type: c.type, ref: REF_COLUMNS[c.column] ?? null,
    unit_kind: c.column === 'area_hectares' ? 'area' : /_kg$/.test(c.column) ? 'weight' : null,
  }));
  for (const p of PSEUDO_FIELDS[table] ?? []) out.push({ column: p, type: p === 'date_joined' ? 'date' : 'text', ref: p === 'group' ? 'groups' : null, unit_kind: null, pseudo: true });
  return out;
}

const norm = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const blank = (v) => v === null || v === undefined || String(v).trim() === '';

/** A date cell to YYYY-MM-DD by the confirmed format, or null when it can't be read. */
export function parseDateCell(value, format) {
  const s = String(value ?? '').trim();
  let y; let mo; let d;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) { [, y, mo, d] = m.map(Number); } else {
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
    if (!m || format === 'YYYY-MM-DD') return null;
    const [a, b, yy] = [Number(m[1]), Number(m[2]), Number(m[3])];
    [mo, d] = format === 'D/M/Y' ? [b, a] : [a, b];
    y = m[3].length === 2 ? 2000 + yy : yy;
  }
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (!Number.isFinite(t) || back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return back.toISOString().slice(0, 10);
}

/** A number cell (thousands commas and spaces allowed), or null. */
export function parseNumberCell(value) {
  const s = String(value ?? '').trim().replace(/[\s,]/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  return Number(s);
}

const TRUE = new Set(['true', 'yes', 'y', '1', 'x']);
const FALSE = new Set(['false', 'no', 'n', '0']);
export function parseBoolCell(value) {
  const s = norm(value);
  if (TRUE.has(s)) return true;
  if (FALSE.has(s)) return false;
  return null;
}

const round = (n, places = 6) => Math.round(n * 10 ** places) / 10 ** places;

/**
 * One mapped field value; {value} or {error}. Units convert to metric through the shared helper
 * (AGENTS.md "Metric internally"); mapping.units.area / .weight are 'metric' (default) or 'imperial'.
 */
export function convertValue(field, raw, mapping) {
  const valueMap = mapping.value_maps?.[field.column];
  let v = raw;
  if (valueMap && Object.hasOwn(valueMap, String(raw).trim())) v = valueMap[String(raw).trim()];
  if (blank(v)) return { value: null };
  if (field.type === 'date') {
    const iso = parseDateCell(v, mapping.date_format ?? 'YYYY-MM-DD');
    return iso ? { value: iso } : { error: 'date not readable' };
  }
  if (['numeric', 'int4', 'int2', 'int8', 'smallint', 'integer', 'float8'].includes(field.type)) {
    let n = typeof v === 'number' ? v : parseNumberCell(v);
    if (n === null || !Number.isFinite(n)) return { error: 'not a number' };
    if (field.unit_kind === 'area' && mapping.units?.area === 'imperial') n = round(convert(n, 'area', 'toMetric'));
    if (field.unit_kind === 'weight' && mapping.units?.weight === 'imperial') n = round(convert(n, 'weight', 'toMetric'));
    if (field.type !== 'numeric' && field.type !== 'float8' && !Number.isInteger(n)) return { error: 'not a whole number' };
    return { value: n };
  }
  if (field.type === 'bool') {
    const b = typeof v === 'boolean' ? v : parseBoolCell(v);
    return b === null ? { error: 'not yes or no' } : { value: b };
  }
  return { value: String(v).trim() };
}

/**
 * Builds the row set. file = {label, header, rows}; mapping = the confirmed mapping (columns,
 * units, date_format, value_maps, constants); farm = {stamp, operationId, refs: {table: [{id,
 * name}]}, existing: rows of the target table (archived included)}; leftOut = row numbers the
 * farmer unticked. Each entry: {target_table, row, values, refs, status, source_label, reason,
 * warnings, group, date_joined}. Statuses map onto the draft statuses (seam 2): new,
 * duplicate-of-existing, needs-attention, removed.
 */
export function buildRowSet({ file, mapping, farm, leftOut = [], modules = ENTITY_MODULES }) {
  const table = mapping.table;
  const fields = new Map(mappableFields(table, farm.stamp).map((f) => [f.column, f]));
  const notesFrom = (mapping.columns ?? []).filter((c) => c.to_notes === true).map((c) => c.source);
  const byHeader = new Map(file.header.map((h, i) => [h, i]));
  const refIndex = {};
  for (const [col, refTable] of Object.entries(REF_COLUMNS)) refIndex[col] = new Map((farm.refs?.[refTable] ?? []).map((r) => [norm(r.name), r.id]));
  const groupIndex = new Map((farm.refs?.groups ?? []).map((r) => [norm(r.name), r.id]));
  const removed = new Set(leftOut);
  const built = file.rows.map((cells, i) => {
    const row = i + 1;
    const entry = { target_table: table, row, values: {}, refs: {}, status: 'new', source_label: file.label, reason: null, warnings: [], group: null, date_joined: null };
    const problems = [];
    file.header.forEach((h, c) => {
      if (String(cells[c] ?? '').length > CELL_MAX_CHARS) problems.push('cell too long (column ' + h + ')');
    });
    const assign = (field, raw, source) => {
      const res = convertValue(field, raw, mapping);
      if (res.error) { problems.push(res.error + ' (column ' + source + ')'); return; }
      if (field.pseudo) { entry[field.column] = res.value; return; }
      if (field.ref) { if (res.value !== null) entry.refs[field.column] = String(res.value); return; }
      entry.values[field.column] = res.value;
    };
    for (const [column, value] of Object.entries(mapping.constants ?? {})) {
      const field = fields.get(column);
      if (field) assign(field, value, 'constant ' + column);
    }
    for (const col of mapping.columns ?? []) {
      if (!col.field) continue;
      const field = fields.get(col.field);
      const at = byHeader.get(col.source);
      if (!field || at === undefined) continue;
      assign(field, file.rows[i][at], col.source);
    }
    if (notesFrom.length) {
      const extra = notesFrom.map((s) => [s, String(cells[byHeader.get(s)] ?? '').trim()]).filter(([, v]) => v).map(([s, v]) => s + ': ' + v);
      if (extra.length) entry.values.notes = [entry.values.notes, ...extra].filter(Boolean).join('; ');
    }
    // References by name: checked here, resolved to ids only at emission (§13.2 seam 2).
    const resolved = {};
    for (const [col, name] of Object.entries(entry.refs)) {
      const id = refIndex[col]?.get(norm(name));
      if (!id) problems.push('not found in GTHO: ' + name + ' (' + col.replace(/_id$/, '') + ')');
      else resolved[col] = id;
    }
    if (entry.group !== null && !groupIndex.has(norm(entry.group))) problems.push('group not found in GTHO: ' + entry.group);
    if (!problems.length) {
      const mod = modules[table];
      if (mod?.create && mod?.validate) {
        const record = mod.create({ operationId: farm.operationId });
        const keys = new Map(Object.entries(mod.FIELDS ?? {}).map(([k, v]) => [v.sbColumn, k]));
        for (const [col, v] of Object.entries({ ...entry.values, ...resolved })) if (keys.has(col)) record[keys.get(col)] = v;
        if (Object.hasOwn(mod.FIELDS ?? {}, 'farmId') && !record.farmId) record.farmId = farm.defaultFarmId ?? null;
        const checked = mod.validate(record);
        if (!checked.valid) problems.push(...checked.errors);
      }
    }
    if (problems.length) { entry.status = 'needs-attention'; entry.reason = problems.join('; '); }
    return entry;
  });
  const keyed = built.map((e) => ({ row: e.row, values: { ...e.values, ...Object.fromEntries(Object.entries(e.refs)), farm_id: e.values.farm_id ?? farm.defaultFarmId ?? null } }));
  const dups = findDuplicates(table, keyed, existingIndex(table, farm.existing ?? []));
  built.forEach((e, i) => {
    const d = dups[i];
    if (d.warning) e.warnings.push(d.warning);
    if (e.status !== 'new') return;
    if (d.dup === 'existing') { e.status = 'duplicate-of-existing'; e.reason = d.archived ? 'already in GTHO (archived)' : 'already in GTHO'; }
    else if (d.dup === 'file') { e.status = 'needs-attention'; e.reason = 'repeats row ' + d.first; }
    else if (removed.has(e.row)) { e.status = 'removed'; e.reason = 'left out by you'; }
  });
  return built;
}

/** Counts for a row set (seam 2 statuses). */
export function rowSetCounts(rowSet) {
  const c = { new: 0, 'duplicate-of-existing': 0, 'needs-attention': 0, removed: 0, warnings: 0 };
  for (const r of rowSet) { c[r.status] += 1; c.warnings += r.warnings.length; }
  return c;
}
