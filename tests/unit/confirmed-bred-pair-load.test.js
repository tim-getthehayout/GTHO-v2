/** @file A stored animal row with confirmed_bred false and a date normalizes on load and never blocks an edit. */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { _reset, init, getById, update, setSyncAdapter } from '../../src/data/store.js';
import * as AnimalEntity from '../../src/entities/animal.js';

const OP = '00000000-0000-0000-0000-000000000001';
const DAM = '00000000-0000-0000-0000-000000000002';
let push;

beforeEach(() => {
  _reset();
  localStorage.clear();
  push = vi.fn();
  setSyncAdapter({ push });
});
afterEach(() => {
  setSyncAdapter(null);
  vi.restoreAllMocks();
});

describe('stale local animal row (confirmed_bred false with a date)', () => {
  function seedStale() {
    const stale = { ...AnimalEntity.create({ id: DAM, operationId: OP, sex: 'female' }), confirmedBred: false, confirmedBredDate: '2026-04-20' };
    localStorage.setItem('gtho_v2_animals', JSON.stringify([stale]));
  }

  it('normalizes silently on load', () => {
    seedStale();
    init();
    const row = getById('animals', DAM);
    expect(row.confirmedBred).toBe(false);
    expect(row.confirmedBredDate).toBeNull();
  });

  it('does not error on load and does not block an unrelated edit; the queued payload has a null date', () => {
    seedStale();
    expect(() => init()).not.toThrow();
    expect(() => update('animals', DAM, { notes: 'edited' }, AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals')).not.toThrow();
    const sent = push.mock.calls.find(([table]) => table === 'animals')?.[1];
    expect(sent.notes).toBe('edited');
    expect(sent.confirmed_bred).toBe(false);
    expect(sent.confirmed_bred_date).toBeNull();
  });

  it('leaves a valid confirmed-bred row and its date untouched', () => {
    const ok = { ...AnimalEntity.create({ id: DAM, operationId: OP, sex: 'female' }), confirmedBred: true, confirmedBredDate: '2026-04-20' };
    localStorage.setItem('gtho_v2_animals', JSON.stringify([ok]));
    init();
    expect(getById('animals', DAM).confirmedBredDate).toBe('2026-04-20');
  });
});
