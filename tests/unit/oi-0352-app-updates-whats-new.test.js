/** @file What's new release notes and the update-banner stamp check. */
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { readMainCssSource } from '../helpers/main-css-source.js';
import { setLocale, t } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { RELEASE_NOTES, latestReleaseId } from '../../src/data/release-notes.js';
import {
  decideUpdateAction,
  needsWaitingStamp,
  readWaitingWorkerStamp,
  WAITING_STAMP_TIMEOUT_MS,
  capturePageStartControl,
  wasControlledAtPageStart,
  resetPageStartCaptureForTests,
} from '../../src/pwa/update.js';
import {
  LAST_SEEN_KEY,
  releaseSignature,
  formatReleaseDate,
  decideReleaseNotice,
  readLastSeenRelease,
  writeLastSeenRelease,
  runAppUpdateNotice,
  showAppUpdatedToast,
  maybeAnnounceAppUpdate,
  openWhatsNew,
  closeWhatsNew,
  renderWhatsNewBody,
} from '../../src/pwa/whats-new.js';
import { hideUpdateBanner, showUpdateBanner } from '../../src/pwa/banner.js';
import { resetSheetScrollLock } from '../../src/ui/sheet.js';
import { USER_LOCAL_KEYS, clearLocalUserData } from '../../src/data/cache-scope.js';
import { _reset, add } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as UserPrefEntity from '../../src/entities/user-preference.js';
import { buildStampLabel } from '../../src/ui/build-stamp.js';
import { renderHeader } from '../../src/ui/header.js';
import { renderSettingsScreen } from '../../src/features/settings/index.js';

const LOCAL = 'b2026-12-20.1200-abcdef1';
const css = readMainCssSource();
const sw = readFileSync('public/sw.js', 'utf8');
const updateSrc = readFileSync('src/pwa/update.js', 'utf8');
const whatsSrc = readFileSync('src/pwa/whats-new.js', 'utf8');
const mainSrc = readFileSync('src/main.js', 'utf8');

const HIGHLIGHT_GUARDS = [
  /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/,
  /OI-\d/,
  /#\d{2,}/,
  /\.js\b/,
  /src\//,
  /\d{4}-\d{2}-\d{2}/,
  /\bPR\b/,
];

const baseDecision = {
  localStamp: LOCAL,
  remoteStamp: LOCAL,
  hasWaitingWorker: false,
  waitingStamp: null,
  updateDismissed: false,
  isDev: false,
};

beforeAll(() => setLocale('en', en));

beforeEach(() => {
  closeWhatsNew();
  hideUpdateBanner();
  resetSheetScrollLock();
  document.body.innerHTML = '';
  document.body.className = '';
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  closeWhatsNew();
  hideUpdateBanner();
  resetSheetScrollLock();
  document.body.innerHTML = '';
});

describe('decideUpdateAction', () => {
  it('equal stamps and a waiting worker → none (the redundant banner)', () => {
    expect(decideUpdateAction({
      ...baseDecision,
      hasWaitingWorker: true,
      waitingStamp: 'b-other',
    })).toBe('none');
  });

  it('equal stamps and a waiting worker whose stamp equals local → none', () => {
    expect(decideUpdateAction({
      ...baseDecision,
      hasWaitingWorker: true,
      waitingStamp: LOCAL,
    })).toBe('none');
  });

  it('poll failed and a waiting stamp equal to local → none', () => {
    expect(decideUpdateAction({
      ...baseDecision,
      remoteStamp: null,
      hasWaitingWorker: true,
      waitingStamp: LOCAL,
    })).toBe('none');
  });

  it('poll failed and a different or unknown waiting stamp → apply-worker', () => {
    expect(decideUpdateAction({
      ...baseDecision,
      remoteStamp: null,
      hasWaitingWorker: true,
      waitingStamp: 'b-newer',
    })).toBe('apply-worker');
    expect(decideUpdateAction({
      ...baseDecision,
      remoteStamp: null,
      hasWaitingWorker: true,
      waitingStamp: null,
    })).toBe('apply-worker');
    expect(decideUpdateAction({
      ...baseDecision,
      remoteStamp: null,
      hasWaitingWorker: true,
      waitingStamp: '',
    })).toBe('apply-worker');
  });

  it('remote differs and a waiting worker → apply-worker', () => {
    expect(decideUpdateAction({
      ...baseDecision,
      remoteStamp: 'b-newer',
      hasWaitingWorker: true,
      waitingStamp: 'b-newer',
    })).toBe('apply-worker');
  });

  it('remote differs, waiting stamp equals local → reload-document', () => {
    expect(decideUpdateAction({
      ...baseDecision,
      remoteStamp: 'b-newer',
      hasWaitingWorker: true,
      waitingStamp: LOCAL,
    })).toBe('reload-document');
  });

  it('remote differs and no worker → reload-document', () => {
    expect(decideUpdateAction({
      ...baseDecision,
      remoteStamp: 'b-newer',
      hasWaitingWorker: false,
    })).toBe('reload-document');
  });

  it('dev and dismissed → none', () => {
    expect(decideUpdateAction({
      ...baseDecision,
      isDev: true,
      localStamp: 'dev',
      hasWaitingWorker: true,
      remoteStamp: 'b-newer',
    })).toBe('none');
    expect(decideUpdateAction({
      ...baseDecision,
      updateDismissed: true,
      hasWaitingWorker: true,
      remoteStamp: 'b-newer',
    })).toBe('none');
  });

  it('asks the waiting worker only when the poll has not already matched', () => {
    expect(needsWaitingStamp({
      ...baseDecision,
      hasWaitingWorker: true,
    })).toBe(false);
    expect(needsWaitingStamp({
      ...baseDecision,
      remoteStamp: null,
      hasWaitingWorker: true,
    })).toBe(true);
    expect(needsWaitingStamp({
      ...baseDecision,
      isDev: true,
      hasWaitingWorker: true,
      remoteStamp: null,
    })).toBe(false);
    expect(needsWaitingStamp({
      ...baseDecision,
      updateDismissed: true,
      hasWaitingWorker: true,
      remoteStamp: null,
    })).toBe(false);
    expect(WAITING_STAMP_TIMEOUT_MS).toBe(500);
  });
});

