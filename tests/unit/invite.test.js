/** @file Invite system tests — CP-66 + #630 visible link and true copy result. */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';

const OP = '00000000-0000-0000-0000-0000000000aa';
const SELF_USER = 'user-self';

let members = [];
let insertCalls = [];
let currentUserId = SELF_USER;
let clipboardDescriptor = null;

function resetSupabaseStub() {
  members = [];
  insertCalls = [];
  currentUserId = SELF_USER;
}

function makeSupabaseStub() {
  return {
    from(table) {
      const qb = {
        _table: table,
        _filters: [],
        _update: null,
        select() { return this; },
        eq(col, val) { this._filters.push({ op: 'eq', col, val }); return this; },
        neq(col, val) { this._filters.push({ op: 'neq', col, val }); return this; },
        order() { return this; },
        update(payload) {
          this._update = payload;
          return this;
        },
        insert(payload) {
          insertCalls.push({ table: this._table, payload });
          members.push({
            id: payload.id || `m-created-${insertCalls.length}`,
            operation_id: payload.operation_id,
            user_id: payload.user_id ?? null,
            role: payload.role,
            display_name: payload.display_name,
            email: payload.email,
            invite_token: payload.invite_token,
            invited_at: payload.invited_at,
          });
          return Promise.resolve({ error: null });
        },
        delete() { return Promise.resolve({ error: null }); },
        then(resolve) {
          if (this._update) {
            const idFilter = this._filters.find((f) => f.col === 'id');
            if (idFilter) {
              const row = members.find((m) => m.id === idFilter.val);
              if (row) Object.assign(row, this._update);
            }
            return resolve({ error: null });
          }
          return resolve({ data: members, error: null });
        },
      };
      return qb;
    },
  };
}

vi.mock('../../src/data/supabase-client.js', () => ({
  get supabase() { return makeSupabaseStub(); },
}));
vi.mock('../../src/features/auth/session.js', () => ({
  getUser: () => ({ id: currentUserId }),
}));

const { generateInviteUrl, openMemberManagementSheet } = await import('../../src/features/settings/member-management.js');

beforeAll(() => setLocale('en', enLocale));

function expectedInviteUrl(token) {
  return `${window.location.origin}${window.location.pathname}#invite=${token}`;
}

function seedAdminMembers(extra = []) {
  members = [
    { id: 'm-owner', operation_id: OP, user_id: 'user-owner', role: 'owner', display_name: 'Owner', email: 'owner@x.com' },
    { id: 'm-self', operation_id: OP, user_id: SELF_USER, role: 'admin', display_name: 'Self Admin', email: 'self@x.com' },
    {
      id: 'm-pending',
      operation_id: OP,
      user_id: null,
      role: 'team_member',
      display_name: 'Pending Person',
      email: 'pending@x.com',
      invited_at: new Date().toISOString(),
      invite_token: 'tok-1',
    },
    ...extra,
  ];
}

function ensureSheetMarkup() {
  if (document.getElementById('member-mgmt-sheet-wrap')) return;
  const wrap = document.createElement('div');
  wrap.id = 'member-mgmt-sheet-wrap';
  wrap.className = 'sheet-wrap';
  const panel = document.createElement('div');
  panel.id = 'member-mgmt-sheet-panel';
  panel.className = 'sheet-panel';
  wrap.appendChild(panel);
  document.body.appendChild(wrap);
}

async function openSheet() {
  ensureSheetMarkup();
  await openMemberManagementSheet(OP);
  return document.getElementById('member-mgmt-sheet-panel');
}

function toastText() {
  return document.querySelector('[data-testid="member-toast"]')?.textContent ?? null;
}

function roleBadgeTexts(panel, id) {
  const row = panel.querySelector(`[data-testid="member-row-${id}"]`);
  return [...row.querySelectorAll('.member-row-badges > .badge')].map((node) => node.textContent);
}

function installClipboard(writeText) {
  clipboardDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'clipboard')
    || Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: writeText == null ? undefined : { writeText },
  });
}

function restoreClipboard() {
  if (!clipboardDescriptor) {
    try { delete navigator.clipboard; } catch { /* jsdom */ }
    return;
  }
  if (clipboardDescriptor.onNavigatorProto) {
    // unused
  }
  try {
    Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  } catch {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  }
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  resetSupabaseStub();
  document.body.innerHTML = '';
  seedAdminMembers();
});

afterEach(() => {
  restoreClipboard();
  vi.restoreAllMocks();
});

