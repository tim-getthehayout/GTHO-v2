/**
 * @file Guided setup D3a: spreadsheet uploads. Tool list (22, upload tools outside runToolCall),
 * the verbatim notice, the client cards (Design ruling C counts), the "no original file on the
 * network" rule, the sweep plan, mapping checks and no-leak logging. Synthetic ids only.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import en from '../../../src/i18n/locales/en.json';
import { setLocale } from '../../../src/i18n/i18n.js';
import { ONBOARDING_TOOL_NAMES, ONBOARDING_UPLOAD_TOOL_NAMES, ONBOARDING_LOOP_TOOL_NAMES } from '../../../src/features/connector/server/tools.js';
import { UPLOAD_NOTICE_TEXT } from '../../../src/features/onboarding/server/upload-actions.js';
import { checkMapping, UPLOAD_TOOL_DEFS } from '../../../src/features/onboarding/server/upload-tools.js';
import { renderUploadNotice, renderRowCard, renderMappingCard, uploadErrorKey } from '../../../src/features/onboarding/client/upload-ui.js';
import { createOnboardingApi } from '../../../src/features/onboarding/client/api.js';
import { planSweep } from '../../../scripts/sweep-onboarding-files.mjs';

beforeAll(() => setLocale('en', en));

describe('D3a tool list', () => {
  it('has 27 onboarding tools (22 + the five D3-M1 draft tools), the three upload tools outside the runToolCall surface', () => {
    expect(ONBOARDING_TOOL_NAMES).toHaveLength(27);
    expect([...ONBOARDING_UPLOAD_TOOL_NAMES].sort()).toEqual(['describe_upload', 'list_uploads', 'propose_upload_mapping']);
    for (const n of ONBOARDING_UPLOAD_TOOL_NAMES) {
      expect(ONBOARDING_TOOL_NAMES).toContain(n);
      expect(ONBOARDING_LOOP_TOOL_NAMES).not.toContain(n);
    }
    expect(UPLOAD_TOOL_DEFS.map((d) => d.name).sort()).toEqual([...ONBOARDING_UPLOAD_TOOL_NAMES].sort());
  });
});

describe('D3a notice (ruling 7)', () => {
  it('chat card, Settings paragraph and server text are the brief text verbatim', () => {
    expect(en.onboarding.guided.upload.noticeText).toBe(UPLOAD_NOTICE_TEXT);
    expect(en.onboarding.guided.aiNoticeUploads).toBe(UPLOAD_NOTICE_TEXT);
    expect(UPLOAD_NOTICE_TEXT.startsWith('Files and photos you add go to the same outside AI service')).toBe(true);
  });
  it('Not now uploads nothing', () => {
    const onContinue = vi.fn(); const onNotNow = vi.fn();
    const node = renderUploadNotice({ onContinue, onNotNow });
    expect(node.textContent).toContain(UPLOAD_NOTICE_TEXT);
    const notNow = [...node.querySelectorAll('button')].find((b) => b.textContent === 'Not now');
    notNow.click();
    expect(onNotNow).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
  });
  it('every error code has copy', () => {
    for (const code of ['upload-type', 'mapping-stale', 'upload-off', 'nope']) {
      const parts = uploadErrorKey(code).split('.');
      expect(typeof parts.reduce((o, k) => o?.[k], en)).toBe('string');
    }
  });
});

describe('D3a row card (own counts, Design ruling on the re-review)', () => {
  const card = {
    file_id: 'f1', mapping_id: 'm1', hash: 'h', card: 1, total_cards: 2, table: 'animals', kind: 'rows',
    include_rows: [1, 2], totals: { to_add: 2, already: 3, left_out: 1, unticked: 0, warnings: 0 },
    unticked: [], already: [{ row: 3, name: 'A3' }], left_out: [{ row: 4, reason: 'group not found: North' }], warnings: [],
    preview: { preview_id: 'p1', rows: [{ row: 1, values: { tag_num: '1' } }, { row: 2, values: { tag_num: '2' } }], total_pages: 1, expires_at: new Date(Date.now() + 60000).toISOString() },
  };
  it('shows card N of M and the card\'s OWN duplicate and left-out counts', () => {
    const node = renderRowCard({ ...card, counts: { to_add: 2, already: 1, left_out: 1, warnings: 0 } }, { operationId: 'op', api: {}, newKey: () => 'k' });
    expect(node.textContent).toContain('Card 1 of 2');
    const counts = node.querySelector('[data-testid="guided-rowcard-counts"]').textContent;
    expect(counts).toBe('2 to add · 1 already in GTHO · 1 left out');
    // Without server counts, the card counts its own lists, never the file-wide totals.
    expect(renderRowCard(card, { operationId: 'op', api: {}, newKey: () => 'k' }).querySelector('[data-testid="guided-rowcard-counts"]').textContent).toBe('2 to add · 1 already in GTHO · 1 left out');
    expect(node.textContent).toContain('group not found: North');
  });
});

describe('D3a row card buttons (review 4463 N9)', () => {
  const base = { file_id: 'f1', mapping_id: 'm1', hash: 'h', card: 1, total_cards: 1, table: 'groups', kind: 'rows', include_rows: [1], totals: { to_add: 1, already: 0, left_out: 0, unticked: 0, warnings: 0 }, unticked: [], already: [], left_out: [], warnings: [] };
  const shownNames = (node) => [...node.querySelectorAll('button')].filter((b) => !b.hidden && b.style.display !== 'none').map((b) => b.textContent);
  it('an open card shows Approve and Skip; an expired card shows Update card and Skip, never Approve', () => {
    const open = renderRowCard({ ...base, preview: { preview_id: 'p', rows: [{ row: 1, after: { name: 'A' } }], total_pages: 1, expires_at: '2099-01-01T00:00:00Z' } }, { operationId: 'op', api: {}, newKey: () => 'k' });
    expect(shownNames(open)).toEqual(['Approve 1 rows', 'Skip this card']);
    const old = renderRowCard({ ...base, preview: { preview_id: 'p', rows: [{ row: 1, after: { name: 'A' } }], total_pages: 1, expires_at: '2020-01-01T00:00:00Z' } }, { operationId: 'op', api: {}, newKey: () => 'k' });
    expect(shownNames(old)).toEqual(['Update card', 'Skip this card']);
  });
  it('a memberships card names the tag and group, not ids', () => {
    const node = renderRowCard({ ...base, kind: 'memberships', links: [{ row: 1, tag: '101', group: 'Home herd' }], preview: { preview_id: 'p', rows: [{ row: 1, after: { animal_id: 'a', group_id: 'g', date_joined: '2026-12-13' } }], total_pages: 1, expires_at: '2099-01-01T00:00:00Z' } }, { operationId: 'op', api: {}, newKey: () => 'k' });
    expect(node.textContent).toContain('tag 101 → Home herd');
    expect(node.textContent).not.toMatch(/animal_id|group_id/);
  });
});

describe('D3a network: only rows.json, never the original file', () => {
  it('putRows sends a JSON body to the signed URL and nothing else', async () => {
    const fetch = vi.fn(async () => ({ ok: true, status: 200 }));
    const api = createOnboardingApi({ supabaseUrl: 'https://x.test', anonKey: 'anon', getAccessToken: async () => 't', fetch });
    const text = JSON.stringify({ v: 1, header: ['a'], rows: [['1']] });
    await api.putRows('https://x.test/storage/v1/object/upload/sign/onboarding-documents/o/s/f/rows.json?token=z', text);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toMatch(/\/rows\.json\?token=/);
    expect(init.headers['content-type']).toBe('application/json');
    expect(typeof init.body).toBe('string');
    expect(JSON.parse(init.body)).toEqual(JSON.parse(text));
  });
  it('no client upload code sends a File, Blob or FormData', () => {
    for (const f of ['upload-ui.js', 'api.js']) {
      const code = readFileSync('src/features/onboarding/client/' + f, 'utf8');
      expect(code, f).not.toMatch(/new FormData|body:\s*file\b|body:\s*blob\b/i);
    }
  });
});

describe('D3a mapping checks', () => {
  it('refuses a table outside the five and unknown source columns', () => {
    expect(checkMapping({ table: 'events', columns: [] }, ['a']).error).toBe('table_not_allowed');
    expect(checkMapping({ table: 'groups', columns: [{ source: 'zz', field: 'name' }] }, ['a']).error).toBe('validation');
  });
});

describe('D3a sweep plan (ruling 9)', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  it('stamps ended sessions at +30 days, removes past delete_after, skips active and deleted', () => {
    const sessions = [{ id: 's1', status: 'ended', ended_at: '2026-12-01T00:00:00Z' }, { id: 's2', status: 'active' }];
    const files = [
      { id: 'a', session_id: 's1', status: 'ready', delete_after: null },
      { id: 'b', session_id: 's2', status: 'ready', delete_after: null },
      { id: 'c', session_id: 's1', status: 'ready', delete_after: '2026-12-12T00:00:00Z' },
      { id: 'd', session_id: 's1', status: 'deleted', delete_after: '2026-12-12T00:00:00Z' },
      { id: 'e', session_id: 's1', status: 'ready', delete_after: '2027-01-12T00:00:00Z' },
    ];
    const plan = planSweep({ files, sessions, nowMs: now });
    expect(plan.stamp).toEqual([{ id: 'a', delete_after: '2026-12-31T00:00:00.000Z' }]);
    expect(plan.remove.map((f) => f.id)).toEqual(['c']);
  });
});

describe('D3a no-leak logging (U13)', () => {
  it('server upload logs never carry labels, cells or rows', () => {
    for (const f of ['upload-actions.js', 'upload-tools.js', 'upload-files.js', 'upload-storage.js']) {
      const code = readFileSync('src/features/onboarding/server/' + f, 'utf8');
      for (const m of code.matchAll(/\blog\(([^;]*)\)/g)) expect(m[1], f).not.toMatch(/label|cell|text|values|name|file\./);
    }
  });
  it('the sweep script prints ids and counts only', () => {
    const code = readFileSync('scripts/sweep-onboarding-files.mjs', 'utf8');
    for (const m of code.matchAll(/print\(([^;]*)\)/g)) expect(m[1]).not.toMatch(/label|SERVICE_ROLE|serviceKey/);
  });
});

describe('D3a prompt (Design addition A)', () => {
  it('skill 07 tells the assistant to offer to add the group, then Update card', () => {
    const skill = readFileSync('bots/templates/gtho-onboarding/skills/07-documents-and-photos.md', 'utf8');
    expect(skill).toContain('group not found: <name>');
    expect(skill).toMatch(/Update card/);
  });
});

describe('D3a mapping card file-wide totals', () => {
  it('shows the file-wide totals once, on the mapping card', () => {
    const node = renderMappingCard({ mapping_id: 'm1', file_id: 'f1', label: 'herd.csv', table: 'animals', row_count: 10, columns: [], examples: [], totals: { to_add: 7, already: 2, left_out: 1, warnings: 0 } }, {});
    expect(node.querySelector('[data-testid="guided-mapping-totals"]').textContent).toBe('Whole file: 7 to add · 2 already in GTHO · 1 left out');
  });
});
