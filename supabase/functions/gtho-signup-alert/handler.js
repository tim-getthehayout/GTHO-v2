/**
 * @file Signup alert (brief design-scratch/SIGNUP_ALERT_2026-12-14.md §5–§7). The gtho-signup-alert Edge
 * Function's logic, kept free of Deno so it runs under vitest with an injected fetch, database and clock.
 *
 * Called by pg_net from the 070 trigger with {alert_id, user_id} (or {test: true} from the self-test) and the
 * Vault trigger secret in the x-gtho-signup-alert-secret header. Sends Tim one plain-text email through
 * Brevo and Orchestrator one webhook signed with X-Hub-Signature-256, independently and concurrently, and
 * records each outcome on the signup_alerts row. Nothing here ever throws back to the caller: the person
 * already finished signing up, and pg_net does not retry, so the table is the record.
 *
 * name and how_found_other are typed by an outside person: they are cleaned (control characters and line
 * breaks become one space, length capped) and only ever go out as plain text or JSON string values.
 * The function compiles in no schema ceiling (it must not import src/data/schema-release.js).
 */
import { US_STATES } from '../../../src/features/profile/regions.js';

export const ALERT_TO = 'tim@getthehayout.com';
export const ALERT_FROM = Object.freeze({ name: 'Get The Hay Out', email: 'no-reply@getthehayout.com' });
export const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
export const SECRET_HEADER = 'x-gtho-signup-alert-secret';
export const MAX_REQUEST_BYTES = 1024;
export const MAX_PAYLOAD_BYTES = 2048;
export const TIMEOUT_MS = 5000;
export const RETRY_DELAY_MS = 1000;
export const HOURLY_CAP = 30;
export const NAME_MAX = 120;
export const OTHER_MAX = 200;
export const SUBJECT_NAME_MAX = 60;
export const ERROR_MAX = 200;
const NOT_GIVEN = 'Not given';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The app's own option labels (en.json profile.howHeard / intendedUse / herdSize). Copied, not imported,
 * because the Edge bundle does not load JSON; tests/unit/signup-alert/signup-alert.test.js checks that
 * these lists agree with en.json and profile-rules.js.
 */
export const LABELS = Object.freeze({
  howHeard: Object.freeze({
    search: 'Search engine', social: 'Social media', friend: 'Friend or neighbour',
    advisor: 'Farm advisor or extension', event: 'Event or show', other: 'Other',
  }),
  intendedUse: Object.freeze({
    own_farm: 'Running my own farm', advising: 'Advising or consulting for farms', study: 'School or study', looking: 'Just looking',
  }),
  herdSize: Object.freeze({ under_25: 'Under 25', '25_100': '25–100', '101_500': '101–500', over_500: 'Over 500' }),
});

/** Brief §6: the clearly fake example data the self-test sends. */
export const EXAMPLE = Object.freeze({
  alertId: '00000000-0000-4000-8000-000000000000',
  profile: Object.freeze({
    full_name: 'Alex Example', country: 'US', region: 'NC', how_heard: 'friend', how_heard_other: null,
    intended_use: 'own_farm', herd_size_band: '25_100', profile_completed_at: '2026-12-14T22:09:30Z',
  }),
  user: Object.freeze({ email: 'alex@example.com', created_at: '2026-12-14T22:02:11Z' }),
});

// ---------------------------------------------------------------- cleaning and formatting

/** Control characters and line breaks become one space; whitespace runs collapse; trimmed; capped. Empty is null. */
export function cleanField(value, max) {
  if (value === null || value === undefined) return null;
  // eslint-disable-next-line no-control-regex -- the point is to remove control characters
  const one = String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!one) return null;
  const chars = Array.from(one);
  return chars.length > max ? chars.slice(0, max).join('').trim() : one;
}

const STATE_NAMES = new Map(US_STATES.map((s) => [s.code, s.name]));

/** English country name for an ISO code; the code itself when the runtime has no region names. */
export function countryName(code) {
  if (typeof code !== 'string' || !/^[A-Z]{2}$/.test(code)) return null;
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'region' }).of(code);
    return name || code;
  } catch {
    return code;
  }
}

const ET_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', hour12: true,
});

