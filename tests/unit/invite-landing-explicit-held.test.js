/**
 * Schema 74 is released by default. This file forces an EXPLICIT held set [74] at ceiling 74
 * and checks that the invite preview stays unavailable without calling get_invite_preview,
 * and that an invited visit keeps the generic Create your account.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';

vi.mock('../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return { ...actual, RELEASED_SCHEMA_VERSION: 74, HELD_SCHEMA_VERSIONS: [74] };
});

const auth = vi.hoisted(() => ({
  resetPasswordForEmail: vi.fn(),
  onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
  getSession: vi.fn(async () => ({ data: { session: null } })),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
  resend: vi.fn(),
}));
const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../src/data/supabase-client.js', () => ({ supabase: { auth, rpc } }));

import { renderAuthOverlay } from '../../src/features/auth/index.js';
import { fetchInvitePreview } from '../../src/features/auth/invite-claim.js';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, isInviteLandingReleased,
} from '../../src/data/schema-release.js';

const TOKEN = '11111111-2222-4333-8444-555555555555';
const q = (root, id) => root.querySelector('[data-testid="' + id + '"]');

beforeAll(() => setLocale('en', enLocale));
beforeEach(() => {
  document.body.innerHTML = '';
  sessionStorage.clear();
  rpc.mockReset();
});

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

describe('explicit held [74] gate', () => {
  it('with ceiling 74 and an explicit held set [74], the preview is unavailable and rpc is not called', async () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(74);
    expect(HELD_SCHEMA_VERSIONS).toEqual([74]);
    // Default arguments read the module's own bindings, which a vi.mock spread does not change,
    // so check the explicit pair and pass it as the gate.
    expect(isInviteLandingReleased(RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS)).toBe(false);
    const result = await fetchInvitePreview(TOKEN, {
      isReleased: () => isInviteLandingReleased(RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS),
    });
    expect(result).toEqual({ status: 'unavailable' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('an invited visit whose preview is unavailable keeps the generic Create your account', async () => {
    sessionStorage.setItem('gtho_invite_token', TOKEN);
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderAuthOverlay(root, vi.fn(), {
      inviteToken: TOKEN,
      createCaptcha: () => null,
      fetchInvitePreview: (token) => fetchInvitePreview(token, {
        isReleased: () => isInviteLandingReleased(RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS),
      }),
    });
    expect(q(root, 'auth-mode').textContent).toBe('Create your account');
    await flush();
    expect(rpc).not.toHaveBeenCalled();
    expect(q(root, 'invite-banner').textContent).toBe("You've been invited to join an operation");
    expect(q(root, 'invite-invalid')).toBeNull();
    expect(sessionStorage.getItem('gtho_invite_token')).toBe(TOKEN);
  });
});
