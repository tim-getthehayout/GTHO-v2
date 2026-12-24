/**
 * @file Guided-setup card text from the bundled templates (cards.md). The client never parses md.
 * Output is plain text for textContent. A bad template falls back; this module never throws.
 */
import { CARD_FORMAT, CARD_MAPS, CARD_TEMPLATES } from './card-templates.js';
import { t, getLocale } from '../../../i18n/i18n.js';
import { getAll } from '../../../data/store.js';
import * as store from '../../../data/store.js';
import { display } from '../../../utils/units-core.js';
import { addDays } from '../../../calcs/primitives/time.js';
import { feedQuantityLabel } from '../../../utils/feed-units.js';

const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /\{([a-z][a-z0-9_]*)(?:\|([a-z_]+)(?::([a-z0-9_]+))?)?\}/g;
const FORMATTERS = new Set(['month_name', 'date', 'round', 'unit', 'label', 'yes_no', 'list']);
const SKIP_CHANGE = new Set(['id', 'operation_id', 'farm_id', 'created_at', 'updated_at']);
const DATE_COLUMNS = new Set(['birth_date', 'date_joined', 'date_left', 'purchase_date', 'moved_at']);
const WEIGHT_COLUMNS = new Set(['default_weight_kg', 'weight_per_unit_kg']);
const SEASON_COLUMNS = new Set(['season_start_month', 'season_start_day', 'season_end_month', 'season_end_day']);
const PAIRS = [
  { id: 'recovery_range', a: 'default_recovery_min_days', b: 'default_recovery_max_days', days: true },
  { id: 'forage_quality_range', a: 'forage_quality_scale_min', b: 'forage_quality_scale_max', days: false },
];
const LINK_ENTITY = {
  batch_id: 'batches', feed_type_id: 'feedTypes', location_id: 'locations', to_location_id: 'locations',
  from_location_id: 'locations', class_id: 'animalClasses', animal_id: 'animals', group_id: 'groups',
};
const SERVER_NAME = {
  batch_id: 'batch', feed_type_id: 'feed_type', location_id: 'location', to_location_id: 'location',
  class_id: 'class', animal_id: 'animal', group_id: 'group',
};
/** Placeholders a record row may name. Kept here so the client does not import the node bundler. */
const ROW_FIELDS = {
  locations: ['name', 'area_hectares', 'land_use', 'type', 'changes'],
  groups: ['name', 'is_milking', 'changes'],
  animal_classes: ['name', 'species', 'role', 'default_weight_kg', 'changes'],
  animals: ['name', 'tag_num', 'sex', 'birth_date', 'class_id', 'changes'],
  animal_group_memberships: ['name', 'animal_id', 'group_id', 'date_joined', 'date_left', 'changes'],
  feed_types: ['name', 'category', 'dm_pct', 'default_weight_kg', 'unit', 'changes'],
  forage_types: ['name', 'dm_pct', 'changes'],
  batches: ['name', 'feed_type_id', 'quantity', 'unit', 'weight_per_unit_kg', 'purchase_date', 'changes'],
  batch_location_balances: ['name', 'batch_id', 'location_id', 'quantity', 'quantity_with_unit', 'changes'],
  batch_moves: ['name', 'batch_id', 'to_location_id', 'from_location_id', 'quantity', 'quantity_with_unit', 'moved_at', 'changes'],
};
const NAME_TABLES = new Set(['locations', 'groups', 'animal_classes', 'feed_types', 'forage_types', 'batches']);
const QTY_TABLES = new Set(['batch_location_balances', 'batch_moves']);

const warned = new Set();

/** Tests call this so a later case can see a fresh warning. */
export function resetCardTemplateWarnings() {
  warned.clear();
}

function warnOnce(id, reason) {
  const key = String(id || 'unknown');
  if (warned.has(key)) return;
  warned.add(key);
  // eslint-disable-next-line no-console
  console.warn('[guided-card-template]', key, reason);
}

function bundleOf(options) {
  return {
    format: { ...CARD_FORMAT, ...(options.format || {}) },
    templates: options.templates || CARD_TEMPLATES,
    maps: options.maps || CARD_MAPS,
  };
}

function plain(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || UUID_TEXT.test(text)) return null;
  return text;
}

function present(value) {
  return value !== null && value !== undefined && value !== '';
}

function sameValue(a, b) {
  if (Object.is(a, b)) return true;
  if (!present(a) && !present(b)) return true;
  if (a !== null && typeof a === 'object') return false;
  if (b !== null && typeof b === 'object') return false;
  return String(a) === String(b);
}

