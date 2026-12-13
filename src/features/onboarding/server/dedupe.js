/**
 * @file #437 PR D Phase 2 D3a — duplicate detection, the ONE copy of the §4.6 natural keys
 * (brief §4.6, §13.2 seam 4; Design ruling 10). Called by the row builder now and by the D3-M1
 * draft checks later (T22). Skip and report (Q-D5 A): never merged, never updated. Not used by
 * bulk_insert, which stays as it is (D2 owns import-runner dedupe).
 */

/** Case and spacing ignored: trimmed, inner runs of space collapsed, lower case. */
export const normaliseKey = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Natural key fields per table (§4.6). locations are per farm (farm_id), the rest per operation.
 * animals with no tag_num are not deduped (warning instead).
 */
export const NATURAL_KEYS = Object.freeze({
  locations: Object.freeze(['farm_id', 'name']),
  groups: Object.freeze(['name']),
  feed_types: Object.freeze(['name']),
  animals: Object.freeze(['tag_num']),
  batches: Object.freeze(['name', 'purchase_date']),
});

/** The columns to read from existing rows (key fields plus archived markers). */
export const EXISTING_COLUMNS = Object.freeze({
  locations: 'id,farm_id,name,archived',
  groups: 'id,name,archived_at',
  feed_types: 'id,name,archived',
  animals: 'id,tag_num,active',
  batches: 'id,name,purchase_date,archived',
});

export const NO_TAG_WARNING = "no tag number, can't check for duplicates";

/** The row's key string, or null when it cannot be keyed (animals without a tag). */
export function naturalKey(table, values) {
  const fields = NATURAL_KEYS[table];
  if (!fields) return null;
  if (table === 'animals' && normaliseKey(values?.tag_num) === '') return null;
  return fields.map((f) => normaliseKey(values?.[f])).join('\u241f');
}

const archivedRow = (table, row) => (table === 'groups' ? row.archived_at != null : table === 'animals' ? row.active === false : row.archived === true);

/**
 * An index of the farm's existing rows (archived rows included, ruling 10):
 * key -> {id, archived}.
 */
export function existingIndex(table, rows) {
  const index = new Map();
  for (const row of rows ?? []) {
    const key = naturalKey(table, row);
    if (key !== null && !index.has(key)) index.set(key, { id: row.id, archived: archivedRow(table, row) });
  }
  return index;
}

/**
 * Marks each candidate {row, values} in file order:
 *   {dup: 'existing', archived} already in GTHO; {dup: 'file', first} repeats an earlier row
 *   (first occurrence wins); {warning: NO_TAG_WARNING} no key; else {}.
 */
export function findDuplicates(table, candidates, existing) {
  const seen = new Map();
  return candidates.map((c) => {
    const key = naturalKey(table, c.values);
    if (key === null) return table === 'animals' ? { warning: NO_TAG_WARNING } : {};
    const hit = existing.get(key);
    if (hit) return { dup: 'existing', archived: hit.archived, id: hit.id };
    if (seen.has(key)) return { dup: 'file', first: seen.get(key) };
    seen.set(key, c.row);
    return {};
  });
}
