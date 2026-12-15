/**
 * @file Signup alert function (brief design-scratch/SIGNUP_ALERT_2026-12-14.md §5–§8, tests 11–23 and 12a).
 * Injected fetch, database and clock; no network. The SQL side (070 trigger, Vault, privileges) is in
 * tests/sql/run-signup-alerts-070.mjs. Zone-sensitive: runs under TZ=UTC and TZ=America/New_York.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import path from 'node:path';
import {
  createSignupAlertHandler, createServiceDb, buildFacts, buildEmail, buildPayload, hubSignature, sendWebhook, formatEt, cleanField,
  LABELS, EXAMPLE, ALERT_TO, ALERT_FROM, BREVO_URL, SECRET_HEADER, TIMEOUT_MS, RETRY_DELAY_MS, HOURLY_CAP,
} from '../../../supabase/functions/gtho-signup-alert/handler.js';
import * as entry from '../../../supabase/functions/gtho-signup-alert/index.js';
import { HOW_HEARD, INTENDED_USE, HERD_SIZE_BANDS } from '../../../src/features/profile/profile-rules.js';
import { ceilingBoundFunctions, reachableFiles, run as runCeilingCheck } from '../../../scripts/check-release-ceiling.mjs';

const ROOT = path.resolve(__dirname, '../../..');
const ENV = Object.freeze({
  BREVO_API_KEY: 'xkeysib-synthetic-brevo-key',
  ORCH_SIGNUP_WEBHOOK_URL: 'https://hooks.example.invalid/automations/webhook/synthetic',
  ORCH_SIGNUP_WEBHOOK_SECRET: 'synthetic-webhook-secret',
});
const TRIGGER_SECRET = 'synthetic-trigger-secret';
const ALERT = '11111111-2222-4333-8444-555555555555';
const USER = '66666666-7777-4888-8999-000000000000';
const PROFILE = {
  full_name: 'Jordan Rivers', country: 'US', region: 'NC', how_heard: 'friend', how_heard_other: null,
  intended_use: 'own_farm', herd_size_band: '25_100', profile_completed_at: '2026-12-14T22:09:30Z',
};
const AUTH_USER = { email: 'jordan.rivers@example.net', created_at: '2026-12-14T22:02:11.123Z' };
const NOW = Date.parse('2026-12-14T22:10:00Z');

function makeDb({ row = { id: ALERT, user_id: USER, attempts: 0, email_status: 'pending', orch_status: 'pending' }, profile = PROFILE, user = AUTH_USER, sent = { email: 0, orch: 0 } } = {}) {
  return {
    patches: [],
    verifySecret: vi.fn(async (s) => s === TRIGGER_SECRET),
    getAlert: vi.fn(async (a, u) => (row && a === row.id && u === row.user_id ? { ...row } : null)),
    updateAlert: vi.fn(async function (id, patch) { this.patches.push({ id, patch }); }),
    getProfile: vi.fn(async () => profile),
    getUser: vi.fn(async () => user),
    countSentSince: vi.fn(async (channel) => sent[channel]),
  };
}
/** fetch double: routes by URL; brevo / hook are arrays of responses (status numbers, 'network' or 'hang'), last repeats. */
function makeFetch({ brevo = [201], hook = [200] } = {}) {
  const calls = { brevo: [], hook: [] };
  const answer = (list, n) => {
    const a = list[Math.min(n, list.length - 1)];
    if (a === 'network') return Promise.reject(new TypeError('fetch failed'));
    if (a === 'hang') return new Promise(() => {});
    return Promise.resolve(new Response(a >= 400 ? JSON.stringify({ code: 'x', message: 'Brevo says no' }) : '{}', { status: a }));
  };
  const fn = vi.fn((url, init) => {
    if (url === BREVO_URL) { calls.brevo.push(init); return answer(brevo, calls.brevo.length - 1); }
    if (url === ENV.ORCH_SIGNUP_WEBHOOK_URL) { calls.hook.push(init); return answer(hook, calls.hook.length - 1); }
    throw new Error('unexpected url');
  });
  fn.calls = calls;
  return fn;
}
const req = (body, { secret = TRIGGER_SECRET, method = 'POST' } = {}) => new Request('https://fn.example.invalid/gtho-signup-alert', {
  method,
  headers: { 'content-type': 'application/json', ...(secret === null ? {} : { [SECRET_HEADER]: secret }) },
  ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
});
function setup({ env = ENV, db = makeDb(), fetch = makeFetch(), ...rest } = {}) {
  const logs = [];
  const handle = createSignupAlertHandler({ env, db, fetch, now: () => NOW, log: (e) => logs.push(e), sleep: async () => {}, ...rest });
  return { handle, db, fetch, logs };
}
const lastPatch = (db) => db.patches.at(-1)?.patch;
const decode = (bytes) => new TextDecoder().decode(bytes);

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('11. authentication', () => {
  it('a missing or wrong secret header is 401 with no detail; nothing sent, nothing read or written', async () => {
    for (const secret of [null, '', 'wrong']) {
      const { handle, db, fetch } = setup();
      const res = await handle(req({ alert_id: ALERT, user_id: USER }, { secret }));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'unauthorized' });
      expect(fetch).not.toHaveBeenCalled();
      expect(db.getAlert).not.toHaveBeenCalled();
      expect(db.updateAlert).not.toHaveBeenCalled();
    }
  });
  it('a failing secret check is a refusal, not a send', async () => {
    const db = makeDb();
    db.verifySecret = vi.fn(async () => { throw new Error('HTTP 500'); });
    const { handle, fetch } = setup({ db });
    expect((await handle(req({ alert_id: ALERT, user_id: USER }))).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('POST only, body at most 1 KB, ids must be UUIDs, unknown or mismatched alert is 404', async () => {
    expect((await setup().handle(req(null, { method: 'GET' }))).status).toBe(405);
    expect((await setup().handle(req(JSON.stringify({ alert_id: ALERT, user_id: USER, pad: 'x'.repeat(1100) })))).status).toBe(413);
    expect((await setup().handle(req('{not json'))).status).toBe(400);
    expect((await setup().handle(req({ alert_id: 'x', user_id: USER }))).status).toBe(400);
    const { handle, fetch, db } = setup();
    expect((await handle(req({ alert_id: ALERT, user_id: '66666666-7777-4888-8999-000000000001' }))).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
    expect(db.updateAlert).not.toHaveBeenCalled();
  });
});

describe('12 / 12a. happy path and the signature', () => {
  it('Brevo once (URL, api-key, sender, Tim only, plain text) and the webhook once, signed over the exact bytes sent', async () => {
    const { handle, fetch, db } = setup();
    const res = await handle(req({ alert_id: ALERT, user_id: USER }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: 'sent', orchestrator: 'sent' });
    expect(fetch.calls.brevo).toHaveLength(1);
    const b = fetch.calls.brevo[0];
    expect(b.method).toBe('POST');
    expect(b.headers['api-key']).toBe(ENV.BREVO_API_KEY);
    const mail = JSON.parse(b.body);
    expect(Object.keys(mail).sort()).toEqual(['sender', 'subject', 'textContent', 'to']);
    expect(mail.sender).toEqual({ name: 'Get The Hay Out', email: 'no-reply@getthehayout.com' });
    expect(mail.to).toEqual([{ email: 'tim@getthehayout.com' }]);
    expect(ALERT_TO).toBe('tim@getthehayout.com');
    expect(ALERT_FROM).toEqual(mail.sender);
    expect(mail).not.toHaveProperty('htmlContent');
    expect(mail).not.toHaveProperty('cc');
    expect(mail).not.toHaveProperty('bcc');
    expect(mail.subject).toBe('New GTHO signup: Jordan Rivers');
    expect(mail.textContent).toBe([
      'A new person just finished signing up for Get The Hay Out.',
      '',
      'Name: Jordan Rivers',
      'Email: jordan.rivers@example.net',
      'Country: United States (North Carolina)',
      'How they found GTHO: Friend or neighbour',
      'What they will use it for: Running my own farm',
      'Herd size: 25–100 head',
      'Signed up: Mon, Dec 14, 2026, 5:02 PM ET',
      'Finished the questions: Mon, Dec 14, 2026, 5:09 PM ET',
      '',
      'This message was sent automatically from no-reply@getthehayout.com. Replies are not read.',
      '',
    ].join('\n'));

    expect(fetch.calls.hook).toHaveLength(1);
    const h = fetch.calls.hook[0];
    expect(ArrayBuffer.isView(h.body) && h.body.constructor.name === 'Uint8Array').toBe(true);
    expect(h.headers['Content-Type']).toBe('application/json');
    expect(h.headers).not.toHaveProperty('Authorization');
    expect(h.headers['X-GTHO-Event']).toBe('signup');
    expect(h.headers['Idempotency-Key']).toBe(ALERT);
    const expected = 'sha256=' + createHmac('sha256', ENV.ORCH_SIGNUP_WEBHOOK_SECRET).update(Buffer.from(h.body)).digest('hex');
    expect(h.headers['X-Hub-Signature-256']).toBe(expected);
    expect(h.body.byteLength).toBeLessThanOrEqual(2048);
    expect(JSON.parse(decode(h.body))).toEqual({
      event: 'gtho.signup', version: 1, test: false, alert_id: ALERT, name: 'Jordan Rivers', email: 'jordan.rivers@example.net',
      country: 'United States', country_code: 'US', state: 'North Carolina', how_found: 'Friend or neighbour', how_found_other: null,
      intended_use: 'Running my own farm', herd_size: '25–100 head', signed_up_at: '2026-12-14T22:02:11Z',
      signed_up_at_et: 'Mon, Dec 14, 2026, 5:02 PM ET', questions_finished_at_et: 'Mon, Dec 14, 2026, 5:09 PM ET',
    });
    expect(Object.keys(JSON.parse(decode(h.body)))).toEqual(['event', 'version', 'test', 'alert_id', 'name', 'email', 'country', 'country_code',
      'state', 'how_found', 'how_found_other', 'intended_use', 'herd_size', 'signed_up_at', 'signed_up_at_et', 'questions_finished_at_et']);

    expect(db.updateAlert).toHaveBeenCalledTimes(1);
    expect(lastPatch(db)).toEqual({
      attempts: 1, last_attempt_at: new Date(NOW).toISOString(),
      email_status: 'sent', email_sent_at: new Date(NOW).toISOString(), email_error: null,
      orch_status: 'sent', orch_sent_at: new Date(NOW).toISOString(), orch_error: null,
    });
  });

  it('the published GitHub vector signs to sha256=757107ea…', async () => {
    const sig = await hubSignature("It's a Secret to Everybody", new TextEncoder().encode('Hello, World!'));
    expect(sig).toBe('sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17');
  });

  it('a non-ASCII §7 payload signs to the independent HMAC of its UTF-8 bytes, and those bytes are what fetch gets', async () => {
    const payload = buildPayload(buildFacts({ ...EXAMPLE.profile, full_name: 'Zoë Ørsted – Ferme “Les Prés”', country: 'FR', region: null, herd_size_band: '101_500' }, EXAMPLE.user), { alertId: EXAMPLE.alertId });
    const fetch = makeFetch();
    const r = await sendWebhook({ url: ENV.ORCH_SIGNUP_WEBHOOK_URL, secret: 'clé–secrète', payload, fetch, timeoutMs: 1000, retryDelayMs: 0, sleep: async () => {} });
    expect(r).toEqual({ ok: true });
    const sent = fetch.calls.hook[0].body;
    const utf8 = Buffer.from(JSON.stringify(payload), 'utf8');
    expect(Buffer.from(sent).equals(utf8)).toBe(true);
    expect(utf8.length).toBeGreaterThan(JSON.stringify(payload).length); // multi-byte characters really are in it
    expect(fetch.calls.hook[0].headers['X-Hub-Signature-256']).toBe('sha256=' + createHmac('sha256', Buffer.from('clé–secrète', 'utf8')).update(utf8).digest('hex'));
    expect(JSON.parse(decode(sent)).state).toBeNull();
    expect(JSON.parse(decode(sent)).herd_size).toBe('101–500 head');
  });

  it('the Bearer fallback is an off-by-default branch of the one sender', async () => {
    const fetch = makeFetch();
    await sendWebhook({ url: ENV.ORCH_SIGNUP_WEBHOOK_URL, secret: 's', payload: { alert_id: null }, fetch, timeoutMs: 1000, retryDelayMs: 0, sleep: async () => {}, mode: 'bearer' });
    expect(fetch.calls.hook[0].headers.Authorization).toBe('Bearer s');
    expect(fetch.calls.hook[0].headers).not.toHaveProperty('X-Hub-Signature-256');
  });
});

describe('13–16. failures stay per channel and never throw', () => {
  it('13. Brevo 500 twice: exactly one retry, email failed, webhook still sent, 200', async () => {
    const { handle, fetch, db } = setup({ fetch: makeFetch({ brevo: [500, 500] }) });
    const res = await handle(req({ alert_id: ALERT, user_id: USER }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: 'failed', orchestrator: 'sent' });
    expect(fetch.calls.brevo).toHaveLength(2);
    expect(fetch.calls.hook).toHaveLength(1);
    expect(lastPatch(db).email_error).toBe('Brevo HTTP 500: Brevo says no');
  });
  it('13. Brevo 400: no retry; 429 then 201: retried and sent; a network error is retried once', async () => {
    let s = setup({ fetch: makeFetch({ brevo: [400] }) });
    expect(await (await s.handle(req({ alert_id: ALERT, user_id: USER }))).json()).toEqual({ email: 'failed', orchestrator: 'sent' });
    expect(s.fetch.calls.brevo).toHaveLength(1);
    s = setup({ fetch: makeFetch({ brevo: [429, 201] }) });
    expect(await (await s.handle(req({ alert_id: ALERT, user_id: USER }))).json()).toEqual({ email: 'sent', orchestrator: 'sent' });
    expect(s.fetch.calls.brevo).toHaveLength(2);
    s = setup({ fetch: makeFetch({ brevo: ['network'] }) });
    expect(await (await s.handle(req({ alert_id: ALERT, user_id: USER }))).json()).toEqual({ email: 'failed', orchestrator: 'sent' });
    expect(s.fetch.calls.brevo).toHaveLength(2);
    expect(lastPatch(s.db).email_error).toBe('Brevo network error');
  });
  it('14. webhook 503 twice while the email succeeds: one retry, orchestrator failed, email sent; 404 is not retried', async () => {
    let s = setup({ fetch: makeFetch({ hook: [503] }) });
    expect(await (await s.handle(req({ alert_id: ALERT, user_id: USER }))).json()).toEqual({ email: 'sent', orchestrator: 'failed' });
    expect(s.fetch.calls.hook).toHaveLength(2);
    expect(s.fetch.calls.brevo).toHaveLength(1);
    expect(lastPatch(s.db).orch_error).toBe('Webhook HTTP 503');
    s = setup({ fetch: makeFetch({ hook: [404] }) });
    await s.handle(req({ alert_id: ALERT, user_id: USER }));
    expect(s.fetch.calls.hook).toHaveLength(1);
  });
  it('14. a fetch that throws synchronously is still a recorded failure, not a crash', async () => {
    const fetch = vi.fn(() => { throw new Error('boom'); });
    const { handle, db } = setup({ fetch });
    const res = await handle(req({ alert_id: ALERT, user_id: USER }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: 'failed', orchestrator: 'failed' });
    expect(lastPatch(db).email_status).toBe('failed');
  });
  it('15. a missing env value makes that channel not_configured; the other is sent', async () => {
    let s = setup({ env: { ...ENV, BREVO_API_KEY: '' } });
    expect(await (await s.handle(req({ alert_id: ALERT, user_id: USER }))).json()).toEqual({ email: 'not_configured', orchestrator: 'sent' });
    expect(s.fetch.calls.brevo).toHaveLength(0);
    s = setup({ env: { ...ENV, ORCH_SIGNUP_WEBHOOK_SECRET: undefined } });
    expect(await (await s.handle(req({ alert_id: ALERT, user_id: USER }))).json()).toEqual({ email: 'sent', orchestrator: 'not_configured' });
    expect(s.fetch.calls.hook).toHaveLength(0);
    expect(lastPatch(s.db).orch_status).toBe('not_configured');
  });
  it('16. replaying an alert whose channels are sent sends nothing (only pending channels go out)', async () => {
    const db = makeDb({ row: { id: ALERT, user_id: USER, attempts: 1, email_status: 'sent', orch_status: 'sent' } });
    const { handle, fetch } = setup({ db });
    const res = await handle(req({ alert_id: ALERT, user_id: USER }));
    expect(await res.json()).toEqual({ email: 'sent', orchestrator: 'sent' });
    expect(fetch).not.toHaveBeenCalled();
    expect(db.getProfile).not.toHaveBeenCalled();
    expect(lastPatch(db)).toEqual({ attempts: 2, last_attempt_at: new Date(NOW).toISOString() });
    const half = makeDb({ row: { id: ALERT, user_id: USER, attempts: 1, email_status: 'sent', orch_status: 'pending' } });
    const s = setup({ db: half });
    await s.handle(req({ alert_id: ALERT, user_id: USER }));
    expect(s.fetch.calls.brevo).toHaveLength(0);
    expect(s.fetch.calls.hook).toHaveLength(1);
  });
});

describe('17–18. what the person typed, labels and times', () => {
  it('17. a hostile name: one subject line ≤ 60 characters of name, body fields capped, no extra lines', () => {
    const hostile = 'Bob\r\nBcc: someone@example.com\n\u0000<script>alert(1)<\/script>\u2028' + 'A'.repeat(5000);
    const facts = buildFacts({ ...PROFILE, full_name: hostile, how_heard: 'other', how_heard_other: 'line1\nline2\t' + 'B'.repeat(5000) }, AUTH_USER);
    const mail = buildEmail(facts);
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.subject.length).toBeLessThanOrEqual('New GTHO signup: '.length + 60);
    expect(mail.subject.startsWith('New GTHO signup: Bob Bcc: someone@example.com <script>')).toBe(true);
    const lines = mail.text.split('\n');
    expect(lines).toHaveLength(buildEmail(buildFacts(PROFILE, AUTH_USER)).text.split('\n').length);
    expect(lines[2].startsWith('Name: Bob Bcc:')).toBe(true);
    expect(lines[2].length).toBeLessThanOrEqual('Name: '.length + 120);
    expect(lines[5].startsWith('How they found GTHO: Other: line1 line2 BBB')).toBe(true);
    expect(lines[5].length).toBeLessThanOrEqual('How they found GTHO: Other: '.length + 200);
    expect(facts.name).toHaveLength(120);
    expect(facts.how_found_other).toHaveLength(200);
    expect(mail.text).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u2028]/);
    const bytes = new TextEncoder().encode(JSON.stringify(buildPayload(facts, { alertId: ALERT })));
    expect(bytes.byteLength).toBeLessThanOrEqual(2048);
    expect(cleanField('   ', 10)).toBeNull();
    expect(buildEmail(buildFacts({ ...PROFILE, full_name: ' \n ' }, AUTH_USER)).subject).toBe('New GTHO signup: Not given');
  });
  it('18. labels not codes; null herd size → Not given / null; Other shows the text; non-US has no state', () => {
    const facts = buildFacts({ ...PROFILE, country: 'CA', region: 'ON', how_heard: 'other', how_heard_other: 'A podcast', intended_use: 'advising', herd_size_band: null }, AUTH_USER);
    const mail = buildEmail(facts).text;
    expect(mail).toContain('Country: Canada\n');
    expect(mail).toContain('How they found GTHO: Other: A podcast\n');
    expect(mail).toContain('What they will use it for: Advising or consulting for farms\n');
    expect(mail).toContain('Herd size: Not given\n');
    const p = buildPayload(facts, { alertId: ALERT });
    expect(p).toMatchObject({ country: 'Canada', country_code: 'CA', state: null, how_found: 'Other', how_found_other: 'A podcast', herd_size: null });
    const none = buildPayload(buildFacts({}, {}), { alertId: ALERT });
    for (const k of ['name', 'email', 'country', 'country_code', 'state', 'how_found', 'how_found_other', 'intended_use', 'herd_size', 'signed_up_at', 'signed_up_at_et', 'questions_finished_at_et']) expect(none[k]).toBeNull();
    expect(buildEmail(buildFacts({}, {})).text).toContain('Signed up: Not given\n');
    expect(buildFacts({ ...PROFILE, how_heard: 'friend', how_heard_other: 'stale' }, AUTH_USER).how_found_other).toBeNull();
  });
  it('18. ET for a winter and a summer instant, whatever the process zone', () => {
    expect(formatEt('2026-12-14T22:02:11Z')).toBe('Mon, Dec 14, 2026, 5:02 PM ET');
    expect(formatEt('2026-07-04T16:30:00Z')).toBe('Sat, Jul 4, 2026, 12:30 PM ET');
    expect(formatEt('2026-03-08T06:59:00Z')).toBe('Sun, Mar 8, 2026, 1:59 AM ET');
    expect(formatEt('2026-03-08T07:00:00Z')).toBe('Sun, Mar 8, 2026, 3:00 AM ET');
    expect(formatEt(null)).toBeNull();
    expect(formatEt('not a date')).toBeNull();
  });
  it('the copied labels agree with en.json and profile-rules (the Edge bundle loads no JSON)', () => {
    const en = JSON.parse(readFileSync(path.join(ROOT, 'src/i18n/locales/en.json'), 'utf8'));
    expect(LABELS.howHeard).toEqual(en.profile.howHeard);
    expect(LABELS.intendedUse).toEqual(en.profile.intendedUse);
    expect(LABELS.herdSize).toEqual(en.profile.herdSize);
    expect(Object.keys(LABELS.howHeard)).toEqual([...HOW_HEARD]);
    expect(Object.keys(LABELS.intendedUse)).toEqual([...INTENDED_USE]);
    expect(Object.keys(LABELS.herdSize)).toEqual([...HERD_SIZE_BANDS]);
  });
});

