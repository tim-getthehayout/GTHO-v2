/**
 * @file Signup hardening (Refs OI-0342; brief §4, §5, §7) — the profile sheet and the sign-in follow-ups.
 *
 * openProfileSheet: the profile questions in a sheet over the app. Save writes the row with
 * profile_completed_at; "Later" (the one-time prompt only) stamps prompt_seen_at so it does not come
 * back. The farm app underneath stays usable either way: nothing here blocks records, calendar, reports or
 * settings (brief §6.1, test 17).
 *
 * startProfileFollowUps (at app paint, once 069 is released): retry answers saved offline, copy the
 * signup metadata into the row (§5), then show the questions once to a person who has a farm role and
 * has not answered or been prompted: an invited new member (member fields: no herd size or website, §4)
 * or a grandfathered existing member (§7). A new owner answered in the wizard and sees nothing. Any read
 * failure (offline) just skips; it never locks the app.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { validateProfileAnswers, shouldPromptProfile } from './profile-rules.js';
import { emptyProfileAnswers, knownIdentity, renderProfileFields } from './profile-form.js';
import { readOwnProfile, saveOwnProfile, seedProfileFromMetadata, flushPendingProfile, bindPendingProfileRetry } from './profile-store.js';

/** 'owner' for an owner of the user's farm, 'member' for an admin or team member, null when unknown. */
export function profileRoleOf(userId, members = getAll('operationMembers')) {
  const row = (members ?? []).find((m) => m.userId === userId && m.role !== 'bot');
  if (!row) return null;
  return row.role === 'owner' ? 'owner' : 'member';
}

/**
 * @param {{user: object, role: 'owner'|'member', profile?: object|null, allowLater?: boolean,
 *          onDone?: (result: {outcome: 'saved'|'later', pending: boolean}) => void, root?: HTMLElement,
 *          save?: Function, now?: () => Date}} opts
 * @returns {{element: HTMLElement, close: () => void}}
 */
export function openProfileSheet({ user, role, profile = null, allowLater = false, onDone, root = document.body, save = saveOwnProfile, now = () => new Date() }) {
  const identity = knownIdentity(profile, user);
  const answers = {
    ...emptyProfileAnswers(),
    howHeard: profile?.how_heard ?? '', howHeardOther: profile?.how_heard_other ?? '', intendedUse: profile?.intended_use ?? '',
    herdSizeBand: profile?.herd_size_band ?? '', phone: profile?.phone ?? '', website: profile?.website ?? '',
  };
  const error = el('div', { className: 'auth-error', 'data-testid': 'profile-error' });
  let busy = false;
  const overlay = el('div', { className: 'auth-overlay profile-sheet-overlay', 'data-testid': 'profile-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('profile.title') });
  const close = () => { overlay.remove(); };

  async function finish(fields, outcome) {
    if (busy) return;
    busy = true;
    const result = await save(user.id, fields);
    close();
    onDone?.({ outcome, pending: result?.pending === true });
  }

  const saveBtn = el('button', {
    type: 'button', className: 'btn btn-green', 'data-testid': 'profile-save',
    onClick: () => {
      clear(error);
      const out = validateProfileAnswers(answers, { role, askIdentity: !identity });
      if (out.error) { error.appendChild(el('span', {}, [t(out.error)])); return; }
      const stamp = now().toISOString();
      void finish({ ...(identity ?? {}), ...out.row, profile_completed_at: stamp, prompt_seen_at: profile?.prompt_seen_at ?? stamp }, 'saved');
    },
  }, [t('profile.save')]);
  const laterBtn = allowLater ? el('button', {
    type: 'button', className: 'btn btn-outline', 'data-testid': 'profile-later',
    onClick: () => { void finish({ prompt_seen_at: now().toISOString() }, 'later'); },
  }, [t('profile.later')]) : el('button', {
    type: 'button', className: 'btn btn-outline', 'data-testid': 'profile-cancel', onClick: () => close(),
  }, [t('auth.cancel')]);

  overlay.appendChild(el('div', { className: 'auth-card profile-card' }, [
    el('h2', { className: 'auth-subtitle' }, [t('profile.title')]),
    el('p', { className: 'form-hint' }, [t(allowLater ? 'profile.promptIntro' : 'profile.intro')]),
    renderProfileFields(answers, { role, askIdentity: !identity }),
    error,
    el('div', { className: 'btn-row wizard-actions' }, [laterBtn, saveBtn]),
  ]));
  root.appendChild(overlay);
  return { element: overlay, close };
}

let followUpsFor = null;
let unbindRetry = null;

/** Test hook: forget which user the follow-ups ran for. */
export function resetProfileFollowUps() {
  followUpsFor = null;
  unbindRetry?.();
  unbindRetry = null;
}

/**
 * @param {{user: object|null, role?: 'owner'|'member'|null, read?: Function, seed?: Function,
 *          flush?: Function, open?: Function, bindRetry?: Function}} opts
 * @returns {Promise<'prompted'|'none'|'skipped'>}
 */
export async function startProfileFollowUps({
  user, role, read = readOwnProfile, seed = seedProfileFromMetadata, flush = flushPendingProfile,
  open = openProfileSheet, bindRetry = bindPendingProfileRetry,
} = {}) {
  if (!user?.id || followUpsFor === user.id) return 'skipped';
  followUpsFor = user.id;
  unbindRetry?.();
  unbindRetry = bindRetry(user.id);
  await flush(user.id);
  let profile;
  try {
    profile = await read(user.id);
  } catch {
    followUpsFor = null; // try again on the next paint
    return 'skipped';
  }
  profile = await seed(user, profile);
  const who = role ?? profileRoleOf(user.id);
  if (!who) return 'none';
  if (!shouldPromptProfile(profile, who)) return 'none';
  open({ user, role: who, profile, allowLater: true });
  return 'prompted';
}
