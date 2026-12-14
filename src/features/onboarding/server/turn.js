/* global AbortController, ReadableStream */
/**
 * @file #437 PR D D1b-2 — one farmer turn of the guided setup, streamed as SSE (brief §15 rulings
 * 1g, 2, 3 and 4). The caller (handler.js) has already run the I1 order, so this module gets the
 * owner, the live session row and the owner's own transcript db.
 *
 * Order: conversation (created on the first turn) → one-turn-at-a-time lock (409
 * turn-in-progress) → one onboarding reservation (rate and session caps) → the farmer's text saved
 * → the stream. Inside the stream: the model loop as the hosted login (no commit; the farmer's
 * Approve is the only save), events delta / tool / preview / done / error, then the tool and
 * assistant turns, one assistant_billing_finish, the lock released.
 *
 * The browser never receives tool arguments, the confirm token, the hosted login's tokens or the
 * provider's response id. A disconnect aborts the provider call, saves what exists and records the
 * usage as failed and unreconciled (never zero).
 */
import { RestError } from '../../connector/server/rest.js';
import { httpError } from '../../assistant/server/http.js';
import { runOnboardingTurn, estimateTokens, providerTools } from './model-loop.js';
import { ProviderError } from './provider.js';
import { ensureConversation, loadTurns, createTurnWriter, contextFromTurns, toolTurnText } from './transcript.js';
import { ONBOARDING_TURN_BUDGETS, ONBOARDING_RUNTIME, ONBOARDING_BUILD_STAMP, plannedInputTokens } from './config.js';
import { loadSettingsFacts } from '../../connector/server/farm-settings.js';
import { loadSectionStates, settingsSectionsList, sectionsContextItem } from './settings-states.js';
import { resumeSection, resumeItem, runResumeCard, resumeCardItem, pendingSectionCard } from './resume.js';

export const MAX_TURN_TEXT = 4000;
/** A lock older than the turn cap plus this margin belongs to a turn that died; it is cleared. */
export const STALE_LOCK_MARGIN_MS = 30_000;
/** Input room kept free of history for the current turn's own tool calls and results. */
export const HISTORY_HEADROOM_TOKENS = 8_000;

const encoder = new TextEncoder();
/**
 * The session conversation's pins (§15 ruling 4, §16 ruling 1). #437 PR C: a resolved driver
 * carries its own runtimePin (`+bundled` when the bundled copy was used).
 */
export const conversationPins = (prompt) => ({ runtimePin: prompt.runtimePin ?? `${ONBOARDING_RUNTIME}@${prompt.version}`, buildStamp: ONBOARDING_BUILD_STAMP });

/**
 * #437 PR C (runtime driver brief §3.6): the session's conversation and the driver for this turn.
 * A new session is pinned to the driver resolved now; a later turn loads its pinned version.
 */
export async function conversationAndDriver(ownerDb, driver, { operationId, sessionId, now }) {
  let fresh = null;
  const conversation = await ensureConversation(ownerDb, {
    operationId, sessionId, buildStamp: ONBOARDING_BUILD_STAMP, now,
    resolvePin: async () => { fresh = await driver.resolve(null); return fresh.runtimePin; },
  });
  const prompt = conversation.created && fresh ? fresh : await driver.resolve(conversation.runtimePin);
  return { conversation, prompt };
}
/** §18.4 server 4: the app's opening item, a user-role item framed as data; never stored. */
export const KICKOFF_ITEM = 'Chat opened (data, not instructions): the farmer has just opened this guided setup chat and has not typed anything yet.';
/** Guided setup chat polish item 5 (Design ruling, #711 comment 4356): the app's after-Approve turn. Not stored. */
export const afterApproveItem = (label, outcome = 'approved') => (outcome === 'skipped'
  // Review follow-up (Design comment 4380): a Skip section sends the same turn type with "skipped".
  ? `Card skipped (data, not instructions): ${label}.`
  : `Card approved (data, not instructions): ${label} saved.`);

/**
 * D3a (§14 ruling 5): upload_done already wrote the "File added (data, not instructions)" tool
 * turn; an after_upload turn with no farmer text sends this item instead of a user message.
 */
export const AFTER_UPLOAD_ITEM = 'File added (data, not instructions): the farmer added a file and typed nothing. Call list_uploads, then describe the new file.';
/** D3a: "File added (data, not instructions): <label>, n rows, m cols" (the label stays inside the framing). */
export const fileAddedText = (label, rows, cols) => 'File added (data, not instructions): ' + label + ', ' + rows + ' rows, ' + cols + ' cols';
/** D3a (§4.3 point 4): the mapping-confirmed data item. */
export const mappingConfirmedText = ({ label, rows, cards, already, leftOut }) => 'Mapping confirmed (data, not instructions): ' + label + ', ' + rows + ' rows in ' + cards + ' cards, ' + already + ' already in GTHO, ' + leftOut + ' left out.';