describe('GET_STAMP', () => {
  it('the worker replies with its stamp and still skips waiting only on SKIP_WAITING', () => {
    expect(sw).toContain("if (event.data === 'GET_STAMP' && event.ports && event.ports[0]) event.ports[0].postMessage(STAMP);");
    expect(sw).toContain("if (event.data === 'SKIP_WAITING') self.skipWaiting();");
    expect(sw.match(/skipWaiting/g)).toEqual(['skipWaiting']);
    const install = sw.slice(sw.indexOf("addEventListener('install'"), sw.indexOf("addEventListener('activate'"));
    expect(install).not.toContain('skipWaiting');
    expect(sw).toContain("fetch(req, { cache: 'reload' })");
    expect(sw).toContain('function networkFirstNavigation');
    const initAt = updateSrc.indexOf('export function initPwa()');
    expect(updateSrc.slice(initAt, initAt + 180)).toMatch(/export function initPwa\(\) \{\s*capturePageStartControl\(\);/);
    expect(updateSrc).toMatch(/state === 'installed' && navigator\.serviceWorker\.controller\) \{\s*void checkForUpdate\(\);/);
  });

  it('returns the worker stamp and caches it on that worker', async () => {
    let posts = 0;
    const worker = {
      postMessage(_data, ports) {
        posts += 1;
        ports[0].postMessage('b-from-worker');
      },
    };
    await expect(readWaitingWorkerStamp(worker)).resolves.toBe('b-from-worker');
    await expect(readWaitingWorkerStamp(worker)).resolves.toBe('b-from-worker');
    expect(posts).toBe(1);
  });

  it('a non-string reply is null and is cached', async () => {
    let posts = 0;
    const worker = {
      postMessage(_data, ports) {
        posts += 1;
        ports[0].postMessage({ stamp: 'nope' });
      },
    };
    await expect(readWaitingWorkerStamp(worker)).resolves.toBeNull();
    await expect(readWaitingWorkerStamp(worker)).resolves.toBeNull();
    expect(posts).toBe(1);
  });

  it('times out to null and does not ask that worker again', async () => {
    vi.useFakeTimers();
    let posts = 0;
    const worker = { postMessage() { posts += 1; } };
    let result = 'pending';
    const pending = readWaitingWorkerStamp(worker).then((value) => { result = value; });
    await vi.advanceTimersByTimeAsync(499);
    expect(result).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(result).toBeNull();
    await expect(readWaitingWorkerStamp(worker)).resolves.toBeNull();
    expect(posts).toBe(1);
  });

  it('a postMessage throw is null and is cached', async () => {
    let posts = 0;
    const worker = {
      postMessage() {
        posts += 1;
        throw new Error('denied');
      },
    };
    await expect(readWaitingWorkerStamp(worker)).resolves.toBeNull();
    await expect(readWaitingWorkerStamp(worker)).resolves.toBeNull();
    expect(posts).toBe(1);
  });
});

describe('release notes', () => {
  const expected = [

    {
      id: '2027-01-01',
      date: '2027-01-01',
      title: 'Recent intake on the Home event card',
      highlights: [
        'When the last feed check is less than 12 hours before the next reading or the close, the Home event card uses the event average intake instead of a rate from those few minutes.',
        "Paddock readings added when you move, open or close a stay are now dated to that stay's start or end time, not when you tapped Save.",
        "Forecast DMI by group: past dates now show the animals that were on the farm on the selected date, in the group first recorded for them, and no longer count animals that arrived later. The All groups total weight shows its unit.",
      ],
    },    {
      id: '2026-12-30',
      date: '2026-12-30',
      title: 'Trampled forage on grazing close-outs',
      highlights: [
        "When you close a grazing paddock, you can record Trampled (%) — the share of standing forage the animals trampled, as a whole number from 0 to 100. Net Nutrient Flow and the Map Data report then show the trampled-forage nutrients.",
      "Saving changes to a grazing record no longer slightly changes a height you didn't edit.",
      "Hay harvested now tells you when a harvest is dated between farm seasons or has no date.",
      "On farms with gaps between seasons, Next season now moves to the next season in Reports.",
      "A cow now shows as lactating from the day she calved in every time zone.",
      ],
    },
    {
      id: '2026-12-29',
      date: '2026-12-29',
      title: 'Sync status and update notifications',
      highlights: [
        `The sync status now updates after each refresh, and you'll see "App updated" again when more changes are added later the same day.`,
        "When your assistant can't do something you asked, your full request goes to the GTHO team and also appears in Feedback, labeled \"Assistant couldn't do\".",
        'Your Farm Assistant now gets its how-to guide from GTHO, including moving and feeding stored feed, feed checks, and moving groups, so it follows the latest guidance without being updated by hand.',
        "Restoring a backup now also restores your farm's certification standards.",
      ],
    },
    {
      id: '2026-12-28',
      date: '2026-12-28',
      title: 'Feed history, multi-page printing and map date range',
      highlights: [
        'On an event, Feed Entries and Feed Checks now both show the newest first, and show only the latest 3 until you tap Show all.',
        'Printed preg-check worksheets and certifier audit packets now include every page, not just the first.',
        "The map's date range now ends on today's date each time you open GTHO or log in.",
        "The preg-check worksheet on Animals now prints exactly the animals you're viewing, and an Include rechecks checkbox adds animals already confirmed bred that have not given birth.",
      ],
    },
    {
      id: '2026-12-27',
      date: '2026-12-27',
      title: 'Certification notes on the Season report. Batch weights follows your filters',
      highlights: [
        'The Season report now shows certification threshold callouts for the standards you turned on. These notes are advisory only and are not a certification decision.',
        'DMI by group and DMI by animal show a pasture-share note when the dates match a declared grazing season. Settings shows how many days each declared grazing season covers.',
        'On Animals, Batch weights now opens a weight sheet for the active animals that match your current filters, whether that is one group, several groups, or a search. The Weights button on each group card is gone.',
        'On a phone, the Animals filters now scroll away with the list instead of covering it.',
        'Estimate unweaned weights, now called Calf Weight Adjust, accepts decimal daily gains such as 1.5 when you type them.',
        'On Animals, filters are together at the top and every action, including Add animal, Record a birth, Assign newborn to dam, Batch weights, Calf Weight Adjust, Print preg-check worksheet, Classes, Treatments and AI Sires, is together in one row below the filters.',
        'Reports has a Certifier audit packet page. It gathers herd traceability, pasture share and grazing days, off-pasture reasons, feed batches and attestations, the supplement log, treatments, and a list of attached documents for any date range, with declared grazing seasons as quick picks, and you can print it or save it as a PDF.',
        'Update weights has Cancel at the top, so you can leave a long list without scrolling to the bottom.',
        'On Animals, an owner or admin can use Refresh past weights to update the saved average weight of past closed stays for the selected group and filters, see a preview first, and undo the newest refresh later from any device. The old Refresh past event weights row in Settings, Tools is gone because Animals is now the place to do this.',
      ],
    },
    {
      id: '2026-12-26',
      date: '2026-12-26',
      title: 'Backdated feed checks ask for a time',
      highlights: [
        'When you backdate a feed check or hay delivery, the time hint now asks you to enter a time, including AM/PM. Confirm time shows only when there is a time to confirm.',
        'The Feed & DMI report no longer lists feed that moved in, moved out, or was left as residual between the totals and DMI by group. Those lines still show on each event\'s detail.',
        'DMI by animal and DMI by group now show the percent of dry matter from pasture, plus days on pasture and days on stored feed only. Pasture dry matter is implied intake: demand minus stored feed eaten. Stored feed inventory and trace now show each batch number.',
        'Reports has a Forecast DMI by group page. It lists each group, then each animal, with weight, the dry matter percent of body weight, pregnancy, and whether she is nursing a calf. Calves sit under their mothers, with birth date and age in months. You can pick an earlier day to see that day\'s forecast.',
        'Certification standards can now be recorded in Settings, on batches, animals, treatments, and paddock windows. You can also record declared grazing seasons, a supplement log, and private certification attachments. Deleting a batch, animal, or treatment archives it, and attached files are archived, not deleted, so 5-year certification records are never silently lost.',
        'When you log feeding, you can now pick the same feed batch from more than one storage location in one save, and each place keeps its own quantity.',
        'The Animals list now shows how many animals match your filters, and shows head and records when you keep animals in composite lots.',
        'You can now adjust the saved average weight on a past group stay, one at a time from the past event, or in a date range from Settings > Tools. Each change shows the saved and proposed weight before you save.',
        'You can estimate unweaned offspring weights in bulk from daily gain. Weight history tags those weights ≈ ADG estimate.',
      ],
    },
    {
      id: '2026-12-25',
      date: '2026-12-25',
      title: 'Feed checks list hay that is left',
      highlights: [
        'A new feed pool check lists only the feed pools that still have hay at the date and time you choose. Pools already at 0 are left off. If you change the date or time, the list updates.',
        'If no pool has hay left at that time, the check says so and Save is turned off. You can still edit or delete a saved check that recorded 0.',
        'Confirm time stays hidden once the time is confirmed, and Save stays hidden while a feed warning shows Fix and Save anyway.',
        'Recovery Window days fit on a phone. Field Mode names an animal by its tag, name, or EID, and says Unnamed when none of those are set.',
        'On a small phone, Residual Height stays on the card with its unit.',
      ],
    },
    {
      id: '2026-12-24',
      date: '2026-12-24',
      title: 'Farm time zone, feed counts and reports',
      highlights: [
        'Settings → Farm settings has a Farm time zone picker. Changing it recalculates past day counts and what counts as today.',
        'Feed counts now use plural unit names when there is more than one (for example bales, lbs.).',
        'Reports has a Response view comparing earlier nitrogen, phosphorus and potassium with pasture dry matter eaten.',
        'Reports has a Hay harvested report: cuttings for each field in each season, with as-harvested weight beside dry matter.',
        'Reports is now a menu of report cards, each opening its own page. On a phone, tap More in the bottom bar to reach Reports and Settings.',
        'Reports adds Map data, DMI by group, and Stored feed inventory. Hay harvested can be saved as a spreadsheet.',
        'Reports adds a Location report for each field, and a Stored feed trace that shows where each batch was fed and which groups were there.',
        'Reports adds DMI by animal, splitting pasture and stored feed dry matter to each animal and bulk lot in the period.',
      ],
    },
    {
      id: '2026-12-23',
      date: '2026-12-23',
      title: 'Invite links open Create your account',
      highlights: [
        'An invite link now opens Create your account, so someone new can set a password and join. Someone who already has an account can switch to Log In.',
        'Assign newborn to dam is now a Field Mode tile. It stays on until you turn it off in Settings → Field Mode Modules.',
        'Record a birth lets you record a newborn from Field Mode or the Animals screen, with its dam or with no dam for now.',
        'The Animals screen has Assign newborn to dam and Record a birth beside Add animal.',
        'When a group leaves an event, the note names the paddock. Event lists use the paddock name, and animal lists and health notes use the animal name, instead of a short code. Feed that moved says moved in or moved out.',
        'On a phone, Member Management lists each person above their buttons. Roles read Owner, Admin and Team Member.',
        'An animal with records can no longer be deleted by mistake. Use Cull instead to keep its history.',
      ],
    },
    {
      id: '2026-12-20',
      date: '2026-12-20',
      title: 'Feed checks, Net Nutrient Flow and farm nutrient balance',
      highlights: [
        'On a feed check, you can tick "Mark as residual" to keep the hay you counted on that paddock. It is not counted as eaten.',
        'If a feed check and a feed delivery are recorded at the same time, the check is counted first and the delivery is added after it.',
        'While editing an event, "+ Add feed" opens Deliver Feed, so you can add feed without leaving the event.',
        'The map view is now called "Net Nutrient Flow". Its legend caption wraps, so it is no longer cut off on a computer or a phone.',
        'Net Nutrient Flow now counts fertilizer you applied and hay taken off by harvest, shows bought feed and your own hay separately, and colors paddocks from red (net loss) to green (net gain).',
        "Reports has a new \"Farm nutrient balance\" tab. It shows your farm's nutrient totals, each paddock, manure captured in confinements and not yet spread, and harvest batches not linked to a field.",
        'Manure captured in a confinement is tracked as a stockpile. When you record spreading that manure, you can use all or part of the stockpile.',
        'Settings → Connected assistants now shows your assistant link with a Copy assistant link button.',
        'Guided setup now stays open for 60 days, so you can leave and come back.',
      ],
    },
    {
      id: '2026-12-14',
      date: '2026-12-14',
      title: 'Harvest source, Record amendment and Nutrient Flow',
      highlights: [
        'A hay batch can now record its Source: Harvest, Purchase or Other.',
        'Add harvest lists all your land, with All, Pasture, Mixed-use and Crop filters.',
        '"Record amendment" lets you add more than one product at a time and splits the amount across the chosen fields by area.',
        'When a hay has no forage test, GTHO uses default nitrogen, phosphorus and potassium values for that kind of hay.',
        'Animal-unit days (AUDs) count pasture forage only. The part of a day covered by stored feed is left out.',
        'The map view popup shows the animal-unit days (AUDs) for the period next to the acreage.',
        'The Log In, Sign Up and Forgot password screens show "Need help? Email help@getthehayout.com".',
      ],
    },
    {
      id: '2026-12-13',
      date: '2026-12-13',
      title: 'Feed locations and moving groups',
      highlights: [
        'You can see and change the paddock a feed delivery was "Delivered to", including on past deliveries.',
        'The Feed screen can list feed "By batch" or "By location", with Move and Adjust at each place.',
        'Log feeding groups feed by the place it is stored.',
        'When you move a group that is still in another paddock, GTHO offers to end that earlier stay, ticked by default.',
      ],
    },
    {
      id: '2026-12-12',
      date: '2026-12-12',
      title: 'Theme choice and event nutrients',
      highlights: [
        'You can choose Light, Dark or Match device from the top bar. Your choice is remembered on this device.',
        "The event detail's nutrient breakdown shows nitrogen, phosphorus and potassium as totals, with the per-acre amount in parentheses.",
      ],
    },
  ];

  it('ships the thirteen entries newest first, with the latest id', () => {
    expect(RELEASE_NOTES).toEqual(expected);
    expect(latestReleaseId()).toBe('2027-01-01');
    const ids = RELEASE_NOTES.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (let i = 1; i < RELEASE_NOTES.length; i += 1) {
      expect(RELEASE_NOTES[i - 1].date > RELEASE_NOTES[i].date).toBe(true);
    }
    for (const entry of RELEASE_NOTES) {
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.id).toBe(entry.date);
      expect(entry.title.length).toBeGreaterThan(0);
      expect(entry.highlights.length).toBeGreaterThanOrEqual(1);
      expect(entry.highlights.length).toBeLessThanOrEqual(9);
      for (const text of [entry.title, ...entry.highlights]) {
        for (const guard of HIGHLIGHT_GUARDS) expect(text).not.toMatch(guard);
      }
    }
    const blob = JSON.stringify(RELEASE_NOTES);
    expect(blob).not.toMatch(/hatch/i);
    expect(blob).not.toContain("What's new");
    expect(blob).not.toContain('Update now');
  });

  it('formats calendar dates by splitting the string', () => {
    expect(formatReleaseDate('2026-12-20')).toBe('December 20, 2026');
    expect(formatReleaseDate('2026-01-01')).toBe('January 1, 2026');
    const start = whatsSrc.indexOf('export function formatReleaseDate');
    const end = whatsSrc.indexOf('function isReleaseKeyShape');
    expect(whatsSrc.slice(start, end)).not.toMatch(/\bDate\b/);
  });
});