describe('19–22. self-test, rate cap, logs, timeouts', () => {
  it('19. the test body: [TEST] subject, test:true payload with the example data, no database access', async () => {
    const { handle, fetch, db } = setup();
    const res = await handle(req({ test: true }));
    expect(await res.json()).toEqual({ email: 'sent', orchestrator: 'sent' });
    for (const k of ['getAlert', 'updateAlert', 'getProfile', 'getUser', 'countSentSince']) expect(db[k]).not.toHaveBeenCalled();
    const mail = JSON.parse(fetch.calls.brevo[0].body);
    expect(mail.subject).toBe('[TEST] New GTHO signup: Alex Example');
    const lines = mail.textContent.split('\n');
    expect(lines[0]).toBe('This is a test of the signup alert. No one signed up.');
    expect(mail.textContent).toContain('Name: Alex Example\nEmail: alex@example.com\nCountry: United States (North Carolina)\nHow they found GTHO: Friend or neighbour\nWhat they will use it for: Running my own farm\nHerd size: 25–100 head\nSigned up: Mon, Dec 14, 2026, 5:02 PM ET\nFinished the questions: Mon, Dec 14, 2026, 5:09 PM ET\n');
    const payload = JSON.parse(decode(fetch.calls.hook[0].body));
    expect(payload).toMatchObject({ test: true, alert_id: '00000000-0000-4000-8000-000000000000', name: 'Alex Example', email: 'alex@example.com', signed_up_at: '2026-12-14T22:02:11Z' });
  });
  it('20. the 31st alert in an hour is suppressed on both channels and logged once', async () => {
    expect(HOURLY_CAP).toBe(30);
    const under = setup({ db: makeDb({ sent: { email: 29, orch: 29 } }) });
    expect(await (await under.handle(req({ alert_id: ALERT, user_id: USER }))).json()).toEqual({ email: 'sent', orchestrator: 'sent' });
    const db = makeDb({ sent: { email: 30, orch: 30 } });
    const { handle, fetch, logs } = setup({ db });
    expect(await (await handle(req({ alert_id: ALERT, user_id: USER }))).json()).toEqual({ email: 'suppressed', orchestrator: 'suppressed' });
    expect(fetch).not.toHaveBeenCalled();
    expect(lastPatch(db)).toMatchObject({ email_status: 'suppressed', orch_status: 'suppressed' });
    expect(logs).toHaveLength(1);
    expect(logs[0].suppressed).toEqual(['email', 'orchestrator']);
    const since = db.countSentSince.mock.calls[0][1];
    expect(Date.parse(since)).toBe(NOW - 3600 * 1000);
  });
  it('21. logs never carry an env value, a header value, an email address, a name or a URL', async () => {
    const spy = vi.spyOn(console, 'log');
    const spyErr = vi.spyOn(console, 'error');
    const out = [];
    for (const f of [makeFetch(), makeFetch({ brevo: [500], hook: ['network'] })]) {
      const { handle, logs } = setup({ fetch: f });
      await handle(req({ alert_id: ALERT, user_id: USER }));
      await handle(req({ test: true }));
      await handle(req({ alert_id: ALERT, user_id: USER }, { secret: 'wrong' }));
      out.push(...logs.map((l) => JSON.stringify(l)));
    }
    out.push(...spy.mock.calls.flat().map(String), ...spyErr.mock.calls.flat().map(String));
    expect(out.length).toBeGreaterThan(0);
    const text = out.join('\n');
    for (const bad of [...Object.values(ENV), TRIGGER_SECRET, AUTH_USER.email, 'alex@example.com', 'tim@getthehayout.com', 'Jordan', 'Alex Example', 'https://', 'sha256=']) {
      expect(text).not.toContain(bad);
    }
    expect(JSON.parse(out[0])).toMatchObject({ type: 'signup-alert', alert_id: ALERT, email: 'sent', orchestrator: 'sent', attempts: 1 });
  });
  it('22. a hung Brevo or webhook call is cut at 5 s, retried once after 1 s, and the request ends in about 11 s', async () => {
    expect(TIMEOUT_MS).toBe(5000);
    expect(RETRY_DELAY_MS).toBe(1000);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const realTick = () => new Promise((r) => setImmediate(r));
    const db = makeDb();
    const fetch = makeFetch({ brevo: ['hang'], hook: ['hang'] });
    const handle = createSignupAlertHandler({ env: ENV, db, fetch, now: () => NOW, log: () => {} });
    let res = null;
    const p = handle(req({ alert_id: ALERT, user_id: USER })).then((r) => { res = r; });
    // Let the webhook finish signing (Web Crypto resolves on the real event loop) before the fake clock moves.
    for (let i = 0; i < 5000 && fetch.calls.hook.length === 0; i += 1) await realTick();
    expect(fetch.calls.hook).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4999);
    expect(fetch.calls.brevo).toHaveLength(1);
    expect(res).toBeNull();
    await vi.advanceTimersByTimeAsync(1001 + 1);
    expect(fetch.calls.brevo).toHaveLength(2);
    let advanced = 6002;
    while (res === null && advanced < 13000) { await realTick(); await vi.advanceTimersByTimeAsync(250); advanced += 250; }
    await p;
    expect(advanced).toBeGreaterThanOrEqual(11000);
    expect(advanced).toBeLessThan(12000);
    expect(fetch.calls.hook).toHaveLength(2);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: 'failed', orchestrator: 'failed' });
    expect(lastPatch(db)).toMatchObject({ email_error: 'Brevo timeout', orch_error: 'Webhook timeout' });
    expect(fetch.calls.brevo[0].signal.aborted).toBe(true);
  });
});

