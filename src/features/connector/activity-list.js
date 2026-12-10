/** @file #437 PR C3 (Q-C2 A, Q-C2-vis A) — read-only Assistant activity list.
 * OI-0307 (Tim t2150u): Settings shows only an entry card, under Connected assistants, and the list
 * itself is on its own screen, `#/settings/assistant-activity`. Every farm member sees the list. Only an owner or admin sees which
 * assistant did each action (label, and level and member once schema 64 is released) and the
 * filter; they are resolved through the existing gtho-connector-connections list. A member makes
 * no call to that function and never sees a connection id or any stand-in for one.
 * Nothing here writes. */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { RELEASED_SCHEMA_VERSION, CONNECTOR_WRITES_SCHEMA_VERSION } from '../../data/schema-release.js';
import { getConnectorApi } from './client/api.js';
import { createActivityFeed, PAGE_SIZE } from './activity-data.js';
import { navigate } from '../../ui/router.js';

export const ASSISTANT_ACTIVITY_ROUTE = '#/settings/assistant-activity';

const ROLES = Object.freeze(['owner', 'admin', 'team_member']);
const SEE_ASSISTANT_ROLES = Object.freeze(['owner', 'admin']);
const WRITES_SHOWN = 20;
const VALUE_MAX = 120;
const NOISE_KEYS = new Set(['created_at', 'updated_at']);

/** Level and member exist on connections only once 064 is released (brief §2). */
export const isConnectorWritesReleased = (ceiling = RELEASED_SCHEMA_VERSION) => ceiling >= CONNECTOR_WRITES_SCHEMA_VERSION;

export const canSeeAssistant = (role) => SEE_ASSISTANT_ROLES.includes(role);

const fmtTime = (iso) => new Date(iso).toLocaleString();
const fmtDay = (day) => {
  const [y, m, d] = String(day).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString();
};

function showValue(v) {
  const s = v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > VALUE_MAX ? `${s.slice(0, VALUE_MAX - 1)}…` : s;
}

/** Fields worth showing for one saved row: a new row shows what was set, a change shows old → new. */
function changeLines(w) {
  const after = w.after && typeof w.after === 'object' ? w.after : {};
  const before = w.before && typeof w.before === 'object' ? w.before : null;
  const keys = Object.keys(after).filter((k) => !NOISE_KEYS.has(k));
  if (!before) return keys.filter((k) => after[k] !== null).map((k) => ({ key: k, after: showValue(after[k]) }));
  return keys.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .map((k) => ({ key: k, before: showValue(before[k] ?? '—'), after: showValue(after[k] ?? '—') }));
}

function renderWrites(item) {
  if (!item.writes.length) return null;
  const rows = item.writes.slice(0, WRITES_SHOWN).map((w) => el('div', { className: 'form-hint', 'data-testid': 'activity-write', style: { marginTop: '4px' } }, [
    el('div', { style: { fontWeight: '600' } }, [`${w.entity} · ${w.op}`]),
    ...changeLines(w).map((c) => el('div', {}, [
      c.before === undefined ? t('assistantActivity.setTo', { field: c.key, after: c.after })
        : t('assistantActivity.changedFrom', { field: c.key, before: c.before, after: c.after }),
    ])),
  ]));
  if (item.writes.length > WRITES_SHOWN) {
    rows.push(el('div', { className: 'form-hint' }, [t('assistantActivity.moreRows', { count: item.writes.length - WRITES_SHOWN })]));
  }
  return el('details', { 'data-testid': 'activity-before-after' }, [
    el('summary', { className: 'form-hint' }, [t('assistantActivity.beforeAfter', { count: item.writes.length })]),
    ...rows,
  ]);
}

function assistantText(item, connections, showLevel) {
  const conn = item.connectionId ? connections.get(item.connectionId) : null;
  if (!conn) return t('assistantActivity.assistant');
  const level = showLevel && conn.access_level
    ? ` · ${conn.access_level === 'can_save' ? t('connector.accessCanSave') : t('connector.accessLookOnly')}` : '';
  const member = showLevel && conn.member_name ? ` · ${t('connector.assignedTo', { name: conn.member_name })}` : '';
  return `${conn.label}${level}${member}`;
}

