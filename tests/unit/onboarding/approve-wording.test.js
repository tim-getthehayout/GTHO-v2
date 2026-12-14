/**
 * @file #437 PR D D1b-2 slice 5 — plain farmer wording for Approve errors, the "cards are gone"
 * line after a reload or a broken stream, and own lines for restore-in-progress, session-changed
 * and hosted-login-failed. Synthetic ids only.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import en from '../../../src/i18n/locales/en.json';
import { setLocale, t } from '../../../src/i18n/i18n.js';
import {
  APPROVE_ERROR_KEYS, APPROVE_GENERIC_ERROR_KEY, approveErrorKey, errorKey, GENERIC_ERROR_KEY,
} from '../../../src/features/onboarding/client/messages.js';
import { renderPreviewCard } from '../../../src/features/onboarding/client/preview-card.js';
import { openGuidedChat } from '../../../src/features/onboarding/client/chat.js';
import { renderGuidedSetupSection } from '../../../src/features/onboarding/client/guided-settings.js';

beforeAll(() => setLocale('en', en));

const OP = '00000000-0000-4000-8000-00000000b001';
const SESSION = { id: '00000000-0000-4000-8000-00000000b0d1', status: 'active', started_at: '2026-12-07T07:00:00Z', expires_at: '2026-12-14T07:00:00Z', ended_at: null, max_expires_at: '2027-01-06T07:00:00Z' };
const PREVIEW = { tool: 'bulk_insert', preview_id: 'gtp_FakeWordingPreview0123456789', label: 'Add 3 locations', counts: { rows: 3 }, page: 1, total_pages: 2, rows: [], errors: [] };
const q = (root, id) => root.querySelector(`[data-testid="${id}"]`);
const qa = (root, id) => [...root.querySelectorAll(`[data-testid="${id}"]`)];
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
const INTERNAL = /confirm token|token|preview id|gtp_|internal|look-only|assistant client|connector/i;

/** Every envelope code the commit path (writes.js commitPreview, tools.js executeTool) and preview_page can return. */
const COMMIT_CODES = ['not_found', 'preview_unavailable', 'token_expired', 'token_used', 'token_mismatch', 'conflict', 'validation', 'too_large', 'internal', 'look_only', 'restore_in_progress', 'rate_limited', 'refused', 'not_connected', 'connector_gate_closed', 'one_farm_per_account', 'wrong_client', 'onboarding_session_ended'];

describe('Approve errors in plain words (slice 5 item 1)', () => {
  it('every commit-path code maps to English with no internal words; the rest share the generic line', () => {
    for (const code of COMMIT_CODES) {
      const text = t(approveErrorKey(code));
      expect(text, code).not.toBe(approveErrorKey(code));
      expect(text, code).not.toMatch(INTERNAL);
      expect(text, code).not.toMatch(/_/);
    }
    for (const code of ['internal', 'look_only', 'refused', 'not_connected', 'wrong_client', 'anything_new']) expect(approveErrorKey(code), code).toBe(APPROVE_GENERIC_ERROR_KEY);
    expect(t(approveErrorKey('token_expired'))).toBe('This card has expired. Ask the assistant to show it again.');
    // Slice 6 (Design comment 4100 on #680): exact wording, typographic apostrophe.
    expect(t(approveErrorKey('token_used'))).toBe('This was already saved. You don’t need to approve it again.');
    expect(approveErrorKey('preview_unavailable')).toBe(approveErrorKey('not_found'));
    expect(Object.keys(APPROVE_ERROR_KEYS).every((c) => COMMIT_CODES.includes(c))).toBe(true);
  });

  it('the commit-path codes listed here are the ones the server can send', () => {
    const writes = readFileSync('src/features/connector/server/writes.js', 'utf8');
    const tools = readFileSync('src/features/connector/server/tools.js', 'utf8');
    for (const code of ['not_found', 'preview_unavailable', 'token_expired', 'token_used', 'token_mismatch', 'conflict', 'restore_in_progress', 'look_only']) expect(writes, code).toContain(`'${code}'`);
    for (const code of ['rate_limited', 'onboarding_session_ended', 'wrong_client']) expect(tools, code).toContain(code);
  });

  it.each(COMMIT_CODES)('an Approve envelope error %s never shows the server message', async (code) => {
    const api = { approve: vi.fn(async () => ({ error: { code, message: 'That confirm token has expired. Preview the save again.' } })) };
    const card = renderPreviewCard(PREVIEW, { operationId: OP, api, newKey: () => 'key-wording-0001' });
    q(card, 'guided-approve').click();
    await flush();
    const status = q(card, 'guided-preview-status').textContent;
    expect(status).toBe(t(approveErrorKey(code)));
    expect(card.textContent).not.toMatch(/confirm token/i);
    expect(q(card, 'guided-approve')).not.toBeNull(); // the farmer can press it again
  });

  it('a preview_page envelope error shows plain words too', async () => {
    const api = { previewPage: vi.fn(async () => ({ error: { code: 'preview_unavailable', message: 'That preview is no longer available (it was saved, expired or never existed). Run the preview again.' } })) };
    const card = renderPreviewCard(PREVIEW, { operationId: OP, api, newKey: () => 'key-wording-0002' });
    q(card, 'guided-preview-next').click();
    await flush();
    expect(q(card, 'guided-preview-status').textContent).toBe('This card is no longer available. Ask the assistant to show it again.');
    expect(card.textContent).not.toMatch(/token|Run the preview/i);
  });

  it('a 502 hosted-login-failed on Approve has its own line', async () => {
    const api = { approve: vi.fn(async () => { throw Object.assign(new Error('x'), { status: 502, code: 'hosted-login-failed' }); }) };
    const card = renderPreviewCard(PREVIEW, { operationId: OP, api, newKey: () => 'key-wording-0003' });
    q(card, 'guided-approve').click();
    await flush();
    expect(q(card, 'guided-preview-status').textContent).toBe("Guided setup couldn't reach your farm just now. Try again in a moment.");
  });
});