describe('last-seen decision', () => {
  const releases = RELEASE_NOTES;

  it('brand-new with no key stores quietly', () => {
    expect(decideReleaseNotice({
      releases, lastSeen: null, brandNewDevice: true, storageError: false,
    })).toEqual({ action: 'silent-store', storeId: '2027-01-01' });
  });

  it('returning with no key shows the notice and stores', () => {
    expect(decideReleaseNotice({
      releases, lastSeen: null, brandNewDevice: false, storageError: false,
    })).toEqual({ action: 'notice', storeId: '2027-01-01' });
  });

  it('the same key and the same lines do nothing', () => {
    expect(decideReleaseNotice({
      releases, lastSeen: '2027-01-01', lastSeenSig: releaseSignature(releases[0]), brandNewDevice: false, storageError: false,
    })).toEqual({ action: 'none', storeId: null });
  });

  it('an older listed key shows the notice and stores', () => {
    expect(decideReleaseNotice({
      releases, lastSeen: '2026-12-14', brandNewDevice: false, storageError: false,
    })).toEqual({ action: 'notice', storeId: '2027-01-01' });
  });

  it('an unknown stored key shows the notice and stores', () => {
    expect(decideReleaseNotice({
      releases, lastSeen: 'retired-entry', brandNewDevice: false, storageError: false,
    })).toEqual({ action: 'notice', storeId: '2027-01-01' });
    expect(decideReleaseNotice({
      releases, lastSeen: '', brandNewDevice: false, storageError: false,
    })).toEqual({ action: 'notice', storeId: '2027-01-01' });
  });

  it('a newer date-shaped key stores the current latest quietly', () => {
    expect(decideReleaseNotice({
      releases, lastSeen: '2027-01-02', brandNewDevice: false, storageError: false,
    })).toEqual({ action: 'silent-store', storeId: '2027-01-01' });
    expect(decideReleaseNotice({
      releases, lastSeen: '2027-01-01b', brandNewDevice: false, storageError: false,
    })).toEqual({ action: 'silent-store', storeId: '2027-01-01' });
    expect(decideReleaseNotice({
      releases, lastSeen: '2026-12-28b', brandNewDevice: false, storageError: false,
    })).toEqual({ action: 'notice', storeId: '2027-01-01' });
    expect(decideReleaseNotice({
      releases, lastSeen: '2026-12-27b', brandNewDevice: false, storageError: false,
    })).toEqual({ action: 'notice', storeId: '2027-01-01' });
    expect(decideReleaseNotice({
      releases, lastSeen: '2026-12-19', brandNewDevice: false, storageError: false,
    })).toEqual({ action: 'notice', storeId: '2027-01-01' });
  });

  it('an empty list or a storage error does nothing', () => {
    expect(decideReleaseNotice({
      releases: [], lastSeen: null, brandNewDevice: false, storageError: false,
    })).toEqual({ action: 'none', storeId: null });
    expect(decideReleaseNotice({
      releases, lastSeen: null, brandNewDevice: false, storageError: true,
    })).toEqual({ action: 'none', storeId: null });
  });

  it('runAppUpdateNotice writes on a brand-new device and does not toast', () => {
    const shown = vi.fn();
    expect(runAppUpdateNotice({ brandNewDevice: true, showNotice: shown })).toEqual({
      action: 'silent-store', storeId: '2027-01-01',
    });
    expect(localStorage.getItem(LAST_SEEN_KEY)).toBe('2027-01-01');
    expect(shown).not.toHaveBeenCalled();
  });

  it('runAppUpdateNotice toasts once for a returning device and stores the latest id', () => {
    const shown = vi.fn();
    expect(runAppUpdateNotice({ brandNewDevice: false, showNotice: shown }).action).toBe('notice');
    expect(shown).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(LAST_SEEN_KEY)).toBe('2027-01-01');
    shown.mockClear();
    expect(runAppUpdateNotice({ brandNewDevice: false, showNotice: shown })).toEqual({
      action: 'none', storeId: null,
    });
    expect(shown).not.toHaveBeenCalled();
  });

  it('a showing banner leaves the stored key unchanged and shows no notice', () => {
    localStorage.setItem(LAST_SEEN_KEY, '2026-12-12');
    const shown = vi.fn();
    expect(runAppUpdateNotice({ bannerShowing: true, brandNewDevice: false, showNotice: shown })).toEqual({
      action: 'none', storeId: null,
    });
    expect(localStorage.getItem(LAST_SEEN_KEY)).toBe('2026-12-12');
    expect(shown).not.toHaveBeenCalled();
    showUpdateBanner({ onNow() {}, onLater() {} });
    showAppUpdatedToast();
    expect(document.querySelector('[data-testid="whats-new-updated-toast"]')).toBeNull();
    expect(document.querySelector('[data-testid="pwa-update-banner"]')).toBeTruthy();
  });

  it('dev and test skips do not write or notify', () => {
    const shown = vi.fn();
    const write = vi.fn(() => true);
    expect(runAppUpdateNotice({ isDev: true, brandNewDevice: false, showNotice: shown, writeLastSeen: write })).toEqual({
      action: 'none', storeId: null,
    });
    expect(runAppUpdateNotice({ isTest: true, brandNewDevice: false, showNotice: shown, writeLastSeen: write })).toEqual({
      action: 'none', storeId: null,
    });
    expect(shown).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('a throwing read or write shows no notice and does not throw', () => {
    expect(runAppUpdateNotice({
      brandNewDevice: false,
      readLastSeen: () => { throw new Error('read'); },
      showNotice: () => { throw new Error('should not show'); },
    })).toEqual({ action: 'none', storeId: null });
    expect(runAppUpdateNotice({
      brandNewDevice: false,
      writeLastSeen: () => { throw new Error('write'); },
      showNotice: () => { throw new Error('should not show'); },
    })).toEqual({ action: 'none', storeId: null });
    expect(() => runAppUpdateNotice({
      brandNewDevice: false,
      showNotice: () => { throw new Error('toast'); },
    })).not.toThrow();
  });
});

describe('page start and the automatic notice', () => {
  afterEach(() => {
    resetPageStartCaptureForTests();
    try { delete navigator.serviceWorker; } catch { /* prototype property stays */ }
  });

  it('captures a controlling worker once, before any later claim', () => {
    const swApi = { controller: { scriptURL: '/sw.js' } };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: swApi });
    expect(capturePageStartControl()).toBe(true);
    swApi.controller = null;
    expect(capturePageStartControl()).toBe(true);
    expect(wasControlledAtPageStart()).toBe(true);
  });

  it('no controller is a brand-new device', () => {
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { controller: null } });
    expect(capturePageStartControl()).toBe(false);
    expect(wasControlledAtPageStart()).toBe(false);
  });

  it('a throwing serviceWorker lookup is brand-new and does not throw', () => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      get() { throw new Error('blocked'); },
    });
    expect(() => capturePageStartControl()).not.toThrow();
    expect(wasControlledAtPageStart()).toBe(false);
  });

  it('the test runner does not store or toast, and main captures before boot', () => {
    maybeAnnounceAppUpdate();
    maybeAnnounceAppUpdate();
    expect(localStorage.getItem(LAST_SEEN_KEY)).toBeNull();
    expect(document.querySelector('[data-testid="whats-new-updated-toast"]')).toBeNull();
    const captureAt = mainSrc.indexOf('capturePageStartControl();');
    const bootAt = mainSrc.lastIndexOf('\nboot();');
    expect(captureAt).toBeGreaterThan(0);
    expect(captureAt).toBeLessThan(bootAt);
    expect(mainSrc).toMatch(/renderHeader\(app\);\s*startSetupChatAtPaint\(\);/);
    expect(mainSrc).toMatch(/initPwa\(\);\s*maybeAnnounceAppUpdate\(\);/);
    expect(whatsSrc).toContain("import.meta.env.MODE === 'test'");
    expect(whatsSrc).toContain("__BUILD_STAMP__ === 'dev'");
  });
});

