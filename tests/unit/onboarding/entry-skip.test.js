// @vitest-environment node
/**
 * @file #437 PR D D1b-2 slice 2 — brief §15 ruling 4: the entry assistant skips guided-setup
 * conversations (session_id set) in persistTranscriptTurns and in the device pull.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/data/schema-release.js', async (orig) => ({ ...(await orig()), RELEASED_SCHEMA_VERSION: 65 }));

import { persistTranscriptTurns } from '../../../src/features/assistant/server/persist-transcript-turns.js';
import { pullQueryAwayFromSessions, isSessionConversation } from '../../../src/data/onboarding-transcripts.js';
import { fakeSupabase, OP, USER } from '../assistant/server/fake-supabase.js';

const PLAIN = '00000000-0000-4000-8000-0000000000c1';
const ONB = '00000000-0000-4000-8000-0000000000c2';
const SESSION = '00000000-0000-4000-8000-0000000000d1';
const turns = [{ id: '00000000-0000-4000-8000-0000000000e1', role: 'user', modality: 'text', text: 'hello' }];

describe('§15 ruling 4: the entry assistant skips session conversations', () => {
  it('persistTranscriptTurns writes nothing into a guided-setup conversation', async () => {
    const client = fakeSupabase({ tables: {
      assistant_conversations: [{ id: PLAIN, operation_id: OP, session_id: null }, { id: ONB, operation_id: OP, session_id: SESSION }],
      assistant_transcript_turns: [],
    } });
    await persistTranscriptTurns({ client, scope: { operationId: OP, actorId: USER }, conversationRef: ONB, turns });
    expect(client.tables.assistant_transcript_turns).toEqual([]);
    await persistTranscriptTurns({ client, scope: { operationId: OP, actorId: USER }, conversationRef: PLAIN, turns });
    expect(client.tables.assistant_transcript_turns).toHaveLength(1);
    expect(await isSessionConversation(client, OP, ONB)).toBe(true);
    expect(await isSessionConversation(client, OP, PLAIN, 64)).toBe(false);
  });

  it('the device pull leaves out session conversations and their turns (inert before 065)', async () => {
    const calls = [];
    const query = () => {
      const q = { is: (...a) => { calls.push(['is', ...a]); return q; }, not: (...a) => { calls.push(['not', ...a]); return q; } };
      return q;
    };
    const client = { from: () => ({ select: () => ({ not: async () => ({ data: [{ id: ONB }], error: null }) }) }) };
    (await pullQueryAwayFromSessions(client, 'assistant_conversations', query))();
    (await pullQueryAwayFromSessions(client, 'assistant_transcript_turns', query))();
    expect(calls).toEqual([['is', 'session_id', null], ['not', 'conversation_id', 'in', `(${ONB})`]]);
    calls.length = 0;
    (await pullQueryAwayFromSessions(client, 'animals', query))();
    (await pullQueryAwayFromSessions(client, 'assistant_conversations', query, 64))();
    expect(calls).toEqual([]);
    const failing = { from: () => ({ select: () => ({ not: async () => ({ data: null, error: { message: 'down' } }) }) }) };
    await expect(pullQueryAwayFromSessions(failing, 'assistant_transcript_turns', query)).rejects.toThrow(/onboarding conversations/);
  });
});
