/**
 * @file Signup hardening (Refs OI-0342; brief §4) — the profile questions, shared by the first-run wizard's
 * "About you" step, the guided-setup bootstrap, the one-time prompt and the gate card's sheet. How found,
 * intended use and (owners) herd size are required; phone and (owners) website optional. Name, country
 * and state are asked only when the signup metadata lacks them (askIdentity). Built with el() only; the
 * answers live in the caller's state object so a re-render keeps them.
 */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { HOW_HEARD, INTENDED_USE, HERD_SIZE_BANDS, NAME_MAX, OTHER_MAX, PHONE_MAX, WEBSITE_MAX, cleanText, profileFromMetadata } from './profile-rules.js';
import { countryOptions, US_STATES, isCountryCode, isUsStateCode } from './regions.js';

/** An empty answers object. */
export function emptyProfileAnswers() {
  return { fullName: '', country: '', region: '', howHeard: '', howHeardOther: '', intendedUse: '', herdSizeBand: '', phone: '', website: '' };
}

/**
 * Name, country and (US) state known from the stored row or the signup metadata, in row column names;
 * null when any required one is missing (then the questions ask them).
 */
export function knownIdentity(profile, user) {
  const meta = profileFromMetadata(user?.user_metadata);
  const fullName = cleanText(profile?.full_name, NAME_MAX) || meta.full_name || '';
  const country = isCountryCode(profile?.country) ? profile.country : (meta.country ?? '');
  const region = isUsStateCode(profile?.region) ? profile.region : (meta.region ?? null);
  if (!fullName || !isCountryCode(country) || (country === 'US' && !isUsStateCode(region))) return null;
  return { full_name: fullName, country, region: country === 'US' ? region : null };
}

function select(testId, labelKey, options, value, onChange) {
  const node = el('select', { className: 'auth-input', 'data-testid': testId, 'aria-label': t(labelKey), onChange: (e) => onChange(e.target.value) }, [
    el('option', { value: '' }, [t('profile.choose')]),
    ...options.map(([v, label]) => el('option', { value: v }, [label])),
  ]);
  node.value = value ?? '';
  return node;
}

function text(testId, labelKey, value, max, onInput, type = 'text') {
  return el('input', { type, className: 'auth-input', 'data-testid': testId, placeholder: t(labelKey), value: value ?? '', maxlength: String(max), onInput: (e) => onInput(e.target.value) });
}

/**
 * @param {object} answers mutable answers (emptyProfileAnswers shape)
 * @param {{role?: 'owner'|'member', askIdentity?: boolean}} [opts]
 * @returns {HTMLElement}
 */
export function renderProfileFields(answers, { role = 'owner', askIdentity = false } = {}) {
  const owner = role === 'owner';
  const parts = [];
  if (askIdentity) {
    const stateSel = select('profile-state', 'auth.state', US_STATES.map((s) => [s.code, s.name]), answers.region, (v) => { answers.region = v; });
    const stateRow = el('div', { 'data-testid': 'profile-state-row', style: { display: answers.country === 'US' ? '' : 'none' } }, [el('label', { className: 'form-label' }, [t('auth.state')]), stateSel]);
    parts.push(
      el('label', { className: 'form-label' }, [t('auth.fullName')]),
      text('profile-full-name', 'auth.fullName', answers.fullName, NAME_MAX, (v) => { answers.fullName = v; }),
      el('label', { className: 'form-label' }, [t('auth.country')]),
      select('profile-country', 'auth.country', countryOptions().map((c) => [c.code, c.name]), answers.country, (v) => {
        answers.country = v;
        if (v !== 'US') { answers.region = ''; stateSel.value = ''; }
        stateRow.style.display = v === 'US' ? '' : 'none';
      }),
      stateRow,
    );
  }
  const otherInput = text('profile-how-heard-other', 'profile.howHeardOther', answers.howHeardOther, OTHER_MAX, (v) => { answers.howHeardOther = v; });
  const otherRow = el('div', { 'data-testid': 'profile-how-heard-other-row', style: { display: answers.howHeard === 'other' ? '' : 'none' } }, [otherInput]);
  parts.push(
    el('label', { className: 'form-label' }, [t('profile.howHeardLabel')]),
    select('profile-how-heard', 'profile.howHeardLabel', HOW_HEARD.map((v) => [v, t('profile.howHeard.' + v)]), answers.howHeard, (v) => {
      answers.howHeard = v;
      otherRow.style.display = v === 'other' ? '' : 'none';
    }),
    otherRow,
    el('label', { className: 'form-label' }, [t('profile.intendedUseLabel')]),
    select('profile-intended-use', 'profile.intendedUseLabel', INTENDED_USE.map((v) => [v, t('profile.intendedUse.' + v)]), answers.intendedUse, (v) => { answers.intendedUse = v; }),
  );
  if (owner) {
    parts.push(
      el('label', { className: 'form-label' }, [t('profile.herdSizeLabel')]),
      select('profile-herd-size', 'profile.herdSizeLabel', HERD_SIZE_BANDS.map((v) => [v, t('profile.herdSize.' + v)]), answers.herdSizeBand, (v) => { answers.herdSizeBand = v; }),
    );
  }
  parts.push(
    el('label', { className: 'form-label' }, [t('profile.phoneLabel')]),
    text('profile-phone', 'profile.phoneLabel', answers.phone, PHONE_MAX, (v) => { answers.phone = v; }, 'tel'),
  );
  if (owner) {
    parts.push(
      el('label', { className: 'form-label' }, [t('profile.websiteLabel')]),
      text('profile-website', 'profile.websiteLabel', answers.website, WEBSITE_MAX, (v) => { answers.website = v; }, 'url'),
    );
  }
  return el('div', { className: 'profile-fields', 'data-testid': 'profile-fields' }, parts);
}

/** Review lines (label key, shown value) for the wizard's review step. */
export function profileReviewRows(row) {
  if (!row) return [];
  const lines = [];
  if (row.full_name) lines.push(['auth.fullName', row.full_name]);
  lines.push(['profile.howHeardLabel', row.how_heard === 'other' ? (t('profile.howHeard.other') + ': ' + row.how_heard_other) : t('profile.howHeard.' + row.how_heard)]);
  lines.push(['profile.intendedUseLabel', t('profile.intendedUse.' + row.intended_use)]);
  if (row.herd_size_band) lines.push(['profile.herdSizeLabel', t('profile.herdSize.' + row.herd_size_band)]);
  if (row.phone) lines.push(['profile.phoneLabel', row.phone]);
  if (row.website) lines.push(['profile.websiteLabel', row.website]);
  return lines;
}
