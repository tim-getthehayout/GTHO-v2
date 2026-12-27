// @vitest-environment node
/**
 * @file #437 PR D Phase 2 D3a — row builder, dedupe (U3/U4), card emission (U5 boundaries) and the
 * upload gate and caps (U8/U9). Design rulings 3, 10, 11, 14.
 */
import { describe, it, expect } from 'vitest';
import { normaliseKey, naturalKey, existingIndex, findDuplicates, NO_TAG_WARNING } from '../../../src/features/onboarding/server/dedupe.js';
import { buildRowSet, rowSetCounts, parseDateCell, convertValue, mappableFields, UPLOAD_TABLES } from '../../../src/features/onboarding/server/row-builder.js';
import { planRuns, cardOf, sourceLabel, mergeLeftOut, CARD_ROWS } from '../../../src/features/onboarding/server/card-emitter.js';
import { parseUploadLimits, uploadAllowed, UPLOAD_SANITY_CAPS } from '../../../src/features/onboarding/server/config.js';
import { isOnboardingUploadsReleased, RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS } from '../../../src/data/schema-release.js';

const OP = '11111111-1111-4111-8111-111111111111';
const FARM = '22222222-2222-4222-8222-222222222222';

describe('dedupe (§4.6, archived included)', () => {
  it('ignores case and spacing', () => {
    expect(normaliseKey('  North   Field ')).toBe('north field');
    expect(naturalKey('groups', { name: 'Cows ' })).toBe(naturalKey('groups', { name: 'cows' }));
    expect(naturalKey('animals', { tag_num: ' ' })).toBe(null);
  });
  it('flags rows already in GTHO, archived ones too, and repeats in the file', () => {
    const existing = existingIndex('feed_types', [{ id: 'a', name: 'Hay', archived: false }, { id: 'b', name: 'Haylage', archived: true }]);
    const out = findDuplicates('feed_types', [
      { row: 1, values: { name: 'hay' } }, { row: 2, values: { name: 'HAYLAGE' } },
      { row: 3, values: { name: 'Corn' } }, { row: 4, values: { name: 'corn ' } },
    ], existing);
    expect(out).toEqual([{ dup: 'existing', archived: false, id: 'a' }, { dup: 'existing', archived: true, id: 'b' }, {}, { dup: 'file', first: 3 }]);
  });
  it('keys locations per farm and batches by name and purchase date; untagged animals warn', () => {
    const loc = existingIndex('locations', [{ id: 'x', farm_id: FARM, name: 'North', archived: false }]);
    expect(findDuplicates('locations', [{ row: 1, values: { farm_id: 'other', name: 'North' } }], loc)).toEqual([{}]);
    const b = existingIndex('batches', [{ id: 'y', name: 'Lot 1', purchase_date: '2026-05-01', archived: false }]);
    expect(findDuplicates('batches', [{ row: 1, values: { name: 'Lot 1', purchase_date: '2026-06-01' } }], b)).toEqual([{}]);
    expect(findDuplicates('animals', [{ row: 1, values: { tag_num: '' } }], new Map())).toEqual([{ warning: NO_TAG_WARNING }]);
  });
});

