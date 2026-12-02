/**
 * @file #540 C — calving sheet defaults (brief CALVING_OFFSPRING_DEFAULTS_2026-12-02.md @ 3e91c47).
 * S5, S8, S9, S12-S17, S19 (sheet), S28-S33 (Tw0 multiples), S46-S48, S51, S52 (Sr0 sire in the sheet). Synthetic ids only.
 */
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import '../../src/calcs/core.js';
import { resetForms, seed, fill, button, OP } from './manual-entry-helpers.js';
import { getAll, getById } from '../../src/data/store.js';
import * as Animal from '../../src/entities/animal.js';
import * as Class from '../../src/entities/animal-class.js';
import * as Group from '../../src/entities/group.js';
import * as Membership from '../../src/entities/animal-group-membership.js';
import * as Breeding from '../../src/entities/animal-breeding-record.js';
import * as AiBull from '../../src/entities/ai-bull.js';
import { openCalvingSheet } from '../../src/features/health/calving.js';
import { latestCalvingDate, dueBandForFemale } from '../../src/calcs/bull-exposure.js';

const q = (root, id) => root.querySelector(`[data-testid="${id}"]`);
const options = select => [...select.options].map(o => o.value);
let panel;

function seedClasses() {
  seed('animalClasses', Class, { id: 'cow', name: 'Cow', role: 'cow', species: 'beef_cattle', createdAt: '2026-01-01T00:00:00Z' });
  seed('animalClasses', Class, { id: 'heifer', name: 'Heifer', role: 'heifer', species: 'beef_cattle', createdAt: '2026-01-01T00:00:01Z' });
  seed('animalClasses', Class, { id: 'calf', name: 'Calf', role: 'calf', species: 'beef_cattle', createdAt: '2026-01-01T00:00:02Z' });
  seed('animalClasses', Class, { id: 'ewe', name: 'Ewe', role: 'ewe', species: 'sheep', createdAt: '2026-01-01T00:00:03Z' });
  seed('animalClasses', Class, { id: 'lamb', name: 'Lamb', role: 'lamb', species: 'sheep', createdAt: '2026-01-01T00:00:04Z' });
  seed('animalClasses', Class, { id: 'doe', name: 'Doe', role: 'doe', species: 'goat', createdAt: '2026-01-01T00:00:05Z' });
}
function seedDam(id, classId, extra = {}) {
  return seed('animals', Animal, { id, tagNum: id.toUpperCase(), sex: 'female', classId, confirmedBred: true, confirmedBredDate: '2026-02-16', ...extra });
}
function open(dam, opts) {
  openCalvingSheet(getById('animals', dam.id), OP, opts);
  panel = document.querySelector('#calving-sheet-panel');
  fill(panel, '[data-testid="calving-sheet-date"]', '2026-11-26', 'change');
  return panel;
}
const save = () => q(panel, 'calving-sheet-save').click();
const status = () => q(panel, 'calving-sheet-status').textContent;
const offspring = damId => getAll('animals').filter(a => a.damId === damId);
const records = damId => getAll('animalCalvingRecords').filter(r => r.damId === damId);

beforeEach(() => {
  resetForms();
  vi.spyOn(globalThis, 'confirm').mockReturnValue(false);
  seedClasses();
  seed('groups', Group, { id: 'herd', name: 'Herd' });
  seed('groups', Group, { id: 'pairs', name: 'Pairs' });
  seed('groups', Group, { id: 'oldgrp', name: 'Old', archivedAt: '2026-01-01T00:00:00Z' });
  seed('animals', Animal, { id: 'bullA', tagNum: 'BULL-A', sex: 'male', classId: 'cow' });
  seed('animals', Animal, { id: 'bullB', tagNum: 'BULL-B', sex: 'male', classId: 'cow' });
  seed('aiBulls', AiBull, { id: 'aiC', name: 'AI Sire C' });
});
afterEach(() => vi.restoreAllMocks());

