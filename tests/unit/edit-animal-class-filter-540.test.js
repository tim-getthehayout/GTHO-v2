/** @file #540 D — Edit Animal Sc1 class filter (brief CALVING_OFFSPRING_DEFAULTS_2026-12-02.md @ 3e91c47 R10, S20-S27, S40). Synthetic ids. */
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { resetForms, seed, fill, button, OP, FARM } from './manual-entry-helpers.js';
import { getById } from '../../src/data/store.js';
import * as Animal from '../../src/entities/animal.js';
import * as Class from '../../src/entities/animal-class.js';
import { openAnimalSheet } from '../../src/features/animals/index.js';
import en from '../../src/i18n/locales/en.json';

const q = id => document.querySelector(`#ae-sheet-panel [data-testid="${id}"]`);
const optionValues = () => [...q('edit-animal-class-select').options].map(o => o.value).filter(Boolean);
const optionText = id => [...q('edit-animal-class-select').options].find(o => o.value === id)?.textContent;
const groups = () => [...q('edit-animal-class-select').querySelectorAll('optgroup')].map(g => g.label);
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const save = async () => { button(document.querySelector('#ae-sheet-panel'), 'Save').click(); await flush(); };
const open = id => openAnimalSheet(id ? getById('animals', id) : null, OP, FARM);

beforeEach(() => {
  resetForms();
  vi.spyOn(globalThis, 'confirm').mockReturnValue(true);
  for (const [id, species, role, archived] of [
    ['cow', 'beef_cattle', 'cow'], ['heifer', 'beef_cattle', 'heifer'], ['calf', 'beef_cattle', 'calf'], ['oldcalf', 'beef_cattle', 'calf', true],
    ['ewe', 'sheep', 'ewe'], ['lamb', 'sheep', 'lamb'], ['doe', 'goat', 'doe'],
  ]) seed('animalClasses', Class, { id, name: id[0].toUpperCase() + id.slice(1), species, role, archived: !!archived });
  seed('animals', Animal, { id: 'damCow', tagNum: 'COW1', sex: 'female', classId: 'cow' });
  seed('animals', Animal, { id: 'damEwe', tagNum: 'EWE1', sex: 'female', classId: 'ewe' });
});
afterEach(() => vi.restoreAllMocks());