function humanize(key) {
  const words = String(key ?? '').replace(/_/g, ' ').trim();
  if (!words) return '';
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

function trimZeros(text) {
  if (!text.includes('.')) return text;
  return text.replace(/0+$/, '').replace(/\.$/, '');
}

function roundText(value, decimals) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return trimZeros(n.toFixed(decimals));
}

function unitSystem() {
  try {
    // Same value as getUnitSystem(), read from the store so the boot graph does not pull preferences.js.
    const system = typeof store.getOperation === 'function' ? (store.getOperation()?.unitSystem ?? 'imperial') : 'imperial';
    return system === 'metric' ? 'metric' : 'imperial';
  } catch {
    return 'imperial';
  }
}

function locale() {
  return getLocale() || 'en';
}

function monthName(month, format) {
  const date = new Date(Date.UTC(2024, month - 1, 1));
  return new Intl.DateTimeFormat(locale(), {
    month: format.month_style === 'short' ? 'short' : 'long',
    timeZone: 'UTC',
  }).format(date);
}

function monthDayLabel(month, day, format) {
  return `${monthName(month, format)} ${day}`;
}

function validMonthDay(month, day) {
  if (!Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(2024, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function dayBefore(month, day) {
  // addDays (the shared calendar primitive) steps back one day; 2024 is a leap year, so Feb 29 is kept.
  const pad = (v) => String(v).padStart(2, '0');
  const prev = addDays('2024-' + pad(month) + '-' + pad(day), -1);
  return { month: Number(prev.slice(5, 7)), day: Number(prev.slice(8, 10)) };
}

function formatDate(value, format) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ''));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  const style = format.date_style === 'medium' ? 'medium' : 'long';
  return new Intl.DateTimeFormat(locale(), { dateStyle: style, timeZone: 'UTC' }).format(date);
}

function sectionName(section) {
  const key = `onboarding.guided.section.${section}`;
  const label = t(key);
  return label === key ? humanize(section) : label;
}

function recordCount(preview) {
  if (preview.row_count != null && Number.isFinite(Number(preview.row_count))) return Number(preview.row_count);
  if (preview.counts && preview.counts.rows != null && Number.isFinite(Number(preview.counts.rows))) return Number(preview.counts.rows);
  if (Array.isArray(preview.rows)) return preview.rows.length;
  return null;
}

function settingsSection(preview) {
  const fromLabel = (/^farm_settings:([a-z_]+)$/.exec(preview?.label ?? '') ?? [])[1] ?? null;
  if (preview?.settings && typeof preview.settings === 'object') return preview.settings.section || fromLabel;
  return fromLabel;
}

function uploadTable(card) {
  return card?.kind === 'memberships' ? 'animal_group_memberships' : card?.table;
}

function cardIdOf(preview) {
  const section = settingsSection(preview);
  if (section) return `settings.${section}`;
  if (preview?.tool === 'file_feedback' || preview?.table === 'submissions' || preview?.feedback) return 'feedback';
  const table = preview?.table;
  if (preview?.tool === 'insert' || preview?.tool === 'bulk_insert') return table ? `records.${table}.add` : null;
  if (preview?.tool === 'update') return table ? `records.${table}.change` : null;
  if (preview?.tool === 'archive') return table ? `records.${table}.archive` : null;
  return null;
}

function thingWord(add, count) {
  if (!add?.thing_one || !add?.thing_other) return null;
  return Number(count) === 1 ? add.thing_one : add.thing_other;
}

function fallbackTitle(preview, templates) {
  const section = settingsSection(preview);
  if (section) return t('onboarding.guided.preview.fallbackSection', { name: sectionName(section) });
  const table = preview?.kind === 'memberships' ? 'animal_group_memberships' : preview?.table;
  const count = recordCount(preview);
  const thing = thingWord(templates?.[`records.${table}.add`], count);
  if (thing != null && count != null) return t('onboarding.guided.preview.fallbackRecords', { count: String(count), thing });
  return t('onboarding.guided.preview.fallbackUnknown');
}

/** A plain fallback value: "—" when missing, Yes/No for booleans, a date as a date, a link as its name, a uuid as "—". */
function fallbackValue(column, value, row, format) {
  if (!present(value) && value !== 0 && value !== false) return format.empty;
  if (typeof value === 'boolean') return value ? format.yes : format.no;
  if (column.endsWith('_id')) return linkText(column, value, row, format) ?? format.empty;
  if (typeof value === 'string' && UUID_TEXT.test(value.trim())) return format.empty;
  if (DATE_COLUMNS.has(column) || column.endsWith('_date') || column.endsWith('_at')) return formatDate(value, format) ?? String(value);
  return String(value);
}

