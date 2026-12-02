/**
 * @file #540 C — pure calving defaults (brief CALVING_OFFSPRING_DEFAULTS_2026-12-02.md @ 3e91c47).
 * Cl0/Pk0/Nk0 class lists (S5-S8, S10, S11), Gm0 (S12-S14), seed pin (S18), Sr0 sire default (S46-S50).
 * Synthetic ids only.
 */
import { describe, it, expect } from 'vitest';
import {
  newbornClassesFor, isAllowedNewbornClass, damGroupDefault, defaultSireForCalving, newbornNoun, newbornRolesForSpecies,
} from '../../src/features/health/calving-defaults.js';
import { ANIMAL_CLASSES_BY_SPECIES } from '../../src/features/onboarding/seed-data.js';

const cls = (id, species, role, extra = {}) => ({ id, name: id, species, role, archived: false, createdAt: '2026-01-01T00:00:00Z', ...extra });
const CLASSES = [
  cls('Cow', 'beef_cattle', 'cow'), cls('Calf', 'beef_cattle', 'calf'), cls('Heifer', 'beef_cattle', 'heifer'),
  cls('DairyCow', 'dairy_cattle', 'cow'), cls('DairyCalf', 'dairy_cattle', 'calf'),
  cls('Ewe', 'sheep', 'ewe'), cls('Lamb', 'sheep', 'lamb'),
  cls('Doe', 'goat', 'doe'), cls('Kid', 'goat', 'kid'),
];
const dam = (classId, extra = {}) => ({ id: 'dam1', classId, sex: 'female', ...extra });
const ids = list => list.map(c => c.id);

describe('Cl0 / Pk0 newborn class lists', () => {
  it('S5 beef cow: only beef calf classes, default Calf, no Lamb', () => {
    const r = newbornClassesFor(dam('Cow'), CLASSES);
    expect(ids(r.classes)).toEqual(['Calf']);
    expect(r.defaultId).toBe('Calf');
    expect(ids(r.classes)).not.toContain('Lamb');
  });
  it('S6 dairy cow: only dairy newborn classes, default the dairy calf', () => {
    const r = newbornClassesFor(dam('DairyCow'), CLASSES);
    expect(ids(r.classes)).toEqual(['DairyCalf']);
    expect(r.defaultId).toBe('DairyCalf');
  });
  it('S7 ewe → Lamb; doe with a Kid class → Kid', () => {
    expect(newbornClassesFor(dam('Ewe'), CLASSES)).toMatchObject({ defaultId: 'Lamb' });
    expect(ids(newbornClassesFor(dam('Ewe'), CLASSES).classes)).toEqual(['Lamb']);
    expect(ids(newbornClassesFor(dam('Doe'), CLASSES).classes)).toEqual(['Kid']);
    expect(newbornClassesFor(dam('Doe'), CLASSES).defaultId).toBe('Kid');
  });
  it('S8 doe without a Kid class: empty list, no default, species still known (Nk0 hint case)', () => {
    const r = newbornClassesFor(dam('Doe'), CLASSES.filter(c => c.id !== 'Kid'));
    expect(r).toMatchObject({ species: 'goat', speciesKnown: true, defaultId: null, classes: [] });
    expect(isAllowedNewbornClass(dam('Doe'), null, CLASSES)).toBe(true);
  });
  it('S10 two calf classes: both listed, default the older; archived not listed; legacy young listed but never default', () => {
    const list = [
      ...CLASSES,
      cls('BottleCalf', 'beef_cattle', 'calf', { createdAt: '2026-06-01T00:00:00Z' }),
      cls('OldCalf', 'beef_cattle', 'calf', { archived: true, createdAt: '2020-01-01T00:00:00Z' }),
      cls('Young', 'beef_cattle', 'young', { createdAt: '2019-01-01T00:00:00Z' }),
    ];
    const r = newbornClassesFor(dam('Cow'), list);
    expect(ids(r.classes)).toEqual(['Young', 'Calf', 'BottleCalf']);
    expect(r.defaultId).toBe('Calf');
  });
  it('S11 dam with no class: every non-archived newborn class of every species, no default', () => {
    const r = newbornClassesFor(dam(null), CLASSES);
    expect(ids(r.classes)).toEqual(['Calf', 'DairyCalf', 'Lamb', 'Kid']);
    expect(r).toMatchObject({ speciesKnown: false, defaultId: null });
  });
  it('R9 save check: an off-species or non-newborn class is not allowed', () => {
    expect(isAllowedNewbornClass(dam('Cow'), 'Lamb', CLASSES)).toBe(false);
    expect(isAllowedNewbornClass(dam('Cow'), 'Heifer', CLASSES)).toBe(false);
    expect(isAllowedNewbornClass(dam('Cow'), 'Calf', CLASSES)).toBe(true);
    expect(isAllowedNewbornClass(dam(null), 'Lamb', CLASSES)).toBe(true);
  });
  it('nouns and roles by species', () => {
    expect(['beef_cattle', 'dairy_cattle', 'sheep', 'goat', 'other', null].map(newbornNoun)).toEqual(['calf', 'calf', 'lamb', 'kid', 'offspring', 'offspring']);
    expect(newbornRolesForSpecies('other')).toEqual([]);
  });
});