/** "Mon, Dec 14, 2026, 5:02 PM ET" (America/New_York, either side of daylight time); null when unreadable. */
export function formatEt(value) {
  if (value === null || value === undefined || value === '') return null;
  const ms = Date.parse(String(value));
  if (!Number.isFinite(ms)) return null;
  const p = Object.fromEntries(ET_FORMAT.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return p.weekday + ', ' + p.month + ' ' + p.day + ', ' + p.year + ', ' + p.hour + ':' + p.minute + ' ' + String(p.dayPeriod).toUpperCase() + ' ET';
}

/** ISO instant to the second, UTC: "2026-12-14T22:02:11Z". */
function isoSeconds(value) {
  const ms = Date.parse(String(value ?? ''));
  return Number.isFinite(ms) ? new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z') : null;
}

/** The facts both channels carry (brief §6, §7). Nothing more: no phone, no website, no user id. */
export function buildFacts(profile = {}, user = {}) {
  const p = profile || {};
  const countryCode = typeof p.country === 'string' && /^[A-Z]{2}$/.test(p.country) ? p.country : null;
  const state = countryCode === 'US' && typeof p.region === 'string' ? STATE_NAMES.get(p.region) ?? null : null;
  const howFound = LABELS.howHeard[p.how_heard] ?? null;
  const herd = LABELS.herdSize[p.herd_size_band];
  return {
    name: cleanField(p.full_name, NAME_MAX),
    email: cleanField(user?.email, 320),
    country: countryName(countryCode),
    country_code: countryCode,
    state,
    how_found: howFound,
    how_found_other: p.how_heard === 'other' ? cleanField(p.how_heard_other, OTHER_MAX) : null,
    intended_use: LABELS.intendedUse[p.intended_use] ?? null,
    herd_size: herd ? herd + ' head' : null,
    signed_up_at: isoSeconds(user?.created_at),
    signed_up_at_et: formatEt(user?.created_at),
    questions_finished_at_et: formatEt(p.profile_completed_at),
  };
}

/** Brief §6. Plain text only; every value is already one cleaned line. */
export function buildEmail(facts, { test = false } = {}) {
  const subjectName = facts.name ? Array.from(facts.name).slice(0, SUBJECT_NAME_MAX).join('').trim() : NOT_GIVEN;
  const g = (v) => v || NOT_GIVEN;
  let country = g(facts.country);
  if (facts.country && facts.state) country += ' (' + facts.state + ')';
  let howFound = g(facts.how_found);
  if (facts.how_found === LABELS.howHeard.other) howFound = 'Other: ' + g(facts.how_found_other);
  const lines = [
    ...(test ? ['This is a test of the signup alert. No one signed up.', ''] : []),
    'A new person just finished signing up for Get The Hay Out.',
    '',
    'Name: ' + g(facts.name),
    'Email: ' + g(facts.email),
    'Country: ' + country,
    'How they found GTHO: ' + howFound,
    'What they will use it for: ' + g(facts.intended_use),
    'Herd size: ' + g(facts.herd_size),
    'Signed up: ' + g(facts.signed_up_at_et),
    'Finished the questions: ' + g(facts.questions_finished_at_et),
    '',
    'This message was sent automatically from ' + ALERT_FROM.email + '. Replies are not read.',
  ];
  return { subject: (test ? '[TEST] ' : '') + 'New GTHO signup: ' + subjectName, text: lines.join('\n') + '\n' };
}

/** Brief §7: the Orchestrator payload, fields in the brief's order; missing values are null. */
export function buildPayload(facts, { alertId, test = false }) {
  return {
    event: 'gtho.signup',
    version: 1,
    test: !!test,
    alert_id: alertId ?? null,
    name: facts.name ?? null,
    email: facts.email ?? null,
    country: facts.country ?? null,
    country_code: facts.country_code ?? null,
    state: facts.state ?? null,
    how_found: facts.how_found ?? null,
    how_found_other: facts.how_found_other ?? null,
    intended_use: facts.intended_use ?? null,
    herd_size: facts.herd_size ?? null,
    signed_up_at: facts.signed_up_at ?? null,
    signed_up_at_et: facts.signed_up_at_et ?? null,
    questions_finished_at_et: facts.questions_finished_at_et ?? null,
  };
}

// ---------------------------------------------------------------- signing and sending

/** Lowercase hex HMAC-SHA256 of the given bytes (Web Crypto: Deno and Node alike). */
export async function hmacSha256Hex(secret, bytes) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes));
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** "sha256=<hex>", the GitHub-style X-Hub-Signature-256 value. */
export async function hubSignature(secret, bytes) {
  return 'sha256=' + (await hmacSha256Hex(secret, bytes));
}

