/** @file Application entry point — boot sequence per V2_APP_ARCHITECTURE.md */

import { init as initStore, setSyncAdapter, getSyncAdapter, getAll, subscribe } from './data/store.js';
import { closePaddockWindowOrphans } from './data/one-time-fixes.js';
import { CustomSync } from './data/custom-sync.js';
import { pullAllRemote, pullEntitiesStrict } from './data/pull-remote.js';
import { flushLoggerBuffer } from './data/log-flush.js';
import { enforceCacheScope, noteHydratedOperation } from './data/cache-scope.js';
import { loadLocale } from './i18n/i18n.js';
import { initTheme } from './utils/theme.js';
import { route, initRouter, requireDev } from './ui/router.js';
import { renderHeader, refreshSyncIndicator } from './ui/header.js';
import { el, clear } from './ui/dom.js';
import { showExportToast } from './ui/toast.js';
import {
  initSession, onAuthChange, getUser, logout, verifyRecoveryOtp,
  isBotLogin, refuseBotLogin, wasBotLoginRefused,
} from './features/auth/session.js';
import { renderAuthOverlay, renderChangePassword } from './features/auth/index.js';
import {
  readRecoveryArrival,
  hrefWithoutRecoverySearch,
  decideAuthScreen,
  isPasswordRecoveryPending,
  clearPasswordRecovery,
  markPasswordRecovery,
} from './features/auth/recovery.js';
import { needsOnboarding, renderOnboarding } from './features/onboarding/index.js';
import { chooseSetupScreen, isGuidedSetupReleased } from './features/onboarding/guided-gate.js';
import { renderGuidedBootstrap } from './features/onboarding/bootstrap.js';
import { getOnboardingApi } from './features/onboarding/client/api.js';
import { openSetupChat, startSetupChat, teardownSetupChat } from './features/onboarding/client/setup-chat-host.js';
import { bootstrapAcked } from './features/onboarding/client/handoff-ready.js';

/** #437 PR D §3.1: how long a sign-up waits for the guided-setup eligibility answer before the wizard. */
const GUIDED_ELIGIBILITY_TIMEOUT_MS = 5000;
import { bindOnboardingHeldRelease } from './features/onboarding/held-sync.js';
import {
  extractInviteToken, clearInviteHash, claimInviteOnArrival,
  claimPendingInviteByEmail, lookupOperationMembership,
} from './features/auth/invite-claim.js';
import { isUserProfilesReleased } from './data/schema-release.js';
import { startProfileFollowUps } from './features/profile/profile-prompt.js';
import { decideBootGate } from './features/auth/boot-gate.js';
import { decideFirstLoad, currentFirstLoadInput, startFirstLoadGate, setFirstLoadGateActive, disposeFirstLoadGate } from './features/auth/first-load.js';
import { t } from './i18n/i18n.js';
import { renderDashboard } from './features/dashboard/index.js';
import { renderEventsScreen } from './features/events/index.js';
import { renderFeedScreen, renderFeedBudgetScreen } from './features/feed/index.js';
import { renderMilkScreen } from './features/milk/index.js';
import { renderAnimalsScreen } from './features/animals/index.js';
import { renderReportsScreen, renderReportRoute, REPORT_ROUTE_KEYS } from './features/reports/index.js';
import { renderSettingsScreen } from './features/settings/index.js';
import { renderCalculationsScreen, CALCULATIONS_ROUTE } from './features/settings/calculations.js';
import { renderAssistantActivityScreen, ASSISTANT_ACTIVITY_ROUTE } from './features/connector/activity-list.js';
import { renderApprovePage } from './features/connector/approve-page.js';
import { renderAssistantReviewPage } from './features/connector/review-page.js';
import { renderTodosScreen } from './features/todos/index.js';
import { renderSurveysScreen } from './features/surveys/index.js';
import { renderFieldModeHome } from './features/field-mode/index.js';
import { renderSoilTestsScreen } from './features/amendments/soil-tests.js';
import { renderAmendmentsScreen } from './features/amendments/entry.js';
import { renderManureScreen } from './features/amendments/manure.js';
import { renderNpkPricesScreen } from './features/amendments/npk-prices.js';
import { renderHarvestScreen } from './features/harvest/index.js';
import { redirectLegacyMapRoute, redirectLegacyLocationsRoute } from './features/map/map-view.js';
import { clearSessionMapEnd } from './features/map/heat-state.js';
import { renderFeedbackScreen } from './features/feedback/index.js';
import { renderFeedQualityScreen } from './features/feed/quality.js';
import { renderDevHome } from './features/dev-mode/index.js';
import { renderEventAudit } from './features/dev-mode/audit.js';
import { renderLogsViewer } from './features/dev-mode/logs.js';
import { renderSchemaReadout } from './features/dev-mode/schema.js';
import { getFieldMode, setFieldMode, migrateUnitSystemFromLocalStorage } from './utils/preferences.js';
import { initPwa, capturePageStartControl } from './pwa/update.js';
import { maybeAnnounceAppUpdate } from './pwa/whats-new.js';

