/**
 * @file Signup hardening (Refs OI-0342; brief design-scratch/SIGNUP_HARDENING_2026-12-14.md §3 to §7) —
 * the rules shared by the app and gtho-onboarding: field lists, length caps, validation, completeness and
 * the guided-setup / uploads gate. Pure: no DOM, no network, no imports beyond the region lists.
 */
import { isCountryCode, isUsStateCode } from './regions.js';

/** Brief §3.4 (Design defaults). */
export const NAME_MAX = 120;
export const WEBSITE_MAX = 300;
export const PHONE_MAX = 40;
export const OTHER_MAX = 200;

/** Brief §4: stored codes, in the order shown. Labels are i18n keys profile.howHeard.<code> etc. */
export const HOW_HEARD = Object.freeze(['search', 'social', 'friend', 'advisor', 'event', 'other']);
export const INTENDED_USE = Object.freeze(['own_farm', 'advising', 'study', 'looking']);
export const HERD_SIZE_BANDS = Object.freeze(['under_25', '25_100', '101_500', 'over_500']);

/** Brief §6.2: the distinct refusal codes (HTTP 403) and the "cannot tell" code (HTTP 503). */
export const GATE_EMAIL_UNCONFIRMED = 'email-unconfirmed';
export const GATE_PROFILE_INCOMPLETE = 'profile-incomplete';
export const GATE_CHECK_FAILED = 'profile-check-failed';

/** Trimmed, inner whitespace collapsed, capped; '' for anything that is not text. */
export function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * The signup form's extra fields (brief §3.1, §3.3). Returns {error: i18n key} for the first problem, or
 * {data} as the auth metadata (keys full_name, country, region; region only for the US, else null).
 * @param {{fullName?: string, country?: string, region?: string}} form
 */
export function validateSignupFields(form = {}) {
  const fullName = cleanText(form.fullName, NAME_MAX);
  const country = String(form.country ?? '').trim().toUpperCase();
  const region = String(form.region ?? '').trim().toUpperCase();
  if (!fullName) return { error: 'auth.fullNameRequired' };
  if (!isCountryCode(country)) return { error: 'auth.countryRequired' };
  if (country === 'US' && !isUsStateCode(region)) return { error: 'auth.stateRequired' };
  return { data: { full_name: fullName, country, region: country === 'US' ? region : null } };
}

/** Name, country and region from signup metadata, only when valid (brief §5 "copy from signup metadata"). */
export function profileFromMetadata(meta) {
  const out = {};
  const name = cleanText(meta?.full_name, NAME_MAX);
  if (name) out.full_name = name;
  const country = typeof meta?.country === 'string' ? meta.country.toUpperCase() : '';
  if (isCountryCode(country)) {
    out.country = country;
    const region = typeof meta?.region === 'string' ? meta.region.toUpperCase() : '';
    if (country === 'US' && isUsStateCode(region)) out.region = region;
  }
  return out;
}

/**
 * The first-run profile answers (brief §4). role 'owner' asks herd size and website too; an invited
 * member ('member') does not (they belong to the farm). askIdentity adds name / country / state, for a
 * person whose signup metadata lacks them.
 * @returns {{error: string} | {row: object}} row in user_profiles column names (no profile_completed_at)
 */
export function validateProfileAnswers(answers = {}, { role = 'owner', askIdentity = false } = {}) {
  const row = {};
  if (askIdentity) {
    const ident = validateSignupFields(answers);
    if (ident.error) return ident;
    Object.assign(row, ident.data);
  }
  const howHeard = HOW_HEARD.includes(answers.howHeard) ? answers.howHeard : null;
  if (!howHeard) return { error: 'profile.howHeardRequired' };
  const other = cleanText(answers.howHeardOther, OTHER_MAX);
  if (howHeard === 'other' && !other) return { error: 'profile.howHeardOtherRequired' };
  row.how_heard = howHeard;
  row.how_heard_other = howHeard === 'other' ? other : null;
  const use = INTENDED_USE.includes(answers.intendedUse) ? answers.intendedUse : null;
  if (!use) return { error: 'profile.intendedUseRequired' };
  row.intended_use = use;
  if (role === 'owner') {
    const band = HERD_SIZE_BANDS.includes(answers.herdSizeBand) ? answers.herdSizeBand : null;
    if (!band) return { error: 'profile.herdSizeRequired' };
    row.herd_size_band = band;
    row.website = cleanText(answers.website, WEBSITE_MAX) || null;
  }
  row.phone = cleanText(answers.phone, PHONE_MAX) || null;
  return { row };
}

/**
 * Every required field for the role is filled (brief §5 profile_completed_at, §6.1). Mirrors the 069
 * user_profiles_complete check, plus herd size for an owner.
 */
export function hasRequiredProfileFields(row, role = 'owner') {
  if (!row || typeof row !== 'object') return false;
  if (!cleanText(row.full_name, NAME_MAX) || !isCountryCode(row.country)) return false;
  if (row.country === 'US' && !isUsStateCode(row.region)) return false;
  if (!HOW_HEARD.includes(row.how_heard)) return false;
  if (row.how_heard === 'other' && !cleanText(row.how_heard_other, OTHER_MAX)) return false;
  if (!INTENDED_USE.includes(row.intended_use)) return false;
  if (role === 'owner' && !HERD_SIZE_BANDS.includes(row.herd_size_band)) return false;
  return true;
}

/** The stored profile is complete: stamped and every required field present (never a client flag). */
export function isProfileComplete(row, role = 'owner') {
  return !!row?.profile_completed_at && hasRequiredProfileFields(row, role);
}

/**
 * Email confirmed, read from the verified Auth user (email_confirmed_at, or confirmed_at on older
 * payloads). While "Confirm email" is off Supabase confirms every account at signup, so this is true
 * for every account until R7 (brief §6.2, test 20).
 */
export function isEmailConfirmed(user) {
  return !!(user?.email_confirmed_at || user?.confirmed_at);
}

/**
 * Brief §6.1 / §7: why this person may not use guided setup and uploads, or null when they may.
 * Unconfirmed first; then a grandfathered person always passes (prompted once, never blocked); else the
 * stored profile must be complete for the role. Only the verified Auth user and the stored row count.
 * @param {object|null} user the Auth user (GET /auth/v1/user), never a client-sent value
 * @param {object|null} profile the person's user_profiles row, or null when there is none
 * @param {string|null} role the caller's role on the farm ('owner' needs herd size)
 */
export function profileGateCause(user, profile, role = 'owner') {
  if (!isEmailConfirmed(user)) return GATE_EMAIL_UNCONFIRMED;
  if (profile?.grandfathered === true) return null;
  return isProfileComplete(profile, role === 'owner' ? 'owner' : 'member') ? null : GATE_PROFILE_INCOMPLETE;
}

/**
 * Brief §4 and §7: show the one-time profile questions on sign-in? Yes when the person has no row (a new
 * account that never answered), or the row is neither complete nor already prompted.
 */
export function shouldPromptProfile(profile, role = 'owner') {
  if (!profile) return true;
  if (profile.prompt_seen_at) return false;
  return !isProfileComplete(profile, role === 'owner' ? 'owner' : 'member');
}
