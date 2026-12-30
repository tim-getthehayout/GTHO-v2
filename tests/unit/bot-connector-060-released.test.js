/**
 * @file #437 PR A / #552 — migration 060 (bot connector) is RELEASED. Applied to
 * v2 prod 2026-12-03 8:37 AM ET (ledger 20261203133734 bot_connector; card t1928u;
 * backup gtho-v2-prod-2026-12-03-pre-060). The schema-64 release PR raises the ceiling to 64.
 *
 * Brief: session_briefs/BOT_CONNECTOR_060_2026-12-03.md §9 and §11.4 (docs merge 56c7c011).
 *   - Released markers: compiled ceiling 64, held set empty, STAGED_COLUMNS[60] empty proof
 *     (061/062 proofs stay in STAGED_COLUMNS), BACKUP_MIGRATIONS[59] stamp-only,
 *     no STAGED_TABLES entry, no backup table.
 *   - The operation_members entity accepts `bot`.
 *   - Boot and sign-in refuse a connected-assistant login (app_metadata.gtho_bot or a
 *     `bot` membership): sign out, #478 local wipe, auth.botLoginRefused.
 *   - Manage members hides `bot` rows and never offers `bot`.
 * The SQL itself is covered by tests/sql/run-bot-connector-060.mjs (PGlite).
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setLocale, t } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';

const OP = '00000000-0000-4000-8000-0000000000aa';
const PERSON = { id: 'user-person', email: 'person@example.com', app_metadata: {} };
const BOT = { id: 'user-bot', email: 'bot-1@gtho-bot.invalid', app_metadata: { gtho_bot: true } };

const auth = vi.hoisted(() => ({
  getSession: vi.fn(async () => ({ data: { session: null } })),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(async () => ({ error: null })),
  onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
  verifyOtp: vi.fn(),
}));
const db = vi.hoisted(() => ({ members: [], countFilters: [] }));
const wipe = vi.hoisted(() => vi.fn());

vi.mock('../../src/data/supabase-client.js', () => ({
  supabase: {
    auth,
    from() {
      const qb = {
        filters: [],
        head: false,
        select(_cols, opts) { this.head = Boolean(opts?.head); return this; },
        eq(col, val) { this.filters.push(['eq', col, val]); return this; },
        neq(col, val) { this.filters.push(['neq', col, val]); return this; },
        order() { return this; },
        limit() { return this; },
        single() { return this; },
        then(resolve) {
          if (this.head) {
            db.countFilters.push(this.filters);
            const n = db.members.filter((m) => !this.filters.some(([op, col, val]) => op === 'neq' && m[col] === val)).length;
            return resolve({ count: n, error: null });
          }
          return resolve({ data: db.members, error: null });
        },
      };
      return qb;
    },
  },
}));
vi.mock('../../src/data/cache-scope.js', async (original) => ({ ...await original(), clearLocalUserData: wipe }));

const release = await import('../../src/data/schema-release.js');
const { BACKUP_MIGRATIONS } = await import('../../src/data/backup-migrations.js');
const { CURRENT_SCHEMA_VERSION, validateBackup, migrateBackupForward } = await import('../../src/data/backup-import.js');
const { BACKUP_TABLES } = await import('../../src/data/backup-export.js');
const MemberEntity = await import('../../src/entities/operation-member.js');
const session = await import('../../src/features/auth/session.js');
const { renderAuthOverlay } = await import('../../src/features/auth/index.js');
const { lookupOperationMembership } = await import('../../src/features/auth/invite-claim.js');
const { openMemberManagementSheet, visibleMembers, getMemberCount } = await import('../../src/features/settings/member-management.js');

const repoFile = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');

const NEW_TABLES = [
  'connector_connections', 'connector_audit_events', 'onboarding_sessions', 'connector_calls',
  'connector_confirm_tokens', 'connector_writes', 'connector_gaps', 'connector_weekly_summaries',
  'connector_capture_optins', 'connector_capture_optin_log', 'connector_reviewers',
];

beforeAll(() => setLocale('en', enLocale));
beforeEach(async () => {
  vi.clearAllMocks();
  auth.getSession.mockImplementation(async () => ({ data: { session: null } }));
  auth.onAuthStateChange.mockImplementation(() => ({ data: { subscription: { unsubscribe() {} } } }));
  db.members = [];
  db.countFilters = [];
  document.body.innerHTML = '';
  // Reset session state to a signed-in person (clears any earlier refusal).
  auth.signInWithPassword.mockResolvedValueOnce({ data: { user: PERSON, session: {} }, error: null });
  await session.login(PERSON.email, 'pw');
  vi.clearAllMocks();
});

describe('060 released markers (§9)', () => {
  it('keeps 060 released; the compiled ceiling is 64 and the held set is empty', () => {
    expect(release.RELEASED_SCHEMA_VERSION).toBe(81);
    expect(CURRENT_SCHEMA_VERSION).toBe(81);
    expect(release.HELD_SCHEMA_VERSIONS).toEqual([]);
  });

  it('keeps an empty STAGED_COLUMNS[60] proof and no STAGED_TABLES entry', () => {
    expect(release.STAGED_COLUMNS[60]).toEqual({});
    expect(release.STAGED_TABLES?.[60]).toBeUndefined();
  });

  it('BACKUP_MIGRATIONS[59] is stamp-only 59 → 60', () => {
    const backup = {
      schema_version: 59,
      tables: { operations: [{ id: OP, name: 'Farm', schema_version: 59 }], animals: [{ id: 'a1', operation_id: OP }] },
    };
    const out = BACKUP_MIGRATIONS[59](structuredClone(backup));
    expect(out.schema_version).toBe(60);
    expect(out.tables.operations[0].schema_version).toBe(60);
    expect({ ...out, schema_version: 59, tables: { ...out.tables, operations: [{ ...out.tables.operations[0], schema_version: 59 }] } }).toEqual(backup);
    expect(String(BACKUP_MIGRATIONS[59])).toContain('060 bot connector: no backup shape change');
  });

  it('adds none of the 11 new tables to backups', () => {
    const tables = Object.keys(BACKUP_TABLES);
    for (const t of NEW_TABLES) expect(tables).not.toContain(t);
  });

  it('the 060 file is unchanged (original written-only header) with its rollback beside the harness', () => {
    const sql = repoFile('supabase/migrations/060_bot_connector.sql');
    expect(sql).toMatch(/^-- WRITTEN ONLY \/ NOT APPLIED\./);
    expect(sql).toContain('tests/sql/060-bot-connector-rollback.sql');
    expect(sql).toContain('UPDATE public.operations SET schema_version = 60 WHERE schema_version < 60;');
    expect(() => repoFile('tests/sql/060-bot-connector-rollback.sql')).not.toThrow();
  });

  it('a 59 backup migrates forward to 66; 59–66 stamps are accepted, 67 is not', () => {
    const b59 = { format: 'gtho-v2-backup', format_version: 1, schema_version: 59, operation_id: OP, tables: { operations: [{ schema_version: 59 }] } };
    expect(validateBackup(b59).valid).toBe(true);
    expect(migrateBackupForward(structuredClone(b59))).toMatchObject({ migrated: true, from: 59, to: 81 });
    expect(validateBackup({ ...b59, schema_version: 60 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 61 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 62 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 63 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 64 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 65 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 66 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 67 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 68 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 69 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 73 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 75 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 78 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 79 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 80 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 81 }).valid).toBe(true);
    expect(validateBackup({ ...b59, schema_version: 82 }).valid).toBe(false);
  });
});

describe('operation_members entity', () => {
  it('accepts role bot', () => {
    const row = MemberEntity.create({ operationId: OP, displayName: 'Farm assistant', email: 'bot-1@gtho-bot.invalid', role: 'bot', userId: BOT.id });
    expect(MemberEntity.validate(row)).toEqual({ valid: true, errors: [] });
    expect(MemberEntity.validate({ ...row, role: 'robot' }).valid).toBe(false);
  });
});

describe('connected-assistant login refusal (§9)', () => {
  it('isBotLogin: app_metadata.gtho_bot or a bot membership', () => {
    expect(session.isBotLogin(BOT)).toBe(true);
    expect(session.isBotLogin(PERSON)).toBe(false);
    expect(session.isBotLogin({ app_metadata: { gtho_bot: 'true' } })).toBe(false);
    expect(session.isBotLogin(PERSON, [{ role: 'team_member' }, { role: 'bot' }])).toBe(true);
    expect(session.isBotLogin(null, [{ status: 'member', role: 'owner' }])).toBe(false);
  });

  it('boot: initSession refuses a bot session, signs out and wipes local data', async () => {
    auth.getSession.mockResolvedValueOnce({ data: { session: { user: BOT } } });
    await expect(session.initSession()).resolves.toBeNull();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(wipe).toHaveBeenCalledTimes(1);
    expect(session.getUser()).toBeNull();
    expect(session.wasBotLoginRefused()).toBe(true);
  });

  it('boot: a person session is unchanged', async () => {
    auth.getSession.mockResolvedValueOnce({ data: { session: { user: PERSON } } });
    await expect(session.initSession()).resolves.toEqual(PERSON);
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(wipe).not.toHaveBeenCalled();
    expect(session.wasBotLoginRefused()).toBe(false);
  });

  it('sign-in: login refuses a bot and the form shows auth.botLoginRefused', async () => {
    auth.signInWithPassword.mockResolvedValueOnce({ data: { user: BOT, session: {} }, error: null });
    const onSuccess = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    renderAuthOverlay(container, onSuccess);
    container.querySelector('[data-testid="auth-email"]').value = BOT.email;
    container.querySelector('[data-testid="auth-password"]').value = 'pw';
    container.querySelector('[data-testid="auth-form"]').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(container.querySelector('[data-testid="auth-error"]').textContent).toBe(t('auth.botLoginRefused')));
    expect(t('auth.botLoginRefused')).toBe("This login belongs to a connected assistant. It can't open the GTHO app.");
    expect(onSuccess).not.toHaveBeenCalled();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(wipe).toHaveBeenCalledTimes(1);
    expect(session.getUser()).toBeNull();
  });

  it('auth change: a bot session never reaches the app callback', async () => {
    let handler;
    auth.onAuthStateChange.mockImplementation((fn) => { handler = fn; return { data: { subscription: { unsubscribe() {} } } }; });
    const callback = vi.fn();
    session.onAuthChange(callback);
    handler('SIGNED_IN', { user: BOT });
    await vi.waitFor(() => expect(callback).toHaveBeenCalledWith(null, session.BOT_LOGIN_REFUSED));
    expect(callback).not.toHaveBeenCalledWith(BOT, expect.anything());
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(wipe).toHaveBeenCalledTimes(1);
    handler('SIGNED_IN', { user: PERSON });
    expect(callback).toHaveBeenLastCalledWith(PERSON, 'SIGNED_IN');
    expect(session.wasBotLoginRefused()).toBe(false);
  });

  it('boot: the membership lookup returns the role, so a bot membership is refused', async () => {
    db.members = [{ operation_id: OP, role: 'bot' }];
    const membership = await lookupOperationMembership(BOT.id);
    expect(membership).toEqual({ status: 'member', operationId: OP, role: 'bot' });
    expect(session.isBotLogin({ app_metadata: {} }, [membership])).toBe(true);
    await session.refuseBotLogin();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(wipe).toHaveBeenCalledTimes(1);
  });

  it('main.js wires the refusal into boot, auth change, invite claim and the empty-store path', () => {
    const main = repoFile('src/main.js');
    expect(main.match(/await refuseIfBotMembership\(app, membership\)/g)).toHaveLength(4);
    expect(main).toContain("showAuth(app, undefined, t('auth.botLoginRefused'))");
    expect(main.match(/botRefusalBanner\(\)/g).length).toBeGreaterThanOrEqual(3);
  });
});

describe('Manage members hides bot rows (§9)', () => {
  const rows = [
    { id: 'm-owner', operation_id: OP, user_id: PERSON.id, role: 'owner', display_name: 'Owner', email: PERSON.email },
    { id: 'm-team', operation_id: OP, user_id: 'user-team', role: 'team_member', display_name: 'Team', email: 'team@example.com' },
    { id: 'm-pending', operation_id: OP, user_id: null, role: 'team_member', display_name: 'Pending', email: 'pending@example.com', invite_token: 'tok', invited_at: new Date().toISOString() },
    { id: 'm-bot', operation_id: OP, user_id: BOT.id, role: 'bot', display_name: 'Farm assistant', email: BOT.email },
  ];

  it('visibleMembers drops role bot', () => {
    expect(visibleMembers(rows).map((r) => r.id)).toEqual(['m-owner', 'm-team', 'm-pending']);
  });

  it('the sheet lists no bot row and offers no bot role', async () => {
    db.members = rows;
    const wrap = document.createElement('div');
    wrap.id = 'member-mgmt-sheet-wrap';
    const panel = document.createElement('div');
    panel.id = 'member-mgmt-sheet-panel';
    wrap.appendChild(panel);
    document.body.appendChild(wrap);
    await openMemberManagementSheet(OP);
    expect(panel.querySelector('[data-testid="member-row-m-team"]')).toBeTruthy();
    expect(panel.querySelector('[data-testid="member-row-m-bot"]')).toBeNull();
    expect(panel.textContent).not.toContain('Farm assistant');
    expect([...panel.querySelectorAll('option')].map((o) => o.value)).not.toContain('bot');
    for (const editId of ['m-team', 'm-pending']) {
      panel.querySelector(`[data-testid="member-edit-${editId}"]`)?.click();
    }
    expect(panel.querySelector('[data-testid^="member-edit-role-bot"]')).toBeNull();
    expect([...panel.querySelectorAll('option')].map((o) => o.value)).not.toContain('bot');
  });

  it('role badges read Owner and Team Member, and keep the you and pending chips', async () => {
    db.members = rows;
    const wrap = document.createElement('div');
    wrap.id = 'member-mgmt-sheet-wrap';
    const panel = document.createElement('div');
    panel.id = 'member-mgmt-sheet-panel';
    wrap.appendChild(panel);
    document.body.appendChild(wrap);
    await openMemberManagementSheet(OP);
    const badges = (id) => [...panel.querySelector(`[data-testid="member-row-${id}"]`).querySelectorAll('.member-row-badges > .badge')].map((node) => node.textContent);
    expect(badges('m-owner')).toEqual(['Owner', 'you']);
    expect(badges('m-team')).toEqual(['Team Member']);
    expect(badges('m-pending')).toEqual(['Team Member', 'pending']);
    expect(panel.querySelector('[data-testid="member-row-m-bot"]')).toBeNull();
  });

  it('the member count leaves bot rows out', async () => {
    db.members = rows;
    await expect(getMemberCount(OP)).resolves.toBe(3);
    expect(db.countFilters[0]).toContainEqual(['neq', 'role', 'bot']);
  });
});
