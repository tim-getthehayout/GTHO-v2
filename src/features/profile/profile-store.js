/**
 * @file Signup hardening (Refs OI-0342; brief §5) — the person's own user_profiles row: read, write
 * (online, upsert on user_id), keep-and-retry when offline, the one-time copy of the signup metadata, and
 * the prompt's "seen" stamp. RLS lets a person touch only their own row; the client never sends
 * grandfathered (not client-writable). Not synced, not backed up, not in the store: the profile is written
 * online, and an answer saved offline waits in localStorage and goes out on reconnect (§5 "Sync /
 * offline", test 22). Used only once 069 is released (callers check isUserProfilesReleased).
 */
import { supabase } from '../../data/supabase-client.js';
import { logger } from '../../utils/logger.js';
import { profileFromMetadata } from './profile-rules.js';

export const PROFILE_SELECT = 'user_id,full_name,country,region,how_heard,how_heard_other,intended_use,herd_size_band,phone,website,profile_completed_at,prompt_seen_at,grandfathered';
/** Columns the app may write (069 column privileges); anything else is dropped before a write. */
export const WRITABLE_COLUMNS = Object.freeze(['full_name', 'country', 'region', 'how_heard', 'how_heard_other', 'intended_use', 'herd_size_band', 'phone', 'website', 'profile_completed_at', 'prompt_seen_at']);

export const pendingProfileKey = (userId) => 'gtho_profile_pending_' + userId;
const defaultOnline = () => globalThis.navigator?.onLine !== false;
const defaultStorage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

function writable(fields) {
  const out = {};
  for (const k of WRITABLE_COLUMNS) if (fields && Object.prototype.hasOwnProperty.call(fields, k)) out[k] = fields[k];
  return out;
}

/** The person's row, or null when there is none. Throws when it cannot be read (offline, error). */
export async function readOwnProfile(userId, { client = supabase } = {}) {
  if (!client || !userId) throw new Error('profile-unavailable');
  const { data, error } = await client.from('user_profiles').select(PROFILE_SELECT).eq('user_id', userId).maybeSingle();
  if (error) throw new Error(error.message || 'profile-read-failed');
  return data ?? null;
}

/** Upsert the person's own row with the given writable fields. Throws on failure. */
export async function writeOwnProfile(userId, fields, { client = supabase } = {}) {
  if (!client || !userId) throw new Error('profile-unavailable');
  const { error } = await client.from('user_profiles').upsert({ ...writable(fields), user_id: userId }, { onConflict: 'user_id' });
  if (error) throw new Error(error.message || 'profile-write-failed');
}

function readPending(userId, storage) {
  try {
    const raw = storage?.getItem(pendingProfileKey(userId));
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Save now when online; otherwise (or when the write fails) keep the answers for a retry. Never throws:
 * a profile that cannot be saved never stops the wizard or the farm app.
 * @returns {Promise<{saved: boolean, pending: boolean}>}
 */
export async function saveOwnProfile(userId, fields, { client = supabase, storage = defaultStorage(), online = defaultOnline } = {}) {
  const next = { ...(readPending(userId, storage) ?? {}), ...writable(fields) };
  if (online()) {
    try {
      await writeOwnProfile(userId, next, { client });
      try { storage?.removeItem(pendingProfileKey(userId)); } catch { /* storage unavailable */ }
      return { saved: true, pending: false };
    } catch (err) {
      logger.warn('profile', 'Profile save failed; kept for a retry', { error: err?.message });
    }
  }
  try { storage?.setItem(pendingProfileKey(userId), JSON.stringify(next)); } catch { /* storage unavailable */ }
  return { saved: false, pending: true };
}

/** Send answers kept while offline. True when something was sent. */
export async function flushPendingProfile(userId, { client = supabase, storage = defaultStorage(), online = defaultOnline } = {}) {
  const pending = readPending(userId, storage);
  if (!pending || !online()) return false;
  try {
    await writeOwnProfile(userId, pending, { client });
    storage?.removeItem(pendingProfileKey(userId));
    return true;
  } catch (err) {
    logger.warn('profile', 'Profile retry failed', { error: err?.message });
    return false;
  }
}

/** Retry on reconnect; returns the unbind function. */
export function bindPendingProfileRetry(userId, { win = globalThis.window, ...opts } = {}) {
  if (!win?.addEventListener) return () => {};
  const retry = () => { void flushPendingProfile(userId, opts); };
  win.addEventListener('online', retry);
  return () => win.removeEventListener('online', retry);
}

/**
 * Brief §5: on the first sign-in after confirmation, copy name / country / region from the signup
 * metadata into the row when the row lacks them. Returns the row as it now stands (unchanged on failure).
 */
export async function seedProfileFromMetadata(user, profile, { client = supabase } = {}) {
  if (!user?.id) return profile;
  const meta = profileFromMetadata(user.user_metadata);
  const missing = {};
  for (const key of ['full_name', 'country', 'region']) {
    if (meta[key] && !profile?.[key]) missing[key] = meta[key];
  }
  if (!Object.keys(missing).length) return profile;
  try {
    await writeOwnProfile(user.id, missing, { client });
  } catch (err) {
    logger.warn('profile', 'Copying signup details failed', { error: err?.message });
    return profile;
  }
  return { ...(profile ?? { user_id: user.id, grandfathered: false }), ...missing };
}