/**
 * Brief §6.5: the plain fallback body, so a card whose template fails is never blank.
 * Settings: one line per column, humanized label, "—" for empty, Yes/No; the farm year as month names.
 * Records and feedback: name first (when there is one), then "Label: value" pieces joined by " · ";
 * a change row shows only its changed columns, before → after.
 */
function fallbackBody(preview, format) {
  const section = settingsSection(preview);
  if (section === 'season') {
    const columns = preview.settings?.columns ?? [];
    const current = seasonEndpoint(columns, 'after', format);
    const now = current.start + format.range_joiner + current.end;
    if (settingsUnchanged(preview.settings)) return { settingsLines: [], farmYear: now, rows: [] };
    const prior = seasonEndpoint(columns, 'before', format);
    return { settingsLines: [], farmYear: prior.start + format.range_joiner + prior.end + format.changed_joiner + now, rows: [] };
  }
  if (section) {
    const lines = [];
    const plainValue = (v) => {
      if (!present(v) && v !== 0 && v !== false) return format.empty;
      if (typeof v === 'boolean') return v ? format.yes : format.no;
      return String(v);
    };
    for (const column of preview.settings?.columns ?? []) {
      const value = present(column.after) || column.after === 0 || column.after === false ? column.after : column.before;
      lines.push({
        column: column.column,
        changed: column.changed === true,
        label: humanize(column.column),
        before: plainValue(column.before),
        after: plainValue(column.after),
        value: plainValue(value),
        joiner: column.changed === true ? format.changed_joiner : null,
      });
    }
    if (!lines.length) lines.push({ column: 'empty', changed: false, label: '', value: format.empty, before: format.empty, after: format.empty, joiner: '' });
    return { settingsLines: lines, farmYear: null, rows: [] };
  }
  const table = preview?.kind === 'memberships' ? 'animal_group_memberships' : preview?.table;
  const isChange = preview?.tool === 'update';
  const rows = [];
  const sourceRows = preview?.rows?.length ? preview.rows : (preview?.tool === 'file_feedback' || preview?.feedback ? [preview] : []);
  for (const row of sourceRows) {
    const after = row.after ?? row.values ?? row ?? {};
    const before = row.before && typeof row.before === 'object' ? row.before : {};
    const parts = [];
    const name = table && ROW_FIELDS[table] ? recordName(table, row) : plain(after.name);
    if (name) parts.push(name);
    if (isChange) {
      const listed = Array.isArray(row.changed) ? row.changed : [...Object.keys(after), ...Object.keys(before)];
      const seen = new Set();
      for (const column of listed) {
        if (seen.has(column) || SKIP_CHANGE.has(column) || column === 'name') continue;
        seen.add(column);
        if (sameValue(before[column], after[column])) continue;
        parts.push(`${humanize(column)}: ${fallbackValue(column, before[column], row, format)}${format.changed_joiner}${fallbackValue(column, after[column], row, format)}`);
      }
    } else {
      for (const [column, value] of Object.entries(after)) {
        if (SKIP_CHANGE.has(column) || column === 'name' || column === 'names') continue;
        if (!present(value) && value !== 0 && value !== false) continue;
        parts.push(`${humanize(column)}: ${fallbackValue(column, value, row, format)}`);
      }
    }
    rows.push(parts.length ? parts.join(' · ') : format.empty);
  }
  if (!rows.length) rows.push(format.empty);
  return { settingsLines: [], farmYear: null, rows };
}

function emptyResult(preview, templates, id, reason, format = CARD_FORMAT) {
  warnOnce(id, reason);
  let body;
  try {
    body = fallbackBody(preview ?? {}, format);
  } catch {
    body = { settingsLines: [], farmYear: null, rows: [format.empty] };
  }
  return {
    title: fallbackTitle(preview, templates),
    source: null,
    kind: 'fallback',
    settingsLines: body.settingsLines,
    farmYear: body.farmYear,
    farmYearParts: null,
    rows: body.rows,
    fallback: true,
    empty: format.empty,
    cardId: id,
  };
}

function mapLookup(card, maps, name, value) {
  const key = `${name}.${value}`;
  if (card?.maps && Object.hasOwn(card.maps, key)) return card.maps[key];
  if (maps && Object.hasOwn(maps, key)) return maps[key];
  const prefix = `${name}.`;
  const has = (obj) => obj && Object.keys(obj).some((k) => k.startsWith(prefix));
  if (has(card?.maps) || has(maps)) return null;
  return undefined;
}

