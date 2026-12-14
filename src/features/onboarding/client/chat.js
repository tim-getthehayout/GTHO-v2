/**
 * @file #437 PR D D1b-2 slice 4 — the full-screen guided setup chat (brief §3.1 hand-off, §3.3,
 * §3.4, §15 rulings 3, 5 and 7, §16 ruling 5).
 *
 * Opens full screen on phone and desktop with a "Leave for now" control (the farmer resumes from
 * Settings → Guided setup). Without a live session it is the hand-off: while the device is offline
 * or the bootstrap's operation and owner membership are not acked yet it shows "Connect to the
 * internet to start your guided setup." in place of the chat and opens the Start step on its own
 * once they are (T3); the owner then presses Start (§3.3). With a session it re-reads the
 * transcript (§15 ruling 3), streams each farmer turn (delta, tool, preview, done, error,
 * sections), shows each preview as an Approve card, and keeps the settings checklist from the
 * `sections` events with the farmer's own Keep current and Skip (T18). Codes are never shown:
 * paused reasons and refusals are plain words (messages.js). Built with el() only.
 */
import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { pausedKey, errorKey } from './messages.js';
import { renderPreviewCard } from './preview-card.js';
import { isSetupLifecycleReleased, renderFinishControl } from './setup-checklist.js';
import { createUploadFlow } from './upload-ui.js';
import { renderProfileGateCard } from '../../profile/gate-card.js';

/** §15 ruling 4: the function refuses longer farmer messages (413). */
export const MAX_MESSAGE_CHARS = 4000;
/** How often the hand-off re-checks the acks and the connection. */
export const HANDOFF_POLL_MS = 3000;

const STATE_KEYS = { answered: 'onboarding.guided.state.answered', skipped: 'onboarding.guided.state.skipped', untouched: 'onboarding.guided.state.untouched' };

/** Driver 0.4.3 brief §12: within this many pixels of the bottom the chat keeps following new messages. */
export const NEAR_NEWEST_PX = 80;

/**
 * @param {{operationId: string, api: object, onLeave?: () => void, root?: HTMLElement,
 *          host?: {onHide?: () => void, onToggleFull?: () => void, readSetup?: (force?: boolean) => Promise<object|null>,
 *                  onSetupReply?: (reply: object) => void, onAssistantDone?: () => void},
 *          isOnline?: () => boolean, isReady?: () => boolean, setTimer?: Function, clearTimer?: Function,
 *          lifecycleReleased?: number}} opts
 * #437 P6f (once 066 is released): Finish setup sits under the checklist (§17), from `setup`.
 * OI-0325: {host} puts the chat in the setup chat host's panel (see setup-chat-host.js): no dialog role of
 * its own, Full screen and Hide instead of Leave for now, setup flags through host.readSetup, and
 * host.onAssistantDone when the assistant spoke. The Q-P1 resume runs once per instance either way.
 * @returns {{close: () => void, element: HTMLElement, setFull: (full: boolean) => void}}
 */