/** A short, safe error for the table: status code plus (Brevo only) its own message, cleaned and capped. */
function shortError(text) {
  return cleanField(text, ERROR_MAX) ?? 'failed';
}

const retryable = (status) => status === 429 || status >= 500;

/**
 * One HTTP attempt with a timeout, then at most one retry after RETRY_DELAY_MS, only on a network error,
 * a timeout, 429 or 5xx. Resolves { ok, status, error, body }; never rejects.
 */
async function sendWithRetry({ fetch: fetchFn, url, init, timeoutMs, retryDelayMs, sleep, readBody = false }) {
  let last = { ok: false, status: 0, error: 'not sent' };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await sleep(retryDelayMs);
    const ctrl = new AbortController();
    let timer;
    try {
      const res = await Promise.race([
        fetchFn(url, { ...init, signal: ctrl.signal }),
        new Promise((_, reject) => { timer = setTimeout(() => { ctrl.abort(); reject(new Error('timeout')); }, timeoutMs); }),
      ]);
      const status = Number(res?.status) || 0;
      let body = null;
      if (readBody && !(status >= 200 && status < 300)) {
        try { body = await res.json(); } catch { body = null; }
      }
      if (status >= 200 && status < 300) return { ok: true, status };
      last = { ok: false, status, body };
      if (!retryable(status)) return last;
    } catch (err) {
      last = { ok: false, status: 0, error: err?.message === 'timeout' ? 'timeout' : 'network error' };
    } finally {
      clearTimeout(timer);
    }
  }
  return last;
}

/** Brevo transactional email: sender, Tim only, plain text. */
export async function sendEmail({ apiKey, email, fetch: fetchFn, timeoutMs, retryDelayMs, sleep }) {
  const r = await sendWithRetry({
    fetch: fetchFn,
    url: BREVO_URL,
    init: {
      method: 'POST',
      headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { ...ALERT_FROM }, to: [{ email: ALERT_TO }], subject: email.subject, textContent: email.text }),
    },
    timeoutMs, retryDelayMs, sleep, readBody: true,
  });
  if (r.ok) return { ok: true };
  if (r.status) {
    const msg = typeof r.body?.message === 'string' ? r.body.message : '';
    return { ok: false, error: shortError('Brevo HTTP ' + r.status + (msg ? ': ' + msg : '')) };
  }
  return { ok: false, error: 'Brevo ' + r.error };
}

/**
 * The one webhook sender (brief §7). The payload is serialised once; those exact UTF-8 bytes are signed and
 * sent. mode 'bearer' is the documented fallback only (Authorization: Bearer <secret>); it is off by default.
 */
export async function sendWebhook({ url, secret, payload, fetch: fetchFn, timeoutMs, retryDelayMs, sleep, mode = 'hmac' }) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  if (bytes.byteLength > MAX_PAYLOAD_BYTES) return { ok: false, error: 'payload too large' };
  const headers = { 'Content-Type': 'application/json', 'X-GTHO-Event': 'signup' };
  if (payload.alert_id) headers['Idempotency-Key'] = String(payload.alert_id);
  if (mode === 'bearer') headers.Authorization = 'Bearer ' + secret;
  else headers['X-Hub-Signature-256'] = await hubSignature(secret, bytes);
  const r = await sendWithRetry({ fetch: fetchFn, url, init: { method: 'POST', headers, body: bytes }, timeoutMs, retryDelayMs, sleep });
  if (r.ok) return { ok: true };
  return { ok: false, error: r.status ? 'Webhook HTTP ' + r.status : 'Webhook ' + r.error };
}

// ---------------------------------------------------------------- the handler

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const present = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * @param {object} deps
 * @param {Record<string, string|undefined>} deps.env BREVO_API_KEY, ORCH_SIGNUP_WEBHOOK_URL, ORCH_SIGNUP_WEBHOOK_SECRET
 * @param {object} deps.db { verifySecret, getAlert, updateAlert, getProfile, getUser, countSentSince }
 * @param {Function} deps.fetch outbound fetch (Brevo and the webhook)
 * @param {Function} [deps.now] clock in ms
 * @param {Function} [deps.log] receives one object per request; never PII, keys, headers or URLs
 */
