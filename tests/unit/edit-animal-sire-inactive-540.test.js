/** @file #540 — Edit Animal keeps an inactive selected sire visible (same B1 rule as the calving sheet). Synthetic ids. */
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { resetForms, seed, button, OP, FARM } from './manual-entry-helpers.js';
import { getById } from '../../src/data/store.js';
import * as Animal from '../../src/entities/animal.js';
import * as Class from '../../src/entities/animal-class.js';
import { openAnimalSheet } from '../../src/features/animals/index.js';

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

beforeEach(() => {
  resetForms();
  vi.spyOn(globalThis, 'confirm').mockReturnValue(true);
  seed('animalClasses', Class, { id: 'cow', name: 'Cow', species: 'beef_cattle', role: 'cow' });
  seed('animalClasses', Class, { id: 'calf', name: 'Calf', species: 'beef_cattle', role: 'calf' });
  seed('animals', Animal, { id: 'bullX', tagNum: 'BULL-X', sex: 'male', classId: 'cow', active: false, cullDate: '2026-10-01' });
  seed('animals', Animal, { id: 'dam1', tagNum: 'DAM1', sex: 'female', classId: 'cow' });
  seed('animals', Animal, { id: 'calf1', tagNum: 'C1', sex: 'female', classId: 'calf', damId: 'dam1', birthDate: '2026-11-26', sireAnimalId: 'bullX' });
});
afterEach(() => vi.restoreAllMocks());

describe('Edit Animal inactive sire (B1)', () => {
  it('a saved inactive sire is listed, labelled, and kept on Save', async () => {
    openAnimalSheet(getById('animals', 'calf1'), OP, FARM);
    const panel = document.querySelector('#ae-sheet-panel');
    const row = panel.querySelector('[data-testid="sire-animal-bullX"]');
    expect(row).not.toBeNull();
    expect(row.className).toContain('selected');
    expect(row.textContent).toBe('BULL-X (inactive)');
    expect(panel.querySelector('[data-testid="sire-summary"]').textContent).toContain('BULL-X (inactive)');
    button(panel, 'Save').click();
    await flush();
    expect(getById('animals', 'calf1').sireAnimalId).toBe('bullX');
  });
});
