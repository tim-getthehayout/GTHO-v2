/**
 * Animals Refresh past weights, released-mode UI.
 * The dialog uses the real released gate (ceiling 79, nothing held).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { readMainCssSource } from '../../helpers/main-css-source.js';

const USER = '00000000-0000-4000-8000-00000000aa01';
const session = vi.hoisted(() => ({
  user: { id: '00000000-0000-4000-8000-00000000aa01', email: 'owner@example.com' },
}));
vi.mock('../../../src/features/auth/session.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getUser: () => session.user };
});
const roleBox = vi.hoisted(() => ({ role: null }));
vi.mock('../../../src/features/settings/member-management.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getCurrentUserRole: async () => roleBox.role };
});
import * as Store from '../../../src/data/store.js';
import { setLocale, t } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import { renderAnimalsScreen } from '../../../src/features/animals/index.js';
import { renderToolsSection } from '../../../src/features/settings/tools-section.js';
import { resetAnimalsPastRefreshSheet } from '../../../src/features/animals/refresh-past-weights-sheet.js';
import { defaultClosedWindowRange } from '../../../src/calcs/past-event-weight-refresh.js';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as GroupEntity from '../../../src/entities/group.js';
import * as AnimalClassEntity from '../../../src/entities/animal-class.js';
import * as AnimalEntity from '../../../src/entities/animal.js';
import * as MembershipEntity from '../../../src/entities/animal-group-membership.js';
import * as WeightEntity from '../../../src/entities/animal-weight-record.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as GroupWindowEntity from '../../../src/entities/event-group-window.js';
import * as MemberEntity from '../../../src/entities/operation-member.js';

const OP = '00000000-0000-4000-8000-00000000bb01';
const FARM = '00000000-0000-4000-8000-00000000bb02';
const GROUP = '00000000-0000-4000-8000-00000000bb11';
const COW_CLASS = '00000000-0000-4000-8000-00000000bb21';
const CALF_CLASS = '00000000-0000-4000-8000-00000000bb22';
const COW = '00000000-0000-4000-8000-00000000bb31';
const CALF = '00000000-0000-4000-8000-00000000bb32';
const SOLD = '00000000-0000-4000-8000-00000000bb33';
const EVENT = '00000000-0000-4000-8000-00000000bb81';
const WIN = '00000000-0000-4000-8000-00000000bb91';
const WIN_B = '00000000-0000-4000-8000-00000000bb92';
const NEXT = '00000000-0000-4000-8000-00000000bb93';

const stubAdapter = () => ({
  push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
  delete: () => {}, isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {},
});

function addRow(type, record, mod, table) {
  Store.add(type, record, mod.validate, mod.toSupabaseShape, table);
}

function seedMember(role = 'owner') {
  addRow('operationMembers', MemberEntity.create({
    operationId: OP, userId: USER, displayName: 'Ada Owner', email: 'owner@example.com',
    role, acceptedAt: '2026-01-01T00:00:00.000Z',
  }), MemberEntity, 'operation_members');
}

function seedBase() {
  addRow('operations', OperationEntity.create({
    id: OP, name: 'Op', unitSystem: 'metric', timezone: 'UTC',
  }), OperationEntity, 'operations');
  addRow('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }), FarmEntity, 'farms');
  addRow('groups', GroupEntity.create({ id: GROUP, operationId: OP, name: 'North Herd' }), GroupEntity, 'groups');
  addRow('animalClasses', AnimalClassEntity.create({
    id: COW_CLASS, operationId: OP, name: 'Cows', species: 'beef_cattle', role: 'cow', defaultWeightKg: 500,
  }), AnimalClassEntity, 'animal_classes');
  addRow('animalClasses', AnimalClassEntity.create({
    id: CALF_CLASS, operationId: OP, name: 'Calves', species: 'beef_cattle', role: 'calf', defaultWeightKg: 80,
  }), AnimalClassEntity, 'animal_classes');
  addRow('events', EventEntity.create({ id: EVENT, operationId: OP, farmId: FARM }), EventEntity, 'events');
  seedMember('owner');
}

function seedAnimal(id, extra = {}) {
  addRow('animals', AnimalEntity.create({
    id, operationId: OP, sex: 'female', classId: COW_CLASS, tagNum: id.slice(-4), ...extra,
  }), AnimalEntity, 'animals');
}

function seedMembership(animalId, extra = {}) {
  addRow('animalGroupMemberships', MembershipEntity.create({
    operationId: OP, animalId, groupId: GROUP, dateJoined: '2026-01-01', reason: 'initial', ...extra,
  }), MembershipEntity, 'animal_group_memberships');
}

function seedWeight(animalId, weightKg, recordedAt, createdAt) {
  addRow('animalWeightRecords', WeightEntity.create({
    operationId: OP, animalId, weightKg, recordedAt, createdAt, source: 'manual',
  }), WeightEntity, 'animal_weight_records');
}

function seedWindow(id, extra = {}) {
  addRow('eventGroupWindows', GroupWindowEntity.create({
    id, operationId: OP, eventId: EVENT, groupId: GROUP,
    dateJoined: '2026-05-01', dateLeft: '2026-12-01', headCount: 1, avgWeightKg: 400,
    ...extra,
  }), GroupWindowEntity, 'event_group_windows');
}

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  renderAnimalsScreen(container);
  container.querySelector('[data-testid="animals-filter-reset"]')?.click();
  container.querySelector('[data-testid="animals-filter-clear-search"]')?.click();
  const archived = container.querySelector('[data-testid="animals-show-archived"]');
  if (archived?.checked) archived.click();
  const all = container.querySelector('[data-testid="animals-filter-all"]');
  if (all && !all.classList.contains('active')) all.click();
  return container;
}

function openRefresh(container) {
  container.querySelector(`[data-testid="group-tile-${GROUP}"]`).click();
  container.querySelector('[data-testid="animals-refresh-past-weights-open"]').click();
}

function setRange(start, end) {
  const from = document.querySelector('[data-testid="animals-past-refresh-from"]');
  from.value = start;
  from.dispatchEvent(new Event('change', { bubbles: true }));
  const to = document.querySelector('[data-testid="animals-past-refresh-to"]');
  to.value = end;
  to.dispatchEvent(new Event('change', { bubbles: true }));
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  session.user = { id: USER, email: 'owner@example.com' };
  roleBox.role = null;
  Store._reset();
  localStorage.clear();
  document.body.innerHTML = '';
  setLocale('en', enLocale);
  Store.setSyncAdapter(stubAdapter());
});

afterEach(() => {
  resetAnimalsPastRefreshSheet();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('batch weights top Cancel', () => {
  it('sticks a Cancel at the top that closes without writing weights', () => {
    seedBase();
    seedAnimal(COW, { tagNum: 'C001' });
    seedMembership(COW);
    seedWeight(COW, 500, '2026-11-01T12:00:00Z', '2026-11-01T12:00:00Z');
    const container = mount();
    container.querySelector('[data-testid="animals-batch-weights-open"]').click();
    const panel = document.querySelector('#wt-sheet-panel');
    const header = panel.querySelector('.animals-batch-weights-header');
    const top = panel.querySelector('[data-testid="animals-batch-weights-cancel-top"]');
    expect(header).toBeTruthy();
    expect(panel.firstElementChild.className).toBe('sheet-handle');
    expect(header.compareDocumentPosition(panel.querySelector('[data-testid="animals-batch-weights-subtitle"]'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(top.className).toContain('btn');
    expect(top.className).toContain('btn-outline');
    expect(top.getAttribute('type')).toBe('button');
    expect(top.textContent).toBe('Cancel');
    const css = readMainCssSource();
    const ruleAt = css.indexOf('.animals-batch-weights-header');
    const setupAt = css.indexOf('.setup-chat-panel');
    const milkAt = css.indexOf('#494');
    expect(ruleAt).toBeGreaterThan(-1);
    expect(ruleAt).toBeLessThan(setupAt);
    expect(ruleAt).toBeLessThan(milkAt);
    expect(css.slice(ruleAt, setupAt)).toContain('position: sticky');
    expect(css.slice(ruleAt, setupAt)).toContain('min-height: 44px');
    expect(css.slice(ruleAt, setupAt)).toContain('box-shadow: 0 5px 0 var(--bg)');
    const bottom = [...panel.querySelectorAll('button')].filter((node) => node.textContent.trim() === 'Cancel');
    expect(bottom.length).toBe(2);
    expect([...panel.querySelectorAll('button')].some((node) => node.textContent.trim() === 'Commit all changes')).toBe(true);
    const before = Store.getAll('animalWeightRecords').length;
    panel.querySelector('[data-testid="group-weight-00000000-0000-4000-8000-00000000bb31"]').value = '700';
    top.click();
    expect(panel.closest('.sheet-wrap').classList.contains('open')).toBe(false);
    expect(Store.getAll('animalWeightRecords')).toHaveLength(before);
  });
});

describe('Refresh past weights on Animals', () => {
  it('shows the button for an owner after Calf Weight Adjust, and hides Tools while released', () => {
    seedBase();
    seedAnimal(COW, { tagNum: 'C001' });
    seedAnimal(SOLD, { tagNum: 'SOLD', active: false });
    seedMembership(COW);
    const container = mount();
    const ids = [...container.querySelectorAll('[data-testid="animals-actions-bar"] button')]
      .map((node) => node.getAttribute('data-testid'));
    const refresh = ids.indexOf('animals-refresh-past-weights-open');
    expect(refresh).toBe(ids.indexOf('animals-unweaned-adg-open') + 1);
    const button = container.querySelector('[data-testid="animals-refresh-past-weights-open"]');
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('title')).toBe(t('animal.pastRefresh.disabledAll'));
    expect(button.getAttribute('aria-describedby')).toBe('animals-refresh-past-weights-help');
    expect(container.querySelector('#animals-refresh-past-weights-help').textContent).toBe(t('animal.pastRefresh.disabledAll'));
    container.querySelector('[data-testid="animals-chip-culls"]').click();
    expect(container.querySelector('#animals-refresh-past-weights-help').textContent).toBe(t('animal.pastRefresh.disabledCulls'));
    const tools = document.createElement('div');
    tools.appendChild(renderToolsSection(OP));
    expect(tools.querySelector('[data-testid="tools-refresh-past-weights-row"]')).toBeNull();
  });

  it('hides the button from a member', () => {
    seedBase();
    Store.remove('operationMembers', Store.getAll('operationMembers')[0].id, 'operation_members');
    seedMember('team_member');
    const container = mount();
    expect(container.querySelector('[data-testid="animals-refresh-past-weights-open"]')).toBeNull();
    expect(container.querySelector('#animals-refresh-past-weights-help')).toBeNull();
  });

  it('lists every frozen filter, the class note, and matched animals', () => {
    seedBase();
    seedAnimal(COW, { tagNum: 'C001', confirmedBred: false });
    seedAnimal(CALF, { classId: CALF_CLASS, tagNum: 'K001' });
    seedMembership(COW);
    seedMembership(CALF);
    seedWeight(COW, 600, '2026-11-01T12:00:00Z', '2026-11-01T12:00:00Z');
    const container = mount();
    container.querySelector(`[data-testid="group-tile-${GROUP}"]`).click();
    container.querySelector('[data-testid="animals-chip-species-beef_cattle"]').click();
    container.querySelector(`[data-testid="animals-chip-class-${COW_CLASS}"]`).click();
    container.querySelector('[data-testid="animals-chip-status-open"]').click();
    container.querySelector('[data-testid="animals-chip-missing-weight"]').click();
    const search = container.querySelector('[data-testid="animals-search-input"]');
    search.value = 'C001';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    const archived = container.querySelector('[data-testid="animals-show-archived"]');
    if (archived && !archived.checked) archived.click();
    container.querySelector('[data-testid="animals-refresh-past-weights-open"]').click();
    const filters = document.querySelector('[data-testid="animals-past-refresh-filters"]').textContent;
    expect(filters).toContain('Filters as they were when you opened this.');
    expect(filters).toContain('Group: North Herd');
    expect(filters).toContain('Species: Beef Cattle');
    expect(filters).toContain('Class: Cows');
    expect(filters).toContain('Status: Open');
    expect(filters).toContain('Missing weight: On');
    expect(filters).toContain('Search: "C001"');
    expect(filters).toContain('Show archived animals: On');
    expect(filters).toContain('Animals archived later are still included if they were in the group on the stay\'s leave date.');
    expect(filters).toContain('sold, culled, moved, or archived later');
    expect(filters).toContain('GTHO does not keep past class history');
    expect(document.querySelector('[data-testid="animals-past-refresh-matched"]').textContent).toContain('Matched animals now:');
    container.querySelector('[data-testid="animals-filter-all"]').click();
    expect(document.querySelector('[data-testid="animals-past-refresh-filters"]').textContent).toContain('Group: North Herd');
  });

  it('defaults the dates, warns without color alone, and saves the filtered average', async () => {
    seedBase();
    seedAnimal(COW, { tagNum: 'C001' });
    seedAnimal(CALF, { classId: CALF_CLASS, tagNum: 'K001' });
    seedAnimal(SOLD, { tagNum: 'SOLD', active: false });
    seedMembership(COW);
    seedMembership(CALF);
    seedMembership(SOLD, { dateLeft: '2026-12-20' });
    seedWeight(COW, 1100, '2026-11-15T00:00:00Z', '2026-11-15T00:00:00Z');
    seedWeight(CALF, 300, '2026-06-01T00:00:00Z', '2026-06-01T00:00:00Z');
    seedWeight(CALF, 900, '2026-11-20T00:00:00Z', '2026-12-02T00:00:00Z');
    seedWeight(SOLD, 700, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
    seedWindow(WIN, { headCount: 3, avgWeightKg: 500 });
    seedWindow(NEXT, {
      dateJoined: '2026-12-01', dateLeft: '2026-12-15', headCount: 2, avgWeightKg: 500,
      createdAt: '2026-12-01T18:00:00.000Z',
    });
    const container = mount();
    container.querySelector(`[data-testid="group-tile-${GROUP}"]`).click();
    container.querySelector(`[data-testid="animals-chip-class-${COW_CLASS}"]`).click();
    container.querySelector('[data-testid="animals-refresh-past-weights-open"]').click();
    const range = defaultClosedWindowRange();
    expect(document.querySelector('[data-testid="animals-past-refresh-from"]').value).toBe(range.start);
    expect(document.querySelector('[data-testid="animals-past-refresh-to"]').value).toBe(range.end);
    const panel = document.querySelector('#animals-past-refresh-panel');
    const sheetSrc = readFileSync('src/features/animals/refresh-past-weights-sheet.js', 'utf8');
    expect(sheetSrc).toContain("width: 'min(96vw, 960px)'");
    expect(panel).toBeTruthy();
    const warning = document.querySelector('[data-testid="animals-past-refresh-warning"]');
    expect(warning.getAttribute('role')).toBe('note');
    expect(warning.querySelector('[aria-hidden="true"]').textContent).toContain('⚠');
    expect(warning.querySelector('strong').textContent).toBe('Warning:');
    expect(warning.textContent).toContain('This rewrites the saved average weight');
    setRange('2026-01-01', '2026-12-31');
    const row = document.querySelector(`[data-testid="animals-past-refresh-result-${WIN}"]`);
    expect(row.textContent).toContain('▶');
    expect(row.textContent).toContain('Will update');
    expect(document.querySelector(`[data-testid="animals-past-refresh-heads-${WIN}"]`).textContent).toContain('Selected 2');
    expect(document.querySelector(`[data-testid="animals-past-refresh-heads-${WIN}"]`).textContent).toContain('Not selected 1');
    const summary = document.querySelector('[data-testid="animals-past-refresh-summary"]');
    expect(summary.getAttribute('role')).toBe('status');
    expect(summary.textContent).toContain('will be updated');
    const box = document.querySelector(`[data-testid="animals-past-refresh-check-${WIN}"]`);
    expect(box.checked).toBe(true);
    box.click();
    expect(box.isConnected).toBe(true);
    box.click();
    document.querySelector('[data-testid="animals-past-refresh-save"]').click();
    await flush();
    const saved = Store.getById('eventGroupWindows', WIN);
    expect(saved.avgWeightKg).toBeCloseTo((1100 + 700 + 300) / 3, 5);
    expect(saved.avgWeightKg).not.toBeCloseTo((1100 + 700 + 900) / 3, 5);
    const runs = Store.getAll('weightRefreshRuns');
    expect(runs).toHaveLength(1);
    expect(runs[0].affectedWindows[0].prevAvgWeightKg).toBe(500);
    expect(runs[0].affectedWindows[0].writtenAvgWeightKg).toBeCloseTo(saved.avgWeightKg, 5);
    expect(document.querySelector('[data-testid="animals-past-refresh-result"]').textContent).toContain('Updated 1 stays');
    expect(document.querySelector('[data-testid="animals-past-refresh-undo-banner"]').textContent).toContain('Ada Owner');
  });

  it('skips a stay that changed since the preview and refuses a member role', async () => {
    seedBase();
    seedAnimal(COW, { tagNum: 'C001' });
    seedMembership(COW);
    seedWeight(COW, 800, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
    seedWindow(WIN, { headCount: 1, avgWeightKg: 400 });
    const container = mount();
    openRefresh(container);
    setRange('2026-01-01', '2026-12-31');
    Store.update('eventGroupWindows', WIN, { avgWeightKg: 410 },
      GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    document.querySelector('[data-testid="animals-past-refresh-save"]').click();
    await flush();
    expect(Store.getById('eventGroupWindows', WIN).avgWeightKg).toBe(410);
    expect(Store.getAll('weightRefreshRuns')).toHaveLength(0);
    expect(document.querySelector('[data-testid="animals-past-refresh-result"]').textContent).toContain('changed since preview');

    roleBox.role = 'team_member';
    setRange('2026-01-01', '2026-12-31');
    document.querySelector('[data-testid="animals-past-refresh-save"]').click();
    await flush();
    expect(document.querySelector('[data-testid="animals-past-refresh-result"]').textContent)
      .toBe('Only owners and admins can refresh past weights.');
    expect(Store.getAll('weightRefreshRuns')).toHaveLength(0);
  });

  it('rolls back window writes when a later write or the run row fails', async () => {
    seedBase();
    seedAnimal(COW, { tagNum: 'C001' });
    seedAnimal(CALF, { classId: CALF_CLASS, tagNum: 'K001' });
    seedMembership(COW);
    seedMembership(CALF);
    seedWeight(COW, 800, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
    seedWeight(CALF, 200, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
    seedWindow(WIN, { headCount: 2, avgWeightKg: 400 });
    seedWindow(WIN_B, { headCount: 2, avgWeightKg: 150, dateJoined: '2026-05-02' });
    const container = mount();
    openRefresh(container);
    setRange('2026-01-01', '2026-12-31');
    const realUpdate = Store.update;
    const updateSpy = vi.spyOn(Store, 'update').mockImplementation((type, id, changes, ...rest) => {
      if (type === 'eventGroupWindows' && id === WIN_B) throw new Error('boom');
      return realUpdate(type, id, changes, ...rest);
    });
    document.querySelector('[data-testid="animals-past-refresh-save"]').click();
    await flush();
    expect(Store.getById('eventGroupWindows', WIN).avgWeightKg).toBe(400);
    expect(Store.getById('eventGroupWindows', WIN_B).avgWeightKg).toBe(150);
    expect(Store.getAll('weightRefreshRuns')).toHaveLength(0);
    expect(document.querySelector('[data-testid="animals-past-refresh-result"]').textContent).toContain("Couldn't save");
    updateSpy.mockRestore();

    const realAdd = Store.add;
    vi.spyOn(Store, 'add').mockImplementation((type, ...rest) => {
      if (type === 'weightRefreshRuns') throw new Error('run');
      return realAdd(type, ...rest);
    });
    document.querySelector('[data-testid="animals-past-refresh-save"]').click();
    await flush();
    expect(Store.getById('eventGroupWindows', WIN).avgWeightKg).toBe(400);
    expect(Store.getAll('weightRefreshRuns')).toHaveLength(0);
    expect(document.querySelector('[data-testid="animals-past-refresh-result"]').textContent).toContain('Nothing was changed');
  });

  it('undoes only unchanged windows, uses the 1e-6 check, and does not offer an older run', async () => {
    seedBase();
    seedAnimal(COW, { tagNum: 'C001' });
    seedAnimal(CALF, { classId: CALF_CLASS, tagNum: 'K001' });
    seedMembership(COW);
    seedMembership(CALF);
    seedWeight(COW, 800, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
    seedWeight(CALF, 220, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
    seedWindow(WIN, { headCount: 2, avgWeightKg: 400 });
    seedWindow(WIN_B, { headCount: 2, avgWeightKg: 150, dateJoined: '2026-05-02' });
    const container = mount();
    openRefresh(container);
    setRange('2026-01-01', '2026-12-31');
    document.querySelector(`[data-testid="animals-past-refresh-check-${WIN_B}"]`).click();
    document.querySelector('[data-testid="animals-past-refresh-save"]').click();
    await flush();
    const firstWritten = Store.getById('eventGroupWindows', WIN).avgWeightKg;
    setRange('2026-01-01', '2026-12-31');
    document.querySelector('[data-testid="animals-past-refresh-save"]').click();
    await flush();
    expect(Store.getAll('weightRefreshRuns')).toHaveLength(2);
    const banner = document.querySelector('[data-testid="animals-past-refresh-undo-banner"]').textContent;
    expect(banner).toMatch(/1 stay(?!s)/);
    Store.update('eventGroupWindows', WIN_B, { avgWeightKg: Store.getById('eventGroupWindows', WIN_B).avgWeightKg + 2e-6 },
      GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    const leftAlone = Store.getById('eventGroupWindows', WIN_B).avgWeightKg;
    document.querySelector('[data-testid="animals-past-refresh-undo"]').click();
    expect(document.querySelector('[data-testid="animals-past-refresh-undo-confirm"]').textContent).toContain('Undo the refresh from');
    document.querySelector('[data-testid="animals-past-refresh-undo-keep"]').click();
    expect(document.querySelector('[data-testid="animals-past-refresh-undo-confirm"]')).toBeNull();
    document.querySelector('[data-testid="animals-past-refresh-undo"]').click();
    document.querySelector('[data-testid="animals-past-refresh-undo-do"]').click();
    await flush();
    expect(Store.getById('eventGroupWindows', WIN_B).avgWeightKg).toBe(leftAlone);
    expect(document.querySelector('[data-testid="animals-past-refresh-result"]').textContent).toContain('was left as it is');
    expect(document.querySelector('[data-testid="animals-past-refresh-undo"]')).toBeNull();
    expect(Store.getAll('weightRefreshRuns').filter((row) => !row.undoneAt)).toHaveLength(1);
    expect(Store.getById('eventGroupWindows', WIN).avgWeightKg).toBe(firstWritten);
  });

  it('restores a window whose saved weight only drifted by numeric noise, and rolls back a failed undo', async () => {
    seedBase();
    seedAnimal(COW, { tagNum: 'C001' });
    seedMembership(COW);
    seedWeight(COW, 800, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
    seedWindow(WIN, { headCount: 1, avgWeightKg: 400 });
    const container = mount();
    openRefresh(container);
    setRange('2026-01-01', '2026-12-31');
    document.querySelector('[data-testid="animals-past-refresh-save"]').click();
    await flush();
    const written = Store.getById('eventGroupWindows', WIN).avgWeightKg;
    Store.update('eventGroupWindows', WIN, { avgWeightKg: written + 1e-7 },
      GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    const banner = document.querySelector('[data-testid="animals-past-refresh-undo-banner"]').textContent;
    expect(banner).toMatch(/1 stay(?!s)/);
    const savedBefore = document.querySelector(`[data-testid="animals-past-refresh-saved-${WIN}"]`).textContent;
    document.querySelector('[data-testid="animals-past-refresh-undo"]').click();
    document.querySelector('[data-testid="animals-past-refresh-undo-do"]').click();
    await flush();
    expect(Store.getById('eventGroupWindows', WIN).avgWeightKg).toBe(400);
    expect(Store.getAll('weightRefreshRuns')[0].undoneAt).toBeTruthy();
    const result = document.querySelector('[data-testid="animals-past-refresh-result"]').textContent;
    expect(result).toContain('Restored 1 stay.');
    expect(result).toContain('0 stays were changed');
    expect(result).toContain('0 stays no longer exist.');
    const savedAfter = document.querySelector(`[data-testid="animals-past-refresh-saved-${WIN}"]`).textContent;
    expect(savedAfter).not.toBe(savedBefore);
    expect(savedAfter).toContain('400');

    Store._reset();
    localStorage.clear();
    Store.setSyncAdapter(stubAdapter());
    seedBase();
    seedAnimal(COW, { tagNum: 'C001' });
    seedMembership(COW);
    seedWeight(COW, 800, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
    seedWindow(WIN, { headCount: 1, avgWeightKg: 400 });
    document.body.innerHTML = '';
    const again = mount();
    openRefresh(again);
    setRange('2026-01-01', '2026-12-31');
    document.querySelector('[data-testid="animals-past-refresh-save"]').click();
    await flush();
    const writtenAgain = Store.getById('eventGroupWindows', WIN).avgWeightKg;
    const realUpdate = Store.update;
    vi.spyOn(Store, 'update').mockImplementation((type, id, changes, ...rest) => {
      if (type === 'weightRefreshRuns') throw new Error('undo-run');
      return realUpdate(type, id, changes, ...rest);
    });
    document.querySelector('[data-testid="animals-past-refresh-undo"]').click();
    document.querySelector('[data-testid="animals-past-refresh-undo-do"]').click();
    await flush();
    expect(Store.getById('eventGroupWindows', WIN).avgWeightKg).toBeCloseTo(writtenAgain, 6);
    expect(Store.getAll('weightRefreshRuns')[0].undoneAt).toBeFalsy();
    expect(document.querySelector('[data-testid="animals-past-refresh-result"]').textContent).toContain("Couldn't undo");
  });

  it('says 2 stays and shows both restored averages after undo', async () => {
    seedBase();
    seedAnimal(COW, { tagNum: 'C001' });
    seedAnimal(CALF, { classId: CALF_CLASS, tagNum: 'K001' });
    seedMembership(COW);
    seedMembership(CALF);
    seedWeight(COW, 800, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
    seedWeight(CALF, 200, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');
    seedWindow(WIN, { headCount: 2, avgWeightKg: 400 });
    seedWindow(WIN_B, { headCount: 2, avgWeightKg: 150, dateJoined: '2026-05-02' });
    const container = mount();
    openRefresh(container);
    setRange('2026-01-01', '2026-12-31');
    document.querySelector('[data-testid="animals-past-refresh-save"]').click();
    await flush();
    const banner = document.querySelector('[data-testid="animals-past-refresh-undo-banner"]').textContent;
    expect(banner).toContain('2 stays');
    document.querySelector('[data-testid="animals-past-refresh-undo"]').click();
    document.querySelector('[data-testid="animals-past-refresh-undo-do"]').click();
    await flush();
    const result = document.querySelector('[data-testid="animals-past-refresh-result"]').textContent;
    expect(result).toContain('Restored 2 stays.');
    expect(Store.getById('eventGroupWindows', WIN).avgWeightKg).toBe(400);
    expect(Store.getById('eventGroupWindows', WIN_B).avgWeightKg).toBe(150);
    expect(document.querySelector(`[data-testid="animals-past-refresh-saved-${WIN}"]`).textContent).toContain('400');
    expect(document.querySelector(`[data-testid="animals-past-refresh-saved-${WIN_B}"]`).textContent).toContain('150');
  });
});
