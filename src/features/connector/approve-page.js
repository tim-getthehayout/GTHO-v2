/** @file #437 PR B P2b (#555) — the approve page (custom OAuth authorization UI).
 * Route `#/oauth/consent?authorization_id=…` (public/oauth/consent/index.html forwards the Auth
 * server's `/oauth/consent?authorization_id=…` here). The farm owner, signed in as themselves,
 * picks the label and approves. The page never calls the OAuth get/approve endpoints with the
 * owner's session (GO-A′): it sends the id to the owner-only connect function, which claims and
 * approves as the new bot login, then follows the returned redirect. Deny calls nothing; the
 * authorization simply expires. The id is never logged or shown. */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getOperation } from '../../data/store.js';
import { getCurrentUserRole } from '../settings/member-management.js';
import { getConnectorApi } from './client/api.js';

export const DEFAULT_LABEL = 'Farm Assistant';

/** The authorization id from the hash query (or the page query, before forwarding). */
export function readAuthorizationId(loc = window.location) {
  const hashQuery = (loc.hash || '').split('?')[1] ?? '';
  return new URLSearchParams(hashQuery).get('authorization_id') || new URLSearchParams(loc.search || '').get('authorization_id') || null;
}

const ERROR_KEYS = {
  'owner-required': 'connector.errOwnerRequired',
  'farm-assistant-exists': 'connector.errAlreadyConnected',
  'already-connected': 'connector.errAlreadyConnected',
  'label-taken': 'connector.errLabelTaken',
  'label-invalid': 'connector.errLabelInvalid',
  'authorization-unavailable': 'connector.errExpired',
  'client-not-allowed': 'connector.errClient',
};

/**
 * @param {HTMLElement} container
 * @param {{api?: object, getRole?: (op: string) => Promise<string|null>, redirect?: (url: string) => void, loc?: Location}} [deps]
 */
export function renderApprovePage(container, deps = {}) {
  const operation = getOperation();
  const authorizationId = readAuthorizationId(deps.loc);
  const getRole = deps.getRole ?? getCurrentUserRole;
  const redirect = deps.redirect ?? ((url) => window.location.assign(url));
  const page = el('div', { className: 'settings-sections', 'data-testid': 'connector-approve' }, [
    el('h1', { className: 'screen-heading' }, [t('connector.approveTitle')]),
  ]);
  const card = el('div', { className: 'card settings-card' }, [t('members.loading')]);
  page.appendChild(card);
  container.appendChild(page);

  (async () => {
    clear(card);
    if (!authorizationId || !operation?.id) {
      card.appendChild(el('p', { 'data-testid': 'connector-approve-missing' }, [t('connector.approveMissing')]));
      return;
    }
    const role = await getRole(operation.id);
    if (role !== 'owner') {
      card.appendChild(el('p', { 'data-testid': 'connector-approve-not-owner' }, [t('connector.errOwnerRequired')]));
      return;
    }
    const label = el('input', { type: 'text', className: 'auth-input settings-input', value: DEFAULT_LABEL, maxlength: '60', 'data-testid': 'connector-approve-label' });
    const status = el('div', { className: 'auth-info', 'data-testid': 'connector-approve-status' });
    const approve = el('button', { className: 'btn btn-green btn-sm', type: 'button', 'data-testid': 'connector-approve-btn' }, [t('connector.approve')]);
    const deny = el('button', { className: 'btn btn-outline btn-sm', type: 'button', 'data-testid': 'connector-deny-btn' }, [t('connector.deny')]);
    approve.addEventListener('click', async () => {
      approve.disabled = true; deny.disabled = true;
      status.className = 'auth-info'; status.textContent = t('connector.connecting');
      try {
        const api = deps.api ?? await getConnectorApi();
        const reply = await api.connect({ operationId: operation.id, authorizationId, label: label.value });
        status.textContent = t('connector.connected');
        redirect(reply.redirect_url);
      } catch (err) {
        status.className = 'auth-error';
        status.textContent = t(ERROR_KEYS[err?.code] ?? 'connector.errGeneric');
        approve.disabled = false; deny.disabled = false;
      }
    });
    deny.addEventListener('click', () => {
      clear(card);
      card.appendChild(el('p', { 'data-testid': 'connector-denied' }, [t('connector.denied')]));
    });
    card.append(
      el('p', {}, [t('connector.approveIntro', { farm: operation.name ?? '' })]),
      el('ul', {}, [
        el('li', {}, [t('connector.approvePoint1')]),
        el('li', {}, [t('connector.approvePoint2')]),
        el('li', {}, [t('connector.approvePoint3')]),
      ]),
      el('label', { className: 'form-label' }, [t('connector.labelField')]),
      label,
      el('div', { style: { display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' } }, [approve, deny]),
      status,
    );
  })();
}