describe('23. deployment shape', () => {
  it('config.toml turns verify_jwt off for this function only; the entry exports the handler', () => {
    const config = readFileSync(path.join(ROOT, 'supabase/config.toml'), 'utf8');
    expect(config).toContain("[functions.gtho-signup-alert]\nentrypoint = './functions/gtho-signup-alert/index.js'\nverify_jwt = false");
    expect(entry.createSignupAlertHandler).toBe(createSignupAlertHandler);
    expect(entry.createServiceDb).toBe(createServiceDb);
  });
  it('check-release-ceiling reports no compiled ceiling for gtho-signup-alert', async () => {
    expect(reachableFiles(path.join(ROOT, 'supabase/functions/gtho-signup-alert/index.js'), ROOT)).not.toContain('src/data/schema-release.js');
    expect(ceilingBoundFunctions(ROOT)).not.toContain('gtho-signup-alert');
    const out = [];
    const code = await runCeilingCheck(['--function', 'gtho-signup-alert'], { out: (l) => out.push(l), err: (l) => out.push(l), root: ROOT });
    expect(code).toBe(0);
    expect(out.join('\n')).toMatch(/does not compile in the schema ceiling/);
  });
  it('nothing under src/ reads signup_alerts', () => {
    const hits = [];
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        const p = path.join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(m?js|json|html)$/.test(name) && /['"`]signup_alerts\b|\/signup_alerts\b|rpc\/signup_alert_/.test(readFileSync(p, 'utf8'))) hits.push(p);
      }
    };
    walk(path.join(ROOT, 'src'));
    expect(hits).toEqual([]);
  });
});

