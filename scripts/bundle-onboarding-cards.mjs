#!/usr/bin/env node
/**
 * Bundles bots/templates/gtho-onboarding/cards/cards.md and the GENERAL_RULES format block
 * into src/features/onboarding/client/card-templates.js. The client never parses md.
 *
 *   node scripts/bundle-onboarding-cards.mjs           write the module
 *   node scripts/bundle-onboarding-cards.mjs --check   exit 1 when the module is stale or a template/format problem is found
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const TEMPLATE_DIR = 'bots/templates/gtho-onboarding';
export const CARDS_FILE = join(TEMPLATE_DIR, 'cards/cards.md');
export const RULES_FILE = join(TEMPLATE_DIR, 'GENERAL_RULES.md');
export const OUT_FILE = 'src/features/onboarding/client/card-templates.js';

export const FORMAT_DEFAULTS = Object.freeze({
  month_style: 'long',
  date_style: 'long',
  range_joiner: ' to ',
  changed_joiner: ' → ',
  rounding_default: 2,
  area_decimals: 2,
  weight_decimals: 0,
  price_decimals: 2,
  percent_decimals: 0,
  yes: 'Yes',
  no: 'No',
  empty: '—',
});

const FORMAT_ENUMS = { month_style: ['long', 'short'], date_style: ['long', 'medium'] };
const FORMAT_INTS = ['rounding_default', 'area_decimals', 'weight_decimals', 'price_decimals', 'percent_decimals'];
const FORMAT_QUOTED = ['range_joiner', 'changed_joiner'];
const FORMAT_WORDS = ['yes', 'no', 'empty'];

export const SETTINGS_SECTIONS = ['grazing', 'feeding', 'nutrient_prices', 'season', 'reporting', 'breeding', 'dairy'];
export const RECORD_TABLES = ['locations', 'groups', 'animal_classes', 'animals', 'animal_group_memberships', 'feed_types', 'forage_types', 'batches', 'batch_location_balances', 'batch_moves'];
export const ARCHIVABLE_TABLES = ['locations', 'groups', 'animal_classes', 'feed_types', 'forage_types', 'batches'];
export const NOT_ARCHIVABLE = ['animals', 'animal_group_memberships', 'batch_location_balances', 'batch_moves'];

/** Placeholders a record row may name, plus each one's `_before` twin. */
export const ROW_FIELDS = Object.freeze({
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
});

const FORMATTERS = new Set(['month_name', 'date', 'round', 'unit', 'label', 'yes_no', 'list']);
const TEXT_KEYS = ['title', 'title_unchanged', 'summary', 'unchanged', 'line', 'line_changed', 'row'];

/** Parses the format fence. A bad or missing value keeps that key's built-in default and warns. */
export function parseFormat(text) {
  const warnings = [];
  const match = /```format\n([\s\S]*?)```/.exec(String(text ?? ''));
  const format = { ...FORMAT_DEFAULTS };
  if (!match) {
    warnings.push('format block missing');
    return { format, warnings };
  }
  const raw = {};
  for (const line of match[1].split('\n')) {
    if (!line.trim()) continue;
    const idx = line.indexOf(': ');
    if (idx < 0) { warnings.push(`bad format line: ${line}`); continue; }
    raw[line.slice(0, idx).trim()] = line.slice(idx + 2).trim();
  }
  const known = new Set(Object.keys(FORMAT_DEFAULTS));
  for (const [key, value] of Object.entries(raw)) {
    if (!known.has(key)) { warnings.push(`unknown format key: ${key}`); continue; }
    if (FORMAT_ENUMS[key]) {
      if (!FORMAT_ENUMS[key].includes(value)) { warnings.push(`bad ${key}: ${value}`); continue; }
      format[key] = value;
    } else if (FORMAT_INTS.includes(key)) {
      if (!/^[0-3]$/.test(value)) { warnings.push(`bad ${key}: ${value}`); continue; }
      format[key] = Number(value);
    } else if (FORMAT_QUOTED.includes(key)) {
      const quoted = /^"(.*)"$/.exec(value);
      if (!quoted) { warnings.push(`bad ${key}: ${value}`); continue; }
      format[key] = quoted[1];
    } else if (FORMAT_WORDS.includes(key)) {
      if (!value || value.startsWith('"')) { warnings.push(`bad ${key}: ${value}`); continue; }
      format[key] = value;
    }
  }
  for (const key of known) {
    if (!(key in raw)) warnings.push(`format key missing: ${key}`);
  }
  return { format, warnings };
}

