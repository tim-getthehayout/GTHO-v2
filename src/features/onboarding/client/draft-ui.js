/**
 * @file #437 PR D Phase 2 D3-M1 §5: the draft card (in the chat) and the draft sheet (full height
 * over the chat): table tabs, status chips, 50 rows a page, inline edit, leave out / take back,
 * Undo and Clear, and the import with its progress line. Built with el() only; strings via t().
 */
import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { valueText } from './preview-card.js';
import { uploadFieldLabel } from './upload-field-labels.js';
import { formatMeasure, unitLabel } from '../../../utils/units-core.js';

/** B2: a stored (metric) value in the farm's units, for showing and for the edit box (shared display helper). */
export function shownValue(value, unitKind, unitSystem) {
  if (typeof value !== 'number' || !unitKind || unitSystem !== 'imperial') return value;
  const text = formatMeasure(value, unitKind, { unitSystem: 'imperial', decimals: 2, unitInHeader: true });
  return Number(text.replace(/,/g, ''));
}

/**
 * Review nit: the edit box shows 2 decimals, so pressing Enter on an unchanged imperial cell would
 * re-save the rounded value (10 ha shows 24.71 ac, which saves back as 9.9998 ha). When the typed
 * text is still the shown value, send the full-precision display value instead, so the stored value
 * is kept.
 */
export function editValue(typed, stored, unitKind, unitSystem) {
  if (typeof stored !== 'number' || !unitKind || unitSystem !== 'imperial') return typed;
  if (String(typed).trim() !== String(shownValue(stored, unitKind, unitSystem))) return typed;
  return formatMeasure(stored, unitKind, { unitSystem: 'imperial', decimals: 12, unitInHeader: true }).replace(/,/g, '');
}

/** An in-card confirm (no browser dialog): title, body lines, a yes button and Cancel. */
export function inlineConfirm(host, { title, body = [], yes, testid }, onYes) {
  const box = el('div', { className: 'guided-confirm', 'data-testid': testid, role: 'alertdialog' }, [
    el('strong', {}, [title]), ...body.map((line) => el('p', {}, [line])),
  ]);
  const ok = el('button', { type: 'button', className: 'btn btn-green btn-sm', 'data-testid': testid + '-yes' }, [yes]);
  const no = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': testid + '-no' }, [t('onboarding.guided.draft.cancel')]);
  ok.addEventListener('click', () => { box.remove(); onYes(); });
  no.addEventListener('click', () => box.remove());
  box.appendChild(el('div', { className: 'guided-card-actions' }, [ok, no]));
  host.appendChild(box);
  return box;
}

export const DRAFT_TABLES = Object.freeze(['locations', 'groups', 'feed_types', 'animals', 'batches']);
const STATUS_KEYS = Object.freeze({ new: 'toAdd', 'needs-attention': 'attention', 'duplicate-of-existing': 'already', removed: 'leftOut', approved: 'saved' });
const ERROR_KEYS = Object.freeze({ 'draft-full': 'full', 'draft-stale': 'stale', 'draft-import-running': 'running', 'draft-nothing-to-undo': 'nothingToUndo', 'draft-field-invalid': 'fieldInvalid' });

export const draftErrorKey = (code) => 'onboarding.guided.draft.error.' + (ERROR_KEYS[code] ?? 'stale');

/** The count line: "{n} to add · {n} need attention · ...", zero counts left out. */
export function countsText(totals) {
  return Object.entries(STATUS_KEYS).filter(([s]) => (totals?.[s] ?? 0) > 0)
    .map(([s, k]) => t('onboarding.guided.draft.count.' + k, { n: String(totals[s]) })).join(' · ');
}

function perTable(draft) {
  return DRAFT_TABLES.map((tb) => [tb, draft.counts?.[tb]?.new ?? 0]).filter(([, n]) => n > 0).map(([tb, n]) => n + ' ' + tb.replace('_', ' ')).join(', ');
}