export function createSignupAlertHandler({
  env = {}, db, fetch: fetchFn, now = () => Date.now(), log = () => {},
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), timeoutMs = TIMEOUT_MS, retryDelayMs = RETRY_DELAY_MS,
  webhookMode = 'hmac',
}) {
  const send = { fetch: fetchFn, timeoutMs, retryDelayMs, sleep };
  const emailConfigured = present(env.BREVO_API_KEY);
  const orchConfigured = present(env.ORCH_SIGNUP_WEBHOOK_URL) && present(env.ORCH_SIGNUP_WEBHOOK_SECRET);

  async function deliver({ facts, alertId, test, email: wantEmail, orch: wantOrch }) {
    const emailP = !wantEmail ? null
      : emailConfigured ? sendEmail({ ...send, apiKey: env.BREVO_API_KEY, email: buildEmail(facts, { test }) }) : Promise.resolve({ notConfigured: true });
    const orchP = !wantOrch ? null
      : orchConfigured
        ? sendWebhook({ ...send, url: env.ORCH_SIGNUP_WEBHOOK_URL, secret: env.ORCH_SIGNUP_WEBHOOK_SECRET, payload: buildPayload(facts, { alertId, test }), mode: webhookMode })
        : Promise.resolve({ notConfigured: true });
    const settle = (p) => (p ? p.catch(() => ({ ok: false, error: 'send failed' })) : Promise.resolve(null));
    return Promise.all([settle(emailP), settle(orchP)]);
  }
  const statusOf = (r) => (r === null ? null : r.notConfigured ? 'not_configured' : r.ok ? 'sent' : 'failed');

  return async function handle(req) {
    const started = now();
    if (req.method !== 'POST') return json(405, { error: 'method-not-allowed' });
    const secret = req.headers.get(SECRET_HEADER);
    if (!present(secret)) return json(401, { error: 'unauthorized' });
    let verified;
    try { verified = (await db.verifySecret(secret)) === true; } catch { verified = false; }
    if (!verified) return json(401, { error: 'unauthorized' });

    let body;
    try {
      const raw = await req.text();
      if (new TextEncoder().encode(raw).byteLength > MAX_REQUEST_BYTES) return json(413, { error: 'too-large' });
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: 'bad-request' });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'bad-request' });

    // Self-test: example data only, no database access, no alert row.
    if (body.test === true) {
      const [e, o] = await deliver({ facts: buildFacts(EXAMPLE.profile, EXAMPLE.user), alertId: EXAMPLE.alertId, test: true, email: true, orch: true });
      const out = { email: statusOf(e), orchestrator: statusOf(o) };
      log({ type: 'signup-alert', test: true, ...out, ms: now() - started });
      return json(200, out);
    }

    const alertId = body.alert_id;
    const userId = body.user_id;
    if (!UUID_RE.test(String(alertId ?? '')) || !UUID_RE.test(String(userId ?? ''))) return json(400, { error: 'bad-request' });

    let row;
    try { row = await db.getAlert(alertId, userId); } catch { log({ type: 'signup-alert', alert_id: alertId, error: 'lookup failed' }); return json(503, { error: 'unavailable' }); }
    if (!row) return json(404, { error: 'not-found' });
    const attempts = (Number(row.attempts) || 0) + 1;
    const patch = { attempts, last_attempt_at: new Date(now()).toISOString() };

    // A channel is sent only from 'pending'; sent and skipped are final (a replay sends nothing), and
    // failed / not_configured / suppressed go back to pending only through signup_alert_requeue.
    let wantEmail = row.email_status === 'pending';
    let wantOrch = row.orch_status === 'pending';
    const suppressed = [];
    try {
      const since = new Date(now() - 3600 * 1000).toISOString();
      if (wantEmail && emailConfigured && (await db.countSentSince('email', since)) >= HOURLY_CAP) { wantEmail = false; patch.email_status = 'suppressed'; suppressed.push('email'); }
      if (wantOrch && orchConfigured && (await db.countSentSince('orch', since)) >= HOURLY_CAP) { wantOrch = false; patch.orch_status = 'suppressed'; suppressed.push('orchestrator'); }
    } catch {
      // The cap is a safety net; when it cannot be read, fail closed for this alert (record, do not send).
      if (wantEmail) { wantEmail = false; patch.email_status = 'failed'; patch.email_error = 'rate check failed'; }
      if (wantOrch) { wantOrch = false; patch.orch_status = 'failed'; patch.orch_error = 'rate check failed'; }
    }

    let facts = null;
    if (wantEmail || wantOrch) {
      try {
        const [profile, user] = await Promise.all([db.getProfile(userId), db.getUser(userId)]);
        facts = buildFacts(profile ?? {}, user ?? {});
      } catch {
        if (wantEmail) { wantEmail = false; patch.email_status = 'failed'; patch.email_error = 'profile read failed'; }
        if (wantOrch) { wantOrch = false; patch.orch_status = 'failed'; patch.orch_error = 'profile read failed'; }
      }
    }

    const [e, o] = facts ? await deliver({ facts, alertId, test: false, email: wantEmail, orch: wantOrch }) : [null, null];
    const at = new Date(now()).toISOString();
    const record = (r, statusKey, sentKey, errKey) => {
      if (r === null) return;
      if (r.notConfigured) patch[statusKey] = 'not_configured';
      else if (r.ok) { patch[statusKey] = 'sent'; patch[sentKey] = at; patch[errKey] = null; }
      else { patch[statusKey] = 'failed'; patch[errKey] = shortError(r.error); }
    };
    record(e, 'email_status', 'email_sent_at', 'email_error');
    record(o, 'orch_status', 'orch_sent_at', 'orch_error');
    let writeFailed = false;
    try { await db.updateAlert(alertId, patch); } catch { writeFailed = true; }

    const out = { email: patch.email_status ?? row.email_status, orchestrator: patch.orch_status ?? row.orch_status };
    log({ type: 'signup-alert', alert_id: alertId, ...out, attempts, ms: now() - started, ...(suppressed.length ? { suppressed } : {}), ...(writeFailed ? { record: 'write failed' } : {}) });
    return json(200, out);
  };
}