describe("What's new dialog", () => {
  function panel() {
    return document.querySelector('[data-testid="whats-new-dialog"]');
  }

  it('shows the latest release and collapses earlier ones', () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'open';
    document.body.appendChild(trigger);
    trigger.focus();
    openWhatsNew({ trigger });

    const dialog = panel();
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('whats-new-title');
    expect(dialog.querySelector('#whats-new-title').textContent).toBe("What's new");
    const closeBtn = dialog.querySelector('[data-testid="whats-new-close"]');
    expect(closeBtn.textContent).toBe('Close');
    expect(closeBtn.getAttribute('aria-label')).toBe("Close What's new");
    expect(document.activeElement).toBe(closeBtn);

    const latest = dialog.querySelector('[data-testid="whats-new-latest"]');
    expect(latest.querySelector('details')).toBeNull();
    expect(latest.querySelector('[data-testid="whats-new-entry-2027-01-01"]')).toBeTruthy();
    expect(latest.textContent).toContain('January 1, 2027');
    expect(latest.textContent).toContain('Recent intake on the Home event card');
    expect(latest.querySelectorAll('li').length).toBe(3);
    expect(latest.textContent).toContain("Forecast DMI by group: past dates now show the animals that were on the farm on the selected date, in the group first recorded for them, and no longer count animals that arrived later. The All groups total weight shows its unit.");
    expect(latest.textContent).toContain("Paddock readings added when you move, open or close a stay are now dated to that stay's start or end time, not when you tapped Save.");
    expect(latest.textContent).toContain('event average intake');

    const earlier = dialog.querySelector('[data-testid="whats-new-earlier"]');
    expect(earlier.querySelector('h3').textContent).toBe('Earlier updates');
    const details = [...earlier.querySelectorAll('details')];
    expect(details.map((node) => node.getAttribute('data-testid'))).toEqual([
      'whats-new-entry-2026-12-30',
      'whats-new-entry-2026-12-29',
      'whats-new-entry-2026-12-28',
      'whats-new-entry-2026-12-27',
      'whats-new-entry-2026-12-26',
      'whats-new-entry-2026-12-25',
      'whats-new-entry-2026-12-24',
      'whats-new-entry-2026-12-23',
      'whats-new-entry-2026-12-20',
      'whats-new-entry-2026-12-14',
      'whats-new-entry-2026-12-13',
      'whats-new-entry-2026-12-12',
    ]);
    const dec28 = earlier.querySelector('[data-testid="whats-new-entry-2026-12-28"]');
    expect(dec28.textContent).toContain('December 28, 2026');
    expect(dec28.textContent).toContain('Feed history, multi-page printing and map date range');
    expect(dec28.querySelectorAll('li').length).toBe(4);
    expect(dec28.textContent).toContain('On an event, Feed Entries and Feed Checks now both show the newest first, and show only the latest 3 until you tap Show all.');
    expect(dec28.textContent).toContain('Printed preg-check worksheets and certifier audit packets now include every page, not just the first.');
    expect(dec28.textContent).toContain("The map's date range now ends on today's date each time you open GTHO or log in.");
    expect(dec28.textContent).toContain("The preg-check worksheet on Animals now prints exactly the animals you're viewing, and an Include rechecks checkbox adds animals already confirmed bred that have not given birth.");
    const dec27 = earlier.querySelector('[data-testid="whats-new-entry-2026-12-27"]');
    expect(dec27.textContent).toContain('December 27, 2026');
    expect(dec27.textContent).toContain('Certification notes on the Season report');
    expect(dec27.textContent).toContain('Batch weights follows your filters');
    expect(dec27.querySelectorAll('li').length).toBe(9);
    expect(dec27.textContent).toContain('The Season report now shows certification threshold callouts for the standards you turned on.');
    expect(dec27.textContent).toContain('These notes are advisory only and are not a certification decision.');
    expect(dec27.textContent).toContain('DMI by group and DMI by animal show a pasture-share note when the dates match a declared grazing season.');
    expect(dec27.textContent).toContain('On Animals, Batch weights now opens a weight sheet for the active animals that match your current filters, whether that is one group, several groups, or a search. The Weights button on each group card is gone.');
    expect(dec27.textContent).toContain('On a phone, the Animals filters now scroll away with the list instead of covering it.');
    expect(dec27.textContent).toContain('Estimate unweaned weights, now called Calf Weight Adjust, accepts decimal daily gains such as 1.5 when you type them.');
    expect(dec27.textContent).toContain('On Animals, filters are together at the top and every action, including Add animal, Record a birth, Assign newborn to dam, Batch weights, Calf Weight Adjust, Print preg-check worksheet, Classes, Treatments and AI Sires, is together in one row below the filters.');
    expect(dec27.textContent).toContain('Reports has a Certifier audit packet page.');
    expect(dec27.textContent).toContain('Update weights has Cancel at the top');
    expect(dec27.textContent).toContain('On Animals, an owner or admin can use Refresh past weights to update the saved average weight of past closed stays for the selected group and filters, see a preview first, and undo the newest refresh later from any device. The old Refresh past event weights row in Settings, Tools is gone because Animals is now the place to do this.');
    const dec26 = earlier.querySelector('[data-testid="whats-new-entry-2026-12-26"]');
    expect(dec26.textContent).toContain('December 26, 2026');
    expect(dec26.textContent).toContain('Backdated feed checks ask for a time');
    expect(dec26.querySelectorAll('li').length).toBe(9);
    expect(dec26.textContent).toContain('Certification standards can now be recorded in Settings, on batches, animals, treatments, and paddock windows.');
    expect(dec26.textContent).toContain('You can also record declared grazing seasons, a supplement log, and private certification attachments.');
    expect(dec26.textContent).toContain('attached files are archived, not deleted');
    expect(dec26.textContent).toContain('You can estimate unweaned offspring weights in bulk from daily gain.');
    expect(dec26.textContent).toContain('≈ ADG estimate');
    expect(dec26.textContent).toContain('When you log feeding, you can now pick the same feed batch from more than one storage location in one save, and each place keeps its own quantity.');
    expect(dec26.textContent).toContain('The Animals list now shows how many animals match your filters, and shows head and records when you keep animals in composite lots.');
    expect(dec26.textContent).toContain('You can now adjust the saved average weight on a past group stay, one at a time from the past event, or in a date range from Settings > Tools. Each change shows the saved and proposed weight before you save.');
    expect(dec26.textContent).toContain('When you backdate a feed check or hay delivery, the time hint now asks you to enter a time, including AM/PM. Confirm time shows only when there is a time to confirm.');
    expect(dec26.textContent).toContain('Reports has a Forecast DMI by group page.');
    for (const node of details) expect(node.open).toBe(false);
    const dec25 = earlier.querySelector('[data-testid="whats-new-entry-2026-12-25"]');
    expect(dec25.textContent).toContain('December 25, 2026');
    expect(dec25.textContent).toContain('Feed checks list hay that is left');
    expect(dec25.querySelectorAll('li').length).toBe(5);
    expect(dec25.textContent).toContain('A new feed pool check lists only the feed pools that still have hay at the date and time you choose. Pools already at 0 are left off. If you change the date or time, the list updates.');
    expect(dec25.textContent).toContain('If no pool has hay left at that time, the check says so and Save is turned off. You can still edit or delete a saved check that recorded 0.');
    const dec24 = earlier.querySelector('[data-testid="whats-new-entry-2026-12-24"]');
    expect(dec24.textContent).toContain('December 24, 2026');
    expect(dec24.textContent).toContain('Farm time zone, feed counts and reports');
    expect(dec24.textContent).toContain('Settings → Farm settings has a Farm time zone picker. Changing it recalculates past day counts and what counts as today.');
    expect(dec24.querySelectorAll('li').length).toBe(8);
    expect(dec24.textContent).toContain('Feed counts now use plural unit names when there is more than one (for example bales, lbs.).');
    expect(dec24.textContent).toContain('Reports has a Response view comparing earlier nitrogen, phosphorus and potassium with pasture dry matter eaten.');
    expect(dec24.textContent).toContain('Reports has a Hay harvested report: cuttings for each field in each season, with as-harvested weight beside dry matter.');
    expect(dec24.textContent).toContain('Reports is now a menu of report cards, each opening its own page. On a phone, tap More in the bottom bar to reach Reports and Settings.');
    expect(dialog.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(localStorage.getItem(LAST_SEEN_KEY)).toBe('2027-01-01');

    closeBtn.click();
    expect(document.getElementById('whats-new-wrap').classList.contains('open')).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('closes from the backdrop and from Escape, and returns focus only while the trigger is connected', () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    openWhatsNew({ trigger });
    document.querySelector('#whats-new-wrap .sheet-backdrop').click();
    expect(document.getElementById('whats-new-wrap').classList.contains('open')).toBe(false);
    expect(document.activeElement).toBe(trigger);

    openWhatsNew({ trigger });
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(document.getElementById('whats-new-wrap').classList.contains('open')).toBe(false);

    trigger.remove();
    openWhatsNew({ trigger });
    expect(() => closeWhatsNew()).not.toThrow();
    expect(document.getElementById('whats-new-wrap').classList.contains('open')).toBe(false);
  });

  it('opening again does not stack a second listener, and a closed Escape is a no-op', () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    openWhatsNew({ trigger });
    openWhatsNew({ trigger });
    expect(document.querySelectorAll('[data-testid="whats-new-dialog"]').length).toBe(1);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(document.getElementById('whats-new-wrap').classList.contains('open')).toBe(false);
    expect(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    }).not.toThrow();
  });

  it('an empty list says there is nothing to show, and one entry has no earlier heading', () => {
    const empty = document.createElement('div');
    empty.appendChild(renderWhatsNewBody([]));
    expect(empty.textContent).toBe('No updates to show yet.');
    const one = document.createElement('div');
    one.appendChild(renderWhatsNewBody([RELEASE_NOTES[0]]));
    expect(one.querySelector('[data-testid="whats-new-latest"]')).toBeTruthy();
    expect(one.querySelector('[data-testid="whats-new-earlier"]')).toBeNull();
    expect(one.textContent).toContain('January 1, 2027');
    expect(one.textContent).toContain('Recent intake on the Home event card');
    expect(one.textContent).toContain('event average intake');
  });

  it('opening marks the latest id seen, so the notice does not follow', () => {
    openWhatsNew({ trigger: null });
    closeWhatsNew();
    const shown = vi.fn();
    expect(runAppUpdateNotice({ brandNewDevice: false, showNotice: shown })).toEqual({
      action: 'none', storeId: null,
    });
    expect(shown).not.toHaveBeenCalled();
  });
});