describe('S18 seed pin', () => {
  it('ANIMAL_CLASSES_BY_SPECIES seeds exactly one newborn-role class for beef, dairy, sheep and goat, and the goat entry includes the Kid class onboarding seeds', () => {
    const newbornRoles = new Set(['calf', 'lamb', 'kid', 'young']);
    for (const [species, role] of [['beef_cattle', 'calf'], ['dairy_cattle', 'calf'], ['sheep', 'lamb'], ['goat', 'kid']]) {
      const rows = ANIMAL_CLASSES_BY_SPECIES[species].filter(c => newbornRoles.has(c.role));
      expect(rows.map(c => c.role)).toEqual([role]);
    }
    const goatKid = ANIMAL_CLASSES_BY_SPECIES.goat.find(c => c.role === 'kid');
    expect(goatKid).toMatchObject({ role: 'kid', name: 'Kid' });
  });
});

describe('Gm0 group default', () => {
  const groups = [{ id: 'g1', name: 'Herd' }, { id: 'g2', name: 'Other' }, { id: 'gA', name: 'Old', archivedAt: '2026-01-01' }];
  it('S12 one open membership → that group', () => {
    expect(damGroupDefault('dam1', [{ animalId: 'dam1', groupId: 'g1', dateLeft: null }, { animalId: 'dam1', groupId: 'g2', dateLeft: '2026-01-01' }], groups))
      .toEqual({ groupId: 'g1', reason: 'one' });
  });
  it('S13 no open membership, or an archived group → blank', () => {
    expect(damGroupDefault('dam1', [], groups)).toEqual({ groupId: null, reason: 'none' });
    expect(damGroupDefault('dam1', [{ animalId: 'dam1', groupId: 'gA', dateLeft: null }], groups)).toEqual({ groupId: null, reason: 'archived' });
  });
  it('S14 two open memberships → blank, several', () => {
    expect(damGroupDefault('dam1', [{ animalId: 'dam1', groupId: 'g1' }, { animalId: 'dam1', groupId: 'g2' }], groups)).toEqual({ groupId: null, reason: 'several' });
  });
});

