/**
 * Released-state disclosure. The default module stays held; this file forces the gate on
 * before the server modules load. Template wording is PR B.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return { ...actual, isGapFeedbackReleased: () => true };
});

import { runToolCall, TOOL_DEFS, ONBOARDING_TOOL_DEFS } from '../../src/features/connector/server/tools.js';
import { createBotDb } from '../../src/features/connector/server/rest.js';
import { createRowLoader, MAX_READ_ROWS } from '../../src/features/connector/server/read-rows.js';
import { ToolError } from '../../src/features/connector/server/tools-errors.js';
import { FARM_ASSISTANT_GUIDE, FARM_ASSISTANT_GUIDE_VERSION } from '../../src/features/connector/server/assistant-guide.js';
import { TOOL_VERSION } from '../../src/features/connector/server/config.js';
import {
  createFakeSupabase, writeBegin, botJwt, SUPABASE_URL, ANON, GATE,
} from './connector/fake-supabase.js';

const GAP_ID = '00000000-0000-4000-8000-00000000a801';
const OP = '00000000-0000-4000-8000-0000000000aa';
const TELL = 'Tell the farmer: I\'ve sent your full request and the reason I couldn\'t do it to the GTHO team. It\'s also in your farm\'s Feedback list, labeled "Assistant couldn\'t do".';
const TOO_LARGE_TELL = 'Tell the farmer: I\'ve sent a note about this to the GTHO team, with the full details. It\'s also in your farm\'s Feedback list, labeled "Assistant couldn\'t do".';

function dbFor(fake) {
  return createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
}

describe('connector gaps to feedback 080 released disclosure', () => {
  it('report_gap, the guide, and both tool lists carry the Feedback wording', async () => {
    expect(TOOL_VERSION).toBe('16');
    expect(FARM_ASSISTANT_GUIDE_VERSION).toBe('4.0.0');
    expect(FARM_ASSISTANT_GUIDE).toContain('(version 4.0.0)');
    expect(FARM_ASSISTANT_GUIDE).toContain('labeled "Assistant couldn\'t do"');
    expect(FARM_ASSISTANT_GUIDE.length).toBeLessThanOrEqual(20000);
    const description = 'Tell GTHO about something you cannot do yet. The full asked text and reason go to the GTHO team and are added to the farm\'s Feedback list, labeled "Assistant couldn\'t do"; repeated requests are merged. No other farm record is changed and no confirm token is issued. After it succeeds, tell the farmer that their full request went to the GTHO team and is also in their farm\'s Feedback list. Use this on look-only connections, or when file_feedback is refused.';
    expect(TOOL_DEFS.find((tool) => tool.name === 'report_gap').description).toBe(description);
    expect(ONBOARDING_TOOL_DEFS.find((tool) => tool.name === 'report_gap').description).toBe(description);
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      logGap: () => GAP_ID,
    });
    const out = await runToolCall({
      name: 'report_gap',
      args: { intent: 'file a note', asked: 'Can you email Pat?', reason: 'no email tool' },
      db: dbFor(fake),
      now: () => 1_000,
    });
    expect(out.isError).toBe(false);
    expect(out.envelope.result.gap_id).toBe(GAP_ID);
    expect(out.envelope.result.tell_farmer).toBe(TELL);
  });

  it('a successful too_large log discloses, and a failed log does not', async () => {
    const begin = {
      call_id: '00000000-0000-4000-8000-000000000077',
      farm: { operation_id: OP },
      schema_version: 79,
    };
    const rows = Array.from({ length: MAX_READ_ROWS + 1 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      operation_id: OP,
    }));
    async function load(fail) {
      const db = {
        async rpc(name) {
          if (name === 'connector_log_gap' && fail) throw new Error('gap log failed');
          return null;
        },
        async select() { return rows; },
      };
      const loadRows = createRowLoader({ db, begin, tool: 'open_animal_set' });
      try {
        await loadRows('animals');
      } catch (err) {
        return err;
      }
      return null;
    }
    const logged = await load(false);
    expect(logged).toBeInstanceOf(ToolError);
    expect(logged.code).toBe('too_large');
    expect(logged.extra.tell_farmer).toBe(TOO_LARGE_TELL);
    const failed = await load(true);
    expect(failed).toBeInstanceOf(ToolError);
    expect(failed.code).toBe('too_large');
    expect(failed.extra).toBeUndefined();
  });
});
