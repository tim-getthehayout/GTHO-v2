/**
 * #545 — Reports > Breeding status > "Calving due in 30 days" counts dams, not breeding records, from the
 * same per-animal due row as Animals (`dueBandForFemale`, Cy + Eb from #540). Synthetic ids only.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { _reset, mergeRemote, setSyncAdapter } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import * as dates from '../../src/utils/date-utils.js';
import { damsDueWithin, deriveBullExposureIntervals } from '../../src/calcs/bull-exposure.js';
import { renderReportsScreen } from '../../src/features/reports/index.js';
import { setReportsTab } from '../../src/features/reports/report-tab-state.js';

const OP = 'op-545';
const TODAY = '2026-12-02';
const cow = { id: 'cls-cow', operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow' };
const bullCls = { id: 'cls-bull', operationId: OP, name: 'Bull', species: 'beef_cattle', role: 'bull' };
const classes = [cow, bullCls];
const dam = (id, extra = {}) => ({ id, operationId: OP, classId: cow.id, sex: 'female', active: true, cullDate: null, confirmedBred: false, ...extra });
const rec = (id, animalId, bredAt, expectedCalving, extra = {}) => ({ id, operationId: OP, animalId, bredAt, expectedCalving, method: 'bull', ...extra });

const count = ({ animals, breedingRecords = [], calvingRecords = [], intervals = [], asOfDate = TODAY }) => damsDueWithin({
  animals, animalClasses: classes, intervals, breedingRecords, calvingRecords, farmSettings: null, asOfDate, days: 30,
}).length;

describe('#545 damsDueWithin', () => {
  it('cow 69 shape: calved 2026-11-26 with an old record expecting 2026-12-10 gives 0', () => {
    expect(count({
      animals: [dam('d69')],
      breedingRecords: [rec('b1', 'd69', '2026-03-02', '2026-12-10')],
      calvingRecords: [{ id: 'c1', damId: 'd69', calvedAt: '2026-11-26' }],
    })).toBe(0);
  });

  it('a record bred on or after fertileFrom with an expected calving inside 30 days gives 1', () => {
    // calved 2025-12-01 → fertileFrom 2026-01-15; bred 2026-02-26 → expected 2026-12-06
    expect(count({
      animals: [dam('d1')],
      breedingRecords: [rec('b1', 'd1', '2026-02-26', '2026-12-06')],
      calvingRecords: [{ id: 'c1', damId: 'd1', calvedAt: '2025-12-01' }],
    })).toBe(1);
  });

  it('a dam with two records counts once', () => {
    expect(count({
      animals: [dam('d1')],
      breedingRecords: [rec('b1', 'd1', '2026-02-20', '2026-11-30'), rec('b2', 'd1', '2026-02-26', '2026-12-06')],
    })).toBe(1);
  });

  it('a culled or inactive dam gives 0', () => {
    const breedingRecords = [rec('b1', 'd1', '2026-02-26', '2026-12-06'), rec('b2', 'd2', '2026-02-26', '2026-12-06')];
    expect(count({ animals: [dam('d1', { cullDate: '2026-11-01' }), dam('d2', { active: false })], breedingRecords })).toBe(0);
  });

  it('exposure only: a shown band overlapping the window gives 1; one starting in 45 days gives 0', () => {
    const overlap = [{ femaleId: 'd1', bullId: 'bull', exposureStart: '2026-03-01', exposureEnd: '2026-05-01', includeInView: true }];
    expect(count({ animals: [dam('d1')], intervals: overlap })).toBe(1); // 2026-12-09 – 2027-02-07
    const later = [{ femaleId: 'd1', bullId: 'bull', exposureStart: '2026-04-28', exposureEnd: '2026-06-01', includeInView: true }];
    expect(count({ animals: [dam('d1')], intervals: later })).toBe(0); // band starts 2027-01-16
  });

  it('a dam with no calving record and a record due in 20 days gives 1 (unchanged)', () => {
    expect(count({ animals: [dam('d1')], breedingRecords: [rec('b1', 'd1', '2026-03-08', '2026-12-22')] })).toBe(1);
  });

  it('expected calving wins over the band: outside the window is 0 even if the band overlaps; today and +30 are inside', () => {
    const overlap = [{ femaleId: 'd1', bullId: 'bull', exposureStart: '2026-03-01', exposureEnd: '2026-05-01', includeInView: true }];
    expect(count({ animals: [dam('d1')], intervals: overlap, breedingRecords: [rec('b1', 'd1', '2026-04-01', '2027-01-09')] })).toBe(0);
    expect(count({ animals: [dam('d1')], breedingRecords: [rec('b1', 'd1', '2026-02-22', TODAY)] })).toBe(1);
    expect(count({ animals: [dam('d1')], breedingRecords: [rec('b1', 'd1', '2026-03-18', '2027-01-01')] })).toBe(1);
    expect(count({ animals: [dam('d1')], breedingRecords: [rec('b1', 'd1', '2026-02-20', '2026-12-01')] })).toBe(0);
  });

  it('males and non-breeding species are never counted', () => {
    const llama = { id: 'cls-llama', operationId: OP, name: 'Llama', species: 'other', role: 'cow' };
    const ids = damsDueWithin({
      animals: [dam('m1', { sex: 'male' }), dam('o1', { classId: llama.id })],
      animalClasses: [...classes, llama],
      breedingRecords: [rec('b1', 'm1', '2026-03-08', '2026-12-22'), rec('b2', 'o1', '2026-03-08', '2026-12-22')],
      asOfDate: TODAY,
    });
    expect(ids).toEqual([]);
  });
});

describe('#545 Reports card', () => {
  beforeEach(() => {
    setLocale('en', en);
    _reset();
    setSyncAdapter(null);
    document.body.replaceChildren();
    vi.spyOn(dates, 'getLocalTodayStr').mockReturnValue(TODAY);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('counts dams once with Cy/Eb; Confirmed and Pending still count records; label and test id unchanged', () => {
    mergeRemote('operations', [{ id: OP, name: 'Op', unitSystem: 'metric' }]);
    mergeRemote('animalClasses', classes);
    mergeRemote('animals', [
      dam('d69'), dam('d2'), dam('dcull', { cullDate: '2026-10-01' }), dam('dexp'),
      { id: 'bull1', operationId: OP, classId: bullCls.id, sex: 'male', active: true },
    ]);
    mergeRemote('animalGroupMemberships', [
      { id: 'm1', operationId: OP, animalId: 'dexp', groupId: 'g1', dateJoined: '2026-03-01', dateLeft: null },
      { id: 'm2', operationId: OP, animalId: 'bull1', groupId: 'g1', dateJoined: '2026-03-01', dateLeft: '2026-05-01' },
    ]);
    mergeRemote('animalCalvingRecords', [{ id: 'c69', operationId: OP, damId: 'd69', calvedAt: '2026-11-26' }]);
    mergeRemote('animalBreedingRecords', [
      rec('b69', 'd69', '2026-03-02', '2026-12-10', { confirmedDate: '2026-04-20' }),
      rec('b2a', 'd2', '2026-02-26', '2026-12-06'),
      rec('b2b', 'd2', '2026-02-27', '2026-12-07'),
      rec('bc', 'dcull', '2026-02-26', '2026-12-06'),
    ]);
    const ivs = deriveBullExposureIntervals({
      animals: [dam('dexp'), { id: 'bull1', classId: bullCls.id, sex: 'male', active: true }],
      animalClasses: classes,
      memberships: [
        { id: 'm1', animalId: 'dexp', groupId: 'g1', dateJoined: '2026-03-01', dateLeft: null },
        { id: 'm2', animalId: 'bull1', groupId: 'g1', dateJoined: '2026-03-01', dateLeft: '2026-05-01' },
      ],
      eventGroupWindows: [],
    });
    expect(ivs.some(r => r.femaleId === 'dexp' && r.includeInView)).toBe(true);
    setReportsTab('animals');
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderReportsScreen(root);
    const value = (id, label) => root.querySelector(`[data-testid="${id}"]`).textContent.replace(label, '').trim();
    expect(root.querySelector('[data-testid="reports-calving-due"]').textContent).toContain(en.reports.calvingDue30d);
    expect(value('reports-calving-due', en.reports.calvingDue30d)).toBe('2'); // d2 once + dexp; not d69, not the culled dam
    expect(value('reports-breeding-confirmed', en.reports.breedingConfirmed)).toBe('1');
    expect(value('reports-breeding-pending', en.reports.breedingPending)).toBe('3');
  });

  it('an exposure-only farm with 0 breeding records still shows the due card as 1; Confirmed and Pending stay in the empty state', () => {
    mergeRemote('operations', [{ id: OP, name: 'Op', unitSystem: 'metric' }]);
    mergeRemote('animalClasses', classes);
    mergeRemote('animals', [
      dam('dexp'),
      { id: 'bull1', operationId: OP, classId: bullCls.id, sex: 'male', active: true },
    ]);
    mergeRemote('animalGroupMemberships', [
      { id: 'm1', operationId: OP, animalId: 'dexp', groupId: 'g1', dateJoined: '2026-03-01', dateLeft: null },
      { id: 'm2', operationId: OP, animalId: 'bull1', groupId: 'g1', dateJoined: '2026-03-01', dateLeft: '2026-05-01' },
    ]);
    setReportsTab('animals');
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderReportsScreen(root);
    const value = (id, label) => root.querySelector(`[data-testid="${id}"]`).textContent.replace(label, '').trim();
    expect(root.querySelector('[data-testid="reports-breeding-confirmed"]')).toBeNull();
    expect(root.querySelector('[data-testid="reports-breeding-pending"]')).toBeNull();
    expect(root.textContent).toContain(en.reports.noBreedingData);
    expect(value('reports-calving-due', en.reports.calvingDue30d)).toBe('1');
  });

  it('with no breeding records and no qualifying dams the due card shows 0', () => {
    mergeRemote('operations', [{ id: OP, name: 'Op', unitSystem: 'metric' }]);
    mergeRemote('animalClasses', classes);
    mergeRemote('animals', [dam('d1')]);
    setReportsTab('animals');
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderReportsScreen(root);
    const value = (id, label) => root.querySelector(`[data-testid="${id}"]`).textContent.replace(label, '').trim();
    expect(root.querySelector('[data-testid="reports-breeding-confirmed"]')).toBeNull();
    expect(value('reports-calving-due', en.reports.calvingDue30d)).toBe('0');
  });
});
