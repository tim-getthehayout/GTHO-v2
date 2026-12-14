/** @file #437 PR D D1b-2 — browser client for `gtho-onboarding`. Sends the caller's own Supabase
 * session JWT; never a bot token. No token, link or id from the server is kept here.
 * Slice 4 adds the session actions, the streamed `turn` (§15 ruling 3), Approve by preview id,
 * the settings_section action and the transcript read-back (§15 ruling 3: the client recovers by
 * re-reading the transcript, as the owner, under 065's owner-only policies; never into the store). */
import { readTurnStream } from './sse.js';

export class OnboardingApiError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

export function createOnboardingApi({ supabaseUrl, anonKey, getAccessToken, fetch = (...args) => globalThis.fetch(...args), readTurns = null }) {
  if (!supabaseUrl || !anonKey || typeof getAccessToken !== 'function') throw new Error('onboarding-api-config-required');
  const url = `${supabaseUrl.replace(/\/$/, '')}/functions/v1/gtho-onboarding`;
  async function send(body, signal) {
    const token = await getAccessToken();
    if (!token) throw new OnboardingApiError(401, 'unauthenticated');
    return fetch(url, {
      method: 'POST', signal,
      headers: { authorization: `Bearer ${token}`, apikey: anonKey, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  async function post(body, { signal } = {}) {
    const response = await send(body, signal);
    let json = null;
    try { json = await response.json(); } catch { /* empty body */ }
    if (!response.ok) throw new OnboardingApiError(response.status, json?.error ?? 'request-failed');
    return json;
  }
  return {
    /** §3.1: verified JWT only; no farm yet, no model call, no billing. */
    eligibility({ signal } = {}) { return post({ action: 'eligibility' }, { signal }); },
    /** Every accepted person of the farm: {sessions, enabled, assistant_ready, can_start}. */
    sessions(operationId) { return post({ action: 'sessions', operation_id: operationId }); },
    start(operationId) { return post({ action: 'start', operation_id: operationId }); },
    extend(operationId) { return post({ action: 'extend', operation_id: operationId }); },
    end(operationId) { return post({ action: 'end', operation_id: operationId }); },
    previewPage(operationId, previewId, page) { return post({ action: 'preview_page', operation_id: operationId, preview_id: previewId, page }); },
    approve(operationId, previewId, idempotencyKey) {
      return post({ action: 'approve', operation_id: operationId, preview_id: previewId, idempotency_key: idempotencyKey });
    },
    settingsSection(operationId, section, state) { return post({ action: 'settings_section', operation_id: operationId, section, state }); },
    /** #437 P6f §16.1: the farm's setup state and checklist (any accepted person). */
    setup(operationId) { return post({ action: 'setup', operation_id: operationId }); },
    /** §16.2 (owner): answered | skipped | untouched. */
    setupItem(operationId, itemId, state) { return post({ action: 'setup_item', operation_id: operationId, item_id: itemId, state }); },
    /**
     * §16.3 (owner). A 409 setup-open-items carries the open item ids on the error (`openItems`).
     */
    async setupFinish(operationId, confirmSkipOpen = false) {
      const response = await send({ action: 'setup_finish', operation_id: operationId, confirm_skip_open: confirmSkipOpen === true });
      let json = null;
      try { json = await response.json(); } catch { /* empty body */ }
      if (!response.ok) {
        const err = new OnboardingApiError(response.status, json?.error ?? 'request-failed');
        if (Array.isArray(json?.open_items)) err.openItems = json.open_items;
        throw err;
      }
      return json;
    },
    /** §16.4 (owner): "Don't show this again". */
    setupDismiss(operationId) { return post({ action: 'setup_dismiss', operation_id: operationId }); },
    /**
     * One farmer turn. A refusal before the stream (409, 413, 429, 503 …) throws OnboardingApiError;
     * otherwise each event goes to onEvent({event, data}) in order.
     */
    async turn(operationId, text, onEvent, { signal, kickoff = false, resume = false, afterApprove = false, afterUpload = false, label = null, outcome = null } = {}) {
      // §18.4: the kickoff sends kickoff:true and no text field.
      // Item 5 (#711 comment 4356): after an Approve the app sends after_approve:true and the card's label, no text field.
      const body = afterApprove ? { action: 'turn', operation_id: operationId, after_approve: true, label, ...(outcome === 'skipped' ? { outcome: 'skipped' } : {}) }
        : kickoff ? { action: 'turn', operation_id: operationId, kickoff: true }
          // OI-0323 Q-P1: a reopened unfinished chat sends resume:true and no text field.
          : resume ? { action: 'turn', operation_id: operationId, resume: true }
          // D3a ruling 5: after upload_done with nothing typed, after_upload:true and no text field.
          : afterUpload ? { action: 'turn', operation_id: operationId, after_upload: true } : { action: 'turn', operation_id: operationId, text };
      const response = await send(body, signal);
      const type = response.headers?.get?.('content-type') ?? '';
      if (!response.ok || !type.startsWith('text/event-stream')) {
        let json = null;
        try { json = await response.json(); } catch { /* empty body */ }
        throw new OnboardingApiError(response.ok ? 502 : response.status, json?.error ?? 'request-failed');
      }
      await readTurnStream(response, onEvent);
    },
    // ---- D3a uploads (owner only; the server refuses upload-off unless the farm may upload) ----
    uploadNotice(operationId) { return post({ action: 'upload_notice', operation_id: operationId }); },
    uploadStart(operationId, { label, kind, byte_size: byteSize, row_count: rowCount }) {
      return post({ action: 'upload_start', operation_id: operationId, label, kind, byte_size: byteSize, row_count: rowCount });
    },
    uploadDone(operationId, fileId) { return post({ action: 'upload_done', operation_id: operationId, file_id: fileId }); },
    uploadDelete(operationId, fileId) { return post({ action: 'upload_delete', operation_id: operationId, file_id: fileId }); },
    // D3-M1 §4.4: the draft actions (exist once 068 is released).
    draftGet(operationId, { table = null, status = null, page = 1 } = {}) { return post({ action: 'draft_get', operation_id: operationId, ...(table ? { table } : {}), ...(status ? { status } : {}), page }); },
    draftEdit(operationId, { version, ref, field, value, units }) { return post({ action: 'draft_edit', operation_id: operationId, version, ref, field, value, ...(units ? { units } : {}) }); },
    draftInclude(operationId, { version, refs, include }) { return post({ action: 'draft_include', operation_id: operationId, version, refs, include }); },
    draftLeaveOutAttention(operationId, { version, table = null }) { return post({ action: 'draft_leave_out_attention', operation_id: operationId, version, ...(table ? { table } : {}) }); },
    draftUndo(operationId, { version }) { return post({ action: 'draft_undo', operation_id: operationId, version }); },
    draftClear(operationId, { version }) { return post({ action: 'draft_clear', operation_id: operationId, version, confirm: true }); },
    draftImport(operationId, { version, hash, importId }) { return post({ action: 'draft_import', operation_id: operationId, ...(importId ? { import_id: importId } : { version, hash }) }); },
    uploadMappingConfirm(operationId, mappingId, hash) { return post({ action: 'upload_mapping_confirm', operation_id: operationId, mapping_id: mappingId, hash }); },
    uploadUpdateCard(operationId, { mappingId, hash, card, leftOutRows }) {
      return post({ action: 'upload_update_card', operation_id: operationId, mapping_id: mappingId, hash, card, ...(Array.isArray(leftOutRows) ? { left_out_rows: leftOutRows } : {}) });
    },
    /**
     * PUTs the parsed rows.json (never the original file) to the signed upload URL the server
     * minted with the owner's JWT. No auth header: the URL's token is the permission.
     */
    async putRows(uploadUrl, text) {
      const response = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: text });
      if (!response.ok) throw new OnboardingApiError(response.status, 'upload-failed');
    },
    /** The session's earlier farmer and assistant turns, oldest first (owner-only RLS). */
    async history(operationId, sessionId) {
      if (!readTurns) return [];
      return readTurns(operationId, sessionId);
    },
  };
}

let defaultApi = null;
/** The app's API instance (lazy, so tests can pass their own). */
export async function getOnboardingApi() {
  if (defaultApi) return defaultApi;
  const { supabase } = await import('../../../data/supabase-client.js');
  if (!supabase) return null;
  defaultApi = createOnboardingApi({
    supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
    anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
    getAccessToken: async () => (await supabase.auth.getSession()).data.session?.access_token,
    readTurns: (operationId, sessionId) => readSessionTurns(supabase, operationId, sessionId),
  });
  return defaultApi;
}
export function _setOnboardingApi(api) { defaultApi = api; }

/** Number of earlier turns the chat shows after a reload. */
export const HISTORY_TURNS = 200;

/**
 * Reads a session's user and assistant turns with the signed-in owner's own client. Tool turns
 * (summaries and section states) are not shown in the chat. Nothing is written to the store.
 */
export async function readSessionTurns(client, operationId, sessionId) {
  const conv = await client.from('assistant_conversations').select('id').eq('operation_id', operationId).eq('session_id', sessionId).limit(1);
  const id = conv.data?.[0]?.id;
  if (conv.error || !id) return [];
  const turns = await client.from('assistant_transcript_turns').select('turn_index,speaker,text')
    .eq('operation_id', operationId).eq('conversation_id', id).in('speaker', ['user', 'assistant'])
    .order('turn_index', { ascending: false }).limit(HISTORY_TURNS);
  if (turns.error) return [];
  return [...(turns.data ?? [])].reverse().map((r) => ({ speaker: r.speaker, text: String(r.text ?? '') }));
}