/**
 * The draft card. deps: {operationId, api, say, onImported}. Returns the node; node.update(draft)
 * replaces its counts. One live card at a time: earlier ones are marked replaced by the caller.
 */
export function renderDraftCard(draft, deps) {
  const { operationId, api, say = () => {} } = deps;
  let current = draft;
  const counts = el('div', { className: 'guided-draft-counts', 'data-testid': 'guided-draft-counts' });
  const blocked = el('div', { className: 'guided-draft-blocked', 'data-testid': 'guided-draft-blocked' });
  const progress = el('div', { className: 'guided-draft-progress', 'data-testid': 'guided-draft-progress', role: 'status' });
  const review = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-draft-review' }, [t('onboarding.guided.draft.review')]);
  const importBtn = el('button', { type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'guided-draft-import' }, [t('onboarding.guided.draft.import')]);
  const node = el('div', { className: 'guided-card guided-draft-card', 'data-testid': 'guided-draft-card', 'data-state': 'open' }, [
    el('div', { className: 'guided-card-title' }, [t('onboarding.guided.draft.title')]), counts, blocked, progress,
    el('div', { className: 'guided-card-actions' }, [review, importBtn]),
  ]);

  function update(next) {
    current = next;
    counts.textContent = countsText(next.totals);
    const attention = next.totals?.['needs-attention'] ?? 0;
    blocked.textContent = attention > 0 ? t('onboarding.guided.draft.blocked', { n: String(attention) }) : '';
    importBtn.disabled = !next.can_import;
    const imp = next.import;
    if (imp?.status === 'running') importBtn.textContent = t('onboarding.guided.draft.continue');
    else importBtn.textContent = t('onboarding.guided.draft.import');
  }

  async function runImport(start) {
    let reply = start;
    importBtn.disabled = true;
    try {
      while (reply?.import?.status === 'running') {
        const cur = reply.import.progress?.current;
        if (cur) progress.textContent = t('onboarding.guided.draft.progress', { table: cur.table.replace(/_/g, ' '), done: String(cur.done), total: String(cur.total) });
        reply = await api.draftImport(operationId, { importId: reply.import.id });
      }
      const imp = reply?.import;
      const saved = Object.entries(imp?.progress?.saved ?? {}).filter(([, n]) => n > 0).map(([tb, n]) => n + ' ' + tb.replace(/_/g, ' ')).join(', ');
      if (imp?.status === 'stopped') {
        progress.textContent = t('onboarding.guided.draft.stopped', { table: String(imp.progress?.current?.table ?? '').replace(/_/g, ' '), reason: String(imp.stop_reason ?? ''), saved: saved || '0' });
      } else if (imp?.status === 'done') {
        progress.textContent = t('onboarding.guided.draft.done', { counts: saved || '0' });
        deps.onImported?.(reply);
      }
      update(reply);
    } catch (err) {
      say(draftErrorKey(err?.code));
      importBtn.disabled = false;
    }
  }

  importBtn.addEventListener('click', () => {
    const lines = [t('onboarding.guided.draft.confirmBody', { tables: perTable(current) })];
    if (current.date_defaulted > 0) lines.push(t('onboarding.guided.draft.dateDefaulted', { n: String(current.date_defaulted), date: new Date().toISOString().slice(0, 10) }));
    if (current.placed > 0) lines.push(t('onboarding.guided.draft.placed', { n: String(current.placed) }));
    node.querySelector('[data-testid="guided-draft-confirm"]')?.remove();
    inlineConfirm(node, { title: t('onboarding.guided.draft.confirmTitle', { n: String(current.totals?.new ?? 0) }), body: lines, yes: t('onboarding.guided.draft.import'), testid: 'guided-draft-confirm' }, () => {
      importBtn.disabled = true;
      api.draftImport(operationId, { version: current.version, hash: current.hash })
        .then(runImport)
        .catch((err) => { say(draftErrorKey(err?.code)); importBtn.disabled = false; });
    });
  });
  review.addEventListener('click', () => {
    const sheet = openDraftSheet({ operationId, api, say, onChange: update });
    (deps.host ?? document.body).appendChild(sheet);
  });

  update(draft);
  node.update = update;
  node.markReplaced = () => { node.dataset.state = 'replaced'; review.disabled = true; importBtn.disabled = true; };
  return node;
}

