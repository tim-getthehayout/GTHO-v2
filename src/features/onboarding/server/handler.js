/**
 * @file #437 PR D D1b — `gtho-onboarding`: eligibility, guided-setup sessions and the hosted
 * farm-pinned login. Brief: session_briefs/ONBOARDING_PR_D_2026-12-06.md §3.1 to §3.3, §4 T1 to T9
 * and T33, §6, §12 (S0 rulings 1, 3 and 7) and §13 ruling 4.
 *
 *   GET  …/eligibility                     verified JWT only (no farm yet, no model, no billing):
 *                                          { guided } — true only on the sign-up allowlist with the
 *                                          kill switch on. The app shows the old wizard on anything
 *                                          else, including any error (§3.1).
 *   POST {action:'sessions', operation_id} any accepted person of the farm: the farm's sessions.
 *   POST {action:'start',    operation_id} owner only: connection (kind onboarding, client
 *                                          gtho_hosted, the internal OAuth client id, member_user_id
 *                                          = the owner), the bot member and Auth login, an active
 *                                          7-day session, audit onboarding_start. No OAuth call.
 *   POST {action:'extend',   operation_id} owner only: +7 days, 30 days at most, audited.
 *   POST {action:'end',      operation_id} owner only: session ended, connection revoked
 *                                          (onboarding_ended), bot member removed, login banned and
 *                                          signed out, audit onboarding_end. Idempotent.
 *   POST {action:'preview_page', operation_id, preview_id, page}
 *                                          owner only: one page of a stored bulk preview, read as
 *                                          the hosted login (§13 ruling 4, §14 ruling 5).
 *   POST {action:'approve', operation_id, preview_id, idempotency_key}
 *                                          owner only: the farmer's Approve, the only save on an
 *                                          onboarding connection. Commits the preview as the hosted
 *                                          login, all or nothing (§14 ruling 5). The model's tool
 *                                          surface has no commit.
 *                                          A 'farm_settings:<section>' commit also writes that
 *                                          section's `answered` state (§15 ruling 5).
 *   POST {action:'settings_section', operation_id, section, state}
 *                                          owner only, same I1 order as approve: the farmer's Keep
 *                                          current (state answered) or Skip (skipped) for one
 *                                          settings section this farm can use (T16, T18). Not a
 *                                          model tool. Writes a tool turn {section, state} as the
 *                                          owner; answers the section list with every state.
 *   POST {action:'setup', operation_id}     #437 P6f §16.1: any accepted person — the farm's setup state,
 *                                          the checklist (stored items plus computed data areas),
 *                                          show_prompt / can_start / can_reopen / can_finish /
 *                                          can_dismiss / offer_finish. The owner's first read
 *                                          creates the not_started row (§7); a member's never does.
 *   POST {action:'setup_item', operation_id, item_id, state}
 *                                          owner only (§16.2): answered | skipped | untouched.
 *   POST {action:'setup_finish', operation_id, confirm_skip_open}
 *                                          owner only (§16.3, Q-L1 B): open items stored as
 *                                          skipped, status completed, the active session ended as
 *                                          End does, audit setup_finished.
 *   POST {action:'setup_dismiss', operation_id}
 *                                          owner only (§16.4, Q-L2 A): status dismissed, audit
 *                                          setup_dismissed; a running session is not ended.
 *   Reopen (§16.5) is `start` on a completed or dismissed farm: in_progress, audit setup_reopened.
 *   The four setup actions exist only once the client releases 066 (isSetupLifecycleReleased);
 *   before that they answer 400 action-invalid and every other action behaves as at 065.
 *   POST {action:'turn', operation_id, text}
 *                                          owner only: one farmer turn, answered as
 *                                          text/event-stream (§15 rulings 2 to 4; turn.js). 409
 *                                          turn-in-progress while another turn runs; 429
 *                                          onboarding-limit-rate / onboarding-limit-session.
 *
 * §15 ruling 2d: while the onboarding key, model or limits are missing or invalid (or the bundled
 * prompt is not there yet, ruling 6) eligibility answers guided:false and Start and turns answer
 * 503 setup-assistant-paused; End and the session list still work. §15 ruling 1g: Start refuses a
 * new session (503 guided-setup-monthly-stop) once this month's onboarding requests reach
 * monthlyRequestStop; a running session continues to its own cap.
 *
 * Previews are named by an opaque preview id (065 stores its hash beside the confirm token). The
 * confirm token itself never leaves the database, so it never reaches the browser or the model.
 *
 * I1 order on every farm action: verified JWT → accepted membership (bots refused) → owner role →
 * the session row → the farm allowlist → the kill switch, before any login is minted.
 * Signup hardening (069, once released; brief SIGNUP_HARDENING_2026-12-14 §6): Start, every turn and every
 * upload / draft action then also need the caller's email confirmed (the verified Auth user) and their
 * profile complete or grandfathered (their user_profiles row, service role): 403 email-unconfirmed or
 * profile-incomplete, 503 profile-check-failed. sessions and setup add profile_gate (only when set) and
 * report can_start / can_reopen / can_upload / can_draft false. The allowlists are unchanged.
 * §15 (Design, 2026-12-07 11:30 AM ET): a user on GUIDED_USERS may guide any farm where they are
 * an accepted owner, as well as farms on OPERATIONS. Team members, and owners not on
 * GUIDED_USERS, still need the farm on OPERATIONS. The owner role is read from the accepted
 * membership (resolveCaller), never from the client. I2: the
 * operation comes from the caller's own membership and the session row, never from the model.
 * G2 (§12 ruling 3): the first request that sees an expired session ends it (ban + sign-out), and
 * any ended or expired session whose login is not banned yet is banned then.
 * The service role is used only for identity, the session rows and minting or ending the login
 * (§6). Farm data is read only as the hosted login, under RLS. Nothing here returns, logs or
 * audits a token, password, link or authorization id.
 */
