/* global AbortSignal */
/**
 * @file #437 PR D D1b-2 — the onboarding text provider port (brief §15 rulings 2 and 3).
 *
 * One POST /v1/responses per send with `stream: true` and `store: false`; never a
 * `previous_response_id` (I6: the caller rebuilds the whole context every send). Each send is
 * bounded by PROVIDER_TIMEOUT_MS (25 s) and by the caller's turn signal (the 120 s turn cap and the
 * browser disconnect). Text deltas go to `onDelta`; the completed response (output items and
 * usage) is returned. The response id, the key and the raw stream never leave this module.
 */
import { PROVIDER_TIMEOUT_MS, XAI_BASE_URL } from '../../assistant/server/config.js';

export class ProviderError extends Error {
  constructor(code, { status = null, usage = null } = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.usage = usage;
  }
}

/** Splits an SSE byte stream into `{event, data}` records (data lines joined with \n). */
export async function* sseRecords(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const flush = (block) => {
    let event = null;
    const data = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue;
      const at = line.indexOf(':');
      const field = at === -1 ? line : line.slice(0, at);
      const value = at === -1 ? '' : line.slice(at + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
    return data.length ? { event, data: data.join('\n') } : null;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let m;
      while ((m = /\r?\n\r?\n/.exec(buffer))) {
        const block = buffer.slice(0, m.index);
        buffer = buffer.slice(m.index + m[0].length);
        const record = flush(block);
        if (record) yield record;
      }
    }
    buffer += decoder.decode();
    const record = flush(buffer);
    if (record) yield record;
  } finally {
    reader.releaseLock();
  }
}

const usageOf = (response) => {
  const u = response?.usage;
  if (!u) return null;
  const input = Number(u.input_tokens);
  const output = Number(u.output_tokens);
  return Number.isFinite(input) && Number.isFinite(output) && input >= 0 && output >= 0 ? { input, output } : null;
};

/**
 * @param {{apiKey: string, fetch: typeof fetch, timeoutMs?: number, baseUrl?: string}} deps
 * @returns {(body: object, opts: {signal?: AbortSignal, onDelta?: (text: string) => void}) =>
 *   Promise<{output: object[], usage: {input: number, output: number} | null}>}
 */
export function createStreamingRespond({ apiKey, fetch: fetchFn, timeoutMs = PROVIDER_TIMEOUT_MS, baseUrl = XAI_BASE_URL }) {
  if (typeof apiKey !== 'string' || !apiKey || typeof fetchFn !== 'function') throw new Error('onboarding-provider-bindings-required');
  return async function respond(body, { signal, onDelta = () => {} } = {}) {
    // I6: never chain on a stored response, whatever the caller passed.
    const request = { ...(body ?? {}), store: false, stream: true };
    delete request.previous_response_id;
    const bound = AbortSignal.any([AbortSignal.timeout(timeoutMs), signal].filter(Boolean));
    let res;
    try {
      res = await fetchFn(`${baseUrl}/responses`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(request),
        signal: bound,
      });
    } catch {
      throw new ProviderError(bound.aborted && !signal?.aborted ? 'provider-timeout' : signal?.aborted ? 'turn-aborted' : 'provider-unreachable');
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => {});
      throw new ProviderError(res.status === 429 ? 'provider-busy' : 'provider-failed', { status: res.status });
    }
    let completed = null;
    try {
      for await (const { event, data } of sseRecords(res.body)) {
        if (data === '[DONE]') break;
        let parsed;
        try { parsed = JSON.parse(data); } catch { continue; }
        const type = parsed?.type ?? event;
        if (type === 'response.output_text.delta' && typeof parsed.delta === 'string') onDelta(parsed.delta);
        else if (type === 'response.completed') completed = parsed.response ?? null;
        else if (type === 'response.failed' || type === 'response.incomplete' || type === 'error') {
          const response = parsed.response ?? null;
          if (type === 'response.incomplete' && response) { completed = response; break; }
          throw new ProviderError('provider-failed', { usage: usageOf(response) });
        }
      }
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      throw new ProviderError(signal?.aborted ? 'turn-aborted' : bound.aborted ? 'provider-timeout' : 'provider-stream-failed');
    }
    if (!completed) throw new ProviderError(signal?.aborted ? 'turn-aborted' : 'provider-stream-failed');
    return { output: Array.isArray(completed.output) ? completed.output : [], usage: usageOf(completed) };
  };
}
