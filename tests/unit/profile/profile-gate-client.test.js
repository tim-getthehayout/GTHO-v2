/**
 * @file Signup hardening (brief SIGNUP_HARDENING_2026-12-14 §4, §6.2, §7) — the one-time profile prompt for
 * invited and existing members, and the client gate card in guided setup. Tests 11, 16, 17, 18 (prompt), 21.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import en from '../../../src/i18n/locales/en.json';
import { setLocale, t } from '../../../src/i18n/i18n.js';
import { openProfileSheet, startProfileFollowUps, resetProfileFollowUps, profileRoleOf } from '../../../src/features/profile/profile-prompt.js';
import { renderProfileGateCard } from '../../../src/features/profile/gate-card.js';
import { shouldPromptProfile, profileGateCause } from '../../../src/features/profile/profile-rules.js';
import { openGuidedChat } from '../../../src/features/onboarding/client/chat.js';
import { renderGuidedSetupSection } from '../../../src/features/onboarding/client/guided-settings.js';
import { errorKey } from '../../../src/features/onboarding/client/messages.js';

const USER = { id: '00000000-0000-4000-8000-000000034211', email: 'member@example.test', user_metadata: { full_name: 'Bo Ray', country: 'IE', region: null } };
const OP = '00000000-0000-4000-8000-00000000a001';
const q = (root, id) => root.querySelector('[data-testid="' + id + '"]');
const pick = (select, value) => { select.value = value; select.dispatchEvent(new Event('change')); };
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };

beforeAll(() => setLocale('en', en));
beforeEach(() => { document.body.replaceChildren(); resetProfileFollowUps(); });

function followDeps(profile, extra = {}) {
  const opened = [];
  return {
    opened,
    deps: {
      read: vi.fn(async () => profile), seed: vi.fn(async (_u, p) => p), flush: vi.fn(async () => false),
      open: (o) => opened.push(o), bindRetry: () => () => {}, ...extra,
    },
  };
}

describe('test 11 — an invited new member sees the questions once; joining is not blocked', () => {
  it('no row: prompted with the member questions (no herd size, no website), with Later', async () => {
    const { opened, deps } = followDeps(null);
    expect(await startProfileFollowUps({ user: USER, role: 'member', ...deps })).toBe('prompted');
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ role: 'member', allowLater: true });
    const save = vi.fn(async () => ({ saved: true }));
    const onDone = vi.fn();
    openProfileSheet({ ...opened[0], save, onDone, now: () => new Date('2026-12-14T15:00:00Z') });
    const sheet = q(document.body, 'profile-sheet');
    expect(q(sheet, 'profile-herd-size')).toBeNull();
    expect(q(sheet, 'profile-website')).toBeNull();
    q(sheet, 'profile-later').click();
    await flush();
    expect(save).toHaveBeenCalledWith(USER.id, { prompt_seen_at: '2026-12-14T15:00:00.000Z' });
    expect(onDone).toHaveBeenCalledWith({ outcome: 'later', pending: false });
    expect(q(document.body, 'profile-sheet')).toBeNull();
  });

  it('Save writes the answers with profile_completed_at and prompt_seen_at', async () => {
    const save = vi.fn(async () => ({ saved: true }));
    openProfileSheet({ user: USER, role: 'member', profile: null, allowLater: true, save, now: () => new Date('2026-12-14T15:00:00Z') });
    const sheet = q(document.body, 'profile-sheet');
    q(sheet, 'profile-save').click();
    expect(q(sheet, 'profile-error').textContent).toBe(t('profile.howHeardRequired'));
    pick(q(sheet, 'profile-how-heard'), 'advisor');
    pick(q(sheet, 'profile-intended-use'), 'advising');
    q(sheet, 'profile-save').click();
    await flush();
    expect(save.mock.calls[0][1]).toMatchObject({
      full_name: 'Bo Ray', country: 'IE', region: null, how_heard: 'advisor', intended_use: 'advising',
      profile_completed_at: '2026-12-14T15:00:00.000Z', prompt_seen_at: '2026-12-14T15:00:00.000Z',
    });
    expect(save.mock.calls[0][1]).not.toHaveProperty('herd_size_band');
  });

  it('a read failure (offline) skips and never blocks; a person with no farm role is not prompted', async () => {
    const failing = followDeps(null, { read: vi.fn(async () => { throw new Error('offline'); }) });
    expect(await startProfileFollowUps({ user: USER, role: 'member', ...failing.deps })).toBe('skipped');
    resetProfileFollowUps();
    const noRole = followDeps(null);
    expect(await startProfileFollowUps({ user: USER, ...noRole.deps })).toBe('none'); // no operationMembers loaded
    expect(profileRoleOf(USER.id, [{ userId: USER.id, role: 'team_member' }])).toBe('member');
    expect(profileRoleOf(USER.id, [{ userId: USER.id, role: 'owner' }])).toBe('owner');
  });
});

describe('test 18 — existing (grandfathered) members: prompted once, dismissable, never blocked', () => {
  it('prompted while prompt_seen_at is empty; prompt_seen_at stops it; once per sign-in', async () => {
    const row = { user_id: USER.id, grandfathered: true, prompt_seen_at: null, profile_completed_at: null };
    const first = followDeps(row);
    expect(await startProfileFollowUps({ user: USER, role: 'owner', ...first.deps })).toBe('prompted');
    expect(await startProfileFollowUps({ user: USER, role: 'owner', ...first.deps })).toBe('skipped');
    resetProfileFollowUps();
    const seen = followDeps({ ...row, prompt_seen_at: '2026-12-14T15:00:00Z' });
    expect(await startProfileFollowUps({ user: USER, role: 'owner', ...seen.deps })).toBe('none');
    expect(seen.opened).toEqual([]);
    expect(shouldPromptProfile({ ...row, prompt_seen_at: null, profile_completed_at: 't', how_heard: 'friend', intended_use: 'own_farm', full_name: 'A', country: 'IE' }, 'member')).toBe(false);
    // Never blocked: a grandfathered, confirmed person passes the gate with an empty profile.
    expect(profileGateCause({ email_confirmed_at: 't' }, row, 'owner')).toBeNull();
  });
});

describe('test 16 — the client gate card per cause', () => {
  it('email-unconfirmed: the confirm message with Resend', async () => {
    const resend = vi.fn(async () => ({ error: null }));
    const card = renderProfileGateCard('email-unconfirmed', { user: USER, resend, createCaptcha: () => null });
    expect(card.dataset.cause).toBe('email-unconfirmed');
    expect(card.textContent).toContain(t('profile.gate.emailUnconfirmed'));
    q(card, 'profile-gate-resend').click();
    await flush();
    expect(resend).toHaveBeenCalledWith(USER.email, {});
    expect(q(card, 'profile-gate-status').textContent).toBe(t('profile.gate.resendSent'));
  });

  it('profile-incomplete: "tell us about you" opens the questions (no Later)', async () => {
    const openSheet = vi.fn();
    const card = renderProfileGateCard('profile-incomplete', { user: USER, openSheet, read: async () => null });
    expect(card.textContent).toContain(t('profile.gate.profileIncomplete'));
    q(card, 'profile-gate-open').click();
    await flush();
    expect(openSheet).toHaveBeenCalledWith(expect.objectContaining({ user: USER, role: 'owner', profile: null, allowLater: false }));
  });

  it('profile-check-failed: a retry line', () => {
    const onChanged = vi.fn();
    const card = renderProfileGateCard('profile-check-failed', { user: USER, onChanged });
    q(card, 'profile-gate-retry').click();
    expect(onChanged).toHaveBeenCalled();
  });

  it('the guided chat shows the card instead of Start; Settings → Guided setup does too', async () => {
    const api = { sessions: vi.fn(async () => ({ sessions: [], enabled: true, assistant_ready: true, can_start: false, profile_gate: 'email-unconfirmed' })), start: vi.fn() };
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true, isReady: () => true, setTimer: () => 1, clearTimer: () => {} });
    await flush();
    expect(q(root, 'profile-gate-card').dataset.cause).toBe('email-unconfirmed');
    expect(q(root, 'guided-start')).toBeNull();
    const settingsApi = { sessions: vi.fn(async () => ({ sessions: [], can_start: false, profile_gate: 'profile-incomplete' })) };
    const card = renderGuidedSetupSection(OP, async () => 'owner', { api: settingsApi, released: 65, isOnline: () => true });
    await flush();
    expect(q(card, 'profile-gate-card').dataset.cause).toBe('profile-incomplete');
    expect(q(card, 'guided-settings-start')).toBeNull();
  });

  it('server refusal codes have plain words', () => {
    expect(errorKey('email-unconfirmed')).toBe('profile.gate.emailUnconfirmed');
    expect(errorKey('profile-incomplete')).toBe('profile.gate.profileIncomplete');
    expect(errorKey('profile-check-failed')).toBe('profile.gate.checkFailed');
  });
});

const SRC = path.resolve(__dirname, '../../../src');
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : full.endsWith('.js') ? [full] : [];
  });
}
const rel = (f) => path.relative(SRC, f).split(path.sep).join('/');

describe('tests 17, 21 — only guided setup and its uploads are gated', () => {
  it('test 17: the gate card and the gate code appear only in guided setup; the follow-ups never await at paint', () => {
    const users = walk(SRC).filter((f) => /renderProfileGateCard|profile_gate/.test(readFileSync(f, 'utf8'))).map(rel).sort();
    expect(users).toEqual([
      'features/onboarding/client/chat.js',
      'features/onboarding/client/guided-settings.js',
      'features/onboarding/server/config.js', // the function version note only
      'features/onboarding/server/handler.js',
      'features/profile/gate-card.js',
    ]);
    const main = readFileSync(path.join(SRC, 'main.js'), 'utf8');
    expect(main).toMatch(/void startProfileFollowUps\(/);
    expect(main).not.toMatch(/await startProfileFollowUps\(/);
  });

  it('test 21: v1 import in Settings is not gated (never calls gtho-onboarding or the gate)', () => {
    const v1 = readFileSync(path.join(SRC, 'features/settings/v1-import.js'), 'utf8');
    expect(v1).not.toMatch(/gtho-onboarding|profile-gate|gate-card|profile_gate|onboarding\/client\/api/);
  });
});
