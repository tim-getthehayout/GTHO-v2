/** @file Auth screen — login, signup, password reset request, and change password */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { buildStampLabel } from '../../ui/build-stamp.js';
import { login, signup, logout, requestPasswordReset, updatePassword, BOT_LOGIN_REFUSED } from './session.js';
import { clearPasswordRecovery } from './recovery.js';
import { createTurnstile } from './turnstile.js';
import { signupRedirectTo, isInviteUuid, fetchInvitePreview } from './invite-claim.js';
import { validateSignupFields, NAME_MAX } from '../profile/profile-rules.js';
import { countryOptions, US_STATES } from '../profile/regions.js';
import { SUPPORT_EMAIL } from './support.js';

/**
 * "Need help? Email help@getthehayout.com": the address is a mailto link inside the translated
 * sentence. The address is a constant, not part of the translation.
 * @returns {HTMLElement}
 */
function supportLine() {
  const marker = '\u0001';
  const [before, after = ''] = t('auth.supportPrompt', { email: marker }).split(marker);
  return el('p', { className: 'auth-support', 'data-testid': 'auth-support' }, [
    before,
    el('a', { href: 'mailto:' + SUPPORT_EMAIL, className: 'auth-support-link' }, [SUPPORT_EMAIL]),
    after,
  ]);
}

/**
 * Shared card chrome. The build stamp matches the authenticated header.
 * The header is not mounted while this overlay is showing.
 *
 * @param {string} subtitle
 * @param {HTMLElement} body
 * @param {{ support?: boolean, before?: HTMLElement|null, afterSubtitle?: HTMLElement|null }} [opts]
 *   support: add the help line below the body (Log In, Sign Up, Forgot password).
 *   before: invite banner above the subtitle. afterSubtitle: helper under the subtitle.
 * @returns {HTMLElement}
 */
function authCard(subtitle, body, { support = false, before = null, afterSubtitle = null } = {}) {
  const card = [
    el('h1', { className: 'auth-title', 'data-testid': 'auth-title' }, [t('app.name')]),
  ];
  if (before) card.push(before);
  card.push(el('h2', { className: 'auth-subtitle', 'data-testid': 'auth-mode' }, [subtitle]));
  if (afterSubtitle) card.push(afterSubtitle);
  card.push(body);
  if (support) card.push(supportLine());
  card.push(el('span', {
    className: 'header-build-stamp',
    'data-testid': 'header-build-stamp',
  }, [buildStampLabel()]));
  return el('div', { className: 'auth-overlay', 'data-testid': 'auth-overlay' }, [
    el('div', { className: 'auth-card' }, card),
  ]);
}

/**
 * Render the auth overlay into the given container.
 * Signup hardening (brief §3): signup asks Full name, Country and (US only) State before the email and
 * password, sends them as auth metadata, and shows the Turnstile check above the submit button once the
 * site key is configured (on login and reset too, because Supabase captcha protection covers all three).
 * A signup from an invite link sends emailRedirectTo with the invite (§9).
 * @param {HTMLElement} container
 * @param {Function} onSuccess - Called with user after successful auth
 * @param {{inviteToken?: string|null, createCaptcha?: () => ({element: HTMLElement, getToken: Function, reset: Function} | null)}} [opts]
 */