function formatUnit(name, value, format) {
  if (!present(value) && value !== 0) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  if (name === 'dm_pct' || name.endsWith('_pct')) return `${roundText(n, format.percent_decimals)}%`;
  const measure = name === 'area_hectares' ? 'area' : WEIGHT_COLUMNS.has(name) ? 'weight' : null;
  if (!measure) return roundText(n, format.rounding_default);
  const system = unitSystem();
  const decimals = measure === 'area' ? format.area_decimals : format.weight_decimals;
  // display() owns the metric→farm factor. Cards drop trailing zeros that toFixed keeps.
  const shown = display(n, measure, system, decimals);
  const space = shown.lastIndexOf(' ');
  if (space < 0) return trimZeros(shown);
  return `${trimZeros(shown.slice(0, space))} ${shown.slice(space + 1)}`;
}

function storeRecord(entity, id) {
  if (!entity || !present(id)) return null;
  try {
    return getAll(entity).find((row) => row.id === id) ?? null;
  } catch {
    return null;
  }
}

function linkName(column, value, row) {
  if (!present(value) && value !== 0) return null;
  if (column !== 'from_location_id') {
    const key = SERVER_NAME[column];
    const fromServer = plain(row?.names?.[key]) || plain(row?.names?.[column]);
    if (fromServer) return fromServer;
  }
  const stored = plain(storeRecord(LINK_ENTITY[column], value)?.name);
  if (stored) return stored;
  return plain(typeof value === 'string' ? value : null);
}

function linkText(column, value, row, format) {
  if (!present(value) && value !== 0) return null;
  return linkName(column, value, row) ?? format.empty;
}

function batchUnit(row, values) {
  const named = row?.names?.unit;
  if (typeof named === 'string' && named.trim() && !UUID_TEXT.test(named.trim())) return named.trim();
  const id = values?.batch_id ?? row?.after?.batch_id ?? row?.before?.batch_id ?? row?.values?.batch_id;
  const unit = storeRecord('batches', id)?.unit;
  if (typeof unit === 'string' && unit.trim()) return unit.trim();
  return null;
}

function quantityWithUnit(quantity, row, values, format) {
  if (!present(quantity) && quantity !== 0) return null;
  const rounded = roundText(quantity, format.rounding_default);
  if (rounded == null) return null;
  const unit = batchUnit(row, values);
  return unit ? feedQuantityLabel(rounded, unit) : rounded;
}

function formatChangeValue(table, column, value, row, format, maps, templates) {
  if (!present(value) && value !== 0 && value !== false) return format.empty;
  if (typeof value === 'boolean') return value ? format.yes : format.no;
  if (column === 'quantity' && QTY_TABLES.has(table)) return quantityWithUnit(value, row, row.after ?? row.values ?? {}, format) ?? format.empty;
  if (column.endsWith('_id')) return linkText(column, value, row, format) ?? format.empty;
  if (DATE_COLUMNS.has(column) || column.endsWith('_date')) return formatDate(value, format) ?? format.empty;
  if (column === 'area_hectares' || WEIGHT_COLUMNS.has(column) || column.endsWith('_pct') || column === 'dm_pct') {
    return formatUnit(column, value, format) ?? format.empty;
  }
  const add = templates[`records.${table}.add`];
  const mapped = mapLookup(add, maps, column, value);
  if (mapped === null) return format.empty;
  if (mapped !== undefined) return mapped;
  return String(value);
}

function columnLabel(table, column, templates) {
  const add = templates[`records.${table}.add`];
  return add?.labels?.[column] || humanize(column);
}

function changesText(table, row, format, maps, templates) {
  const before = row.before && typeof row.before === 'object' ? row.before : {};
  const after = row.after ?? row.values ?? {};
  const listed = Array.isArray(row.changed) ? row.changed : [...Object.keys(after), ...Object.keys(before)];
  const seen = new Set();
  const parts = [];
  for (const column of listed) {
    if (seen.has(column) || SKIP_CHANGE.has(column)) continue;
    seen.add(column);
    if (sameValue(before[column], after[column])) continue;
    if (!Object.hasOwn(before, column) && !Object.hasOwn(after, column)) continue;
    const label = columnLabel(table, column, templates);
    const left = formatChangeValue(table, column, before[column], row, format, maps, templates);
    const right = formatChangeValue(table, column, after[column], row, format, maps, templates);
    parts.push(`${label}: ${left}${format.changed_joiner}${right}`);
  }
  return parts.length ? parts.join(' · ') : null;
}

