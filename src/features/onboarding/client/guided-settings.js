/**
 * @file #437 PR D D1b-2 slice 4 — Settings → Guided setup (brief §3.1 "Start again later", §3.3,
 * §15 ruling 7). Every person of the farm sees the session list; only the owner gets Start, Extend,
 * End and the way back into the chat. While offline the card shows "Connect to the internet to
 * start your guided setup." in place of Start. Unreachable until the client releases schema 65:
 * at 64 it renders nothing and makes no request (T33).
 */
import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { isGuidedSetupReleased } from '../guided-gate.js';
import { isGuidedSetup60DayReleased } from '../../../data/schema-release.js';
import { getOnboardingApi } from './api.js';
import { errorKey } from './messages.js';
import { applySetupReply, openSetupChat, readSetup, resetSetupChat, subscribeSetupChat } from './setup-chat-host.js';
import { isSetupLifecycleReleased, renderSetupChecklist, renderFinishControl } from './setup-checklist.js';
import { renderProfileGateCard } from '../../profile/gate-card.js';

/** §16.6 / §17: the Settings start button's label by the farm's setup status. */
const START_KEYS = { in_progress: 'onboarding.guided.continueSetup', completed: 'onboarding.guided.reopen', dismissed: 'onboarding.guided.reopen' };

const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : '—');

/**
 * @param {string} operationId
 * @param {() => Promise<string|null>} getRole
 * #437 P6f (once 066 is released): the farm's setup status, the full checklist for every member
 * (read-only for non-owners), Finish for the owner, and Start labelled Start / Continue setup /
 * Set up again (Reopen, §16.5).
 * @param {{api?: object, released?: number, lifecycleReleased?: number, confirmFn?: Function, isOnline?: () => boolean, openChat?: Function, guided60Released?: boolean, guided60Ceiling?: number, guided60Held?: number[]}} [deps]
 * @returns {HTMLElement|null}
 */
