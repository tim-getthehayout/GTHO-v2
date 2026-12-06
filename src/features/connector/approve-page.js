/** @file #437 PR B P2b (#555) — the approve page (custom OAuth authorization UI).
 * Route `#/oauth/consent?authorization_id=…` (public/oauth/consent/index.html forwards the Auth
 * server's `/oauth/consent?authorization_id=…` here). The farm owner, signed in as themselves,
 * picks the label and taps Continue (#653 two-step). The page never calls the OAuth get/approve
 * endpoints with the owner's session (GO-A′): Continue sends the id to the owner-only function,
 * which claims as the new bot login and returns the declared client name and redirect host.
 * The second screen shows them with the self-declared and account-wide warnings; Approve then
 * approves as the bot and follows the returned redirect. Deny on the first screen calls nothing
 * (the authorization simply expires); Deny on the second cleans up server-side. The id is never
 * logged or shown. */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getOperation } from '../../data/store.js';
import { getCurrentUserRole } from '../settings/member-management.js';
import { getConnectorApi } from './client/api.js';

export const DEFAULT_LABEL = 'Farm Assistant';
export const DEFAULT_ACCESS_LEVEL = 'look_only';

/** Accepted human members of this farm, for the required "who is this assistant for" picker. */
export function acceptedHumanMembers(operationId, members) {
  return (members || []).filter((m) => (
    m
    && (m.operationId === operationId || m.operation_id === operationId)
    && m.role !== 'bot'
    && (m.acceptedAt || m.accepted_at)
    && (m.userId || m.user_id)
  )).map((m) => ({
    user_id: m.userId || m.user_id,
    display_name: m.displayName || m.display_name || '',
    role: m.role,
  }));
}

function membersFromStore(operationId) {
  return acceptedHumanMembers(operationId, getAll('operationMembers'));
}

/** The authorization id from the hash query (or the page query, before forwarding). */
export function readAuthorizationId(loc = window.location) {
  const hashQuery = (loc.hash || '').split('?')[1] ?? '';
  return new URLSearchParams(hashQuery).get('authorization_id') || new URLSearchParams(loc.search || '').get('authorization_id') || null;
}

