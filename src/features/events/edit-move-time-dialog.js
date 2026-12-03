/** @file Edit move time confirm (OI-0288 / #582). One dialog for every entry point:
 * either event header, and the dest start inputs when they are tied to the
 * source close. Copy lives in i18n (`event.editMoveTime.*`). The write is
 * `editMoveTime` in edit-move-time.js; this file only renders the plan. */

import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getById } from '../../data/store.js';
import { getEventStart, setEventStart } from './event-start.js';
import { eventDisplayName, formatWindowInstant } from './window-integrity.js';
import {
  describeMove, editMoveTime, getMoveLinks, planEditMoveTime, blockMessage,
} from './edit-move-time.js';

const KEY = 'event.editMoveTime';

const countLine = (one, many, count, params) => (count === 1 ? t(`${KEY}.${one}`, params) : t(`${KEY}.${many}`, { ...params, count }));

/** Plain-language list of every row the write changes (brief section 2.3). */
export function planLines(summary) {
  const lines = [];
  if (summary.closesSource) lines.push(t(`${KEY}.listSourceClose`, { name: summary.sourceName }));
  if (summary.paddockCount) {
    lines.push(countLine('listPaddocksOne', 'listPaddocks', summary.paddockCount, { names: summary.paddockNames.join(', ') }));
  }
  if (summary.groupLeaveCount) {
    lines.push(countLine('listGroupsOne', 'listGroups', summary.groupLeaveCount, { names: summary.groupNames.join(', ') }));
  }
  if (summary.closeReading) {
    lines.push(t(`${KEY}.listCloseReading`, { where: summary.closeWhere.length ? ` (${summary.closeWhere.join(', ')})` : '' }));
  }
  if (summary.destType === 'new') {
    lines.push(countLine('listDestStartOne', 'listDestStart', summary.destWindowCount, { name: summary.destName }));
  } else if (summary.destWindowCount) {
    lines.push(countLine('listDestJoinOne', 'listDestJoin', summary.destWindowCount, { name: summary.destName }));
  }
  for (const merge of summary.splitMerges) lines.push(t(`${KEY}.listSplitMerge`, { name: merge.name }));
  if (summary.transferCount) lines.push(countLine('listTransfersOne', 'listTransfers', summary.transferCount, {}));
  return lines;
}

/**
 * Open the Edit move time confirm.
 *
 * @param {object} opts
 * @param {string} [opts.sourceEventId]  required unless `destEventId` carries a link
 * @param {string} [opts.destEventId]    omit to show a picker among the source's linked dests
 * @param {string|null} [opts.newDate]   pre-fill (dest start inputs); default is the current move instant
 * @param {string|null} [opts.newTime]
 * @param {'source'|'dest'} [opts.origin]
 * @param {() => void} [opts.onDone]     after a successful write
 * @param {() => void} [opts.onClose]    after the dialog closes without a write
 * @returns {{ close: () => void }}
 */
