/** @file #437 PR B P2c (#556) — Connected assistants (Farm Settings, owner/admin only):
 * each bot login with kind, label/client, created by, last use and revoked state, one-click
 * Disconnect, and the Q-T3 switch. Loading the list also retries unfinished Auth revokes
 * (server side). Ordinary members and bots see nothing here. */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getConnectorApi } from './client/api.js';
import { renderShareMemberNamesToggle } from './share-toggle.js';

const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : t('connector.never'));

function stateOf(c) {
  if (!c.revoked_at) return t('connector.stateActive');
  if (!c.auth_revoked_at) return t('connector.stateRevoking');
  return t('connector.stateDisconnected');
}

function levelLabel(level) {
  return level === 'can_save' ? t('connector.accessCanSave') : t('connector.accessLookOnly');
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
 * @param {{confirmFn?: (msg: string) => boolean, api?: object}} [deps]
 */
export function renderConnectedAssistantsSection(operationId, getRole, deps = {}) {
  const section = el('div', { className: 'card settings-card', 'data-testid': 'settings-connected-assistants', style: { display: 'none' } });
  const confirmFn = deps.confirmFn ?? ((msg) => confirm(msg));

  async function load() {
    const role = await getRole();
    if (role !== 'owner' && role !== 'admin') { section.remove(); return; }
    const api = deps.api ?? await getConnectorApi();
    section.style.display = '';
    clear(section);
    section.appendChild(el('h3', { className: 'settings-section-title' }, [t('connector.title')]));
    section.appendChild(el('div', { className: 'form-hint' }, [t('connector.intro')]));
    const toggle = renderShareMemberNamesToggle(role);
    if (toggle) section.appendChild(toggle);
    const list = el('div', { 'data-testid': 'connector-list' }, [t('members.loading')]);
    section.appendChild(list);
    if (!api) { list.textContent = t('connector.unavailable'); return; }
    try {
      const { connections } = await api.list(operationId);
      clear(list);
      if (!connections.length) list.appendChild(el('div', { className: 'form-hint', 'data-testid': 'connector-empty' }, [t('connector.empty')]));
      for (const c of connections) {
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