describe('Cl0 / Pk0 / Nk0 class', () => {
  it('S5 beef cow: Calf preselected, no Lamb option', () => {
    open(seedDam('d1', 'cow'));
    const select = q(panel, 'calving-sheet-calf-class');
    expect(options(select)).toEqual(['', 'calf']);
    expect(select.value).toBe('calf');
    expect(q(panel, 'calving-sheet-class-hint')).toBeNull();
  });
  it('S8/S9 doe without a Kid class: only "—", the Classes hint, Save with classId null, no Kd1 button', () => {
    open(seedDam('d1', 'doe'));
    expect(options(q(panel, 'calving-sheet-calf-class'))).toEqual(['']);
    expect(q(panel, 'calving-sheet-class-hint').textContent).toContain('Animals → Classes');
    expect([...panel.querySelectorAll('button')].some(b => /standard kid class/i.test(b.textContent))).toBe(false);
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'K1');
    save();
    expect(status()).toBe('');
    expect(offspring('d1')[0]).toMatchObject({ tagNum: 'K1', classId: null });
  });
  it('S16 a manual class or group change is honoured and saved', () => {
    seed('animalClasses', Class, { id: 'bottle', name: 'Bottle calf', role: 'calf', species: 'beef_cattle', createdAt: '2026-06-01T00:00:00Z' });
    seed('animalGroupMemberships', Membership, { animalId: 'd1', groupId: 'herd', dateJoined: '2026-01-01' });
    open(seedDam('d1', 'cow'));
    expect(q(panel, 'calving-sheet-calf-class').value).toBe('calf');
    fill(panel, '[data-testid="calving-sheet-calf-class"]', 'bottle', 'change');
    fill(panel, '[data-testid="calving-sheet-calf-group"]', 'pairs', 'change');
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C1');
    save();
    const calf = offspring('d1')[0];
    expect(calf.classId).toBe('bottle');
    expect(getAll('animalGroupMemberships').find(m => m.animalId === calf.id)).toMatchObject({ groupId: 'pairs', reason: 'calving' });
  });
});

describe('Gm0 group', () => {
  it('S12 one open membership: preselected, banner names it, membership written with reason calving', () => {
    seed('animalGroupMemberships', Membership, { animalId: 'd1', groupId: 'herd', dateJoined: '2026-01-01' });
    open(seedDam('d1', 'cow'));
    expect(q(panel, 'calving-sheet-calf-group').value).toBe('herd');
    expect(q(panel, 'calving-sheet-group-banner').textContent).toContain('Herd');
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C1');
    save();
    const calf = offspring('d1')[0];
    expect(getAll('animalGroupMemberships').filter(m => m.animalId === calf.id)).toEqual([expect.objectContaining({ groupId: 'herd', reason: 'calving' })]);
  });
  it('S13 no open membership, or an archived group: "No group", nothing written', () => {
    open(seedDam('d1', 'cow'));
    expect(q(panel, 'calving-sheet-calf-group').value).toBe('');
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C1');
    save();
    expect(getAll('animalGroupMemberships').filter(m => m.animalId === offspring('d1')[0].id)).toHaveLength(0);
    seed('animalGroupMemberships', Membership, { animalId: 'd2', groupId: 'oldgrp', dateJoined: '2026-01-01' });
    open(seedDam('d2', 'cow'));
    expect(q(panel, 'calving-sheet-calf-group').value).toBe('');
  });
  it('S14 two open memberships: "No group" plus the several-groups hint', () => {
    seed('animalGroupMemberships', Membership, { animalId: 'd1', groupId: 'herd', dateJoined: '2026-01-01' });
    seed('animalGroupMemberships', Membership, { animalId: 'd1', groupId: 'pairs', dateJoined: '2026-01-01' });
    open(seedDam('d1', 'cow'));
    expect(q(panel, 'calving-sheet-calf-group').value).toBe('');
    expect(q(panel, 'calving-sheet-group-hint').textContent).toBe('Dam is in several groups, pick one');
  });
  it('S15 stillbirth with defaults on: no membership; calving row and bred clear still happen', () => {
    seed('animalGroupMemberships', Membership, { animalId: 'd1', groupId: 'herd', dateJoined: '2026-01-01' });
    open(seedDam('d1', 'cow'));
    q(panel, 'calving-sheet-stillbirth').checked = true;
    q(panel, 'calving-sheet-stillbirth').dispatchEvent(new Event('change'));
    expect(q(panel, 'calving-sheet-group-banner').hidden).toBe(true);
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'SB');
    save();
    expect(getAll('animalGroupMemberships').filter(m => m.animalId === offspring('d1')[0].id)).toHaveLength(0);
    expect(records('d1')).toHaveLength(1);
    expect(getById('animals', 'd1')).toMatchObject({ confirmedBred: false, confirmedBredDate: null });
  });
  it('S19 calving clears both bred fields and copies nothing into the note', () => {
    open(seedDam('d1', 'cow'));
    save();
    expect(getById('animals', 'd1')).toMatchObject({ confirmedBred: false, confirmedBredDate: null });
    expect(records('d1')[0].notes).toBeNull();
  });
});

