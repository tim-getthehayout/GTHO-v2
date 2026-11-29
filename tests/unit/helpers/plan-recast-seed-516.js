/** Shared seed for the #516 Recast tests: 10 cows × 500 kg × 2.5% DMI = 125 kg DM/day, metric. */
import { mergeRemote } from '../../../src/data/store.js';
import { setUnitSystem } from '../../../src/utils/preferences.js';
import * as Plan from '../../../src/entities/stored-feed-plan.js';
import * as PlanRow from '../../../src/entities/stored-feed-plan-row.js';

export const OP = '00000000-0000-4000-8000-0000000516a1';
export const FARM = '00000000-0000-4000-8000-0000000516a2';
export const PLAN = '00000000-0000-4000-8000-0000000516b1';
export const TODAY = '2027-01-10';
export const PERIOD = { periodStart: '2026-10-01', periodEnd: '2027-03-31' };
const LOC = '00000000-0000-4000-8000-0000000516a3';
const GRP = '00000000-0000-4000-8000-0000000516a4';
const CLS = '00000000-0000-4000-8000-0000000516c1';
const FT = '00000000-0000-4000-8000-0000000516f1';

/** `lines`: PlanRow.create inputs (without operationId/planId); `leftOn`: cows that left the herd on that date (past). */
export function seedRecast({ lines = [], unit = 'metric', herd = 10, leftOn = null, leaving = 0 } = {}) {
  mergeRemote('operations', [{ id: OP, name: 'Op', unitSystem: unit }]);
  setUnitSystem(unit);
  mergeRemote('farms', [{ id: FARM, operationId: OP, name: 'Home' }]);
  mergeRemote('farmSettings', [{
    id: 'fs1', farmId: FARM, operationId: OP, seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 3, seasonEndDay: 31,
  }]);
  mergeRemote('userPreferences', [{ id: 'p1', userId: 'user', activeFarmId: FARM }]);
  mergeRemote('locations', [{ id: LOC, operationId: OP, farmId: FARM, name: 'Paddock', type: 'land', areaHectares: 4 }]);
  mergeRemote('groups', [{ id: GRP, operationId: OP, name: 'Herd', color: '#000' }]);
  mergeRemote('feedTypes', [{ id: FT, operationId: OP, name: 'Hay', category: 'forage', unit: 'bale', dmPct: 80 }]);
  mergeRemote('animalClasses', [{ id: CLS, operationId: OP, name: 'Cows', species: 'beef_cattle', role: 'cow', dmiPct: 2.5, defaultWeightKg: 500 }]);
  const animals = []; const memberships = []; const weights = [];
  for (let i = 0; i < herd; i += 1) {
    const id = `cow-${i}`;
    animals.push({ id, operationId: OP, classId: CLS, sex: 'female', active: true, cullDate: null });
    memberships.push({
      id: `m-${id}`, operationId: OP, groupId: GRP, animalId: id, dateJoined: '2026-09-01',
      dateLeft: leftOn && i < leaving ? leftOn : null,
    });
    weights.push({ id: `w-${id}`, operationId: OP, animalId: id, weightKg: 500, recordedAt: '2026-09-01T12:00:00.000Z', source: 'manual' });
  }
  mergeRemote('animals', animals);
  mergeRemote('animalGroupMemberships', memberships);
  mergeRemote('animalWeightRecords', weights);
  mergeRemote('events', [{ id: 'ev-season', operationId: OP, farmId: FARM, dateIn: '2026-09-01', dateOut: null }]);
  mergeRemote('eventPaddockWindows', [{ id: 'pw-season', operationId: OP, eventId: 'ev-season', locationId: LOC, dateOpened: '2026-09-01', dateClosed: null, areaPct: 100 }]);
  mergeRemote('eventGroupWindows', [{ id: 'gw-season', operationId: OP, eventId: 'ev-season', groupId: GRP, dateJoined: '2026-09-01', dateLeft: null, headCount: 0, avgWeightKg: 0 }]);
  mergeRemote('batches', [{
    id: 'b1', operationId: OP, feedTypeId: FT, name: 'Hay b1', quantity: 100, remaining: 100, unit: 'bale',
    weightPerUnitKg: 500, dmPct: 80, costPerUnit: 40, purchaseDate: null, archived: false,
  }]);
  mergeRemote('batchAdjustments', [{
    id: 'adj1', batchId: 'b1', operationId: OP, previousQty: 0, newQty: 0, delta: 0, reason: 'reconcile', adjustmentDate: '2027-01-05',
  }]);
  if (lines.length) {
    mergeRemote('storedFeedPlans', [Plan.create({ id: PLAN, operationId: OP, farmId: FARM, ...PERIOD })]);
    mergeRemote('storedFeedPlanRows', lines.map((l, i) => PlanRow.create({ id: `r${i}`, operationId: OP, planId: PLAN, ...l })));
  }
}
