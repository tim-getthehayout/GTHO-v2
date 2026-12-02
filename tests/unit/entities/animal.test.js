/** @file Entity tests: animal */
import { describe, it, expect } from 'vitest';
import { FIELDS, create, validate, toSupabaseShape, fromSupabaseShape, normalizeConfirmedBredPair, animalPushShape, confirmedBredInputErrors } from '../../../src/entities/animal.js';

const OP_ID = '550e8400-e29b-41d4-a716-446655440000';

describe('entity: animal', () => {
  it('exports FIELDS with sbColumn for every field', () => {
    expect(Object.keys(FIELDS)).toHaveLength(24);
    for (const [key, field] of Object.entries(FIELDS)) {
      expect(field.sbColumn, `${key} missing sbColumn`).toBeDefined();
    }
  });

  describe('create', () => {
    it('returns record with defaults', () => {
      const r = create({ operationId: OP_ID, sex: 'female' });
      expect(r.active).toBe(true);
      expect(r.weaned).toBeNull();
      expect(r.damId).toBeNull();
      // OI-0099: confirmed_bred column is NOT NULL DEFAULT false; entity default mirrors.
      expect(r.confirmedBred).toBe(false);
      expect(r.confirmedBredDate).toBeNull();
      expect(r.isBulk).toBe(false);
      expect(r.bulkHeadCount).toBeNull();
    });
  });

  describe('validate', () => {
    it('passes for valid record', () => {
      const r = create({ operationId: OP_ID, sex: 'male' });
      expect(validate(r)).toEqual({ valid: true, errors: [] });
    });
    it('fails when operationId is missing', () => {
      expect(validate(create({ sex: 'female' })).valid).toBe(false);
    });
    it('fails when sex is missing', () => {
      expect(validate(create({ operationId: OP_ID, sex: '' })).valid).toBe(false);
    });
  });

  describe('shape round-trip', () => {
    it('round-trips correctly', () => {
      const r = create({
        operationId: OP_ID, sex: 'female', tagNum: '42', eid: 'EID001',
        name: 'Daisy', birthDate: '2022-03-15', weaned: true, weanedDate: '2022-10-01',
        cullDate: null, cullReason: null, cullNotes: null,
      });
      expect(fromSupabaseShape(toSupabaseShape(r))).toEqual(r);
    });

    it('round-trips a composite and coerces bulk_head_count', () => {
      const r = create({ operationId: OP_ID, sex: 'female', isBulk: true, bulkHeadCount: 40, name: 'Ewe lot' });
      expect(r.isBulk).toBe(true);
      expect(r.bulkHeadCount).toBe(40);
      const sb = toSupabaseShape(r);
      expect(sb.is_bulk).toBe(true);
      expect(sb.bulk_head_count).toBe(40);
      expect(fromSupabaseShape({ ...sb, bulk_head_count: '40' }).bulkHeadCount).toBe(40);
    });

    it('rejects a head count on an individual', () => {
      const r = create({ operationId: OP_ID, sex: 'female', bulkHeadCount: 3 });
      expect(validate(r).valid).toBe(false);
    });

    it('round-trips confirmedBred (OI-0099)', () => {
      const r = create({ operationId: OP_ID, sex: 'female', confirmedBred: true });
      expect(r.confirmedBred).toBe(true);
      const sb = toSupabaseShape(r);
      expect(sb.confirmed_bred).toBe(true);
      expect(fromSupabaseShape(sb).confirmedBred).toBe(true);
    });

    it('treats missing confirmed_bred on old backups as false (CP-56 contract)', () => {
      const row = {
        id: r1id(), operation_id: OP_ID, sex: 'female',
        // confirmed_bred intentionally omitted — pre-migration-026 backup row.
      };
      const rec = fromSupabaseShape(row);
      expect(rec.confirmedBred).toBe(false);
    });

    it('round-trips sire FKs with mutual exclusivity preserved', () => {
      const herdSire = create({ operationId: OP_ID, sex: 'female', sireAnimalId: 'a-1', sireAiBullId: null });
      expect(fromSupabaseShape(toSupabaseShape(herdSire)).sireAnimalId).toBe('a-1');
      const aiSire = create({ operationId: OP_ID, sex: 'female', sireAnimalId: null, sireAiBullId: 'b-1' });
      expect(fromSupabaseShape(toSupabaseShape(aiSire)).sireAiBullId).toBe('b-1');
    });
  });
});