export function renderAuthOverlay(container, onSuccess, opts = {}) {
  const inviteToken = isInviteUuid(opts.inviteToken) ? opts.inviteToken : null;
  // A real invite opens Create your account. Anything else stays on Log In.
  let mode = inviteToken ? 'signup' : 'login'; // 'login' | 'signup' | 'forgot'
  // pending: token present, preview not applied (also the generic held/unavailable view).
  // active: preview returned a farm. invalid: dead link. none: no token, or the visitor left the invalid screen.
  let inviteState = inviteToken ? 'pending' : 'none';
  /** @type {{ operationName?: string, invitedEmail?: string, invitedName?: string }|null} */
  let preview = null;
  // Email survives signup ↔ login. touched means the visitor typed, so a late preview must not overwrite it.
  const emailDraft = { value: '', touched: false };
  const createCaptcha = opts.createCaptcha ?? createTurnstile;
  /** The current form's Turnstile widget, or null (inert, no site key). */
  let captcha = null;
  // Signup answers survive a re-render (mode toggles rebuild the form).
  const signupForm = { fullName: '', country: '', region: '' };
  // Set false once sign-in succeeds so a late preview cannot paint the auth card over the app.
  let alive = true;
  let previewStarted = false;

  function finish(user) {
    alive = false;
    onSuccess(user);
  }

  function invitedPresentation() {
    return inviteState === 'pending' || inviteState === 'active';
  }

  function farmName() {
    return inviteState === 'active' && preview?.operationName ? preview.operationName : '';
  }

  /** Pending and active still carry the token. Invalid and none do not. */
  function redirectToken() {
    if (inviteState === 'invalid' || inviteState === 'none') return undefined;
    return inviteToken;
  }

  function render() {
    if (!alive) return;
    clear(container);
    if (inviteState === 'invalid') {
      container.appendChild(invalidInviteCard());
      return;
    }
    const name = farmName();
    const subtitle = mode === 'login'
      ? t('auth.login')
      : mode === 'signup'
        ? (invitedPresentation() ? t('auth.invitedSignupSubtitle') : t('auth.signup'))
        : t('auth.resetTitle');
    const body = mode === 'forgot' ? buildForgotForm() : buildForm();
    const before = invitedPresentation()
      ? el('div', { className: 'invite-banner', 'data-testid': 'invite-banner' }, [
        name ? t('auth.invitedHeading', { farmName: name }) : t('auth.invitedHeadingGeneric'),
      ])
      : null;
    const afterSubtitle = invitedPresentation() && mode === 'signup'
      ? el('div', {}, [
        el('p', { className: 'form-hint', 'data-testid': 'invite-helper' }, [
          name ? t('auth.invitedHelper', { farmName: name }) : t('auth.invitedHelperGeneric'),
        ]),
        el('p', { className: 'form-hint', 'data-testid': 'invite-confirm-note' }, [t('auth.invitedConfirmNote')]),
      ])
      : null;
    container.appendChild(authCard(subtitle, body, { support: true, before, afterSubtitle }));
  }

  function invalidInviteCard() {
    return el('div', { className: 'auth-overlay', 'data-testid': 'auth-overlay' }, [
      el('div', { className: 'auth-card' }, [
        el('h1', { className: 'auth-title', 'data-testid': 'auth-title' }, [t('app.name')]),
        el('h2', { className: 'auth-subtitle', 'data-testid': 'invite-invalid' }, [t('members.inviteInvalid')]),
        el('p', { 'data-testid': 'invite-invalid-desc' }, [t('members.inviteInvalidDesc')]),
        el('button', {
          className: 'btn btn-green auth-submit',
          type: 'button',
          'data-testid': 'invite-invalid-login',
          onClick: () => { inviteState = 'none'; mode = 'login'; render(); },
        }, [t('auth.login')]),
        el('div', {}, [el('button', {
          className: 'auth-toggle',
          type: 'button',
          'data-testid': 'invite-invalid-signup',
          onClick: () => { inviteState = 'none'; mode = 'signup'; render(); },
        }, [t('auth.createAccount')])]),
        el('span', {
          className: 'header-build-stamp',
          'data-testid': 'header-build-stamp',
        }, [buildStampLabel()]),
      ]),
    ]);
  }

  function applyPreview(result) {
    if (!alive || !inviteToken) return;
    if (inviteState === 'none' || inviteState === 'invalid') return;
    const status = result && result.status;
    if (status === 'ok') {
      inviteState = 'active';
      preview = result;
      if (!emailDraft.touched && emailDraft.value === '' && result.invitedEmail) {
        emailDraft.value = result.invitedEmail;
      }
      if (!signupForm.fullName && result.invitedName) signupForm.fullName = result.invitedName;
      render();
      return;
    }
    if (status === 'invalid') {
      inviteState = 'invalid';
      try { sessionStorage.removeItem('gtho_invite_token'); } catch { /* storage blocked */ }
      render();
      return;
    }
    // unavailable (held, schema below 74, unconfigured, RPC error): keep the generic
    // invited signup already on screen. Do not paint an invalid error, and do not
    // re-render (that would drop focus and a captcha the visitor already started).
  }

  function loadPreview() {
    if (previewStarted || !inviteToken) return;
    previewStarted = true;
    const run = typeof opts.fetchInvitePreview === 'function'
      ? opts.fetchInvitePreview(inviteToken)
      : fetchInvitePreview(inviteToken);
    Promise.resolve(run).then(
      (result) => applyPreview(result),
      () => applyPreview({ status: 'unavailable' }),
    );
  }

  function buildSignupFields() {
    const nameInput = el('input', {
      type: 'text', className: 'auth-input', placeholder: t('auth.fullName'), value: signupForm.fullName,
      'data-testid': 'auth-full-name', autocomplete: 'name', maxlength: String(NAME_MAX),
      onInput: (e) => { signupForm.fullName = e.target.value; },
    });
    const stateSelect = el('select', {
      className: 'auth-input', 'data-testid': 'auth-state', 'aria-label': t('auth.state'),
      onChange: (e) => { signupForm.region = e.target.value; },
    }, [
      el('option', { value: '' }, [t('auth.selectState')]),
      ...US_STATES.map((s) => el('option', { value: s.code }, [s.name])),
    ]);
    stateSelect.value = signupForm.region;
    const stateRow = el('div', { 'data-testid': 'auth-state-row', style: { display: signupForm.country === 'US' ? '' : 'none' } }, [stateSelect]);
    const countrySelect = el('select', {
      className: 'auth-input', 'data-testid': 'auth-country', 'aria-label': t('auth.country'),
      onChange: (e) => {
        signupForm.country = e.target.value;
        if (signupForm.country !== 'US') { signupForm.region = ''; stateSelect.value = ''; }
        stateRow.style.display = signupForm.country === 'US' ? '' : 'none';
      },
    }, [
      el('option', { value: '' }, [t('auth.selectCountry')]),
      ...countryOptions().map((c) => el('option', { value: c.code }, [c.name])),
    ]);
    countrySelect.value = signupForm.country;
    return [nameInput, countrySelect, stateRow];
  }

  function buildForm() {
    captcha = createCaptcha();
    const emailInput = el('input', {
      type: 'email',
      className: 'auth-input',
      placeholder: t('auth.email'),
      'data-testid': 'auth-email',
      autocomplete: 'email',
      value: emailDraft.value,
      onInput: (e) => { emailDraft.value = e.target.value; emailDraft.touched = true; },
    });

    const passwordInput = el('input', {
      type: 'password',
      className: 'auth-input',
      placeholder: t('auth.password'),
      'data-testid': 'auth-password',
      autocomplete: mode === 'login' ? 'current-password' : 'new-password',
    });

    const confirmInput = mode === 'signup'
      ? el('input', {
        type: 'password',
        className: 'auth-input',
        placeholder: t('auth.confirmPassword'),
        'data-testid': 'auth-confirm-password',
        autocomplete: 'new-password',
      })
      : null;

    const errorEl = el('div', {
      className: 'auth-error',
      'data-testid': 'auth-error',
    });

    const submitBtn = el('button', {
      className: 'btn btn-green auth-submit',
      type: 'button',
      'data-testid': 'auth-submit',
      onClick: () => handleSubmit(emailInput, passwordInput, confirmInput, errorEl, submitBtn),
    }, [mode === 'login' ? t('auth.login') : t('auth.signup')]);

    const forgotBtn = mode === 'login'
      ? el('button', {
        className: 'auth-toggle',
        type: 'button',
        'data-testid': 'auth-forgot',
        onClick: () => {
          mode = 'forgot';
          render();
        },
      }, [t('auth.forgotPassword')])
      : null;

    const toggleBtn = el('button', {
      className: 'auth-toggle',
      type: 'button',
      'data-testid': 'auth-toggle',
      onClick: () => {
        mode = mode === 'login' ? 'signup' : 'login';
        render();
      },
    }, [mode === 'login' ? t('auth.switchToSignup') : t('auth.switchToLogin')]);

    const children = mode === 'signup' ? buildSignupFields() : [];
    children.push(emailInput, passwordInput);
    if (confirmInput) children.push(confirmInput);
    if (captcha) children.push(captcha.element);
    children.push(errorEl, submitBtn);
    if (forgotBtn) children.push(forgotBtn);
    children.push(toggleBtn);
    // §3.6: the privacy line under the signup form. No privacy page exists yet, so plain text, no link.
    if (mode === 'signup') children.push(el('p', { className: 'form-hint auth-privacy-note', 'data-testid': 'auth-privacy-note' }, [t('auth.privacyNote')]));

    return el('form', {
      className: 'auth-form',
      'data-testid': 'auth-form',
      onSubmit: (e) => {
        e.preventDefault();
        handleSubmit(emailInput, passwordInput, confirmInput, errorEl, submitBtn);
      },
    }, children);
  }

  function buildForgotForm() {
    captcha = createCaptcha();
    const emailInput = el('input', {
      type: 'email',
      className: 'auth-input',
      placeholder: t('auth.email'),
      'data-testid': 'auth-email',
      autocomplete: 'email',
      value: emailDraft.value,
      onInput: (e) => { emailDraft.value = e.target.value; emailDraft.touched = true; },
    });

    const errorEl = el('div', {
      className: 'auth-error',
      'data-testid': 'auth-error',
    });

    const submitBtn = el('button', {
      className: 'btn btn-green auth-submit',
      type: 'button',
      'data-testid': 'auth-forgot-submit',
      onClick: () => handleForgot(emailInput, errorEl, submitBtn),
    }, [t('auth.sendResetLink')]);

    const backBtn = el('button', {
      className: 'auth-toggle',
      type: 'button',
      'data-testid': 'auth-back-to-login',
      onClick: () => {
        mode = 'login';
        render();
      },
    }, [t('auth.backToLogin')]);

    return el('form', {
      className: 'auth-form',
      'data-testid': 'auth-form',
      onSubmit: (e) => {
        e.preventDefault();
        handleForgot(emailInput, errorEl, submitBtn);
      },
    }, [emailInput, ...(captcha ? [captcha.element] : []), errorEl, submitBtn, backBtn]);
  }

  async function handleForgot(emailInput, errorEl, submitBtn) {
    const email = emailInput.value.trim();
    clear(errorEl);
    errorEl.className = 'auth-error';

    if (!email) {
      errorEl.appendChild(el('span', {}, [t('error.generic')]));
      return;
    }

    const captchaToken = captcha ? captcha.getToken() : undefined;
    if (captcha && !captchaToken) {
      errorEl.appendChild(el('span', {}, [t('auth.captchaRequired')]));
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = t('auth.sendingReset');

    const { error } = await requestPasswordReset(email, captchaToken ? { captchaToken } : undefined);
    captcha?.reset(); // single-use token
    clear(errorEl);
    if (error) {
      errorEl.appendChild(el('span', {}, [t('auth.resetFailed')]));
      submitBtn.disabled = false;
      submitBtn.textContent = t('auth.sendResetLink');
      return;
    }

    errorEl.className = 'auth-info';
    errorEl.appendChild(el('span', {}, [t('auth.resetEmailSent')]));
    submitBtn.disabled = false;
    submitBtn.textContent = t('auth.sendResetLink');
  }

  async function handleSubmit(emailInput, passwordInput, confirmInput, errorEl, submitBtn) {
    const email = emailInput.value.trim();
    const password = passwordInput.value;

    clear(errorEl);

    if (!email || !password) {
      errorEl.appendChild(el('span', {}, [t('error.generic')]));
      return;
    }

    let metadata = null;
    if (mode === 'signup') {
      const fields = validateSignupFields(signupForm);
      if (fields.error) {
        errorEl.appendChild(el('span', {}, [t(fields.error)]));
        return;
      }
      metadata = fields.data;
      const confirm = confirmInput?.value;
      if (password !== confirm) {
        errorEl.appendChild(el('span', {}, [t('auth.passwordMismatch')]));
        return;
      }
    }

    const captchaToken = captcha ? captcha.getToken() : undefined;
    if (captcha && !captchaToken) {
      errorEl.appendChild(el('span', {}, [t('auth.captchaRequired')]));
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = mode === 'login' ? t('auth.loggingIn') : t('auth.signingUp');

    if (mode === 'login') {
      const { user, error } = await login(email, password, captchaToken ? { captchaToken } : undefined);
      if (error) {
        captcha?.reset(); // §3.2: single-use; a failed submit needs a fresh check
        clear(errorEl);
        errorEl.appendChild(el('span', {}, [error === BOT_LOGIN_REFUSED ? t('auth.botLoginRefused') : t('auth.loginFailed')]));
        submitBtn.disabled = false;
        submitBtn.textContent = t('auth.login');
      } else {
        finish(user);
      }
    } else {
      const { user, error, needsConfirmation } = await signup(email, password, {
        data: metadata,
        captchaToken,
        emailRedirectTo: signupRedirectTo(redirectToken()),
      });
      if (error) {
        captcha?.reset(); // §3.2: single-use; a failed submit needs a fresh check
        clear(errorEl);
        errorEl.appendChild(el('span', {}, [t('auth.signupFailed', { error })]));
        submitBtn.disabled = false;
        submitBtn.textContent = t('auth.signup');
      } else if (needsConfirmation) {
        captcha?.reset();
        clear(errorEl);
        errorEl.className = 'auth-info';
        errorEl.appendChild(el('span', {}, [t('auth.checkEmail')]));
        submitBtn.disabled = false;
        submitBtn.textContent = t('auth.signup');
      } else {
        finish(user);
      }
    }
  }

  render();
  loadPreview();
}

/**
 * Change-password screen for a recovery session.
 * The session is already signed in. This is the forgot-password path: new
 * password and confirmation only. The current password is not collected.
 * Success clears the recovery flag and calls onSuccess so boot can open the
 * app without signing out.
 * Cancel abandons the reset: signs out, clears the recovery flag, and
 * shows the login screen. The recovery session is ended.
 *
 * @param {HTMLElement} container
 * @param {Function} onSuccess - Called with user after the password is updated
 * @param {Function} [onCancel] - Called after sign-out. Boot uses this to show login.
 */
export function renderChangePassword(container, onSuccess, onCancel) {
  const passwordInput = el('input', {
    type: 'password',
    className: 'auth-input',
    placeholder: t('auth.newPassword'),
    'data-testid': 'auth-new-password',
    autocomplete: 'new-password',
  });

  const confirmInput = el('input', {
    type: 'password',
    className: 'auth-input',
    placeholder: t('auth.confirmPassword'),
    'data-testid': 'auth-confirm-password',
    autocomplete: 'new-password',
  });

  const errorEl = el('div', {
    className: 'auth-error',
    'data-testid': 'auth-error',
  });

  const submitBtn = el('button', {
    className: 'btn btn-green auth-submit',
    type: 'button',
    'data-testid': 'auth-change-submit',
    onClick: () => submit(),
  }, [t('auth.changePasswordSubmit')]);

  const cancelBtn = el('button', {
    className: 'auth-toggle',
    type: 'button',
    'data-testid': 'auth-change-cancel',
    onClick: () => cancel(),
  }, [t('auth.cancel')]);

  async function submit() {
    const password = passwordInput.value;
    const confirm = confirmInput.value;
    clear(errorEl);
    errorEl.className = 'auth-error';

    if (!password) {
      errorEl.appendChild(el('span', {}, [t('error.generic')]));
      return;
    }

    if (password !== confirm) {
      errorEl.appendChild(el('span', {}, [t('auth.passwordMismatch')]));
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = t('auth.changingPassword');

    const { user, error } = await updatePassword(password);
    if (error) {
      clear(errorEl);
      errorEl.appendChild(el('span', {}, [t('auth.passwordUpdateFailed', { error })]));
      submitBtn.disabled = false;
      submitBtn.textContent = t('auth.changePasswordSubmit');
      return;
    }

    clearPasswordRecovery();
    onSuccess(user);
  }

  async function cancel() {
    cancelBtn.disabled = true;
    await logout();
    clearPasswordRecovery();
    clear(container);
    // Login screen for this tab. A later login() notifies onAuthChange, which
    // opens the app. Boot's onCancel mounts the usual login overlay in its place.
    renderAuthOverlay(container, () => {});
    if (typeof onCancel === 'function') onCancel();
  }

  const form = el('form', {
    className: 'auth-form',
    'data-testid': 'auth-change-password',
    onSubmit: (e) => {
      e.preventDefault();
      submit();
    },
  }, [passwordInput, confirmInput, errorEl, submitBtn, cancelBtn]);

  clear(container);
  container.appendChild(authCard(t('auth.changePassword'), form));
}