describe('the service-role adapter', () => {
  it('calls the RPC, the row, the profile, the auth admin user and a HEAD count; errors carry the status only', async () => {
    const seen = [];
    const fetch = vi.fn(async (url, init) => {
      seen.push([init.method ?? 'GET', url.replace('https://proj.example.invalid', '')]);
      if (url.includes('/rpc/')) return new Response('true', { status: 200 });
      if (init.method === 'HEAD') return new Response(null, { status: 206, headers: { 'content-range': '0-0/7' } });
      if (url.includes('/auth/v1/admin/users/')) return new Response(JSON.stringify({ email: 'e@example.net', created_at: 'c', phone: 'p' }), { status: 200 });
      if (init.method === 'PATCH') return new Response(null, { status: 204 });
      return new Response(JSON.stringify([{ id: ALERT }]), { status: 200 });
    });
    const db = createServiceDb({ supabaseUrl: 'https://proj.example.invalid/', serviceKey: 'svc', fetch });
    expect(await db.verifySecret('s')).toBe(true);
    expect(await db.getAlert(ALERT, USER)).toEqual({ id: ALERT });
    expect(await db.getUser(USER)).toEqual({ email: 'e@example.net', created_at: 'c' });
    expect(await db.countSentSince('email', '2026-12-14T21:10:00.000Z')).toBe(7);
    await db.updateAlert(ALERT, { attempts: 1 });
    expect(seen).toEqual([
      ['POST', '/rest/v1/rpc/signup_alert_verify_secret'],
      ['GET', '/rest/v1/signup_alerts?select=id,user_id,attempts,email_status,orch_status&id=eq.' + ALERT + '&user_id=eq.' + USER + '&limit=1'],
      ['GET', '/auth/v1/admin/users/' + USER],
      ['HEAD', '/rest/v1/signup_alerts?select=id&email_sent_at=gte.2026-12-14T21%3A10%3A00.000Z'],
      ['PATCH', '/rest/v1/signup_alerts?id=eq.' + ALERT],
    ]);
    const bad = createServiceDb({ supabaseUrl: 'https://proj.example.invalid', serviceKey: 'svc', fetch: async () => new Response('secret body', { status: 500 }) });
    await expect(bad.getProfile(USER)).rejects.toThrow(/^HTTP 500$/);
  });
});

