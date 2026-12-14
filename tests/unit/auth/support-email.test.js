/** @file Auth screens show a support line with a mailto link (brief AUTH_SUPPORT_EMAIL_2026-12-14, Tim t2440u / t2441u). */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import { renderAuthOverlay, renderChangePassword } from '../../../src/features/auth/index.js';
import { SUPPORT_EMAIL } from '../../../src/features/auth/support.js';

vi.mock('../../../src/features/auth/session.js', () => ({
  login: vi.fn(), signup: vi.fn(), logout: vi.fn(), requestPasswordReset: vi.fn(), updatePassword: vi.fn(),
  BOT_LOGIN_REFUSED: 'bot-login-refused',
}));

beforeAll(() => setLocale('en', enLocale));
beforeEach(() => { document.body.innerHTML = ''; });

function mountOverlay() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  renderAuthOverlay(container, () => {}, { createCaptcha: () => null });
  return container;
}

function expectSupportLine(container) {
  const lines = container.querySelectorAll('[data-testid="auth-support"]');
  expect(lines).toHaveLength(1);
  const line = lines[0];
  expect(line.textContent).toBe('Need help? Email help@getthehayout.com');
  const link = line.querySelector('a');
  expect(link.getAttribute('href')).toBe('mailto:help@getthehayout.com');
  expect(link.textContent).toBe('help@getthehayout.com');
  // Placed below the form (and its mode toggle) and above the build stamp, inside the card.
  const form = container.querySelector('[data-testid="auth-form"]');
  const stamp = container.querySelector('[data-testid="header-build-stamp"]');
  expect(form.contains(line)).toBe(false);
  expect(form.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(line.compareDocumentPosition(stamp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(line.closest('.auth-card')).toBeTruthy();
}

describe('auth support line', () => {
  it('SUPPORT_EMAIL is the one address constant', () => {
    expect(SUPPORT_EMAIL).toBe('help@getthehayout.com');
  });

  it('shows on Log In with the mailto link', () => {
    const container = mountOverlay();
    expect(container.querySelector('[data-testid="auth-mode"]').textContent).toBe('Log In');
    expectSupportLine(container);
  });

  it('shows on Sign Up with the mailto link', () => {
    const container = mountOverlay();
    container.querySelector('[data-testid="auth-toggle"]').click();
    expect(container.querySelector('[data-testid="auth-mode"]').textContent).toBe('Sign Up');
    expectSupportLine(container);
  });

  it('shows on Forgot password with the mailto link', () => {
    const container = mountOverlay();
    container.querySelector('[data-testid="auth-forgot"]').click();
    expect(container.querySelector('[data-testid="auth-mode"]').textContent).toBe('Reset password');
    expectSupportLine(container);
  });

  it('is not added to the change-password screen (the brief covers the three auth modes only)', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    renderChangePassword(container, () => {});
    expect(container.querySelector('[data-testid="auth-support"]')).toBeNull();
  });

  it('en.json carries auth.supportPrompt with the address left to the code', () => {
    expect(enLocale.auth.supportPrompt).toBe('Need help? Email {email}');
    expect(enLocale.auth.supportPrompt).not.toContain('help@');
  });
});
