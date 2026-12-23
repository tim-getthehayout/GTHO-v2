/**
 * @file OI-0318 — plain labels for upload mapping cards and draft table headers.
 * Locked strings are brief §4.2. An existing key whose text differs only in
 * capitalisation is reused as it is, so the match ignores capitalisation.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import en from '../../../src/i18n/locales/en.json';
import { setLocale, t } from '../../../src/i18n/i18n.js';
import { mappableFields } from '../../../src/features/onboarding/server/row-builder.js';
import { uploadFieldLabel } from '../../../src/features/onboarding/client/upload-field-labels.js';
import { renderMappingCard } from '../../../src/features/onboarding/client/upload-ui.js';
import { openDraftSheet } from '../../../src/features/onboarding/client/draft-ui.js';
import { unitLabel } from '../../../src/utils/units-core.js';

beforeAll(() => setLocale('en', en));

/** §4.2 locked labels, sentence case as written. */
const LOCKED = {
  locations: {
    farm_id: 'Farm',
    name: 'Name',
    type: 'Type',
    land_use: 'Land use',
    area_hectares: 'Area',
    field_code: 'Field code',
    soil_type: 'Soil type',
    forage_type_id: 'Forage type',
    capture_percent: 'Manure capture %',
    archived: 'Archived',
    centroid_lat: 'Latitude',
    centroid_lng: 'Longitude',
    map_source: 'Map source',
  },
  groups: {
    name: 'Name',
    color: 'Color',
    archived_at: 'Archived',
    is_milking: 'Milking group',
  },
  animals: {
    class_id: 'Class',
    tag_num: 'Tag #',
    eid: 'EID',
    name: 'Name',
    sex: 'Sex',
    birth_date: 'Birth date',
    weaned: 'Weaned',
    weaned_date: 'Weaning date',
    notes: 'Notes',
    active: 'Active',
    cull_date: 'Cull date',
    cull_reason: 'Cull reason',
    cull_notes: 'Cull notes',
    confirmed_bred: 'Confirmed bred',
    is_bulk: 'Group composite',
    bulk_head_count: 'Head count',
    confirmed_bred_date: 'Confirmed bred date',
    group: 'Group',
    date_joined: 'Date joined',
  },
  feed_types: {
    name: 'Name',
    category: 'Category',
    unit: 'Unit',
    dm_pct: 'Dry matter',
    n_pct: 'N %',
    p_pct: 'P %',
    k_pct: 'K %',
    default_weight_kg: 'Default weight per unit',
    cutting_number: 'Cutting #',
    forage_type_id: 'Forage type',
    harvest_active: 'Harvest active',
    archived: 'Archived',
  },
  batches: {
    feed_type_id: 'Feed type',
    name: 'Name',
    batch_number: 'Batch #',
    source: 'Source',
    quantity: 'Quantity',
    remaining: 'Remaining',
    unit: 'Unit',
    weight_per_unit_kg: 'Weight per unit',
    dm_pct: 'Dry matter',
    cost_per_unit: 'Cost per unit',
    purchase_date: 'Bought',
    notes: 'Notes',
    archived: 'Archived',
    include_in_budget: 'Include in budget and forecast',
    storage_location: 'Stored at',
  },
};

const tick = () => new Promise((r) => setTimeout(r, 0));

function headersOf(sheet) {
  return [...sheet.querySelectorAll('[data-testid="guided-draft-table"] thead th')].map((th) => th.textContent);
}

describe('uploadFieldLabel (OI-0318 §4.2)', () => {
  it('labels every mappable field, never the raw name, with no underscore', () => {
    for (const table of Object.keys(LOCKED)) {
      const fields = mappableFields(table, 72, { draft: true }).map((f) => f.column);
      expect(fields.slice().sort(), table).toEqual(Object.keys(LOCKED[table]).slice().sort());
      for (const field of fields) {
        const label = uploadFieldLabel(table, field);
        expect(label, `${table}.${field}`).not.toBe(field);
        expect(label, `${table}.${field}`).not.toMatch(/_/);
        expect(label.toLowerCase(), `${table}.${field}`).toBe(LOCKED[table][field].toLowerCase());
      }
    }
  });

  it('uses the table for type, then columnLabel, then the raw name, and never throws', () => {
    expect(uploadFieldLabel('locations', 'type')).toBe('Type');
    expect(uploadFieldLabel('groups', 'type')).toBe('type');
    expect(uploadFieldLabel('batches', 'storage_location')).toBe(t('onboarding.guided.draft.storedAt'));
    expect(uploadFieldLabel('farm_settings', 'default_au_weight_kg')).toBe(t('settings.auWeight'));
    expect(uploadFieldLabel('animals', 'not_a_field')).toBe('not_a_field');
    expect(() => uploadFieldLabel(undefined, Symbol('x'))).not.toThrow();
    expect(uploadFieldLabel(undefined, null)).toBe('');
  });

  it('never throws, even when looking the field up fails', () => {
    const bad = { toString() { throw new Error('boom'); } };
    expect(() => uploadFieldLabel('locations', bad)).not.toThrow();
    expect(uploadFieldLabel('locations', bad)).toBe('');
  });
});