import { json, readJson, httpError } from '../../assistant/server/http.js';
import { createAdminClient, RestError } from '../../connector/server/rest.js';
import { resolveCaller, bearer, UUID } from '../../connector/server/owner-auth.js';
import { revokeBotAuth } from '../../connector/server/auth-revoke.js';
import { botEmailOf, createBotLogin, botMemberRow } from '../../connector/server/bot-login.js';
import { runToolCall, runOnboardingApprove } from '../../connector/server/tools.js';
import { BULK_PREVIEW_MAX_PAGE, PREVIEW_ID } from '../../connector/server/writes.js';
import { withHostedDb } from './hosted-login.js';
import { ONBOARDING_LABEL, SESSION_DAYS, EXTEND_DAYS, MAX_SESSION_DAYS, SESSION_DAYS_60, MAX_SESSION_DAYS_60, ONBOARDING_MONTH_TIMEZONE, ONBOARDING_TURN_BUDGETS, allowlisted, uploadAllowed } from './config.js';
import { ONBOARDING_PROMPT } from './prompt-bundle.js';
import { createStreamingRespond } from './provider.js';
import { createOwnerDb, conversationIdFor } from './transcript.js';
import { createTurnRunner, conversationAndDriver, createConversationLock, MAX_TURN_TEXT } from './turn.js';
import { createOwnerStorage } from './upload-storage.js';
import { createUploadTools } from './upload-tools.js';
import { createUploadActions, stampSessionFiles } from './upload-actions.js';
import { createDriverLoader } from './driver-loader.js';
import {
  SETTINGS_SECTION_IDS, SETTINGS_SECTION_STATES, availableSections, loadSettingsFacts, settingsSectionOfCommit,
} from '../../connector/server/farm-settings.js';
import { ToolError } from '../../connector/server/tools-errors.js';
import { appendTurn, approvedTurnText, loadSectionStates, sectionStateText, settingsSectionsList } from './settings-states.js';
import { isSetupLifecycleReleased, isOnboardingUploadsReleased, isOnboardingDraftReleased, isUserProfilesReleased, isGuidedSetup60DayReleased, RELEASED_SCHEMA_VERSION } from '../../../data/schema-release.js';
import { createProfileGate } from './profile-gate.js';
import { createDraftTools } from './draft-tools.js';
import {
  SETUP_ITEM_IDS, SETUP_ITEM_STATES, DATA_ITEM_IDS, createSetupStore, loadDataAreas, buildChecklist, checklistContextItem,
  isOpenStatus,
} from './setup-lifecycle.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** §15: the farm is on OPERATIONS, or the caller is an accepted owner on GUIDED_USERS. */
export function farmAllowed(config, operationId, caller) {
  return allowlisted(config.operations, operationId)
    || (caller.role === 'owner' && allowlisted(config.guidedUsers, caller.user.id));
}

const HUMAN_ROLES = Object.freeze(['owner', 'admin', 'team_member']);
const SESSION_COLUMNS = 'id,operation_id,connection_id,bot_user_id,client,started_by,started_at,expires_at,ended_at,ended_by,status';
const MAX_BODY_BYTES = 8192;

/** What the browser may see of a session (no login, connection or token ids). */
/** Design slice 3 answer 5: what the farmer is told after a settings card's Approve. */
export const SETTINGS_SAVED_MESSAGE = 'Your settings were saved.';
export const SETTINGS_SAVED_MARKER_MISSED_MESSAGE = 'Your settings were saved. Only the checklist mark for this section was not recorded; the saved values are in place and the assistant sees them on your next message.';

export function publicSession(row, { maxDays = MAX_SESSION_DAYS } = {}) {
  if (!row) return null;
  const started = Date.parse(row.started_at);
  // An options object, not a number: rows.map(publicSession) would pass the index as a second argument.
  const days = Number.isInteger(maxDays) && maxDays > 0 ? maxDays : MAX_SESSION_DAYS;
  return {
    id: row.id,
    status: row.status,
    started_at: row.started_at,
    expires_at: row.expires_at,
    ended_at: row.ended_at ?? null,
    max_expires_at: Number.isFinite(started) ? new Date(started + days * DAY_MS).toISOString() : null,
  };
}

/**
 * @param {{config: object, fetch: typeof fetch, randomUUID?: () => string, now?: () => Date,
 *          log?: (entry: object) => void, random?: (n: number) => Uint8Array,
 *          prompt?: {version: string, instructions: string} | null, respond?: Function,
 *          turnOptions?: object, driver?: {resolve: Function}}} deps
 * `prompt` is the bundled copy (the fallback). #437 PR C: `driver` resolves the prompt per turn from
 * the private Storage bucket (runtime driver brief §3.5); by default it is built from the config.
 */
