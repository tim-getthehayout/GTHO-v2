/** @file #437 PR C2 (#561, brief §7.3, Q-C3 A) — Farm Settings switch: "Share this farm's assistant
 * activity, including the values, with the GTHO team." Owner and admin only; default off; shows who
 * last changed it and when; withdrawable at any time. Saves on change. */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { canChangeOptIn, readOptIn, writeOptIn } from './client/optin.js';

function whoOf(state) {
  if (state.decidedBy && state.decidedBy === state.currentUserId) return t('connector.optIn.you');
  const member = state.decidedBy ? getAll('operationMembers').find((m) => m.userId === state.decidedBy) : null;
  return member?.displayName || t('connector.optIn.aFarmAdmin');
}

function statusText(state) {
  if (!state.decidedAt) return t('connector.optIn.neverChanged');
  return t(state.optedIn ? 'connector.optIn.lastOn' : 'connector.optIn.lastOff', {
    who: whoOf(state), when: new Date(state.decidedAt).toLocaleString(),
  });
}

/**
 * @param {string|null} role
 * @param {string} operationId
 * @param {{client?: object, testid?: string, now?: () => Date}} [deps]
 * @returns {HTMLElement|null} null for anyone but owner/admin
 */
export function renderCaptureOptInSwitch(role, operationId, deps = {}) {
  if (!operationId || !canChangeOptIn(role)) return null;
  const testid = deps.testid ?? 'connector-capture-optin';
  const status = el('div', { className: 'form-hint', 'data-testid': `${testid}-status` });
  const box = el('input', { type: 'checkbox', disabled: 'disabled', 'data-testid': testid });

  const show = (next) => {
    box.checked = next.optedIn;
    status.textContent = statusText(next);
  };
  readOptIn(operationId, deps).then((next) => { box.disabled = false; show(next); }).catch(() => {
    status.textContent = t('connector.optIn.loadFailed');
  });

  box.addEventListener('change', async () => {
    const wanted = box.checked;
    box.disabled = true;
    try {
      show(await writeOptIn(operationId, wanted, role, deps));
    } catch {
      box.checked = !wanted;
      status.textContent = t('connector.optIn.saveFailed');
    } finally {
      box.disabled = false;
    }
  });

  return el('div', { className: 'settings-field', 'data-testid': `${testid}-field` }, [
    el('label', { className: 'form-label', style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)' } }, [
      box, t('connector.optIn.label'),
    ]),
    el('div', { className: 'form-hint' }, [t('connector.optIn.hint')]),
    status,
  ]);
}
