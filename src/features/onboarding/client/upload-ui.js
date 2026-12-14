/**
 * @file #437 PR D Phase 2 D3a — the spreadsheet upload UI in the guided-setup chat (brief §4.3,
 * §4.5, §12 Q-U1 A; Design §14 rulings 3, 4, 5, 8, 11, 12, 13, 14; Design rulings A and C,
 * Dec 13). The Add file chip (only when the server says can_upload === true), the once-per-farm
 * notice (approved text, verbatim, in en.json), the sheet picker, the mapping card and the row
 * cards ("card N of M", per-row include ticks, Update card, Skip this card, replaced and expired
 * states). The original file never leaves the device: it is read here and only rows.json is sent.
 * Built with el() only (no innerHTML); every string through t().
 */
import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { approveErrorKey } from './messages.js';
import { columnLabel, valueText } from './preview-card.js';
import { renderDraftCard } from './draft-ui.js';
import { SPREADSHEET_ACCEPT, UploadParseError, readSpreadsheetFile, buildRowsJson } from './upload-parse.js';

export const UPLOAD_ERROR_CODES = Object.freeze([
  'upload-type', 'upload-unreadable', 'upload-encrypted', 'upload-zip64', 'upload-too-large', 'upload-too-many-rows',
  'upload-too-many-columns', 'upload-no-rows', 'upload-off', 'upload-limit-files', 'upload-notice-required',
  'mapping-stale', 'turn-in-progress', 'upload-missing', 'card-invalid',
]);
export const uploadErrorKey = (code) => (UPLOAD_ERROR_CODES.includes(code) ? 'onboarding.guided.upload.error.' + code : 'onboarding.guided.upload.error.generic');

const hint = (text, testid) => el('div', { className: 'form-hint', ...(testid ? { 'data-testid': testid } : {}) }, [text]);

/** Q-U1 A: the notice, shown once per farm before the first upload. Continue / Not now. */
export function renderUploadNotice({ onContinue, onNotNow }) {
  const box = el('div', { className: 'card guided-upload-notice', 'data-testid': 'guided-upload-notice', role: 'dialog' }, [
    el('div', { className: 'guided-preview-title', style: { fontWeight: '600' } }, [t('onboarding.guided.upload.noticeTitle')]),
    el('p', { 'data-testid': 'guided-upload-notice-text' }, [t('onboarding.guided.upload.noticeText')]),
  ]);
  const go = el('button', { type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'guided-upload-notice-continue' }, [t('onboarding.guided.upload.noticeContinue')]);
  const no = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-upload-notice-not-now' }, [t('onboarding.guided.upload.noticeNotNow')]);
  go.addEventListener('click', () => { go.disabled = true; no.disabled = true; onContinue?.(); });
  no.addEventListener('click', () => { box.remove(); onNotNow?.(); });
  box.appendChild(el('div', { className: 'btn-row' }, [go, no]));
  return box;
}