function tagName(tag) {
  if (!present(tag) || UUID_TEXT.test(String(tag).trim())) return null;
  return t('onboarding.guided.preview.tagNamed', { tag: String(tag) });
}

function recordName(table, row) {
  const after = row.after ?? row.values ?? {};
  const before = row.before && typeof row.before === 'object' ? row.before : null;
  if (NAME_TABLES.has(table)) return plain(before?.name) || plain(after.name);
  if (table === 'animals') {
    return plain(before?.name) || plain(after.name) || tagName(before?.tag_num ?? before?.tagNum ?? after.tag_num ?? after.tagNum);
  }
  if (table === 'animal_group_memberships') {
    const id = before?.animal_id ?? after.animal_id;
    const named = linkName('animal_id', id, row);
    if (named) return named;
    return tagName(before?.tag ?? after.tag ?? before?.tag_num ?? after.tag_num);
  }
  if (QTY_TABLES.has(table)) return linkName('batch_id', before?.batch_id ?? after.batch_id, row);
  return plain(before?.name) || plain(after.name);
}

function rowContext(table, row, format, maps, templates) {
  const after = row.after ?? row.values ?? {};
  const before = row.before && typeof row.before === 'object' ? row.before : {};
  const ctx = {};
  for (const field of ROW_FIELDS[table] || []) {
    ctx[field] = null;
    ctx[`${field}_before`] = null;
  }
  for (const field of ROW_FIELDS[table] || []) {
    if (field === 'name' || field === 'changes' || field === 'quantity_with_unit') continue;
    if (Object.hasOwn(after, field)) ctx[field] = LINK_ENTITY[field] ? linkText(field, after[field], row, format) : after[field];
    if (Object.hasOwn(before, field)) ctx[`${field}_before`] = LINK_ENTITY[field] ? linkText(field, before[field], row, format) : before[field];
  }
  ctx.name = recordName(table, row);
  ctx.changes = changesText(table, row, format, maps, templates);
  ctx.quantity_with_unit = QTY_TABLES.has(table) ? quantityWithUnit(after.quantity, row, after, format) : null;
  if (QTY_TABLES.has(table)) ctx.quantity_with_unit_before = quantityWithUnit(before.quantity, row, before, format);
  return ctx;
}

function applyFormatter(name, formatter, arg, raw, format, maps, card) {
  if (formatter && !FORMATTERS.has(formatter)) {
    const error = new Error(`formatter not allowed: ${formatter}`);
    error.fallback = true;
    throw error;
  }
  if (formatter === 'yes_no') {
    if (raw === true || raw === 'true') return format.yes;
    if (raw === false || raw === 'false') return format.no;
    return null;
  }
  if (!formatter && typeof raw === 'boolean') return raw ? format.yes : format.no;
  if (!present(raw) && raw !== 0) return null;
  if (formatter === 'round') {
    if (!/^[0-3]$/.test(arg ?? '')) {
      const error = new Error('bad round argument');
      error.fallback = true;
      throw error;
    }
    return roundText(raw, Number(arg));
  }
  if (formatter === 'date') return formatDate(raw, format);
  if (formatter === 'unit') return formatUnit(name, raw, format);
  if (formatter === 'month_name') {
    const month = Number(raw);
    if (!Number.isInteger(month) || month < 1 || month > 12) return null;
    return monthName(month, format);
  }
  if (formatter === 'label') {
    if (!arg) {
      const error = new Error('bad argument on label');
      error.fallback = true;
      throw error;
    }
    const hit = mapLookup(card, maps, arg, raw);
    if (hit === undefined) {
      const error = new Error(`label map missing: ${arg}`);
      error.fallback = true;
      throw error;
    }
    return hit === null ? format.empty : hit;
  }
  if (formatter === 'list') return Array.isArray(raw) ? raw.map((item) => String(item)).join('\n') : String(raw);
  if (formatter) {
    const error = new Error(`formatter not allowed: ${formatter}`);
    error.fallback = true;
    throw error;
  }
  return String(raw);
}

/**
 * Fills one template. `{` that is not a placeholder, an unknown name, or a bad formatter
 * returns { error }. An empty placeholder drops its " · " piece.
 */