// ---------------------------------------------------------------- the service-role database adapter

/**
 * PostgREST and the Auth admin API as the service role. Errors carry the HTTP status only, never a body,
 * URL or key.
 */
export function createServiceDb({ supabaseUrl, serviceKey, fetch: fetchFn }) {
  const base = String(supabaseUrl).replace(/\/$/, '');
  const headers = { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'content-type': 'application/json', accept: 'application/json' };
  const call = async (path, init = {}) => {
    const res = await fetchFn(base + path, { ...init, headers: { ...headers, ...(init.headers || {}) } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res;
  };
  const enc = encodeURIComponent;
  return {
    async verifySecret(secret) {
      const res = await call('/rest/v1/rpc/signup_alert_verify_secret', { method: 'POST', body: JSON.stringify({ p_secret: secret }) });
      return (await res.json()) === true;
    },
    async getAlert(alertId, userId) {
      const res = await call('/rest/v1/signup_alerts?select=id,user_id,attempts,email_status,orch_status&id=eq.' + enc(alertId) + '&user_id=eq.' + enc(userId) + '&limit=1');
      const rows = await res.json();
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    },
    async updateAlert(alertId, patch) {
      await call('/rest/v1/signup_alerts?id=eq.' + enc(alertId), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch) });
    },
    async getProfile(userId) {
      const res = await call('/rest/v1/user_profiles?select=full_name,country,region,how_heard,how_heard_other,intended_use,herd_size_band,profile_completed_at&user_id=eq.' + enc(userId) + '&limit=1');
      const rows = await res.json();
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    },
    async getUser(userId) {
      const res = await call('/auth/v1/admin/users/' + enc(userId));
      const u = await res.json();
      return { email: u?.email ?? null, created_at: u?.created_at ?? null };
    },
    async countSentSince(channel, sinceIso) {
      const col = channel === 'email' ? 'email_sent_at' : 'orch_sent_at';
      const res = await call('/rest/v1/signup_alerts?select=id&' + col + '=gte.' + enc(sinceIso), { method: 'HEAD', headers: { Prefer: 'count=exact', Range: '0-0' } });
      const total = /\/(\d+)$/.exec(res.headers.get('content-range') ?? '');
      if (!total) throw new Error('no count');
      return Number(total[1]);
    },
  };
}