describe('Sr0 default sire', () => {
  const cow = CLASSES[0];
  const D = '2026-11-26';
  const base = { dam: dam('Cow', { sireAnimalId: 'grandsire' }), damClass: cow, calvingDate: D, farmSettings: null };
  const bred = (id, bredAt, extra = {}) => ({ id, animalId: 'dam1', bredAt: `${bredAt}T10:00:00Z`, method: 'bull', ...extra });
  // conception = 2026-11-26 − 283 = 2026-02-16
  const iv = (bullId, exposureStart, exposureEnd, extra = {}) => ({ femaleId: 'dam1', bullId, exposureStart, exposureEnd, includeInView: true, ...extra });

  it('S46 the dam’s own sire, no breeding, no counted exposure: blank (never the grandsire)', () => {
    expect(defaultSireForCalving({ ...base })).toEqual({ sireAnimalId: null, sireAiBullId: null, source: null });
    expect(defaultSireForCalving({ ...base, intervals: [iv('grandsire', '2026-01-01', null)] }).sireAnimalId).toBeNull();
    expect(defaultSireForCalving({ ...base, breedingRecords: [bred('b1', '2026-02-16', { sireAnimalId: 'grandsire' })] }).sireAnimalId).toBeNull();
  });
  it('S47 the breeding record wins: latest after the previous calving and on or before this calving', () => {
    const calvingRecords = [{ damId: 'dam1', calvedAt: '2025-06-10T12:00:00Z' }];
    const breedingRecords = [
      bred('old', '2025-05-01', { sireAnimalId: 'bullOld' }), // on or before the previous calving: ignored
      bred('early', '2025-12-01', { sireAnimalId: 'bullEarly' }),
      bred('late', '2026-02-16', { sireAnimalId: 'bullB' }),
      bred('after', '2026-11-27', { sireAnimalId: 'bullFuture' }), // after this calving: ignored
    ];
    const intervals = [iv('bullX', '2026-01-01', null)];
    expect(defaultSireForCalving({ ...base, calvingRecords, breedingRecords, intervals }))
      .toEqual({ sireAnimalId: 'bullB', sireAiBullId: null, source: 'breeding' });
    expect(defaultSireForCalving({ ...base, calvingRecords, breedingRecords: breedingRecords.slice(0, 1), intervals }).sireAnimalId).toBe('bullX');
  });
  it('S48 an AI breeding gives the AI sire; a name-only record falls through to exposure', () => {
    expect(defaultSireForCalving({ ...base, breedingRecords: [bred('ai', '2026-02-16', { method: 'ai', sireAiBullId: 'aiC' })] }))
      .toEqual({ sireAnimalId: null, sireAiBullId: 'aiC', source: 'breeding' });
    const nameOnly = [bred('n', '2026-02-16', { sireName: 'Neighbour bull' })];
    expect(defaultSireForCalving({ ...base, breedingRecords: nameOnly, intervals: [iv('bullX', '2026-01-01', '2026-03-01')] }))
      .toEqual({ sireAnimalId: 'bullX', sireAiBullId: null, source: 'exposure' });
    expect(defaultSireForCalving({ ...base, breedingRecords: nameOnly }).sireAnimalId).toBeNull();
  });
  it('S49 a single exposed bull covering conception wins; two bulls, none, or only ambiguous rows leave it blank', () => {
    expect(defaultSireForCalving({ ...base, intervals: [iv('bullX', '2026-01-01', '2026-03-01'), iv('bullY', '2026-04-01', null)] }).sireAnimalId).toBe('bullX');
    expect(defaultSireForCalving({ ...base, intervals: [iv('bullX', '2026-01-01', null), iv('bullY', '2026-02-01', '2026-02-20')] }).sireAnimalId).toBeNull();
    expect(defaultSireForCalving({ ...base, intervals: [iv('bullX', '2026-03-01', null)] }).sireAnimalId).toBeNull();
    expect(defaultSireForCalving({ ...base, intervals: [iv('bullX', '2026-01-01', null, { includeInView: false })] }).sireAnimalId).toBeNull();
  });
  it('S50 Cy clip: exposure ended before fertileFrom does not count; no previous calving → no clip; other species → blank', () => {
    // previous calving 2025-12-20 → fertileFrom 2026-02-03 (cattle 45); conception 2026-02-16
    const calvingRecords = [{ damId: 'dam1', calvedAt: '2025-12-20' }];
    expect(defaultSireForCalving({ ...base, calvingRecords, intervals: [iv('bullX', '2025-10-01', '2026-02-01')] }).sireAnimalId).toBeNull();
    expect(defaultSireForCalving({ ...base, calvingRecords, intervals: [iv('bullX', '2025-10-01', '2026-02-20')] }).sireAnimalId).toBe('bullX');
    expect(defaultSireForCalving({ ...base, intervals: [iv('bullX', '2025-10-01', '2026-02-20')] }).sireAnimalId).toBe('bullX');
    expect(defaultSireForCalving({ ...base, damClass: cls('Llama', 'other', 'cow'), intervals: [iv('bullX', '2025-01-01', null)] }).sireAnimalId).toBeNull();
    expect(defaultSireForCalving({ ...base, damClass: null, intervals: [iv('bullX', '2025-01-01', null)] }).sireAnimalId).toBeNull();
  });
  it('a backdated calving between two records uses only the calving before it', () => {
    const calvingRecords = [{ damId: 'dam1', calvedAt: '2025-06-10' }, { damId: 'dam1', calvedAt: '2027-01-15' }];
    const breedingRecords = [bred('b', '2026-02-16', { sireAnimalId: 'bullB' })];
    expect(defaultSireForCalving({ ...base, calvingRecords, breedingRecords }).sireAnimalId).toBe('bullB');
  });
});