export function fillTemplate(template, ctx, options = {}) {
  const { format, maps, card } = { format: CARD_FORMAT, maps: CARD_MAPS, card: null, ...options };
  const source = String(template ?? '');
  if ((source.match(/\{/g) || []).length !== (source.match(/\}/g) || []).length) return { error: 'unclosed brace' };
  const pieces = source.split(' · ');
  const out = [];
  for (const piece of pieces) {
    let missing = false;
    let error = null;
    TOKEN.lastIndex = 0;
    const text = piece.replace(TOKEN, (_full, name, formatter, arg) => {
      if (!Object.hasOwn(ctx, name)) {
        error = `unknown placeholder {${name}}`;
        return '';
      }
      try {
        const shown = applyFormatter(name, formatter, arg, ctx[name], format, maps, card);
        if (shown === null || shown === undefined || shown === '') {
          missing = true;
          return '';
        }
        return shown;
      } catch (err) {
        error = err.message || 'formatter';
        return '';
      }
    });
    if (error) return { error };
    if (text.includes('{') || text.includes('}')) return { error: 'bad placeholder' };
    if (!missing) out.push(text);
  }
  return { text: out.join(' · ') };
}

function formatSettingsValue(column, value, format, maps, card) {
  if (!present(value) && value !== 0 && value !== false) return format.empty;
  if (typeof value === 'boolean') return value ? format.yes : format.no;
  const mapped = mapLookup(card, maps, column.column, value);
  if (mapped === null) return format.empty;
  if (mapped !== undefined) return mapped;
  if (column.unit === '%') return `${value}%`;
  if (typeof column.unit === 'string' && column.unit.startsWith('$/')) {
    const n = Number(value);
    const money = Number.isFinite(n) ? n.toFixed(format.price_decimals) : String(value);
    return `$${money} per ${column.unit.slice(2)}`;
  }
  if (column.unit) return `${value} ${column.unit}`;
  return String(value);
}

function readSeason(columns, side) {
  const pick = (name) => {
    const column = (columns || []).find((item) => item.column === name);
    if (!column) return null;
    const value = side === 'before' ? column.before : column.after;
    if (!present(value) && value !== 0) return null;
    const n = Number(value);
    return Number.isInteger(n) ? n : null;
  };
  return {
    sm: pick('season_start_month'),
    sd: pick('season_start_day'),
    em: pick('season_end_month'),
    ed: pick('season_end_day'),
  };
}

function seasonEndpoint(columns, side, format) {
  const parts = readSeason(columns, side);
  if (!validMonthDay(parts.sm, parts.sd)) {
    return { start: monthDayLabel(1, 1, format), end: monthDayLabel(12, 31, format), invalid: true };
  }
  const start = monthDayLabel(parts.sm, parts.sd, format);
  if (validMonthDay(parts.em, parts.ed)) return { start, end: monthDayLabel(parts.em, parts.ed, format), invalid: false };
  const prev = dayBefore(parts.sm, parts.sd);
  return { start, end: monthDayLabel(prev.month, prev.day, format), invalid: false };
}

function betweenPlaceholders(template, left, right, fallback) {
  const match = new RegExp(`\\{${left}\\}([\\s\\S]*?)\\{${right}\\}`).exec(template || '');
  return match ? match[1] : fallback;
}

function seasonHalf(endpoint, template, format, startKey, endKey) {
  const joiner = endpoint.invalid ? format.range_joiner : betweenPlaceholders(template, startKey, endKey, format.range_joiner);
  return endpoint.start + joiner + endpoint.end;
}

function settingsUnchanged(settings) {
  if (settings?.no_changes === true) return true;
  return !(settings?.columns ?? []).some((column) => column.changed === true);
}

function rangeText(left, right, format, days) {
  const body = `${left}${format.range_joiner}${right}`;
  return days ? t('onboarding.guided.preview.recoveryDays', { range: body }) : body;
}

function pairLine(pair, columns, card, format) {
  const a = columns.find((column) => column.column === pair.a);
  const b = columns.find((column) => column.column === pair.b);
  const side = (column, which) => {
    if (!column) return format.empty;
    const value = which === 'before' ? column.before : column.after;
    return present(value) || value === 0 ? String(value) : format.empty;
  };
  const changed = a?.changed === true || b?.changed === true;
  const before = rangeText(side(a, 'before'), side(b, 'before'), format, pair.days);
  const after = rangeText(side(a, 'after'), side(b, 'after'), format, pair.days);
  return {
    column: pair.id,
    changed,
    label: card.labels?.[pair.id] || humanize(pair.id),
    before,
    after,
    value: after,
    joiner: null,
  };
}

