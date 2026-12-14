/**
 * @file Signup hardening (brief SIGNUP_HARDENING_2026-12-14 §4, §5) — the first-run wizard's "About you"
 * step, the guided bootstrap's profile fields, the profile write with profile_completed_at, the owner's
 * display name, and answers kept offline. Tests 9, 10, 22.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ user: null }));
const store = vi.hoisted(() => ({ save: null }));
vi.mock('../../../src/features/auth/session.js', () => ({ getUser: () => session.user, resendConfirmation: async () => ({ error: null }) }));
vi.mock('../../../src/data/schema-release.js', async (orig) => ({ ...await orig(), isUserProfilesReleased: () => true }));
vi.mock('../../../src/features/profile/profile-store.js', async (orig) => {
  const actual = await orig();
  return { ...actual, saveOwnProfile: (...args) => store.save(...args) };
});

import { _reset, getAll, init, setSyncAdapter } from '../../../src/data/store.js';
import { renderOnboarding, executeOnboarding } from '../../../src/features/onboarding/index.js';
import { renderGuidedBootstrap, bootstrapData } from '../../../src/features/onboarding/bootstrap.js';
import { setLocale, t } from '../../../src/i18n/i18n.js';
import en from '../../../src/i18n/locales/en.json';
import { flushPendingProfile, bindPendingProfileRetry, pendingProfileKey } from '../../../src/features/profile/profile-store.js';

const { saveOwnProfile: realSave } = await vi.importActual('../../../src/features/profile/profile-store.js');

const USER = '00000000-0000-4000-8000-000000034201';
const META = { full_name: 'Ann Lee', country: 'US', region: 'NC' };
const q = (root, id) => root.querySelector('[data-testid="' + id + '"]');
const type = (input, value) => { input.value = value; input.dispatchEvent(new Event('input')); };
const pick = (select, value) => { select.value = value; select.dispatchEvent(new Event('change')); };
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };

function okAdapter() {
  const sent = [];
  return {
    sent,
    isMemberAcked: () => true,
    enqueueWrite(table, record, operation) {
      sent.push({ table, operation, record });
      return { entries: [], result: Promise.resolve({ id: record.id, success: true }), cancel() {} };
    },
  };
}

beforeEach(() => {
  session.user = { id: USER, email: 'ann@example.test', user_metadata: META };
  store.save = vi.fn(async () => ({ saved: true, pending: false }));
  localStorage.clear();
  _reset();
  init();
  document.body.replaceChildren();
  setLocale('en', en);
});
afterEach(() => { setSyncAdapter(null); });

function toProfileStep(root, opts) {
  renderOnboarding(root, opts.onComplete ?? (() => {}), opts);
  type(q(root, 'onboarding-operation-name'), 'Lee Farm');
  q(root, 'onboarding-next-1').click();
  type(q(root, 'onboarding-farm-name'), 'Home');
  q(root, 'onboarding-next-2').click();
  q(root, 'onboarding-species-beef_cattle').click();
  q(root, 'onboarding-next-3').click();
}

describe('test 9 — the wizard asks the profile questions', () => {
  it('How found, intended use, herd size required; phone and website optional; cannot finish with one empty', async () => {
    const root = document.createElement('div');
    const execute = vi.fn(async () => {});
    const onComplete = vi.fn();
    toProfileStep(root, { profilesReleased: true, execute, onComplete });
    expect(q(root, 'onboarding-profile-step')).not.toBeNull();
    for (const id of ['profile-how-heard', 'profile-intended-use', 'profile-herd-size', 'profile-phone', 'profile-website']) expect(q(root, id)).not.toBeNull();
    expect(q(root, 'profile-full-name')).toBeNull(); // known from the signup metadata
    q(root, 'onboarding-next-profile').click();
    expect(q(root, 'onboarding-profile-error').textContent).toBe(t('profile.howHeardRequired'));
    pick(q(root, 'profile-how-heard'), 'friend');
    pick(q(root, 'profile-intended-use'), 'own_farm');
    q(root, 'onboarding-next-profile').click();
    expect(q(root, 'onboarding-profile-error').textContent).toBe(t('profile.herdSizeRequired'));
    pick(q(root, 'profile-herd-size'), '25_100');
    q(root, 'onboarding-next-profile').click();
    expect(q(root, 'onboarding-profile-step')).toBeNull();
    expect(root.querySelectorAll('[data-testid="onboarding-review-profile"]').length).toBeGreaterThan(0);
    q(root, 'onboarding-confirm').click();
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(execute.mock.calls[0][0].profile).toMatchObject({
      full_name: 'Ann Lee', country: 'US', region: 'NC', how_heard: 'friend', intended_use: 'own_farm', herd_size_band: '25_100', phone: null, website: null,
    });
  });

  it('"Other" needs its text; name and country are asked when the metadata lacks them', () => {
    session.user = { id: USER, email: 'ann@example.test', user_metadata: {} };
    const root = document.createElement('div');
    toProfileStep(root, { profilesReleased: true, execute: vi.fn() });
    expect(q(root, 'profile-full-name')).not.toBeNull();
    expect(q(root, 'profile-country')).not.toBeNull();
    pick(q(root, 'profile-how-heard'), 'other');
    pick(q(root, 'profile-intended-use'), 'study');
    pick(q(root, 'profile-herd-size'), 'under_25');
    q(root, 'onboarding-next-profile').click();
    expect(q(root, 'onboarding-profile-error').textContent).not.toBe('');
    expect(q(root, 'onboarding-profile-step')).not.toBeNull();
  });

  it('before 069 is released the wizard is the four steps as before', () => {
    const root = document.createElement('div');
    toProfileStep(root, { profilesReleased: false, execute: vi.fn() });
    expect(q(root, 'onboarding-profile-step')).toBeNull();
    expect(q(root, 'onboarding-confirm')).not.toBeNull();
  });
});

describe('the guided bootstrap asks the same questions (guided allowlists are "*")', () => {
  it('validates and returns data.profile', () => {
    const base = { operationName: 'Lee Farm', unitSystem: 'imperial', species: ['sheep'], timezone: 'UTC' };
    const identity = { full_name: 'Ann Lee', country: 'IE', region: null };
    expect(bootstrapData(base, { answers: { howHeard: 'search', intendedUse: 'own_farm', herdSizeBand: '' }, identity })).toEqual({ error: 'profile.herdSizeRequired' });
    const out = bootstrapData(base, { answers: { howHeard: 'search', intendedUse: 'own_farm', herdSizeBand: 'over_500', phone: ' 555 ' }, identity });
    expect(out.data.profile).toMatchObject({ full_name: 'Ann Lee', country: 'IE', how_heard: 'search', herd_size_band: 'over_500', phone: '555' });
    expect(bootstrapData(base)).toEqual({ data: { ...base, farmName: 'Lee Farm', farmArea: '' } });
  });

  it('renders the profile fields when released', () => {
    const root = document.createElement('div');
    renderGuidedBootstrap(root, { execute: vi.fn(), intl: {}, profilesReleased: true, user: session.user });
    expect(q(root, 'bootstrap-profile-title')).not.toBeNull();
    expect(q(root, 'profile-herd-size')).not.toBeNull();
    const plain = document.createElement('div');
    renderGuidedBootstrap(plain, { execute: vi.fn(), intl: {}, profilesReleased: false });
    expect(q(plain, 'profile-herd-size')).toBeNull();
  });
});

describe('test 10 — executeOnboarding writes the profile and the owner name', () => {
  it('saves the profile with profile_completed_at first, and the owner member is named by the full name', async () => {
    setSyncAdapter(okAdapter());
    const profile = { full_name: 'Ann Lee', country: 'US', region: 'NC', how_heard: 'friend', how_heard_other: null, intended_use: 'own_farm', herd_size_band: '25_100', phone: null, website: null };
    await executeOnboarding({ operationName: 'Lee Farm', timezone: 'UTC', unitSystem: 'imperial', farmName: 'Home', farmArea: '', species: ['beef_cattle'], profile });
    expect(store.save).toHaveBeenCalledTimes(1);
    const [uid, fields] = store.save.mock.calls[0];
    expect(uid).toBe(USER);
    expect(fields).toMatchObject(profile);
    expect(Date.parse(fields.profile_completed_at)).not.toBeNaN();
    const owner = getAll('operationMembers').find((m) => m.userId === USER);
    expect(owner.displayName).toBe('Ann Lee');
  });

  it('a failed (pending) profile save does not stop the farm being created', async () => {
    setSyncAdapter(okAdapter());
    store.save = vi.fn(async () => ({ saved: false, pending: true }));
    await executeOnboarding({ operationName: 'Lee Farm', timezone: 'UTC', unitSystem: 'imperial', farmName: 'Home', farmArea: '', species: ['sheep'], profile: { full_name: 'Ann Lee', country: 'IE', region: null, how_heard: 'search', intended_use: 'study', herd_size_band: 'under_25' } });
    expect(getAll('operations')).toHaveLength(1);
  });
});

describe('test 22 — offline at the profile save', () => {
  function fakeClient() {
    const writes = [];
    return {
      writes,
      from: () => ({ upsert: async (row, opts) => { writes.push({ row, opts }); return { error: null }; } }),
    };
  }
  function memStorage() {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  }

  it('answers are kept and written on reconnect', async () => {
    const client = fakeClient();
    const storage = memStorage();
    let online = false;
    const out = await realSave(USER, { how_heard: 'friend', herd_size_band: '25_100', grandfathered: true }, { client, storage, online: () => online });
    expect(out).toEqual({ saved: false, pending: true });
    expect(client.writes).toEqual([]);
    expect(JSON.parse(storage.getItem(pendingProfileKey(USER)))).toEqual({ how_heard: 'friend', herd_size_band: '25_100' });
    const win = new EventTarget();
    const unbind = bindPendingProfileRetry(USER, { win, client, storage, online: () => online });
    online = true;
    win.dispatchEvent(new Event('online'));
    await flush();
    expect(client.writes).toHaveLength(1);
    expect(client.writes[0].row).toEqual({ how_heard: 'friend', herd_size_band: '25_100', user_id: USER });
    expect(client.writes[0].opts).toEqual({ onConflict: 'user_id' });
    expect(storage.getItem(pendingProfileKey(USER))).toBeNull();
    expect(await flushPendingProfile(USER, { client, storage, online: () => true })).toBe(false);
    unbind();
  });

  it('the wizard still completes offline (the farm app is not locked)', async () => {
    const root = document.createElement('div');
    const onComplete = vi.fn();
    toProfileStep(root, { profilesReleased: true, execute: vi.fn(async () => {}), onComplete });
    pick(q(root, 'profile-how-heard'), 'event');
    pick(q(root, 'profile-intended-use'), 'own_farm');
    pick(q(root, 'profile-herd-size'), '101_500');
    q(root, 'onboarding-next-profile').click();
    q(root, 'onboarding-confirm').click();
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
  });
});
