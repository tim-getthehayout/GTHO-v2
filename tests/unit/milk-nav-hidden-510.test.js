/**
 * #510 (ruling Hn1) — the desktop sidebar Milk item must really be hidden
 * when dairy is not visible. `.dsk-nav-item { display: flex }` used to
 * override the [hidden] attribute, so the item always showed. The
 * milkNavItem / updateMilkNavItem logic was already right; the fix is the
 * `.dsk-nav-item[hidden] { display: none }` rule. No calc, migration or
 * schema change.
 */
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import { _reset, add, mergeRemote } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as MemberEntity from '../../src/entities/operation-member.js';

const OP = '00000000-0000-4000-8000-000000510a01';
const FARM = '00000000-0000-4000-8000-000000510a02';
const TIM = '00000000-0000-4000-8000-000000510a03';
const DAIRY_CLASS = '00000000-0000-4000-8000-000000510c01';
const BEEF_CLASS = '00000000-0000-4000-8000-000000510c02';

vi.mock('../../src/features/auth/session.js', () => ({
  getUser: vi.fn(),
  logout: vi.fn(),
}));
import { getUser } from '../../src/features/auth/session.js';

beforeAll(() => {
  setLocale('en', enLocale);
  // jsdom resolves display from real stylesheets, so load the app CSS.
  const style = document.createElement('style');
  style.textContent = fs.readFileSync('src/styles/main.css', 'utf8');
  document.head.appendChild(style);
});

function seed({ dairyMode = 'auto', dairyAnimal = false } = {}) {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ id: 'fs1', farmId: FARM, operationId: OP, dairyMode }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  add('operationMembers', MemberEntity.create({
    operationId: OP, userId: TIM, displayName: 'Tim', email: 'tim@example.com', role: 'owner', isDev: false,
  }), MemberEntity.validate, MemberEntity.toSupabaseShape, 'operation_members');
  mergeRemote('animalClasses', [
    { id: DAIRY_CLASS, operationId: OP, name: 'Cows', species: 'dairy_cattle', role: 'cow' },
    { id: BEEF_CLASS, operationId: OP, name: 'Steers', species: 'beef_cattle', role: 'steer' },
  ]);
  mergeRemote('animals', dairyAnimal
    ? [{ id: 'a1', operationId: OP, classId: DAIRY_CLASS, sex: 'female', active: true, cullDate: null }]
    : [{ id: 'a2', operationId: OP, classId: BEEF_CLASS, sex: 'male', active: true, cullDate: null }]);
  mergeRemote('userPreferences', [{ id: 'p1', userId: 'user', activeFarmId: FARM, fieldModeQuickActions: null }]);
}

async function mount() {
  const { renderHeader } = await import('../../src/ui/header.js');
  const app = document.createElement('div');
  document.body.appendChild(app);
  renderHeader(app);
  return app;
}

const milk = app => app.querySelector('[data-testid="nav-milk"]');
/** What the user sees: the [hidden] attribute AND the cascaded display. */
const shown = item => !item.hidden && getComputedStyle(item).display !== 'none';

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  window.location.hash = '#/';
  getUser.mockReset();
  getUser.mockReturnValue({ id: TIM, email: 'tim@example.com' });
});

describe('#510 Hn1 CSS rule', () => {
  it('hides a [hidden] sidebar nav item despite display: flex', () => {
    const css = fs.readFileSync('src/styles/main.css', 'utf8');
    expect(css).toMatch(/\.dsk-nav-item\[hidden\]\s*\{\s*display:\s*none;?\s*\}/);
    const item = document.createElement('button');
    item.className = 'dsk-nav-item';
    document.body.appendChild(item);
    expect(getComputedStyle(item).display).toBe('flex');
    item.hidden = true;
    expect(getComputedStyle(item).display).toBe('none');
  });
});

describe('#510 sidebar Milk item visibility', () => {
  it('is hidden when dairy is off, even with a dairy animal', async () => {
    seed({ dairyMode: 'off', dairyAnimal: true });
    const item = milk(await mount());
    expect(item).toBeTruthy();
    expect(item.hidden).toBe(true);
    expect(shown(item)).toBe(false);
  });

  it('is hidden when dairy is auto and the farm has no active dairy-class animals', async () => {
    seed({ dairyMode: 'auto', dairyAnimal: false });
    expect(shown(milk(await mount()))).toBe(false);
  });

  it('is shown when dairy is on, with no dairy animals', async () => {
    seed({ dairyMode: 'on', dairyAnimal: false });
    const item = milk(await mount());
    expect(item.hidden).toBe(false);
    expect(shown(item)).toBe(true);
  });

  it('is shown when dairy is auto and a dairy-class animal is active', async () => {
    seed({ dairyMode: 'auto', dairyAnimal: true });
    expect(shown(milk(await mount()))).toBe(true);
  });

  it('flipping the farm setting updates it in place, without a re-render', async () => {
    seed({ dairyMode: 'off' });
    const app = await mount();
    const item = milk(app);
    expect(shown(item)).toBe(false);
    const fs = (await import('../../src/data/store.js')).getAll('farmSettings')[0];
    mergeRemote('farmSettings', [{ ...fs, dairyMode: 'on', updatedAt: new Date(Date.now() + 60_000).toISOString() }]);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(milk(app)).toBe(item); // same node: no rebuild
    expect(shown(item)).toBe(true);
    mergeRemote('farmSettings', [{ ...fs, dairyMode: 'off', updatedAt: new Date(Date.now() + 120_000).toISOString() }]);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(shown(item)).toBe(false);
  });
});
