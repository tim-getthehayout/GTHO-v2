/**
 * @file #437 guided chat UI, PR A (Design guided-UI rulings, Dec 10 10:52 and 10:55 AM ET, to be
 * recorded as ONBOARDING_PR_D §18). Client-only:
 * - the composer: the textarea takes the free width, Send is sized to its label;
 * - the chat intro note is body size in the secondary text colour;
 * - chat Finish setup is outline and sits below the composer;
 * - Settings → Guided setup: on a not_started farm the owner's Start is right under the status
 *   line, above the checklist; elsewhere it stays where it was.
 * Structure and stylesheet-text assertions (jsdom has no layout); the rendered layout is checked
 * in the headless-browser harness (screenshots in the PR body). Synthetic ids only.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { readMainCssSource } from '../../helpers/main-css-source.js';
import en from '../../../src/i18n/locales/en.json';
import { setLocale } from '../../../src/i18n/i18n.js';
import { openGuidedChat } from '../../../src/features/onboarding/client/chat.js';
import { renderGuidedSetupSection } from '../../../src/features/onboarding/client/guided-settings.js';

beforeAll(() => setLocale('en', en));

const OP = '00000000-0000-4000-8000-00000000a001';
const SESSION = { id: '00000000-0000-4000-8000-00000000d001', status: 'active', started_at: '2026-12-07T07:00:00Z', expires_at: '2026-12-14T07:00:00Z', ended_at: null, max_expires_at: '2027-01-06T07:00:00Z' };
const q = (root, id) => root.querySelector(`[data-testid="${id}"]`);
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
// §18.7 wording (Tim card t2129s8526 Q-G1 A), verbatim.
const SHORT_NOTICE = 'Guided setup is an AI assistant. To answer you, GTHO sends what you type or paste here, and the farm settings and records the assistant looks up, to an outside AI service. That service does not use them to train its AI; its copy is deleted within 30 days. GTHO may also read saved setup conversations, from your farm and other farms, to improve guided setup. Nothing is saved to your farm until you press Approve.';
const LONG_1 = "Guided setup is an AI assistant. Each time you send a message, GTHO sends the assistant's instructions, your messages in this setup session, and the farm settings and records the assistant looks up to answer you (such as paddocks, groups, animals and feed) to an outside AI service that writes the replies. The AI service does not use this information to train its AI. It keeps a copy for up to 30 days for safety and abuse checks, then deletes it.";
const LONG_2 = "GTHO keeps your setup conversation and the record of what was saved, so you can look back at your setup and its audit. Only the farm owner can read the setup conversation. Every farm member can read the audit. GTHO may read saved setup conversations, from your farm and other farms, to see where guided setup is confusing or slow and to improve its instructions. Some of that reading may use an outside AI service, with the protections described above. Apart from that, GTHO's people look at another farm's setup only as that farm allows. GTHO does not use your conversations or farm records to train any AI; improving the setup instructions is not training an AI.";
const LONG_3 = "Nothing is saved to your farm until you press Approve on the card the assistant shows you. Please don't type passwords, card numbers or other people's contact details into the chat.";

const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

const SETUP = (status = 'not_started') => ({
  status, status_reason: null, role: 'owner', enabled: true, assistant_ready: true, session_active: false,
  show_prompt: true, can_start: true, can_finish: true, can_dismiss: true, can_reopen: false, offer_finish: false,
  progress: { done: 1, total: 12 },
  items: [
    { item_id: 'grazing', kind: 'settings', state: 'todo' },
    { item_id: 'locations', kind: 'data', state: 'todo' },
    { item_id: 'animals', kind: 'data', state: 'todo' },
  ],
});

function api(setup = SETUP(), sessions = []) {
  return {
    sessions: vi.fn(async () => ({ sessions, enabled: true, assistant_ready: true, can_start: !sessions.some((s) => s.status === 'active'), setup_status: setup.status })),
    history: vi.fn(async () => []),
    start: vi.fn(async () => ({ session: SESSION })),
    setup: vi.fn(async () => setup),
    turn: vi.fn(async () => {}),
  };
}

async function openChat(setup = SETUP()) {
  const root = document.createElement('div');
  openGuidedChat({ operationId: OP, api: api(setup, [SESSION]), onLeave: () => {}, root, isOnline: () => true, isReady: () => true, lifecycleReleased: 66 });
  await flush();
  return root;
}

const css = readMainCssSource();
function ruleBody(selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\>]/g, (c) => `\\${c}`);
  const m = css.match(new RegExp(`(?:^|[}\\n])\\s*${esc}\\s*\\{([^}]*)\\}`, 'm'));
  expect(m, `missing rule ${selector}`).toBeTruthy();
  return m[1];
}

describe('guided chat composer', () => {
  it('A2 the composer holds the textarea then Send, in a flex row', async () => {
    const root = await openChat();
    const compose = root.querySelector('.guided-compose');
    expect(compose).not.toBeNull();
    expect([...compose.children].map((c) => c.dataset.testid)).toEqual(['guided-input', 'guided-send']);
    expect(q(root, 'guided-input').tagName).toBe('TEXTAREA');
    expect(ruleBody('.guided-compose')).toMatch(/display:\s*flex/);
    expect(ruleBody('.guided-compose')).not.toMatch(/flex-direction:\s*column/);
  });

  it('the textarea grows into the free width (flex 1, min-width 0) and overrides .auth-input width 100%', () => {
    expect(ruleBody('.auth-input')).toMatch(/width:\s*100%/);
    const input = ruleBody('.guided-input');
    expect(input).toMatch(/flex:\s*1 1 auto/);
    expect(input).toMatch(/min-width:\s*0/);
    expect(input).toMatch(/width:\s*auto/);
    expect(input).toMatch(/min-height:\s*3\.25rem/);
  });

  it('Send is sized to its label, not the shared .btn width 100%', () => {
    expect(ruleBody('.btn')).toMatch(/width:\s*100%/);
    const send = ruleBody('.guided-compose > .btn');
    expect(send).toMatch(/flex:\s*0 0 auto/);
    expect(send).toMatch(/width:\s*auto/);
  });

  it('the intro note keeps its copy and is body-size secondary text, not the low-contrast form-hint colour', async () => {
    const root = await openChat();
    const note = q(root, 'guided-note');
    expect(note.textContent).toBe(en.onboarding.guided.chatIntro);
    expect(note.classList.contains('form-hint')).toBe(true);
    const rule = ruleBody('.guided-messages .guided-note');
    expect(rule).toMatch(/font-size:\s*1rem/);
    expect(rule).toMatch(/color:\s*var\(--text2\)/);
  });

  it('A1 chat Finish setup is outline (secondary) and below the composer; nothing above the messages', async () => {
    const root = await openChat();
    const finish = q(root, 'setup-finish');
    expect(finish).not.toBeNull();
    expect(finish.classList.contains('btn-outline')).toBe(true);
    expect(finish.classList.contains('btn-green')).toBe(false);
    const compose = root.querySelector('.guided-compose');
    expect(follows(compose, q(root, 'guided-finish-slot'))).toBe(true);
    expect(follows(q(root, 'guided-messages'), compose)).toBe(true);
    expect(follows(q(root, 'guided-checklist'), q(root, 'guided-messages'))).toBe(true);
    // Driver 0.4.3 §14.3: the composer and the Finish slot sit below the scroller, outside it.
    const dock = q(root, 'guided-chat-dock');
    expect(dock.lastElementChild).toBe(q(root, 'guided-finish-slot'));
    expect(q(root, 'guided-chat-main').contains(compose)).toBe(false);
  });
});

describe('Settings → Guided setup: Start placement', () => {
  async function settings(status, sessions = [], role = 'owner') {
    const card = renderGuidedSetupSection(OP, async () => role, { api: api(SETUP(status), sessions), released: 66, lifecycleReleased: 66, isOnline: () => true });
    document.body.appendChild(card);
    await flush();
    return card;
  }

  it('A4 not_started: the owner\'s Start is the primary button right under the status line, above the checklist', async () => {
    const card = await settings('not_started');
    const start = q(card, 'guided-settings-start');
    expect(card.querySelectorAll('[data-testid="guided-settings-start"]')).toHaveLength(1);
    expect(start.textContent).toBe('Start guided setup');
    expect(start.classList.contains('btn-green')).toBe(true);
    expect(follows(q(card, 'setup-status'), start)).toBe(true);
    expect(follows(start, q(card, 'setup-checklist'))).toBe(true);
    // §18.3 A4: status, notice slot, Start, checklist, sessions, Finish.
    const slot = q(card, 'guided-ai-notice-short');
    expect(slot).not.toBeNull();
    expect(slot.textContent).toBe(SHORT_NOTICE);
    expect(follows(q(card, 'setup-status'), slot)).toBe(true);
    expect(follows(slot, start)).toBe(true);
    expect(start.classList.contains('btn-sm')).toBe(false);
    expect(follows(q(card, 'setup-checklist'), q(card, 'guided-sessions'))).toBe(true);
    expect(follows(q(card, 'guided-sessions'), q(card, 'setup-finish-box'))).toBe(true);
    expect(q(card, 'setup-finish').classList.contains('btn-outline')).toBe(true);
  });

  it('in_progress: Continue setup stays below the sessions list', async () => {
    const card = await settings('in_progress');
    const start = q(card, 'guided-settings-start');
    expect(start.textContent).toBe('Continue setup');
    expect(follows(q(card, 'guided-sessions'), start)).toBe(true);
  });

  it('A6 a non-owner on a not_started farm gets no Start', async () => {
    const card = await settings('not_started', [], 'team_member');
    expect(q(card, 'guided-settings-start')).toBeNull();
  });

  it('A5 the data-area skip label reads "Skip, none to add"', async () => {
    const card = await settings('not_started');
    const labels = [...card.querySelectorAll('[data-testid="setup-dont-use"]')].map((b) => b.textContent);
    expect(labels.length).toBeGreaterThan(0);
    expect(new Set(labels)).toEqual(new Set(['Skip, none to add']));
  });
});

describe('§18.3 A3 to A5 extra checks', () => {
  const lum = (hex) => {
    const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const tokenIn = (block, name) => {
    const m = block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
    expect(m, `missing --${name}`).toBeTruthy();
    return m[1].slice(1);
  };

  it('A3 the hint colour token --text2 is at least 4.5:1 on --bg in light and dark', () => {
    const darkAt = css.search(/:root\[data-theme="dark"\]\s*\{/);
    expect(darkAt).toBeGreaterThan(-1);
    const light = css.slice(0, darkAt);
    const dark = css.slice(darkAt);
    expect(ruleBody('.guided-messages .guided-note')).toMatch(/color:\s*var\(--text2\)/);
    expect(contrast(tokenIn(light, 'text2'), tokenIn(light, 'bg'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(tokenIn(dark, 'text2'), tokenIn(dark, 'bg'))).toBeGreaterThanOrEqual(4.5);
  });

  it('A4 other statuses keep today\'s Settings order (no notice slot; Finish above the sessions; Start below)', async () => {
    for (const status of ['in_progress', 'completed', 'dismissed']) {
      const setup = SETUP(status);
      const api_ = { ...api(setup), sessions: vi.fn(async () => ({ sessions: [], enabled: true, assistant_ready: true, can_start: true, setup_status: status })) };
      const card = renderGuidedSetupSection(OP, async () => 'owner', { api: api_, released: 66, lifecycleReleased: 66, isOnline: () => true });
      await flush();
      expect(q(card, 'guided-ai-notice-short'), status).toBeNull();
      expect(follows(q(card, 'setup-checklist'), q(card, 'setup-finish-box')), status).toBe(true);
      expect(follows(q(card, 'setup-finish-box'), q(card, 'guided-sessions')), status).toBe(true);
      expect(follows(q(card, 'guided-sessions'), q(card, 'guided-settings-start')), status).toBe(true);
    }
  });

  it('A5 "Skip, none to add" on every data row including animal_classes; no "We don\'t use this" in src/', async () => {
    const setup = SETUP('not_started');
    setup.items = ['locations', 'groups', 'animal_classes', 'animals', 'feed_types', 'batches'].map((id) => ({ item_id: id, kind: 'data', state: 'todo' }));
    const card = renderGuidedSetupSection(OP, async () => 'owner', { api: api(setup), released: 66, lifecycleReleased: 66, isOnline: () => true });
    await flush();
    const rows = [...card.querySelectorAll('[data-testid="setup-item"]')].filter((r) => r.dataset.item !== 'farmCreated');
    expect(rows.map((r) => r.dataset.item)).toEqual(['locations', 'groups', 'animal_classes', 'animals', 'feed_types', 'batches']);
    for (const r of rows) expect(r.querySelector('[data-testid="setup-dont-use"]').textContent).toBe('Skip, none to add');
    const { execSync } = await import('node:child_process');
    const hits = execSync("grep -rniE \"we don.t use this\" src/ || true", { encoding: 'utf8' }).trim();
    expect(hits).toBe('');
  });
});

describe('§17.4 notices with the §18.7 wording', () => {
  it('the copy keys hold the §18.7 text exactly', () => {
    expect(en.onboarding.guided.aiNoticeShort).toBe(SHORT_NOTICE);
    expect(en.onboarding.guided.aiNoticeLongTitle).toBe('How guided setup uses your information');
    expect([en.onboarding.guided.aiNoticeLong1, en.onboarding.guided.aiNoticeLong2, en.onboarding.guided.aiNoticeLong3]).toEqual([LONG_1, LONG_2, LONG_3]);
  });

  it('the longer paragraph sits under the sessions list for every status and member, with its title and three paragraphs', async () => {
    for (const [status, role] of [['not_started', 'owner'], ['in_progress', 'owner'], ['completed', 'team_member']]) {
      const card = renderGuidedSetupSection(OP, async () => role, { api: api(SETUP(status)), released: 66, lifecycleReleased: 66, isOnline: () => true });
      await flush();
      const long = q(card, 'guided-ai-notice-long');
      expect(long, status).not.toBeNull();
      expect(follows(q(card, 'guided-sessions'), long), status).toBe(true);
      expect(long.querySelector('.guided-ai-notice-title').textContent).toBe('How guided setup uses your information');
      expect([...long.querySelectorAll('p')].map((p) => p.textContent)).toEqual([LONG_1, LONG_2, LONG_3]);
    }
  });
});