describe('App updated toast', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('shows App updated with a What\'s new action for 10 seconds', () => {
    showAppUpdatedToast();
    const toast = document.querySelector('[data-testid="whats-new-updated-toast"]');
    expect(toast).toBeTruthy();
    expect(toast.textContent).toContain('App updated');
    const action = toast.querySelector('button');
    expect(action.textContent).toBe("What's new");
    vi.advanceTimersByTime(9999);
    expect(document.querySelector('[data-testid="whats-new-updated-toast"]')).toBe(toast);
    vi.advanceTimersByTime(1);
    expect(document.querySelector('[data-testid="whats-new-updated-toast"]')).toBeNull();
  });

  it('the action removes the toast and opens the dialog', () => {
    showAppUpdatedToast();
    document.querySelector('[data-testid="whats-new-updated-toast"] button').click();
    expect(document.querySelector('[data-testid="whats-new-updated-toast"]')).toBeNull();
    expect(document.querySelector('[data-testid="whats-new-dialog"]')).toBeTruthy();
    expect(localStorage.getItem(LAST_SEEN_KEY)).toBe('2027-01-01');
  });
});

describe('storage throwing', () => {
  it('getItem and setItem throws do not escape the dialog or the decision', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => readLastSeenRelease()).not.toThrow();
    expect(readLastSeenRelease()).toEqual({ error: true, value: null });
    expect(() => writeLastSeenRelease('2026-12-20')).not.toThrow();
    expect(writeLastSeenRelease('2026-12-20')).toBe(false);
    expect(() => openWhatsNew({ trigger: null })).not.toThrow();
    expect(document.querySelector('[data-testid="whats-new-dialog"]')).toBeTruthy();
    expect(() => closeWhatsNew()).not.toThrow();
    expect(() => runAppUpdateNotice({ brandNewDevice: false })).not.toThrow();
    expect(document.querySelector('[data-testid="whats-new-updated-toast"]')).toBeNull();
  });

  it('a throwing localStorage getter does not escape', () => {
    vi.stubGlobal('localStorage', new Proxy({}, {
      get() { throw new Error('no storage'); },
    }));
    expect(() => readLastSeenRelease()).not.toThrow();
    expect(readLastSeenRelease().error).toBe(true);
    expect(() => writeLastSeenRelease('2026-12-20')).not.toThrow();
    expect(writeLastSeenRelease('2026-12-20')).toBe(false);
    expect(() => openWhatsNew({ trigger: null })).not.toThrow();
    expect(() => closeWhatsNew()).not.toThrow();
    expect(() => runAppUpdateNotice({ brandNewDevice: false })).not.toThrow();
  });
});