function renderItem(item, { connections, canSee, showLevel }) {
  if (item.kind === 'week') {
    const who = canSee && item.client ? ` · ${t(`connector.client.${item.client}`)}` : '';
    return el('div', { className: 'connector-row', 'data-testid': 'activity-week', style: { padding: '8px 0', borderBottom: '0.5px solid var(--border)' } }, [
      el('div', {}, [t('assistantActivity.weekly', {
        date: fmtDay(item.weekStart), looked: item.looked, previewed: item.previewed, saved: item.saved, couldnt: item.couldnt,
      }), who]),
    ]);
  }
  const detail = item.kind === 'gap'
    ? [item.asked, item.reason].filter(Boolean).join(' — ')
    : [item.tool, item.table, item.errorCode ? t('assistantActivity.errorCode', { code: item.errorCode }) : null, item.intent].filter(Boolean).join(' · ');
  return el('div', { className: 'connector-row', 'data-testid': 'activity-row', dataset: { category: item.category }, style: { padding: '8px 0', borderBottom: '0.5px solid var(--border)' } }, [
    el('div', { style: { fontWeight: '600' } }, [t(`assistantActivity.${item.category}`)]),
    detail ? el('div', { className: 'form-hint' }, [detail]) : null,
    el('div', { className: 'form-hint' }, [
      fmtTime(item.at),
      canSee ? el('span', { 'data-testid': 'activity-assistant' }, [` · ${assistantText(item, connections, showLevel)}`]) : null,
    ]),
    item.category === 'saved' ? renderWrites(item) : null,
  ]);
}

/**
 * OI-0307: the Settings entry card. Same slot as the old inline list (under Connected assistants),
 * same visibility (every farm member; removed for other roles). It reads no activity: no count,
 * no last-entry date. One button opens the screen.
 * @param {string} operationId
 * @param {() => Promise<string|null>} getRole current user's role on this farm
 */
export function renderAssistantActivitySection(operationId, getRole) {
  const section = el('div', { className: 'card settings-card', 'data-testid': 'settings-assistant-activity', style: { display: 'none' } });

  async function load() {
    const role = await getRole();
    if (!ROLES.includes(role)) { section.remove(); return; }
    section.style.display = '';
    clear(section);
    section.appendChild(el('h3', { className: 'settings-section-title' }, [t('assistantActivity.title')]));
    section.appendChild(el('div', { className: 'form-hint' }, [t('assistantActivity.intro')]));
    section.appendChild(el('button', {
      className: 'btn btn-outline', type: 'button', 'data-testid': 'settings-assistant-activity-link',
      style: { marginTop: 'var(--space-3)' }, onClick: () => navigate(ASSISTANT_ACTIVITY_ROUTE),
    }, [t('assistantActivity.open')]));
  }

  section.reload = load;
  load();
  return section;
}

/**
 * OI-0307: the Assistant activity screen (`#/settings/assistant-activity`), laid out like the
 * Calculations sub-screen: "← Settings" top-left, then the list exactly as the old Settings card
 * rendered it (heading, intro, owner/admin assistant filter, rows, before/after, weekly summaries,
 * Show more, empty states, load-failed). The role check runs here too: non-members get nothing.
 * @param {HTMLElement} container
 * @param {{operationId?: string, getRole?: () => Promise<string|null>, db?: object, api?: object, releasedCeiling?: number}} [deps]
 */
