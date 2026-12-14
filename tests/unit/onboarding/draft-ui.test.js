/**
 * @file D3-M1 review B3: Delete file in the guided chat. With the draft on (can_draft), the confirm
 * says the file's rows that aren't imported leave the draft too (Q-M1 A, confirmed by Tim); the file
 * is deleted only after the farmer confirms. Also the in-card Import confirm (no browser dialog).
 */
import { describe, it, expect, vi } from 'vitest';
import { createUploadFlow } from '../../../src/features/onboarding/client/upload-ui.js';
import { renderDraftCard } from '../../../src/features/onboarding/client/draft-ui.js';
import { t } from '../../../src/i18n/i18n.js';
import en from '../../../src/i18n/locales/en.json';

const OP = '11111111-1111-4111-8111-111111111111';
const parsed = { kind: 'csv', label: 'herd.csv', sheet: null, header: ['Tag'], rows: [['1'], ['2']] };

async function added({ draftOn, answer }) {
  const messages = document.createElement('div');
  const asked = [];
  const api = {
    uploadStart: vi.fn(async () => ({ file_id: 'f1', upload_url: 'https://x.test/u' })),
    putRows: vi.fn(async () => {}),
    uploadDone: vi.fn(async () => ({})),
    uploadDelete: vi.fn(async () => ({ deleted: true })),
  };
  const flow = createUploadFlow({ operationId: OP, api, messages, noticeAccepted: true, readFile: async () => parsed, draftOn, confirmFn: (msg) => { asked.push(msg); return answer; } });
  expect(await flow.sendFile({ name: 'herd.csv', size: 10 })).toBe(true);
  messages.querySelector('[data-testid="guided-upload-delete"]').click();
  await new Promise((r) => setTimeout(r, 0));
  return { api, asked, messages };
}

describe('Delete file confirm (review B3)', () => {
  it('draft on: the confirm says the unimported rows leave the draft, then the file is deleted', async () => {
    const { api, asked } = await added({ draftOn: true, answer: true });
    expect(asked).toEqual([t('onboarding.guided.draft.fileDeleteConfirm')]);
    expect(en.onboarding.guided.draft.fileDeleteConfirm).toContain("Rows from it that aren't imported yet leave the draft too.");
    expect(api.uploadDelete).toHaveBeenCalledWith(OP, 'f1');
  });
  it('draft held: the plain confirm; Cancel deletes nothing', async () => {
    const { api, asked } = await added({ draftOn: false, answer: false });
    expect(asked).toEqual([t('onboarding.guided.upload.deleteConfirm')]);
    expect(api.uploadDelete).not.toHaveBeenCalled();
  });
});

describe('Import confirm in the card (review nit: no browser dialog)', () => {
  it('Import shows the in-card confirm; Cancel starts nothing, Import starts the import', async () => {
    const api = { draftImport: vi.fn(async () => ({ totals: {}, import: { id: 'i1', status: 'done', progress: { saved: { animals: 2 } } } })) };
    const draft = { version: 3, hash: 'h'.repeat(64), can_import: true, totals: { new: 2 }, counts: { animals: { new: 2 } }, date_defaulted: 0, placed: 0 };
    const card = renderDraftCard(draft, { operationId: OP, api });
    const confirm = window.confirm;
    window.confirm = vi.fn(() => true);
    card.querySelector('[data-testid="guided-draft-import"]').click();
    expect(window.confirm).not.toHaveBeenCalled();
    card.querySelector('[data-testid="guided-draft-confirm-no"]').click();
    expect(api.draftImport).not.toHaveBeenCalled();
    card.querySelector('[data-testid="guided-draft-import"]').click();
    card.querySelector('[data-testid="guided-draft-confirm-yes"]').click();
    expect(api.draftImport).toHaveBeenCalledWith(OP, { version: 3, hash: 'h'.repeat(64) });
    window.confirm = confirm;
  });
});

describe('Edit box precision (review nit)', () => {
  it('Enter on an untouched imperial area cell sends the full-precision value; a typed change is sent as typed', async () => {
    const { openDraftSheet } = await import('../../../src/features/onboarding/client/draft-ui.js');
    const draft = {
      version: 2, unit_system: 'imperial', pages: 1, can_undo: false, counts: {},
      fields: { locations: [{ column: 'name', unit_kind: null }, { column: 'area_hectares', unit_kind: 'area' }] },
      rows: [{ ref: 1, status: 'new', values: { name: 'North', area_hectares: 10 }, refs: {}, edited: false }],
    };
    const api = { draftGet: vi.fn(async () => ({ draft })), draftEdit: vi.fn(async () => ({ draft })) };
    const sheet = openDraftSheet({ operationId: OP, api });
    document.body.appendChild(sheet);
    const tick = () => new Promise((r) => setTimeout(r, 0));
    await tick(); await tick();
    sheet.querySelector('[data-testid="guided-draft-tab-locations"]').click();
    await tick(); await tick();
    const cell = () => sheet.querySelector('td[data-column="area_hectares"]');
    expect(cell().textContent).toBe('24.71');
    cell().click();
    let input = cell().querySelector('input');
    expect(input.value).toBe('24.71');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await tick(); await tick();
    const first = api.draftEdit.mock.calls[0][1];
    expect(first.value).not.toBe('24.71');
    expect(Math.round(Number(first.value) / 2.47105 * 1e6) / 1e6).toBe(10);
    cell().click();
    input = cell().querySelector('input');
    input.value = '25';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await tick();
    expect(api.draftEdit.mock.calls[1][1].value).toBe('25');
    sheet.remove();
  });
});