export function openGuidedChat({
  operationId, api, onLeave, root = document.body,
  isOnline = () => globalThis.navigator?.onLine !== false, isReady = () => true,
  setTimer = (fn, ms) => setInterval(fn, ms), clearTimer = (id) => clearInterval(id), lifecycleReleased,
  host = null,
}) {
  let poll = null;
  let session = null;
  let sections = null;
  let busy = false;
  // D3a ruling 11: Add file only when the server says can_upload === true (exactly).
  let uploadInfo = { can: false, notice: false };
  let uploads = null;

  const main = el('div', { className: 'guided-chat-main', 'data-testid': 'guided-chat-main' });
  // Driver 0.4.3 brief §12, §14.3: the composer (with the upload chip) and the Finish slot sit below
  // the scroller, outside it, so they stay in view; only the thread (checklist, messages, tool line) scrolls.
  const dock = el('div', { className: 'guided-chat-dock', 'data-testid': 'guided-chat-dock' });
  // §12: follow the newest message while the farmer is at (or near) the bottom; once they scroll up
  // to read, new replies, cards, notes, errors and streamed text don't pull them back down.
  let followNewest = true;
  const distanceFromNewest = () => main.scrollHeight - main.scrollTop - main.clientHeight;
  main.addEventListener('scroll', () => { followNewest = distanceFromNewest() <= NEAR_NEWEST_PX; });
  function scrollToNewest(force = false) {
    if (!force && !followNewest) return;
    main.scrollTop = main.scrollHeight;
    followNewest = true;
  }
  const Observer = globalThis.MutationObserver;
  const follower = typeof Observer === 'function' ? new Observer(() => scrollToNewest()) : null;
  follower?.observe(main, { childList: true, subtree: true, characterData: true });
  // OI-0325: with a host the chat lives in the host's panel (Full screen and Hide replace Leave for now,
  // and the panel owns the dialog / region role); without one it is the full-screen overlay as before.
  const fullButton = host
    ? el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-fullscreen', onClick: () => host.onToggleFull?.() }, [t('onboarding.guided.menu.fullScreen')])
    : null;
  const headerButtons = host
    ? [fullButton, el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-hide', onClick: () => host.onHide?.() }, [t('onboarding.guided.menu.hide')])]
    : [el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-leave', onClick: () => { close(); onLeave?.(); } }, [t('onboarding.guided.leave')])];
  const overlay = el('div', host
    ? { className: 'guided-chat guided-chat-hosted', 'data-testid': 'guided-chat' }
    : { className: 'guided-chat', 'data-testid': 'guided-chat', role: 'dialog', 'aria-modal': 'true' }, [
    el('div', { className: 'guided-chat-header' }, [
      el('h2', { className: 'guided-chat-title' }, [t('onboarding.guided.chatTitle')]),
      el('div', { className: 'guided-chat-header-actions' }, headerButtons),
    ]),
    main,
    dock,
  ]);
  /** Host mode only: the panel's mode changed; the toggle names the other mode. */
  function setFull(full) {
    if (fullButton) fullButton.textContent = t(full ? 'onboarding.guided.menu.backToPanel' : 'onboarding.guided.menu.fullScreen');
  }

  function stopPoll() { if (poll !== null) { clearTimer(poll); poll = null; } }
  function close() { stopPoll(); follower?.disconnect(); overlay.remove(); }

  function note(key, vars) {
    return el('div', { className: 'guided-note form-hint', 'data-testid': 'guided-note', role: 'status' }, [t(key, vars)]);
  }

  // ---- hand-off (no live session) ----------------------------------------------------------
  function renderOffline() {
    clear(main);
    clear(dock);
    main.appendChild(el('div', { className: 'guided-offline', 'data-testid': 'guided-offline' }, [t('onboarding.guided.offline')]));
    if (poll === null) poll = setTimer(() => { if (isOnline() && isReady()) { stopPoll(); load(); } }, HANDOFF_POLL_MS);
  }

  function renderStart(reply, errorCode = null) {
    void host?.readSetup?.(false); // R6: a hand-off read that failed (not acked yet) is retried once the chat is reachable
    clear(main);
    clear(dock);
    const box = el('div', { className: 'guided-start', 'data-testid': 'guided-start-panel' }, [el('p', {}, [t('onboarding.guided.startIntro')])]);
    // §17.4 / §18.3 item 4 as deferred from #705 into #708 (Design ruling): the §18.7 short notice
    // sits above the Start control on the chat start screen, whichever way the farmer came in
    // (Dashboard card, Settings → Guided setup, bootstrap hand-off). Same key as Settings.
    box.appendChild(el('div', { className: 'form-hint guided-ai-notice', 'data-testid': 'guided-ai-notice-short' }, [t('onboarding.guided.aiNoticeShort')]));
    if (reply?.profile_gate) {
      // Signup hardening §6.2: confirm the email or answer the profile questions first (server's gate).
      box.appendChild(renderProfileGateCard(reply.profile_gate, { onChanged: () => load() }));
    } else if (reply?.can_start) {
      const button = el('button', { type: 'button', className: 'btn btn-green', 'data-testid': 'guided-start' }, [t('onboarding.guided.start')]);
      button.addEventListener('click', async () => {
        if (button.disabled) return;
        button.disabled = true;
        try {
          session = (await api.start(operationId)).session;
          void host?.readSetup?.(true); // R6: a started session changes can_start / session_active
          await renderChat([]);
        } catch (err) {
          renderStart(reply, err?.code);
        }
      });
      box.appendChild(button);
    } else {
      box.appendChild(note(reply?.assistant_ready === false || reply?.enabled === false ? 'onboarding.guided.error.assistantPaused' : 'onboarding.guided.cannotStart'));
    }
    if (errorCode) box.appendChild(el('div', { className: 'auth-error', 'data-testid': 'guided-error' }, [t(errorKey(errorCode))]));
    main.appendChild(box);
  }

  async function load() {
    if (!isOnline() || !isReady()) { renderOffline(); return; }
    clear(main);
    clear(dock);
    main.appendChild(note('onboarding.guided.loading'));
    let reply;
    try {
      reply = await api.sessions(operationId);
    } catch (err) {
      clear(main);
      clear(dock);
      main.appendChild(el('div', { className: 'auth-error', 'data-testid': 'guided-error' }, [t(errorKey(err?.code))]));
      return;
    }
    uploadInfo = { can: reply?.can_upload === true, notice: reply?.upload_notice_accepted === true, draft: reply?.can_draft === true, gate: reply?.profile_gate ?? null };
    session = (reply.sessions ?? []).find((s) => s.status === 'active') ?? null;
    if (!session) { renderStart(reply); return; }
    let history;
    try { history = await api.history(operationId, session.id); } catch { history = null; } // §18.4: an unread history is not an empty one; no kickoff on it.
    await renderChat(history);
  }

  // ---- the chat ------------------------------------------------------------------------------
  const checklist = el('div', { className: 'guided-checklist', 'data-testid': 'guided-checklist', style: { display: 'none' } });
  const messages = el('div', { className: 'guided-messages', 'data-testid': 'guided-messages', 'aria-live': 'polite' });
  const finishSlot = el('div', { 'data-testid': 'guided-finish-slot' });
  // OI-0325 R6: in the panel the setup flags come from the host's store (one shared read, refreshed
  // with force after an Approve, Skip or section change); standalone it is a plain api.setup call.
  async function renderFinish(force = false) {
    if (!isSetupLifecycleReleased(lifecycleReleased) || typeof api.setup !== 'function') { clear(finishSlot); return; }
    let setup;
    try { setup = host?.readSetup ? await host.readSetup(force) : await api.setup(operationId); } catch { setup = null; }
    clear(finishSlot);
    if (!setup) return;
    finishSlot.appendChild(renderFinishControl({ api, operationId, setup, onDone: (reply) => host?.onSetupReply?.(reply) }));
  }
  // The spoken count (assistant bubbles and cards) before and after a turn tells the host whether the
  // assistant said something while the panel may have been hidden (the unread dot).
  const spokenCount = () => messages.querySelectorAll('[data-testid="guided-bubble-assistant"], [data-testid="guided-preview"]').length;
  let lastSpoken = 0;
  function finishFlow() {
    const n = spokenCount();
    if (n > lastSpoken) host?.onAssistantDone?.();
    lastSpoken = n;
  }
  const toolLine = el('div', { className: 'guided-tool form-hint', 'data-testid': 'guided-tool' });
  const input = el('textarea', { className: 'auth-input guided-input', 'data-testid': 'guided-input', rows: '2', maxlength: String(MAX_MESSAGE_CHARS), placeholder: t('onboarding.guided.inputPlaceholder') });
  const sendButton = el('button', { type: 'button', className: 'btn btn-green', 'data-testid': 'guided-send' }, [t('onboarding.guided.send')]);

  // Guided setup chat polish (brief 2026-12-10, item 4b): a preview with the same label as an
  // earlier card still open on screen marks that earlier card replaced (Approve hidden, muted).
  function appendPreview(data) {
    const preview = data ?? {};
    const card = renderPreviewCard(preview, { operationId, api, onSaved, onSkipped });
    if (preview.label) {
      for (const earlier of messages.querySelectorAll('[data-testid="guided-preview"][data-state="open"]')) {
        if (earlier !== card && earlier.dataset.label === String(preview.label)) earlier.markReplaced?.();
      }
    }
    messages.appendChild(card);
  }

  function bubble(speaker, text) {
    const node = el('div', { className: `guided-bubble guided-bubble-${speaker}`, 'data-testid': `guided-bubble-${speaker}` }, [text]);
    messages.appendChild(node);
    return node;
  }

  function renderChecklist() {
    clear(checklist);
    if (!Array.isArray(sections) || !sections.length) { checklist.style.display = 'none'; return; }
    checklist.style.display = '';
    checklist.appendChild(el('div', { className: 'guided-checklist-title', style: { fontWeight: '600' } }, [t('onboarding.guided.checklistTitle')]));
    for (const s of sections) {
      const state = STATE_KEYS[s.state] ? s.state : 'untouched';
      const row = el('div', { className: 'guided-checklist-row', 'data-testid': 'guided-section', dataset: { section: s.section, state } }, [
        el('span', { className: 'guided-checklist-label' }, [t(`onboarding.guided.section.${s.section}`)]),
        el('span', { className: 'guided-checklist-state form-hint' }, [t(STATE_KEYS[state])]),
      ]);
      if (state !== 'answered') {
        row.appendChild(el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-keep-current', onClick: () => markSection(s.section, 'answered') }, [t('onboarding.guided.keepCurrent')]));
        if (state !== 'skipped') row.appendChild(el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-skip', onClick: () => markSection(s.section, 'skipped') }, [t('onboarding.guided.skip')]));
      }
      checklist.appendChild(row);
    }
  }

  async function markSection(section, state) {
    try {
      const reply = await api.settingsSection(operationId, section, state);
      if (Array.isArray(reply?.settings_sections)) sections = reply.settings_sections;
      renderChecklist();
      renderFinish(true);
    } catch (err) {
      messages.appendChild(note(errorKey(err?.code)));
    }
  }

  function onSaved(reply, cardLabel = null) {
    if (Array.isArray(reply?.settings_sections)) { sections = reply.settings_sections; renderChecklist(); }
    if (host) void renderFinish(true); // R6: the progress count and the Finish offer follow an Approve
    // Item 5 (#711 comment 4356): after a committed Approve the app asks the assistant to carry on.
    // One after-Approve turn per Approve; if a turn is in flight it is queued, never dropped.
    const label = reply?.result?.label ?? cardLabel;
    if (reply?.result?.status === 'committed') queueAfterApprove(typeof label === 'string' && label.trim() ? label : 'the card', 'approved');
  }

  // Item 6: Skip section on a settings card marked the section skipped; carry on like an Approve.
  function onSkipped(reply, cardLabel = null) {
    if (Array.isArray(reply?.settings_sections)) { sections = reply.settings_sections; renderChecklist(); }
    if (host) void renderFinish(true);
    const label = typeof cardLabel === 'string' && cardLabel.trim() ? cardLabel : 'the card';
    queueAfterApprove(label, 'skipped');
  }

  const afterApproveQueue = [];
  function queueAfterApprove(label, outcome = 'approved') {
    afterApproveQueue.push({ label, outcome });
    void drainAfterApprove();
  }
  async function drainAfterApprove() {
    if (busy || !afterApproveQueue.length) return;
    busy = true;
    sendButton.disabled = true;
    const item = afterApproveQueue.shift();
    const { label, outcome } = item;
    // D3a ruling 5: an after-upload turn rides the same queue, with after_upload:true and no text.
    const turnOptions = item.afterUpload ? { afterUpload: true } : { afterApprove: true, label, outcome };
    let answer = null;
    try {
      await api.turn(operationId, null, ({ event, data }) => {
        if (event === 'delta') {
          if (!answer) answer = bubble('assistant', '');
          answer.textContent += String(data?.text ?? '');
        } else if (event === 'tool') {
          toolLine.textContent = data?.status === 'running' ? t('onboarding.guided.working') : '';
        } else if (event === 'preview') {
          appendPreview(data);
          answer = null;
        } else if (event === 'mapping') {
          uploads?.appendMapping(data);
          answer = null;
        } else if (event === 'draft') {
          uploads?.appendDraft?.(data);
          answer = null;
        } else if (event === 'sections') {
          if (Array.isArray(data?.sections)) { sections = data.sections; renderChecklist(); }
        } else if (event === 'done') {
          if (data?.paused) messages.appendChild(note(pausedKey(data.paused)));
        } else if (event === 'error') {
          messages.appendChild(note(errorKey(data?.code)));
        }
      }, turnOptions);
    } catch (err) {
      if (err?.status) messages.appendChild(note(errorKey(err.code)));
      else messages.appendChild(note('onboarding.guided.error.generic'));
    } finally {
      toolLine.textContent = '';
      busy = false;
      sendButton.disabled = false;
      finishFlow();
    }
    // A failed after-Approve turn is not retried on its own: the card already says saved, and the
    // farmer can type. A queued later Approve still runs.
    void drainAfterApprove();
  }

  /** D3a ruling 5: after upload_done, the farmer's typed text goes as the turn, else after_upload. */
  function afterUploadTurn() {
    if (input.value.trim()) { void sendTurn(); return; }
    afterApproveQueue.push({ afterUpload: true });
    void drainAfterApprove();
  }

  async function sendTurn() {
    const text = input.value.trim();
    if (busy || !text) return;
    if (text.length > MAX_MESSAGE_CHARS) { messages.appendChild(note('onboarding.guided.error.textTooLong')); return; }
    busy = true;
    sendButton.disabled = true;
    input.value = '';
    bubble('user', text);
    let answer = null;
    let streamFailed = false;
    let failNote = null;
    try {
      await api.turn(operationId, text, ({ event, data }) => {
        if (event === 'delta') {
          if (!answer) answer = bubble('assistant', '');
          answer.textContent += String(data?.text ?? '');
        } else if (event === 'tool') {
          toolLine.textContent = data?.status === 'running' ? t('onboarding.guided.working') : '';
        } else if (event === 'preview') {
          appendPreview(data);
          answer = null;
        } else if (event === 'mapping') {
          uploads?.appendMapping(data);
          answer = null;
        } else if (event === 'draft') {
          uploads?.appendDraft?.(data);
          answer = null;
        } else if (event === 'sections') {
          if (Array.isArray(data?.sections)) { sections = data.sections; renderChecklist(); }
        } else if (event === 'done') {
          if (data?.paused) messages.appendChild(note(pausedKey(data.paused)));
        } else if (event === 'error') {
          streamFailed = true;
          failNote = messages.appendChild(note(errorKey(data?.code)));
        }
      });
    } catch (err) {
      if (err?.status) messages.appendChild(note(errorKey(err.code)));
      else { streamFailed = true; failNote = messages.appendChild(note('onboarding.guided.error.generic')); }
    } finally {
      toolLine.textContent = '';
      busy = false;
      sendButton.disabled = false;
      finishFlow();
    }
    // §15 ruling 3: after a broken stream the transcript is the record; read it back.
    if (streamFailed && session) {
      try {
        const history = await api.history(operationId, session.id);
        if (history.length) {
          clear(messages);
          for (const turn of history) bubble(turn.speaker, turn.text);
          if (failNote) messages.appendChild(failNote);
          // Slice 5: the re-read brings back the words, not the Approve cards.
          messages.appendChild(note('onboarding.guided.cardsGone'));
        }
      } catch { /* keep what is on screen */ }
    }
    // Item 5: an Approve while this turn was in flight queued its after-Approve turn.
    void drainAfterApprove();
  }

  // §18.4 client: the assistant speaks first. Once per chat open, on an empty transcript only.
  let kickoffTried = false;
  async function kickoff() {
    kickoffTried = true;
    busy = true;
    sendButton.disabled = true;
    const starting = note('onboarding.guided.starting');
    messages.appendChild(starting);
    let answer = null;
    let failed = false;
    let reloaded = false;
    try {
      await api.turn(operationId, null, ({ event, data }) => {
        if (event === 'delta') {
          if (!answer) { starting.remove(); answer = bubble('assistant', ''); }
          answer.textContent += String(data?.text ?? '');
        } else if (event === 'tool') {
          toolLine.textContent = data?.status === 'running' ? t('onboarding.guided.working') : '';
        } else if (event === 'preview') {
          appendPreview(data);
          answer = null;
        } else if (event === 'mapping') {
          uploads?.appendMapping(data);
          answer = null;
        } else if (event === 'draft') {
          uploads?.appendDraft?.(data);
          answer = null;
        } else if (event === 'sections') {
          if (Array.isArray(data?.sections)) { sections = data.sections; renderChecklist(); }
        } else if (event === 'error') {
          failed = true;
        }
      }, { kickoff: true });
    } catch (err) {
      failed = true;
      // Another tab may have started the chat: reload the history before falling back.
      if (['kickoff-not-needed', 'turn-in-progress'].includes(err?.code)) {
        try {
          const again = await api.history(operationId, session?.id);
          if (again.length) {
            starting.remove();
            for (const turn of again) bubble(turn.speaker, turn.text);
            reloaded = true;
            failed = false;
          }
        } catch { /* fall back below */ }
      }
    } finally {
      toolLine.textContent = '';
      busy = false;
      sendButton.disabled = false;
      finishFlow();
    }
    const spoke = answer || reloaded || messages.querySelector('[data-testid="guided-bubble-assistant"]');
    if (!spoke && !failed) failed = true;
    starting.remove();
    if (failed) {
      // §18.4 client 3: the plain composer and the old hint, plus one plain line. No error wall, no retry.
      messages.appendChild(note('onboarding.guided.chatIntro'));
      messages.appendChild(note('onboarding.guided.kickoffFailed'));
    }
    void drainAfterApprove();
  }

  // OI-0323 Q-P1: reopening an unfinished setup whose chat already has turns, the assistant speaks
  // first with the current settings section's card (saved values). Once per chat open or page
  // reload (one openGuidedChat call), never on a route change. The server decides whether it
  // applies (409 resume-not-needed: nothing to show), so a refusal or failure is silent.
  let resumeTried = false;
  async function resume(cardsGoneNote) {
    resumeTried = true;
    busy = true;
    sendButton.disabled = true;
    const starting = note('onboarding.guided.starting');
    messages.appendChild(starting);
    let answer = null;
    try {
      await api.turn(operationId, null, ({ event, data }) => {
        if (event === 'delta') {
          if (!answer) { starting.remove(); answer = bubble('assistant', ''); }
          answer.textContent += String(data?.text ?? '');
        } else if (event === 'tool') {
          toolLine.textContent = data?.status === 'running' ? t('onboarding.guided.working') : '';
        } else if (event === 'preview') {
          // The card itself is back on screen, so the "cards are no longer shown" line no longer fits.
          cardsGoneNote?.remove();
          appendPreview(data);
          answer = null;
        } else if (event === 'sections') {
          if (Array.isArray(data?.sections)) { sections = data.sections; renderChecklist(); }
        }
      }, { resume: true });
    } catch { /* 409 resume-not-needed, turn-in-progress, or any refusal: the chat stays as it was */
    } finally {
      starting.remove();
      toolLine.textContent = '';
      busy = false;
      sendButton.disabled = false;
      finishFlow();
    }
    void drainAfterApprove();
  }

  async function renderChat(history) {
    stopPoll();
    clear(main);
    clear(dock);
    clear(messages);
    for (const turn of history ?? []) bubble(turn.speaker, turn.text);
    // Slice 5: after a reload the earlier Approve cards are not shown again; say so plainly.
    // §18.4: an empty transcript gets the automatic kickoff instead of the "Say hello" hint.
    const autoKickoff = history !== null && history.length === 0 && !kickoffTried && typeof api.turn === 'function';
    const autoResume = !!history?.length && !resumeTried && typeof api.turn === 'function';
    const cardsGoneNote = history?.length ? messages.appendChild(note('onboarding.guided.cardsGone')) : null;
    if (!history?.length && !autoKickoff) messages.appendChild(note('onboarding.guided.chatIntro'));
    renderChecklist();
    sendButton.onclick = sendTurn;
    input.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendTurn(); } };
    main.appendChild(checklist);
    main.appendChild(messages);
    main.appendChild(toolLine);
    uploads = uploadInfo.can
      ? createUploadFlow({ operationId, api, messages, noticeAccepted: uploadInfo.notice, draftOn: uploadInfo.draft === true, afterUpload: afterUploadTurn, afterCard: (label, outcome) => queueAfterApprove(label, outcome) })
      : null;
    // Signup hardening §6.2: where Add file would be, the gate card when the server's gate says no.
    if (!uploads && uploadInfo.gate) dock.appendChild(renderProfileGateCard(uploadInfo.gate, { onChanged: () => load() }));
    dock.appendChild(el('div', { className: 'guided-compose' }, [input, ...(uploads ? [uploads.chip()] : []), sendButton]));
    // Guided chat UI ruling (Dec 10): Finish setup is a secondary action below the composer,
    // not the green primary at the top. Same control and same can_finish rule as before.
    dock.appendChild(finishSlot);
    // §14.2, §14.4 B (Tim): the whole history stays; the chat opens at the newest message.
    scrollToNewest(true);
    lastSpoken = spokenCount();
    renderFinish();
    if (autoKickoff) await kickoff();
    else if (autoResume) await resume(cardsGoneNote);
  }

  root.appendChild(overlay);
  load();
  return { close, element: overlay, setFull, scrollToNewest: () => scrollToNewest(true) };
}