export function renderGuidedSetupSection(operationId, getRole, deps = {}) {
  if (!isGuidedSetupReleased(deps.released)) return null;
  const confirmFn = deps.confirmFn ?? ((msg) => confirm(msg));
  const guided60 = deps.guided60Released ?? isGuidedSetup60DayReleased(deps.guided60Ceiling, deps.guided60Held);
  const isOnline = deps.isOnline ?? (() => globalThis.navigator?.onLine !== false);
  const openChat = deps.openChat ?? openSetupChat; // OI-0325: the one chat, in the host's panel
  const section = el('div', { className: 'card settings-card', 'data-testid': 'settings-guided-setup' });
  const body = el('div', {});
  const status = el('div', { className: 'auth-error', 'data-testid': 'guided-settings-error' });

  async function act(action, confirmKey) {
    if (confirmKey && !confirmFn(t(confirmKey))) return;
    status.textContent = '';
    try {
      const api = deps.api ?? await getOnboardingApi();
      await api[action](operationId);
    } catch (err) {
      status.textContent = t(errorKey(err?.code));
      return;
    }
    // OI-0325: Start / Set up again and End change the farm's setup flags (R6, R9): the old conversation
    // is over, and a relaunch brings the menu item back (Q-M2). Force the store read, then open.
    if (action === 'start' || action === 'end') resetSetupChat();
    if (action === 'start') {
      await readSetup({ operationId, api: deps.api ?? await getOnboardingApi(), force: true, origin: 'settings' });
      await chat();
      return;
    }
    await load();
  }

  async function setItem(itemId, state) {
    status.textContent = '';
    try {
      await (deps.api ?? await getOnboardingApi()).setupItem(operationId, itemId, state);
    } catch (err) {
      status.textContent = t(errorKey(err?.code));
      return;
    }
    await load();
  }

  async function chat() {
    const api = deps.api ?? await getOnboardingApi();
    openChat({ operationId, api });
  }

  const finishControl = async (setup) => {
    const api = deps.api ?? await getOnboardingApi();
    return renderFinishControl({ api, operationId, setup, onDone: (reply) => { applySetupReply(reply, 'settings', { api, operationId }); load(); } });
  };

  async function load() {
    clear(section);
    section.appendChild(el('h3', { className: 'settings-section-title' }, [t('onboarding.guided.settingsTitle')]));
    section.appendChild(el('div', { className: 'form-hint' }, [t('onboarding.guided.settingsIntro')]));
    section.appendChild(body);
    section.appendChild(status);
    clear(body);
    if (!isOnline()) { body.appendChild(el('div', { className: 'form-hint', 'data-testid': 'guided-settings-offline' }, [t('onboarding.guided.offline')])); return; }
    body.appendChild(el('div', { className: 'form-hint' }, [t('members.loading')]));
    let reply;
    let role;
    try {
      role = await getRole();
      const api = deps.api ?? await getOnboardingApi();
      if (!api) throw new Error('unavailable');
      reply = await api.sessions(operationId);
    } catch (err) {
      clear(body);
      body.appendChild(el('div', { className: 'form-hint', 'data-testid': 'guided-settings-unavailable' }, [t(errorKey(err?.code))]));
      return;
    }
    let setup = null;
    if (isSetupLifecycleReleased(deps.lifecycleReleased ?? deps.released)) {
      // R6: a Settings visit is an explicit read; it also refreshes the host's store (the menu item follows).
      try { setup = await readSetup({ operationId, api: deps.api ?? await getOnboardingApi(), force: true, origin: 'settings' }); } catch { setup = null; }
    }
    clear(body);
    const owner = role === 'owner';
    const sessions = reply.sessions ?? [];
    const active = sessions.find((x) => x.status === 'active');
    if (setup) {
      body.appendChild(el('div', { className: 'form-hint', 'data-testid': 'setup-status', dataset: { status: String(setup.status) } }, [
        t(`onboarding.guided.setupStatus.${setup.status}`),
      ]));
      // §18.3 items 3 and 4: when setup is not started, the order is status line, the §17.4 short
      // notice, Start (primary), checklist, sessions, Finish (secondary). Other statuses keep
      // today's order. Notice wording: §18.7 (Tim card t2129s8526 Q-G1 A).
      const notStarted = setup.status === 'not_started';
      if (notStarted) {
        body.appendChild(el('div', { className: 'form-hint guided-ai-notice', 'data-testid': 'guided-ai-notice-short' }, [t('onboarding.guided.aiNoticeShort')]));
      }
      const startAtTop = owner && notStarted && !active && reply.can_start === true;
      if (startAtTop) {
        body.appendChild(el('button', { type: 'button', className: 'btn btn-green', 'data-testid': 'guided-settings-start', onClick: () => act('start') }, [t('onboarding.guided.start')]));
      }
      body.appendChild(renderSetupChecklist(setup, { owner, onItem: (itemId, state) => setItem(itemId, state) }));
      if (owner && !notStarted) body.appendChild(await finishControl(setup));
    }
    const list = el('div', { 'data-testid': 'guided-sessions' }, sessions.length
      ? sessions.map((s) => el('div', { className: 'form-hint', 'data-testid': 'guided-session', dataset: { status: String(s.status) } }, [
        t(`onboarding.guided.sessionStatus.${['active', 'ended', 'expired'].includes(s.status) ? s.status : 'other'}`), ' · ',
        t('onboarding.guided.sessionStarted', { when: fmt(s.started_at) }), ' · ',
        s.status === 'active' ? t('onboarding.guided.sessionEnds', { when: fmt(s.expires_at) }) : t('onboarding.guided.sessionEnded', { when: fmt(s.ended_at ?? s.expires_at) }),
      ]))
      : [el('div', { className: 'form-hint', 'data-testid': 'guided-sessions-empty' }, [t('onboarding.guided.noSessions')])]);
    body.appendChild(list);
    if (owner && setup && setup.status === 'not_started') body.appendChild(await finishControl(setup));
    // §17.4 longer paragraph (Settings → Guided setup, under the session list), §18.7 wording.
    body.appendChild(el('div', { className: 'guided-ai-notice-long', 'data-testid': 'guided-ai-notice-long' }, [
      el('div', { className: 'guided-ai-notice-title' }, [t('onboarding.guided.aiNoticeLongTitle')]),
      el('p', {}, [t('onboarding.guided.aiNoticeLong1')]),
      el('p', {}, [t('onboarding.guided.aiNoticeLong2')]),
      el('p', {}, [t('onboarding.guided.aiNoticeLong3')]),
      // D3a (Q-U1 A): the upload notice, verbatim, as one paragraph here once this farm may add files.
      reply?.can_upload === true ? el('p', { 'data-testid': 'guided-ai-notice-uploads' }, [t('onboarding.guided.aiNoticeUploads')]) : null,
    ]));
    if (!owner) return;
    const buttons = el('div', { className: 'btn-row' });
    // Signup hardening §6.2: the gate card in place of Start when the server's gate says no.
    if (reply.profile_gate && !active) {
      body.appendChild(renderProfileGateCard(reply.profile_gate, { onChanged: () => load() }));
      return;
    }
    if (active) {
      buttons.appendChild(el('button', { type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'guided-open', onClick: () => chat() }, [t('onboarding.guided.open')]));
      const atMax = active.max_expires_at && Date.parse(active.expires_at) >= Date.parse(active.max_expires_at);
      if (!atMax) buttons.appendChild(el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-extend', onClick: () => act('extend') }, [t('onboarding.guided.extend')]));
      buttons.appendChild(el('button', { type: 'button', className: 'btn btn-red btn-sm', 'data-testid': 'guided-end', onClick: () => act('end', 'onboarding.guided.endConfirm') }, [t('onboarding.guided.end')]));
    } else if (reply.can_start && !(setup && setup.status === 'not_started')) {
      const startKey = START_KEYS[reply.setup_status] ?? 'onboarding.guided.start';
      buttons.appendChild(el('button', { type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'guided-settings-start', onClick: () => act('start') }, [t(startKey)]));
      if (startKey === 'onboarding.guided.reopen') body.appendChild(el('div', { className: 'form-hint', 'data-testid': 'setup-reopen-note' }, [t('onboarding.guided.reopenNote')]));
    } else if (reply.enabled === false || reply.assistant_ready === false) {
      body.appendChild(el('div', { className: 'form-hint', 'data-testid': 'guided-settings-paused' }, [t('onboarding.guided.error.assistantPaused')]));
    }
    body.appendChild(buttons);
    if (guided60 && active) {
      body.appendChild(el('div', { className: 'form-hint', 'data-testid': 'guided-open-for-60' }, [
        t('onboarding.guided.openFor60', { date: fmt(active.expires_at) }),
      ]));
    }
  }

  section.reload = load;
  // Finish or Dismiss in the panel, or an Approve there, changes what this screen shows: repaint when the
  // store gets a reply from somewhere else. Ignores its own reads; stops once Settings has been replaced.
  let seen = false;
  const unsubscribe = subscribeSetupChat(({ kind, origin }) => {
    if (section.isConnected) seen = true; else if (seen) { unsubscribe(); return; }
    if (kind === 'setup' && origin !== 'settings' && origin !== 'teardown') load();
  });
  load();
  return section;
}
