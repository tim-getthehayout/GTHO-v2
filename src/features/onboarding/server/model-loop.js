/**
 * @file #437 PR D D1b-2 — the onboarding model loop core (brief §3.2 "Model call loop", I3, I5,
 * I6, I9; Design D1b-2 rule 1).
 *
 * One farmer turn: native tool calling over ONBOARDING_TOOL_DEFS, bounded by the caller's
 * maxToolRounds and maxOutputTokens (the values are policy, passed in; this module sets none).
 * Every tool call goes through runToolCall with surface 'onboarding' as the session's hosted login,
 * so `commit` is never reachable (the only save is the farmer's Approve). Every provider call is
 * counted in `progress.sends` before it is sent (and reported to the optional `meter`), so a failed
 * or timed-out call is still counted.
 *
 * Stateless (I5, I6): the whole context is sent on every call with `store: false` and no
 * `previous_response_id`; nothing is kept between calls or farms in this module.
 *
 * D1b-2 slice 2 (§15 rulings 2a and 3): optional streaming hooks (`onDelta`, `onTool`,
 * `onPreview`), an output-token total per turn (`maxTurnOutputTokens`; each send asks for at most
 * what is left), an input budget per send (`maxInputTokens`, estimated), and a `progress` object
 * the caller can read after a throw (sends made, usage so far, tool summaries, text so far).
 */
import { runToolCall, ONBOARDING_TOOL_DEFS, UnknownToolError } from '../../connector/server/tools.js';
import { INPUT_ESTIMATE_HEADROOM } from './config.js';

/** The onboarding tools in the xAI Responses API function-tool shape. */
export function providerTools(defs = ONBOARDING_TOOL_DEFS) {
  return defs.map((d) => ({ type: 'function', name: d.name, description: d.description, parameters: d.inputSchema }));
}

const positiveInt = (n) => Number.isInteger(n) && n > 0;
/** Design slice 2 answer 3: no context item may carry instruction authority; only `instructions` does. */
export const FORBIDDEN_INPUT_ROLES = Object.freeze(['system', 'developer']);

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

/** Tool-result fields the transcript summary may keep (§15 ruling 4: no rows, no arguments). */
const PREVIEW_ID_HINT = 8;
export function previewHint(previewId) {
  return typeof previewId === 'string' ? previewId.replace(/^gtp_/, '').slice(0, PREVIEW_ID_HINT) : null;
}
const MAX_PREVIEW_ERRORS = 50;

/**
 * The `preview` stream event (§15 ruling 3): preview id, counts, page 1, at most 50 errors, the
 * markers on the page rows, and for settings the before/after values. Never a token or arguments.
 */
export function previewEvent(name, envelope) {
  const r = envelope?.result;
  if (!r || typeof r.preview_id !== 'string') return null;
  const pick = (k) => (r[k] === undefined ? undefined : r[k]);
  const event = {
    tool: name,
    preview_id: r.preview_id,
    label: pick('label') ?? null,
    table: pick('table') ?? null,
    source_document: pick('source_document') ?? null,
    row_count: pick('row_count') ?? (Array.isArray(r.rows) ? r.rows.length : null),
    counts: pick('counts') ?? null,
    page: pick('page') ?? 1,
    total_pages: pick('total_pages') ?? 1,
    rows: Array.isArray(r.rows) ? r.rows : [],
    errors: Array.isArray(r.errors) ? r.errors.slice(0, MAX_PREVIEW_ERRORS) : [],
    warnings: Array.isArray(r.warnings) ? r.warnings.slice(0, MAX_PREVIEW_ERRORS) : [],
    expires_at: pick('expires_at') ?? null,
  };
  if (r.settings) event.settings = r.settings;
  return event;
}

