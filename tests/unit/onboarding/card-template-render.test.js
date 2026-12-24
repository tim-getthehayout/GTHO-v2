/**
 * @file Guided-setup card text. Templates supply the words; a bad template falls
 * back and never throws, never shows a code, and never shows a secret.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import en from '../../../src/i18n/locales/en.json';
import { setLocale } from '../../../src/i18n/i18n.js';
import { CARD_TEMPLATES } from '../../../src/features/onboarding/client/card-templates.js';
import {
  describePreview, describeUploadCard, describeUploadRow, fillTemplate, resetCardTemplateWarnings,
} from '../../../src/features/onboarding/client/card-template-render.js';
import { renderPreviewCard } from '../../../src/features/onboarding/client/preview-card.js';
import { mergeRemote, _reset } from '../../../src/data/store.js';
import { renderRowCard } from '../../../src/features/onboarding/client/upload-ui.js';

beforeAll(() => setLocale('en', en));
beforeEach(() => resetCardTemplateWarnings());

const col = (column, before, after, changed, unit = null) => ({ column, before, after, changed, unit });
const settings = (section, columns, extra = {}) => ({
  tool: 'set_farm_settings', label: `farm_settings:${section}`, table: 'farm_settings', source_document: 'settings walkthrough',
  settings: { section, no_changes: extra.no_changes === true, columns },
});
const lineText = (line) => (line.changed ? `${line.label}: ${line.before}${line.joiner}${line.after}` : `${line.label}: ${line.value}`);
const linesOf = (view) => view.settingsLines.map(lineText);
const add = (table, rows) => ({ tool: 'insert', table, row_count: rows.length, rows });
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const q = (root, id) => root.querySelector(`[data-testid="${id}"]`);

describe('settings cards', () => {
  it('farm year is one date line, month names, January before October when it changed', () => {
    const same = describePreview(settings('season', [
      col('season_start_month', 1, 1, false), col('season_start_day', 1, 1, false),
      col('season_end_month', 12, 12, false), col('season_end_day', 31, 31, false),
    ], { no_changes: true }));
    expect(same.title).toBe('Farm year: please review (no changes)');
    expect(same.farmYear).toBe('January 1 to December 31');
    expect(same.farmYear).not.toMatch(/1\/1|12\/31/);

    const changed = describePreview(settings('season', [
      col('season_start_month', 1, 10, true), col('season_start_day', 1, 1, true),
      col('season_end_month', 12, 9, true), col('season_end_day', 31, 30, true),
    ]));
    expect(changed.title).toBe('Farm year: please review');
    expect(changed.farmYear).toBe('January 1 to December 31 → October 1 to September 30');
    expect(changed.farmYear.indexOf('January')).toBeLessThan(changed.farmYear.indexOf('October'));
  });

  it('a farm-year title comes from the template', () => {
    const templates = { ...CARD_TEMPLATES, 'settings.season': { ...CARD_TEMPLATES['settings.season'], title_unchanged: 'CUSTOM YEAR TITLE' } };
    const view = describePreview(settings('season', [], { no_changes: true }), { templates });
    expect(view.title).toBe('CUSTOM YEAR TITLE');
    expect(view.farmYear).toBe('January 1 to December 31');
  });

  it('a missing settings value uses the format empty marker, including an override', () => {
    const preview = settings('nutrient_prices', [
      col('n_price_per_kg', 0.5, 0.6, true, '$/lb'),
      col('p_price_per_kg', null, null, false, '$/lb'),
      col('k_price_per_kg', 0.3, 0.3, false, '$/lb'),
    ]);
    expect(linesOf(describePreview(preview))).toEqual([
      'Nitrogen price: $0.50 per lb → $0.60 per lb',
      'Phosphorus price: —',
      'Potassium price: $0.30 per lb',
    ]);
    const overridden = describePreview(preview, { format: { empty: 'MISSING' } });
    expect(linesOf(overridden)[1]).toBe('Phosphorus price: MISSING');
    expect(overridden.settingsLines[1].value).not.toBe('');
  });

  it('dairy, grazing and feeding match the hand renders', () => {
    expect(linesOf(describePreview(settings('dairy', [
      col('dairy_mode', 'auto', 'on', true),
      col('milk_kg_per_l', 1.03, 1.03, false, 'lbs per gallon'),
      col('milk_totals_mode', 'per_pickup', 'per_pickup', false),
    ])))).toEqual([
      'Dairy features: Auto (when you have dairy cattle) → On',
      'Milk weight: 1.03 lbs per gallon',
      'Milk totals: By pickup',
    ]);
    expect(linesOf(describePreview(settings('grazing', [
      col('default_au_weight_kg', 1001, 1100, true, 'lbs'),
      col('default_residual_height_cm', 4, 4, false, 'in'),
      col('default_utilization_pct', 65, 65, false, '%'),
      col('recovery_required', true, true, false),
      col('default_recovery_min_days', 21, 21, false),
      col('default_recovery_max_days', 45, 45, false),
    ])))).toEqual([
      'AU reference weight: 1001 lbs → 1100 lbs',
      'Residual height: 4 in',
      'Utilization: 65%',
      'Recovery required: Yes',
      'Recovery: 21 to 45 days',
    ]);
    const feeding = describePreview(settings('feeding', [
      col('feed_day_goal', 90, 90, false, 'days'),
      col('forage_quality_scale_min', 1, 1, false),
      col('forage_quality_scale_max', 10, 10, false),
      col('bale_ring_residue_diameter_cm', null, null, false, 'in'),
    ], { no_changes: true }));
    expect(feeding.title).toBe('Feeding and forage: please review (no changes)');
    expect(linesOf(feeding)).toEqual([
      'Feed day goal: 90 days',
      'Forage quality scale: 1 to 10',
      'Bale-ring residue diameter: —',
    ]);
    expect(linesOf(describePreview(settings('feeding', [col('feed_day_goal', 90, 90, false, 'days')])))).toEqual(['Feed day goal: 90 days']);
  });
});

describe('record, feedback and upload cards', () => {
  it('renders the hand-render record rows and drops empty pieces', () => {
    const locations = describePreview(add('locations', [
      { after: { name: 'North 40', area_hectares: 4.2, land_use: 'mixed_use', type: 'land' } },
      { after: { name: 'Barn', type: 'storage' } },
    ]));
    expect(locations.title).toBe('2 paddocks to add: please review');
    expect(locations.rows).toEqual(['North 40 · 10.38 acres · Mixed-use · Land', 'Barn · Storage']);

    expect(describePreview(add('animal_classes', [{ after: { name: 'Cows', species: 'beef_cattle', role: 'cow', default_weight_kg: 499 } }])).rows)
      .toEqual(['Cows · Beef Cattle · Cow · 1100 lbs typical weight']);
    expect(describePreview(add('animals', [
      { after: { name: 'Bessie', sex: 'female', birth_date: '2022-03-01', class_id: 'Cows' } },
      { after: { tag_num: '102' } },
    ])).rows).toEqual(['Bessie · Female · Born March 1, 2022 · Cows', 'Tag 102']);
    expect(describePreview({ tool: 'update', table: 'animals', row_count: 1, rows: [{ before: { name: 'Bessie' }, after: { name: 'Bess' }, changed: ['name'] }] }).rows)
      .toEqual(['Bessie · Name: Bessie → Bess']);
    expect(describePreview({ tool: 'archive', table: 'locations', row_count: 1, rows: [{ after: { name: 'Old field' } }] })).toMatchObject({ title: '1 paddock to archive: please review', rows: ['Old field'] });

    expect(describePreview(add('animal_group_memberships', [{ after: { animal_id: 'Bessie', group_id: 'Cow herd', date_joined: '2026-01-01' } }])).rows)
      .toEqual(['Bessie → Cow herd · Joined January 1, 2026']);
    expect(describePreview({
      tool: 'update', table: 'animal_group_memberships', row_count: 1,
      rows: [{ before: { animal_id: 'Bessie', group_id: 'Cow herd' }, after: { animal_id: 'Bessie', group_id: 'Cow herd', date_left: '2026-11-30' }, changed: ['date_left'] }],
    }).rows[0]).toContain('Date left: — → November 30, 2026');

    expect(describePreview(add('feed_types', [{ after: { name: 'Round Bale- Peanut', category: 'hay', dm_pct: 88, default_weight_kg: 453.6, unit: 'bale' } }])).rows)
      .toEqual(['Round Bale- Peanut · Hay · 88% dry matter · 1000 lbs per bale']);
    expect(describePreview(add('batches', [{ after: { name: 'Peanut 2026', feed_type_id: 'Round Bale- Peanut', quantity: 20, unit: 'bales', weight_per_unit_kg: 450, purchase_date: '2026-06-01' } }])).rows)
      .toEqual(['Peanut 2026 · Round Bale- Peanut · 20 bales · 992 lbs per unit · Bought June 1, 2026']);

    const balance = describePreview(add('batch_location_balances', [{ after: { batch_id: 'Peanut 2026', location_id: 'Barn', quantity: 20 }, names: { unit: 'bales' } }]));
    expect(balance.rows).toEqual(['Peanut 2026 · Stored at Barn · 20 Round bales']);
    expect(describePreview(add('batch_moves', [
      { after: { batch_id: 'Peanut 2026', to_location_id: 'North 40', quantity: 12.5, moved_at: '2026-11-02' }, names: { unit: 'bales' } },
      { after: { batch_id: 'Mineral', to_location_id: 'Barn', quantity: 3, moved_at: '2026-11-03' } },
    ])).rows).toEqual([
      'Peanut 2026 · Moved to North 40 · 12.5 Round bales · November 2, 2026',
      'Mineral · Moved to Barn · 3 · November 3, 2026',
    ]);
    expect(describePreview({
      tool: 'update', table: 'batch_location_balances', row_count: 1,
      rows: [{ before: { batch_id: 'Peanut 2026', location_id: 'Barn', quantity: 20 }, after: { batch_id: 'Peanut 2026', location_id: 'Barn', quantity: 18 }, changed: ['quantity'], names: { unit: 'bales' } }],
    }).rows[0]).toContain('Quantity there: 20 Round bales → 18 Round bales');
  });

  it('one record uses the singular thing, and a count of one says 1 row', () => {
    expect(describePreview(add('locations', [{ after: { name: 'North 40' } }])).title).toBe('1 paddock to add: please review');
    const card = renderPreviewCard({ tool: 'insert', table: 'locations', counts: { rows: 1 }, page: 1, total_pages: 1, rows: [{ after: { name: 'North 40' } }] }, { operationId: 'op', api: {}, newKey: () => 'k' });
    expect(q(card, 'guided-preview-counts').textContent).toBe('1 row');
  });

  it('feedback and upload rows use their templates', () => {
    const feedback = describePreview({ tool: 'insert', table: 'submissions', rows: [{ after: { area: 'setup', note: 'The card is confusing' } }] });
    expect(feedback.title).toBe('Your feedback to GTHO: please review');
    expect(feedback.rows).toEqual(['setup: The card is confusing']);
    const upload = { card: 1, total_cards: 2, table: 'animals', kind: 'rows', include_rows: [1, 2], source_document: 'herd.xlsx' };
    expect(describeUploadCard(upload)).toEqual({ title: 'Card 1 of 2: animals to add', source: 'From your file herd.xlsx', fallback: false });
    expect(describeUploadCard(upload).source.includes('From:')).toBe(false);
    expect(describeUploadCard({ ...upload, source_document: '  ' }).source).toBeNull();
    expect(describeUploadRow(upload, { row: 1, after: { tag_num: '101' } })).toBe('Tag 101');
    const membership = { ...upload, kind: 'memberships', table: 'groups', include_rows: [1], links: [{ row: 1, tag: '101', group: 'Home herd' }] };
    expect(describeUploadRow(membership, { row: 1, after: { animal_id: 'a', group_id: 'g', date_joined: '2026-12-13' } })).toBe('Tag 101 → Home herd · Joined December 13, 2026');
  });
});

describe('farm-year derived end and record units', () => {
  it('a missing farm-year end is the day before the start, across a leap day', () => {
    const march = describePreview(settings('season', [
      col('season_start_month', 3, 3, false), col('season_start_day', 1, 1, false),
    ], { no_changes: true }));
    expect(march.farmYear).toBe('March 1 to February 29');
    const jan = describePreview(settings('season', [
      col('season_start_month', 1, 1, false), col('season_start_day', 1, 1, false),
    ], { no_changes: true }));
    expect(jan.farmYear).toBe('January 1 to December 31');
  });

  it('record areas follow the farm unit system read from the store', () => {
    const rows = [{ after: { name: 'North 40', area_hectares: 4.2, land_use: 'mixed_use', type: 'land' } }];
    try {
      mergeRemote('operations', [{ id: 'op-metric', unitSystem: 'metric' }]);
      expect(describePreview(add('locations', rows)).rows).toEqual(['North 40 · 4.2 ha · Mixed-use · Land']);
      mergeRemote('operations', [{ id: 'op-metric', unitSystem: 'imperial' }]);
      expect(describePreview(add('locations', rows)).rows).toEqual(['North 40 · 10.38 acres · Mixed-use · Land']);
    } finally {
      _reset();
    }
  });
});

describe('fallback, safety and the card chrome', () => {
  it('an unknown formatter falls back once and does not show the value', () => {
    const templates = { ...CARD_TEMPLATES, 'records.locations.add': { ...CARD_TEMPLATES['records.locations.add'], row: '{name|not_a_formatter}' } };
    const preview = add('locations', [{ after: { name: 'SECRET-CODE' } }]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = describePreview(preview, { templates });
    const second = describePreview(preview, { templates });
    expect(first.title).toBe('1 paddock: please review');
    // Brief 6.5: the fallback is never blank; it shows the plain row (the name), not the template output.
    expect(first.rows).toEqual(['SECRET-CODE']);
    expect(first.fallback).toBe(true);
    expect(JSON.stringify(first)).not.toContain('not_a_formatter');
    expect(second.title).toBe(first.title);
    expect(warn.mock.calls.filter((c) => c[0] === '[guided-card-template]')).toHaveLength(1);
    warn.mockRestore();
    expect(fillTemplate('{name|round:9}', { name: 'SECRET-CODE' }).error).toBeTruthy();
  });

  it('a fallback card is never blank: settings lines, farm-year month names, and plain record rows', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const grazing = { ...CARD_TEMPLATES };
    delete grazing['settings.grazing'];
    const g = describePreview(settings('grazing', [
      col('default_utilization_pct', 65, 65, false, '%'),
      col('recovery_required', true, false, true),
      col('default_residual_height_cm', null, null, false),
    ]), { templates: grazing });
    expect(g.fallback).toBe(true);
    expect(g.title).toBe('Grazing: please review');
    expect(linesOf(g)).toEqual([
      'Default utilization pct: 65',
      'Recovery required: Yes → No',
      'Default residual height cm: —',
    ]);

    const season = { ...CARD_TEMPLATES };
    delete season['settings.season'];
    const y = describePreview(settings('season', [
      col('season_start_month', 1, 1, false), col('season_start_day', 1, 1, false),
      col('season_end_month', 12, 12, false), col('season_end_day', 31, 31, false),
    ], { no_changes: true }), { templates: season });
    expect(y.farmYear).toBe('January 1 to December 31');

    const locations = { ...CARD_TEMPLATES };
    delete locations['records.locations.add'];
    const rec = describePreview(add('locations', [
      { after: { name: 'North 40', land_use: 'pasture', owner_id: '6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f' } },
      { after: {} },
    ]), { templates: locations });
    // The thing names live in the missing add block, so the title is the plain unknown fallback.
    expect(rec.title).toBe('Please review');
    expect(rec.rows).toEqual(['North 40 · Land use: pasture · Owner id: —', '—']);
    expect(rec.rows.join(' ')).not.toMatch(UUID);

    const animals = { ...CARD_TEMPLATES };
    delete animals['records.animals.change'];
    const change = describePreview({
      tool: 'update', table: 'animals', row_count: 1,
      rows: [{ before: { name: 'Bessie', birth_date: '2022-03-01' }, after: { name: 'Bessie', birth_date: '2022-04-02' }, changed: ['birth_date'] }],
    }, { templates: animals });
    expect(change.rows).toEqual(['Bessie · Birth date: March 1, 2022 → April 2, 2022']);
    warn.mockRestore();
  });

  it('never throws, and a card that is not a settings section falls back', () => {
    expect(() => describePreview(null)).not.toThrow();
    expect(describePreview({ tool: 'set_farm_settings', table: 'farm_settings', label: 'Add 3 paddocks' }).title).toBe('Please review');
    const card = renderPreviewCard({ tool: 'set_farm_settings', table: 'farm_settings', label: 'Add 3 paddocks', preview_id: 'p', page: 1, total_pages: 1, rows: [] }, { operationId: 'op', api: {}, newKey: () => 'k' });
    expect(q(card, 'guided-skip-section')).toBeNull();
    expect(card.textContent).toContain('Please review');
  });

  it('guided cards have no From line; upload cards name the file; markup stays text', () => {
    const guided = renderPreviewCard(settings('grazing', [
      col('default_au_weight_kg', 1001, 1100, true, 'lbs'),
      col('recovery_required', true, true, false),
    ]), { operationId: 'op', api: {}, newKey: () => 'k' });
    expect(guided.textContent).not.toContain('From:');
    expect(guided.textContent).not.toContain('settings walkthrough');
    expect(guided.textContent).not.toContain('ready for your review');
    expect(guided.textContent).not.toContain('(blank)');
    expect(guided.querySelector('.guided-preview-column-label')).toBeNull();
    const cols = guided.querySelectorAll('[data-testid="guided-preview-column"]');
    expect(cols[0].textContent).toBe('AU reference weight: 1001 lbs → 1100 lbs');
    expect(q(cols[0], 'guided-preview-before').textContent).toBe('1001 lbs');
    expect(q(cols[0], 'guided-preview-after').textContent).toBe('1100 lbs');
    expect(q(cols[1], 'guided-preview-value').textContent).toBe('Yes');

    const year = renderPreviewCard(settings('season', [], { no_changes: true }), { operationId: 'op', api: {}, newKey: () => 'k' });
    expect(q(year, 'guided-preview-farm-year').textContent).toBe('January 1 to December 31');
    expect(q(year, 'guided-preview-farm-year').querySelector('span')).toBeNull();

    const marked = renderPreviewCard(add('locations', [{ after: { name: '<b>bold</b><img src=x>' } }]), { operationId: 'op', api: {}, newKey: () => 'k' });
    expect(marked.querySelector('b')).toBeNull();
    expect(marked.querySelector('img')).toBeNull();
    expect(marked.textContent).toContain('<b>bold</b><img src=x>');
    expect(marked.textContent).not.toMatch(UUID);
    expect(marked.textContent).not.toMatch(/\b[a-z]+_[a-z]+\b/);

    const upload = renderRowCard({
      card: 1, total_cards: 2, table: 'animals', kind: 'rows', include_rows: [1, 2], source_document: 'herd.xlsx',
      preview: { preview_id: 'p', rows: [{ row: 1, after: { tag_num: '101' } }], total_pages: 1, expires_at: '2099-01-01T00:00:00Z' },
    }, { operationId: 'op', api: {}, newKey: () => 'k' });
    expect(upload.textContent).toContain('From your file herd.xlsx');
    expect(upload.textContent).not.toContain('From:');
    expect(upload.textContent).toContain('Tag 101');
    expect(upload.textContent).not.toMatch(/Row \d+:/);
  });
});