const ERROR_KEYS = {
  'owner-required': 'connector.errOwnerRequired',
  'label-taken': 'connector.errLabelTaken',
  'label-invalid': 'connector.errLabelInvalid',
  'authorization-unavailable': 'connector.errExpired',
  'client-not-allowed': 'connector.errClient',
  'member-required': 'connector.errMemberRequired',
  'member-invalid': 'connector.errMemberInvalid',
  'access-invalid': 'connector.errAccessInvalid',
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
    const members = await (deps.getMembers ?? membersFromStore)(operation.id);
    const label = el('input', { type: 'text', className: 'auth-input settings-input', value: DEFAULT_LABEL, maxlength: '60', 'data-testid': 'connector-approve-label' });
    const member = el('select', { className: 'auth-input settings-input', 'data-testid': 'connector-approve-member' }, [
      el('option', { value: '' }, [t('connector.memberPlaceholder')]),
      ...members.map((m) => el('option', { value: m.user_id }, [m.display_name || m.user_id])),
    ]);
    const lookOnly = el('input', { type: 'radio', name: 'connector-access-level', value: 'look_only', checked: 'true', 'data-testid': 'connector-approve-look-only' });
    const canSave = el('input', { type: 'radio', name: 'connector-access-level', value: 'can_save', 'data-testid': 'connector-approve-can-save' });
    lookOnly.checked = true;
    const status = el('div', { className: 'auth-info', 'data-testid': 'connector-approve-status' });
    const proceed = el('button', { className: 'btn btn-green btn-sm', type: 'button', 'data-testid': 'connector-continue-btn' }, [t('connector.continue')]);
    const deny = el('button', { className: 'btn btn-outline btn-sm', type: 'button', 'data-testid': 'connector-deny-btn' }, [t('connector.deny')]);
    const buttons = (...kids) => el('div', { style: { display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' } }, kids);
    const showDenied = () => {
      clear(card);
      card.appendChild(el('p', { 'data-testid': 'connector-denied' }, [t('connector.denied')]));
    };
    const showError = (target, err) => {
      target.className = 'auth-error';
      target.textContent = t(ERROR_KEYS[err?.code] ?? 'connector.errGeneric');
    };

    /** Step 2 (#653): the declared client, the warnings, then the owner's Approve or Deny. */
    const showReview = (api, reply, choice) => {
      clear(card);
      const reviewStatus = el('div', { className: 'auth-info', 'data-testid': 'connector-approve-status' });
      const approve = el('button', { className: 'btn btn-green btn-sm', type: 'button', 'data-testid': 'connector-approve-btn' }, [t('connector.approve')]);
      const denyNow = el('button', { className: 'btn btn-outline btn-sm', type: 'button', 'data-testid': 'connector-deny-btn' }, [t('connector.deny')]);
      const access = choice.accessLevel === 'can_save' ? t('connector.accessCanSave') : t('connector.accessLookOnly');
      approve.addEventListener('click', async () => {
        approve.disabled = true; denyNow.disabled = true;
        reviewStatus.className = 'auth-info'; reviewStatus.textContent = t('connector.connecting');
        try {
          const done = await api.approve(operation.id, reply.inspect_id);
          reviewStatus.textContent = t('connector.connected');
          redirect(done.redirect_url);
        } catch (err) {
          // The server ends the pending login on any failure here, so the owner starts again from the assistant.
          showError(reviewStatus, err);
          approve.remove(); denyNow.remove();
        }
      });
      denyNow.addEventListener('click', async () => {
        approve.disabled = true; denyNow.disabled = true;
        try { await api.deny(operation.id, reply.inspect_id); } catch { /* the authorization expires anyway */ }
        showDenied();
      });
      card.append(
        el('h3', { className: 'settings-section-title', 'data-testid': 'connector-review-title' }, [t('connector.reviewTitle')]),
        el('p', {}, [t('connector.reviewIntro', { farm: operation.name ?? '' })]),
        el('ul', { 'data-testid': 'connector-review-details' }, [
          el('li', { 'data-testid': 'connector-review-name' }, [t('connector.declaredName', { name: reply.client_name ?? t('connector.hostUnknown') })]),
          el('li', { 'data-testid': 'connector-review-host' }, [t('connector.declaredHost', { host: reply.redirect_host ?? t('connector.hostUnknown') })]),
          el('li', {}, [t('connector.reviewLabel', { label: choice.label })]),
          el('li', {}, [t('connector.reviewAccess', { access })]),
        ]),
        el('p', { className: 'auth-error', 'data-testid': 'connector-self-declared' }, [t('connector.selfDeclaredWarning')]),
        el('p', { 'data-testid': 'connector-account-note' }, [t('connector.accountNote')]),
        el('p', { className: 'form-hint' }, [t('connector.disconnectNote')]),
        buttons(approve, denyNow),
        reviewStatus,
      );
    };

    proceed.addEventListener('click', async () => {
      const memberUserId = member.value;
      const accessLevel = canSave.checked ? 'can_save' : 'look_only';
      if (!memberUserId) {
        status.className = 'auth-error';
        status.textContent = t('connector.errMemberRequired');
        return;
      }
      proceed.disabled = true; deny.disabled = true;
      status.className = 'auth-info'; status.textContent = t('connector.checking');
      try {
        const api = deps.api ?? await getConnectorApi();
        const choice = { operationId: operation.id, authorizationId, label: label.value, accessLevel, memberUserId };
        const reply = await api.inspect(choice);
        if (reply?.redirect_url) {
          // An owner function not yet redeployed for #653 still connects in one step.
          status.textContent = t('connector.connected');
          redirect(reply.redirect_url);
          return;
        }
        showReview(api, reply, { label: label.value.replace(/\s+/g, ' ').trim(), accessLevel });
      } catch (err) {
        showError(status, err);
        proceed.disabled = false; deny.disabled = false;
      }
    });
    // Deny on the first screen calls nothing; the authorization simply expires.
    deny.addEventListener('click', showDenied);
    card.append(
      el('p', {}, [t('connector.approveIntro', { farm: operation.name ?? '' })]),
      el('ul', {}, [
        el('li', {}, [t('connector.approvePoint1')]),
        el('li', {}, [t('connector.approvePoint2')]),
        el('li', {}, [t('connector.approvePoint3')]),
      ]),
      el('p', { 'data-testid': 'connector-approve-next' }, [t('connector.approveNext')]),
      el('label', { className: 'form-label' }, [t('connector.labelField')]),
      label,
      el('p', { className: 'form-hint', 'data-testid': 'connector-label-hint' }, [t('connector.labelHint')]),
      el('label', { className: 'form-label', style: { marginTop: 'var(--space-3)' } }, [t('connector.memberField')]),
      member,
      el('fieldset', { style: { border: '0', padding: '0', marginTop: 'var(--space-3)' }, 'data-testid': 'connector-approve-access' }, [
        el('legend', { className: 'form-label' }, [t('connector.accessLevelField')]),
        el('label', { className: 'form-hint', style: { display: 'block' } }, [lookOnly, ' ', t('connector.accessLookOnly')]),
        el('label', { className: 'form-hint', style: { display: 'block' } }, [canSave, ' ', t('connector.accessCanSave')]),
      ]),
      el('p', { 'data-testid': 'connector-account-note' }, [t('connector.accountNote')]),
      buttons(proceed, deny),
      status,
    );
  })();
}