describe('own lines for restore-in-progress, session-changed and hosted-login-failed (slice 5 item 3)', () => {
  it('each has its own plain line, not the generic one', () => {
    const lines = ['restore-in-progress', 'session-changed', 'hosted-login-failed'].map((c) => [c, errorKey(c)]);
    for (const [code, key] of lines) {
      expect(key, code).not.toBe(GENERIC_ERROR_KEY);
      expect(t(key), code).not.toBe(key);
      expect(t(key), code).not.toMatch(INTERNAL);
    }
    expect(new Set(lines.map(([, k]) => k)).size).toBe(3);
    expect(t(errorKey('restore-in-progress'))).toBe('A restore is running on this farm. Try again when it finishes.');
    expect(errorKey('restore-in-progress')).toBe(approveErrorKey('restore_in_progress'));
  });

  it('a restore-in-progress refusal on a turn shows its line in the chat', async () => {
    const api = {
      sessions: vi.fn(async () => ({ sessions: [SESSION], can_start: false })),
      history: vi.fn(async () => []),
      turn: vi.fn(async () => { throw Object.assign(new Error('x'), { status: 503, code: 'restore-in-progress' }); }),
    };
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    q(root, 'guided-input').value = 'hello';
    q(root, 'guided-send').click();
    await flush();
    expect(qa(root, 'guided-note').map((n) => n.textContent)).toContain('A restore is running on this farm. Try again when it finishes.');
  });

  it('Extend racing another change shows the session-changed line', async () => {
    const api = {
      sessions: vi.fn(async () => ({ sessions: [SESSION], can_start: false })),
      extend: vi.fn(async () => { throw Object.assign(new Error('x'), { status: 409, code: 'session-changed' }); }),
    };
    const card = renderGuidedSetupSection(OP, async () => 'owner', { api, released: 65, isOnline: () => true });
    await flush();
    q(card, 'guided-extend').click();
    await flush();
    expect(q(card, 'guided-settings-error').textContent).toBe('This setup session changed at the same moment. Check Settings → Guided setup and try again.');
  });
});

describe('cards are gone after a reload or a broken stream (slice 5 item 2)', () => {
  const CARDS_GONE = "Cards from earlier in this chat aren't shown again."; // driver 0.4.3 brief §14 note copy
  const baseApi = (over) => ({ sessions: vi.fn(async () => ({ sessions: [SESSION], can_start: false })), history: vi.fn(async () => []), ...over });

  it('opening a session with earlier turns says so; a new session shows the intro instead', async () => {
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api: baseApi({ history: vi.fn(async () => [{ speaker: 'assistant', text: 'Here is your card.' }]) }), onLeave: () => {}, root, isOnline: () => true });
    await flush();
    expect(qa(root, 'guided-note').map((n) => n.textContent)).toEqual([CARDS_GONE]);
    const fresh = document.createElement('div');
    openGuidedChat({ operationId: OP, api: baseApi(), onLeave: () => {}, root: fresh, isOnline: () => true });
    await flush();
    expect(qa(fresh, 'guided-note').map((n) => n.textContent)).toEqual([t('onboarding.guided.chatIntro')]);
  });

  it('a broken stream re-reads the transcript and then says the cards are gone', async () => {
    const api = baseApi({
      history: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ speaker: 'user', text: 'add paddocks' }, { speaker: 'assistant', text: 'Here is the card.' }]),
      turn: vi.fn(async (_o, _t, onEvent) => {
        onEvent({ event: 'preview', data: PREVIEW });
        onEvent({ event: 'error', data: { code: 'turn-aborted' } });
      }),
    });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    q(root, 'guided-input').value = 'add paddocks';
    q(root, 'guided-send').click();
    await flush();
    expect(q(root, 'guided-preview')).toBeNull();
    const notes = qa(root, 'guided-note').map((n) => n.textContent);
    expect(notes.at(-1)).toBe(CARDS_GONE);
    expect(notes).toContain(t('onboarding.guided.error.generic'));
  });

  it('the prompt template is untouched by this slice', () => {
    // Design owns bots/templates/gtho-onboarding; this slice only changes the client.
    // §18.4: prompt v0.2.0 (Design, template commit bd764dd6) ships with PR B.
    // Guided setup chat polish (brief 2026-12-10) bumps the template to 0.3.0.
    // Driver 0.4.3 (card first) bumps it to 0.4.3.
    // D3-M1 (draft table) bumps it to 0.5.0; driver 0.5.1 (ask first) bumps it to 0.5.1.
    expect(readFileSync('bots/templates/gtho-onboarding/VERSION', 'utf8').trim()).toBe('0.5.1');
  });
});
