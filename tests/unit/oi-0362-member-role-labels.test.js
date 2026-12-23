/** @file OI-0362 — Member Management role badges use plain labels. */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';

const OP = '00000000-0000-0000-0000-0000000000aa';
const SELF_USER = 'user-owner';

let members = [];

function makeSupabaseStub() {
  return {
    from() {
      const qb = {
        select() { return this; },
        eq() { return this; },
        neq() { return this; },
        order() { return this; },
        then(resolve) {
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
  getUser: () => ({ id: SELF_USER }),
}));

const { openMemberManagementSheet } = await import('../../src/features/settings/member-management.js');

beforeAll(() => setLocale('en', enLocale));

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

function badgeNodes(panel, id) {
  const row = panel.querySelector(`[data-testid="member-row-${id}"]`);
  return [...row.querySelectorAll('.member-row-badges > .badge')];
}

beforeEach(() => {
  document.body.innerHTML = '';
  members = [
    {
      id: 'm-owner',
      operation_id: OP,
      user_id: SELF_USER,
      role: 'owner',
      display_name: 'Owner',
      email: 'owner@example.com',
      is_dev: true,
    },
    {
      id: 'm-admin',
      operation_id: OP,
      user_id: 'user-admin',
      role: 'admin',
      display_name: 'Admin Person',
      email: 'member@example.com',
    },
    {
      id: 'm-team',
      operation_id: OP,
      user_id: 'user-team',
      role: 'team_member',
      display_name: 'Team Person',
      email: 'member@example.com',
    },
    {
      id: 'm-pending',
      operation_id: OP,
      user_id: null,
      role: 'team_member',
      display_name: 'Pending Person',
      email: 'pending@example.com',
      invited_at: new Date().toISOString(),
      invite_token: 'tok-pending',
      is_dev: true,
    },
    {
      id: 'm-unknown',
      operation_id: OP,
      user_id: 'user-unknown',
      role: 'custom_role',
      display_name: 'Custom Person',
      email: 'owner@example.com',
    },
  ];
});

describe('OI-0362 role badges', () => {
  it('maps owner, admin, team_member and an unknown role through the rendered badge', async () => {
    const panel = await openSheet();

    const owner = badgeNodes(panel, 'm-owner');
    expect(owner.map((node) => node.textContent)).toEqual(['Owner', 'you', 'DEV']);
    expect(owner[0].className).toBe('badge badge-teal');
    expect(owner[1].className).toBe('badge badge-teal');
    expect(owner[2].className).toBe('badge badge-amber');
    expect(owner[2].getAttribute('data-testid')).toBe('member-dev-chip-m-owner');

    const admin = badgeNodes(panel, 'm-admin');
    expect(admin.map((node) => node.textContent)).toEqual(['Admin']);
    expect(admin[0].className).toBe('badge badge-green');

    const team = badgeNodes(panel, 'm-team');
    expect(team.map((node) => node.textContent)).toEqual(['Team Member']);
    expect(team[0].className).toBe('badge badge-outline');

    const pending = badgeNodes(panel, 'm-pending');
    expect(pending.map((node) => node.textContent)).toEqual(['Team Member', 'pending', 'DEV']);
    expect(pending[0].className).toBe('badge badge-outline');
    expect(pending[1].className).toBe('badge badge-amber');
    expect(pending[2].className).toBe('badge badge-amber');
    expect(pending[2].getAttribute('data-testid')).toBe('member-dev-chip-m-pending');

    const unknown = badgeNodes(panel, 'm-unknown');
    expect(unknown.map((node) => node.textContent)).toEqual(['custom_role']);
    expect(unknown[0].className).toBe('badge badge-outline');
  });

  it('keeps the dev toggle inline style and the info-then-actions order', async () => {
    const panel = await openSheet();
    const row = panel.querySelector('[data-testid="member-row-m-pending"]');
    expect([...row.children].map((node) => node.className)).toEqual(['member-row-info', 'member-row-actions']);

    const toggle = panel.querySelector('[data-testid="member-dev-toggle-m-owner"]');
    const label = toggle.closest('label');
    expect(label.className).toBe('member-row-dev-toggle');
    expect(label.style.display).toBe('inline-flex');
    expect(label.style.alignItems).toBe('center');
    expect(label.style.gap).toBe('4px');
    expect(label.style.fontSize).toBe('11px');

    const select = panel.querySelector('[data-testid="member-role-m-team"]');
    expect([...select.options].map((option) => option.value)).toEqual(['admin', 'team_member']);
    expect([...select.options].map((option) => option.textContent)).toEqual(['Admin', 'Team Member']);
  });
});
