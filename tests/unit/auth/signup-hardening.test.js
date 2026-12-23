/**
 * @file Signup hardening (brief SIGNUP_HARDENING_2026-12-14 §3, §9) — signup fields, Turnstile, the
 * check-email screen, and the invite carried through the confirmation email. Tests 1–8.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { setLocale, t } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';

const auth = vi.hoisted(() => ({
  resetPasswordForEmail: vi.fn(),
  onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
  getSession: vi.fn(async () => ({ data: { session: null } })),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
  resend: vi.fn(),
}));
vi.mock('../../../src/data/supabase-client.js', () => ({ supabase: { auth } }));

import { renderAuthOverlay } from '../../../src/features/auth/index.js';
import { signup, resendConfirmation } from '../../../src/features/auth/session.js';
import { createTurnstile } from '../../../src/features/auth/turnstile.js';
import {
  signupRedirectTo, readInviteFromSearch, hrefWithoutInviteSearch, extractInviteToken, clearInviteHash,
  claimInviteOnArrival,
} from '../../../src/features/auth/invite-claim.js';
import { validateSignupFields } from '../../../src/features/profile/profile-rules.js';

const TOKEN = '11111111-2222-4333-8444-555555555555';
const q = (root, id) => root.querySelector('[data-testid="' + id + '"]');
const type = (input, value) => { input.value = value; input.dispatchEvent(new Event('input')); };
const pick = (select, value) => { select.value = value; select.dispatchEvent(new Event('change')); };

beforeAll(() => setLocale('en', enLocale));
beforeEach(() => {
  document.body.innerHTML = '';
  auth.signUp.mockReset();
  auth.signInWithPassword.mockReset();
  auth.resend.mockReset();
});

function fakeCaptcha(token = 'tok-1') {
  const element = document.createElement('div');
  element.dataset.testid = 'auth-turnstile';
  const widget = { element, token, getToken: vi.fn(() => widget.token), reset: vi.fn() };
  return widget;
}

function mountSignup(opts = {}) {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const onSuccess = vi.fn();
  renderAuthOverlay(root, onSuccess, opts);
  // An invite token opens Create your account already. Toggle only from Log In.
  if (!q(root, 'auth-full-name')) q(root, 'auth-toggle').click();
  return { root, onSuccess };
}

function fill(root, { name = 'Tim Joseph', country = 'US', state = 'NC' } = {}) {
  type(q(root, 'auth-full-name'), name);
  pick(q(root, 'auth-country'), country);
  if (state) pick(q(root, 'auth-state'), state);
  type(q(root, 'auth-email'), 'new@example.test');
  type(q(root, 'auth-password'), 'correct horse battery');
  type(q(root, 'auth-confirm-password'), 'correct horse battery');
}

async function submit(root) {
  q(root, 'auth-form').dispatchEvent(new Event('submit', { cancelable: true }));
  await new Promise((r) => setTimeout(r, 0));
}

describe('test 1 — signup fields', () => {
  it('shows Full name and Country; State only for the United States', () => {
    const { root } = mountSignup({ createCaptcha: () => null });
    expect(q(root, 'auth-full-name')).not.toBeNull();
    expect(q(root, 'auth-country')).not.toBeNull();
    expect(q(root, 'auth-state-row').style.display).toBe('none');
    pick(q(root, 'auth-country'), 'US');
    expect(q(root, 'auth-state-row').style.display).toBe('');
    pick(q(root, 'auth-country'), 'IE');
    expect(q(root, 'auth-state-row').style.display).toBe('none');
    expect(q(root, 'auth-privacy-note').textContent).toBe(t('auth.privacyNote'));
    expect(q(root, 'auth-privacy-note').querySelector('a')).toBeNull();
  });

  it('blocks submit with a message when a required field is empty', async () => {
    for (const [fields, key] of [
      [{ name: '' }, 'auth.fullNameRequired'],
      [{ country: '', state: '' }, 'auth.countryRequired'],
      [{ state: '' }, 'auth.stateRequired'],
    ]) {
      document.body.innerHTML = '';
      const { root } = mountSignup({ createCaptcha: () => null });
      fill(root, fields);
      await submit(root);
      expect(q(root, 'auth-error').textContent).toBe(t(key));
    }
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it('validateSignupFields trims, caps and drops region outside the US', () => {
    expect(validateSignupFields({ fullName: '  Ann  Lee ', country: 'IE', region: 'NC' }))
      .toEqual({ data: { full_name: 'Ann Lee', country: 'IE', region: null } });
    expect(validateSignupFields({ fullName: 'A', country: 'ZZ' })).toEqual({ error: 'auth.countryRequired' });
    expect(validateSignupFields({ fullName: 'A', country: 'US', region: 'XX' })).toEqual({ error: 'auth.stateRequired' });
  });
});

describe('test 2 — signUp options', () => {
  it('passes data (full_name, country, region) and the captcha token', async () => {
    auth.signUp.mockResolvedValue({ data: { user: { id: 'u1' }, session: { access_token: 'x' } }, error: null });
    const widget = fakeCaptcha('turnstile-token');
    const { root, onSuccess } = mountSignup({ createCaptcha: () => widget });
    expect(q(root, 'auth-turnstile')).not.toBeNull();
    fill(root);
    await submit(root);
    expect(auth.signUp).toHaveBeenCalledTimes(1);
    const arg = auth.signUp.mock.calls[0][0];
    expect(arg.options.data).toEqual({ full_name: 'Tim Joseph', country: 'US', region: 'NC' });
    expect(arg.options.captchaToken).toBe('turnstile-token');
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('region is null outside the US', async () => {
    auth.signUp.mockResolvedValue({ data: { user: { id: 'u1' }, session: { access_token: 'x' } }, error: null });
    const { root } = mountSignup({ createCaptcha: () => null });
    fill(root, { country: 'CA', state: null });
    await submit(root);
    expect(auth.signUp.mock.calls[0][0].options.data).toEqual({ full_name: 'Tim Joseph', country: 'CA', region: null });
    expect(auth.signUp.mock.calls[0][0].options).not.toHaveProperty('captchaToken');
  });
});

describe('test 3 — Turnstile', () => {
  it('a failed submit resets the widget; no token blocks submit', async () => {
    auth.signUp.mockResolvedValue({ data: {}, error: { message: 'captcha failed' } });
    const widget = fakeCaptcha('tok');
    const { root } = mountSignup({ createCaptcha: () => widget });
    fill(root);
    await submit(root);
    expect(widget.reset).toHaveBeenCalled();
    widget.token = '';
    auth.signUp.mockClear();
    await submit(root);
    expect(q(root, 'auth-error').textContent).toBe(t('auth.captchaRequired'));
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it('a failed login resets the widget too', async () => {
    auth.signInWithPassword.mockResolvedValue({ data: {}, error: { message: 'bad' } });
    const widget = fakeCaptcha('tok');
    const root = document.createElement('div');
    renderAuthOverlay(root, vi.fn(), { createCaptcha: () => widget });
    type(q(root, 'auth-email'), 'a@example.test');
    type(q(root, 'auth-password'), 'pw');
    await submit(root);
    expect(auth.signInWithPassword.mock.calls[0][0].options).toEqual({ captchaToken: 'tok' });
    expect(widget.reset).toHaveBeenCalled();
  });

  it('without a site key the widget is inert and the form works as before', async () => {
    expect(createTurnstile({ siteKey: '' })).toBeNull();
    expect(createTurnstile()).toBeNull(); // no VITE_TURNSTILE_SITE_KEY in tests
    auth.signUp.mockResolvedValue({ data: { user: { id: 'u1' }, session: { access_token: 'x' } }, error: null });
    const { root } = mountSignup();
    expect(q(root, 'auth-turnstile')).toBeNull();
    fill(root);
    await submit(root);
    expect(auth.signUp).toHaveBeenCalledTimes(1);
  });

  it('the plain signup call is unchanged (no options object)', async () => {
    auth.signUp.mockResolvedValue({ data: { user: { id: 'u' }, session: null }, error: null });
    await signup('a@example.test', 'pw');
    expect(auth.signUp.mock.calls[0][0]).toEqual({ email: 'a@example.test', password: 'pw' });
  });
});

describe('test 4 — check-email screen', () => {
  it('no session: shows the check-email message and does not enter the app', async () => {
    auth.signUp.mockResolvedValue({ data: { user: { id: 'u1' }, session: null }, error: null });
    const { root, onSuccess } = mountSignup({ createCaptcha: () => null });
    fill(root);
    await submit(root);
    expect(q(root, 'auth-error').textContent).toBe(t('auth.checkEmail'));
    expect(t('auth.checkEmail')).toMatch(/check your email/i);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('resendConfirmation asks Supabase to resend the signup email', async () => {
    auth.resend.mockResolvedValue({ error: null });
    expect(await resendConfirmation('a@example.test', { captchaToken: 'c', emailRedirectTo: 'https://x.test/' })).toEqual({ error: null });
    expect(auth.resend).toHaveBeenCalledWith({ type: 'signup', email: 'a@example.test', options: { captchaToken: 'c', emailRedirectTo: 'https://x.test/' } });
  });
});

describe('test 5 — invite through the confirmation email', () => {
  it('signup from an invite passes emailRedirectTo with ?invite=; a plain signup passes none', async () => {
    auth.signUp.mockResolvedValue({ data: { user: { id: 'u1' }, session: null }, error: null });
    const invited = mountSignup({ createCaptcha: () => null, inviteToken: TOKEN });
    fill(invited.root);
    await submit(invited.root);
    const redirect = auth.signUp.mock.calls[0][0].options.emailRedirectTo;
    expect(readInviteFromSearch(redirect)).toBe(TOKEN);
    expect(new URL(redirect).hash).toBe('');
    document.body.innerHTML = '';
    const plain = mountSignup({ createCaptcha: () => null });
    fill(plain.root);
    await submit(plain.root);
    expect(auth.signUp.mock.calls[1][0].options).not.toHaveProperty('emailRedirectTo');
  });

  it('signupRedirectTo ignores a malformed token', () => {
    expect(signupRedirectTo('not-a-token', 'https://getthehayout.com')).toBeUndefined();
    expect(signupRedirectTo(TOKEN, 'https://getthehayout.com')).toBe('https://getthehayout.com/?invite=' + TOKEN);
  });
});

describe('test 6 — return on ?invite=', () => {
  it('reads the token from the query with empty sessionStorage, claims by token, and cleans the URL', async () => {
    sessionStorage.clear();
    history.replaceState(null, '', '/?invite=' + TOKEN + '#access_token=a&type=signup');
    expect(extractInviteToken()).toBe(TOKEN);
    const byToken = vi.fn(async () => ({ success: true }));
    const out = await claimInviteOnArrival(extractInviteToken(), { id: 'u1', email: 'a@example.test' }, {
      before: { status: 'none' }, byToken, byEmail: vi.fn(), lookup: vi.fn(),
    });
    expect(out.outcome).toBe('joined');
    expect(byToken).toHaveBeenCalledWith(TOKEN, 'u1');
    clearInviteHash();
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#access_token=a&type=signup');
    expect(hrefWithoutInviteSearch('https://x.test/?a=1&invite=' + TOKEN)).toBe('https://x.test/?a=1');
  });

  it('the #invite= hash still wins', () => {
    history.replaceState(null, '', '/#invite=' + TOKEN);
    expect(extractInviteToken()).toBe(TOKEN);
    history.replaceState(null, '', '/');
  });
});

describe('tests 7, 8 — invalid token, email-match fallback', () => {
  it('invalid token falls back to the email-match claim', async () => {
    const byEmail = vi.fn(async () => true);
    const lookup = vi.fn(async () => ({ status: 'member', operationId: 'op-1' }));
    const out = await claimInviteOnArrival(TOKEN, { id: 'u1', email: 'new@example.test' }, {
      before: { status: 'none' }, byToken: async () => ({ success: false }), byEmail, lookup,
    });
    expect(byEmail).toHaveBeenCalledWith('new@example.test', 'u1');
    expect(out).toEqual({ outcome: 'email-match', membership: { status: 'member', operationId: 'op-1' } });
  });

  it('no pending invite either: invalid (the caller shows the message, then the wizard)', async () => {
    const out = await claimInviteOnArrival(TOKEN, { id: 'u1', email: 'new@example.test' }, {
      before: { status: 'none' }, byToken: async () => ({ success: false }), byEmail: async () => false, lookup: vi.fn(),
    });
    expect(out.outcome).toBe('invalid');
  });

  it('already a member: already', async () => {
    const byEmail = vi.fn();
    const out = await claimInviteOnArrival(TOKEN, { id: 'u1', email: 'a@example.test' }, {
      before: { status: 'member', operationId: 'op' }, byToken: async () => ({ success: false }), byEmail, lookup: vi.fn(),
    });
    expect(out.outcome).toBe('already');
    expect(byEmail).not.toHaveBeenCalled();
  });
});