export async function renderAssistantActivityScreen(container, deps = {}) {
  const back = el('button', {
    className: 'btn btn-outline btn-sm', type: 'button', 'data-testid': 'assistant-activity-back',
    onClick: () => navigate('#/settings'),
  }, [t('calculations.back')]);
  const section = el('div', { className: 'card settings-card', 'data-testid': 'assistant-activity-screen-list', style: { display: 'none', marginTop: 'var(--space-3)' } });
  container.appendChild(el('div', { 'data-testid': 'assistant-activity-screen' }, [back, section]));

  const operationId = deps.operationId ?? (await import('../../data/store.js')).getAll('operations')[0]?.id;
  const getRole = deps.getRole ?? (async () => (await import('../settings/member-management.js')).getCurrentUserRole(operationId));

  async function load() {
    const role = await getRole();
    if (!ROLES.includes(role)) { section.remove(); return; }
    const db = deps.db ?? (await import('../../data/supabase-client.js')).supabase;
    section.style.display = '';
    clear(section);
    section.appendChild(el('h3', { className: 'settings-section-title' }, [t('assistantActivity.title')]));
    section.appendChild(el('div', { className: 'form-hint' }, [t('assistantActivity.intro')]));
    const listEl = el('div', { 'data-testid': 'activity-list' }, [t('members.loading')]);
    if (!db) { clear(listEl); listEl.textContent = t('assistantActivity.loadFailed'); section.appendChild(listEl); return; }

    const canSee = canSeeAssistant(role);
    const showLevel = isConnectorWritesReleased(deps.releasedCeiling);
    const connections = new Map();
    let filterEl = null;
    if (canSee) {
      try {
        const api = deps.api ?? await getConnectorApi();
        const res = api ? await api.list(operationId) : null;
        for (const c of res?.connections ?? []) connections.set(c.id, c);
      } catch { /* the list still works; rows then read "Assistant" */ }
      if (connections.size) {
        filterEl = el('select', { className: 'auth-input settings-input', 'data-testid': 'activity-filter', onChange: () => reset() }, [
          el('option', { value: '' }, [t('assistantActivity.filterAll')]),
          ...[...connections.values()].map((c) => el('option', { value: c.id }, [c.label])),
        ]);
        section.appendChild(el('div', { className: 'settings-field' }, [
          el('label', { className: 'form-label' }, [t('assistantActivity.filterLabel')]), filterEl,
        ]));
      }
    }
    section.appendChild(listEl);
    const moreBtn = el('button', { className: 'btn btn-outline btn-sm', type: 'button', 'data-testid': 'activity-show-more', style: { display: 'none', marginTop: '8px' }, onClick: () => page() }, [t('assistantActivity.showMore')]);
    section.appendChild(moreBtn);

    let feed = null;
    let shown = 0;
    let busy = false;
    const filtered = () => Boolean(filterEl?.value);

    async function page() {
      if (busy) return;
      busy = true;
      moreBtn.disabled = true;
      try {
        const { items, done, weeklyOmitted } = await feed.pull(PAGE_SIZE);
        if (!shown) clear(listEl);
        shown += items.length;
        if (!shown) {
          listEl.appendChild(el('div', { className: 'form-hint', 'data-testid': 'activity-empty' }, [t(filtered() ? 'assistantActivity.emptyFiltered' : 'assistantActivity.empty')]));
        }
        for (const item of items) listEl.appendChild(renderItem(item, { connections, canSee, showLevel }));
        if (done && weeklyOmitted && !listEl.querySelector('[data-testid="activity-weekly-filter-note"]')) {
          listEl.appendChild(el('div', { className: 'form-hint', 'data-testid': 'activity-weekly-filter-note' }, [t('assistantActivity.weeklyFilterNote')]));
        }
        moreBtn.style.display = done ? 'none' : '';
      } catch {
        if (!shown) clear(listEl);
        listEl.appendChild(el('div', { className: 'auth-error' }, [t('assistantActivity.loadFailed')]));
        moreBtn.style.display = 'none';
      } finally {
        busy = false;
        moreBtn.disabled = false;
      }
    }

    function reset() {
      feed = createActivityFeed({ db, operationId, connectionId: filtered() ? filterEl.value : null, perClient: canSee });
      shown = 0;
      clear(listEl);
      listEl.textContent = t('members.loading');
      moreBtn.style.display = 'none';
      return page();
    }

    await reset();
  }

  section.reload = load;
  await load();
  return section;
}