describe('entity: animal — confirmed_bred / confirmed_bred_date pair', () => {
  const ID = '11111111-1111-1111-1111-111111111111';

  it('create() drops the date unless confirmedBred is true', () => {
    expect(create({ operationId: OP_ID, sex: 'female', confirmedBred: false, confirmedBredDate: '2026-04-20' }).confirmedBredDate).toBeNull();
    expect(create({ operationId: OP_ID, sex: 'female', confirmedBredDate: '2026-04-20' }).confirmedBredDate).toBeNull();
    expect(create({ operationId: OP_ID, sex: 'female', confirmedBred: true, confirmedBredDate: '2026-04-20' }).confirmedBredDate).toBe('2026-04-20');
  });

  it('toSupabaseShape() sends confirmed_bred_date null for a false-with-date record', () => {
    const bad = { ...create({ operationId: OP_ID, sex: 'female', id: ID }), confirmedBred: false, confirmedBredDate: '2026-04-20' };
    const sb = toSupabaseShape(bad);
    expect(sb.confirmed_bred).toBe(false);
    expect(sb.confirmed_bred_date).toBeNull();
    const ok = toSupabaseShape({ ...bad, confirmedBred: true });
    expect(ok.confirmed_bred_date).toBe('2026-04-20');
  });

  it('fromSupabaseShape() normalizes a false-with-date row silently', () => {
    const rec = fromSupabaseShape({ id: ID, operation_id: OP_ID, sex: 'female', confirmed_bred: false, confirmed_bred_date: '2026-04-20' });
    expect(rec.confirmedBred).toBe(false);
    expect(rec.confirmedBredDate).toBeNull();
    expect(validate(rec).valid).toBe(true);
  });

  it('validate() never rejects a false-with-date record (an old bad row cannot block an edit)', () => {
    const bad = { ...create({ operationId: OP_ID, sex: 'female' }), confirmedBred: false, confirmedBredDate: '2026-04-20' };
    expect(validate(bad)).toEqual({ valid: true, errors: [] });
  });

  it('normalizeConfirmedBredPair() clears the date on a copy and leaves valid records identical', () => {
    const bad = { id: ID, confirmedBred: false, confirmedBredDate: '2026-04-20' };
    expect(normalizeConfirmedBredPair(bad)).toEqual({ id: ID, confirmedBred: false, confirmedBredDate: null });
    expect(bad.confirmedBredDate).toBe('2026-04-20');
    const good = { id: ID, confirmedBred: true, confirmedBredDate: '2026-04-20' };
    expect(normalizeConfirmedBredPair(good)).toBe(good);
    const open = { id: ID, confirmedBred: false, confirmedBredDate: null };
    expect(normalizeConfirmedBredPair(open)).toBe(open);
  });

  it('animalPushShape() nulls the date unless confirmed_bred is true, and leaves other rows alone', () => {
    expect(animalPushShape({ id: ID, confirmed_bred: false, confirmed_bred_date: '2026-04-20', notes: 'x' }))
      .toEqual({ id: ID, confirmed_bred: false, confirmed_bred_date: null, notes: 'x' });
    const good = { id: ID, confirmed_bred: true, confirmed_bred_date: '2026-04-20' };
    expect(animalPushShape(good)).toBe(good);
    const held = { id: ID, confirmed_bred: false };
    expect(animalPushShape(held)).toBe(held);
  });

  it('confirmedBredInputErrors() flags only new false-with-date input', () => {
    expect(confirmedBredInputErrors({ confirmedBred: false, confirmedBredDate: '2026-04-20' })).toHaveLength(1);
    expect(confirmedBredInputErrors({ confirmedBred: true, confirmedBredDate: '2026-04-20' })).toEqual([]);
    expect(confirmedBredInputErrors({ confirmedBred: false, confirmedBredDate: null })).toEqual([]);
  });
});

function r1id() { return '11111111-1111-1111-1111-111111111111'; }