describe('i18n and sign-out', () => {
  it('adds the What\'s new keys and leaves the update banner copy as it was', () => {
    expect(en.pwa).toEqual({
      updateReady: 'A new version of GTHO is ready.',
      updateNow: 'Update now',
      updating: 'Updating…',
      updateLater: 'Later',
    });
    expect(t('pwa.updateNow')).toBe('Update now');
    expect(en.whatsNew).toEqual({
      title: "What's new",
      close: 'Close',
      closeLabel: "Close What's new",
      earlier: 'Earlier updates',
      empty: 'No updates to show yet.',
      updated: 'App updated',
      open: "What's new",
      button: "What's new",
    });
    expect(en.settings.aboutTitle).toBe('About this app');
    expect(en.settings.versionLabel).toBe('Version');
    expect(USER_LOCAL_KEYS).not.toContain(LAST_SEEN_KEY);
  });

  it('the last-seen key survives the sign-out wipe', () => {
    localStorage.setItem(LAST_SEEN_KEY, '2026-12-20');
    localStorage.setItem('gtho_theme', 'dark');
    localStorage.setItem('gtho_last_pulled_at', '1');
    clearLocalUserData();
    expect(localStorage.getItem(LAST_SEEN_KEY)).toBe('2026-12-20');
    expect(localStorage.getItem('gtho_theme')).toBe('dark');
    expect(localStorage.getItem('gtho_last_pulled_at')).toBeNull();
  });
});

