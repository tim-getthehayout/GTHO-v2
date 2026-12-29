/**
 * Feedback rows labeled "Assistant couldn't do". Other rows stay as they are.
 * Migration 080 is held; these rows can still be rendered.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { _reset, add, getAll, update, setSyncAdapter } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import * as SubmissionEntity from '../../src/entities/submission.js';
import { getFeedbackBadgeCount, renderFeedbackScreen } from '../../src/features/feedback/index.js';
import { formatShortDate } from '../../src/utils/date-format.js';

const OP = '00000000-0000-4000-8000-00000000aa01';
const GAP = 'Assistant couldn\'t do';
const TS = '2026-06-15T16:00:00Z';

const stubAdapter = () => ({
  push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
  delete: () => {}, isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {},
});

function addSub(overrides) {
  const row = SubmissionEntity.create({
    operationId: OP,
    type: 'feedback',
    status: 'open',
    note: 'A note',
    ...overrides,
  });
  add('submissions', row, SubmissionEntity.validate, SubmissionEntity.toSupabaseShape, 'submissions');
  return row;
}

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  setLocale('en', enLocale);
  setSyncAdapter(stubAdapter());
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Feedback assistant gap rows', () => {
  it('shows the label once, without a question-mark badge, and shows repeat notes', () => {
    addSub({
      area: GAP,
      category: null,
      title: 'Move the herd',
      firstNote: 'Move the herd',
      note: 'Move the herd\n\nReason: no move tool',
      thread: [
        { role: 'assistant', text: `Asked again at ${TS}. Reason: still no tool`, ts: TS, author: 'bot' },
        { role: 'assistant', text: 'A note in another form', ts: '2026-06-16T16:00:00Z', author: 'bot' },
        { role: 'assistant', text: '', ts: '2026-06-17T16:00:00Z', author: 'bot' },
      ],
    });
    addSub({ area: 'feed', category: null, note: 'Ordinary note' });
    const container = document.createElement('div');
    document.body.appendChild(container);
    renderFeedbackScreen(container);
    const rows = [...container.querySelectorAll('.fb-row')];
    const gap = rows.find((row) => row.textContent.includes('Move the herd'));
    const ordinary = rows.find((row) => row.textContent.includes('Ordinary note'));
    const gapLabels = gap.textContent.split(GAP).length - 1;
    expect(gapLabels).toBe(1);
    expect(gap.textContent).not.toContain('?');
    expect(gap.textContent).toContain(`Asked again (${formatShortDate(TS)}). Reason: still no tool`);
    expect(gap.textContent).toContain('A note in another form');
    expect(gap.querySelector('div').style.whiteSpace === 'pre-line' || [...gap.querySelectorAll('div')].some((node) => node.style.whiteSpace === 'pre-line')).toBe(true);
    expect(ordinary.textContent).toContain('?');
    expect(ordinary.textContent).not.toContain(GAP);
  });

  it('keeps the label when the edit sheet is saved, and copies the merge key on reopen', () => {
    const open = addSub({
      area: GAP,
      category: null,
      title: 'Move the herd',
      firstNote: 'Move the herd',
      note: 'Move the herd\n\nReason: no move tool',
      status: 'open',
    });
    const resolved = addSub({
      area: GAP,
      category: null,
      title: 'Email the vet',
      firstNote: 'Email the vet',
      note: 'Email the vet\n\nReason: no email',
      status: 'resolved',
      version: 'b2026-12-29',
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    renderFeedbackScreen(container);
    const gapRow = [...container.querySelectorAll('.fb-row')].find((row) => row.textContent.includes('Move the herd'));
    gapRow.querySelector('button[title="Edit"]').click();
    const panel = document.getElementById('edit-sub-panel');
    const areaSelect = panel.querySelector('select');
    expect(areaSelect.value).toBe(GAP);
    expect([...areaSelect.options].some((option) => option.value === GAP && option.textContent === GAP)).toBe(true);
    [...panel.querySelectorAll('button')].find((button) => button.textContent === 'Save changes').click();
    expect(getAll('submissions').find((row) => row.id === open.id).area).toBe(GAP);

    expect(container.textContent.split(GAP).length - 1).toBeGreaterThan(0);
    expect(container.querySelector('.fb-confirm-item').textContent).not.toContain('?');
    [...container.querySelectorAll('button')].find((button) => button.textContent === 'Still broken').click();
    const regression = getAll('submissions').find((row) => row.linkedTo === resolved.id);
    expect(regression.title).toBe('Email the vet');
    expect(regression.firstNote).toBe('Email the vet');
    expect(regression.area).toBe(GAP);
    expect(regression.status).toBe('open');
  });

  it('counts a new gap item once and does not count a repeat as another item', () => {
    expect(getFeedbackBadgeCount()).toBe(0);
    const row = addSub({ area: GAP, status: 'open', title: 'One request', firstNote: 'One request' });
    expect(getFeedbackBadgeCount()).toBe(1);
    update('submissions', row.id, {
      thread: [{ role: 'assistant', text: `Asked again at ${TS}. Reason: again`, ts: TS, author: 'bot' }],
    }, SubmissionEntity.validate, SubmissionEntity.toSupabaseShape, 'submissions');
    expect(getFeedbackBadgeCount()).toBe(1);
    expect(getAll('submissions')).toHaveLength(1);
  });
});
