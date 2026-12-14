/**
 * @file Driver 0.4.3, Design ruling on the units check (brief session_briefs/DRIVER_043_CARD_FIRST_2026-12-13.md
 * §11): a settings value that shows the same as the current one at the farm's display precision is
 * unchanged, in preview and on save, for model-built and server-built cards; a real change is stored at
 * the column's stored precision. Synthetic ids only.
 */
import { describe, it, expect } from 'vitest';
import { toStoredValue, toDisplayValue, storedSettingValue, roundStored, STORED_DECIMALS } from '../../../src/features/settings/unit-convert.js';
import { FARM_FIELD_DESCRIPTORS } from '../../../src/features/settings/farm-field-descriptors.js';
import { sectionChanges, sectionCard } from '../../../src/features/connector/server/farm-settings.js';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import { createFakeSupabase, writeBegin, botJwt, SUPABASE_URL, ANON, GATE, OP_A, FARM_A } from '../connector/fake-supabase.js';
import { runResumeCard, unchangedSectionValues } from '../../../src/features/onboarding/server/resume.js';
import { fromSupabaseShape, create, toSupabaseShape } from '../../../src/entities/farm-setting.js';

const desc = (k) => FARM_FIELD_DESCRIPTORS.find((f) => f.key === k);
const RING = desc('baleRingResidueDiameterCm');
const FS_ID = '00000000-0000-4000-8000-00000000f043';
const row = (over = {}) => ({ ...toSupabaseShape(create({ id: FS_ID, farmId: '00000000-0000-4000-8000-00000000fa43', operationId: '00000000-0000-4000-8000-00000000a043', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' })), bale_ring_residue_diameter_cm: 365.76, ...over });
const facts = (unitSystem = 'imperial', over = {}) => { const r = row(over); return { row: r, record: fromSupabaseShape(r), unitSystem, today: '2026-12-13', families: new Set(['cattle']), dairy: false }; };
const ringCol = (card) => card.columns.find((c) => c.column === 'bale_ring_residue_diameter_cm');

describe('driver 0.4.3: settings unit rounding (shared helper in unit-convert)', () => {
  it('the stored precision: only the bale-ring column declares a scale (numeric(6,2)); rounding is half away from zero', () => {
    expect(STORED_DECIMALS).toEqual({ baleRingResidueDiameterCm: 2 });
    expect(roundStored(396.2397860305155, 2)).toBe(396.24);
    expect(roundStored(1.005, 2)).toBe(1.01);
    expect(roundStored(1.23456, undefined)).toBe(1.23456);
  });

  it('12 ft on a row holding 365.76 gives no change: left out of the changes and not marked changed on the card', () => {
    const f = facts();
    const { changes, errors, fields } = sectionChanges('feeding', { feed_day_goal: 90, bale_ring_residue_diameter_cm: 12 }, f);
    expect(errors).toEqual([]);
    expect(changes).not.toHaveProperty('baleRingResidueDiameterCm');
    const card = sectionCard('feeding', fields, f, changes);
    expect(ringCol(card)).toMatchObject({ before: 12, after: 12, changed: false });
    expect(card.columns.every((c) => !c.changed)).toBe(true);
    expect(storedSettingValue(12, 365.76, RING, 'imperial', { storedDecimals: 2 })).toEqual({ unchanged: true, value: 365.76 });
  });

  it('the smallest visible change still saves: 12.1 ft on a 365.76 row is 368.81; 12 ft stays unchanged', () => {
    expect(storedSettingValue(12.1, 365.76, RING, 'imperial', { storedDecimals: 2 })).toEqual({ unchanged: false, value: 368.81 });
    expect(storedSettingValue(12, 365.76, RING, 'imperial', { storedDecimals: 2 }).unchanged).toBe(true);
    const f = facts();
    expect(sectionChanges('feeding', { bale_ring_residue_diameter_cm: 12.1 }, f).changes).toEqual({ baleRingResidueDiameterCm: 368.81 });
  });

  it('a measure with no unit conversion (no measureType) is unchanged only when exactly equal', () => {
    const days = desc('defaultRecoveryMinDays');
    expect(days.measureType).toBeNull();
    expect(storedSettingValue(21, 21, days, 'imperial')).toEqual({ unchanged: true, value: 21 });
    expect(storedSettingValue(21.4, 21, days, 'imperial')).toEqual({ unchanged: false, value: 21.4 });
    expect(storedSettingValue(22, 21, days, 'metric')).toEqual({ unchanged: false, value: 22 });
    expect(storedSettingValue(22, null, days, 'imperial')).toEqual({ unchanged: false, value: 22 });
  });

  it('13 ft gives 396.24, stored at 2 decimals', () => {
    const f = facts();
    const { changes, fields } = sectionChanges('feeding', { bale_ring_residue_diameter_cm: 13 }, f);
    expect(changes.baleRingResidueDiameterCm).toBe(396.24);
    expect(ringCol(sectionCard('feeding', fields, f, changes))).toMatchObject({ before: 12, after: 13, changed: true });
  });

  it('a metric farm is untouched: a metric value is stored as entered, and a value equal at the display precision (1 dp) is unchanged', () => {
    const f = facts('metric', { bale_ring_residue_diameter_cm: 300 });
    expect(sectionChanges('feeding', { bale_ring_residue_diameter_cm: 300 }, f).changes).toEqual({});
    // 300.04 cm shows as 300.0 at the metric display precision (1 decimal), the same as 300: unchanged.
    expect(sectionChanges('feeding', { bale_ring_residue_diameter_cm: 300.04 }, f).changes).toEqual({});
    // A real metric change is stored as entered (nothing converted).
    expect(sectionChanges('feeding', { bale_ring_residue_diameter_cm: 312.5 }, f).changes).toEqual({ baleRingResidueDiameterCm: 312.5 });
    const g = facts('metric', { default_au_weight_kg: 454 });
    const w = sectionChanges('grazing', { default_au_weight_kg: 430.25 }, g).changes;
    expect(w.defaultAuWeightKg).toBe(430.25);
  });

  it('a column with no stored scale keeps the full converted float (the Settings screen rule)', () => {
    const g = facts('imperial', { default_au_weight_kg: 454 });
    const w = sectionChanges('grazing', { default_au_weight_kg: 1100 }, g).changes;
    expect(w.defaultAuWeightKg).toBe(toStoredValue(1100, desc('defaultAuWeightKg'), 'imperial'));
  });

  it('the round trip is stable over 10 repeats: showing the stored value and sending it back never changes it', () => {
    for (const unit of ['imperial', 'metric']) {
      let stored = unit === 'imperial' ? 365.76 : 300;
      for (let i = 0; i < 10; i += 1) {
        const f = facts(unit, { bale_ring_residue_diameter_cm: stored });
        const shown = Math.round(toDisplayValue(stored, RING, unit) * 10) / 10;
        const { changes } = sectionChanges('feeding', { bale_ring_residue_diameter_cm: shown }, f);
        expect(changes, unit + ' repeat ' + i).toEqual({});
        stored = changes.baleRingResidueDiameterCm ?? stored;
      }
      expect(stored).toBe(unit === 'imperial' ? 365.76 : 300);
    }
    // A real change is stable too: 13 ft stored as 396.24 shows 13 ft, and sending 13 again changes nothing.
    const after = facts('imperial', { bale_ring_residue_diameter_cm: 396.24 });
    expect(sectionChanges('feeding', { bale_ring_residue_diameter_cm: 13 }, after).changes).toEqual({});
  });
});

describe('driver 0.4.3: the preview payload and the server resume card use the same rule', () => {
  async function preview(values, { unit = 'imperial' } = {}) {
    const issued = [];
    const r = { ...row(), id: FS_ID, operation_id: OP_A, farm_id: FARM_A };
    const fake = createFakeSupabase({
      begin: () => writeBegin({ schema_version: 65, connection: { ...writeBegin().connection, kind: 'onboarding', client: 'gtho_hosted' }, onboarding_session: { id: '00000000-0000-4000-8000-00000000a901', expires_at: 't' } }),
      tables: { farm_settings: [r], operations: [{ id: OP_A, unit_system: unit, timezone: 'America/New_York' }], animal_classes: [{ operation_id: OP_A, species: 'beef_cattle', archived: false }] },
      issue: (b) => { issued.push(b); return { preview_id: 'gtp_SettingsPreview0430', token_id: '00000000-0000-4000-8000-00000000a601', token_hint: 'Settings', expires_at: 't' }; },
    });
    const db = createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
    const out = await runToolCall({ name: 'set_farm_settings', args: { intent: 'show feeding', section: 'feeding', values }, db, surface: 'onboarding', now: () => Date.parse('2026-12-13T12:00:00Z') });
    return { out, fake, db, payload: issued[0]?.p_payload };
  }

  it('model-built card, preview: 12 ft on a 365.76 row issues a "No changes" payload whose after row keeps 365.76 (Approve writes nothing)', async () => {
    const { out, payload } = await preview({ feed_day_goal: 90, bale_ring_residue_diameter_cm: 12 });
    expect(out.envelope.error).toBeUndefined();
    expect(payload.no_changes).toBe(true);
    expect(payload.rows[0].after.bale_ring_residue_diameter_cm).toBe(365.76);
    expect(out.envelope.result.settings.no_changes).toBe(true);
    expect(out.envelope.result.settings.columns.find((c) => c.column === 'bale_ring_residue_diameter_cm')).toMatchObject({ before: 12, after: 12, changed: false });
  });

  it('model-built card, preview: 13 ft stores 396.24 in the payload Approve applies', async () => {
    const { payload } = await preview({ bale_ring_residue_diameter_cm: 13 });
    expect(payload.no_changes).toBeUndefined();
    expect(payload.rows[0].after.bale_ring_residue_diameter_cm).toBe(396.24);
  });

  it('server resume card: sends the shown values, and the card is "No changes" with 365.76 kept', async () => {
    const { db } = await preview({ feed_day_goal: 90 });
    const previews = [];
    const card = await runResumeCard({ db, operationId: OP_A, section: 'feeding', now: () => Date.parse('2026-12-13T12:00:00Z'), onPreview: (p) => previews.push(p) });
    expect(card.shown).toBe(true);
    expect(previews).toHaveLength(1);
    expect(previews[0].settings).toMatchObject({ section: 'feeding', no_changes: true });
    expect(previews[0].settings.columns.find((c) => c.column === 'bale_ring_residue_diameter_cm')).toMatchObject({ before: 12, after: 12, changed: false });
    expect(unchangedSectionValues('feeding', facts())).toMatchObject({ bale_ring_residue_diameter_cm: 12 });
  });
});
