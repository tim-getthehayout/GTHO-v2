/**
 * @file OI-0325 R2 — the "Guided setup" menu item: first row of the desktop sidebar (with a divider
 * below it) and first button of the phone's top row. Always in the DOM, toggled with `hidden` (the
 * milkNavItem pattern), driven by the setup chat host's store. A `button` with aria-expanded and
 * aria-controls; the muted "3 of 13" line and the unread dot come from the same store.
 */
import { el } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { getSetupChatState, subscribeSetupChat, toggleSetupChat, PANEL_ID } from './setup-chat-host.js';

/**
 * @param {'sidebar' | 'phone'} variant
 * @returns {{button: HTMLElement, divider: HTMLElement | null, destroy: () => void}}
 */
export function createSetupMenuItem(variant) {
  const phone = variant === 'phone';
  const label = el('span', { className: 'setup-item-label' }, [t('onboarding.guided.menu.label')]);
  const hint = el('span', { className: 'setup-item-hint', 'data-testid': 'setup-item-hint' });
  const dot = el('span', { className: 'setup-unread-dot', 'data-testid': 'setup-unread-dot', hidden: '', role: 'img', 'aria-label': t('onboarding.guided.menu.unread') });
  const button = el('button', {
    type: 'button',
    className: phone ? 'btn btn-xs header-setup-btn' : 'dsk-nav-item dsk-setup-item',
    'data-testid': phone ? 'header-setup-item' : 'sidebar-setup-item',
    'aria-controls': PANEL_ID, 'aria-expanded': 'false', hidden: '',
    onClick: () => toggleSetupChat(),
  }, [label, hint, dot]);
  const divider = phone ? null : el('div', { className: 'dsk-setup-divider', 'data-testid': 'sidebar-setup-divider', hidden: '' });

  function paint() {
    const st = getSetupChatState();
    button.hidden = !st.visible;
    if (divider) divider.hidden = !st.visible;
    button.setAttribute('aria-expanded', st.open ? 'true' : 'false');
    button.setAttribute('aria-label', t(st.open ? 'onboarding.guided.menu.hideAria' : 'onboarding.guided.menu.openAria'));
    // Phone reads "Guided setup · 3 of 13" on one line; the sidebar puts the count on a second muted line.
    hint.textContent = st.progress ? (phone ? ' · ' : '') + t('onboarding.guided.menu.hint', { done: st.progress.done, total: st.progress.total }) : '';
    dot.hidden = !st.unread;
  }
  paint();
  const unsubscribe = subscribeSetupChat(paint);
  return { button, divider, destroy: unsubscribe };
}