describe('CP-66: invite system', () => {
  describe('generateInviteUrl', () => {
    it('returns origin + pathname + #invite={token}', () => {
      const url = generateInviteUrl('abc-def-123');
      expect(url).toBe(expectedInviteUrl('abc-def-123'));
      expect(url).toContain('#invite=abc-def-123');
    });

    it('includes the origin', () => {
      const url = generateInviteUrl('token-1');
      expect(url).toMatch(/^https?:\/\//);
    });
  });

  describe('backup migration chain', () => {
    it('has migration for 14 → 15', () => {
      expect(typeof BACKUP_MIGRATIONS[14]).toBe('function');
      const backup = { schema_version: 14, tables: {} };
      const result = BACKUP_MIGRATIONS[14](backup);
      expect(result.schema_version).toBe(15);
    });

    it('has migration for 15 → 16', () => {
      expect(typeof BACKUP_MIGRATIONS[15]).toBe('function');
      const backup = { schema_version: 15, tables: {} };
      const result = BACKUP_MIGRATIONS[15](backup);
      expect(result.schema_version).toBe(16);
    });

    it('full chain migrates 14 → 16', () => {
      let backup = { schema_version: 14, tables: {} };
      backup = BACKUP_MIGRATIONS[14](backup);
      backup = BACKUP_MIGRATIONS[15](backup);
      expect(backup.schema_version).toBe(16);
    });
  });
});

describe('#630: visible invite link and true copy result', () => {
  it('pending row shows a selectable read-only field with the full invite URL', async () => {
    const panel = await openSheet();
    const input = panel.querySelector('[data-testid="member-invite-link-m-pending"]');
    expect(input).toBeTruthy();
    expect(input.tagName).toBe('INPUT');
    expect(input.readOnly).toBe(true);
    expect(input.disabled).toBe(false);
    expect(input.value).toBe(expectedInviteUrl('tok-1'));
    input.focus();
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);
    expect(panel.querySelector('[data-testid="member-invite-link-copy-m-pending"]').textContent).toBe('Copy');
    expect(panel.querySelector('[data-testid="member-copy-link-m-pending"]')).toBeTruthy();
    expect(panel.querySelector('[data-testid="member-invite-link-hint-m-pending"]').textContent)
      .toMatch(/no email is sent/i);
  });

  it('role badges read Owner, Admin and Team Member', async () => {
    const panel = await openSheet();
    expect(roleBadgeTexts(panel, 'm-owner')).toEqual(['Owner']);
    expect(roleBadgeTexts(panel, 'm-self')).toEqual(['Admin', 'you']);
    expect(roleBadgeTexts(panel, 'm-pending')).toEqual(['Team Member', 'pending']);
  });

  it('invite form wording says no email is sent and the admin must share the link', async () => {
    const panel = await openSheet();
    panel.querySelector('[data-testid="member-invite-btn"]').click();
    const hint = panel.querySelector('[data-testid="member-invite-no-email-hint"]');
    expect(hint).toBeTruthy();
    expect(hint.textContent).toMatch(/no email is sent/i);
    expect(hint.textContent).toMatch(/share the invite link yourself/i);
  });

  it('after create, the new pending row field contains the generated URL', async () => {
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('new-token-aaa');
    installClipboard(vi.fn().mockResolvedValue(undefined));
    const panel = await openSheet();
    panel.querySelector('[data-testid="member-invite-btn"]').click();
    panel.querySelector('[data-testid="member-invite-name"]').value = 'New Person';
    panel.querySelector('[data-testid="member-invite-email"]').value = 'new@x.com';
    await panel.querySelector('[data-testid="member-invite-create"]').click();
    await flush();
    expect(insertCalls.length).toBe(1);
    const createdId = 'm-created-1';
    const input = document.querySelector(`[data-testid="member-invite-link-${createdId}"]`);
    expect(input).toBeTruthy();
    expect(input.value).toBe(expectedInviteUrl('new-token-aaa'));
    expect(toastText()).toMatch(/invite created/i);
    expect(toastText()).toMatch(/no email is sent/i);
  });

  it('copy success toasts only after writeText resolves', async () => {
    let resolveWrite;
    const writeText = vi.fn(() => new Promise((resolve) => { resolveWrite = resolve; }));
    installClipboard(writeText);
    const panel = await openSheet();
    panel.querySelector('[data-testid="member-invite-link-copy-m-pending"]').click();
    await flush();
    expect(writeText).toHaveBeenCalledWith(expectedInviteUrl('tok-1'));
    expect(toastText()).toBeNull();
    resolveWrite();
    await flush();
    expect(toastText()).toBe('Link copied.');
  });

  it('Copy link action uses the same helper and success toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    installClipboard(writeText);
    const panel = await openSheet();
    await panel.querySelector('[data-testid="member-copy-link-m-pending"]').click();
    await flush();
    expect(writeText).toHaveBeenCalledWith(expectedInviteUrl('tok-1'));
    expect(toastText()).toBe('Link copied.');
  });

  it('rejected writeText toasts the failure string and leaves the URL visible', async () => {
    installClipboard(vi.fn().mockRejectedValue(new Error('denied')));
    const panel = await openSheet();
    await panel.querySelector('[data-testid="member-invite-link-copy-m-pending"]').click();
    await flush();
    expect(toastText()).toBe("Couldn't copy, select the link above.");
    const input = panel.querySelector('[data-testid="member-invite-link-m-pending"]');
    expect(input.value).toBe(expectedInviteUrl('tok-1'));
  });

  it('missing clipboard API toasts the failure string and leaves the URL visible', async () => {
    installClipboard(null);
    const panel = await openSheet();
    await panel.querySelector('[data-testid="member-invite-link-copy-m-pending"]').click();
    await flush();
    expect(toastText()).toBe("Couldn't copy, select the link above.");
    expect(panel.querySelector('[data-testid="member-invite-link-m-pending"]').value)
      .toBe(expectedInviteUrl('tok-1'));
  });

  it('regenerate uses the same helper and shows the new URL', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('regen-token-bbb');
    const writeText = vi.fn().mockResolvedValue(undefined);
    installClipboard(writeText);
    const panel = await openSheet();
    await panel.querySelector('[data-testid="member-regen-m-pending"]').click();
    await flush();
    const input = document.querySelector('[data-testid="member-invite-link-m-pending"]');
    expect(input.value).toBe(expectedInviteUrl('regen-token-bbb'));
    expect(writeText).toHaveBeenCalledWith(expectedInviteUrl('regen-token-bbb'));
    expect(toastText()).toMatch(/new link generated and copied/i);
    expect(toastText()).toMatch(/no email is sent/i);
  });
});
