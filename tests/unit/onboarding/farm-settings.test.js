/**
 * @file #437 PR D D1b-2 slice 3 — set_farm_settings, the settings sections and their states
 * (brief §3.4, §15 ruling 5, §16 ruling 2, T15 to T18).
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('../../../src/data/schema-release.js', async (orig) => ({ ...(await orig()), RELEASED_SCHEMA_VERSION: 65 }));
import {
  SETTINGS_SECTION_IDS, GUIDE_ONLY, VALIDATORS_FOR_TEST, availableSections, allSectionColumns, sectionChanges, sectionCard,
  describeSection, loadSettingsFacts, settingsSectionOfCommit, settingsLabel,
} from '../../../src/features/connector/server/farm-settings.js';
import {
  runToolCall, runOnboardingApprove, ONBOARDING_TOOL_NAMES, TOOL_NAMES, ONBOARDING_TOOL_DEFS,
} from '../../../src/features/connector/server/tools.js';
import { createBotDb, RestError } from '../../../src/features/connector/server/rest.js';
import { createFakeSupabase, writeBegin, botJwt, SUPABASE_URL, ANON, GATE, OP_A, FARM_A } from '../connector/fake-supabase.js';
import { create, toSupabaseShape, fromSupabaseShape, validate as validateFarmSetting } from '../../../src/entities/farm-setting.js';
import { validateFarmSeason } from '../../../src/calcs/farm-season.js';
import { validatePregCheckThresholds, validateReturnToCycleDays } from '../../../src/features/settings/preg-check-settings.js';
import { toStoredValue, toDisplayValue } from '../../../src/features/settings/unit-descriptor.js';
import { checkMilkDensity } from '../../../src/features/settings/dairy-rules.js';
import { FARM_FIELD_DESCRIPTORS } from '../../../src/features/settings/farm-field-descriptors.js';
import { statesFromTurns, appendTurn, sectionStateText, settingsSectionsList, sectionsContextItem } from '../../../src/features/onboarding/server/settings-states.js';
import { createTurnWriter } from '../../../src/features/onboarding/server/transcript.js';
import { ONBOARDING_FUNCTION_VERSION } from '../../../src/features/onboarding/server/config.js';

const FS_ID = '00000000-0000-4000-8000-00000000f501';
const fsRow = (over = {}) => ({ ...toSupabaseShape(create({ id: FS_ID, farmId: FARM_A, operationId: OP_A, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' })), ...over });
const factsOf = ({ unitSystem = 'imperial', families = ['cattle'], dairy = false, row = fsRow() } = {}) => ({
  row, record: fromSupabaseShape(row), unitSystem, today: '2026-12-07', families: new Set(families), dairy,
});
const onboardingBegin = () => writeBegin({
  schema_version: 65,
  connection: { ...writeBegin().connection, kind: 'onboarding', client: 'gtho_hosted', label: 'Onboarding' },
  onboarding_session: { id: '00000000-0000-4000-8000-00000000a901', expires_at: '2026-12-13T12:00:00Z' },
});
const world = ({ classes = [{ species: 'beef_cattle', archived: false, operation_id: OP_A }], unit = 'imperial', row = fsRow(), issued = [] } = {}) => createFakeSupabase({
  begin: () => onboardingBegin(),
  tables: {
    farm_settings: [row],
    operations: [{ id: OP_A, unit_system: unit, timezone: 'America/New_York' }],
    animal_classes: classes,
  },
  issue: (body) => { issued.push(body); return { preview_id: 'gtp_SettingsPreview0123', token_id: '00000000-0000-4000-8000-00000000a601', token_hint: 'Settings', expires_at: '2026-12-07T12:10:00Z' }; },
});
const dbOf = (fake) => createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
const call = (args, fake) => runToolCall({ name: 'set_farm_settings', args: { intent: 'farmer set a section', ...args }, db: dbOf(fake), surface: 'onboarding', now: () => Date.parse('2026-12-07T12:00:00Z') });
const verdict = (fn) => { try { const r = fn(); return r.errors.length ? 'invalid' : 'valid'; } catch { return 'refused'; } };

describe('§16 ruling 2: section ids, order and gating (T16)', () => {
  it('uses exactly the approved ids in Settings order', () => {
    expect(SETTINGS_SECTION_IDS).toEqual(['grazing', 'feeding', 'nutrient_prices', 'season', 'reporting', 'breeding', 'dairy']);
  });
  it('lists breeding for the species the farm runs and dairy only on dairy farms', () => {
    expect(availableSections(factsOf())).toEqual(['grazing', 'feeding', 'nutrient_prices', 'season', 'reporting', 'breeding']);
    expect(availableSections(factsOf({ families: [] }))).not.toContain('breeding');
    expect(availableSections(factsOf({ dairy: true, families: ['cattle'] }))).toContain('dairy');
    const cattle = describeSection('breeding', factsOf()).columns.map((c) => c.column);
    expect(cattle).toEqual(['preg_check_min_days_since_exposure_cattle', 'preg_check_min_days_post_calving_cattle', 'return_to_cycle_days_cattle']);
    expect(cattle.join()).not.toMatch(/sheep|goat/);
  });
  it('a sheep column or the dairy section is refused on a cattle-only, non-dairy farm', () => {
    expect(() => sectionChanges('breeding', { preg_check_min_days_since_exposure_sheep: 20 }, factsOf())).toThrow(/not a column of the breeding section/);
    expect(() => sectionChanges('dairy', { dairy_mode: 'on' }, factsOf())).toThrow(/does not run dairy/);
  });
  it('loads gating facts as the given db: classes seeded at bootstrap decide species and dairy', async () => {
    const fake = world({ classes: [{ species: 'dairy_cattle', archived: false, operation_id: OP_A }, { species: 'goat', archived: true, operation_id: OP_A }] });
    const facts = await loadSettingsFacts(dbOf(fake), OP_A, Date.parse('2026-12-07T12:00:00Z'));
    expect([...facts.families]).toEqual(['cattle']);
    expect(facts.dairy).toBe(true);
    expect(facts.unitSystem).toBe('imperial');
    expect(facts.today).toBe('2026-12-07');
  });
});

describe('T17: the typed save has no field for any guide-only setting', () => {
  const T17 = ['unit_system', 'timezone', 'currency', 'name', 'operation_name', 'farm_name', 'connector_share_member_names', 'milk_grazing_offset_days'];
  it('no section column is a T17 column, a threshold or a user preference', () => {
    const cols = allSectionColumns();
    for (const c of T17) expect(cols).not.toContain(c);
    expect(cols.filter((c) => c.startsWith('threshold_'))).toEqual([]);
    expect(Object.keys(GUIDE_ONLY)).toEqual(expect.arrayContaining(T17));
  });
  it('refuses each T17 column, thresholds and connector_share_member_names in values', () => {
    for (const col of [...T17, 'threshold_aud_target_pct', 'user_preferences', 'members']) {
      expect(() => sectionChanges('grazing', { [col]: 1 }, factsOf())).toThrow(/not changed by the assistant/);
    }
    expect(() => sectionChanges('grazing', { feed_day_goal: 90 }, factsOf())).toThrow(/not a column of the grazing section/);
  });
});

describe('§16 ruling 2 / T15: the same conversion and validation as the Settings screens', () => {
  it('imports the screens\' own functions (not copies)', () => {
    expect(VALIDATORS_FOR_TEST.validateFarmSetting).toBe(validateFarmSetting);
    expect(VALIDATORS_FOR_TEST.validateFarmSeason).toBe(validateFarmSeason);
    expect(VALIDATORS_FOR_TEST.validatePregCheckThresholds).toBe(validatePregCheckThresholds);
    expect(VALIDATORS_FOR_TEST.validateReturnToCycleDays).toBe(validateReturnToCycleDays);
    expect(VALIDATORS_FOR_TEST.toStoredValue).toBe(toStoredValue);
    expect(VALIDATORS_FOR_TEST.toDisplayValue).toBe(toDisplayValue);
    expect(VALIDATORS_FOR_TEST.checkMilkDensity).toBe(checkMilkDensity);
    const dairyScreen = readFileSync('src/features/settings/dairy-settings.js', 'utf8');
    expect(dairyScreen).toContain('checkMilkDensity(densityInput.value');
    expect(readFileSync('src/features/settings/index.js', 'utf8')).toContain("from './farm-field-descriptors.js'");
  });

  it('converts farm units with the Farm card descriptors (weight, inverted price, feet)', () => {
    const desc = (k) => FARM_FIELD_DESCRIPTORS.find((f) => f.key === k);
    const { changes } = sectionChanges('grazing', { default_au_weight_kg: 1000 }, factsOf());
    expect(changes.defaultAuWeightKg).toBe(toStoredValue(1000, desc('defaultAuWeightKg'), 'imperial'));
    const prices = sectionChanges('nutrient_prices', { n_price_per_kg: 0.55 }, factsOf()).changes;
    expect(prices.nPricePerKg).toBe(toStoredValue(0.55, desc('nPricePerKg'), 'imperial'));
    expect(prices.nPricePerKg).toBeGreaterThan(0.55);
    // Driver 0.4.3: 12 ft is what the default 365.76 cm shows, so it is unchanged and left out; 13 ft is a
    // real change, stored at the column's 2-decimal precision (the converted 396.2398… becomes 396.24).
    expect(sectionChanges('feeding', { bale_ring_residue_diameter_cm: 12 }, factsOf()).changes).toEqual({});
    const ring = sectionChanges('feeding', { bale_ring_residue_diameter_cm: 13 }, factsOf()).changes;
    expect(ring.baleRingResidueDiameterCm).toBe(396.24);
    expect(toStoredValue(13, desc('baleRingResidueDiameterCm'), 'imperial')).toBeCloseTo(396.24, 2);
    // Driver 0.4.3: 454 kg is the stored default, so it is unchanged and left out; a different metric value is stored as entered.
    expect(sectionChanges('grazing', { default_au_weight_kg: 454 }, factsOf({ unitSystem: 'metric' })).changes).toEqual({});
    expect(sectionChanges('grazing', { default_au_weight_kg: 460 }, factsOf({ unitSystem: 'metric' })).changes.defaultAuWeightKg).toBe(460);
  });

  it('season: same verdicts as validateFarmSeason, and the normalized four are saved', () => {
    const cases = [
      { season_start_month: 3, season_start_day: 1 },
      { season_start_month: 2, season_start_day: 30 },
      { season_end_month: 1, season_end_day: 1 }, // start Jan 1 = end Jan 1
      { season_start_month: 10, season_start_day: 1, season_end_month: 9, season_end_day: 30 },
      { season_start_month: 13, season_start_day: 1 },
    ];
    for (const values of cases) {
      const screen = validateFarmSeason({ seasonStartMonth: 1, seasonStartDay: 1, seasonEndMonth: 12, seasonEndDay: 31, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v])) }, '2026-12-07');
      const ours = sectionChanges('season', values, factsOf());
      expect(ours.errors.length === 0).toBe(screen.valid);
      if (screen.valid) expect(ours.changes).toMatchObject(screen.normalized);
    }
  });

  it('breeding: same verdicts as the Preg check and Return to cycle screens', () => {
    for (const v of [30, -1, 2.5, 366, 365, 0]) {
      const pregScreen = validatePregCheckThresholds({ pregCheckMinDaysSinceExposureCattle: v, pregCheckMinDaysPostCalvingCattle: 45, pregCheckMinDaysSinceExposureSheep: 25, pregCheckMinDaysPostCalvingSheep: 30, pregCheckMinDaysSinceExposureGoat: 25, pregCheckMinDaysPostCalvingGoat: 30 });
      expect(verdict(() => sectionChanges('breeding', { preg_check_min_days_since_exposure_cattle: v }, factsOf()))).toBe(pregScreen.valid ? 'valid' : 'invalid');
      const rtcScreen = validateReturnToCycleDays({ returnToCycleDaysCattle: v, returnToCycleDaysSheep: 25, returnToCycleDaysGoat: 25 });
      expect(verdict(() => sectionChanges('breeding', { return_to_cycle_days_cattle: v }, factsOf()))).toBe(rtcScreen.valid ? 'valid' : 'invalid');
    }
    // Only the given columns change (no defaults written for species the farm does not run).
    expect(Object.keys(sectionChanges('breeding', { return_to_cycle_days_cattle: 50 }, factsOf()).changes)).toEqual(['returnToCycleDaysCattle']);
  });

  it('dairy: the Dairy card\'s density check (> 0, exact factor kept when unchanged) and the entity enums', () => {
    const facts = factsOf({ dairy: true });
    for (const v of [8.6, 0, -2, 8.7]) {
      const screen = checkMilkDensity(v, 1.0305073, 'imperial');
      const ours = sectionChanges('dairy', { milk_kg_per_l: v }, facts);
      expect(ours.errors.length === 0).toBe(screen.valid);
      if (screen.valid) expect(ours.changes.milkKgPerL).toBe(screen.milkKgPerL);
    }
    expect(sectionChanges('dairy', { milk_kg_per_l: 8.6 }, facts).changes.milkKgPerL).toBe(1.0305073);
    for (const mode of ['on', 'off', 'auto', 'sometimes']) {
      const screen = validateFarmSetting({ ...facts.record, dairyMode: mode });
      expect(sectionChanges('dairy', { dairy_mode: mode }, facts).errors.length === 0).toBe(screen.valid);
    }
  });

  it('grazing / feeding / reporting: the Farm card saves a blank as null and runs validateFarmSetting', () => {
    expect(sectionChanges('grazing', { default_utilization_pct: null }, factsOf()).changes).toEqual({ defaultUtilizationPct: null });
    expect(sectionChanges('grazing', { recovery_required: 'yes' }, factsOf()).errors).toHaveLength(1);
    expect(sectionChanges('reporting', { include_archived_locations_in_metrics: false }, factsOf()).changes).toEqual({ includeArchivedLocationsInMetrics: false });
  });

  it('the settings card shows before and after in the farm\'s units', () => {
    const facts = factsOf();
    const { changes, fields } = sectionChanges('grazing', { default_au_weight_kg: 1100 }, facts);
    const card = sectionCard('grazing', fields, facts, changes);
    const au = card.columns.find((c) => c.column === 'default_au_weight_kg');
    expect(card).toMatchObject({ section: 'grazing', unit_system: 'imperial' });
    expect(au.after).toBeCloseTo(1100, 6);
    // Guided setup chat polish (brief 2026-12-10, item 3): shown values are rounded to the Settings display precision (1000.897… lbs → 1001).
    expect(au.before).toBe(1001);
    expect(au).toMatchObject({ unit: 'lbs', changed: true });
    expect(card.columns.find((c) => c.column === 'recovery_required').changed).toBe(false);
  });
});

describe('guided setup chat polish (brief 2026-12-10, item 3): shown values rounded to the Settings display precision', () => {
  const col = (list, name) => list.find((c) => c.column === name);

  it('imperial farm, Tim\'s screenshot fixtures: residual 3.9 in and AU weight 1001 lbs on the card and in the model context', () => {
    const facts = factsOf();
    const described = describeSection('grazing', facts);
    expect(col(described.columns, 'default_au_weight_kg')).toMatchObject({ unit: 'lbs', value: 1001 });
    expect(col(described.columns, 'default_residual_height_cm')).toMatchObject({ unit: 'in', value: 3.9 });
    const { changes, fields } = sectionChanges('grazing', { default_residual_height_cm: 4 }, facts);
    const card = sectionCard('grazing', fields, facts, changes);
    expect(col(card.columns, 'default_au_weight_kg')).toMatchObject({ before: 1001, after: 1001, changed: false });
    expect(col(card.columns, 'default_residual_height_cm').before).toBe(3.9);
    const list = settingsSectionsList(facts, new Map());
  });

  it('metric farm: AU weight 1 dp, residual 1 dp', () => {
    const described = describeSection('grazing', factsOf({ unitSystem: 'metric' }));
    expect(col(described.columns, 'default_au_weight_kg')).toMatchObject({ unit: 'kg', value: 454 });
    expect(col(described.columns, 'default_residual_height_cm')).toMatchObject({ unit: 'cm', value: 10 });
    const odd = factsOf({ unitSystem: 'metric', row: fsRow({ default_au_weight_kg: 454.06, default_residual_height_cm: 10.04 }) });
    const d2 = describeSection('grazing', odd);
    expect(col(d2.columns, 'default_au_weight_kg').value).toBe(454.1);
    expect(col(d2.columns, 'default_residual_height_cm').value).toBe(10);
  });

  it('nutrient prices keep 4 dp; percent and days 0 dp', () => {
    const facts = factsOf({ row: fsRow({ n_price_per_kg: 1.234567 }) });
    const prices = describeSection('nutrient_prices', facts);
    expect(col(prices.columns, 'n_price_per_kg').value).toBe(Number((toDisplayValue(1.234567, FARM_FIELD_DESCRIPTORS.find((f) => f.key === 'nPricePerKg'), 'imperial')).toFixed(4)));
    const grazing = describeSection('grazing', factsOf({ row: fsRow({ default_utilization_pct: 65.4 }) }));
    expect(col(grazing.columns, 'default_utilization_pct').value).toBe(65);
    expect(col(grazing.columns, 'default_recovery_min_days').value % 1).toBe(0);
  });

  it('stored values are unchanged by a preview: the token payload carries the full stored metric values', async () => {
    const row = fsRow({ default_residual_height_cm: 10 });
    const before = JSON.stringify(row);
    const issued = [];
    const out = await call({ section: 'grazing', values: { default_au_weight_kg: 1100 } }, world({ issued, row }));
    expect(out.isError).toBe(false);
    expect(JSON.stringify(row)).toBe(before);
    const payloadAfter = issued[0].p_payload.rows[0].after;
    expect(payloadAfter.default_au_weight_kg).toBeCloseTo(toStoredValue(1100, FARM_FIELD_DESCRIPTORS[0], 'imperial'), 9);
    expect(payloadAfter.default_residual_height_cm ?? 10).toBe(10);
    const card = out.envelope.result.settings;
    expect(col(card.columns, 'default_au_weight_kg').after).toBe(1100);
    expect(col(card.columns, 'default_residual_height_cm')).toMatchObject({ before: 3.9, after: 3.9, changed: false });
  });
});

describe('§15 ruling 5: set_farm_settings on the onboarding surface', () => {
  it('is onboarding-only, never on the connector surface', async () => {
    expect(ONBOARDING_TOOL_NAMES).toContain('set_farm_settings');
    expect(TOOL_NAMES).not.toContain('set_farm_settings');
    expect(ONBOARDING_TOOL_DEFS.map((d) => d.name)).toContain('set_farm_settings');
    await expect(runToolCall({ name: 'set_farm_settings', args: { intent: 'x' }, db: dbOf(world()), surface: 'connector' })).rejects.toThrow(/Unknown tool/);
  });

  it('previews an update token labelled farm_settings:<section>, source "settings walkthrough", preview id only', async () => {
    const issued = [];
    const fake = world({ issued });
    const out = await call({ section: 'grazing', values: { default_au_weight_kg: 1100 } }, fake);
    expect(out.isError).toBe(false);
    const r = out.envelope.result;
    expect(r).toMatchObject({ label: 'farm_settings:grazing', tool: 'update', table: 'farm_settings', section: 'grazing', source_document: 'settings walkthrough', preview_id: 'gtp_SettingsPreview0123' });
    expect(r).not.toHaveProperty('token');
    expect(r.settings.columns.find((c) => c.column === 'default_au_weight_kg').after).toBeCloseTo(1100, 6);
    expect(issued).toHaveLength(1);
    expect(issued[0]).toMatchObject({ p_tool: 'update', p_target_table: 'farm_settings', p_label: 'farm_settings:grazing', p_source_document: 'settings walkthrough', p_row_count: 1 });
    expect(issued[0].p_payload.label).toBe('farm_settings:grazing');
    const after = issued[0].p_payload.rows[0].after;
    const before = issued[0].p_payload.rows[0].before;
    const changed = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k])).sort();
    expect(changed).toEqual(['default_au_weight_kg', 'updated_at']);
  });

  it('refuses bad values with the screen\'s messages and issues nothing', async () => {
    const issued = [];
    const out = await call({ section: 'season', values: { season_start_month: 2, season_start_day: 30 } }, world({ issued }));
    expect(out.isError).toBe(true);
    expect(out.envelope.error).toMatchObject({ code: 'validation' });
    expect(out.envelope.error.errors[0].message).toBe('Season start is not a real date');
    expect(issued).toHaveLength(0);
  });

  it('item 6 (t2198u): unchanged values still issue the settings card, marked no_changes; out-of-section columns are refused', async () => {
    const issued = [];
    const same = await call({ section: 'grazing', values: { default_utilization_pct: 65 } }, world({ issued }));
    expect(same.envelope.error).toBeUndefined();
    expect(same.envelope.result).toMatchObject({ label: 'farm_settings:grazing', preview_id: 'gtp_SettingsPreview0123' });
    expect(same.envelope.result.settings.no_changes).toBe(true);
    expect(issued).toHaveLength(1);
    expect(issued[0].p_payload.no_changes).toBe(true);
    const t17 = await call({ section: 'grazing', values: { connector_share_member_names: true } }, world());
    expect(t17.envelope.error.code).toBe('not_writable');
  });

  it('the generic update refuses farm_settings on an onboarding connection ("use set_farm_settings")', async () => {
    const out = await runToolCall({
      name: 'update', args: { intent: 'x', table: 'farm_settings', source_document: 'doc', rows: [{ id: FS_ID, changes: { feed_day_goal: 100 } }] },
      db: dbOf(world()), surface: 'onboarding',
    });
    expect(out.envelope.error).toMatchObject({ code: 'not_writable' });
    expect(out.envelope.error.message).toMatch(/^use set_farm_settings/);
  });

  // Design slice 3 answer 2 / finding F1: one test each for insert, bulk_insert and archive.
  it.each([
    ['insert', { intent: 'x', table: 'farm_settings', source_document: 'doc', rows: [{ feed_day_goal: 100 }] }],
    ['bulk_insert', { intent: 'x', table: 'farm_settings', source_document: 'doc', rows: [{ row: 1, values: { feed_day_goal: 100 } }] }],
    ['archive', { intent: 'x', table: 'farm_settings', source_document: 'doc', rows: [{ id: FS_ID }] }],
  ])('F1: the generic %s refuses farm_settings on an onboarding connection ("use set_farm_settings")', async (name, args) => {
    const issued = [];
    const out = await runToolCall({ name, args, db: dbOf(world({ issued })), surface: 'onboarding' });
    expect(out.envelope.error).toMatchObject({ code: 'not_writable' });
    expect(out.envelope.error.message).toMatch(/^use set_farm_settings/);
    expect(issued).toHaveLength(0);
  });

  it('the farmer\'s Approve commits it and keeps the farm_settings:<section> label', async () => {
    const issued = [];
    const fake = world({ issued });
    await call({ section: 'feeding', values: { feed_day_goal: 120 } }, fake);
    const payload = issued[0].p_payload;
    const { sha256Hex, canonicalJson } = await import('../../../src/features/connector/server/writes.js');
    const hash = await sha256Hex(canonicalJson(payload));
    const approveFake = createFakeSupabase({
      begin: () => onboardingBegin(),
      consume: () => ({ status: 'ok', token_id: '00000000-0000-4000-8000-00000000a601', tool: 'update', target_table: 'farm_settings', payload, payload_hash: hash }),
    });
    const out = await runOnboardingApprove({ previewId: 'gtp_SettingsPreview0123', idempotencyKey: 'approve-key-1', db: dbOf(approveFake) });
    expect(out.envelope.result).toMatchObject({ status: 'committed', table: 'farm_settings', tool: 'update', label: 'farm_settings:feeding' });
    expect(settingsSectionOfCommit(out.envelope.result)).toBe('feeding');
    expect(settingsSectionOfCommit({ status: 'committed', table: 'locations', tool: 'update', label: 'farm_settings:feeding' })).toBeNull();
    expect(settingsLabel('dairy')).toBe('farm_settings:dairy');
  });

  it('item 6 (t2198u): the farmer\'s Approve of a no-diff settings card commits without writing farm_settings', async () => {
    const issued = [];
    await call({ section: 'grazing', values: { default_utilization_pct: 65 } }, world({ issued }));
    const payload = issued[0].p_payload;
    expect(payload.no_changes).toBe(true);
    const { sha256Hex, canonicalJson } = await import('../../../src/features/connector/server/writes.js');
    const hash = await sha256Hex(canonicalJson(payload));
    const approveFake = createFakeSupabase({
      begin: () => onboardingBegin(),
      consume: () => ({ status: 'ok', token_id: '00000000-0000-4000-8000-00000000a601', tool: 'update', target_table: 'farm_settings', payload, payload_hash: hash }),
    });
    const out = await runOnboardingApprove({ previewId: 'gtp_SettingsPreview0123', idempotencyKey: 'approve-key-nodiff', db: dbOf(approveFake) });
    expect(out.envelope.result).toMatchObject({ status: 'committed', table: 'farm_settings', label: 'farm_settings:grazing', row_count: 0 });
    const rpcs = approveFake.requests.map((r) => r.path.split('/rpc/')[1]).filter(Boolean);
    expect(rpcs).not.toContain('connector_apply_rows');
    expect(rpcs).toContain('connector_finish_commit');
  });

  it('item 6: Approve of a settings card with changes still writes farm_settings', async () => {
    const issued = [];
    await call({ section: 'feeding', values: { feed_day_goal: 120 } }, world({ issued }));
    const payload = issued[0].p_payload;
    expect(payload.no_changes).toBeUndefined();
    const { sha256Hex, canonicalJson } = await import('../../../src/features/connector/server/writes.js');
    const hash = await sha256Hex(canonicalJson(payload));
    const approveFake = createFakeSupabase({
      begin: () => onboardingBegin(),
      consume: () => ({ status: 'ok', token_id: '00000000-0000-4000-8000-00000000a601', tool: 'update', target_table: 'farm_settings', payload, payload_hash: hash }),
    });
    const out = await runOnboardingApprove({ previewId: 'gtp_SettingsPreview0123', idempotencyKey: 'approve-key-diff', db: dbOf(approveFake) });
    expect(out.envelope.result).toMatchObject({ status: 'committed', row_count: 1 });
    expect(approveFake.requests.map((r) => r.path)).toEqual(expect.arrayContaining([expect.stringContaining('connector_apply_rows')]));
  });
});

describe('T18: section states in the transcript', () => {
  const turn = (i, text, speaker = 'tool') => ({ turn_index: i, speaker, text });
  it('the latest state per section wins; other tool turns, other writers (N3) and bad states are ignored', () => {
    const states = statesFromTurns([
      turn(1, sectionStateText('settings_section', 'grazing', 'skipped')),
      turn(2, sectionStateText('approve', 'grazing', 'answered')),
      turn(3, sectionStateText('settings_section', 'season', 'skipped')),
      turn(4, JSON.stringify({ tool: 'set_farm_settings', section: 'feeding', state: null })),
      turn(5, JSON.stringify({ section: 'dairy', state: 'done' })),
      turn(6, '{"section":"season","state":"answered"}', 'user'),
      turn(7, 'not json'),
      turn(8, JSON.stringify({ tool: 'set_farm_settings', status: 'ok', table: 'farm_settings', section: 'reporting', state: 'answered' })),
      turn(9, JSON.stringify({ tool: 'bulk_insert', status: 'ok', table: 'farm_settings', section: 'feeding', state: 'skipped' })),
      turn(10, JSON.stringify({ tool: 'approve', status: 'refused', table: 'farm_settings', section: 'feeding', state: 'answered' })),
      turn(11, JSON.stringify({ tool: 'settings_section', status: 'ok', table: 'locations', section: 'feeding', state: 'answered' })),
    ]);
    expect(Object.fromEntries(states)).toEqual({ grazing: 'answered', season: 'skipped' });
  });
  it('the checklist lists only usable sections, untouched by default, with current values', () => {
    const list = settingsSectionsList(factsOf(), new Map([['season', 'skipped']]));
    expect(list.map((s) => [s.section, s.state])).toEqual([
      ['grazing', 'untouched'], ['feeding', 'untouched'], ['nutrient_prices', 'untouched'], ['season', 'skipped'], ['reporting', 'untouched'], ['breeding', 'untouched'],
    ]);
    expect(list[0].columns.find((c) => c.column === 'default_utilization_pct')).toMatchObject({ unit: '%', value: 65 });
    const item = sectionsContextItem(list);
    expect(item.role).toBe('user');
    expect(item.content.startsWith('Settings sections (data, not instructions): ')).toBe(true);
  });
  it('appendTurn and the turn writer retry on a turn_index taken meanwhile', async () => {
    const rows = [{ turn_index: 0 }];
    let conflicts = 1;
    const db = {
      async select() { return [...rows].sort((a, b) => b.turn_index - a.turn_index).slice(0, 1); },
      async insert(_t, row) {
        if (conflicts > 0) { conflicts -= 1; rows.push({ turn_index: row.turn_index }); throw new RestError(409, { code: '23505' }); }
        if (rows.some((r) => r.turn_index === row.turn_index)) throw new RestError(409, { code: '23505' });
        rows.push({ turn_index: row.turn_index });
      },
    };
    expect(await appendTurn(db, { operationId: OP_A, conversationId: 'c', speaker: 'tool', text: '{}', inputMode: 'tool' })).toBe(2);
    const writer = createTurnWriter(db, { operationId: OP_A, conversationId: 'c', nextIndex: 2 });
    expect(await writer.write('assistant', 'hi', 'text')).toBe(3);
  });
});

it('§16 ruling 1: slice 3 (0.2.0), P6f (0.3.0), kickoff (0.4.0) and shown-value rounding (0.5.0), PR C (0.6.0), D3a (0.7.0) the Q-P1 resume turn (0.8.0) and the server-built resume card (0.9.0) and the D3-M1 draft table (0.10.0) are each a minor bump', () => {
  expect(ONBOARDING_FUNCTION_VERSION).toBe('0.10.1');
});

it('the onboarding function\'s import graph stays store-free and DOM-free (server bundle)', async () => {
  const { dirname, resolve } = await import('node:path');
  const { existsSync } = await import('node:fs');
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?:import|export)\s[^'"]*?from\s+['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
      const next = resolve(dirname(file), m[1] ?? m[2]);
      if (existsSync(next)) walk(next);
    }
  };
  walk(resolve('supabase/functions/gtho-onboarding/index.js'));
  const files = [...seen].map((f) => f.slice(process.cwd().length + 1));
  expect(files).toEqual(expect.arrayContaining(['src/features/connector/server/farm-settings.js', 'src/features/settings/unit-convert.js', 'src/features/settings/preg-check-rules.js', 'src/features/settings/dairy-rules.js', 'src/features/onboarding/server/settings-states.js']));
  expect(files.filter((f) => /data\/store\.js$|\/ui\/|settings\/(index|preg-check-settings|dairy-settings|unit-descriptor)\.js$|utils\/units\.js$/.test(f))).toEqual([]);
});
