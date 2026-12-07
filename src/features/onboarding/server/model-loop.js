/**
 * @file #437 PR D D1b-2 — the onboarding model loop core (brief §3.2 "Model call loop", I3, I5,
 * I6, I9; Design D1b-2 rule 1).
 *
 * One farmer turn: native tool calling over ONBOARDING_TOOL_DEFS, bounded by the caller's
 * maxToolRounds and maxOutputTokens (the values are policy, passed in; this module sets none).
 * Every tool call goes through runToolCall with surface 'onboarding' as the session's hosted login,
 * so `commit` is never reachable (the only save is the farmer's Approve). Every provider call is
 * reported to `meter` before it is sent, so a failed or timed-out call is still counted.
 *
 * Stateless (I5, I6): the whole context is sent on every call with `store: false` and no
 * `previous_response_id`; nothing is kept between calls or farms in this module.
 */
import { runToolCall, ONBOARDING_TOOL_DEFS, UnknownToolError } from '../../connector/server/tools.js';

/** The onboarding tools in the xAI Responses API function-tool shape. */
export function providerTools(defs = ONBOARDING_TOOL_DEFS) {
  return defs.map((d) => ({ type: 'function', name: d.name, description: d.description, parameters: d.inputSchema }));
}

const positiveInt = (n) => Number.isInteger(n) && n > 0;

function parseArgs(raw) {
  if (raw === undefined || raw === null || raw === '') return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const outputText = (response) => (response?.output ?? [])
  .filter((item) => item?.type === 'message')
  .flatMap((item) => (Array.isArray(item.content) ? item.content : []))
  .filter((part) => part?.type === 'output_text' && typeof part.text === 'string')
  .map((part) => part.text)
  .join('');

/** A preview the farmer may Approve in the app (the chat shell shows the card; I9). */
function previewOf(name, envelope) {
  const result = envelope?.result;
  if (!result || typeof result.preview_id !== 'string') return null;
  return { tool: name, preview_id: result.preview_id, table: result.table ?? null, row_count: result.row_count ?? null, label: result.label ?? null };
}

/**
 * Runs one farmer turn.
 * @param {{
 *   respond: (body: object) => Promise<object>,   // provider port: POST /v1/responses
 *   meter: (event: {round: number}) => void | Promise<void>,
 *   db: object,                                   // the session's hosted-login db (createBotDb)
 *   model: string, instructions: string, input: object[],
 *   maxToolRounds: number, maxOutputTokens: number, now?: () => number,
 * }} turn
 * @returns {Promise<{status: 'answered' | 'tool_rounds_exhausted' | 'auth_failed', text: string,
 *   previews: object[], toolCalls: {name: string, isError: boolean}[], rounds: number}>}
 */
export async function runOnboardingTurn({ respond, meter, db, model, instructions, input, maxToolRounds, maxOutputTokens, now }) {
  if (typeof respond !== 'function' || typeof meter !== 'function' || !db) throw new Error('onboarding-loop-bindings-required');
  if (!positiveInt(maxToolRounds) || !positiveInt(maxOutputTokens)) throw new Error('onboarding-loop-bounds-required');
  if (typeof model !== 'string' || !model || typeof instructions !== 'string' || !Array.isArray(input)) throw new Error('onboarding-loop-input-required');

  const tools = providerTools();
  const items = [...input];
  const previews = [];
  const toolCalls = [];
  // Rounds = provider calls that may still ask for tools; one more call is allowed to answer.
  for (let round = 1; round <= maxToolRounds + 1; round += 1) {
    const last = round > maxToolRounds;
    await meter({ round });
    const body = {
      model, instructions, input: items, store: false, max_output_tokens: maxOutputTokens,
      ...(last ? { tools, tool_choice: 'none' } : { tools, tool_choice: 'auto' }),
    };
    const response = await respond(body);
    const calls = (response?.output ?? []).filter((item) => item?.type === 'function_call');
    if (!calls.length || last) {
      return { status: calls.length ? 'tool_rounds_exhausted' : 'answered', text: outputText(response), previews, toolCalls, rounds: round };
    }
    for (const call of calls) {
      items.push({ type: 'function_call', call_id: call.call_id, name: call.name, arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}) });
      const args = parseArgs(call.arguments);
      let output;
      if (args === null) {
        output = { error: { code: 'validation', message: 'Arguments must be a JSON object.' } };
        toolCalls.push({ name: String(call.name).slice(0, 64), isError: true });
      } else {
        let out;
        try {
          out = await runToolCall({ name: call.name, args, db, now, surface: 'onboarding' });
        } catch (err) {
          if (!(err instanceof UnknownToolError)) throw err;
          out = { envelope: { error: { code: 'unknown_tool', message: 'That tool is not available here.' } }, isError: true };
        }
        if (out.authFailure) return { status: 'auth_failed', text: '', previews, toolCalls, rounds: round };
        output = out.envelope;
        toolCalls.push({ name: call.name, isError: !!out.isError });
        const preview = out.isError ? null : previewOf(call.name, out.envelope);
        if (preview) previews.push(preview);
      }
      items.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(output) });
    }
  }
  /* c8 ignore next */
  throw new Error('unreachable');
}
