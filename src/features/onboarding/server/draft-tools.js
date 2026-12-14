/**
 * @file #437 PR D Phase 2 D3-M1 §4.5: the five draft tools of the model. They name rows by ref only
 * and run the same row changes as the app (draft-actions.js ops), through the owner db. There is
 * no clear, import or commit tool: only the farmer clears or imports. Everything in a row is data.
 */
import { ONBOARDING_DRAFT_TOOL_NAMES } from '../../connector/server/tools.js';
import { DRAFT_LIMITS, DRAFT_TABLES, DRAFT_STATUSES } from './draft-store.js';

const VERSION = { type: 'integer', minimum: 0, description: 'The draft version draft_view returned.' };
const REFS = { type: 'array', minItems: 1, maxItems: DRAFT_LIMITS.modelRefs, items: { type: 'integer', minimum: 1 } };

export const DRAFT_TOOL_DEFS = Object.freeze([
  {
    name: 'draft_view',
    description: 'Read the farmer\'s draft (rows from added files waiting to be imported): counts, version and at most 25 rows by ref, filtered by table and status. Also shows the farmer the draft card. Read-only.',
    inputSchema: { type: 'object', properties: { table: { type: 'string', enum: [...DRAFT_TABLES] }, status: { type: 'string', enum: [...DRAFT_STATUSES] }, page: { type: 'integer', minimum: 1 } }, additionalProperties: false },
  },
  {
    name: 'draft_fix_rows',
    description: 'Change cells of draft rows (at most 25 changes), each {ref, field, value}. Values are what the farmer told you, as text. The rows are checked again; nothing is saved to the farm.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['version', 'changes'],
      properties: { version: VERSION, changes: { type: 'array', minItems: 1, maxItems: DRAFT_LIMITS.modelChanges, items: { type: 'object', additionalProperties: false, required: ['ref', 'field', 'value'], properties: { ref: { type: 'integer', minimum: 1 }, field: { type: 'string' }, value: { type: ['string', 'number', 'null'] } } } } },
    },
  },
  {
    name: 'draft_remove_rows',
    description: 'Leave draft rows out of the import (at most 100 refs), when the farmer asks.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['version', 'refs'], properties: { version: VERSION, refs: REFS, reason: { type: 'string', maxLength: 200 } } },
  },
  {
    name: 'draft_restore_rows',
    description: 'Take left-out draft rows back in (at most 100 refs), when the farmer asks.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['version', 'refs'], properties: { version: VERSION, refs: REFS } },
  },
  {
    name: 'draft_undo_last',
    description: 'Undo the last change to the draft (one level).',
    inputSchema: { type: 'object', additionalProperties: false, required: ['version'], properties: { version: VERSION } },
  },
]);

const cap = (v) => (typeof v === 'string' && v.length > DRAFT_LIMITS.cellChars ? v.slice(0, DRAFT_LIMITS.cellChars) + '…' : v);
const capRow = (r) => ({ ...r, values: Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, cap(v)])), refs: Object.fromEntries(Object.entries(r.refs).map(([k, v]) => [k, cap(v)])), reason: cap(r.reason), group: cap(r.group), storage_location: cap(r.storage_location) });

/** ctx: {ownerDb, operationId, row (session)}; draft: createDraftActions(...) result. */
export function createDraftTools({ ctx, draft }) {
  const names = new Set(ONBOARDING_DRAFT_TOOL_NAMES);
  const ok = (result, event) => ({ envelope: { result }, isError: false, event });
  const fail = (err) => ({ envelope: { error: { code: err?.code ?? 'draft-error', message: String(err?.code ?? err?.message ?? 'draft error') } }, isError: true });
  const after = async (diff) => {
    const v = await draft.view(ctx.ownerDb, ctx.operationId, { pageSize: DRAFT_LIMITS.modelPage });
    return ok({ version: v.draft.version, totals: v.draft.totals, can_import: v.draft.can_import, changed: diff }, { kind: 'draft', draft: { ...v.draft, rows: [] } });
  };
  const handlers = {
    async draft_view(args) {
      const v = await draft.view(ctx.ownerDb, ctx.operationId, { table: args.table ?? null, status: args.status ?? null, page: args.page ?? 1, pageSize: DRAFT_LIMITS.modelPage });
      return ok({ ...v.draft, rows: v.draft.rows.map(capRow) }, { kind: 'draft', draft: { ...v.draft, rows: [] } });
    },
    async draft_fix_rows(args) {
      await draft.ops.edit(ctx, args.version, args.changes, {});
      return after(args.changes.length + ' cells');
    },
    async draft_remove_rows(args) { await draft.ops.include(ctx, args.version, args.refs, false); return after(args.refs.length + ' rows left out'); },
    async draft_restore_rows(args) { await draft.ops.include(ctx, args.version, args.refs, true); return after(args.refs.length + ' rows back in'); },
    async draft_undo_last(args) { await draft.ops.undo(ctx, args.version); return after('undone'); },
  };
  return {
    defs: DRAFT_TOOL_DEFS,
    names,
    async run(name, args) {
      try { return await handlers[name](args ?? {}); } catch (err) { return fail(err); }
    },
  };
}