/** Ruling 8: a workbook with several sheets asks which one. */
export function renderSheetPicker(sheets, { onPick, onCancel }) {
  const box = el('div', { className: 'card guided-sheet-picker', 'data-testid': 'guided-sheet-picker' }, [
    el('div', { style: { fontWeight: '600' } }, [t('onboarding.guided.upload.pickSheet')]),
  ]);
  const row = el('div', { className: 'btn-row', style: { flexWrap: 'wrap' } });
  for (const name of sheets) {
    row.appendChild(el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-sheet-option', dataset: { sheet: name }, onClick: () => { box.remove(); onPick(name); } }, [name]));
  }
  row.appendChild(el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-sheet-cancel', onClick: () => { box.remove(); onCancel?.(); } }, [t('onboarding.guided.upload.cancel')]));
  box.appendChild(row);
  return box;
}

/** "n to add · n already in GTHO · n left out" (plus warnings when there are any). */
function countsText(c) {
  return [
    t('onboarding.guided.upload.count.toAdd', { count: String(c?.to_add ?? 0) }),
    t('onboarding.guided.upload.count.already', { count: String(c?.already ?? 0) }),
    t('onboarding.guided.upload.count.leftOut', { count: String(c?.left_out ?? 0) }),
    c?.warnings ? t('onboarding.guided.upload.count.warnings', { count: String(c.warnings) }) : null,
  ].filter(Boolean).join(' · ');
}

const fieldLabel = (field) => (field === 'group' ? t('onboarding.guided.upload.field.group') : field === 'date_joined' ? t('onboarding.guided.upload.field.dateJoined') : columnLabel(field));

/** §4.3 point 3: the mapping card. Use this mapping / Change; a newer proposal marks it replaced. */
export function renderMappingCard(mapping, { onUse, onChange }) {
  const status = el('div', { className: 'guided-preview-status', 'data-testid': 'guided-mapping-status', role: 'status' });
  const cols = el('ul', { className: 'guided-mapping-columns', 'data-testid': 'guided-mapping-columns' }, (mapping.columns ?? []).map((c) => el('li', { dataset: { source: c.source } }, [
    c.source, ' → ',
    c.field ? fieldLabel(c.field) : c.to_notes ? t('onboarding.guided.upload.toNotes') : t('onboarding.guided.upload.notKept'),
  ])));
  const consts = Object.entries(mapping.constants ?? {}).map(([f, v]) => el('li', {}, [t('onboarding.guided.upload.constant', { field: fieldLabel(f), value: String(v) })]));
  const examples = el('ul', { className: 'guided-mapping-examples', 'data-testid': 'guided-mapping-examples' }, (mapping.examples ?? []).map((ex) => el('li', {}, [
    t('onboarding.guided.preview.row', { row: String(ex.row) }), ' ',
    Object.entries(ex.values ?? {}).map(([k, v]) => fieldLabel(k) + ': ' + valueText(v)).join(', '),
    ex.reason ? ' (' + ex.reason + ')' : '',
  ])));
  const use = el('button', { type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'guided-mapping-use' }, [t('onboarding.guided.upload.useMapping')]);
  const change = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-mapping-change' }, [t('onboarding.guided.upload.change')]);
  const buttons = el('div', { className: 'btn-row' }, [use, change]);
  const units = [mapping.units?.area ? t('onboarding.guided.upload.unitsArea.' + mapping.units.area) : null, mapping.units?.weight ? t('onboarding.guided.upload.unitsWeight.' + mapping.units.weight) : null, t('onboarding.guided.upload.dateFormat', { format: String(mapping.date_format ?? 'YYYY-MM-DD') })].filter(Boolean).join(' · ');
  const card = el('div', { className: 'card guided-preview guided-mapping', 'data-testid': 'guided-mapping', dataset: { state: 'open', mappingId: String(mapping.mapping_id), fileId: String(mapping.file_id), table: String(mapping.table) } }, [
    el('div', { className: 'guided-preview-title', style: { fontWeight: '600' } }, [t('onboarding.guided.upload.mappingTitle', { file: String(mapping.label ?? ''), table: t('onboarding.guided.upload.table.' + mapping.table) })]),
    hint(t('onboarding.guided.upload.mappingRows', { count: String(mapping.row_count ?? 0) })),
    // Design ruling (point 1): the file-wide totals, shown once, on the mapping card.
    mapping.totals ? el('div', { className: 'form-hint', 'data-testid': 'guided-mapping-totals' }, [t('onboarding.guided.upload.fileTotals'), ' ', countsText(mapping.totals)]) : null,
    cols,
    consts.length ? el('ul', { className: 'guided-mapping-constants' }, consts) : null,
    hint(units, 'guided-mapping-units'),
    el('div', { style: { fontWeight: '600' } }, [t('onboarding.guided.upload.examples')]),
    examples,
    buttons,
    status,
  ]);
  use.addEventListener('click', async () => {
    if (use.disabled || card.dataset.state !== 'open') return;
    use.disabled = true; change.disabled = true;
    status.textContent = t('onboarding.guided.upload.building');
    try {
      await onUse(mapping, card);
      card.dataset.state = 'used';
      buttons.hidden = true;
      status.textContent = t('onboarding.guided.upload.mappingUsed');
    } catch (err) {
      use.disabled = false; change.disabled = false;
      status.textContent = t(uploadErrorKey(err?.code));
    }
  });
  change.addEventListener('click', () => { if (card.dataset.state === 'open') onChange?.(mapping); });
  card.markReplaced = () => {
    if (card.dataset.state !== 'open') return;
    card.dataset.state = 'replaced';
    buttons.hidden = true;
    card.insertBefore(hint(t('onboarding.guided.preview.replaced'), 'guided-mapping-replaced'), buttons);
  };
  return card;
}

const SKIP_COLUMNS = ['id', 'operation_id', 'created_at', 'updated_at'];
/** Shows or hides a button (the hidden attribute alone loses to .btn's display). */
function shown(node, on) {
  node.hidden = !on;
  node.style.display = on ? '' : 'none';
}

function rowParts(r) {
  const values = r.after ?? r.values ?? {};
  return Object.entries(values).filter(([k, v]) => !SKIP_COLUMNS.includes(k) && v !== null && v !== undefined && !/_id$/.test(k))
    .map(([k, v]) => columnLabel(k) + ': ' + valueText(v)).join(', ');
}

/**
 * §4.5: one row card. card = the server's card ({card, total_cards, totals, preview, include_rows,
 * unticked, already, left_out, warnings, expires_at via preview}). The farmer unticks rows and
 * presses Update card (a fresh preview; this card is replaced). Approve commits exactly this
 * preview. Skip this card is client-only (ruling 12).
 */
export function renderRowCard(card, { operationId, api, newKey = () => globalThis.crypto.randomUUID(), now = () => Date.now(), locked = false, onApproved, onSkipped, onUpdate }) {
  const key = newKey();
  const preview = card.preview;
  const status = el('div', { className: 'guided-preview-status', 'data-testid': 'guided-rowcard-status', role: 'status' });
  const unticked = new Set();
  const fileRow = (r) => card.include_rows?.[(r.row ?? 0) - 1] ?? null;
  // Memberships rows carry the tag and group names (their ids mean nothing to the farmer).
  const links = new Map((card.links ?? []).map((l) => [l.row, l]));
  // Design ruling (review 4463 re-review, point 1): each card shows its OWN counts, for its own
  // rows: to add, already in GTHO, and left out (including rows the farmer unticked).
  const own = card.counts ?? {
    to_add: card.include_rows?.length ?? 0, already: card.already?.length ?? 0,
    left_out: (card.left_out?.length ?? 0) + (card.unticked?.length ?? 0), warnings: card.warnings?.length ?? 0,
  };
  const counts = el('div', { className: 'form-hint', 'data-testid': 'guided-rowcard-counts' }, [countsText(own)]);
  const list = el('ul', { className: 'guided-preview-rows guided-rowcard-rows', 'data-testid': 'guided-rowcard-rows' });
  function renderList(rows) {
    clear(list);
    for (const r of rows ?? []) {
      const n = fileRow(r);
      const box = el('input', { type: 'checkbox', 'data-testid': 'guided-row-include', dataset: { row: String(n) } });
      box.checked = !unticked.has(n);
      box.addEventListener('change', () => { if (box.checked) unticked.delete(n); else unticked.add(n); syncButtons(); });
      const link = links.get(n);
      const text = link ? t('onboarding.guided.upload.memberLink', { tag: String(link.tag), group: String(link.group) }) + (r.after?.date_joined ? ', ' + rowParts({ after: { date_joined: r.after.date_joined } }) : '') : rowParts(r);
      list.appendChild(el('li', { className: 'guided-rowcard-row' }, [el('label', {}, [box, ' ', t('onboarding.guided.preview.row', { row: String(n) }), ' ', text])]));
    }
  }
  let page = 1;
  const pages = preview?.total_pages ?? 1;
  const pager = pages > 1 ? el('div', { className: 'btn-row' }) : null;
  async function turnPage(next) {
    try {
      const reply = await api.previewPage(operationId, preview.preview_id, next);
      page = reply.page ?? next;
      renderList(reply.rows);
      renderPager();
    } catch (err) {
      status.textContent = t(uploadErrorKey(err?.code));
    }
  }
  function renderPager() {
    if (!pager) return;
    clear(pager);
    pager.appendChild(el('button', { type: 'button', className: 'btn btn-outline btn-sm', disabled: page <= 1, onClick: () => turnPage(page - 1) }, [t('onboarding.guided.preview.previous')]));
    pager.appendChild(el('span', { className: 'form-hint' }, [t('onboarding.guided.preview.page', { page: String(page), total: String(pages) })]));
    pager.appendChild(el('button', { type: 'button', className: 'btn btn-outline btn-sm', disabled: page >= pages, onClick: () => turnPage(page + 1) }, [t('onboarding.guided.preview.next')]));
  }
  const section = (titleKey, items, testid, tickable = false) => (items?.length ? el('details', { className: 'guided-rowcard-section', 'data-testid': testid }, [
    el('summary', {}, [t(titleKey, { count: String(items.length) })]),
    el('ul', {}, items.map((x) => {
      if (!tickable) return el('li', {}, [t('onboarding.guided.preview.row', { row: String(x.row) }), x.reason ? ' — ' + x.reason : '']);
      const box = el('input', { type: 'checkbox', 'data-testid': 'guided-row-retick', dataset: { row: String(x.row) } });
      unticked.add(x.row);
      box.addEventListener('change', () => { if (box.checked) unticked.delete(x.row); else unticked.add(x.row); syncButtons(); });
      return el('li', {}, [el('label', {}, [box, ' ', t('onboarding.guided.preview.row', { row: String(x.row) }), ' — ', t('onboarding.guided.upload.leftOutByYou')])]);
    })),
  ]) : null);

  const approve = el('button', { type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'guided-rowcard-approve' }, [t('onboarding.guided.upload.approveRows', { count: String(card.include_rows?.length ?? 0) })]);
  const update = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-rowcard-update' }, [t('onboarding.guided.upload.updateCard')]);
  const skip = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-rowcard-skip' }, [t('onboarding.guided.upload.skipCard')]);
  const buttons = el('div', { className: 'btn-row' }, [approve, update, skip]);
  const expiresAt = preview?.expires_at ? Date.parse(preview.expires_at) : null;
  const expired = () => expiresAt !== null && Number.isFinite(expiresAt) && expiresAt <= now();
  function syncButtons() {
    const state = node.dataset.state;
    const open = state === 'open';
    const dirty = unticked.size !== (card.unticked?.length ?? 0) || [...(card.unticked ?? [])].some((u) => !unticked.has(u.row));
    // .btn sets display, which beats the hidden attribute, so hide with display too.
    shown(approve, open && !expired() && !!preview);
    approve.disabled = locked || dirty;
    shown(update, open && (dirty || expired() || !preview));
    shown(skip, open);
  }
  const kindTitle = card.kind === 'memberships' ? t('onboarding.guided.upload.membershipsTitle') : t('onboarding.guided.upload.table.' + card.table);
  const node = el('div', { className: 'card guided-preview guided-rowcard', 'data-testid': 'guided-rowcard', dataset: { state: 'open', card: String(card.card), total: String(card.total_cards), mappingId: String(card.mapping_id) } }, [
    el('div', { className: 'guided-preview-title', style: { fontWeight: '600' } }, [t('onboarding.guided.upload.cardOf', { card: String(card.card), total: String(card.total_cards) }), ' · ', kindTitle]),
    card.source_document ? hint(t('onboarding.guided.preview.source', { source: String(card.source_document) })) : null,
    counts,
    card.empty ? hint(t('onboarding.guided.upload.nothingToAdd'), 'guided-rowcard-empty') : null,
    card.error ? hint(t('onboarding.guided.upload.error.previewFailed'), 'guided-rowcard-error') : null,
    list,
    pager,
    section('onboarding.guided.upload.untickedTitle', card.unticked, 'guided-rowcard-unticked', true),
    section('onboarding.guided.upload.alreadyTitle', card.already, 'guided-rowcard-already'),
    section('onboarding.guided.upload.leftOutTitle', card.left_out, 'guided-rowcard-left-out'),
    card.defaulted_date_joined ? hint(t('onboarding.guided.upload.dateJoinedDefaulted')) : null,
    buttons,
    status,
  ]);
  renderList(preview?.rows);
  renderPager();
  if (expired()) status.textContent = t('onboarding.guided.upload.expired');
  else if (locked) status.textContent = t('onboarding.guided.upload.inOrder');
  syncButtons();

  approve.addEventListener('click', async () => {
    if (approve.disabled || node.dataset.state !== 'open') return;
    approve.disabled = true; update.disabled = true; skip.disabled = true;
    status.textContent = t('onboarding.guided.saving');
    let reply;
    try {
      reply = await api.approve(operationId, preview.preview_id, key);
    } catch (err) {
      approve.disabled = false; update.disabled = false; skip.disabled = false;
      status.textContent = t(uploadErrorKey(err?.code));
      return;
    }
    if (reply?.result?.status === 'committed') {
      node.dataset.state = 'saved';
      syncButtons();
      status.textContent = t('onboarding.guided.saved');
      onApproved?.(card);
      return;
    }
    approve.disabled = false; update.disabled = false; skip.disabled = false;
    if (reply?.error?.code === 'expired' || reply?.error?.code === 'preview_expired') status.textContent = t('onboarding.guided.upload.expired');
    else status.textContent = t(approveErrorKey(reply?.error?.code));
    if (expired()) syncButtons();
  });
  update.addEventListener('click', async () => {
    if (update.disabled || node.dataset.state !== 'open') return;
    update.disabled = true; approve.disabled = true; skip.disabled = true;
    status.textContent = t('onboarding.guided.upload.building');
    try {
      await onUpdate?.(card, [...unticked].sort((a, b) => a - b), node);
    } catch (err) {
      update.disabled = false; approve.disabled = false; skip.disabled = false;
      status.textContent = t(uploadErrorKey(err?.code));
    }
  });
  skip.addEventListener('click', () => {
    if (node.dataset.state !== 'open') return;
    node.dataset.state = 'skipped';
    syncButtons();
    status.textContent = t('onboarding.guided.upload.skipped');
    onSkipped?.(card);
  });
  node.markReplaced = () => {
    if (node.dataset.state !== 'open') return;
    node.dataset.state = 'replaced';
    syncButtons();
    node.insertBefore(hint(t('onboarding.guided.preview.replaced'), 'guided-rowcard-replaced'), buttons);
  };
  node.unlock = () => { locked = false; if (!expired()) status.textContent = ''; syncButtons(); };
  return node;
}

/**
 * The upload flow of one chat: Add file → read on the device → (sheet) → (notice) → upload_start
 * → PUT rows.json → upload_done → the after-upload turn. Cards are built lazily (ruling 3).
 * deps.afterUpload(): starts the turn (the farmer's typed text, else after_upload:true).
 * deps.afterCard(label, outcome): tells the assistant a card was approved or skipped.
 */
// draftOn: the server said can_draft (068 released); the delete confirm then says draft rows leave too.
export function createUploadFlow({ operationId, api, messages, noticeAccepted = false, afterUpload, afterCard, readFile = readSpreadsheetFile, chooseFile, draftOn = false, confirmFn = (msg) => (typeof window !== 'undefined' && window.confirm ? window.confirm(msg) : false) }) {
  let accepted = noticeAccepted === true;
  const plans = new Map();
  const say = (key, vars) => messages.appendChild(el('div', { className: 'guided-note form-hint', 'data-testid': 'guided-note', role: 'status' }, [t(key, vars)]));

  function ensureNotice() {
    if (accepted) return Promise.resolve(true);
    return new Promise((resolve) => {
      const box = renderUploadNotice({
        onContinue: async () => {
          try { await api.uploadNotice(operationId); accepted = true; box.remove(); resolve(true); } catch (err) { box.remove(); say(uploadErrorKey(err?.code)); resolve(false); }
        },
        onNotNow: () => resolve(false),
      });
      messages.appendChild(box);
    });
  }

  async function sendFile(file) {
    let parsed;
    try {
      parsed = await readFile(file);
      if (parsed.needsSheet) {
        const sheet = await new Promise((resolve) => messages.appendChild(renderSheetPicker(parsed.sheets, { onPick: resolve, onCancel: () => resolve(null) })));
        if (sheet === null) return false;
        parsed = await readFile(file, { sheet });
      }
    } catch (err) {
      say(uploadErrorKey(err instanceof UploadParseError ? err.code : 'upload-unreadable'));
      return false;
    }
    let body;
    try { body = buildRowsJson(parsed); } catch (err) { say(uploadErrorKey(err?.code)); return false; }
    if (!(await ensureNotice())) { say('onboarding.guided.upload.notNow'); return false; }
    say('onboarding.guided.upload.sending', { file: parsed.label });
    let start;
    try {
      start = await api.uploadStart(operationId, { label: parsed.label, kind: 'spreadsheet', byte_size: body.bytes, row_count: body.rowCount });
      await api.putRows(start.upload_url, body.text);
      await api.uploadDone(operationId, start.file_id);
    } catch (err) {
      say(uploadErrorKey(err?.code));
      return false;
    }
    say('onboarding.guided.upload.added', { file: parsed.label, rows: String(body.rowCount), cols: String(body.colCount) });
    messages.appendChild(deleteButton(start.file_id, parsed.label));
    await afterUpload?.();
    return true;
  }

  /**
   * Delete file (§4.7 and D3-M1 §4.8, Q-M1 A confirmed by Tim). The confirm says that rows not
   * imported leave the draft too once the draft is on.
   */
  function deleteButton(fileId, label) {
    const button = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-upload-delete' }, [t('onboarding.guided.upload.deleteFile')]);
    button.addEventListener('click', async () => {
      if (!confirmFn(t(draftOn ? 'onboarding.guided.draft.fileDeleteConfirm' : 'onboarding.guided.upload.deleteConfirm'))) return;
      button.disabled = true;
      try {
        await api.uploadDelete(operationId, fileId);
        button.remove();
        say('onboarding.guided.upload.deleted', { file: label });
      } catch (err) {
        button.disabled = false;
        say(uploadErrorKey(err?.code));
      }
    });
    return button;
  }

  function chip() {
    const input = el('input', { type: 'file', accept: SPREADSHEET_ACCEPT, 'data-testid': 'guided-upload-input', style: { display: 'none' } });
    const button = el('button', { type: 'button', className: 'btn btn-outline btn-sm guided-upload-chip', 'data-testid': 'guided-upload-chip' }, [t('onboarding.guided.upload.addFile')]);
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      button.disabled = true;
      try { await sendFile(file); } finally { button.disabled = false; }
    });
    button.addEventListener('click', () => (chooseFile ? chooseFile(sendFile) : input.click()));
    return el('span', { className: 'guided-upload' }, [button, input]);
  }

  function showCard(card, plan) {
    const locked = plan.nextToApprove !== card.card;
    const node = renderRowCard(card, {
      operationId, api, locked,
      onApproved: (c) => { plan.approved.push(c.card); advance(plan, c, 'approved'); },
      onSkipped: (c) => { plan.skipped.push(c.card); advance(plan, c, 'skipped'); },
      onUpdate: async (c, leftOut, old) => {
        const reply = await api.uploadUpdateCard(operationId, { mappingId: c.mapping_id, hash: c.hash, card: c.card, leftOutRows: leftOut });
        old.markReplaced();
        for (const fresh of reply.cards ?? []) showCard(fresh, plan);
      },
    });
    messages.appendChild(node);
    return node;
  }

  async function advance(plan, card, outcome) {
    afterCard?.(t('onboarding.guided.upload.cardLabel', { card: String(card.card), total: String(card.total_cards), file: plan.label }), outcome);
    plan.nextToApprove = card.card + 1;
    if (card.card >= card.total_cards) return;
    try {
      const reply = await api.uploadUpdateCard(operationId, { mappingId: card.mapping_id, hash: card.hash, card: card.card + 1 });
      for (const next of reply.cards ?? []) showCard(next, plan);
    } catch (err) {
      say(uploadErrorKey(err?.code));
    }
  }

  function appendMapping(mapping) {
    for (const earlier of messages.querySelectorAll('[data-testid="guided-mapping"][data-state="open"]')) {
      if (earlier.dataset.fileId === String(mapping.file_id) && earlier.dataset.table === String(mapping.table)) earlier.markReplaced?.();
    }
    const card = renderMappingCard(mapping, {
      onUse: async (m) => {
        const reply = await api.uploadMappingConfirm(operationId, m.mapping_id, m.hash);
        const plan = { label: m.label, approved: [], skipped: [], nextToApprove: 1 };
        plans.set(m.mapping_id, plan);
        if (reply.draft) { appendDraft(reply.draft); return; }
        for (const c of reply.cards ?? []) showCard(c, plan);
      },
      onChange: () => say('onboarding.guided.upload.changeHint'),
    });
    messages.appendChild(card);
    return card;
  }

  /** D3-M1 §5: one live draft card; a newer one replaces the earlier. */
  function appendDraft(draft) {
    for (const earlier of messages.querySelectorAll('[data-testid="guided-draft-card"][data-state="open"]')) earlier.markReplaced?.();
    const card = renderDraftCard(draft, { operationId, api, say, onImported: () => afterCard?.(t('onboarding.guided.draft.title'), 'approved') });
    messages.appendChild(card);
    return card;
  }

  return { chip, appendMapping, appendDraft, sendFile, showCard, get noticeAccepted() { return accepted; } };
}