const fakeReview = () => { const r = { bind: b => { r.binding = b; }, requestConfirmation: s => s() }; return r; };

describe('R9 assistant review', () => {
  it('S17 Lamb on a cow is rejected and nothing written; a valid class and group save; no spoken class saves the defaults', () => {
    seed('animalGroupMemberships', Membership, { animalId: 'd1', groupId: 'herd', dateJoined: '2026-01-01' });
    const dam = seedDam('d1', 'cow');
    let review = fakeReview();
    open(dam, { review });
    review.binding.fields.calfTag.set('C1');
    review.binding.fields.calfClassId.set('lamb');
    expect(review.binding.fields.calfClassId.get()).toBe('lamb');
    save();
    expect(status()).toBe('Choose an existing record.');
    expect(offspring('d1')).toHaveLength(0);
    expect(records('d1')).toHaveLength(0);

    review = fakeReview();
    open(dam, { review });
    review.binding.fields.calfTag.set('C2');
    review.binding.fields.calfClassId.set('calf');
    review.binding.fields.calfGroupId.set('pairs');
    save();
    expect(offspring('d1')[0]).toMatchObject({ tagNum: 'C2', classId: 'calf' });
    expect(getAll('animalGroupMemberships').find(m => m.animalId === offspring('d1')[0].id).groupId).toBe('pairs');

    const dam2 = seedDam('d3', 'cow');
    seed('animalGroupMemberships', Membership, { animalId: 'd3', groupId: 'herd', dateJoined: '2026-01-01' });
    review = fakeReview();
    open(dam2, { review });
    review.binding.fields.calfTag.set('C3');
    save();
    const calf = offspring('d3')[0];
    expect(calf.classId).toBe('calf');
    expect(getAll('animalGroupMemberships').find(m => m.animalId === calf.id).groupId).toBe('herd');
  });
  it('S32 review mode shows no "Add another"', () => {
    const review = fakeReview();
    open(seedDam('d1', 'cow'), { review });
    review.binding.fields.calfTag.set('C1');
    save();
    expect(q(panel, 'calving-sheet-add-another')).toBeNull();
    expect(offspring('d1')).toHaveLength(1);
  });
  it('S52 assistant: a spoken sire overrides the default; an unknown id is rejected and nothing written', () => {
    seed('animalBreedingRecords', Breeding, { animalId: 'd1', bredAt: '2026-02-16T10:00:00Z', method: 'bull', sireAnimalId: 'bullA' });
    const dam = seedDam('d1', 'cow');
    let review = fakeReview();
    open(dam, { review });
    expect(review.binding.fields.sireAnimalId.get()).toBe('bullA');
    review.binding.fields.sireAnimalId.set('ghost');
    review.binding.fields.calfTag.set('C1');
    save();
    expect(status()).toBe('Choose an existing record.');
    expect(offspring('d1')).toHaveLength(0);
    review = fakeReview();
    open(dam, { review });
    review.binding.fields.sireAiBullId.set('aiC');
    review.binding.fields.calfTag.set('C2');
    save();
    expect(offspring('d1')[0]).toMatchObject({ sireAnimalId: null, sireAiBullId: 'aiC' });
    expect(records('d1')[0]).toMatchObject({ sireAnimalId: null, sireAiBullId: 'aiC' });
  });
});