/** The compact tool summary kept in the transcript and sent back to the model on later turns. */
export function toolSummary(name, args, out) {
  const result = out?.envelope?.result ?? null;
  const details = out?.envelope?.error?.details ?? null;
  const counts = result?.counts ?? details?.counts ?? null;
  return {
    tool: String(name).slice(0, 64),
    status: out?.isError ? 'refused' : 'ok',
    table: (result?.table ?? (typeof args?.table === 'string' ? args.table : null)) || null,
    row_count: result?.row_count ?? counts?.rows ?? null,
    error_count: counts?.errors ?? details?.errors_total ?? null,
    preview_hint: previewHint(result?.preview_id),
    source_document: (result?.source_document ?? (typeof args?.source_document === 'string' ? args.source_document.slice(0, 120) : null)) || null,
    section: (result?.section ?? (typeof args?.section === 'string' ? args.section.slice(0, 64) : null)) || null,
  };
}

/** About 4 characters per token: a deliberate over-estimate guard, not a tokenizer. */
export function estimateTokens(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return Math.ceil(text.length / 4);
}

/**
 * Design §16 (slice 2 N1): a send's output tokens when the provider reports no usage, estimated
 * from the streamed text and any tool calls, plus the same 10% headroom (characters/4 can undercount).
 */
export function estimateOutputTokens(text, calls = []) {
  const raw = estimateTokens(text ?? '') + (calls.length ? estimateTokens(calls.map((c) => [c?.name ?? null, c?.arguments ?? null])) : 0);
  return Math.ceil((raw * Math.round((1 + INPUT_ESTIMATE_HEADROOM) * 100)) / 100);
}

/**
 * Runs one farmer turn.
 * @param {{
 *   respond: (body: object, opts: {signal?: AbortSignal, onDelta?: (t: string) => void}) => Promise<object>,
 *   meter?: (event: {round: number}) => void | Promise<void>,  // optional; progress.sends always counts
 *   db: object,                                   // the session's hosted-login db (createBotDb)
 *   model: string, instructions: string, input: object[],
 *   maxToolRounds: number, maxOutputTokens: number, maxTurnOutputTokens?: number,
 *   maxInputTokens?: number, signal?: AbortSignal, now?: () => number,
 *   onDelta?: (text: string) => void, onTool?: (e: {name: string, status: string}) => void,
 *   onPreview?: (preview: object) => void, progress?: object,
 * }} turn
 * @returns {Promise<{status: 'answered' | 'tool_rounds_exhausted' | 'output_budget_exhausted' |
 *   'context_budget_exhausted' | 'auth_failed', text: string, previews: object[],
 *   toolCalls: object[], rounds: number, sends: number, usage: {input: number, output: number, measured: boolean}}>}
 */