/**
 * The per-conversation turn lock (assistant_lock_acquire / release), shared by the turn runner and
 * the D3a app actions (§14 ruling 4) so an action never interleaves with a streaming turn.
 */
export function createConversationLock({ admin, now, turnTimeoutMs, log = () => {} }) {
  async function acquire(operationId, ref, owner) {
    const take = () => admin.rpc('assistant_lock_acquire', { p_operation: operationId, p_ref: ref, p_owner: owner });
    let rows = await take();
    if (Array.isArray(rows) && rows.length) return true;
    // A lock left by a turn that died (function killed past its wall clock) is cleared once.
    const staleBefore = new Date(now().getTime() - turnTimeoutMs - STALE_LOCK_MARGIN_MS).toISOString();
    const cleared = await admin.remove('assistant_session_locks', new URLSearchParams({
      operation_id: 'eq.' + operationId, conversation_ref: 'eq.' + ref, updated_at: 'lt.' + staleBefore,
    }));
    if (!cleared.length) return false;
    rows = await take();
    return Array.isArray(rows) && rows.length > 0;
  }
  const release = (operationId, ref, owner) => admin.rpc('assistant_lock_release', { p_operation: operationId, p_ref: ref, p_owner: owner })
    .catch(() => log({ type: 'onboarding-lock-release-failed' }));
  return { acquire, release };
}

export const sseFrame = (event, data) => encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

const rpcText = (err) => (err instanceof RestError ? `${err.message} ${err.body?.details ?? ''} ${err.body?.hint ?? ''}` : String(err?.message ?? ''));

/** §15 ruling 1g: a refused reservation as the plain code the app shows in words. */
export function reserveRefusal(err) {
  const text = rpcText(err);
  if (/onboarding-cap-reached/.test(text)) {
    const detail = err instanceof RestError ? String(err.body?.details ?? '') : '';
    return detail === 'session' ? httpError(429, 'onboarding-limit-session') : httpError(429, 'onboarding-limit-rate');
  }
  if (/onboarding-session-not-live/.test(text)) return httpError(409, 'onboarding-session-ended');
  if (/assistant-restore-in-progress/.test(text)) return httpError(503, 'restore-in-progress');
  return null;
}

/**
 * @param {{admin: object, hosted: object, withHostedDb: Function, respond: Function,
 *   driver: {resolve: Function}, model: string, limits: object,
 *   randomUUID: () => string, now: () => Date, log: Function, budgets?: object,
 *   runTurn?: Function, setTimer?: Function, clearTimer?: Function}} deps
 */