export function createOnboardingHandler({
  config, fetch: fetchFn, randomUUID = () => crypto.randomUUID(), now = () => new Date(), log = () => {}, random,
  prompt = ONBOARDING_PROMPT, respond, turnOptions = {}, lifecycleReleased = isSetupLifecycleReleased(), driver: driverOption,
  uploadsReleased = isOnboardingUploadsReleased(), uploadStamp = RELEASED_SCHEMA_VERSION, draftReleased = isOnboardingDraftReleased(),
  profilesReleased = isUserProfilesReleased(), guided60Released = isGuidedSetup60DayReleased(),
}) {
  const sessionLengthDays = guided60Released ? SESSION_DAYS_60 : SESSION_DAYS;
  const sessionMaxDays = guided60Released ? MAX_SESSION_DAYS_60 : MAX_SESSION_DAYS;
  const toPublic = (row) => publicSession(row, { maxDays: sessionMaxDays });
  const admin = createAdminClient({ fetch: fetchFn, supabaseUrl: config.supabaseUrl, anonKey: config.anonKey, serviceKey: config.serviceKey });
  const audit = (row) => admin.insert('connector_audit_events', { detail: {}, ...row });
  // Signup hardening §6: email confirmed + profile complete (or grandfathered), beside the allowlists.
  // Off (reads nothing) until 069 is released.
  const profileGate = createProfileGate({ admin, released: profilesReleased });
  /** The gate for this caller's guided-setup controls, or null (only an owner can start or upload). */
  const gateFor = (caller) => (caller.role === 'owner' ? profileGate.cause(caller) : Promise.resolve(null));
  const hosted = { admin, config, fetch: fetchFn, random };
  // §15 ruling 2d and 6: the model loop runs only with its key, model, limits and the prompt.
  const assistant = config.assistant ?? null;
  const guidedReady = !!assistant && typeof prompt?.instructions === 'string' && prompt.instructions.length > 0
    && typeof prompt?.version === 'string';
  // #437 PR C (R11): readiness is decided by the bundled copy, so Storage being down never pauses setup.
  const driver = driverOption ?? (prompt ? createDriverLoader({
    fetch: fetchFn, supabaseUrl: config.supabaseUrl, serviceKey: config.serviceKey, bundled: prompt, now: () => now().getTime(), log,
  }) : null);
  // #437 P6f: the lifecycle tables (066) are read and written only once the ceiling reaches 66.
  const setupStore = lifecycleReleased ? createSetupStore({ admin, now }) : null;
  /** §16.7: the model's checklist item, built from the stored states and the computed data areas. */
  const setupChecklist = setupStore ? {
    loadStates: (ownerDb, operationId) => setupStore.storedItems(ownerDb, operationId),
    /** Q-P1: the farm's lifecycle status (a resume turn runs only while setup is open). */
    status: async (ownerDb, operationId) => (await setupStore.read(ownerDb, operationId)).status,
    async contextItem({ db, ownerDb, operationId, facts, states }) {
      const life = await setupStore.read(ownerDb, operationId);
      const list = buildChecklist({ settingsOffered: availableSections(facts), stored: states, dataDone: await loadDataAreas(db, operationId) });
      return checklistContextItem({ status: life.status, ...list });
    },
  } : null;
  // #437 PR D Phase 2 D3a (§14 rulings 2 and 11): uploads exist only once the ceiling reaches 67
  // and only for an owner of a farm on both allowlists with valid upload limit keys.
  const uploadsOn = uploadsReleased && !!setupStore;
  const mayUpload = (operationId, caller) => uploadsOn && uploadAllowed(config, operationId, caller);
  const storageOf = (token) => createOwnerStorage({ fetch: fetchFn, supabaseUrl: config.supabaseUrl, anonKey: config.anonKey, token });
  // D3-M1 §4.9: the draft (068) only once it is released; while held, mappings keep the D3a cards
  // and the model is not offered the draft tools.
  const draftOn = uploadsOn && draftReleased;
  const uploadToolsFor = uploadsOn ? ({ ownerDb, session, operationId, ownerToken }) => {
    if (!ownerToken || !uploadAllowed(config, operationId, { role: 'owner' })) return null;
    const files = createUploadTools({ ownerDb, storage: storageOf(ownerToken), session, limits: config.uploadLimits, randomUUID, now: () => now().getTime(), stamp: uploadStamp, draft: draftOn });
    if (!draftOn) return files;
    // Review nit: model edits stamp updated_by with the session's owner (the farmer whose chat it is).
    const drafts = createDraftTools({ ctx: { ownerDb, operationId, row: session, caller: session?.started_by ? { user: { id: session.started_by } } : null }, draft: uploadActions.draft });
    return {
      defs: [...files.defs, ...drafts.defs],
      names: new Set([...files.names, ...drafts.names]),
      run: (name, args, ctx) => (drafts.names.has(name) ? drafts.run(name, args, ctx) : files.run(name, args, ctx)),
    };
  } : null;
  const runTurn = guidedReady ? createTurnRunner({
    uploadToolsFor,
    admin, hosted, withHostedDb, driver, model: assistant.textModel, limits: assistant.limits, randomUUID, now, log,
    respond: respond ?? createStreamingRespond({ apiKey: assistant.apiKey, fetch: fetchFn }),
    setupChecklist,
    ...turnOptions,
  }) : null;

  async function refuse(operationId, caller, reason, status, code) {
    // A person of this farm is audited; a stranger to the farm is not (provision's rule).
    if (caller?.role) {
      await audit({ operation_id: operationId, actor_user_id: caller.user.id, action: 'refused', client: 'gtho_hosted', detail: { reason, role: caller.role, fn: 'gtho-onboarding' } }).catch(() => {});
    }
    throw httpError(status, code);
  }

  /** I1 up to the role: verified JWT, accepted human membership (bots refused). */
  async function requirePerson(request, operationId) {
    const caller = await resolveCaller(admin, request, operationId);
    if (!HUMAN_ROLES.includes(caller.role)) throw httpError(403, 'membership-required');
    return caller;
  }

  async function requireOwner(request, operationId) {
    const caller = await resolveCaller(admin, request, operationId);
    if (caller.role !== 'owner') await refuse(operationId, caller, 'owner-required', 403, 'owner-required');
    return caller;
  }

  async function requireAllowlisted(operationId, caller) {
    if (!farmAllowed(config, operationId, caller)) await refuse(operationId, caller, 'not-allowlisted', 403, 'onboarding-not-enabled');
  }

  function requireEnabled() {
    if (!config.enabled) throw httpError(503, 'onboarding-paused');
  }

  function requireGuidedReady() {
    if (!guidedReady) throw httpError(503, 'setup-assistant-paused');
  }

  /** §15 ruling 1g: a soft GTHO-wide stop on new sessions (the per-farm caps are the hard bound). */
  async function requireUnderMonthlyStop() {
    const used = Number(await admin.rpc('assistant_onboarding_month_requests', { p_timezone: ONBOARDING_MONTH_TIMEZONE }));
    if (!Number.isFinite(used)) throw httpError(502, 'start-failed');
    if (used >= assistant.limits.monthlyRequestStop) throw httpError(503, 'guided-setup-monthly-stop');
  }

  const sessionsOf = (operationId) => admin.select('onboarding_sessions', new URLSearchParams({
    select: SESSION_COLUMNS, operation_id: `eq.${operationId}`, order: 'started_at.desc', limit: '50',
  }));

  const expired = (row) => row.status === 'active' && !(Date.parse(row.expires_at) > now().getTime());

  /**
   * End a session (farmer's End, or expiry seen by this function). Order: session first (the
   * database refuses the login at once), connection revoked, bot member removed, Auth ban and
   * global sign-out, audits. Each step is conditional, so a repeat changes nothing.
   */
  async function endSession(row, { status, revokeReason, action, actorId }) {
    const at = now().toISOString();
    // D3a ruling 9: End, expiry and Finish stamp delete_after on the session's files (the sweep deletes).
    if (uploadsOn) await stampSessionFiles(admin, row, now().getTime(), log);
    await admin.update('onboarding_sessions', new URLSearchParams({ id: `eq.${row.id}`, status: 'eq.active' }), {
      status, ended_at: at, ended_by: actorId ?? null, updated_at: at,
    });
    const [conn] = await admin.update('connector_connections', new URLSearchParams({ id: `eq.${row.connection_id}`, revoked_at: 'is.null' }), {
      revoked_at: at, revoke_reason: revokeReason, revoked_by: actorId ?? null, updated_at: at,
    });
    await admin.remove('operation_members', new URLSearchParams({ operation_id: `eq.${row.operation_id}`, user_id: `eq.${row.bot_user_id}`, role: 'eq.bot' }));
    const [current] = await admin.select('connector_connections', new URLSearchParams({
      select: 'id,client,oauth_client_id,auth_revoked_at', id: `eq.${row.connection_id}`,
    }));
    await finishBan(row, current, actorId);
    if (conn) {
      await audit({
        operation_id: row.operation_id, connection_id: row.connection_id, actor_user_id: actorId ?? null, action,
        client: current?.client ?? 'gtho_hosted', oauth_client_id: current?.oauth_client_id ?? null,
        detail: { onboarding_session_id: row.id },
      });
    }
  }

  /** G2: ban and sign out a login whose session is over, once. */
  async function finishBan(row, conn, actorId) {
    if (!conn || conn.auth_revoked_at) return false;
    const result = await revokeBotAuth(admin, { botUserId: row.bot_user_id, botEmail: botEmailOf(row.connection_id) });
    if (!result.banned) return false;
    const changed = await admin.update('connector_connections', new URLSearchParams({ id: `eq.${conn.id}`, auth_revoked_at: 'is.null' }), {
      auth_revoked_at: now().toISOString(),
    });
    if (changed.length) {
      await audit({
        operation_id: row.operation_id, connection_id: conn.id, actor_user_id: actorId ?? null, action: 'auth_revoked',
        client: conn.client, oauth_client_id: conn.oauth_client_id, detail: { signed_out: result.signedOut, onboarding_session_id: row.id },
      }).catch(() => {});
    }
    return true;
  }

  /**
   * G2 on sight: expire any active session past expires_at, and ban any ended or expired
   * session's login that is not banned yet. Returns the farm's sessions as they now stand.
   */
  async function settle(operationId, actorId) {
    let rows = await sessionsOf(operationId);
    let changed = false;
    for (const row of rows.filter(expired)) {
      await endSession(row, { status: 'expired', revokeReason: 'onboarding_expired', action: 'onboarding_expired', actorId: null });
      changed = true;
    }
    const over = rows.filter((r) => r.status !== 'active');
    if (over.length) {
      const pending = await admin.select('connector_connections', new URLSearchParams({
        select: 'id,client,oauth_client_id,auth_revoked_at', operation_id: `eq.${operationId}`, kind: 'eq.onboarding',
        auth_revoked_at: 'is.null', id: `in.(${over.map((r) => r.connection_id).join(',')})`,
      }));
      for (const conn of pending) {
        const row = over.find((r) => r.connection_id === conn.id);
        try { await finishBan(row, conn, actorId); } catch { /* retried on the next request */ }
      }
    }
    if (changed) rows = await sessionsOf(operationId);
    return rows;
  }

  async function activeSession(operationId, actorId) {
    const rows = await settle(operationId, actorId);
    return rows.find((r) => r.status === 'active') ?? null;
  }

  async function eligibility(request) {
    const token = bearer(request);
    if (!token) throw httpError(401, 'unauthenticated');
    const user = await admin.userFromToken(token);
    if (!user?.id) throw httpError(401, 'unauthenticated');
    if (user.app_metadata?.gtho_bot === true) throw httpError(403, 'connected-assistant-refused');
    return json({ guided: config.enabled && guidedReady && allowlisted(config.guidedUsers, user.id) });
  }

  async function listSessions(request, operationId) {
    const caller = await requirePerson(request, operationId);
    const rows = await settle(operationId, caller.user.id);
    const active = rows.some((r) => r.status === 'active');
    // Signup hardening §6.2: the client shows the confirm-email or tell-us card in place of Start / Add file.
    const gate = await gateFor(caller);
    const out = {
      sessions: rows.map(toPublic),
      enabled: config.enabled,
      assistant_ready: guidedReady,
      can_start: caller.role === 'owner' && config.enabled && guidedReady && farmAllowed(config, operationId, caller) && !active && !gate,
      // D3a ruling 11: the client hides Add file unless this is exactly true.
      can_upload: config.enabled && mayUpload(operationId, caller) && !gate,
      // D3-M1: the draft (068) is released for this farm; the delete confirm says draft rows leave too.
      can_draft: draftOn && config.enabled && mayUpload(operationId, caller) && !gate,
      ...(gate ? { profile_gate: gate } : {}),
    };
    if (out.can_upload) out.upload_notice_accepted = await uploadActions.noticeAccepted(ownerDbOf(request), operationId).catch(() => false);
    // §16.6: the label of the Settings button ("Start guided setup", "Continue setup", "Set up again").
    if (setupStore) {
      try {
        out.setup_status = (await setupStore.read(ownerDbOf(request), operationId)).status;
      } catch {
        out.setup_status = null;
        log({ type: 'onboarding-setup-read-failed' });
      }
    }
    return json(out);
  }

  /** Runs a clean-up step, retrying once; true when it went through. */
  async function twice(step) {
    for (let i = 0; i < 2; i += 1) {
      try { await step(); return true; } catch { /* retry once */ }
    }
    return false;
  }

  /**
   * §14 ruling 4: undo a half-made start. Afterwards there is no bot member row, no active
   * session and no live Auth login (banned, or deleted when the ban fails). Every step is
   * conditional by id and runs whatever stage failed, since a write that errored may still have
   * landed. Each step is retried once, and the member row and session are read back.
   */
  async function abandonStart(ctx) {
    const at = now().toISOString();
    const done = {
      session: await twice(() => admin.update('onboarding_sessions', new URLSearchParams({ id: `eq.${ctx.sessionId}`, status: 'eq.active' }), {
        status: 'ended', ended_at: at, ended_by: ctx.ownerId, updated_at: at,
      })),
      connection: await twice(() => admin.update('connector_connections', new URLSearchParams({ id: `eq.${ctx.connectionId}`, revoked_at: 'is.null' }), {
        revoked_at: at, revoke_reason: 'onboarding_ended', revoked_by: ctx.ownerId, updated_at: at,
      })),
      member: await twice(() => admin.remove('operation_members', new URLSearchParams({
        operation_id: `eq.${ctx.operationId}`, user_id: `eq.${ctx.botUserId}`, role: 'eq.bot',
      }))),
    };
    let auth = 'banned';
    let revoke = await revokeBotAuth(admin, { botUserId: ctx.botUserId, botEmail: null });
    if (!revoke.banned) revoke = await revokeBotAuth(admin, { botUserId: ctx.botUserId, botEmail: null });
    if (!revoke.banned) auth = (await twice(() => admin.deleteUser(ctx.botUserId))) ? 'deleted' : 'live';
    if (revoke.banned) {
      await twice(() => admin.update('connector_connections', new URLSearchParams({ id: `eq.${ctx.connectionId}` }), { auth_revoked_at: at }));
    }
    // Read back: a member row or an active session left behind is reported (codes only).
    const leftMember = await admin.select('operation_members', new URLSearchParams({ select: 'id', user_id: `eq.${ctx.botUserId}` })).catch(() => null);
    const leftSession = await admin.select('onboarding_sessions', new URLSearchParams({ select: 'id', id: `eq.${ctx.sessionId}`, status: 'eq.active' })).catch(() => null);
    const clean = auth !== 'live' && Array.isArray(leftMember) && !leftMember.length && Array.isArray(leftSession) && !leftSession.length;
    if (!clean) log({ type: 'onboarding-start-cleanup-incomplete', stage: ctx.stage, auth, steps: done });
    await audit({
      operation_id: ctx.operationId, connection_id: ctx.connectionRow ? ctx.connectionId : null, actor_user_id: ctx.ownerId,
      action: 'onboarding_end', client: 'gtho_hosted', oauth_client_id: config.oauthClientId,
      detail: { onboarding_session_id: ctx.sessionRow ? ctx.sessionId : null, start_failed: ctx.stage, auth_revoked: revoke.banned, auth, clean },
    }).catch(() => {});
    return { clean, auth };
  }

  const uniqueViolation = (err) => err instanceof RestError && (err.status === 409 || err.code === '23505');

  async function start(request, operationId) {
    const caller = await requireOwner(request, operationId);
    const existing = await activeSession(operationId, caller.user.id);
    await requireAllowlisted(operationId, caller);
    requireEnabled();
    await profileGate.require(caller);
    requireGuidedReady();
    if (existing) throw httpError(409, 'session-active');
    await requireUnderMonthlyStop();

    const connectionId = randomUUID();
    const sessionId = randomUUID();
    let login;
    try {
      login = await createBotLogin(admin, { connectionId, operationId, label: ONBOARDING_LABEL });
    } catch (err) {
      // No login id came back, so nothing exists to undo: no connection, member or session yet.
      log({ type: 'onboarding-start-failed', stage: 'login', status: err?.status ?? null });
      throw httpError(502, 'start-failed');
    }
    const ctx = {
      operationId, ownerId: caller.user.id, connectionId, sessionId, botUserId: login.userId,
      stage: 'connection', connectionRow: false, memberRow: false, sessionRow: false,
    };
    const startedAt = now();
    const row = {
      id: sessionId, operation_id: operationId, connection_id: connectionId, bot_user_id: login.userId, client: 'gtho_hosted',
      started_by: caller.user.id, started_at: startedAt.toISOString(),
      expires_at: new Date(startedAt.getTime() + sessionLengthDays * DAY_MS).toISOString(), status: 'active', ended_at: null,
    };
    try {
      await admin.insert('connector_connections', {
        id: connectionId, operation_id: operationId, kind: 'onboarding', bot_user_id: login.userId,
        oauth_client_id: config.oauthClientId, client: 'gtho_hosted', label: ONBOARDING_LABEL, created_by: caller.user.id,
        access_level: 'can_save', member_user_id: caller.user.id,
      });
      ctx.connectionRow = true;
      ctx.stage = 'member';
      await admin.insert('operation_members', botMemberRow({
        operationId, botUserId: login.userId, label: ONBOARDING_LABEL, email: login.email, acceptedAt: startedAt.toISOString(),
      }));
      ctx.memberRow = true;
      ctx.stage = 'session';
      await admin.insert('onboarding_sessions', {
        id: sessionId, operation_id: operationId, connection_id: connectionId, bot_user_id: login.userId, client: 'gtho_hosted',
        started_by: caller.user.id, started_at: row.started_at, expires_at: row.expires_at,
      });
      ctx.sessionRow = true;
      ctx.stage = 'audit';
      await audit({
        operation_id: operationId, connection_id: connectionId, actor_user_id: caller.user.id, action: 'onboarding_start',
        client: 'gtho_hosted', oauth_client_id: config.oauthClientId,
        detail: { onboarding_session_id: sessionId, expires_at: row.expires_at, member_user_id: caller.user.id },
      });
    } catch (err) {
      await abandonStart(ctx);
      log({ type: 'onboarding-start-failed', stage: ctx.stage, status: err?.status ?? null });
      if (uniqueViolation(err) && (ctx.stage === 'session' || ctx.stage === 'connection')) throw httpError(409, 'session-active');
      throw err?.status && err.code && !(err instanceof RestError) ? err : httpError(502, 'start-failed');
    }
    if (setupStore) await statusOnStart(request, operationId, caller);
    return json({ session: toPublic(row) }, 201);
  }

  /**
   * §16.5 Reopen: after the session exists, a completed or dismissed farm becomes in_progress
   * (audit setup_reopened {from}); a not_started farm becomes in_progress (no audit). Item states
   * are never cleared. The session already stands, so a failed status write is logged, not undone.
   * A farm with no operation_setup row (only possible if removed after the 066 backfill) gets a fresh row without completed_at, so the dashboard card can reappear until Finish/Dismiss — accepted per Design.
   */
  async function statusOnStart(request, operationId, caller) {
    try {
      const db = ownerDbOf(request);
      const life = await setupStore.ensure(db, operationId);
      if (life.status === 'in_progress') return;
      // Stale (§5 "Stale writes", Design Dec 8): another request changed the status since it was
      // read, so answer 409 before the setup_reopened audit row. The session already stands.
      if (!(await setupStore.setStatus(db, operationId, life, 'in_progress', caller.user.id))) {
        throw httpError(409, 'setup-status-changed');
      }
      if (life.status === 'completed' || life.status === 'dismissed') {
        await audit({
          operation_id: operationId, connection_id: null, actor_user_id: caller.user.id, action: 'setup_reopened',
          client: 'gtho_hosted', detail: { from: life.status },
        });
      }
    } catch (err) {
      if (err?.code === 'setup-status-changed') throw err;
      log({ type: 'onboarding-setup-status-failed', stage: 'start' });
    }
  }

  async function extend(request, operationId) {
    const caller = await requireOwner(request, operationId);
    const row = await activeSession(operationId, caller.user.id);
    await requireAllowlisted(operationId, caller);
    requireEnabled();
    if (!row) throw httpError(409, 'no-active-session');
    const started = Date.parse(row.started_at);
    const current = Date.parse(row.expires_at);
    const ceiling = started + sessionMaxDays * DAY_MS;
    const next = Math.min(current + EXTEND_DAYS * DAY_MS, ceiling);
    if (!(next > current)) throw httpError(409, 'extend-limit');
    const at = now().toISOString();
    const [updated] = await admin.update('onboarding_sessions', new URLSearchParams({ id: `eq.${row.id}`, status: 'eq.active', expires_at: `eq.${row.expires_at}` }), {
      expires_at: new Date(next).toISOString(), updated_at: at,
    });
    if (!updated) throw httpError(409, 'session-changed');
    await audit({
      operation_id: operationId, connection_id: row.connection_id, actor_user_id: caller.user.id, action: 'onboarding_extended',
      client: 'gtho_hosted', oauth_client_id: config.oauthClientId,
      detail: { onboarding_session_id: row.id, from: row.expires_at, to: updated.expires_at },
    });
    return json({ session: toPublic(updated) });
  }

  async function end(request, operationId) {
    const caller = await requireOwner(request, operationId);
    const row = await activeSession(operationId, caller.user.id);
    if (!row) return json({ ended: true, already: true });
    await endSession(row, { status: 'ended', revokeReason: 'onboarding_ended', action: 'onboarding_end', actorId: caller.user.id });
    return json({ ended: true });
  }

  async function previewPage(request, operationId, body) {
    const caller = await requireOwner(request, operationId);
    const row = await activeSession(operationId, caller.user.id);
    await requireAllowlisted(operationId, caller);
    requireEnabled();
    if (!row) throw httpError(409, 'onboarding-session-ended');
    if (typeof body?.preview_id !== 'string' || !PREVIEW_ID.test(body.preview_id)) throw httpError(400, 'preview-required');
    if (!Number.isInteger(body?.page) || body.page < 1 || body.page > BULK_PREVIEW_MAX_PAGE) throw httpError(400, 'page-invalid');
    const out = await withHostedDb(hosted, row, (db) => runToolCall({
      name: 'preview_page', args: { intent: `Show the farmer page ${body.page} of the bulk preview`, preview_id: body.preview_id, page: body.page },
      db, now: () => now().getTime(), surface: 'onboarding',
    }));
    if (out.authFailure) throw httpError(502, 'hosted-login-failed');
    return json(out.envelope);
  }

  /** §14 ruling 5: the farmer's Approve commits by preview id, as the hosted login. */
  async function approve(request, operationId, body) {
    const caller = await requireOwner(request, operationId);
    const row = await activeSession(operationId, caller.user.id);
    await requireAllowlisted(operationId, caller);
    requireEnabled();
    if (!row) throw httpError(409, 'onboarding-session-ended');
    if (typeof body?.preview_id !== 'string' || !PREVIEW_ID.test(body.preview_id)) throw httpError(400, 'preview-required');
    const key = body?.idempotency_key;
    if (typeof key !== 'string' || key.length < 8 || key.length > 128) throw httpError(400, 'idempotency-key-required');
    // Not a tool call: the model's tool surface has no commit (§14 ruling 5, Design FAIL B1).
    const out = await withHostedDb(hosted, row, async (db) => {
      const done = await runOnboardingApprove({ previewId: body.preview_id, idempotencyKey: key, db, now: () => now().getTime() });
      const section = done.authFailure || done.isError ? null : settingsSectionOfCommit(done.envelope?.result);
      let facts = null;
      if (section) facts = await loadSettingsFacts(db, operationId, now().getTime()).catch(() => null);
      return { ...done, section, facts };
    });
    if (out.authFailure) throw httpError(502, 'hosted-login-failed');
    if (!out.section) {
      // Design (prompt v0.1.0 point 3): a committed Approve is written to the transcript (hint and
      // row count only) so the model sees it on the next turn. Non-fatal: the save already stands.
      const committed = out.envelope?.result?.status === 'committed' ? out.envelope.result : null;
      if (committed) {
        try {
          const ownerDb = ownerDbOf(request);
          const conversationId = await sectionConversation(ownerDb, operationId, row);
          if (conversationId) await appendTurn(ownerDb, { operationId, conversationId, speaker: 'tool', text: approvedTurnText(committed, body.preview_id), inputMode: 'tool' });
        } catch {
          log({ type: 'onboarding-approved-turn-failed' });
        }
      }
      return json(out.envelope);
    }
    // §15 ruling 5: a saved settings card marks its section answered (as the owner). The save
    // already happened, so a failed state write is reported, never turned into a failed Approve.
    const ownerDb = ownerDbOf(request);
    let stateRecorded = false;
    let sections = null;
    try {
      if (setupStore) {
        // #437 P6f §16.2: the Approve writes the farm's stored item, not a transcript state turn.
        await recordSettingsItem(ownerDb, operationId, out.section, 'answered', caller.user.id);
        stateRecorded = true;
        if (out.facts) sections = settingsSectionsList(out.facts, await setupStore.storedItems(ownerDb, operationId));
      } else {
        const conversationId = await sectionConversation(ownerDb, operationId, row);
        if (conversationId) {
          await appendTurn(ownerDb, { operationId, conversationId, speaker: 'tool', text: sectionStateText('approve', out.section, 'answered'), inputMode: 'tool' });
          stateRecorded = true;
          if (out.facts) sections = settingsSectionsList(out.facts, await loadSectionStates(ownerDb, { operationId, conversationId }));
        }
      }
    } catch {
      log({ type: 'onboarding-section-state-failed' });
    }
    // Design slice 3 answer 5 and finding F2: the save stands either way, so `saved` is the save's
    // result (always true here) and the marker is reported on its own, never as a failed save.
    const message = stateRecorded ? SETTINGS_SAVED_MESSAGE : SETTINGS_SAVED_MARKER_MISSED_MESSAGE;
    return json({ ...out.envelope, settings_section: { section: out.section, state: 'answered', saved: true, state_recorded: stateRecorded, message }, settings_sections: sections });
  }

  const ownerDbOf = (request) => createOwnerDb({ fetch: fetchFn, supabaseUrl: config.supabaseUrl, anonKey: config.anonKey, token: bearer(request) });

  /** The session's conversation id, created if the prompt is bundled; null when it can't exist yet. */
  async function sectionConversation(ownerDb, operationId, row) {
    if (driver) return (await conversationAndDriver(ownerDb, driver, { operationId, sessionId: row.id, now })).conversation.id;
    const id = await conversationIdFor(row.id);
    const found = await ownerDb.select('assistant_conversations', new URLSearchParams({ select: 'id', id: `eq.${id}`, operation_id: `eq.${operationId}` }));
    return found.length ? id : null;
  }

  /** §15 ruling 5 (T18): the farmer's Keep current / Skip on a settings section. Owner only, I1 order as approve. */
  async function settingsSection(request, operationId, body) {
    const caller = await requireOwner(request, operationId);
    const row = await activeSession(operationId, caller.user.id);
    await requireAllowlisted(operationId, caller);
    requireEnabled();
    if (!row) throw httpError(409, 'onboarding-session-ended');
    if (!SETTINGS_SECTION_IDS.includes(body?.section)) throw httpError(400, 'section-invalid');
    if (!SETTINGS_SECTION_STATES.includes(body?.state)) throw httpError(400, 'state-invalid');
    let facts;
    try {
      facts = await withHostedDb(hosted, row, (db) => loadSettingsFacts(db, operationId, now().getTime()));
    } catch (err) {
      if (err instanceof ToolError) throw httpError(409, 'farm-settings-unavailable');
      throw err;
    }
    if (!availableSections(facts).includes(body.section)) throw httpError(400, 'section-not-offered');
    const ownerDb = ownerDbOf(request);
    if (setupStore) {
      // #437 P6f §16.2: the farm's stored item, so this and setup_item agree.
      await recordSettingsItem(ownerDb, operationId, body.section, body.state, caller.user.id);
      const stored = await setupStore.storedItems(ownerDb, operationId);
      return json({ section: body.section, state: body.state, settings_sections: settingsSectionsList(facts, stored) });
    }
    const conversationId = await sectionConversation(ownerDb, operationId, row);
    if (!conversationId) throw httpError(503, 'setup-assistant-paused');
    await appendTurn(ownerDb, { operationId, conversationId, speaker: 'tool', text: sectionStateText('settings_section', body.section, body.state), inputMode: 'tool' });
    const sections = settingsSectionsList(facts, await loadSectionStates(ownerDb, { operationId, conversationId }));
    return json({ section: body.section, state: body.state, settings_sections: sections });
  }

  // ---- #437 P6f: setup lifecycle (§16) ---------------------------------------------------------

  /** A stored item write by the owner; a not_started farm becomes in_progress (no audit row). */
  async function recordSettingsItem(ownerDb, operationId, itemId, state, actorId) {
    const life = await setupStore.ensure(ownerDb, operationId);
    await setupStore.setItem(ownerDb, operationId, itemId, state, actorId);
    if (life.status === 'not_started') await setupStore.setStatus(ownerDb, operationId, life, 'in_progress', actorId);
  }

  /** §16.1: any accepted human of the farm. */
  async function requireSetupPerson(request, operationId) {
    const caller = await resolveCaller(admin, request, operationId);
    if (!HUMAN_ROLES.includes(caller.role)) throw httpError(403, 'membership-required');
    return caller;
  }

  /**
   * The farm's setup view: lifecycle (restore rule; the owner's read creates the row and runs the
   * one-time carry-over, §7), stored items, the computed data areas (the hosted login while a
   * session is active, else the caller's JWT) and the §16.1 flags.
   */
  async function setupView(request, caller, operationId) {
    const owner = caller.role === 'owner';
    const db = ownerDbOf(request);
    const rows = await settle(operationId, caller.user.id);
    const active = rows.find((r) => r.status === 'active') ?? null;
    const life = owner ? await setupStore.ensure(db, operationId) : await setupStore.read(db, operationId);
    if (owner) {
      try { await setupStore.carryOver(db, operationId, caller.user.id); } catch { log({ type: 'onboarding-setup-carry-over-failed' }); }
    }
    const stored = await setupStore.storedItems(db, operationId);
    const readFarm = async (farmDb) => ({
      facts: await loadSettingsFacts(farmDb, operationId, now().getTime()),
      dataDone: await loadDataAreas(farmDb, operationId),
    });
    let farm;
    try {
      farm = active ? await withHostedDb(hosted, active, readFarm) : await readFarm(db);
    } catch (err) {
      if (err instanceof ToolError) throw httpError(409, 'farm-settings-unavailable');
      throw err;
    }
    const { items, progress } = buildChecklist({ settingsOffered: availableSections(farm.facts), stored, dataDone: farm.dataDone });
    const open = isOpenStatus(life.status);
    const may = config.enabled && guidedReady && owner && farmAllowed(config, operationId, caller);
    // Item 8 (Tim t2211u): a walkthrough started from Settings on a farm that was already finished
    // or dismissed reopens it to in_progress (statusOnStart), but must not bring back the dashboard
    // "Continue setup" card. completed_at / dismissed_at are never cleared on reopen (the 066
    // operation_setup_guard only stamps status_changed_at; setStatus writes only status and the
    // caller's extra), so they mark "ever closed". can_start no longer depends on show_prompt, so
    // the Settings start/continue path still works for a reopened farm.
    const everClosed = !!(life.row?.completed_at || life.row?.dismissed_at);
    const showPrompt = may && open && !everClosed;
    const gate = await gateFor(caller);
    const body = {
      status: life.status, status_reason: life.status_reason ?? null, role: caller.role,
      enabled: config.enabled, assistant_ready: guidedReady, session_active: !!active,
      show_prompt: showPrompt, can_start: may && open && !active && !gate,
      can_finish: owner && open, can_dismiss: owner && open, can_reopen: may && !open && !active && !gate,
      offer_finish: owner && open && items.every((i) => i.state !== 'todo'),
      progress, items,
      can_upload: config.enabled && mayUpload(operationId, caller) && !gate,
      // D3-M1: the draft (068) is released for this farm; the delete confirm says draft rows leave too.
      can_draft: draftOn && config.enabled && mayUpload(operationId, caller) && !gate,
      ...(gate ? { profile_gate: gate } : {}),
    };
    if (body.can_upload) body.upload_notice_accepted = await uploadActions.noticeAccepted(db, operationId).catch(() => false);
    return { body, life, items, active };
  }

  async function setup(request, operationId) {
    const caller = await requireSetupPerson(request, operationId);
    return json((await setupView(request, caller, operationId)).body);
  }

  async function setupItem(request, operationId, body) {
    const caller = await requireOwner(request, operationId);
    if (!config.enabled) throw httpError(503, 'setup-assistant-paused');
    if (!SETUP_ITEM_IDS.includes(body?.item_id)) throw httpError(400, 'item-invalid');
    if (!SETUP_ITEM_STATES.includes(body?.state)) throw httpError(400, 'state-invalid');
    const view = await setupView(request, caller, operationId);
    if (!view.items.some((i) => i.item_id === body.item_id)) throw httpError(400, 'item-not-offered');
    if (body.state === 'answered' && DATA_ITEM_IDS.includes(body.item_id)) throw httpError(400, 'state-invalid');
    const db = ownerDbOf(request);
    await setupStore.setItem(db, operationId, body.item_id, body.state, caller.user.id);
    if (view.life.status === 'not_started') await setupStore.setStatus(db, operationId, view.life, 'in_progress', caller.user.id);
    return json((await setupView(request, caller, operationId)).body);
  }

  async function setupFinish(request, operationId, body) {
    const caller = await requireOwner(request, operationId);
    const view = await setupView(request, caller, operationId);
    if (view.life.status === 'completed') return json({ ...view.body, ended_session: false, skipped_items: [] });
    if (view.life.status === 'dismissed') throw httpError(409, 'setup-dismissed');
    const open = view.items.filter((i) => i.state === 'todo').map((i) => i.item_id);
    if (open.length && body?.confirm_skip_open !== true) return json({ error: 'setup-open-items', open_items: open }, 409);
    const db = ownerDbOf(request);
    const uid = caller.user.id;
    // The status change comes first and is conditional on the status the caller read (§5 "Stale
    // writes"): if another request changed it, answer 409 before any item is skipped, audit row or
    // session end.
    // The guard allows not_started → in_progress → completed, so a farm finished before any
    // item takes both steps.
    let life = view.life;
    if (life.status === 'not_started') {
      if (!(await setupStore.setStatus(db, operationId, life, 'in_progress', uid))) throw httpError(409, 'setup-status-changed');
      life = await setupStore.read(db, operationId);
    }
    if (!(await setupStore.setStatus(db, operationId, life, 'completed', uid, { completed_at: now().toISOString(), completed_by: uid }))) {
      throw httpError(409, 'setup-status-changed');
    }
    for (const id of open) await setupStore.setItem(db, operationId, id, 'skipped', uid);
    await audit({
      operation_id: operationId, connection_id: null, actor_user_id: uid, action: 'setup_finished',
      client: 'gtho_hosted', detail: { skipped_items: open },
    });
    let ended = false;
    if (view.active) {
      try {
        await endSession(view.active, { status: 'ended', revokeReason: 'onboarding_ended', action: 'onboarding_end', actorId: uid });
        ended = true;
      } catch {
        log({ type: 'onboarding-setup-finish-end-failed' });
      }
    }
    const fresh = await setupView(request, caller, operationId);
    return json({ ...fresh.body, ended_session: ended, skipped_items: open });
  }

  async function setupDismiss(request, operationId) {
    const caller = await requireOwner(request, operationId);
    const view = await setupView(request, caller, operationId);
    if (view.life.status === 'dismissed') return json(view.body);
    if (view.life.status === 'completed') throw httpError(409, 'setup-completed');
    const uid = caller.user.id;
    // Conditional on the status the caller read (§5 "Stale writes"): a stale Dismiss is 409, no audit row.
    if (!(await setupStore.setStatus(ownerDbOf(request), operationId, view.life, 'dismissed', uid, { dismissed_at: now().toISOString(), dismissed_by: uid }))) {
      throw httpError(409, 'setup-status-changed');
    }
    await audit({
      operation_id: operationId, connection_id: null, actor_user_id: uid, action: 'setup_dismissed', client: 'gtho_hosted', detail: {},
    });
    return json((await setupView(request, caller, operationId)).body);
  }

  /** §15 rulings 2 to 4: one farmer turn, streamed. I1 order as approve, then the guided gate. */
  async function turn(request, operationId, body) {
    const caller = await requireOwner(request, operationId);
    const row = await activeSession(operationId, caller.user.id);
    await requireAllowlisted(operationId, caller);
    requireEnabled();
    requireGuidedReady();
    if (!row) throw httpError(409, 'onboarding-session-ended');
    // Signup hardening §6.2: every turn, not only Start (a session may outlive a profile change).
    await profileGate.require(caller);
    // §18.4 server 1: kickoff:true with no text opens the chat with the assistant speaking first.
    const kickoff = body?.kickoff === true;
    // Guided setup chat polish item 5 (#711 comment 4356): after_approve:true with the approved
    // card's label, no text. Unlike the kickoff it is allowed mid-chat.
    const afterApprove = body?.after_approve === true;
    // D3a ruling 5: after_upload:true with no text, after upload_done wrote the File added turn.
    const afterUpload = body?.after_upload === true;
    // OI-0323 Q-P1: resume:true with no text, when the farmer reopens an unfinished setup chat.
    const resume = body?.resume === true;
    if (resume && (kickoff || afterApprove || afterUpload || (body?.text !== undefined && body?.text !== null))) throw httpError(400, 'resume-invalid');
    if (afterUpload && (kickoff || afterApprove || (body?.text !== undefined && body?.text !== null))) throw httpError(400, 'after-upload-invalid');
    if ((kickoff || afterApprove) && body?.text !== undefined && body?.text !== null) throw httpError(400, kickoff ? 'kickoff-invalid' : 'after-approve-invalid');
    if (kickoff && afterApprove) throw httpError(400, 'after-approve-invalid');
    const label = typeof body?.label === 'string' ? [...body.label].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('').trim().slice(0, 120) : '';
    if (afterApprove && !label) throw httpError(400, 'after-approve-invalid');
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!kickoff && !afterApprove && !afterUpload && !resume && !text) throw httpError(400, 'text-required');
    if (text.length > MAX_TURN_TEXT) throw httpError(413, 'text-too-long');
    // §15 ruling 4: the transcript is written as the owner (their own JWT), never the service role.
    const ownerDb = ownerDbOf(request);
    // Review follow-up (Design comment 4380): optional outcome 'skipped' for Skip section; default 'approved'.
    const outcome = body?.outcome === undefined || body?.outcome === null ? 'approved' : body.outcome;
    if (outcome !== 'approved' && outcome !== 'skipped') throw httpError(400, 'after-approve-invalid');
    if (!afterApprove && body?.outcome !== undefined) throw httpError(400, 'after-approve-invalid');
    return runTurn({ operationId, session: row, ownerDb, text, kickoff, resume, afterApprove, afterUpload, label: afterApprove ? label : null, outcome, ownerToken: bearer(request) });
  }

  const uploadActions = createUploadActions({
    config, now, randomUUID, log, hosted, withHostedDb, setupStore, stamp: uploadStamp, draftReleased: draftOn,
    // D3-M1 §4.6: the draft import commits each run as the farmer's own approve (Import this draft).
    approve: runOnboardingApprove,
    lock: createConversationLock({ admin, now, turnTimeoutMs: (turnOptions.budgets ?? ONBOARDING_TURN_BUDGETS).turnTimeoutMs, log }),
    conversationOf: sectionConversation, appendTurn,
  });

  /** D3a app actions: I1 order as approve, then the upload gate (403 upload-off), owner only. */
  async function upload(request, operationId, body) {
    const caller = await requireOwner(request, operationId);
    const row = await activeSession(operationId, caller.user.id);
    await requireAllowlisted(operationId, caller);
    requireEnabled();
    if (!mayUpload(operationId, caller)) throw httpError(403, 'upload-off');
    // Signup hardening §6.2 / §6.3: every upload and draft action (guided-setup files only; v1 import
    // in Settings never comes here).
    await profileGate.require(caller);
    if (!row) throw httpError(409, 'onboarding-session-ended');
    const token = bearer(request);
    const ctx = { caller, row, operationId, ownerDb: ownerDbOf(request), storage: storageOf(token) };
    return json(await uploadActions[body.action](ctx, body));
  }

  async function route(request) {
    const url = new URL(request.url);
    if (request.method === 'GET' && /\/eligibility\/?$/.test(url.pathname)) return eligibility(request);
    if (request.method !== 'POST') throw httpError(405, 'method-not-allowed');
    const body = await readJson(request, MAX_BODY_BYTES);
    const operationId = body?.operation_id;
    if (body?.action === 'eligibility') return eligibility(request);
    if (!UUID.test(operationId ?? '')) throw httpError(400, 'operation-required');
    switch (body?.action) {
      case 'sessions': return listSessions(request, operationId);
      case 'start': return start(request, operationId);
      case 'extend': return extend(request, operationId);
      case 'end': return end(request, operationId);
      case 'preview_page': return previewPage(request, operationId, body);
      case 'approve': return approve(request, operationId, body);
      case 'settings_section': return settingsSection(request, operationId, body);
      case 'turn': return turn(request, operationId, body);
      case 'upload_notice': case 'upload_start': case 'upload_done': case 'upload_delete':
      case 'upload_mapping_confirm': case 'upload_update_card':
        // Before 067 is released (ceiling < 67) these behave as unknown actions.
        if (uploadsOn) return upload(request, operationId, body);
        break;
      case 'draft_get': case 'draft_edit': case 'draft_include': case 'draft_leave_out_attention':
      case 'draft_undo': case 'draft_clear': case 'draft_import':
        // D3-M1 §4.9: 403 draft-off while 068 is held; unknown before uploads exist.
        if (draftOn) return upload(request, operationId, body);
        if (uploadsOn) throw httpError(403, 'draft-off');
        break;
      default: break;
    }
    if (setupStore) {
      switch (body?.action) {
        case 'setup': return setup(request, operationId);
        case 'setup_item': return setupItem(request, operationId, body);
        case 'setup_finish': return setupFinish(request, operationId, body);
        case 'setup_dismiss': return setupDismiss(request, operationId);
        default: break;
      }
    }
    throw httpError(400, 'action-invalid');
  }

  return async (request) => {
    try {
      return await route(request);
    } catch (err) {
      if (err?.status && err.code && !(err instanceof RestError)) return json({ error: err.code }, err.status);
      // Codes only: never a token, key, row or message body.
      log({ type: 'onboarding-error', status: err?.status ?? null, code: err instanceof RestError ? err.code : null });
      return json({ error: 'onboarding-failed' }, 502);
    }
  };
}