describe('row builder', () => {
  it('maps only the Phase 2 tables and never offers dam/sire links', () => {
    expect(UPLOAD_TABLES).toEqual(['locations', 'groups', 'animals', 'feed_types', 'batches']);
    const cols = mappableFields('animals', 66).map((f) => f.column);
    expect(cols).toContain('tag_num');
    expect(cols).toContain('group');
    expect(cols).not.toContain('dam_id');
    expect(mappableFields('animal_classes', 66)).toEqual([]);
  });
  it('reads dates by the confirmed format and refuses impossible ones', () => {
    expect(parseDateCell('2026-03-04', 'YYYY-MM-DD')).toBe('2026-03-04');
    expect(parseDateCell('3/4/26', 'M/D/Y')).toBe('2026-03-04');
    expect(parseDateCell('3/4/2026', 'D/M/Y')).toBe('2026-04-03');
    expect(parseDateCell('2/30/2026', 'M/D/Y')).toBe(null);
    expect(parseDateCell('3/4/2026', 'YYYY-MM-DD')).toBe(null);
  });
  it('converts acres and pounds to metric', () => {
    expect(convertValue({ column: 'area_hectares', type: 'numeric', unit_kind: 'area' }, '10', { units: { area: 'imperial' } })).toEqual({ value: 4.046863 });
    expect(convertValue({ column: 'weight_per_unit_kg', type: 'numeric', unit_kind: 'weight' }, '1,000', { units: { weight: 'imperial' } })).toEqual({ value: 453.592909 });
    expect(convertValue({ column: 'bulk_head_count', type: 'int4' }, '2.5', {})).toEqual({ error: 'not a whole number' });
  });
  const file = {
    label: 'Herd.xlsx', header: ['Tag', 'Sex', 'Class', 'Born', 'Group', 'Colour'],
    rows: [
      ['101', 'female', 'Cow', '3/4/2024', 'Main herd', 'red'],
      ['102', 'female', 'Heifer?', '3/5/2024', 'Main herd', ''],
      ['101', 'female', 'Cow', '3/6/2024', '', ''],
      ['200', 'female', 'Cow', '13/40/2024', '', ''],
      ['300', 'female', 'Cow', '', '', ''],
      ['', 'male', 'Cow', '', '', 'x'.repeat(501)],
      ['400', 'female', 'Cow', '', 'Main herd', ''],
    ],
  };
  const mapping = {
    table: 'animals', date_format: 'M/D/Y',
    columns: [
      { source: 'Tag', field: 'tag_num' }, { source: 'Sex', field: 'sex' }, { source: 'Class', field: 'class_id' },
      { source: 'Born', field: 'birth_date' }, { source: 'Group', field: 'group' }, { source: 'Colour', to_notes: true },
    ],
  };
  const farm = {
    stamp: 66, operationId: OP, defaultFarmId: FARM,
    refs: { animal_classes: [{ id: 'c1', name: 'cow' }], groups: [{ id: 'g1', name: 'Main Herd' }] },
    existing: [{ id: 'old', tag_num: '300', active: false }],
  };
  it('builds a plain row set with statuses, reasons and references by name', () => {
    const set = buildRowSet({ file, mapping, farm, leftOut: [7] });
    const by = Object.fromEntries(set.map((r) => [r.row, r]));
    expect(by[1]).toMatchObject({ status: 'new', source_label: 'Herd.xlsx', group: 'Main herd', refs: { class_id: 'Cow' } });
    expect(by[1].values).toMatchObject({ tag_num: '101', birth_date: '2024-03-04', notes: 'Colour: red' });
    expect(by[2]).toMatchObject({ status: 'needs-attention' });
    expect(by[2].reason).toContain('not found in GTHO: Heifer?');
    expect(by[3]).toMatchObject({ status: 'needs-attention', reason: 'repeats row 1' });
    expect(by[4].reason).toContain('date not readable (column Born)');
    expect(by[5]).toMatchObject({ status: 'duplicate-of-existing', reason: 'already in GTHO (archived)' });
    expect(by[6].reason).toContain('cell too long (column Colour)');
    expect(by[7]).toMatchObject({ status: 'removed', reason: 'left out by you' });
    expect(rowSetCounts(set)).toMatchObject({ new: 1, 'duplicate-of-existing': 1, 'needs-attention': 4, removed: 1 });
  });
  it('runs the entity validate() so a bad row is left out, not sent', () => {
    const set = buildRowSet({ file: { label: 'a.csv', header: ['Tag', 'Bulk'], rows: [['9', 'yes']] }, mapping: { table: 'animals', columns: [{ source: 'Tag', field: 'tag_num' }, { source: 'Bulk', field: 'is_bulk' }] }, farm });
    expect(set[0].status).toBe('needs-attention');
    expect(set[0].reason).toContain('bulkHeadCount');
  });
});