import './calcs/core.js';
import './calcs/feed-forage.js';
import './calcs/lactation.js';
import './calcs/advanced.js';
import './calcs/capacity.js';
import './calcs/survey-bale-ring.js';
import './calcs/feed-run-rate.js';
import './calcs/feed-check-plausibility.js';
import './calcs/map-heat.js';
import './calcs/bale-grazed.js';
import './calcs/bale-npk.js';
import './calcs/imported-fertility.js';

// Returning vs brand-new is the controlling worker at page start, before any registration.
capturePageStartControl();

let showAppGen = 0;
let lastRenderedUserId = null;
let appListenersBound = false;
/** While the page is visible, re-read the sync status at least this often. This timer does not pull. */
const SYNC_STATUS_REDRAW_MS = 60 * 1000;
let syncRedrawTimer = null;
let syncStatusUnsub = null;

function stopSyncRedrawTimer() {
  if (syncRedrawTimer != null) {
    clearInterval(syncRedrawTimer);
    syncRedrawTimer = null;
  }
}

function startSyncRedrawTimer() {
  if (syncRedrawTimer != null) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  syncRedrawTimer = setInterval(() => {
    refreshSyncIndicator();
  }, SYNC_STATUS_REDRAW_MS);
}

/**
 * Redraw the header button and the desktop strip after an automatic pull
 * settles. The redraw reads the current state, including a failed, offline,
 * or discarded pull.
 * @param {{ flush?: Function }|null|undefined} adapter
 */
function pullThenRedraw(adapter) {
  const target = adapter || getSyncAdapter();
  const flushed = target && typeof target.flush === 'function' ? target.flush() : Promise.resolve();
  return Promise.resolve(flushed)
    .then(() => pullAllRemote())
    .then(() => { refreshSyncIndicator(); }, (err) => {
      refreshSyncIndicator();
      throw err;
    });
}

/**
 * Push status (Syncing, Sync error, Offline, Signed out) redraws without
 * another screen render. A later account switch subscribes the new adapter.
 * @param {{ onStatusChange?: Function }|null|undefined} adapter
 */
function followAdapterStatus(adapter) {
  if (typeof syncStatusUnsub === 'function') {
    try { syncStatusUnsub(); } catch { /* the previous adapter may already be gone */ }
    syncStatusUnsub = null;
  }
  if (adapter && typeof adapter.onStatusChange === 'function') {
    const stop = adapter.onStatusChange(() => { refreshSyncIndicator(); });
    if (typeof stop === 'function') syncStatusUnsub = stop;
  }
}

