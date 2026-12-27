/**
 * Schema 79 stays held. The Animals button stays hidden and Tools stays visible.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const USER = '00000000-0000-4000-8000-00000000aa01';
const session = vi.hoisted(() => ({
  user: { id: '00000000-0000-4000-8000-00000000aa01', email: 'owner@example.com' },
}));
vi.mock('../../src/features/auth/session.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getUser: () => session.user };
});

import { _reset, add, setSyncAdapter } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import {
  HELD_SCHEMA_VERSIONS,
  RELEASED_SCHEMA_VERSION,
  isTableReleased,
  isWeightRefreshRunsReleased,
} from '../../src/data/schema-release.js';
import { renderAnimalsScreen } from '../../src/features/animals/index.js';
import { renderToolsSection } from '../../src/features/settings/tools-section.js';
import * as RunEntity from '../../src/entities/weight-refresh-run.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as MembershipEntity from '../../src/entities/animal-group-membership.js';
import * as MemberEntity from '../../src/entities/operation-member.js';

const OP = '00000000-0000-4000-8000-00000000cc01';
const FARM = '00000000-0000-4000-8000-00000000cc02';
const GROUP = '00000000-0000-4000-8000-00000000cc11';
const COW = '00000000-0000-4000-8000-00000000cc31';
const WIN = '00000000-0000-4000-8000-0000000000c1';

const stubAdapter = () => ({
  push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
  delete: () => {}, isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {},
});

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  setLocale('en', enLocale);
  setSyncAdapter(stubAdapter());
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('weight refresh runs 079 held', () => {
  it('keeps the ceiling at 78, hides the Animals button, and still shows Tools', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(78);
    expect(HELD_SCHEMA_VERSIONS).toEqual([79]);
    expect(isWeightRefreshRunsReleased()).toBe(false);
    expect(isTableReleased('weight_refresh_runs')).toBe(false);
    expect(() => RunEntity.toSupabaseShape(RunEntity.create({
      operationId: OP,
      dateFrom: '2026-01-01',
      dateTo: '2026-06-01',
      filterSummary: {
        groupIds: [], groupNames: [], species: [], classIds: [], classNames: [],
        statuses: [], missingWeight: false, search: '', showArchived: false,
      },
      affectedWindows: [{ windowId: WIN, prevAvgWeightKg: 400, writtenAvgWeightKg: 500 }],
    }))).toThrow();

    add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
      OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
    add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
      FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
    add('groups', GroupEntity.create({ id: GROUP, operationId: OP, name: 'Herd' }),
      GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
    add('animals', AnimalEntity.create({ id: COW, operationId: OP, sex: 'female', tagNum: 'C1' }),
      AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalGroupMemberships', MembershipEntity.create({
      operationId: OP, animalId: COW, groupId: GROUP, dateJoined: '2026-01-01', reason: 'initial',
    }), MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
    add('operationMembers', MemberEntity.create({
      operationId: OP, userId: USER, displayName: 'Ada Owner', email: 'owner@example.com',
      role: 'owner', acceptedAt: '2026-01-01T00:00:00.000Z',
    }), MemberEntity.validate, MemberEntity.toSupabaseShape, 'operation_members');

    const container = document.createElement('div');
    document.body.appendChild(container);
    renderAnimalsScreen(container);
    container.querySelector(`[data-testid="group-tile-${GROUP}"]`).click();
    expect(container.querySelector('[data-testid="animals-refresh-past-weights-open"]')).toBeNull();
    expect(container.querySelector('#animals-refresh-past-weights-help')).toBeNull();
    container.querySelector('[data-testid="animals-batch-weights-open"]').click();
    const top = document.querySelector('[data-testid="animals-batch-weights-cancel-top"]');
    expect(top).toBeTruthy();
    expect(top.textContent).toBe('Cancel');
    const tools = document.createElement('div');
    tools.appendChild(renderToolsSection(OP));
    expect(tools.querySelector('[data-testid="tools-refresh-past-weights-row"]')).toBeTruthy();
    expect(tools.querySelector('[data-testid="tools-refresh-past-weights-open"]')).toBeTruthy();
  });
});