/** The draft sheet: tabs, chips (default all except saved), 50 rows a page, sticky first columns. */
export function openDraftSheet({ operationId, api, say = () => {}, onChange = () => {} }) {
  const state = { table: 'animals', status: null, page: 1, draft: null, selected: new Set() };
  const tabs = el('div', { className: 'guided-draft-tabs', role: 'tablist' });
  const chips = el('div', { className: 'guided-draft-chips' });
  const body = el('div', { className: 'guided-draft-body' });
  const pager = el('div', { className: 'guided-draft-pager' });
  const close = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-draft-close' }, ['×']);
  const undo = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-draft-undo' }, [t('onboarding.guided.draft.undo')]);
  const clearBtn = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-draft-clear' }, [t('onboarding.guided.draft.clear')]);
  const leaveOut = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-draft-leave-out' }, [t('onboarding.guided.draft.leaveOut')]);
  const sheet = el('div', { className: 'guided-draft-sheet', 'data-testid': 'guided-draft-sheet', role: 'dialog' }, [
    el('div', { className: 'guided-draft-head' }, [el('strong', {}, [t('onboarding.guided.draft.title')]), undo, clearBtn, close]),
    tabs, chips, el('div', { className: 'guided-draft-bulk' }, [leaveOut]), body, pager,
  ]);

  const act = async (work) => {
    try {
      const reply = await work();
      if (reply?.draft) onChange(reply.draft);
      await load();
    } catch (err) {
      say(draftErrorKey(err?.code));
      if (err?.code === 'draft-stale') await load();
    }
  };

  async function load() {
    const reply = await api.draftGet(operationId, { table: state.table, status: state.status, page: state.page });
    state.draft = reply.draft;
    render();
  }

  function render() {
    const d = state.draft;
    clear(tabs);
    for (const tb of DRAFT_TABLES) {
      const b = el('button', { type: 'button', role: 'tab', className: 'btn btn-sm ' + (tb === state.table ? 'btn-green' : 'btn-outline'), 'data-testid': 'guided-draft-tab-' + tb }, [tb.replace('_', ' ')]);
      b.addEventListener('click', () => { state.table = tb; state.page = 1; state.selected.clear(); load(); });
      tabs.appendChild(b);
    }
    clear(chips);
    for (const s of [null, ...Object.keys(STATUS_KEYS)]) {
      const label = s ? t('onboarding.guided.draft.count.' + STATUS_KEYS[s], { n: String(d.counts?.[state.table]?.[s] ?? 0) }) : t('onboarding.guided.draft.all');
      const c = el('button', { type: 'button', className: 'btn btn-sm ' + (s === state.status ? 'btn-green' : 'btn-outline'), 'data-testid': 'guided-draft-chip-' + (s ?? 'all') }, [label]);
      c.addEventListener('click', () => { state.status = s; state.page = 1; load(); });
      chips.appendChild(c);
    }
    undo.disabled = !d.can_undo;
    const rows = state.status === null ? d.rows.filter((r) => r.status !== 'approved') : d.rows;
    const cols = [...new Set(rows.flatMap((r) => [...Object.keys(r.values), ...Object.keys(r.refs)]))];
    const pseudo = state.table === 'animals' ? ['group', 'date_joined'] : state.table === 'batches' ? ['storage_location'] : [];
    clear(body);
    const kinds = new Map((d.fields?.[state.table] ?? []).map((f) => [f.column, f.unit_kind]));
    state.kinds = kinds;
    const label = (c) => (kinds.get(c) ? uploadFieldLabel(state.table, c) + ' (' + unitLabel(kinds.get(c), d.unit_system === 'imperial' ? 'imperial' : 'metric') + ')' : uploadFieldLabel(state.table, c));
    const head = el('tr', {}, [el('th', { className: 'sticky' }, ['']), el('th', { className: 'sticky' }, ['#']), ...[...cols, ...pseudo].map((c) => el('th', {}, [label(c)])), el('th', {}, [''])]);
    const table = el('table', { className: 'guided-draft-table', 'data-testid': 'guided-draft-table' }, [el('thead', {}, [head])]);
    const tbody = el('tbody');
    for (const r of rows) tbody.appendChild(rowNode(r, cols, pseudo));
    table.appendChild(tbody);
    body.appendChild(table);
    clear(pager);
    pager.appendChild(el('span', {}, [state.page + ' / ' + d.pages]));
    if (state.page > 1) { const p = el('button', { type: 'button', className: 'btn btn-outline btn-sm' }, ['‹']); p.addEventListener('click', () => { state.page -= 1; load(); }); pager.appendChild(p); }
    if (state.page < d.pages) { const n = el('button', { type: 'button', className: 'btn btn-outline btn-sm' }, ['›']); n.addEventListener('click', () => { state.page += 1; load(); }); pager.appendChild(n); }
  }

  function rowNode(r, cols, pseudo) {
    const tick = el('input', { type: 'checkbox', 'data-testid': 'guided-draft-include-' + r.ref });
    tick.checked = r.status !== 'removed';
    tick.disabled = r.status === 'approved';
    tick.addEventListener('change', () => act(() => api.draftInclude(operationId, { version: state.draft.version, refs: [r.ref], include: tick.checked })));
    const cells = [...cols.map((c) => [c, r.values[c] ?? r.refs[c] ?? null]), ...pseudo.map((p) => [p, r[p] ?? null])];
    return el('tr', { 'data-status': r.status, 'data-ref': String(r.ref) }, [
      el('td', { className: 'sticky' }, [tick]),
      el('td', { className: 'sticky' }, ['#' + r.ref]),
      ...cells.map(([c, v]) => cellNode(r, c, v)),
      el('td', { className: 'guided-draft-reason' }, [[r.reason, r.edited ? t('onboarding.guided.draft.edited') : null].filter(Boolean).join(' · ')]),
    ]);
  }

  function cellNode(r, column, stored) {
    // B2: shown and edited in the farm's units; the server converts back (operations.unit_system).
    const value = shownValue(stored, state.kinds?.get(column), state.draft?.unit_system);
    const td = el('td', { tabindex: '0', 'data-column': column }, [valueText(value)]);
    if (r.status === 'approved') return td;
    td.addEventListener('click', () => {
      if (td.querySelector('input')) return;
      const input = el('input', { type: 'text', value: value === null || value === undefined ? '' : String(value), 'data-testid': 'guided-draft-edit' });
      clear(td); td.appendChild(input); input.focus();
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { clear(td); td.appendChild(document.createTextNode(valueText(value))); }
        if (e.key === 'Enter') act(() => api.draftEdit(operationId, { version: state.draft.version, ref: r.ref, field: column, value: editValue(input.value, stored, state.kinds?.get(column), state.draft?.unit_system) }));
      });
    });
    return td;
  }

  close.addEventListener('click', () => sheet.remove());
  undo.addEventListener('click', () => act(() => api.draftUndo(operationId, { version: state.draft.version })));
  clearBtn.addEventListener('click', () => {
    sheet.querySelector('[data-testid="guided-draft-clear-confirm"]')?.remove();
    inlineConfirm(sheet, { title: t('onboarding.guided.draft.clearConfirm'), yes: t('onboarding.guided.draft.clearYes'), testid: 'guided-draft-clear-confirm' }, () => act(() => api.draftClear(operationId, { version: state.draft.version })));
  });
  leaveOut.addEventListener('click', () => act(() => api.draftLeaveOutAttention(operationId, { version: state.draft.version, table: state.table })));
  load().catch((err) => say(draftErrorKey(err?.code)));
  return sheet;
}