/** Parses ```card blocks. Missing title_unchanged copies title; missing unchanged copies summary. */
export function parseCards(text) {
  const errors = [];
  const cards = {};
  const source = String(text ?? '');
  const opens = (source.match(/```card /g) || []).length;
  const re = /```card ([^\n]+)\n([\s\S]*?)```/g;
  let found = 0;
  let match = re.exec(source);
  while (match) {
    found += 1;
    const id = match[1].trim();
    if (cards[id]) errors.push(`duplicate card ${id}`);
    const fields = {};
    const labels = {};
    const maps = {};
    for (const line of match[2].split('\n')) {
      if (!line.trim()) continue;
      const idx = line.indexOf(': ');
      if (idx < 0) { errors.push(`${id}: bad line ${line}`); continue; }
      const key = line.slice(0, idx).trim();
      const value = line.slice(idx + 2);
      if (key.startsWith('label.')) labels[key.slice('label.'.length)] = value;
      else if (key.startsWith('map.')) maps[key.slice('map.'.length)] = value;
      else fields[key] = value;
    }
    if (!fields.title_unchanged && fields.title) fields.title_unchanged = fields.title;
    if (!fields.unchanged && fields.summary) fields.unchanged = fields.summary;
    cards[id] = { ...fields, labels, maps };
    match = re.exec(source);
  }
  if (found !== opens) errors.push('unclosed card block');
  return { cards, maps: { ...(cards.defaults?.maps || {}) }, errors };
}

function allowedNames(id) {
  if (id.startsWith('settings.')) {
    if (id === 'settings.season') return new Set(['start_date', 'end_date', 'start_date_before', 'end_date_before']);
    return new Set(['lines', 'label', 'value', 'before', 'after']);
  }
  if (id === 'feedback') return new Set(['area', 'note']);
  if (id === 'upload.rows') return new Set(['card', 'total_cards', 'thing', 'file']);
  if (id === 'defaults') return new Set();
  const rec = /^records\.([a-z0-9_]+)\.(add|change|archive)$/.exec(id);
  if (!rec || !ROW_FIELDS[rec[1]]) return null;
  const names = new Set(['count', 'thing']);
  for (const field of ROW_FIELDS[rec[1]]) {
    names.add(field);
    names.add(`${field}_before`);
  }
  return names;
}

function mapNamesOf(cards) {
  const names = new Set();
  for (const card of Object.values(cards)) {
    for (const key of Object.keys(card.maps || {})) {
      const dot = key.indexOf('.');
      if (dot > 0) names.add(key.slice(0, dot));
    }
  }
  return names;
}

function walkPlaceholders(id, template, names, mapNames, errors) {
  const opens = (template.match(/\{/g) || []).length;
  let seen = 0;
  let scan = 0;
  while (scan < template.length) {
    const start = template.indexOf('{', scan);
    if (start < 0) break;
    const end = template.indexOf('}', start);
    if (end < 0) { errors.push(`${id}: unclosed brace`); return; }
    const body = template.slice(start + 1, end);
    const token = /^([a-z][a-z0-9_]*)(?:\|([a-z_]+)(?::([a-z0-9_]+))?)?$/.exec(body);
    if (!token) { errors.push(`${id}: bad placeholder {${body}}`); scan = end + 1; continue; }
    seen += 1;
    const [, name, formatter, arg] = token;
    if (!names.has(name)) errors.push(`${id}: unknown placeholder {${name}}`);
    if (formatter) {
      if (!FORMATTERS.has(formatter)) errors.push(`${id}: formatter not allowed: ${formatter}`);
      else if (formatter === 'round') {
        if (!/^[0-3]$/.test(arg ?? '')) errors.push(`${id}: bad round argument`);
      } else if (formatter === 'label') {
        if (!arg || !mapNames.has(arg)) errors.push(`${id}: label map missing: ${arg ?? ''}`);
      } else if (arg) errors.push(`${id}: bad argument on ${formatter}`);
    }
    scan = end + 1;
  }
  if (seen !== opens) errors.push(`${id}: unclosed brace`);
}

/** Problems in a parsed card set. Format warnings are separate (parseFormat). */
export function lint(cards) {
  const errors = [];
  const mapNames = mapNamesOf(cards);
  const required = [
    ...SETTINGS_SECTIONS.map((s) => `settings.${s}`),
    ...RECORD_TABLES.flatMap((table) => [`records.${table}.add`, `records.${table}.change`]),
    ...ARCHIVABLE_TABLES.map((table) => `records.${table}.archive`),
    'feedback', 'upload.rows', 'defaults',
  ];
  for (const id of required) {
    if (!cards[id]) errors.push(`missing card ${id}`);
  }
  for (const table of NOT_ARCHIVABLE) {
    if (cards[`records.${table}.archive`]) errors.push(`archive card is not allowed for ${table}`);
  }
  for (const table of RECORD_TABLES) {
    const add = cards[`records.${table}.add`];
    if (add && (!add.thing_one || !add.thing_other)) errors.push(`records.${table}.add needs thing_one and thing_other`);
  }
  for (const [id, card] of Object.entries(cards)) {
    if (id !== 'defaults' && !card.title) errors.push(`${id}: missing title`);
    const names = allowedNames(id);
    if (!names) { errors.push(`${id}: unknown card id`); continue; }
    for (const key of TEXT_KEYS) {
      if (typeof card[key] === 'string') walkPlaceholders(id, card[key], names, mapNames, errors);
    }
  }
  return errors;
}

export function loadBundle(cardsText, rulesText) {
  const parsedFormat = parseFormat(rulesText);
  const parsed = parseCards(cardsText);
  const errors = [...parsedFormat.warnings, ...parsed.errors, ...lint(parsed.cards)];
  return { format: parsedFormat.format, cards: parsed.cards, maps: parsed.maps, errors };
}

function jsLiteral(value, indent) {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return JSON.stringify(value);
  const keys = Object.keys(value).sort();
  if (!keys.length) return 'Object.freeze({})';
  const pad = '  '.repeat(indent);
  const inner = keys.map((key) => `${pad}  ${JSON.stringify(key)}: ${jsLiteral(value[key], indent + 1)}`).join(',\n');
  return `Object.freeze({\n${inner},\n${pad}})`;
}

/** The generated client module. Only validated format values are written. */
export function renderModule({ format, cards, maps }) {
  const banner = '// GENERATED by scripts/bundle-onboarding-cards.mjs from bots/templates/gtho-onboarding/cards/cards.md and the GENERAL_RULES format block. Do not edit.\n';
  return `${banner}export const CARD_FORMAT = ${jsLiteral(format, 0)};\nexport const CARD_MAPS = ${jsLiteral(maps, 0)};\nexport const CARD_TEMPLATES = ${jsLiteral(cards, 0)};\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const cardsText = existsSync(CARDS_FILE) ? readFileSync(CARDS_FILE, 'utf8') : '';
  const rulesText = existsSync(RULES_FILE) ? readFileSync(RULES_FILE, 'utf8') : '';
  const loaded = loadBundle(cardsText, rulesText);
  const out = renderModule(loaded);
  if (loaded.errors.length) {
    console.error(loaded.errors.join('\n'));
    process.exit(1);
  }
  if (process.argv.includes('--check')) {
    const current = existsSync(OUT_FILE) ? readFileSync(OUT_FILE, 'utf8') : '';
    if (current !== out) {
      console.error(`${OUT_FILE} is stale: run node scripts/bundle-onboarding-cards.mjs`);
      process.exit(1);
    }
  } else {
    writeFileSync(OUT_FILE, out);
  }
}