describe('release review: a read that throws fails closed (channels failed, nothing sent)', () => {
  it('(a) the cap count query throws: both pending channels are marked failed, no send, no profile read', async () => {
    const db = makeDb();
    db.countSentSince = vi.fn(async () => { throw new Error('HTTP 500'); });
    const { handle, fetch } = setup({ db });
    const res = await handle(req({ alert_id: ALERT, user_id: USER }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: 'failed', orchestrator: 'failed' });
    expect(lastPatch(db)).toMatchObject({ email_status: 'failed', email_error: 'rate check failed', orch_status: 'failed', orch_error: 'rate check failed' });
    expect(fetch).not.toHaveBeenCalled();
    expect(db.getProfile).not.toHaveBeenCalled();
    expect(db.getUser).not.toHaveBeenCalled();
  });

  it('(a) the cap count query throws with only the webhook pending: only that channel is marked failed', async () => {
    const db = makeDb({ row: { id: ALERT, user_id: USER, attempts: 1, email_status: 'sent', orch_status: 'pending' } });
    db.countSentSince = vi.fn(async () => { throw new Error('HTTP 500'); });
    const { handle, fetch } = setup({ db });
    expect(await (await handle(req({ alert_id: ALERT, user_id: USER }))).json()).toEqual({ email: 'sent', orchestrator: 'failed' });
    expect(lastPatch(db)).toMatchObject({ orch_status: 'failed', orch_error: 'rate check failed' });
    expect(lastPatch(db)).not.toHaveProperty('email_status');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['profile', 'user'])('(b) the %s read throws: both pending channels are marked failed, no send', async (which) => {
    const db = makeDb();
    if (which === 'profile') db.getProfile = vi.fn(async () => { throw new Error('HTTP 503'); });
    else db.getUser = vi.fn(async () => { throw new Error('HTTP 503'); });
    const { handle, fetch } = setup({ db });
    const res = await handle(req({ alert_id: ALERT, user_id: USER }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: 'failed', orchestrator: 'failed' });
    expect(lastPatch(db)).toMatchObject({ email_status: 'failed', email_error: 'profile read failed', orch_status: 'failed', orch_error: 'profile read failed' });
    expect(fetch).not.toHaveBeenCalled();
    expect(fetch.calls.brevo).toHaveLength(0);
    expect(fetch.calls.hook).toHaveLength(0);
  });
});