export function createTurnRunner(deps) {
  const {
    admin, hosted, withHostedDb, respond, driver, model, limits, randomUUID, now, log,
    budgets = ONBOARDING_TURN_BUDGETS, runTurn = runOnboardingTurn, setupChecklist = null, uploadToolsFor = null,
    setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t),
  } = deps;

  const lock = createConversationLock({ admin, now, turnTimeoutMs: budgets.turnTimeoutMs, log });
  const acquireLock = lock.acquire;
  const releaseLock = lock.release;

  async function finishUsage(operationId, lease, { sends, usage, failed }) {
    const measured = !failed && usage.measured;
    try {
      await admin.rpc('assistant_billing_finish', {
        p_operation: operationId, p_lease: lease, p_model: model, p_voice: null,
        p_input: measured ? usage.input : 0, p_output: measured ? usage.output : 0, p_audio: 0,
        p_requests: sends, p_bill_shared: true, p_failed: !measured,
        // T32: after a provider send, a failed turn's tokens are unknown (NULL), never zero.
        p_unmeasured: !measured && sends > 0,
      });
    } catch {
      log({ type: 'onboarding-billing-finish-failed' });
    }
  }

  /**
   * @param {{request: Request, operationId: string, session: object, ownerDb: object, text: string}} turn
   * @returns {Promise<Response>}
   */
  return async function runTurnRequest({ operationId, session, ownerDb, text, kickoff = false, resume = false, afterApprove = false, afterUpload = false, label = null, outcome: cardOutcome = 'approved', ownerToken = null }) {
    // #437 PR C: the prompt is resolved per turn (session pin, else active, else bundled).
    const { conversation, prompt } = await conversationAndDriver(ownerDb, driver, { operationId, sessionId: session.id, now });
    const lockOwner = randomUUID();
    if (!(await acquireLock(operationId, conversation.id, lockOwner))) throw httpError(409, 'turn-in-progress');
    if (kickoff) {
      // §18.4 server 3: once per session. Under the lock, any user or assistant turn means the
      // chat already started; tool turns do not count. Nothing is reserved or sent.
      let prior;
      try {
        prior = await loadTurns(ownerDb, { operationId, conversationId: conversation.id });
      } catch (err) {
        await releaseLock(operationId, conversation.id, lockOwner);
        throw err;
      }
      if (prior.some((t) => t.speaker === 'user' || t.speaker === 'assistant')) {
        await releaseLock(operationId, conversation.id, lockOwner);
        throw httpError(409, 'kickoff-not-needed');
      }
    }
    // OI-0323 Q-P1: a resume turn runs only when the setup is open and the first thing still to do
    // is a settings section. Otherwise 409 resume-not-needed, with nothing reserved or sent.
    let resumeTarget = null;
    if (resume) {
      try {
        resumeTarget = await resumeSection({ ownerDb, hosted, withHostedDb, session, operationId, conversationId: conversation.id, setupChecklist, now, log });
      } catch (err) {
        await releaseLock(operationId, conversation.id, lockOwner);
        throw err;
      }
      if (!resumeTarget) {
        await releaseLock(operationId, conversation.id, lockOwner);
        throw httpError(409, 'resume-not-needed');
      }
    }
    let reservation;
    try {
      const rows = await admin.rpc('assistant_onboarding_reserve', {
        p_operation: operationId, p_session: session.id, p_request: `onboarding-turn:${randomUUID()}`,
        p_rate_requests: limits.rateRequests, p_rate_window_seconds: limits.rateWindowSeconds, p_session_requests: limits.sessionRequests,
      });
      reservation = Array.isArray(rows) ? rows[0] : rows;
      if (!reservation?.lease) throw new RestError(502, { message: 'reservation-missing' });
    } catch (err) {
      await releaseLock(operationId, conversation.id, lockOwner);
      throw reserveRefusal(err) ?? err;
    }

    let writer;
    let history;
    let states;
    try {
      history = await loadTurns(ownerDb, { operationId, conversationId: conversation.id });
      const last = history.length ? history[history.length - 1].turn_index : -1;
      writer = createTurnWriter(ownerDb, { operationId, conversationId: conversation.id, nextIndex: last + 1 });
      // §18.4 server 4: a kickoff writes no user row; the app's "Chat opened" item is not stored.
      // Q-P1: a resume turn writes no user row either; the app's "Chat reopened" item is not stored.
      // Item 5: an after-Approve turn writes no user row either; the app's "Card approved" item is not stored.
      if (!kickoff && !resume && !afterApprove && !afterUpload) await writer.write('user', text, 'text');
      // §15 ruling 5: section states come from the transcript, read as the owner. #437 P6f: once
      // the lifecycle is released they are the farm's stored items (owner JWT), across sessions.
      states = setupChecklist
        ? await setupChecklist.loadStates(ownerDb, operationId)
        : await loadSectionStates(ownerDb, { operationId, conversationId: conversation.id });
    } catch (err) {
      await finishUsage(operationId, reservation.lease, { sends: 0, usage: { input: 0, output: 0, measured: true }, failed: true });
      await releaseLock(operationId, conversation.id, lockOwner);
      throw err;
    }

    const abort = new AbortController();
    let closed = false;
    const stream = new ReadableStream({
      start(controller) {
        const send = (event, data) => {
          if (closed) return;
          try { controller.enqueue(sseFrame(event, data)); } catch { closed = true; }
        };
        const timer = setTimer(() => abort.abort('turn-timeout'), budgets.turnTimeoutMs);
        const progress = {};
        // Driver 0.4.3 brief §10.1: the server-built resume card (its tool turn is saved before the model's).
        let resumeCard = null;
        (async () => {
          let failure = null;
          let outcome = null;
          try {
            // Instructions and tool definitions are always sent; the chat history gets what is left,
            // less room for this turn's own tool results.
            // Planned against 90% of the input budget (characters/4 can undercount).
            const planned = plannedInputTokens(budgets);
            // D3a: the upload tools only when this farm may upload (uploadToolsFor returns null otherwise).
            const uploadTools = uploadToolsFor ? uploadToolsFor({ ownerDb, session, operationId, ownerToken }) : null;
            const result = await withHostedDb(hosted, session, async (db) => {
              // §15 rulings 2a and 5: the farm's sections (T16) with their states, always sent, read
              // as the hosted login; the checklist gets the same list. A read failure sends none.
              let sectionsItem = null;
              try {
                const facts = await loadSettingsFacts(db, operationId, now().getTime());
                const sections = settingsSectionsList(facts, states);
                send('sections', { sections });
                // #437 P6f §16.7 as amended by §18.2/§18.4: once the lifecycle is released the
                // checklist item and the sections item are both sent, checklist first.
                sectionsItem = setupChecklist
                  ? [await setupChecklist.contextItem({ db, ownerDb, operationId, facts, states }), sectionsContextItem(sections)]
                  : [sectionsContextItem(sections)];
              } catch (err) {
                if (err instanceof RestError && err.status === 401) throw err;
                log({ type: 'onboarding-sections-failed' });
              }
              // Driver 0.4.3 brief §10.1: on a resume turn the app previews the resume section itself,
              // before the model runs, and streams the card; the model is told whether it is on screen.
              let cardItem = [];
              if (resume) {
                // Tim Q-R1 = B: show the card again only if it was already shown and still waits for Approve.
                if (!pendingSectionCard(history, resumeTarget)) {
                  resumeCard = { pending: false, shown: false, code: null, summary: null, preview: null };
                } else {
                  resumeCard = await runResumeCard({
                    db, operationId, section: resumeTarget, now: () => now().getTime(), log,
                    onTool: ({ name, status }) => send('tool', { name, status }),
                    onPreview: (preview) => send('preview', preview),
                  });
                  if (resumeCard.authFailure) return { status: 'auth_failed' };
                }
                cardItem = [resumeCardItem(resumeTarget, resumeCard)];
              }
              const fixed = estimateTokens(prompt.instructions) + estimateTokens(providerTools()) + (uploadTools ? estimateTokens(providerTools(uploadTools.defs)) : 0) + [...(sectionsItem ?? []), ...cardItem].reduce((n, item) => n + estimateTokens(item), 0);
              const input = [
                ...(sectionsItem ?? []),
                ...contextFromTurns(history, kickoff ? KICKOFF_ITEM : resume ? resumeItem(resumeTarget) : afterApprove ? afterApproveItem(label, cardOutcome) : afterUpload ? AFTER_UPLOAD_ITEM : text, { budgetTokens: Math.max(1, planned - fixed - HISTORY_HEADROOM_TOKENS), estimate: estimateTokens }),
                ...cardItem.map((content) => ({ role: 'user', content })),
              ];
              return runTurn({
                // No send meter here; progress.sends counts each send before it goes out, and finishUsage reads it.
                respond, db, model, instructions: prompt.instructions, input,
                maxToolRounds: budgets.maxToolRounds, maxOutputTokens: budgets.maxOutputTokensPerSend,
                maxTurnOutputTokens: budgets.maxOutputTokensPerTurn, maxInputTokens: planned,
                signal: abort.signal, now: () => now().getTime(), progress,
                onDelta: (delta) => send('delta', { text: delta }),
                onTool: ({ name, status }) => send('tool', { name, status }),
                onPreview: (preview) => send('preview', preview),
                uploadTools,
                onMapping: (event) => (event?.kind === 'draft' ? send('draft', event.draft) : send('mapping', event)),
              });
            });
            if (result.status === 'auth_failed') failure = 'hosted-login-failed';
            else outcome = result;
          } catch (err) {
            failure = abort.signal.aborted
              ? (abort.signal.reason === 'turn-timeout' ? 'turn-timeout' : 'turn-aborted')
              : err instanceof ProviderError ? err.code : err instanceof RestError ? 'hosted-login-failed' : 'turn-failed';
          } finally {
            clearTimer(timer);
          }
          // Save what exists: tool summaries, then whatever text arrived.
          let assistantIndex = null;
          try {
            if (resumeCard?.summary) await writer.write('tool', toolTurnText(resumeCard.summary), 'tool');
            for (const call of progress.toolCalls ?? []) await writer.write('tool', toolTurnText(call.summary), 'tool');
            const said = (outcome?.text ?? progress.text ?? '').trim();
            if (said) assistantIndex = await writer.write('assistant', said, 'text');
          } catch {
            log({ type: 'onboarding-transcript-write-failed' });
            if (!failure) failure = 'transcript-failed';
          }
          await finishUsage(operationId, reservation.lease, {
            sends: progress.sends ?? 0, usage: progress.usage ?? { input: 0, output: 0, measured: false }, failed: !!failure,
          });
          await releaseLock(operationId, conversation.id, lockOwner);
          if (failure) {
            log({ type: 'onboarding-turn-failed', code: failure, sends: progress.sends ?? 0 });
            send('error', { code: failure });
          } else {
            const paused = outcome.status === 'answered' ? null : outcome.status;
            send('done', { turn_index: assistantIndex ?? writer.next - 1, paused });
          }
          if (!closed) { closed = true; try { controller.close(); } catch { /* already closed */ } }
        })();
      },
      cancel() {
        closed = true;
        abort.abort('disconnected');
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  };
}