describe('Tw0 multiples', () => {
  it('S28 twins on a ewe: two rows, same dam/date, distinct calves; Add another lamb; persist vs clear', () => {
    seed('animalClasses', Class, { id: 'ram', name: 'Ram', role: 'ram', species: 'sheep' });
    seed('animals', Animal, { id: 'ramA', tagNum: 'RAM-A', sex: 'male', classId: 'ram' });
    seed('animalGroupMemberships', Membership, { animalId: 'e1', groupId: 'herd', dateJoined: '2026-01-01' });
    open(seedDam('e1', 'ewe'));
    fill(panel, '[data-testid="calving-sheet-sire-bull"]', 'ramA', 'change');
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'L1');
    fill(panel, '[data-testid="calving-sheet-calf-weight"]', '4');
    fill(panel, '[data-testid="calving-sheet-notes"]', 'first');
    save();
    expect(q(panel, 'calving-sheet-saved-count').textContent).toBe('Saved L1. 1 recorded.');
    const add = q(panel, 'calving-sheet-add-another');
    expect(add.textContent).toBe('Add another lamb');
    add.click();
    expect(q(panel, 'calving-sheet-calf-tag').value).toBe('');
    expect(q(panel, 'calving-sheet-calf-weight').value).toBe('');
    expect(q(panel, 'calving-sheet-notes').value).toBe('');
    expect(q(panel, 'calving-sheet-stillbirth').checked).toBe(false);
    expect(q(panel, 'calving-sheet-date').value).toBe('2026-11-26');
    expect(q(panel, 'calving-sheet-calf-class').value).toBe('lamb');
    expect(q(panel, 'calving-sheet-calf-group').value).toBe('herd');
    expect(q(panel, 'calving-sheet-sire-bull').value).toBe('ramA');
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'L2');
    save();
    const rows = records('e1');
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map(r => r.calvedAt)).size).toBe(1);
    expect(new Set(rows.map(r => r.calfId)).size).toBe(2);
    expect(offspring('e1').map(a => a.classId)).toEqual(['lamb', 'lamb']);
    expect(rows.every(r => r.sireAnimalId === 'ramA')).toBe(true);
    expect(offspring('e1').every(a => a.sireAnimalId === 'ramA')).toBe(true);
  });
  it('S29 triplets on a doe: "3 recorded", Add another kid, a fourth works', () => {
    open(seedDam('g1', 'doe'));
    for (let i = 1; i <= 4; i++) {
      fill(panel, '[data-testid="calving-sheet-calf-tag"]', `K${i}`);
      save();
      if (i === 3) {
        expect(q(panel, 'calving-sheet-saved-count').textContent).toBe('Saved K3. 3 recorded.');
        expect(q(panel, 'calving-sheet-add-another').textContent).toBe('Add another kid');
      }
      if (i < 4) q(panel, 'calving-sheet-add-another').click();
    }
    expect(records('g1')).toHaveLength(4);
    expect(offspring('g1')).toHaveLength(4);
  });
  it('S30 each save is a distinct durable write; a second Save without Add another is deduped; Cancel keeps the first', () => {
    open(seedDam('d1', 'cow'));
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C1');
    save(); save();
    expect(records('d1')).toHaveLength(1);
    q(panel, 'calving-sheet-add-another').click();
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C2');
    save();
    expect(records('d1')).toHaveLength(2);
    q(panel, 'calving-sheet-add-another').click();
    button(panel, 'Cancel').click();
    expect(records('d1')).toHaveLength(2);
    expect(offspring('d1').map(a => a.tagNum).sort()).toEqual(['C1', 'C2']);
  });
  it('S31 heifer dam: the class prompt appears at most once; bred fields stay clear', () => {
    open(seedDam('h1', 'heifer'));
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C1');
    save();
    q(panel, 'calving-sheet-add-another').click();
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C2');
    save();
    expect(globalThis.confirm).toHaveBeenCalledTimes(1);
    expect(getById('animals', 'h1')).toMatchObject({ confirmedBred: false, confirmedBredDate: null, classId: 'heifer' });
  });
  it('S33 after twins latestCalvingDate is the shared date', () => {
    open(seedDam('d1', 'cow'));
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C1'); save();
    q(panel, 'calving-sheet-add-another').click();
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C2'); save();
    const all = getAll('animalCalvingRecords');
    expect(all).toHaveLength(2);
    expect(latestCalvingDate(all, 'd1')).toBe('2026-11-26');
    const band = rows => dueBandForFemale({ animal: getById('animals', 'd1'), animalClass: getById('animalClasses', 'cow'), intervals: [], breedingRecords: [], calvingRecords: rows, farmSettings: null, asOfDate: '2026-12-01' });
    expect(band(all)).toEqual(band(all.slice(0, 1)));
  });
});