async function boot() {
  // supabase-client.js rewrites a double-hash recovery URL before createClient.
  // Read the repaired URL before any await. auth-js initialize (started when
  // the client module loads) clears a clean implicit-grant hash after it
  // exchanges the tokens, and that exchange is in flight by the time boot runs.
  const recovery = readRecoveryArrival(window.location.href);
  // Theme: the inline head script already painted the right theme; this keeps it live.
  initTheme();
  await loadLocale('en');
  const app = document.getElementById('app');

  if (recovery.tokenHash && recovery.type === 'recovery') {
    await verifyRecoveryOtp(recovery.tokenHash);
    const cleaned = hrefWithoutRecoverySearch(window.location.href);
    if (cleaned !== window.location.href) {
      history.replaceState(null, '', cleaned);
    }
  }

  const inviteToken = extractInviteToken();
  const user = await initSession();
  const sessionUser = user || getUser();
  const screen = decideAuthScreen({
    recoveryType: recovery.type,
    pending: isPasswordRecoveryPending(),
    user: sessionUser,
  });

  if (screen === 'change-password') {
    showChangePassword(app);
  } else if (screen === 'app') {
    lastRenderedUserId = sessionUser.id;
    if (recovery.isChangePasswordRoute) {
      history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/`);
    }
    if (inviteToken) {
      await handleInviteClaim(app, inviteToken, sessionUser);
    } else {
      const membership = await claimIfNoMembership(sessionUser);
      if (!(await refuseIfBotMembership(app, membership))) showApp(app, memberOperationId(membership));
    }
  } else if (inviteToken) {
    showAuth(app, inviteToken, recovery.type === 'recovery' ? t('auth.recoveryLinkInvalid') : botRefusalBanner());
  } else {
    showAuth(app, undefined, recovery.type === 'recovery' ? t('auth.recoveryLinkInvalid') : botRefusalBanner());
  }

  onAuthChange(async (changedUser, event) => {
    // Writes held while signed out go out as soon as the session is back.
    // Uses the current adapter, never one captured at boot.
    if (changedUser && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED')) {
      // #478: another account's cache (and its queued writes) is wiped before
      // anything flushes under this session.
      enforceCacheScope(changedUser.id);
      getSyncAdapter()?.flush?.();
    }
    if (event === 'PASSWORD_RECOVERY' && changedUser) {
      if (!app.querySelector('[data-testid="auth-change-password"]')) {
        showChangePassword(app);
      }
      return;
    }
    // Stay on the change-password screen until it clears the recovery flag.
    // A signed-out session still falls through to the login screen.
    if (isPasswordRecoveryPending() && changedUser) return;
    if (changedUser && changedUser.id === lastRenderedUserId) return;
    lastRenderedUserId = changedUser?.id || null;
    // OI-0325 R4: sign-out and account switch close the setup chat; nothing of it reaches the next account.
    stopSetupChatPaint();
    teardownSetupChat();
    clear(app);
    if (changedUser) {
      const storedToken = sessionStorage.getItem('gtho_invite_token');
      if (storedToken) {
        sessionStorage.removeItem('gtho_invite_token');
        await handleInviteClaim(app, storedToken, changedUser);
      } else {
        const membership = await claimIfNoMembership(changedUser);
        if (!(await refuseIfBotMembership(app, membership))) showApp(app, memberOperationId(membership));
      }
    } else {
      showAuth(app, undefined, botRefusalBanner());
    }
  });
}

function showChangePassword(app) {
  const user = getUser();
  if (user) lastRenderedUserId = user.id;
  // Keep the screen across a refresh. PASSWORD_RECOVERY itself fires once.
  markPasswordRecovery();
  clear(app);
  renderChangePassword(app, () => {
    clearPasswordRecovery();
    const url = new URL(window.location.href);
    url.hash = '/';
    history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    const signedIn = getUser();
    if (signedIn) lastRenderedUserId = signedIn.id;
    clear(app);
    showApp(app);
  }, () => {
    // Cancel already signed out. Show the login screen on that signed-out session.
    lastRenderedUserId = null;
    showAuth(app);
  });
  initPwa();
}

/** The invite token kept for a same-tab return (signed-out invite landing), or null. */
function readStoredInviteToken() {
  try { return sessionStorage.getItem('gtho_invite_token'); } catch { return null; }
}

function showAuth(app, inviteToken, bannerText) {
  // Login screen in this tab: drop the session To. Not on SIGNED_IN — a reload
  // restores a stored session with that event and must keep a To picked here.
  clearSessionMapEnd();
  clearPasswordRecovery();
  clear(app);
  if (inviteToken) {
    sessionStorage.setItem('gtho_invite_token', inviteToken);
    clearInviteHash();
  }
  // The overlay paints the invite banner inside the card so a mode toggle does not wipe it.
  renderAuthOverlay(app, () => {
    // login()/signup() already notified onAuthChange, which owns boot.
    // Fallback if that listener did not start a boot for this user.
    const user = getUser();
    if (user && user.id === lastRenderedUserId) return;
    if (user) lastRenderedUserId = user.id;
    clear(app);
    showApp(app);
  }, {
    // Signup hardening §9: a signup from an invite link sends emailRedirectTo with ?invite=<token>.
    inviteToken: inviteToken || readStoredInviteToken(),
  });
  if (bannerText) {
    const errorEl = app.querySelector('[data-testid="auth-error"]');
    if (errorEl) errorEl.appendChild(el('span', {}, [bannerText]));
  }
  initPwa();
}

async function handleInviteClaim(app, token, user) {
  clearInviteHash();
  const membership = await lookupOperationMembership(user.id);
  if (await refuseIfBotMembership(app, membership)) return;
  // Signup hardening §9: by token, else (invalid or used token) the email-match claim, else the message.
  const { outcome, membership: joined } = await claimInviteOnArrival(token, user, { before: membership });

  if (outcome === 'joined') {
    showApp(app);
    setTimeout(() => showExportToast(t('members.welcomeToast'), 'invite-success-toast'), 500);
  } else if (outcome === 'email-match') {
    showApp(app, memberOperationId(joined));
    setTimeout(() => showExportToast(t('members.welcomeToast'), 'invite-success-toast'), 500);
  } else if (outcome === 'already') {
    showApp(app);
    setTimeout(() => showExportToast(t('members.alreadyMember'), 'invite-already-member-toast'), 500);
  } else {
    clear(app);
    app.appendChild(el('div', {
      className: 'invite-error-screen',
      'data-testid': 'invite-error',
      style: { padding: 'var(--space-6)', textAlign: 'center' },
    }, [
      el('h2', {}, [t('members.inviteInvalid')]),
      el('p', { style: { color: 'var(--text2)', marginTop: 'var(--space-3)' } }, [
        t('members.inviteInvalidDesc'),
      ]),
      el('button', {
        className: 'btn btn-green',
        style: { marginTop: 'var(--space-4)' },
        onClick: () => { clear(app); showApp(app); },
      }, [t('members.goToApp')]),
    ]));
  }
}

/** The login screen message after a refused connected-assistant login (#437 / #552). */
function botRefusalBanner() {
  return wasBotLoginRefused() ? t('auth.botLoginRefused') : undefined;
}

/**
 * #437 / #552: a membership pulled for this login with role `bot` means a connected
 * assistant signed in. Sign out, wipe local data and show the refusal.
 * @returns {Promise<boolean>} true when the login was refused
 */
async function refuseIfBotMembership(app, membership) {
  if (!isBotLogin(null, [membership])) return false;
  await refuseBotLogin();
  lastRenderedUserId = null;
  showAuth(app, undefined, t('auth.botLoginRefused'));
  return true;
}

/** Operation the server confirmed for this user, or null when not known (offline, error, none). */
function memberOperationId(membership) {
  return membership?.status === 'member' ? membership.operationId ?? null : null;
}

/**
 * @param {HTMLElement} app
 * @param {string|null} [activeOperationId] operation confirmed for the user, when known
 */
function showApp(app, activeOperationId = null) {
  disposeFirstLoadGate();
  const gen = ++showAppGen;
  // #478: the cache must belong to this user (and operation, when known)
  // before the store hydrates from it or onboarding is decided.
  const user = getUser();
  if (user) enforceCacheScope(user.id, activeOperationId);
  initStore();
  if (user) noteHydratedOperation(user.id, getAll('operations')[0]?.id);
  try {
    if (!sessionStorage.getItem('gtho_session_id')) {
      sessionStorage.setItem('gtho_session_id', crypto.randomUUID());
    }
  } catch { /* sessionStorage not available */ }

  const syncAdapter = new CustomSync();
  setSyncAdapter(syncAdapter);
  bindOnboardingHeldRelease(syncAdapter);
  followAdapterStatus(syncAdapter);
  closePaddockWindowOrphans();
  migrateUnitSystemFromLocalStorage();

  // Populated cache paints immediately. An empty cache is not "new user" —
  // confirm membership and hydrate operations before the wizard (OI-0191).
  // The full pull stays fire-and-forget after paint once a first pull has
  // completed (OI-0149). A new device waits on the first-load gate (#648).
  if (needsOnboarding()) {
    resolveEmptyStore(app, syncAdapter, gen);
    return;
  }

  if (gen !== showAppGen) return;
  paintApp(app, syncAdapter, gen);
}

async function claimIfNoMembership(user) {
  const membership = await lookupOperationMembership(user.id);
  if (membership.status !== 'none') return membership;
  await claimPendingInviteByEmail(user.email, user.id);
  return lookupOperationMembership(user.id);
}

async function resolveEmptyStore(app, syncAdapter, gen) {
  renderBootStatus(app, t('onboarding.checkingOperation'));
  const user = getUser();
  if (!user) {
    showAuth(app);
    return;
  }
  let membership = await lookupOperationMembership(user.id);
  if (gen !== showAppGen) return;

  if (membership.status === 'none' && user) {
    await claimPendingInviteByEmail(user.email, user.id);
    if (gen !== showAppGen) return;
    membership = await lookupOperationMembership(user.id);
    if (gen !== showAppGen) return;
  }

  if (await refuseIfBotMembership(app, membership)) return;

  if (membership.status === 'member') {
    await pullEntitiesStrict(['operations', 'operationMembers']);
    if (gen !== showAppGen) return;
    noteHydratedOperation(user.id, getAll('operations')[0]?.id);
  }

  const decision = decideBootGate({
    localOperationCount: getAll('operations').length,
    membershipStatus: membership.status,
  });

  if (decision === 'wizard') {
    // #437 PR D §3.1: guided bootstrap only once schema 65 is released and the server says guided;
    // at 64 no request is made and the four-step wizard shows unchanged.
    const screen = await chooseSetupScreen({
      api: isGuidedSetupReleased() ? await getOnboardingApi().catch(() => null) : null,
      online: globalThis.navigator?.onLine !== false,
      timeoutMs: GUIDED_ELIGIBILITY_TIMEOUT_MS,
    });
    if (gen !== showAppGen) return;
    clear(app);
    const onboardingContainer = el('div', { className: 'app-content' });
    app.appendChild(el('div', {
      className: 'boot-signed-in',
      'data-testid': 'boot-signed-in',
      style: { padding: 'var(--space-4)', textAlign: 'center', color: 'var(--text2)' },
    }, [
      el('span', {}, [t('onboarding.signedInAs', { email: user.email || '' })]),
      el('button', {
        className: 'auth-toggle',
        type: 'button',
        'data-testid': 'boot-sign-out',
        style: { marginLeft: 'var(--space-3)' },
        onClick: async () => {
          await logout();
          lastRenderedUserId = null;
          showAuth(app);
        },
      }, [t('auth.logout')]),
    ]));
    app.appendChild(onboardingContainer);
    const finish = () => {
      clear(app);
      showApp(app);
    };
    // §15 ruling 7 / OI-0325 R3: after the bootstrap the app paints and the guided chat opens in the
    // side panel (not full screen) next to it. Reached only when screen is 'guided' (schema 65).
    const handOff = async () => {
      finish();
      const api = await getOnboardingApi().catch(() => null);
      const { operationId } = bootstrapAcked({ userId: user.id });
      if (!api || !operationId) return;
      await startSetupChat({ operationId, api });
      openSetupChat({ operationId, api, full: false, isReady: () => bootstrapAcked({ userId: user.id }).ready });
    };
    if (screen === 'guided') renderGuidedBootstrap(onboardingContainer, { onComplete: handOff });
    else renderOnboarding(onboardingContainer, finish);
    return;
  }

  if (decision !== 'app') {
    renderBootBlocked(app, () => showApp(app));
    return;
  }

  paintApp(app, syncAdapter, gen);
}

function renderBootStatus(app, message) {
  clear(app);
  app.appendChild(el('div', {
    className: 'app-content',
    'data-testid': 'boot-status',
    style: { padding: 'var(--space-6)', textAlign: 'center' },
  }, [
    el('p', {}, [message]),
  ]));
  initPwa();
}

function renderBootBlocked(app, onRetry) {
  clear(app);
  app.appendChild(el('div', {
    className: 'app-content',
    'data-testid': 'boot-blocked',
    style: { padding: 'var(--space-6)', textAlign: 'center', maxWidth: '32rem', margin: '0 auto' },
  }, [
    el('p', {}, [t('onboarding.existingOperationUnconfirmed')]),
    el('button', {
      className: 'btn btn-green',
      type: 'button',
      'data-testid': 'boot-retry',
      style: { marginTop: 'var(--space-4)' },
      onClick: onRetry,
    }, [t('onboarding.retry')]),
  ]));
}

function registerAppRoutes() {
  route('#/', renderDashboard);
  route('#/field', renderFieldModeHome);
  route('#/events', renderEventsScreen);
  // OI-0265 Rd1: the Locations menu item is retired; old links land on the List view.
  route('#/locations', (c) => redirectLegacyLocationsRoute(c, renderEventsScreen));
  // OI-0263: old #/map links (bookmarks, Home Screen, intents) land on the Map view.
  route('#/map', (c) => redirectLegacyMapRoute(c, renderEventsScreen));
  route('#/feed', renderFeedScreen);
  route('#/feed-budget', renderFeedBudgetScreen);
  route('#/milk', renderMilkScreen); // #449: the page shows its own off-state when dairy is hidden
  route('#/animals', renderAnimalsScreen);
  route('#/reports', renderReportsScreen);
  // Reports hub Phase 0: one exact route per report key (`#/reports/<key>`).
  for (const key of REPORT_ROUTE_KEYS) route(`#/reports/${key}`, renderReportRoute(key));
  route('#/settings', renderSettingsScreen);
  route(CALCULATIONS_ROUTE, renderCalculationsScreen); // OI-0297 P1: every farm member, registry only
  route(ASSISTANT_ACTIVITY_ROUTE, (c) => renderAssistantActivityScreen(c)); // OI-0307: the Assistant activity list on its own screen
  // #437 PR B P2b: the OAuth approve page (owner only; GO-A′ claim-first on the server).
  route('#/oauth/consent', renderApprovePage);
  // #437 PR C2 (#561): hidden reviewer route, no menu entry; answers "Not available" unless the RPC allows it.
  route('#/assistant-activity/review', renderAssistantReviewPage);
  route('#/todos', renderTodosScreen);
  route('#/surveys', renderSurveysScreen);
  route('#/soil-tests', renderSoilTestsScreen);
  route('#/amendments', renderAmendmentsScreen);
  route('#/manure', renderManureScreen);
  route('#/npk-prices', renderNpkPricesScreen);
  route('#/harvest', renderHarvestScreen);
  route('#/feedback', renderFeedbackScreen);
  route('#/feed-quality', renderFeedQualityScreen);
  route('#/dev', requireDev(renderDevHome));
  route('#/dev/audit', requireDev(renderEventAudit));
  route('#/dev/logs', requireDev(renderLogsViewer));
  route('#/dev/schema', requireDev(renderSchemaReadout));
}

function bindAppListeners() {
  if (typeof window === 'undefined' || appListenersBound) return;
  appListenersBound = true;
  // #478: listeners are bound once, so they use the current adapter, not the
  // first session's (a sign-out retires that one).
  window.addEventListener('online', () => {
    pullThenRedraw(getSyncAdapter());
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      stopSyncRedrawTimer();
      flushLoggerBuffer({ unloading: true }).catch(() => {});
      return;
    }
    if (document.visibilityState !== 'visible') return;
    // Re-read once now. The pull, when it runs, redraws again after it settles.
    refreshSyncIndicator();
    startSyncRedrawTimer();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    pullThenRedraw(getSyncAdapter());
  });
  window.addEventListener('pagehide', () => {
    flushLoggerBuffer({ unloading: true }).catch(() => {});
  });
  startSyncRedrawTimer();
}

let stopSetupChatWait = null;
function stopSetupChatPaint() {
  if (stopSetupChatWait) { stopSetupChatWait(); stopSetupChatWait = null; }
}

/**
 * OI-0325 R6: the setup chat host reads the setup flags once at paint (and again only after an explicit
 * event), never on a route change. The farm may not be hydrated yet on a first load, so wait for it.
 */
function startSetupChatAtPaint() {
  stopSetupChatPaint();
  if (!isGuidedSetupReleased()) return;
  const begin = async (operationId) => {
    const api = await getOnboardingApi().catch(() => null);
    if (api) await startSetupChat({ operationId, api });
  };
  const operationId = getAll('operations')[0]?.id;
  if (operationId) { void begin(operationId); return; }
  const off = subscribe('operations', () => {
    const id = getAll('operations')[0]?.id;
    if (!id) return;
    stopSetupChatPaint();
    void begin(id);
  });
  stopSetupChatWait = off;
}

function paintApp(app, syncAdapter, gen) {
  clear(app);
  const urlParams = new window.URLSearchParams(window.location.search);
  if (urlParams.has('field')) {
    setFieldMode(true);
  } else if (getFieldMode()) {
    document.body.classList.add('field-mode');
  }

  const firstLoad = decideFirstLoad(currentFirstLoadInput());
  if (firstLoad === 'gate') setFirstLoadGateActive(true);
  renderHeader(app);
  startSetupChatAtPaint();
  // Signup hardening §4, §5, §7 (once 069 is released): copy signup metadata into the profile, retry a
  // profile answer saved offline, and show the one-time profile questions. Never blocks the farm app.
  if (isUserProfilesReleased()) void startProfileFollowUps({ user: getUser() });
  const content = el('main', { className: 'app-content' });
  app.appendChild(content);

  bindAppListeners();
  initPwa();
  maybeAnnounceAppUpdate();

  if (firstLoad === 'gate') {
    // #648: header stays up; do not mount the router until the first pull
    // succeeds, so nav has nowhere to go and empty-farm states cannot flash.
    startFirstLoadGate(content, syncAdapter, {
      isCurrent: () => gen === showAppGen,
      onSyncChange: refreshSyncIndicator,
      onComplete: () => {
        if (gen !== showAppGen) return;
        registerAppRoutes();
        initRouter(content);
      },
    });
    return;
  }

  registerAppRoutes();
  initRouter(content);
  // #478: every paint (also after an account switch) hydrates the full store,
  // not only the first one. Fire-and-forget once a cache / first pull exists.
  pullThenRedraw(syncAdapter);
}

boot();
