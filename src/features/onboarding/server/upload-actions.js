/**
 * @file #437 PR D Phase 2 D3a — the upload app actions (brief §4.7, §4.14; Design §14 rulings 3, 4,
 * 5, 7, 11, 12, 14). Not model tools. The handler runs the I1 order, the upload gate
 * (released >= 67, uploadAllowed) and the kill switch first; every action here is owner only and
 * runs as the owner (their JWT) apart from the farm reads and the bulk_insert previews, which run
 * as the hosted login. The actions that write a tool turn (upload_done, upload_mapping_confirm,
 * upload_update_card) hold the per-conversation turn lock and make no model call and no
 * reservation; the model sees the data item on the farmer's next message.
 */
import { httpError } from '../../assistant/server/http.js';
import { UPLOAD_SANITY_CAPS } from './config.js';
import { fileAddedText, mappingConfirmedText } from './turn.js';
import {
  FILE_COLUMNS, cleanLabel, publicFile, fileOf, mappingOf, readRows, rowsPath, fileFolder, loadFarmContext, rowSetOf, buildCard,
  freezePlan, planOf, planTotal, stampDeleteAfter,
} from './upload-files.js';
import { mergeLeftOut } from './card-emitter.js';

/** The exact approved notice (Q-U1 A, brief §12). Shown by the app; kept here for the tests. */
export const UPLOAD_NOTICE_TEXT = "Files and photos you add go to the same outside AI service, so it can read them. That service does not use them to train its AI; its copy is deleted within 30 days. Spreadsheets are read on your device, and only their rows are sent. GTHO keeps your photos, and the rows read from your files, privately for the farm owner until 30 days after this setup session ends, so the assistant can read them again. You can delete any file sooner; that doesn't remove records you already approved. Nothing from a file is saved to your farm until you press Approve. Please don't upload passwords, card numbers or other people's contact details.";

const okKind = (k) => k === 'spreadsheet';

/**
 * @param {{config: object, now: () => Date, randomUUID: () => string, log: Function, hosted: object,
 *   withHostedDb: Function, lock: {acquire: Function, release: Function}, conversationOf: Function,
 *   appendTurn: Function, setupStore: object|null, stamp: number}} deps
 */
import { createDraftActions, draftUpdatedText } from './draft-actions.js';
import { fillDraft, deleteFileDraftRows, runningImport } from './draft-store.js';
import { convertValue } from './row-builder.js';