function settingsLines(card, settings, format, maps) {
  const columns = settings?.columns ?? [];
  const consumed = new Set();
  const lines = [];
  for (const column of columns) {
    if (consumed.has(column.column) || SEASON_COLUMNS.has(column.column)) continue;
    const pair = PAIRS.find((item) => item.a === column.column || item.b === column.column);
    if (pair) {
      consumed.add(pair.a);
      consumed.add(pair.b);
      lines.push(pairLine(pair, columns, card, format));
      continue;
    }
    const changed = column.changed === true;
    lines.push({
      column: column.column,
      changed,
      label: card.labels?.[column.column] || humanize(column.column),
      before: formatSettingsValue(column, column.before, format, maps, card),
      after: formatSettingsValue(column, column.after, format, maps, card),
      value: formatSettingsValue(column, present(column.after) || column.after === 0 || column.after === false ? column.after : column.before, format, maps, card),
      joiner: null,
    });
  }
  return lines;
}

function renderSettings(preview, card, format, maps, templates, id) {
  const settings = preview.settings ?? { columns: [] };
  const unchanged = settingsUnchanged(settings);
  const titleTemplate = unchanged ? (card.title_unchanged || card.title) : card.title;
  if (!titleTemplate) return emptyResult(preview, templates, id, 'empty title', format);
  const title = fillTemplate(titleTemplate, { lines: '', label: '', value: '', before: '', after: '' }, { format, maps, card });
  if (title.error || !title.text) return emptyResult(preview, templates, id, title.error || 'empty title', format);
  const section = settingsSection(preview);
  let farmYear = null;
  let farmYearParts = null;
  if (section === 'season') {
    const current = seasonEndpoint(settings.columns, 'after', format);
    const prior = seasonEndpoint(settings.columns, 'before', format);
    const bodyTemplate = unchanged ? (card.unchanged || card.summary || '') : (card.summary || card.unchanged || '');
    if (unchanged) {
      farmYear = seasonHalf(current, bodyTemplate, format, 'start_date', 'end_date');
    } else {
      const arrow = betweenPlaceholders(bodyTemplate, 'end_date_before', 'start_date', format.changed_joiner);
      const before = seasonHalf(prior, bodyTemplate, format, 'start_date_before', 'end_date_before');
      const after = seasonHalf(current, bodyTemplate, format, 'start_date', 'end_date');
      farmYear = before + arrow + after;
      farmYearParts = { before, joiner: arrow, after };
    }
    if (!farmYear) return emptyResult(preview, templates, id, 'empty farm year', format);
  }
  const lines = section === 'season' ? [] : settingsLines(card, settings, format, maps);
  if (!farmYear && !lines.length) {
    const blank = emptyResult(preview, templates, id, 'empty settings body', format);
    blank.settingsLines = [{ column: 'empty', changed: false, label: '', value: format.empty, before: format.empty, after: format.empty, joiner: '' }];
    blank.empty = format.empty;
    return blank;
  }
  const joiner = (/\{before\}([\s\S]*?)\{after\}/.exec(card.line_changed || '') ?? [])[1] ?? format.changed_joiner;
  for (const line of lines) line.joiner = joiner;
  return { title: title.text, source: null, kind: 'settings', settingsLines: lines, farmYear, farmYearParts, rows: [], fallback: false, empty: format.empty, cardId: id };
}

function renderRecords(preview, card, format, maps, templates, id) {
  const table = preview.table;
  const add = templates[`records.${table}.add`];
  const count = recordCount(preview);
  const thing = thingWord(add, count ?? 0);
  if (!thing) return emptyResult(preview, templates, id, 'missing thing name', format);
  const titleCtx = { count: count ?? '', thing };
  for (const field of ROW_FIELDS[table] || []) {
    titleCtx[field] = null;
    titleCtx[`${field}_before`] = null;
  }
  const title = fillTemplate(card.title || '', titleCtx, { format, maps, card });
  if (title.error || !title.text) return emptyResult(preview, templates, id, title.error || 'empty title', format);
  const rows = [];
  for (const row of preview.rows ?? []) {
    const ctx = rowContext(table, row, format, maps, templates);
    ctx.count = count;
    ctx.thing = thing;
    const filled = fillTemplate(card.row || '{name}', ctx, { format, maps, card });
    if (filled.error) return emptyResult(preview, templates, id, filled.error, format);
    if (filled.text) rows.push(filled.text);
  }
  return { title: title.text, source: null, kind: 'records', settingsLines: [], farmYear: null, farmYearParts: null, rows, fallback: false, empty: format.empty, cardId: id };
}