export async function runOnboardingTurn({
  respond, meter = () => {}, db, model, instructions, input, maxToolRounds, maxOutputTokens, maxTurnOutputTokens, maxInputTokens,
  signal, now, onDelta = () => {}, onTool = () => {}, onPreview = () => {}, progress = {},
  uploadTools = null, onMapping = () => {},
}) {
  if (typeof respond !== 'function' || typeof meter !== 'function' || !db) throw new Error('onboarding-loop-bindings-required');
  if (!positiveInt(maxToolRounds) || !positiveInt(maxOutputTokens)) throw new Error('onboarding-loop-bounds-required');
  if (maxTurnOutputTokens !== undefined && !positiveInt(maxTurnOutputTokens)) throw new Error('onboarding-loop-bounds-required');
  if (maxInputTokens !== undefined && !positiveInt(maxInputTokens)) throw new Error('onboarding-loop-bounds-required');
  if (typeof model !== 'string' || !model || typeof instructions !== 'string' || !Array.isArray(input)) throw new Error('onboarding-loop-input-required');
  if (input.some((item) => FORBIDDEN_INPUT_ROLES.includes(item?.role))) throw new Error('onboarding-loop-input-role-forbidden');

  // D3a (§14 ruling 6): the upload tools are offered only when the farm may upload; they run from
  // upload-tools.js with the owner db and storage, never through runToolCall.
  const tools = uploadTools ? [...providerTools(), ...providerTools(uploadTools.defs)] : providerTools();
  const items = [...input];
  const previews = [];
  const toolCalls = [];
  const usage = { input: 0, output: 0, measured: true };
  const turnCap = maxTurnOutputTokens ?? Infinity;
  // Output spent toward the per-turn cap: measured where the provider reports it, else estimated (N1).
  let spent = 0;
  Object.assign(progress, { sends: 0, usage, toolCalls, previews, text: '' });
  const finish = (status, text, round) => {
    progress.text = text;
    return { status, text, previews, toolCalls, rounds: round, sends: progress.sends, usage };
  };
  const instructionTokens = estimateTokens(instructions) + estimateTokens(tools);
  // Rounds = provider calls that may still ask for tools; one more call is allowed to answer.
  for (let round = 1; round <= maxToolRounds + 1; round += 1) {
    const last = round > maxToolRounds;
    const left = turnCap - spent;
    if (left <= 0) return finish('output_budget_exhausted', progress.text, round - 1);
    if (maxInputTokens !== undefined && instructionTokens + estimateTokens(items) > maxInputTokens) {
      return finish('context_budget_exhausted', progress.text, round - 1);
    }
    await meter({ round });
    progress.sends += 1;
    const body = {
      model, instructions, input: items, store: false, max_output_tokens: Math.min(maxOutputTokens, left),
      ...(last ? { tools, tool_choice: 'none' } : { tools, tool_choice: 'auto' }),
    };
    let sendText = '';
    const response = await respond(body, {
      signal,
      onDelta: (t) => { sendText += t; progress.text = `${progress.text}${t}`; onDelta(t); },
    });
    const text = outputText(response);
    if (text && !sendText) progress.text = `${progress.text}${text}`;
    const calls = (response?.output ?? []).filter((item) => item?.type === 'function_call');
    if (response?.usage && Number.isFinite(response.usage.input) && Number.isFinite(response.usage.output)) {
      usage.input += response.usage.input;
      usage.output += response.usage.output;
      spent += response.usage.output;
    } else {
      if (response?.usage === null) usage.measured = false;
      spent += estimateOutputTokens(sendText || text, calls);
    }
    if (!calls.length || last) {
      return finish(calls.length ? 'tool_rounds_exhausted' : 'answered', progress.text, round);
    }
    for (const call of calls) {
      if (signal?.aborted) throw Object.assign(new Error('turn-aborted'), { code: 'turn-aborted' });
      items.push({ type: 'function_call', call_id: call.call_id, name: call.name, arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}) });
      const args = parseArgs(call.arguments);
      const name = String(call.name).slice(0, 64);
      onTool({ name, status: 'running' });
      let output;
      if (args === null) {
        output = { error: { code: 'validation', message: 'Arguments must be a JSON object.' } };
        toolCalls.push({ name, isError: true, summary: toolSummary(name, null, { isError: true, envelope: output }) });
        onTool({ name, status: 'refused' });
      } else {
        let out;
        if (uploadTools?.names.has(call.name)) {
          out = await uploadTools.run(call.name, args, { db });
          if (out.event && !out.isError) onMapping(out.event);
        } else {
          try {
            out = await runToolCall({ name: call.name, args, db, now, surface: 'onboarding' });
          } catch (err) {
            if (!(err instanceof UnknownToolError)) throw err;
            out = { envelope: { error: { code: 'unknown_tool', message: 'That tool is not available here.' } }, isError: true };
          }
        }
        if (out.authFailure) return finish('auth_failed', progress.text, round);
        output = out.envelope;
        toolCalls.push({ name: call.name, isError: !!out.isError, summary: toolSummary(call.name, args, out) });
        onTool({ name, status: out.isError ? 'refused' : 'ok' });
        const preview = out.isError ? null : previewEvent(call.name, out.envelope);
        if (preview) {
          previews.push({ tool: preview.tool, preview_id: preview.preview_id, table: preview.table, row_count: preview.row_count, label: preview.label });
          onPreview(preview);
        }
      }
      items.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(output) });
    }
  }
  /* c8 ignore next */
  throw new Error('unreachable');
}