describe('Sc1 Edit Animal class filter', () => {
  it('S20 cow as Dam: non-archived beef classes, all roles; no Lamb; Heifer not hidden', () => {
    seed('animals', Animal, { id: 'kid1', tagNum: 'K1', sex: 'female' });
    open('kid1');
    fill(document, '[data-testid="edit-animal-dam-select"]', 'damCow', 'change');
    expect(optionValues()).toEqual(['cow', 'heifer', 'calf']);
    expect(groups()).toEqual([]);
  });
  it('S21 changing the Dam to a ewe re-filters to sheep; a selected cow class errors and blocks Save', async () => {
    seed('animals', Animal, { id: 'kid1', tagNum: 'K1', sex: 'female', birthDate: '2026-03-01' });
    open('kid1');
    fill(document, '[data-testid="edit-animal-dam-select"]', 'damCow', 'change');
    fill(document, '[data-testid="edit-animal-class-select"]', 'calf', 'change');
    fill(document, '[data-testid="edit-animal-dam-select"]', 'damEwe', 'change');
    expect(optionValues()).toEqual(['calf', 'ewe', 'lamb']);
    expect(optionText('calf')).toBe('Calf — other species');
    expect(q('edit-animal-class-species-msg').dataset.state).toBe('error');
    await save();
    expect(q('edit-animal-class-species-error').textContent).toBe(en.animal.classSpeciesMismatch);
    expect(getById('animals', 'kid1')).toMatchObject({ damId: null, classId: null });
  });
  it('S22 existing animal, dam unset, saved class Calf: beef classes only', () => {
    seed('animals', Animal, { id: 'a1', tagNum: 'A1', sex: 'female', classId: 'calf' });
    open('a1');
    expect(optionValues()).toEqual(['cow', 'heifer', 'calf']);
    expect(q('edit-animal-class-select').value).toBe('calf');
  });
  it('S23 new animal, no dam, no class: all classes grouped by species, none selected; picking Lamb makes species known', () => {
    open(null);
    expect(groups()).toEqual(['Beef Cattle', 'Sheep', 'Goat']);
    expect(optionValues()).toEqual(['cow', 'heifer', 'calf', 'ewe', 'lamb', 'doe']);
    expect(q('edit-animal-class-select').value).toBe('');
    fill(document, '[data-testid="edit-animal-class-select"]', 'lamb', 'change');
    expect(optionValues()).toEqual(['ewe', 'lamb']);
    expect(q('edit-animal-class-select').value).toBe('lamb');
  });
  it('S24 legacy off-species class with a dam, untouched: warning only, Save works; archived saved class kept', async () => {
    seed('animals', Animal, { id: 'leg', tagNum: 'LEG', sex: 'female', classId: 'lamb', damId: 'damCow', birthDate: '2026-03-01' });
    open('leg');
    expect(q('edit-animal-class-select').value).toBe('lamb');
    expect(optionText('lamb')).toBe('Lamb — other species');
    expect(q('edit-animal-class-species-msg').dataset.state).toBe('warning');
    fill(document, '#ae-sheet-panel input[type="text"]', 'LEG2');
    await save();
    expect(q('edit-animal-class-species-error')).toBeNull();
    expect(getById('animals', 'leg').classId).toBe('lamb');

    seed('animals', Animal, { id: 'arch', tagNum: 'ARCH', sex: 'female', classId: 'oldcalf' });
    open('arch');
    expect(q('edit-animal-class-select').value).toBe('oldcalf');
    expect(optionText('oldcalf')).toBe('Oldcalf — archived');
  });
  it('S25 "Show classes for all species" lists everything grouped; an off-species pick is still blocked', async () => {
    seed('animals', Animal, { id: 'kid1', tagNum: 'K1', sex: 'female', birthDate: '2026-03-01' });
    open('kid1');
    fill(document, '[data-testid="edit-animal-dam-select"]', 'damCow', 'change');
    q('edit-animal-class-show-all').click();
    expect(groups()).toEqual(['Beef Cattle', 'Sheep', 'Goat']);
    fill(document, '[data-testid="edit-animal-class-select"]', 'lamb', 'change');
    await save();
    expect(q('edit-animal-class-species-error')).not.toBeNull();
    expect(getById('animals', 'kid1').classId).toBeNull();
  });
  it('S26 composite lot: filtered by saved class species, no dam', () => {
    seed('animals', Animal, { id: 'lot', name: 'Lambs lot', sex: 'female', isBulk: true, bulkHeadCount: 4, classId: 'lamb' });
    open('lot');
    expect(optionValues()).toEqual(['ewe', 'lamb']);
    expect(q('edit-animal-class-species-msg').hidden).toBe(true);
  });
  it('S27 regression pin: the Dam select still lists every non-bulk female', () => {
    seed('animals', Animal, { id: 'kid1', tagNum: 'K1', sex: 'female' });
    open('kid1');
    expect([...q('edit-animal-dam-select').options].map(o => o.textContent)).toEqual(['— unknown —', 'COW1', 'EWE1', 'K1']);
  });
  it('S40 the new Sc1 and calving strings exist in en.json', () => {
    for (const key of ['classShowAllSpecies', 'classOtherSpeciesLabel', 'classArchivedLabel', 'classSpeciesMismatch', 'classSpeciesMismatchLegacy']) expect(en.animal[key]).toBeTruthy();
    for (const key of ['calvingNoNewbornClass', 'calvingGroupBanner', 'calvingGroupSeveral', 'calvingSire', 'calvingSireBull', 'calvingSireAi', 'calvingSireNone', 'calvingSireInactive', 'calvingSavedCount', 'calvingUntagged', 'calvingAddAnother', 'calvingDone']) expect(en.health[key]).toBeTruthy();
    expect(Object.keys(en.health.calvingNewborn).sort()).toEqual(['calf', 'kid', 'lamb', 'offspring']);
  });
});
