/**
 * @file #437 PR D D1b-2 — the one-screen bootstrap for a guided sign-up (brief §3.1, Q-E3 A, T1).
 *
 * Asks only what must exist before the guided assistant can be authorized: operation name, farm
 * name (pre-filled with the operation name until edited), unit system, species and an optional
 * farm area. The time zone is read from the device and shown as a line with a Change link; it is
 * never silently UTC. It then calls the existing executeOnboarding(data) untouched (operation,
 * owner member, farm, farm settings, preferences, seeds, offline hold), exactly as the wizard does.
 * Reached only through chooseSetupScreen ('guided'); the wizard stays the fallback.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { executeOnboarding } from './index.js';
import { getUser } from '../auth/session.js';
import { isUserProfilesReleased } from '../../data/schema-release.js';
import { validateProfileAnswers } from '../profile/profile-rules.js';
import { emptyProfileAnswers, knownIdentity, renderProfileFields } from '../profile/profile-form.js';

const SPECIES = ['beef_cattle', 'dairy_cattle', 'sheep', 'goat'];
const SPECIES_LABEL = { beef_cattle: 'onboarding.beefCattle', dairy_cattle: 'onboarding.dairyCattle', sheep: 'onboarding.sheep', goat: 'onboarding.goat' };

/** The device time zone (Intl), or null when the device does not report one. */
export function deviceTimeZone(intl = globalThis.Intl) {
  try {
    const zone = intl?.DateTimeFormat?.().resolvedOptions?.().timeZone;
    return typeof zone === 'string' && zone ? zone : null;
  } catch {
    return null;
  }
}

/**
 * The bootstrap answers as executeOnboarding expects them, or {error} naming the first problem.
 * Signup hardening §4 (069 released): with `profile`, the About-you answers are checked too and returned
 * as data.profile (guided setup needs a complete profile, so the guided path asks them here as well).
 * @param {object} form
 * @param {{answers: object, identity: object|null} | null} [profile]
 * @returns {{data: object} | {error: string}}
 */
export function bootstrapData(form, profile = null) {
  const operationName = String(form.operationName ?? '').trim();
  const farmName = String(form.farmName ?? '').trim() || operationName;
  const timezone = String(form.timezone ?? '').trim();
  if (!operationName) return { error: 'onboarding.guided.operationNameRequired' };
  if (!farmName) return { error: 'onboarding.guided.farmNameRequired' };
  if (!timezone) return { error: 'onboarding.guided.timezoneRequired' };
  if (!['imperial', 'metric'].includes(form.unitSystem)) return { error: 'onboarding.guided.unitRequired' };
  const species = SPECIES.filter((s) => (form.species ?? []).includes(s));
  if (!species.length) return { error: 'onboarding.noSpecies' };
  const area = String(form.farmArea ?? '').trim();
  const data = { operationName, timezone, unitSystem: form.unitSystem, farmName, farmArea: area, species };
  if (profile) {
    const out = validateProfileAnswers(profile.answers, { role: 'owner', askIdentity: !profile.identity });
    if (out.error) return { error: out.error };
    data.profile = { ...(profile.identity ?? {}), ...out.row };
  }
  return { data };
}

/**
 * @param {HTMLElement} container
 * @param {{onComplete: Function, execute?: Function, intl?: object, profilesReleased?: boolean, user?: object}} opts
 */