describe('Sr0 sire in the sheet', () => {
  it('S46 the dam’s own sire is never copied: calf and record sire stay null', () => {
    open(seedDam('d1', 'cow', { sireAnimalId: 'bullA' }));
    expect(q(panel, 'calving-sheet-sire-bull').value).toBe('');
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C1');
    save();
    expect(offspring('d1')[0]).toMatchObject({ sireAnimalId: null, sireAiBullId: null });
    expect(records('d1')[0]).toMatchObject({ sireAnimalId: null, sireAiBullId: null });
  });
  it('S47 breeding record bull B fills both rows', () => {
    seed('animalBreedingRecords', Breeding, { animalId: 'd1', bredAt: '2025-12-01T10:00:00Z', method: 'bull', sireAnimalId: 'bullA' });
    seed('animalBreedingRecords', Breeding, { animalId: 'd1', bredAt: '2026-02-16T10:00:00Z', method: 'bull', sireAnimalId: 'bullB' });
    open(seedDam('d1', 'cow'));
    expect(q(panel, 'calving-sheet-sire-bull').value).toBe('bullB');
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C1');
    save();
    expect(offspring('d1')[0]).toMatchObject({ sireAnimalId: 'bullB', sireAiBullId: null });
    expect(records('d1')[0]).toMatchObject({ sireAnimalId: 'bullB', sireAiBullId: null });
  });
  it('S48 AI breeding fills the AI sire on both rows; stillbirth with no calf still writes sire (S52)', () => {
    seed('animalBreedingRecords', Breeding, { animalId: 'd1', bredAt: '2026-02-16T10:00:00Z', method: 'ai', sireAiBullId: 'aiC' });
    open(seedDam('d1', 'cow'));
    expect(q(panel, 'calving-sheet-sire-ai').value).toBe('aiC');
    expect(q(panel, 'calving-sheet-sire-ai').hidden).toBe(false);
    q(panel, 'calving-sheet-stillbirth').checked = true;
    save();
    expect(offspring('d1')).toHaveLength(0);
    expect(records('d1')[0]).toMatchObject({ calfId: null, sireAnimalId: null, sireAiBullId: 'aiC' });
  });
  it('S51 the picker is pre-filled; a clear is saved; a date change recomputes only until edited', () => {
    seed('animalBreedingRecords', Breeding, { animalId: 'd1', bredAt: '2026-02-16T10:00:00Z', method: 'bull', sireAnimalId: 'bullB' });
    open(seedDam('d1', 'cow'));
    expect(q(panel, 'calving-sheet-sire-bull').value).toBe('bullB');
    fill(panel, '[data-testid="calving-sheet-date"]', '2026-01-10', 'change'); // before the breeding: default recomputes to blank
    expect(q(panel, 'calving-sheet-sire-bull').value).toBe('');
    fill(panel, '[data-testid="calving-sheet-date"]', '2026-11-26', 'change');
    expect(q(panel, 'calving-sheet-sire-bull').value).toBe('bullB');
    fill(panel, '[data-testid="calving-sheet-sire-bull"]', 'bullA', 'change');
    fill(panel, '[data-testid="calving-sheet-date"]', '2026-11-27', 'change');
    expect(q(panel, 'calving-sheet-sire-bull').value).toBe('bullA');
    fill(panel, '[data-testid="calving-sheet-sire-bull"]', '', 'change');
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C1');
    save();
    expect(records('d1')[0]).toMatchObject({ sireAnimalId: null, sireAiBullId: null });
  });

  it('an Sr0 default to an inactive bull is visible and selected; Save writes that id on both rows', () => {
    seed('animals', Animal, { id: 'bullX', tagNum: 'BULL-X', sex: 'male', classId: 'cow', active: false, cullDate: '2026-10-01' });
    seed('animalBreedingRecords', Breeding, { animalId: 'd1', bredAt: '2026-02-16T10:00:00Z', method: 'bull', sireAnimalId: 'bullX' });
    open(seedDam('d1', 'cow'));
    const select = q(panel, 'calving-sheet-sire-bull');
    expect(select.value).toBe('bullX');
    const opt = [...select.options].find(o => o.value === 'bullX');
    expect(opt).toBeTruthy();
    expect(opt.textContent).toBe('BULL-X (inactive)');
    fill(panel, '[data-testid="calving-sheet-calf-tag"]', 'C1');
    save();
    expect(offspring('d1')[0]).toMatchObject({ sireAnimalId: 'bullX', sireAiBullId: null });
    expect(records('d1')[0]).toMatchObject({ sireAnimalId: 'bullX', sireAiBullId: null });
  });
});
