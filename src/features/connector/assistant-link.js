/* global AbortController */
/** @file Settings → Connected assistants: the link a farmer copies into an assistant app.
 * Reads the address the connector advertises. On any failure, uses the working function
 * address. Never throws and never surfaces an error. Hidden when the app has no Supabase URL. */

const LOOKUP_MS = 4000;

function trimmedBase(envUrl) {
  if (typeof envUrl !== 'string') return null;
  const base = envUrl.trim().replace(/\/+$/, '');
  return base || null;
}

/** The working function address, or null when `VITE_SUPABASE_URL` is missing. */
export function fallbackAssistantLink(envUrl = import.meta.env.VITE_SUPABASE_URL) {
  const base = trimmedBase(envUrl);
  return base ? `${base}/functions/v1/gtho-mcp` : null;
}

function httpsResource(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    if (new URL(trimmed).protocol !== 'https:') return null;
  } catch {
    return null;
  }
  return trimmed.replace(/\/+$/, '');
}

/**
 * The assistant link to show and copy.
 * Advertised `https` address when the public connection details can be read;
 * otherwise the working function address. Null when the Supabase URL is missing.
 * @param {{envUrl?: string, fetchFn?: typeof fetch, timeoutMs?: number}} [opts]
 * @returns {Promise<string|null>}
 */
export async function resolveAssistantLink({
  envUrl = import.meta.env.VITE_SUPABASE_URL,
  fetchFn = globalThis.fetch,
  timeoutMs = LOOKUP_MS,
} = {}) {
  const fallback = fallbackAssistantLink(envUrl);
  if (!fallback) return null;
  const base = trimmedBase(envUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(
      `${base}/functions/v1/gtho-mcp/.well-known/oauth-protected-resource`,
      { method: 'GET', credentials: 'omit', signal: controller.signal, headers: { Accept: 'application/json' } },
    );
    if (!response?.ok) return fallback;
    let body;
    try { body = await response.json(); } catch { return fallback; }
    return httpsResource(body?.resource) ?? fallback;
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
