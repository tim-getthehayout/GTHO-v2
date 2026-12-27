/**
 * @file #630 Option B — invited signup landing, preview prefill, released schema 74.
 * The held-schema-74 block became released expectations when 74 was released (describe name kept).
 * Brief: session_briefs/ISSUE_630_INVITE_LANDING_OPTION_B_2026-12-23.md §3 and §4.
 * The PGlite harness (tests/sql/run-invite-landing-074.mjs) is not run here.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { setLocale, t } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';

const auth = vi.hoisted(() => ({
  resetPasswordForEmail: vi.fn(),
  onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
  getSession: vi.fn(async () => ({ data: { session: null } })),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
  resend: vi.fn(),
}));
vi.mock('../../src/data/supabase-client.js', () => ({ supabase: { auth } }));

import { renderAuthOverlay } from '../../src/features/auth/index.js';
import {
  fetchInvitePreview, getOperationNameForToken, isInviteUuid,
} from '../../src/features/auth/invite-claim.js';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, INVITE_LANDING_SCHEMA_VERSION,
  STAGED_COLUMNS, isInviteLandingReleased,
} from '../../src/data/schema-release.js';

const TOKEN = '11111111-2222-4333-8444-555555555555';
const ROOT = path.resolve(__dirname, '../..');
const q = (root, id) => root.querySelector('[data-testid="' + id + '"]');
const type = (input, value) => { input.value = value; input.dispatchEvent(new Event('input')); };
const pick = (select, value) => { select.value = value; select.dispatchEvent(new Event('change')); };

beforeAll(() => setLocale('en', enLocale));
beforeEach(() => {
  document.body.innerHTML = '';
  sessionStorage.clear();
  auth.signUp.mockReset();
  auth.signInWithPassword.mockReset();
  auth.signUp.mockResolvedValue({ data: { user: { id: 'u1' }, session: { access_token: 't' } }, error: null });
  auth.signInWithPassword.mockResolvedValue({ data: { user: { id: 'u1', email: 'a@example.test' }, session: {} }, error: null });
});

function mount(opts = {}) {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const onSuccess = vi.fn();
  renderAuthOverlay(root, onSuccess, { createCaptcha: () => null, ...opts });
  return { root, onSuccess };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

function fill(root) {
  type(q(root, 'auth-full-name'), 'Tim Joseph');
  pick(q(root, 'auth-country'), 'US');
  pick(q(root, 'auth-state'), 'NC');
  type(q(root, 'auth-email'), 'new@example.test');
  type(q(root, 'auth-password'), 'correct horse battery');
  type(q(root, 'auth-confirm-password'), 'correct horse battery');
}

async function submit(root) {
  q(root, 'auth-form').dispatchEvent(new Event('submit', { cancelable: true }));
  await flush();
}

const okPreview = {
  status: 'ok',
  operationName: 'North Pasture',
  invitedEmail: 'pete@example.com',
  invitedName: 'Pete Joseph',
  role: 'member',
};

describe('held schema 74', () => {
  it('releases the ceiling at 76 with nothing held and calls get_invite_preview for the default gate', async () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77, 78]);
    expect(INVITE_LANDING_SCHEMA_VERSION).toBe(74);
    expect(STAGED_COLUMNS[74]).toEqual({});
    expect(isInviteLandingReleased()).toBe(true);
    expect(isInviteLandingReleased(74, [])).toBe(true);
    expect(isInviteLandingReleased(74, [74])).toBe(false);
    expect(isInviteLandingReleased(72, [])).toBe(false);
    expect(isInviteLandingReleased(73, [])).toBe(false);
    expect(isInviteLandingReleased(74.5, [])).toBe(false);
    expect(isInviteLandingReleased('74', [])).toBe(false);
    const rpc = vi.fn().mockResolvedValueOnce({
      data: [{ operation_name: 'North Pasture', invited_email: 'pete@example.com', invited_name: 'Pete Joseph', role: 'member' }],
      error: null,
    });
    const result = await fetchInvitePreview(TOKEN, { supabase: { rpc }, isReleased: () => isInviteLandingReleased() });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('get_invite_preview', { p_token: TOKEN });
    expect(result).toEqual({
      status: 'ok', operationName: 'North Pasture', invitedEmail: 'pete@example.com', invitedName: 'Pete Joseph', role: 'member',
    });
  });

  it('an invited visit with no preview client keeps the generic Create your account and does not show invalid', async () => {
    sessionStorage.setItem('gtho_invite_token', TOKEN);
    const { root } = mount({ inviteToken: TOKEN });
    expect(q(root, 'auth-mode').textContent).toBe('Create your account');
    expect(q(root, 'invite-banner').textContent).toBe("You've been invited to join an operation");
    expect(q(root, 'invite-helper').textContent).toBe('Create your account to join this operation.');
    expect(q(root, 'invite-invalid')).toBeNull();
    await flush();
    expect(q(root, 'invite-banner').textContent).toBe("You've been invited to join an operation");
    expect(q(root, 'invite-invalid')).toBeNull();
    expect(sessionStorage.getItem('gtho_invite_token')).toBe(TOKEN);
  });

  it('an invited visit shows the farm name and prefills the invited email once the preview answers', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ operation_name: 'North Pasture', invited_email: 'pete@example.com', invited_name: 'Pete Joseph', role: 'member' }],
      error: null,
    });
    const { root } = mount({
      inviteToken: TOKEN,
      fetchInvitePreview: (token) => fetchInvitePreview(token, { supabase: { rpc } }),
    });
    await flush();
    expect(rpc).toHaveBeenCalledWith('get_invite_preview', { p_token: TOKEN });
    expect(q(root, 'invite-banner').textContent).toBe("You've been invited to join North Pasture");
    expect(q(root, 'invite-helper').textContent).toBe('Create your account to join North Pasture.');
    expect(q(root, 'auth-email').value).toBe('pete@example.com');
    expect(q(root, 'auth-full-name').value).toBe('Pete Joseph');
    expect(q(root, 'invite-invalid')).toBeNull();
  });
});

describe('invite preview states', () => {
  it('ok returns the row; zero rows is invalid; an error or a throw is unavailable', async () => {
    const rpc = vi.fn();
    rpc.mockResolvedValueOnce({
      data: [{ operation_name: 'North Pasture', invited_email: 'Pete@Example.com', invited_name: 'Pete', role: 'member' }],
      error: null,
    });
    expect(await fetchInvitePreview(TOKEN, { supabase: { rpc }, isReleased: () => true })).toEqual({
      status: 'ok', operationName: 'North Pasture', invitedEmail: 'Pete@Example.com', invitedName: 'Pete', role: 'member',
    });
    rpc.mockResolvedValueOnce({ data: [], error: null });
    expect(await fetchInvitePreview(TOKEN, { supabase: { rpc }, isReleased: () => true })).toEqual({ status: 'invalid' });
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'missing' } });
    expect(await fetchInvitePreview(TOKEN, { supabase: { rpc }, isReleased: () => true })).toEqual({ status: 'unavailable' });
    rpc.mockRejectedValueOnce(new Error('offline'));
    expect(await fetchInvitePreview(TOKEN, { supabase: { rpc }, isReleased: () => true })).toEqual({ status: 'unavailable' });
    expect(await fetchInvitePreview(TOKEN, { supabase: null, isReleased: () => true })).toEqual({ status: 'unavailable' });
  });

  it('isInviteUuid accepts the shareable token shape only', () => {
    expect(isInviteUuid(TOKEN)).toBe(true);
    expect(isInviteUuid(TOKEN.toUpperCase())).toBe(true);
    expect(isInviteUuid('not-a-token')).toBe(false);
    expect(isInviteUuid('')).toBe(false);
    expect(isInviteUuid(null)).toBe(false);
  });
});

describe('renderAuthOverlay invited signup', () => {
  it('starts in signup with the invited heading and the log-in toggle', () => {
    const { root } = mount({
      inviteToken: TOKEN,
      fetchInvitePreview: () => new Promise(() => {}),
    });
    expect(q(root, 'auth-mode').textContent).toBe(t('auth.invitedSignupSubtitle'));
    expect(q(root, 'invite-banner').textContent).toBe(t('auth.invitedHeadingGeneric'));
    expect(q(root, 'auth-toggle').textContent).toBe(t('auth.switchToLogin'));
    expect(q(root, 'auth-full-name')).not.toBeNull();
    expect(q(root, 'auth-country')).not.toBeNull();
    expect(q(root, 'auth-state-row')).not.toBeNull();
    expect(q(root, 'auth-email')).not.toBeNull();
    expect(q(root, 'auth-password')).not.toBeNull();
    expect(q(root, 'auth-confirm-password')).not.toBeNull();
    expect(q(root, 'auth-privacy-note').textContent).toBe(t('auth.privacyNote'));
    expect(q(root, 'auth-submit').textContent).toBe(t('auth.signup'));
    expect(q(root, 'invite-invalid')).toBeNull();
  });

  it('without an invite token starts on Log In', () => {
    const { root } = mount();
    expect(q(root, 'auth-mode').textContent).toBe(t('auth.login'));
    expect(q(root, 'invite-banner')).toBeNull();
    expect(q(root, 'auth-full-name')).toBeNull();
  });

  it('a malformed token stays on Log In', () => {
    const { root } = mount({ inviteToken: 'not-a-token' });
    expect(q(root, 'auth-mode').textContent).toBe(t('auth.login'));
    expect(q(root, 'invite-banner')).toBeNull();
  });

  it('shows Turnstile when a captcha is configured', () => {
    const element = document.createElement('div');
    element.dataset.testid = 'auth-turnstile';
    const { root } = mount({
      inviteToken: TOKEN,
      fetchInvitePreview: () => new Promise(() => {}),
      createCaptcha: () => ({ element, getToken: () => 'tok', reset() {} }),
    });
    expect(q(root, 'auth-turnstile')).not.toBeNull();
  });

  it('ok shows the farm name and prefills email and full name, still editable', async () => {
    const { root } = mount({ inviteToken: TOKEN, fetchInvitePreview: async () => okPreview });
    await flush();
    expect(q(root, 'invite-banner').textContent).toBe("You've been invited to join North Pasture");
    expect(q(root, 'invite-helper').textContent).toBe('Create your account to join North Pasture.');
    expect(q(root, 'invite-confirm-note').textContent).toBe(t('auth.invitedConfirmNote'));
    expect(q(root, 'auth-email').value).toBe('pete@example.com');
    expect(q(root, 'auth-full-name').value).toBe('Pete Joseph');
    expect(q(root, 'auth-email').disabled).toBe(false);
    expect(q(root, 'auth-full-name').disabled).toBe(false);
    expect(q(root, 'invite-invalid')).toBeNull();
  });

  it('a late preview does not overwrite what the visitor already typed, across Log In and back', async () => {
    let resolvePreview;
    const pending = new Promise((resolve) => { resolvePreview = resolve; });
    const { root } = mount({ inviteToken: TOKEN, fetchInvitePreview: () => pending });
    type(q(root, 'auth-email'), 'typed@example.com');
    type(q(root, 'auth-full-name'), 'Typed Name');
    resolvePreview({
      status: 'ok', operationName: 'North Pasture', invitedEmail: 'pete@example.com', invitedName: 'Pete Joseph', role: 'member',
    });
    await flush();
    expect(q(root, 'auth-email').value).toBe('typed@example.com');
    expect(q(root, 'auth-full-name').value).toBe('Typed Name');
    expect(q(root, 'invite-banner').textContent).toContain('North Pasture');
    q(root, 'auth-toggle').click();
    expect(q(root, 'auth-mode').textContent).toBe(t('auth.login'));
    expect(q(root, 'invite-banner').textContent).toContain('North Pasture');
    expect(q(root, 'auth-email').value).toBe('typed@example.com');
    q(root, 'auth-toggle').click();
    expect(q(root, 'auth-mode').textContent).toBe('Create your account');
    expect(q(root, 'auth-email').value).toBe('typed@example.com');
    expect(q(root, 'auth-full-name').value).toBe('Typed Name');
    expect(q(root, 'invite-helper').textContent).toContain('North Pasture');
  });

  it('invalid clears the stored token and offers Log In and Create account', async () => {
    sessionStorage.setItem('gtho_invite_token', TOKEN);
    const { root } = mount({ inviteToken: TOKEN, fetchInvitePreview: async () => ({ status: 'invalid' }) });
    await flush();
    expect(sessionStorage.getItem('gtho_invite_token')).toBeNull();
    expect(q(root, 'invite-invalid').textContent).toBe(t('members.inviteInvalid'));
    expect(q(root, 'invite-invalid-desc').textContent).toBe(t('members.inviteInvalidDesc'));
    expect(q(root, 'invite-invalid-login').textContent).toBe(t('auth.login'));
    expect(q(root, 'invite-invalid-signup').textContent).toBe('Create account');
    expect(q(root, 'invite-banner')).toBeNull();
    q(root, 'invite-invalid-signup').click();
    expect(q(root, 'invite-invalid')).toBeNull();
    expect(q(root, 'invite-banner')).toBeNull();
    expect(q(root, 'auth-mode').textContent).toBe(t('auth.signup'));
    fill(root);
    await submit(root);
    expect(auth.signUp.mock.calls[0][0].options).not.toHaveProperty('emailRedirectTo');
  });

  it('unavailable keeps the generic invited signup and still sends the invite on confirm', async () => {
    sessionStorage.setItem('gtho_invite_token', TOKEN);
    const { root } = mount({
      inviteToken: TOKEN,
      fetchInvitePreview: async () => { throw new Error('rpc down'); },
    });
    await flush();
    expect(q(root, 'invite-invalid')).toBeNull();
    expect(q(root, 'invite-banner').textContent).toBe(t('auth.invitedHeadingGeneric'));
    expect(q(root, 'auth-email').value).toBe('');
    expect(q(root, 'auth-email').disabled).toBe(false);
    expect(q(root, 'auth-full-name').value).toBe('');
    expect(sessionStorage.getItem('gtho_invite_token')).toBe(TOKEN);
    fill(root);
    await submit(root);
    const redirect = auth.signUp.mock.calls[0][0].options.emailRedirectTo;
    expect(redirect).toContain('?invite=' + TOKEN);
  });

  it('ok signup still puts the invite on emailRedirectTo', async () => {
    const { root } = mount({ inviteToken: TOKEN, fetchInvitePreview: async () => okPreview });
    await flush();
    fill(root);
    await submit(root);
    expect(auth.signUp.mock.calls[0][0].options.emailRedirectTo).toContain('?invite=' + TOKEN);
  });

  it('a preview that arrives after sign-in does not paint over the app', async () => {
    let resolvePreview;
    const pending = new Promise((resolve) => { resolvePreview = resolve; });
    const { root, onSuccess } = mount({ inviteToken: TOKEN, fetchInvitePreview: () => pending });
    q(root, 'auth-toggle').click();
    type(q(root, 'auth-email'), 'a@example.test');
    type(q(root, 'auth-password'), 'secret');
    q(root, 'auth-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(onSuccess).toHaveBeenCalled();
    const banner = q(root, 'invite-banner').textContent;
    resolvePreview(okPreview);
    await flush();
    expect(q(root, 'invite-banner').textContent).toBe(banner);
    expect(q(root, 'invite-banner').textContent).not.toContain('North Pasture');
  });
});

describe('getOperationNameForToken after claim', () => {
  function clientFor(member, op) {
    return {
      from(table) {
        const api = {
          select() { return api; },
          eq() { return api; },
          single: async () => {
            if (table === 'operation_members') return { data: member };
            if (table === 'operations') return { data: op };
            return { data: null };
          },
        };
        return api;
      },
    };
  }

  it('uses the preview name while the invite is still unclaimed', async () => {
    const name = await getOperationNameForToken(TOKEN, {
      isReleased: () => true,
      fetchInvitePreview: async () => ({ status: 'ok', operationName: 'North Pasture' }),
      supabase: { from() { throw new Error('RLS query should not run'); } },
    });
    expect(name).toBe('North Pasture');
  });

  it('falls through to the membership query when the preview has no row after claim', async () => {
    let previewCalls = 0;
    const name = await getOperationNameForToken(TOKEN, {
      isReleased: () => true,
      fetchInvitePreview: async () => { previewCalls += 1; return { status: 'invalid' }; },
      supabase: clientFor({ operation_id: 'op-1' }, { name: 'After Claim Farm' }),
    });
    expect(previewCalls).toBe(1);
    expect(name).toBe('After Claim Farm');
  });

  it('skips the preview when 74 is not released', async () => {
    let previewCalls = 0;
    const name = await getOperationNameForToken(TOKEN, {
      isReleased: () => false,
      fetchInvitePreview: async () => { previewCalls += 1; return { status: 'ok', operationName: 'Hidden' }; },
      supabase: clientFor({ operation_id: 'op-1' }, { name: 'RLS Farm' }),
    });
    expect(previewCalls).toBe(0);
    expect(name).toBe('RLS Farm');
  });
});

describe('074 SQL file', () => {
  const sql = readFileSync(path.join(ROOT, 'supabase/migrations/074_invite_landing_rpc.sql'), 'utf8');
  const rollback = readFileSync(path.join(ROOT, 'tests/sql/074-invite-landing-rollback.sql'), 'utf8');

  it('adds the preview, matches email without case, and does not widen grants or policies', () => {
    expect(sql).toContain("FILE ONLY until Tim's apply card with a verified backup.");
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_invite_preview(p_token uuid)');
    expect(sql).toContain('RETURNS TABLE(operation_name text, invited_email text, invited_name text, role text)');
    expect(sql).toContain("SET search_path TO ''");
    expect(sql).toContain("RAISE EXCEPTION 'get_invite_preview: not available to a connected assistant'");
    // The bot guard runs first inside get_invite_preview, before the NULL-token check.
    const previewBody = sql.slice(sql.indexOf('FUNCTION public.get_invite_preview'), sql.indexOf('REVOKE ALL ON FUNCTION public.get_invite_preview'));
    expect(previewBody).toContain('IF public.is_bot() THEN');
    expect(previewBody.indexOf('IF public.is_bot() THEN')).toBeLessThan(previewBody.indexOf('IF p_token IS NULL THEN'));
    const claimBody = sql.slice(sql.indexOf('FUNCTION public.claim_pending_invite'));
    expect(claimBody).toContain('IF public.is_bot() THEN');
    expect(sql).toContain('IF p_token IS NULL THEN');
    expect(sql).toContain('AND om.user_id IS NULL');
    expect(sql).toContain('AND om.accepted_at IS NULL');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.get_invite_preview(uuid) FROM PUBLIC;');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.get_invite_preview(uuid) TO anon, authenticated;');
    expect(sql).toContain('WHERE lower(email) = lower(p_email)');
    expect(sql).not.toContain('WHERE email = p_email');
    expect(sql).not.toContain('claim_invite_by_token');
    expect(sql).not.toMatch(/CREATE POLICY/i);
    expect(sql).not.toMatch(/ALTER TABLE/i);
    expect(sql).not.toMatch(/GRANT SELECT/i);
    expect(sql).not.toContain('GRANT EXECUTE ON FUNCTION public.claim_pending_invite');
    expect(sql).toContain('UPDATE public.operations SET schema_version = 74 WHERE schema_version < 74;');
  });

  it('rollback restores the 060 body and drops the preview', () => {
    expect(rollback).toContain('DROP FUNCTION IF EXISTS public.get_invite_preview(uuid)');
    expect(rollback).toContain('WHERE email = p_email');
    expect(rollback).toContain('UPDATE public.operations SET schema_version = 73 WHERE schema_version = 74;');
    expect(rollback).not.toContain('WHERE lower(email) = lower(p_email)');
  });
});
