/**
 * @file Signup hardening (Refs OI-0342; brief §6.2, test 16) — the card shown where the guided-setup
 * Start or the Add file control would be, when the server's gate says no. Not confirmed: "Confirm your
 * email to use guided setup." with Resend confirmation email. Profile incomplete: "Tell us a bit about you
 * and your farm first." with a button that opens the profile questions. Cannot tell (offline, server
 * error): a retry line. Only guided setup and uploads are affected; the farm app is not (test 17).
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getUser, resendConfirmation } from '../auth/session.js';
import { createTurnstile } from '../auth/turnstile.js';
import { GATE_EMAIL_UNCONFIRMED, GATE_PROFILE_INCOMPLETE } from './profile-rules.js';
import { readOwnProfile } from './profile-store.js';
import { openProfileSheet } from './profile-prompt.js';

/**
 * @param {string} cause 'email-unconfirmed' | 'profile-incomplete' | 'profile-check-failed'
 * @param {{user?: object, role?: 'owner'|'member', onChanged?: () => void, resend?: Function,
 *          openSheet?: Function, read?: Function, createCaptcha?: Function}} [deps]
 * @returns {HTMLElement}
 */
export function renderProfileGateCard(cause, deps = {}) {
  const user = deps.user ?? getUser();
  const role = deps.role ?? 'owner';
  const status = el('div', { className: 'form-hint', 'data-testid': 'profile-gate-status', role: 'status' });
  const card = el('div', { className: 'card guided-gate-card', 'data-testid': 'profile-gate-card', dataset: { cause: String(cause) } });

  if (cause === GATE_EMAIL_UNCONFIRMED) {
    const captcha = (deps.createCaptcha ?? createTurnstile)();
    const resend = deps.resend ?? resendConfirmation;
    const button = el('button', { type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'profile-gate-resend' }, [t('profile.gate.resend')]);
    button.addEventListener('click', async () => {
      clear(status);
      const captchaToken = captcha ? captcha.getToken() : undefined;
      if (captcha && !captchaToken) { status.textContent = t('auth.captchaRequired'); return; }
      button.disabled = true;
      const { error } = await resend(user?.email, captchaToken ? { captchaToken } : {});
      captcha?.reset();
      button.disabled = false;
      status.textContent = t(error ? 'profile.gate.resendFailed' : 'profile.gate.resendSent');
    });
    card.append(el('p', {}, [t('profile.gate.emailUnconfirmed')]), ...(captcha ? [captcha.element] : []), button, status);
    return card;
  }

  if (cause === GATE_PROFILE_INCOMPLETE) {
    const read = deps.read ?? readOwnProfile;
    const openSheet = deps.openSheet ?? openProfileSheet;
    const button = el('button', { type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'profile-gate-open' }, [t('profile.gate.tellUs')]);
    button.addEventListener('click', async () => {
      const profile = await Promise.resolve().then(() => read(user?.id)).catch(() => null);
      openSheet({ user, role, profile, allowLater: false, onDone: () => deps.onChanged?.() });
    });
    card.append(el('p', {}, [t('profile.gate.profileIncomplete')]), button, status);
    return card;
  }

  const retry = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'profile-gate-retry', onClick: () => deps.onChanged?.() }, [t('profile.gate.retry')]);
  card.append(el('p', {}, [t('profile.gate.checkFailed')]), retry);
  return card;
}