describe('header and settings entry points', () => {
  const OP = '00000000-0000-4000-8000-000000000351';
  const FARM = '00000000-0000-4000-8000-000000000352';

  beforeEach(() => {
    _reset();
    localStorage.clear();
    add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
    add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
    add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }), FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
    add('userPreferences', UserPrefEntity.create({ userId: 'u', operationId: OP }), UserPrefEntity.validate, UserPrefEntity.toSupabaseShape, 'user_preferences');
  });

  it('puts What\'s new immediately left of the build stamp', () => {
    const app = document.createElement('div');
    document.body.appendChild(app);
    renderHeader(app);
    const button = app.querySelector('[data-testid="header-whats-new"]');
    expect(button).toBeTruthy();
    expect(button.tagName).toBe('BUTTON');
    expect(button.classList.contains('header-whats-new')).toBe(true);
    expect(button.textContent).toBe("What's new");
    expect(button.nextElementSibling.getAttribute('data-testid')).toBe('header-build-stamp');
    button.click();
    expect(document.querySelector('[data-testid="whats-new-dialog"]')).toBeTruthy();
  });

  it('styles the top-bar button for desktop only, with no wrap, and hides it in field mode', () => {
    expect(css).toMatch(/\.header-whats-new \{\s*display: none;/);
    expect(css).toMatch(/@media \(min-width: 900px\) \{\s*\.header-whats-new \{ display: inline-flex; \}/);
    expect(css).toContain('body.field-mode .header-whats-new { display: none !important; }');
    expect(css).toMatch(/\.header-whats-new \{[^}]*white-space: nowrap;/);
    expect(css).toMatch(/\.header-whats-new \{[^}]*flex-shrink: 0;/);
    expect(css).toMatch(/\.header-whats-new \{[^}]*min-height: 32px;/);
    expect(css).toMatch(/\.header-right \{[^}]*flex-wrap: nowrap;/);
  });

  it('renders About this app after Sync & Data, with its own version line', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    renderSettingsScreen(container);
    const sync = container.querySelector('[data-testid="settings-sync-status"]').closest('.settings-card');
    const about = container.querySelector('[data-testid="settings-about-section"]');
    expect(sync.nextElementSibling).toBe(about);
    expect(about.querySelector('h3').textContent).toBe('About this app');
    const stamp = about.querySelector('[data-testid="settings-build-stamp"]');
    expect(stamp.classList.contains('settings-build-stamp')).toBe(true);
    expect(stamp.classList.contains('header-build-stamp')).toBe(false);
    expect(stamp.textContent).toBe(buildStampLabel());
    expect(about.textContent).toContain('Version');
    expect(about.textContent).toContain(buildStampLabel());
    const button = about.querySelector('[data-testid="settings-whats-new"]');
    expect(button.textContent).toBe("What's new");
    expect(button.classList.contains('btn')).toBe(true);
    expect(button.classList.contains('btn-outline')).toBe(true);
    expect(button.classList.contains('btn-sm')).toBe(true);
    button.click();
    expect(document.querySelector('[data-testid="whats-new-dialog"]')).toBeTruthy();
    closeWhatsNew();
    expect(document.activeElement).toBe(button);
  });

  it('keeps the settings stamp visible in the rules that hide the header stamp', () => {
    expect(css).toMatch(/\.settings-build-stamp \{\s*font-size: 11px;\s*color: var\(--text2\);/);
    expect(css).not.toMatch(/\.settings-build-stamp\s*\{[^}]*display:\s*none/);
    expect(css).not.toContain('body.field-mode .settings-build-stamp');
    const sheet = css.slice(css.indexOf("/* What's new sheet"));
    expect(sheet).toContain('background: var(--bg)');
    expect(sheet).toContain('color: var(--text)');
    expect(sheet).toContain('color: var(--text2)');
    expect(sheet).toContain('border-bottom: 1px solid var(--border)');
    expect(sheet).toContain('max-width: 560px');
    expect(sheet).toContain('max-height: 80vh');
    expect(sheet).toContain('overflow-y: auto');
    expect(sheet).toContain('#whats-new-wrap.open');
    expect(sheet).toContain('align-items: flex-end');
    expect(sheet).toContain('width: 100%');
    expect(sheet).toContain('border-bottom-left-radius: 0');
    expect(sheet).toContain('border-bottom-right-radius: 0');
    expect(sheet).toContain('body:has(.bottom-nav) [data-testid="whats-new-updated-toast"]');
    expect(sheet).toContain('bottom: calc(28px + var(--safe-bottom) + 64px) !important');
  });
});