function renderFeedback(preview, card, format, maps, templates, id) {
  const title = fillTemplate(card.title || '', { area: '', note: '' }, { format, maps, card });
  if (title.error || !title.text) return emptyResult(preview, templates, id, title.error || 'empty title', format);
  const sourceRows = preview.rows?.length ? preview.rows : [preview];
  const rows = [];
  for (const row of sourceRows) {
    const values = row.after ?? row.values ?? row;
    const filled = fillTemplate(card.row || '{area}: {note}', { area: values.area ?? null, note: values.note ?? null }, { format, maps, card });
    if (filled.error) return emptyResult(preview, templates, id, filled.error, format);
    if (filled.text) rows.push(filled.text);
  }
  return { title: title.text, source: null, kind: 'feedback', settingsLines: [], farmYear: null, farmYearParts: null, rows, fallback: false, empty: format.empty, cardId: id };
}

function renderDescribed(preview, options) {
  const { format, templates, maps } = bundleOf(options);
  const id = cardIdOf(preview);
  if (!id || !templates[id]) return emptyResult(preview, templates, id || 'unknown', 'missing template', format);
  const card = templates[id];
  if (id.startsWith('settings.')) return renderSettings(preview, card, format, maps, templates, id);
  if (id === 'feedback') return renderFeedback(preview, card, format, maps, templates, id);
  return renderRecords(preview, card, format, maps, templates, id);
}

/** Plain text for one guided preview card. Never throws. Guided cards have no source line. */
export function describePreview(preview, options = {}) {
  try {
    return renderDescribed(preview ?? {}, options);
  } catch (err) {
    const { templates, format } = bundleOf(options);
    return emptyResult(preview ?? {}, templates, cardIdOf(preview) || 'unknown', err?.message || 'render failed', format);
  }
}

function fileRowNumber(card, row) {
  const listed = card.include_rows?.[(row?.row ?? 0) - 1];
  return listed ?? row?.row;
}

function withMembershipLinks(card, row) {
  if (card?.kind !== 'memberships') return row;
  const n = fileRowNumber(card, row);
  const link = (card.links ?? []).find((item) => item.row === n) ?? (card.links ?? []).find((item) => item.row === row?.row);
  if (!link) return row;
  const after = { ...(row.after ?? row.values ?? {}) };
  if (present(link.tag)) after.animal_id = t('onboarding.guided.preview.tagNamed', { tag: String(link.tag) });
  if (present(link.group)) after.group_id = String(link.group);
  return { ...row, after };
}

/** Title and source line for an upload row card. Source is null when the file name is empty. */
export function describeUploadCard(card, options = {}) {
  const { format, templates, maps } = bundleOf(options);
  const table = uploadTable(card);
  const upload = templates['upload.rows'];
  const add = templates[`records.${table}.add`];
  const count = card?.include_rows?.length ?? 0;
  const thing = thingWord(add, count);
  if (!upload?.title || !thing) {
    warnOnce('upload.rows', 'missing upload template');
    return { title: fallbackTitle({ ...card, table, kind: card?.kind }, templates), source: null, fallback: true };
  }
  const ctx = { card: card.card ?? '', total_cards: card.total_cards ?? '', thing, file: card.source_document ?? '' };
  const title = fillTemplate(upload.title, ctx, { format, maps, card: upload });
  if (title.error || !title.text) {
    warnOnce('upload.rows', title.error || 'empty title');
    return { title: fallbackTitle({ ...card, table }, templates), source: null, fallback: true };
  }
  const file = typeof card.source_document === 'string' ? card.source_document.trim() : '';
  if (!file) return { title: title.text, source: null, fallback: false };
  const source = fillTemplate(upload.summary || upload.unchanged || '', { ...ctx, file }, { format, maps, card: upload });
  return { title: title.text, source: source.error ? null : (source.text || null), fallback: false };
}

/** One upload data row, without a "Row N:" prefix. Empty when the row has nothing to show. */
export function describeUploadRow(card, row, options = {}) {
  const { format, templates, maps } = bundleOf(options);
  const table = uploadTable(card);
  const record = templates[`records.${table}.add`];
  if (!record?.row || !ROW_FIELDS[table]) {
    warnOnce(`records.${table}.add`, 'missing template');
    return '';
  }
  const linked = withMembershipLinks(card, row ?? {});
  const ctx = rowContext(table, linked, format, maps, templates);
  ctx.count = card?.include_rows?.length ?? null;
  ctx.thing = thingWord(record, ctx.count);
  const filled = fillTemplate(record.row, ctx, { format, maps, card: record });
  if (filled.error) {
    warnOnce(`records.${table}.add`, filled.error);
    return '';
  }
  return filled.text || '';
}
