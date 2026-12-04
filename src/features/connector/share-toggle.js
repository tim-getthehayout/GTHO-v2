/** @file #437 PR B §6 Q-T3 — the switch, rendered on Connected assistants and on Farm Settings.
 * Both call setShareMemberNames (one write path). Hidden for anyone but owner/admin, and until
 * schema 61 is released. */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import {
  isShareMemberNamesReleased, canChangeShareMemberNames, getShareMemberNames, setShareMemberNames,
} from './client/share-member-names.js';

/** @returns {HTMLElement|null} */
export function renderShareMemberNamesToggle(role, { testid = 'connector-share-member-names' } = {}) {
  if (!isShareMemberNamesReleased() || !canChangeShareMemberNames(role)) return null;
  const status = el('div', { className: 'form-hint', 'data-testid': `${testid}-status` });
  const box = el('input', {
    type: 'checkbox',
    checked: getShareMemberNames() ? 'checked' : undefined,
    'data-testid': testid,
    onChange: () => {
      try {
        setShareMemberNames(box.checked, role);
        status.textContent = t('settings.saved');
      } catch (err) {
        box.checked = !box.checked;
        status.textContent = err.message;
      }
    },
  });
  return el('div', { className: 'settings-field', 'data-testid': `${testid}-field` }, [
    el('label', { className: 'form-label', style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)' } }, [
      box, t('connector.shareMemberNames'),
    ]),
    el('div', { className: 'form-hint' }, [t('connector.shareMemberNamesHint')]),
    status,
  ]);
}