describe('card emission (lazy, fixed runs of 400)', () => {
  const set = Array.from({ length: 1000 }, (_, i) => ({ row: i + 1, status: i % 100 === 5 ? 'removed' : i % 250 === 7 ? 'duplicate-of-existing' : 'new' }));
  it('splits includable rows 400/400/... and keeps boundaries when rows are unticked', () => {
    const runs = planRuns(set);
    expect(runs.map((r) => r.length)).toEqual([400, 400, 196]);
    const untick = set.map((r) => (r.row === 2 ? { ...r, status: 'removed' } : r));
    expect(planRuns(untick).map((r) => r[0].row)).toEqual(runs.map((r) => r[0].row));
    expect(CARD_ROWS).toBe(400);
  });
  it('builds one card at a time with "card k of n", lists on card 1 and a source label', () => {
    const c1 = cardOf(set, 1, { label: 'Herd.xlsx' });
    expect(c1).toMatchObject({ card: 1, total_cards: 3, source_document: 'Herd.xlsx rows 1–402' });
    expect(c1.include.length + c1.unticked.length).toBe(400);
    expect(c1.already).toHaveLength(4);
    expect(cardOf(set, 2, { label: 'Herd.xlsx' }).already).toEqual([]);
    expect(cardOf(set, 4, { label: 'x' })).toBe(null);
  });
  it('keeps the source label at 120 characters and merges left-out rows per run', () => {
    expect(sourceLabel('x'.repeat(200), { first: 1, last: 400 })).toHaveLength(120);
    expect(mergeLeftOut([3, 900], [1, 2, 3, 4], [2])).toEqual([2, 900]);
  });
});

describe('upload gate and caps (release PR)', () => {
  it('raises the schema ceiling to 67 with nothing held, so uploads are released', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77, 78]);
    expect(isOnboardingUploadsReleased()).toBe(true);
    expect(isOnboardingUploadsReleased(66)).toBe(false);
    expect(isOnboardingUploadsReleased(67)).toBe(true);
  });
  it('reads the upload limits key and refuses a bad one', () => {
    expect(parseUploadLimits('{"uploadFilesPerSession":20,"spreadsheetRows":2000}')).toEqual({ uploadFilesPerSession: 20, spreadsheetRows: 2000 });
    expect(parseUploadLimits(undefined)).toBe(null);
    expect(parseUploadLimits('{"uploadFilesPerSession":20,"spreadsheetRows":2001}')).toBe(null);
    expect(parseUploadLimits('nope')).toBe(null);
    expect(UPLOAD_SANITY_CAPS).toMatchObject({ columns: 60, cellChars: 500, maxSpreadsheetRows: 2000 });
  });
  it('allows uploads only for an owner on both allowlists with a good limits key', () => {
    const config = { operations: [OP], uploadOperations: [OP], uploadLimits: { uploadFilesPerSession: 20, spreadsheetRows: 2000 } };
    expect(uploadAllowed(config, OP, { role: 'owner' })).toBe(true);
    expect(uploadAllowed(config, OP, { role: 'manager' })).toBe(false);
    expect(uploadAllowed({ ...config, uploadOperations: [] }, OP, { role: 'owner' })).toBe(false);
    expect(uploadAllowed({ ...config, operations: [] }, OP, { role: 'owner' })).toBe(false);
    expect(uploadAllowed({ ...config, uploadLimits: null }, OP, { role: 'owner' })).toBe(false);
  });
});

describe('review 4463 N3/N4: stored rows and ids', () => {
  it('refuses a stored column name over 120 characters and an id that is not a real uuid', async () => {
    const { parseRowsJson, UUID_RE } = await import('../../../src/features/onboarding/server/upload-files.js');
    expect(() => parseRowsJson(JSON.stringify({ v: 1, header: ['x'.repeat(121)], rows: [['1']] }), { maxRows: 10 })).toThrow('upload-unreadable');
    expect(parseRowsJson(JSON.stringify({ v: 1, header: ['x'.repeat(120)], rows: [['1']] }), { maxRows: 10 }).header[0]).toHaveLength(120);
    expect(UUID_RE.test('-'.repeat(36))).toBe(false);
    expect(UUID_RE.test('00000000-0000-4000-8000-00000000f001')).toBe(true);
  });
  it('the storage client refuses a path that is not uuid/uuid/uuid[/rows.json]', async () => {
    const { createOwnerStorage } = await import('../../../src/features/onboarding/server/upload-storage.js');
    const fetch = async () => ({ ok: true, json: async () => ({ url: '/x' }) });
    const st = createOwnerStorage({ fetch, supabaseUrl: 'https://x.test', anonKey: 'a', token: 't' });
    const bad = '-'.repeat(36) + '/' + '-'.repeat(36) + '/' + '-'.repeat(36) + '/rows.json';
    await expect(st.signUpload(bad)).rejects.toMatchObject({ code: 'upload-invalid' });
    await expect(st.remove([bad])).rejects.toMatchObject({ code: 'upload-invalid' });
  });
});
