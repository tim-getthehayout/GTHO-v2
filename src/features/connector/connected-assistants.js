/** @file #437 PR B P2c (#556) — Connected assistants (Farm Settings, owner/admin only):
 * each bot login with kind, label/client, created by, last use and revoked state, one-click
 * Disconnect, and the Q-T3 switch. Loading the list also retries unfinished Auth revokes
 * (server side). Ordinary members and bots see nothing here.
 * #437 PR D D1b-2 slice 4 (brief §3.3), once schema 65 is released: the onboarding connection
 * shows as "GTHO Onboarding (in this app)" with no access switch (it can save from the start,
 * Q-D3 A), and its Disconnect is the owner's End of the guided setup session. */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { showToast } from '../../ui/toast.js';
import { getConnectorApi } from './client/api.js';
import { resolveAssistantLink } from './assistant-link.js';
import { renderShareMemberNamesToggle } from './share-toggle.js';
import { isGuidedSetupReleased } from '../onboarding/guided-gate.js';
import { getOnboardingApi } from '../onboarding/client/api.js';

const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : t('connector.never'));
const copiedTimers = new WeakMap();

function selectElementText(node) {
  const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
  if (!selection || typeof document.createRange !== 'function') return;
  const range = document.createRange();
  range.selectNodeContents(node);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Success feedback only after the clipboard write resolves. A miss or a rejection selects the link. */
async function copyAssistantLink(link, linkEl, button, live) {
  const writeText = navigator.clipboard?.writeText;
  const fail = () => {
    live.textContent = t('connector.copyFailed');
    showToast(t('connector.copyFailed'), 'connector-copy-toast');
    selectElementText(linkEl);
  };
  if (typeof writeText !== 'function') {
    fail();
    return;
  }
  try {
    await writeText.call(navigator.clipboard, link);
  } catch {
    fail();
    return;
  }
  button.textContent = t('connector.copied');
  live.textContent = t('connector.copied');
  showToast(t('connector.copied'), 'connector-copy-toast');
  clearTimeout(copiedTimers.get(button));
  copiedTimers.set(button, setTimeout(() => {
    if (button.isConnected) button.textContent = t('connector.copyLink');
  }, 2000));
}

function renderAssistantLinkBlock(link) {
  const linkEl = el('div', {
    className: 'connector-link',
    'data-testid': 'connector-link',
    style: { userSelect: 'all', overflowWrap: 'anywhere' },
  }, [link]);
  const live = el('span', { className: 'connector-link-live', 'aria-live': 'polite' });
  const button = el('button', {
    type: 'button',
    className: 'btn btn-outline btn-sm',
    'data-testid': 'connector-copy-link',
    onClick: () => { copyAssistantLink(link, linkEl, button, live); },
  }, [t('connector.copyLink')]);
  return el('div', { className: 'connector-link-block', 'data-testid': 'connector-link-block' }, [
    el('div', { className: 'form-label' }, [t('connector.linkLabel')]),
    linkEl,
    el('div', { className: 'connector-link-actions' }, [button]),
    live,
    el('div', { className: 'form-hint' }, [t('connector.linkHint')]),
  ]);
}

function stateOf(c) {
  if (!c.revoked_at) return t('connector.stateActive');
  if (!c.auth_revoked_at) return t('connector.stateRevoking');
  return t('connector.stateDisconnected');
}

function levelLabel(level) {
  return level === 'can_save' ? t('connector.accessCanSave') : t('connector.accessLookOnly');
}

/** The onboarding connection's row (§3.3): fixed label, no access switch, Disconnect is End (owner only). */
function renderOnboardingRow(c, { canEnd, onEnd }) {
  return el('div', { className: 'connector-row', 'data-testid': 'connector-row', dataset: { state: c.revoked_at ? 'revoked' : 'active', kind: 'onboarding' }, style: { padding: '8px 0', borderBottom: '0.5px solid var(--border)' } }, [
    el('div', { style: { fontWeight: '600' } }, [t('connector.onboardingInApp')]),
    el('div', { className: 'form-hint' }, [
      t('connector.rowDetail', { kind: t('connector.kindOnboarding'), client: t(`connector.client.${c.client}`), by: c.created_by_name ?? '—', created: fmt(c.created_at) }),
    ]),
    el('div', { className: 'form-hint' }, [t('connector.lastUsed', { when: fmt(c.last_used_at) }), ' · ', stateOf(c)]),
    c.revoked_at || !canEnd ? null : el('div', { style: { display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', marginTop: '6px' } }, [
      el('button', {
        className: 'btn btn-red btn-sm', type: 'button', 'data-testid': 'connector-disconnect',
        onClick: () => onEnd(c),
      }, [t('connector.disconnect')]),
    ]),
  ]);
}

function renderRow(c, { onDisconnect, onSetAccess }) {
  const kind = c.kind === 'onboarding' ? t('connector.kindOnboarding') : t('connector.kindFarmAssistant');
  const level = c.access_level === 'can_save' ? 'can_save' : 'look_only';
  const levelSelect = c.revoked_at ? null : el('select', {
    className: 'auth-input settings-input', 'data-testid': 'connector-access-level',
  }, [
    el('option', { value: 'look_only', ...(level === 'look_only' ? { selected: 'true' } : {}) }, [t('connector.accessLookOnly')]),
    el('option', { value: 'can_save', ...(level === 'can_save' ? { selected: 'true' } : {}) }, [t('connector.accessCanSave')]),
  ]);
  return el('div', { className: 'connector-row', 'data-testid': 'connector-row', dataset: { state: c.revoked_at ? 'revoked' : 'active' }, style: { padding: '8px 0', borderBottom: '0.5px solid var(--border)' } }, [
    el('div', { style: { fontWeight: '600' } }, [c.label]),
    el('div', { className: 'form-hint' }, [
      t('connector.rowDetail', { kind, client: t(`connector.client.${c.client}`), by: c.created_by_name ?? '—', created: fmt(c.created_at) }),
    ]),
    el('div', { className: 'form-hint', 'data-testid': 'connector-row-access' }, [
      levelLabel(level),
      c.member_name ? ` · ${t('connector.assignedTo', { name: c.member_name })}` : '',
    ]),
    el('div', { className: 'form-hint' }, [t('connector.lastUsed', { when: fmt(c.last_used_at) }), ' · ', stateOf(c)]),
    c.revoked_at ? null : el('div', { style: { display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', marginTop: '6px' } }, [
      levelSelect,
      el('button', {
        className: 'btn btn-outline btn-sm', type: 'button', 'data-testid': 'connector-change-access',
        onClick: () => onSetAccess(c, levelSelect.value),
      }, [t('connector.changeAccess')]),
      el('button', {
        className: 'btn btn-red btn-sm', type: 'button', 'data-testid': 'connector-disconnect',
        onClick: () => onDisconnect(c),
      }, [t('connector.disconnect')]),
    ]),
  ]);
}

/**
 * @param {string} operationId
 * @param {() => Promise<string|null>} getRole resolves the current user's role
 * @param {{confirmFn?: (msg: string) => boolean, api?: object, onboardingApi?: object, released?: number,
 *          resolveAssistantLink?: () => Promise<string|null>}} [deps]
 */
export function renderConnectedAssistantsSection(operationId, getRole, deps = {}) {
  const section = el('div', { className: 'card settings-card', 'data-testid': 'settings-connected-assistants', style: { display: 'none' } });
  const confirmFn = deps.confirmFn ?? ((msg) => confirm(msg));
  let loadGeneration = 0;

  async function load() {
    const role = await getRole();
    if (role !== 'owner' && role !== 'admin') { section.remove(); return; }
    const generation = ++loadGeneration;
    const linkPromise = Promise.resolve()
      .then(() => (deps.resolveAssistantLink ?? resolveAssistantLink)())
      .catch(() => null);
    const api = deps.api ?? await getConnectorApi();
    if (generation !== loadGeneration || !section.isConnected) return;
    section.style.display = '';
    clear(section);
    section.appendChild(el('h3', { className: 'settings-section-title' }, [t('connector.title')]));
    const intro = el('div', { className: 'form-hint' }, [t('connector.intro')]);
    section.appendChild(intro);
    linkPromise.then((link) => {
      if (generation !== loadGeneration || !section.isConnected || !link) return;
      intro.after(renderAssistantLinkBlock(link));
    });
    const toggle = renderShareMemberNamesToggle(role);
    if (toggle) section.appendChild(toggle);
    const list = el('div', { 'data-testid': 'connector-list' }, [t('members.loading')]);
    section.appendChild(list);
    if (!api) { list.textContent = t('connector.unavailable'); return; }
    try {
      const { connections } = await api.list(operationId);
      clear(list);
      if (!connections.length) list.appendChild(el('div', { className: 'form-hint', 'data-testid': 'connector-empty' }, [t('connector.empty')]));
      const guided = isGuidedSetupReleased(deps.released);
      for (const c of connections) {
        if (guided && c.kind === 'onboarding') {
          list.appendChild(renderOnboardingRow(c, {
            canEnd: role === 'owner',
            onEnd: async () => {
              if (!confirmFn(t('onboarding.guided.endConfirm'))) return;
              try {
                const onboarding = deps.onboardingApi ?? await getOnboardingApi();
                await onboarding.end(operationId);
              } catch {
                list.prepend(el('div', { className: 'auth-error' }, [t('connector.disconnectFailed')]));
                return;
              }
              await load();
            },
          }));
          continue;
        }
        list.appendChild(renderRow(c, {
          onDisconnect: async (conn) => {
            if (!confirmFn(t('connector.disconnectConfirm', { label: conn.label }))) return;
            try {
              await api.disconnect(operationId, conn.id);
            } catch {
              list.prepend(el('div', { className: 'auth-error' }, [t('connector.disconnectFailed')]));
              return;
            }
            await load();
          },
          onSetAccess: async (conn, accessLevel) => {
            if (accessLevel === (conn.access_level === 'can_save' ? 'can_save' : 'look_only')) return;
            const levelText = accessLevel === 'can_save' ? t('connector.accessCanSave') : t('connector.accessLookOnly');
            if (!confirmFn(t('connector.changeAccessConfirm', { label: conn.label, level: levelText }))) return;
            try {
              await api.setAccess(operationId, conn.id, accessLevel);
            } catch {
              list.prepend(el('div', { className: 'auth-error' }, [t('connector.accessChangeFailed')]));
              return;
            }
            await load();
          },
        }));
      }
    } catch {
      list.textContent = t('connector.loadFailed');
    }
  }

  section.reload = load;
  load();
  return section;
}
