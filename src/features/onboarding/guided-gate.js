/* global AbortController */
/**
 * @file #437 PR D D1b-2 — which first-run screen a new sign-up sees (brief §3.1, T2, T33).
 *
 * The guided setup needs schema 65 (065: onboarding sessions on transcripts, bulk_insert, preview
 * ids). Until the client releases 65 (RELEASED_SCHEMA_VERSION; 065 applied to prod 2026-12-07) the
 * guided path is unreachable: no eligibility request is made and the four-step wizard shows. Once
 * released, the server still decides (kill switch and the sign-up allowlist), and ANY failure,
 * timeout, offline state or `guided: false` shows the wizard. A sign-up never dead-ends.
 */
import { RELEASED_SCHEMA_VERSION } from '../../data/schema-release.js';

export const GUIDED_SETUP_SCHEMA_VERSION = 65;

/** True only once the client has released the schema the guided setup needs. */
export function isGuidedSetupReleased(released = RELEASED_SCHEMA_VERSION) {
  return Number.isInteger(released) && released >= GUIDED_SETUP_SCHEMA_VERSION;
}

/**
 * @param {{api: {eligibility: Function} | null, online?: boolean, timeoutMs: number, released?: number}} input
 * @returns {Promise<'guided' | 'wizard'>}
 */
export async function chooseSetupScreen({ api, online = true, timeoutMs, released = RELEASED_SCHEMA_VERSION }) {
  if (!isGuidedSetupReleased(released)) return 'wizard';
  if (!online || !api || typeof api.eligibility !== 'function') return 'wizard';
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) return 'wizard';
  const controller = new AbortController();
  let timer;
  try {
    const timeout = new Promise((resolve) => { timer = setTimeout(() => { controller.abort(); resolve(null); }, timeoutMs); });
    const reply = await Promise.race([api.eligibility({ signal: controller.signal }), timeout]);
    return reply?.guided === true ? 'guided' : 'wizard';
  } catch {
    return 'wizard';
  } finally {
    clearTimeout(timer);
  }
}
