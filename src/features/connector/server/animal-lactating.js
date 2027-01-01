/**
 * OI-0367: derived lactating and lactating_heads on MCP animal list and get.
 * Compute on read. Nothing stored.
 */
import { lactationStatusOn, lactatingHeadsOnLot } from '../../../calcs/lactation.js';
import { withZone } from '../../../calcs/primitives/time.js';
import { createRowLoader } from './read-rows.js';
import { isOffered } from './catalog.js';
import { ENTITY_MODULES } from './entity-modules.js';

const UNKNOWN = 'lactation-status-not-included';

function farmToday(timezone, nowMs) {
  if (timezone) {
    try {
      const text = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs));
      if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return { date: text, tz: timezone };
    } catch { /* UTC fallback */ }
  }
  return { date: new Date(nowMs).toISOString().slice(0, 10), tz: 'UTC' };
}

function toRecord(table, row) {
  const mod = ENTITY_MODULES[table];
  if (mod && typeof mod.fromSupabaseShape === 'function') return mod.fromSupabaseShape(row);
  return row;
}

async function tryLoad(rows, entity) {
  try {
    return { ok: true, rows: await rows(entity) };
  } catch {
    return { ok: false, rows: [] };
  }
}

export async function attachAnimalLactation(table, returnedRows, { begin, db, now }) {
  if (table !== 'animals' || !returnedRows.length) return { rows: returnedRows, unknown: null };
  const stamp = begin.schema_version;
  const loader = createRowLoader({ db, begin, tool: 'list' });
  const ops = await tryLoad(loader, 'operations');
  const operation = ops.ok ? (ops.rows[0] ?? null) : null;
  const clock = farmToday(operation?.timezone, (now || Date.now)());
  const day = clock.date;

  const animalsLoad = await tryLoad(loader, 'animals');
  const calvingLoad = isOffered('animal_calving_records', stamp) ? await tryLoad(loader, 'animalCalvingRecords') : { ok: false, rows: [] };
  const classesLoad = isOffered('animal_classes', stamp) ? await tryLoad(loader, 'animalClasses') : { ok: false, rows: [] };
  const periodsOffered = isOffered('animal_lactation_periods', stamp);
  const periodsLoad = periodsOffered ? await tryLoad(loader, 'animalLactationPeriods') : { ok: false, rows: [] };

  const individualOk = animalsLoad.ok && calvingLoad.ok && classesLoad.ok;
  const bulkOk = periodsLoad.ok;
  const classes = Object.fromEntries((classesLoad.rows || []).map((c) => [c.id, c]));
  const ctx = { calvingRecords: calvingLoad.rows, animals: animalsLoad.rows, animalClasses: classes };

  let unknown = false;
  const rows = withZone(clock.tz, () => returnedRows.map((row) => {
    const animal = toRecord('animals', row);
    if (animal.isBulk === true) {
      if (!bulkOk) {
        unknown = true;
        return { ...row, lactating: null, lactating_heads: null };
      }
      const heads = lactatingHeadsOnLot(animal, day, periodsLoad.rows);
      return { ...row, lactating: heads > 0, lactating_heads: heads };
    }
    if (!individualOk) {
      unknown = true;
      return { ...row, lactating: null, lactating_heads: null };
    }
    const status = lactationStatusOn(animal, day, ctx);
    const lactating = status.lactating === true;
    return { ...row, lactating, lactating_heads: lactating ? 1 : 0 };
  }));
  return { rows, unknown: unknown ? [UNKNOWN] : null };
}

export const ANIMAL_DERIVED_FIELDS = Object.freeze([
  {
    field: 'lactating',
    type: 'boolean',
    meaning: 'Whether this animal or bulk lot is lactating today in the farm\'s time zone. Read-only and derived; not stored.',
    read_only: true,
    day: "today in the farm's time zone",
    registry_id: 'ANI-LAC',
  },
  {
    field: 'lactating_heads',
    type: 'integer',
    meaning: 'Lactating head count today in the farm\'s time zone: 1 or 0 for a non-bulk animal, or the derived lactating heads of a bulk lot. Read-only and derived; not stored.',
    read_only: true,
    day: "today in the farm's time zone",
    registry_id: 'ANI-LAC',
  },
]);