export function createUploadActions(deps) {
  const { config, now, randomUUID, log, hosted, withHostedDb, lock, conversationOf, appendTurn, setupStore, stamp, draftReleased = false, approve } = deps;
  const limits = () => config.uploadLimits;

  async function noticeAccepted(ownerDb, operationId) {
    if (!setupStore) return false;
    const [row] = await ownerDb.select('operation_setup', new URLSearchParams({ select: 'operation_id,upload_notice_accepted_at', operation_id: 'eq.' + operationId }));
    return !!row?.upload_notice_accepted_at;
  }

  /** Runs work under the conversation's turn lock, then writes its tool turn (data-framed). */
  async function locked(ctx, work) {
    const conversationId = await conversationOf(ctx.ownerDb, ctx.operationId, ctx.row);
    if (!conversationId) throw httpError(409, 'onboarding-session-ended');
    const owner = randomUUID();
    if (!(await lock.acquire(ctx.operationId, conversationId, owner))) throw httpError(409, 'turn-in-progress');
    try {
      const { body, turn } = await work();
      if (turn) {
        try {
          await appendTurn(ctx.ownerDb, { operationId: ctx.operationId, conversationId, speaker: 'tool', text: turn, inputMode: 'tool' });
        } catch {
          log({ type: 'onboarding-upload-turn-failed' });
        }
      }
      return body;
    } finally {
      await lock.release(ctx.operationId, conversationId, owner);
    }
  }

  /** Q-U1 A: the owner accepts the notice once per farm; the 067 guard stamps when and who. */
  async function uploadNotice(ctx) {
    if (!setupStore) throw httpError(400, 'action-invalid');
    await setupStore.ensure(ctx.ownerDb, ctx.operationId);
    await ctx.ownerDb.update('operation_setup', new URLSearchParams({ operation_id: 'eq.' + ctx.operationId, upload_notice_accepted_at: 'is.null' }), { upload_notice_accepted_at: now().toISOString() });
    return { upload_notice_accepted: await noticeAccepted(ctx.ownerDb, ctx.operationId) };
  }

  async function uploadStart(ctx, body) {
    if (!(await noticeAccepted(ctx.ownerDb, ctx.operationId))) throw httpError(409, 'upload-notice-required');
    const kind = body?.kind ?? 'spreadsheet';
    if (!okKind(kind)) throw httpError(400, 'upload-type');
    const label = cleanLabel(body?.label);
    if (!label) throw httpError(400, 'upload-invalid');
    const bytes = body?.byte_size;
    if (!Number.isInteger(bytes) || bytes < 1) throw httpError(400, 'upload-invalid');
    if (bytes > UPLOAD_SANITY_CAPS.rowsJsonBytes) throw httpError(413, 'upload-too-large');
    const rows = body?.row_count;
    if (!Number.isInteger(rows) || rows < 1) throw httpError(400, 'upload-invalid');
    if (rows > Math.min(limits().spreadsheetRows, UPLOAD_SANITY_CAPS.maxSpreadsheetRows)) throw httpError(413, 'upload-too-many-rows');
    const existing = await ctx.ownerDb.select('onboarding_files', new URLSearchParams({ select: 'id', operation_id: 'eq.' + ctx.operationId, session_id: 'eq.' + ctx.row.id, status: 'neq.deleted' }));
    if (existing.length >= limits().uploadFilesPerSession) throw httpError(429, 'upload-limit-files');
    const file = { id: randomUUID(), operation_id: ctx.operationId, session_id: ctx.row.id, label, kind, byte_size: bytes, row_count: rows, status: 'uploading', created_by: ctx.caller.user.id };
    await ctx.ownerDb.insert('onboarding_files', file);
    const uploadUrl = await ctx.storage.signUpload(rowsPath(file));
    log({ type: 'onboarding-upload-started', bytes, rows });
    return { file_id: file.id, upload_url: uploadUrl, max_bytes: UPLOAD_SANITY_CAPS.rowsJsonBytes };
  }

  async function uploadDone(ctx, body) {
    return locked(ctx, async () => {
      const file = await fileOf(ctx.ownerDb, ctx.row, body?.file_id);
      if (file.status !== 'uploading') return { body: { file: publicFile(file) }, turn: null };
      let rows;
      try {
        rows = await readRows(ctx.storage, file, { maxRows: limits().spreadsheetRows });
      } catch (err) {
        await ctx.ownerDb.update('onboarding_files', new URLSearchParams({ id: 'eq.' + file.id, operation_id: 'eq.' + file.operation_id }), { status: 'failed' }).catch(() => {});
        await ctx.storage.remove([rowsPath(file)]).catch(() => {});
        log({ type: 'onboarding-upload-refused', code: err?.code ?? 'upload-unreadable' });
        throw err;
      }
      const [done] = await ctx.ownerDb.update('onboarding_files', new URLSearchParams({ id: 'eq.' + file.id, operation_id: 'eq.' + file.operation_id, status: 'eq.uploading' }), { status: 'ready', row_count: rows.rows.length });
      log({ type: 'onboarding-upload-ready', rows: rows.rows.length, cols: rows.header.length });
      return { body: { file: publicFile(done ?? { ...file, status: 'ready', row_count: rows.rows.length }, { col_count: rows.header.length }) }, turn: fileAddedText(file.label, rows.rows.length, rows.header.length) };
    });
  }

  /** §4.7: the farmer deletes a file. Objects go; the row is marked deleted; approved records stay. */
  async function uploadDelete(ctx, body) {
    const file = await fileOf(ctx.ownerDb, ctx.row, body?.file_id);
    // Review nit: not while a draft import runs, so a run's rows can't be deleted under it.
    if (draftReleased && await runningImport(ctx.ownerDb, ctx.operationId)) throw httpError(409, 'draft-import-running');
    await ctx.storage.remove([rowsPath(file), fileFolder(file)]);
    await ctx.ownerDb.update('onboarding_files', new URLSearchParams({ id: 'eq.' + file.id, operation_id: 'eq.' + file.operation_id }), { status: 'deleted', deleted_at: now().toISOString() });
    // D3-M1 §4.8, Q-M1 default A (pending with Tim): the file's rows not imported leave the draft.
    if (draftReleased) await deleteFileDraftRows(ctx.ownerDb, ctx.operationId, file.id);
    log({ type: 'onboarding-upload-deleted' });
    return { deleted: true, file_id: file.id };
  }

  /** Reads everything a card needs: the file, its rows, the farm context and the row set. */
  async function cardContext(ctx, mapping, db) {
    const file = await fileOf(ctx.ownerDb, ctx.row, mapping.file_id);
    const rows = await readRows(ctx.storage, file, { maxRows: limits().spreadsheetRows });
    // B1: the draft's fields and checks (storage location) only when the draft is released.
    const farm = { ...(await loadFarmContext(db, ctx.operationId, mapping.table_name, stamp)), draft: draftReleased };
    return { file, farm, rowSet: rowSetOf({ rows, file, mapping, farm }) };
  }

  const nowMs = () => now().getTime();

  /** U2 / ruling 3: Use this mapping. A stale hash is refused; builds card 1 only. */
  async function mappingConfirm(ctx, body) {
    return locked(ctx, async () => {
      const mapping = await mappingOf(ctx.ownerDb, ctx.operationId, body?.mapping_id);
      if (mapping.status === 'replaced' || mapping.hash !== body?.hash) throw httpError(409, 'mapping-stale');
      return withHostedDb(hosted, ctx.row, async (db) => {
        const { file, farm, rowSet } = await cardContext(ctx, mapping, db);
        if (draftReleased) return fillFromMapping(ctx, { mapping, file, farm, rowSet });
        // Review 4463 B1/B2: the card plan is frozen here, once, and stored on the mapping.
        const plan = mapping.plan ?? freezePlan(rowSet, mapping.table_name);
        if (mapping.status === 'proposed' || !mapping.plan) {
          await ctx.ownerDb.update('onboarding_file_mappings', new URLSearchParams({ id: 'eq.' + mapping.id, operation_id: 'eq.' + ctx.operationId, status: 'eq.' + mapping.status }), { status: 'confirmed', plan });
        }
        const confirmed = { ...mapping, status: 'confirmed', plan };
        const card = await buildCard({ db, now: nowMs, rowSet, k: 1, file, mapping: confirmed, farm });
        return {
          body: { cards: [card] },
          turn: mappingConfirmedText({ label: file.label, rows: rowSet.length, cards: planTotal(plan), already: plan.totals.already, leftOut: plan.totals.left_out }),
        };
      });
    });
  }

  /**
   * Update card (U5) and the next card after an Approve (ruling 3): card k of the frozen plan,
   * rebuilt with a fresh preview token. left_out_rows: this card's unticked rows (merged into the
   * mapping, seam 7). Which animals were approved is read from the farm, never from the client.
   */
  async function updateCard(ctx, body) {
    return locked(ctx, async () => {
      let mapping = await mappingOf(ctx.ownerDb, ctx.operationId, body?.mapping_id);
      if (mapping.status !== 'confirmed' || mapping.hash !== body?.hash) throw httpError(409, 'mapping-stale');
      const plan = planOf(mapping);
      const k = body?.card;
      if (!Number.isInteger(k) || k < 1 || k > planTotal(plan)) throw httpError(400, 'card-invalid');
      return withHostedDb(hosted, ctx.row, async (db) => {
        let { file, farm, rowSet } = await cardContext(ctx, mapping, db);
        if (Array.isArray(body?.left_out_rows) && k <= plan.row_cards.length) {
          const next = mergeLeftOut(mapping.left_out_rows, plan.row_cards[k - 1], body.left_out_rows.filter(Number.isInteger));
          const [saved] = await ctx.ownerDb.update('onboarding_file_mappings', new URLSearchParams({ id: 'eq.' + mapping.id, operation_id: 'eq.' + ctx.operationId }), { left_out_rows: next });
          mapping = saved ?? { ...mapping, left_out_rows: next };
          rowSet = rowSetOf({ rows: await readRows(ctx.storage, file, { maxRows: limits().spreadsheetRows }), file, mapping, farm });
        }
        const card = await buildCard({ db, now: nowMs, rowSet, k, file, mapping, farm });
        const turn = Array.isArray(body?.left_out_rows)
          ? 'Card updated (data, not instructions): ' + file.label + ', card ' + k + ' of ' + card.total_cards + ', ' + card.include_rows.length + ' rows to add.'
          : null;
        return { body: { cards: [card] }, turn };
      });
    });
  }

  /** D3-M1 §4.1: once 068 is released, Use this mapping fills the draft instead of building card 1. */
  async function fillFromMapping(ctx, { mapping, file, farm, rowSet }) {
    const filled = await fillDraft({ ownerDb: ctx.ownerDb, operationId: ctx.operationId, session: ctx.row, file, mapping, rowSet, farm, stamp, convertValue, randomUUID });
    await ctx.ownerDb.update('onboarding_file_mappings', new URLSearchParams({ id: 'eq.' + mapping.id, operation_id: 'eq.' + ctx.operationId }), { status: 'confirmed', plan: null });
    const view = await draft.view(ctx.ownerDb, ctx.operationId, {});
    return {
      body: { draft: { ...view.draft, rows: [] } },
      turn: draftUpdatedText({ label: file.label, added: filled.added, add: filled.counts.add, already: filled.counts.already, attention: filled.counts.attention }),
    };
  }

  const draft = createDraftActions({ now, randomUUID, hosted, withHostedDb, stamp, locked, approve, log });

  return {
    ...(draftReleased ? draft.actions : {}),
    draft,
    upload_notice: uploadNotice,
    upload_start: uploadStart,
    upload_done: uploadDone,
    upload_delete: uploadDelete,
    upload_mapping_confirm: mappingConfirm,
    upload_update_card: updateCard,
    noticeAccepted,
  };
}

/** Ruling 9: End, expiry and Finish stamp delete_after (session end + 30 days). Best effort. */
export async function stampSessionFiles(admin, session, endedAtMs, log = () => {}) {
  try {
    await stampDeleteAfter(admin, session, endedAtMs);
  } catch {
    log({ type: 'onboarding-upload-stamp-failed' });
  }
}

export { FILE_COLUMNS };