export function openEditMoveTimeDialog(opts = {}) {
  let { sourceEventId = null, destEventId = null } = opts;
  const origin = opts.origin || (destEventId && !sourceEventId ? 'dest' : 'source');
  if (!sourceEventId && destEventId) sourceEventId = getById('events', destEventId)?.sourceEventId || null;
  const candidates = origin === 'source' && sourceEventId ? getMoveLinks(sourceEventId).destEventIds : [];
  if (!destEventId && candidates.length === 1) [destEventId] = candidates;

  const feedChoices = {};
  const overlay = el('div', {
    'data-testid': 'edit-move-time-overlay',
    style: { position: 'fixed', top: '0', left: '0', right: '0', bottom: '0', background: 'rgba(0,0,0,0.5)', zIndex: '300', display: 'flex', alignItems: 'center', justifyContent: 'center' },
  });
  const card = el('div', { className: 'card', style: { padding: 'var(--space-5)', maxWidth: '520px', width: '92%', maxHeight: '90vh', overflowY: 'auto' } });
  overlay.appendChild(card);

  const close = () => { overlay.remove(); };
  const cancel = () => { close(); opts.onClose?.(); };

  // Pickers and inputs live outside the re-rendered body so typing keeps focus.
  const dateInput = el('input', { type: 'date', 'data-testid': 'edit-move-time-date', style: { fontSize: '14px', padding: '4px 6px' } });
  const timeInput = el('input', { type: 'time', 'data-testid': 'edit-move-time-time', style: { fontSize: '14px', padding: '4px 6px', marginLeft: '8px' } });
  const picker = el('select', { 'data-testid': 'edit-move-time-picker', style: { fontSize: '14px', padding: '4px 6px', marginBottom: '8px', width: '100%' } });
  const body = el('div', { 'data-testid': 'edit-move-time-body' });
  const actions = el('div', { className: 'btn-row', style: { marginTop: '12px' } });

  function seedInputs() {
    if (opts.newDate) { dateInput.value = opts.newDate; timeInput.value = opts.newTime || ''; return; }
    if (!destEventId || !sourceEventId) return;
    const move = describeMove(sourceEventId, destEventId);
    if (move) { dateInput.value = move.old.date || ''; timeInput.value = move.old.time || ''; }
  }

  if (!destEventId) {
    picker.appendChild(el('option', { value: '' }, [t(`${KEY}.pickerLabel`)]));
    for (const id of candidates) picker.appendChild(el('option', { value: id }, [eventDisplayName(id)]));
    picker.addEventListener('change', () => {
      destEventId = picker.value || null;
      seedInputs();
      render();
    });
  }

  const args = () => ({
    sourceEventId, destEventId, newDate: dateInput.value, newTime: timeInput.value || null, feedChoices: { ...feedChoices },
  });

  function button(label, testid, className, onClick, disabled = false) {
    return el('button', { className: `btn ${className}`, 'data-testid': testid, disabled, onClick }, [label]);
  }

  async function submit() {
    const result = await editMoveTime(args(), { confirm: () => true });
    if (result.blocked) { render(result.blocked.message); return; }
    close();
    opts.onDone?.(result);
  }

  async function thisOnly() {
    const a = args();
    const result = await setEventStart(destEventId, a.newDate, a.newTime, {});
    if (result.blockedBy) { render(t(`${KEY}.blockedBeforeSourceStart`, { start: result.blockedBy.name })); return; }
    close();
    opts.onDone?.(result);
  }

  function render(extraError = null) {
    body.replaceChildren();
    actions.replaceChildren();
    const cancelBtn = button(t(`${KEY}.cancel`), 'edit-move-time-cancel', 'btn-outline', cancel);
    if (!destEventId || !sourceEventId) {
      actions.appendChild(cancelBtn);
      return;
    }
    const a = args();
    const result = a.newDate ? planEditMoveTime(a) : { blocked: { code: 'noMove', message: blockMessage('noMove') } };
    if (extraError) body.appendChild(el('p', { 'data-testid': 'edit-move-time-error', style: { color: 'var(--red, #b3261e)', fontSize: '13px' } }, [extraError]));
    if (result.blocked) {
      body.appendChild(el('p', { 'data-testid': 'edit-move-time-blocked', style: { color: 'var(--red, #b3261e)', fontSize: '13px' } }, [result.blocked.message]));
      actions.appendChild(cancelBtn);
      return;
    }
    if (result.noop) {
      actions.appendChild(cancelBtn);
      return;
    }
    const { plan } = result;
    const { summary } = plan;
    const oldInstant = summary.destType === 'new' && !summary.tied ? null : summary.oldLabel;
    if (summary.destType === 'new' && !summary.tied) {
      body.appendChild(el('p', { 'data-testid': 'edit-move-time-differ', style: { fontSize: '13px', lineHeight: '1.5' } }, [
        t(`${KEY}.differTitle`, {
          sourceClose: summary.oldLabel,
          destStart: formatWindowInstant(summary.oldDestStart.date, summary.oldDestStart.time),
          new: summary.newLabel,
        }),
      ]));
    } else {
      body.appendChild(el('p', { 'data-testid': 'edit-move-time-summary', style: { fontSize: '13px', lineHeight: '1.5' } }, [
        t(`${KEY}.body`, { old: oldInstant, new: summary.newLabel }),
      ]));
    }
    const ul = el('ul', { 'data-testid': 'edit-move-time-list', style: { fontSize: '13px', paddingLeft: '18px', marginBottom: '8px' } });
    for (const line of planLines(summary)) ul.appendChild(el('li', { 'data-testid': 'edit-move-time-list-item' }, [line]));
    body.appendChild(ul);

    for (const choice of plan.choices) {
      const row = el('div', { 'data-testid': `edit-move-time-feed-${choice.key}`, style: { fontSize: '13px', margin: '6px 0', padding: '6px', border: '0.5px solid var(--border2)', borderRadius: '6px' } }, [
        el('div', {}, [t(choice.keepable === false ? `${KEY}.feedNeedsChoiceNoKeep` : `${KEY}.feedNeedsChoice`, { description: choice.description })]),
      ]);
      if (choice.warning) row.appendChild(el('div', { 'data-testid': 'edit-move-time-feed-warning', style: { color: 'var(--amber, #8a5a00)' } }, [choice.warning]));
      const pick = (value) => { feedChoices[choice.key] = value; render(); };
      if (choice.keepable !== false) {
        row.appendChild(button(t(`${KEY}.feedKeep`), `edit-move-time-keep-${choice.key}`, choice.choice === 'keep' ? 'btn-green' : 'btn-outline', () => pick('keep')));
      }
      if (choice.redatable) {
        row.appendChild(button(t(`${KEY}.feedRedate`), `edit-move-time-redate-${choice.key}`, choice.choice === 'redate' ? 'btn-green' : 'btn-outline', () => pick('redate')));
      }
      body.appendChild(row);
    }

    const ready = plan.pending.length === 0;
    if (summary.destType === 'new' && !summary.tied) {
      actions.appendChild(button(t(`${KEY}.differBoth`), 'edit-move-time-confirm', 'btn-green', submit, !ready));
      if (origin === 'dest' && !summary.selfOwned) {
        actions.appendChild(button(t(`${KEY}.differThisOnly`), 'edit-move-time-this-only', 'btn-outline', thisOnly));
      }
    } else {
      actions.appendChild(button(t(`${KEY}.confirm`), 'edit-move-time-confirm', 'btn-green', submit, !ready));
    }
    actions.appendChild(cancelBtn);
  }

  const onInput = () => { for (const k of Object.keys(feedChoices)) delete feedChoices[k]; render(); };
  dateInput.addEventListener('change', onInput);
  timeInput.addEventListener('change', onInput);

  card.appendChild(el('h3', { style: { marginBottom: 'var(--space-3)' } }, [t(`${KEY}.title`)]));
  if (!destEventId) card.appendChild(picker);
  card.appendChild(el('label', { style: { fontSize: '12px', display: 'block', marginBottom: '4px' } }, [t(`${KEY}.newTimeLabel`)]));
  card.appendChild(el('div', { style: { marginBottom: '8px' } }, [dateInput, timeInput]));
  card.appendChild(body);
  card.appendChild(actions);

  seedInputs();
  render();
  document.body.appendChild(overlay);
  return { close };
}

/** Header gate: the start inputs open this confirm only when the move is tied. */
export function destStartOpensConfirm(destEventId) {
  const { sourceEventId } = getMoveLinks(destEventId);
  if (!sourceEventId) return null;
  const move = describeMove(sourceEventId, destEventId);
  if (!move || move.destType !== 'new' || !move.tied) return null;
  const start = getEventStart(destEventId);
  return start ? sourceEventId : null;
}