describe('mapping card plain labels', () => {
  it('shows Tag # and Birth date for an animals mapping, with a constant and examples', () => {
    const node = renderMappingCard({
      mapping_id: 'm1',
      file_id: 'f1',
      label: 'herd.csv',
      table: 'animals',
      row_count: 2,
      date_format: 'YYYY-MM-DD',
      columns: [
        { source: 'Tag', field: 'tag_num' },
        { source: 'Born', field: 'birth_date' },
      ],
      constants: { sex: 'female' },
      examples: [{ row: 2, values: { tag_num: '101', birth_date: '2024-03-04' } }],
    }, {});
    const columns = node.querySelector('[data-testid="guided-mapping-columns"]').textContent;
    const examples = node.querySelector('[data-testid="guided-mapping-examples"]').textContent;
    expect(columns).toContain('Tag → Tag #');
    expect(columns).toContain('Born → Birth date');
    expect(node.textContent).toContain('Every row: Sex = female');
    expect(examples).toContain('Tag #: 101');
    expect(examples).toContain('Birth date: 2024-03-04');
    expect(node.textContent).not.toContain('tag_num');
    expect(node.textContent).not.toContain('birth_date');
  });

  it('passes the mapping table, so a locations type column shows Type', () => {
    const node = renderMappingCard({
      mapping_id: 'm2',
      file_id: 'f2',
      label: 'fields.csv',
      table: 'locations',
      row_count: 1,
      columns: [
        { source: 'Field', field: 'name' },
        { source: 'Kind', field: 'type' },
      ],
      constants: { type: 'pasture' },
      examples: [{ row: 2, values: { name: 'North', type: 'pasture' } }],
    }, {});
    const text = node.textContent;
    expect(node.querySelector('[data-testid="guided-mapping-columns"]').textContent).toContain('Kind → Type');
    expect(text).toContain('Every row: Type = pasture');
    expect(text).toContain('Type: pasture');
  });
});

describe('draft table plain headers', () => {
  const animals = {
    version: 1, unit_system: 'metric', pages: 1, can_undo: false, counts: {},
    fields: { animals: [{ column: 'tag_num', unit_kind: null }] },
    rows: [{ ref: 1, status: 'new', values: { tag_num: '101' }, refs: {}, group: 'Cows', date_joined: '2024-04-01', edited: false }],
  };
  const batches = {
    version: 1, unit_system: 'metric', pages: 1, can_undo: false, counts: {},
    fields: { batches: [{ column: 'name', unit_kind: null }, { column: 'weight_per_unit_kg', unit_kind: 'weight' }] },
    rows: [{ ref: 1, status: 'new', values: { name: 'Lot', weight_per_unit_kg: 20 }, refs: {}, storage_location: 'Barn', edited: false }],
  };

  it('shows Tag #, Group and Date joined on animals, and Stored at on batches', async () => {
    const api = {
      draftGet: vi.fn(async (_id, query) => ({ draft: query.table === 'batches' ? batches : animals })),
    };
    const sheet = openDraftSheet({ operationId: '11111111-1111-4111-8111-111111111111', api });
    document.body.appendChild(sheet);
    await tick(); await tick();
    const animalHeaders = headersOf(sheet);
    expect(animalHeaders).toContain('Tag #');
    expect(animalHeaders).toContain('Group');
    expect(animalHeaders).toContain('Date joined');
    expect(animalHeaders.join('\n')).not.toContain('tag_num');
    expect(animalHeaders.join('\n')).not.toContain('date_joined');
    sheet.querySelector('[data-testid="guided-draft-tab-batches"]').click();
    await tick(); await tick();
    const batchHeaders = headersOf(sheet);
    expect(batchHeaders).toContain('Stored at');
    expect(batchHeaders).toContain('Weight per Unit (' + unitLabel('weight', 'metric') + ')');
    sheet.remove();
  });

  it('keeps the unit suffix on a weight column in imperial', async () => {
    const imperial = {
      ...batches,
      unit_system: 'imperial',
    };
    const api = { draftGet: vi.fn(async () => ({ draft: imperial })) };
    const sheet = openDraftSheet({ operationId: '11111111-1111-4111-8111-111111111111', api });
    document.body.appendChild(sheet);
    await tick(); await tick();
    sheet.querySelector('[data-testid="guided-draft-tab-batches"]').click();
    await tick(); await tick();
    expect(headersOf(sheet)).toContain('Weight per Unit (' + unitLabel('weight', 'imperial') + ')');
    sheet.remove();
  });

  it('passes the draft table, so a locations type column header shows Type', async () => {
    const locations = {
      version: 1, unit_system: 'metric', pages: 1, can_undo: false, counts: {},
      fields: { locations: [{ column: 'name', unit_kind: null }, { column: 'type', unit_kind: null }] },
      rows: [{ ref: 1, status: 'new', values: { name: 'North', type: 'pasture' }, refs: {}, edited: false }],
    };
    const api = { draftGet: vi.fn(async () => ({ draft: locations })) };
    const sheet = openDraftSheet({ operationId: '11111111-1111-4111-8111-111111111111', api });
    document.body.appendChild(sheet);
    await tick(); await tick();
    sheet.querySelector('[data-testid="guided-draft-tab-locations"]').click();
    await tick(); await tick();
    expect(headersOf(sheet)).toContain('Type');
    expect(headersOf(sheet)).not.toContain('type');
    sheet.remove();
  });
});
