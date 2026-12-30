/** @file Shared row model and save loop for field-boundary imports (Map review sheet; guided setup reuses it). */

import { getAll, getActiveFarmId } from '../../data/store.js';
import { matchImportedFeatures } from '../../utils/geo-import.js';
import { applyLocationGeometry, createLocationFromImport } from './apply-geometry.js';

/** Rows for the review: each parsed polygon with its match and default action (attach / replace / create). */
export function buildImportRows(features, locations) {
  return matchImportedFeatures(features, locations);
}

/**
 * Choice list for one row, in display order: Create new location, Skip, then one
 * entry per active location. "Replace ring on" is used only for the row's own
 * matched location when that location already has an outline.
 */
export function choiceOptions(row, locations) {
  return [
    { value: 'create', label: 'Create new location', selected: row.action === 'create' },
    { value: 'skip', label: 'Skip', selected: row.action === 'skip' },
    ...(locations || []).filter((l) => !l.archived).map((l) => ({
      value: `attach:${l.id}`,
      label: `${row.matchId === l.id && l.geojson ? 'Replace ring on' : 'Attach to'} ${l.name}`,
      selected: row.matchId === l.id && row.action !== 'skip',
    })),
  ];
}

/** Apply a choice value ("create", "skip" or "attach:<location id>") to a row, in place. */
export function setRowChoice(row, value) {
  if (value === 'create') {
    row.action = 'create';
    row.matchId = null;
  } else if (value === 'skip') {
    row.action = 'skip';
  } else {
    row.action = 'attach';
    row.matchId = value.slice('attach:'.length);
  }
}

/** Save the chosen rows through the local store. Returns { created, attached }. Throws on a failed write. */
export function applyImportRows(rows) {
  const farmId = getActiveFarmId() || getAll('farms')[0]?.id;
  const operationId = getAll('operations')[0]?.id;
  let created = 0;
  let attached = 0;
  for (const row of rows) {
    if (row.action === 'skip') continue;
    if (row.action === 'create') {
      createLocationFromImport({ name: row.name, geojson: row.geojson, farmId, operationId });
      created += 1;
      continue;
    }
    if (row.matchId) {
      applyLocationGeometry(row.matchId, row.geojson, 'imported');
      attached += 1;
    }
  }
  return { created, attached };
}