export function renderGuidedBootstrap(container, { onComplete, execute = executeOnboarding, intl, profilesReleased, user } = {}) {
  const withProfile = profilesReleased ?? isUserProfilesReleased();
  const identity = withProfile ? knownIdentity(null, user ?? getUser()) : null;
  const profileAnswers = emptyProfileAnswers();
  const zone = deviceTimeZone(intl);
  const form = { operationName: '', farmName: '', farmNameEdited: false, unitSystem: 'imperial', species: [], farmArea: '', timezone: zone ?? '', editZone: !zone };
  let busy = false;

  const field = (key, attrs) => el('input', {
    type: 'text', className: 'auth-input', value: form[key], ...attrs,
    onInput: (e) => {
      form[key] = e.target.value;
      if (key === 'farmName') form.farmNameEdited = true;
      if (key === 'operationName' && !form.farmNameEdited) {
        form.farmName = e.target.value;
        const farm = container.querySelector('[data-testid="bootstrap-farm-name"]');
        if (farm) farm.value = form.farmName;
      }
    },
  });

  function render(errorKey = null) {
    clear(container);
    const status = el('div', { className: 'auth-info', 'data-testid': 'bootstrap-status' });
    const zoneLine = form.editZone
      ? field('timezone', { placeholder: t('onboarding.timezone'), 'data-testid': 'bootstrap-timezone' })
      : el('p', { className: 'form-hint', 'data-testid': 'bootstrap-timezone-line' }, [
        `${t('onboarding.timezone')}: `, el('span', { 'data-testid': 'bootstrap-timezone-value' }, [form.timezone]), ' ',
        el('button', { type: 'button', className: 'auth-toggle', 'data-testid': 'bootstrap-timezone-change', onClick: () => { form.editZone = true; render(); } }, [t('onboarding.guided.change')]),
      ]);
    container.appendChild(el('div', { className: 'onboarding', 'data-testid': 'onboarding-bootstrap' }, [
      el('div', { className: 'wizard-step' }, [
        el('h2', { className: 'wizard-step-title' }, [t('onboarding.guided.title')]),
        el('p', { className: 'form-hint' }, [t('onboarding.guided.intro')]),
        el('label', { className: 'form-label' }, [t('onboarding.operationName')]),
        field('operationName', { placeholder: t('onboarding.operationName'), 'data-testid': 'bootstrap-operation-name' }),
        el('label', { className: 'form-label' }, [t('onboarding.farmName')]),
        field('farmName', { placeholder: t('onboarding.farmName'), 'data-testid': 'bootstrap-farm-name' }),
        zoneLine,
        el('label', { className: 'form-label' }, [t('settings.unitSystem')]),
        el('div', { className: 'btn-row' }, ['imperial', 'metric'].map((u) => el('button', {
          type: 'button', className: `btn btn-sm ${form.unitSystem === u ? 'btn-green' : 'btn-outline'}`, 'data-testid': `bootstrap-unit-${u}`,
          onClick: () => { form.unitSystem = u; render(); },
        }, [t(`settings.${u}`)]))),
        el('label', { className: 'form-label' }, [t('onboarding.step3Title')]),
        el('div', { className: 'species-grid', 'data-testid': 'bootstrap-species-grid' }, SPECIES.map((s) => el('button', {
          type: 'button', className: `species-toggle${form.species.includes(s) ? ' selected' : ''}`, 'data-testid': `bootstrap-species-${s}`,
          onClick: () => { form.species = form.species.includes(s) ? form.species.filter((x) => x !== s) : [...form.species, s]; render(); },
        }, [t(SPECIES_LABEL[s])]))),
        el('label', { className: 'form-label' }, [t('onboarding.farmArea')]),
        el('input', {
          type: 'number', className: 'auth-input', value: form.farmArea, placeholder: t('onboarding.farmArea'), 'data-testid': 'bootstrap-farm-area',
          onInput: (e) => { form.farmArea = e.target.value; },
        }),
        el('p', { className: 'form-hint' }, [t('onboarding.farmAreaOptional')]),
        ...(withProfile ? [
          el('h3', { className: 'wizard-step-title', 'data-testid': 'bootstrap-profile-title' }, [t('profile.stepTitle')]),
          renderProfileFields(profileAnswers, { role: 'owner', askIdentity: !identity }),
        ] : []),
        el('div', { className: 'auth-error', 'data-testid': 'bootstrap-error' }, errorKey ? [t(errorKey)] : []),
        status,
        el('div', { className: 'btn-row wizard-actions' }, [
          el('button', {
            className: 'btn btn-green', 'data-testid': 'bootstrap-confirm', disabled: busy,
            onClick: async () => {
              if (busy) return;
              const out = bootstrapData(form, withProfile ? { answers: profileAnswers, identity } : null);
              if (out.error) { render(out.error); return; }
              busy = true;
              render();
              container.querySelector('[data-testid="bootstrap-status"]').textContent = t('onboarding.creating');
              try {
                await execute(out.data);
                onComplete?.();
              } catch {
                busy = false;
                render('error.generic');
              }
            },
          }, [t('action.confirm')]),
        ]),
      ]),
    ]));
  }

  render();
}
