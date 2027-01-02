/**
 * @vitest-environment jsdom
 * OI-0369: Event paddock observations take observed_at from their paddock window boundary
 * in the farm time zone (blank = 12:00 noon), created_at stays save time, window edits
 * move aligned observations, and trample breaks observed_at ties by created_at.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { _reset, mergeRemote, getAll, getById } from '../../src/data/store.js';
import { setDefaultZone } from '../../src/calcs/primitives/time.js';
import { windowBoundaryIso, instantsEqual } from '../../src/calcs/primitives/observation-timestamp.js';
import { createObservation } from '../../src/features/events/index.js';
import { createDestinationEvent } from '../../src/features/events/wizard-shared.js';
import { applyPriorWindowEnds } from '../../src/features/events/prior-window-offer.js';
import { applyGroupWindowClosePlan } from '../../src/features/events/window-integrity.js';
import { planEditMoveTime, editMoveTime } from '../../src/features/events/edit-move-time.js';
import { setEventStart } from '../../src/features/events/event-start.js';
import { openEditPaddockWindowDialog } from '../../src/features/events/edit-paddock-window.js';
import { openCloseEventSheet } from '../../src/features/events/close.js';
import { openSubmoveOpenSheet, openSubmoveCloseSheet, openAdvanceStripSheet } from '../../src/features/events/submove.js';
import { openMoveWizard } from '../../src/features/events/move-wizard.js';
import { trampleCredit } from '../../src/calcs/primitives/trample-credit.js';
import { migrateBackupForward } from '../../src/data/backup-import.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import '../../src/calcs/survey-bale-ring.js';

setLocale('en', enLocale);

const OP = '00000000-0000-4000-8000-0000000000a1';
const FARM = '00000000-0000-4000-8000-0000000000b1';
const LOC_A = '00000000-0000-4000-8000-0000000000c1';
const LOC_B = '00000000-0000-4000-8000-0000000000c2';
const LOC_C = '00000000-0000-4000-8000-0000000000c3';
const LOC_CONF = '00000000-0000-4000-8000-0000000000c4';
const GRP_1 = '00000000-0000-4000-8000-0000000000d1';
const GRP_2 = '00000000-0000-4000-8000-0000000000d2';

function ensureSheetShells() {
  const shells = [
    ['move-wizard-sheet-wrap', 'move-wizard-sheet-panel'],
    ['close-event-sheet-wrap', 'close-event-sheet-panel'],
    ['submove-open-sheet-wrap', 'submove-open-sheet-panel'],
    ['submove-close-sheet-wrap', 'submove-close-sheet-panel'],
    ['advance-strip-sheet-wrap', 'advance-strip-sheet-panel'],
  ];
  for (const [wrapId, panelId] of shells) {
    if (!document.getElementById(wrapId)) {
      const wrap = document.createElement('div');
      wrap.id = wrapId;
      const panel = document.createElement('div');
      panel.id = panelId;
      wrap.appendChild(panel);
      document.body.appendChild(wrap);
    }
  }
}

function seedBase(extra = {}) {
  localStorage.clear();
  _reset();
  setDefaultZone('America/New_York');
  const data = {
    operations: [{ id: OP, name: 'Test Farm', timezone: 'America/New_York' }],
    farms: [{ id: FARM, operationId: OP, name: 'Home Farm' }],
    locations: [
      { id: LOC_A, operationId: OP, farmId: FARM, name: 'Paddock A', type: 'land', areaHectares: 4 },
      { id: LOC_B, operationId: OP, farmId: FARM, name: 'Paddock B', type: 'land', areaHectares: 5 },
      { id: LOC_C, operationId: OP, farmId: FARM, name: 'Paddock C', type: 'land', areaHectares: 3 },
      { id: LOC_CONF, operationId: OP, farmId: FARM, name: 'Barn Lot', type: 'confinement', areaHectares: 0.5 },
    ],
    groups: [
      { id: GRP_1, operationId: OP, name: 'Cows', headCount: 40, avgWeightKg: 550, species: 'cattle', active: true },
      { id: GRP_2, operationId: OP, name: 'Heifers', headCount: 20, avgWeightKg: 350, species: 'cattle', active: true },
    ],
    events: [],
    eventPaddockWindows: [],
    eventGroupWindows: [],
    paddockObservations: [],
    eventFeedEntries: [],
    eventFeedChecks: [],
    eventFeedCheckItems: [],
    feedTypes: [],
    ...extra,
  };
  for (const [k, v] of Object.entries(data)) {
    if (Array.isArray(v) && v.length) mergeRemote(k, v);
  }
}

describe('OI-0369: observation timestamp from paddock window', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Dec 31, 2026 at 6:26 PM America/New_York = 2026-12-31T23:26:00.000Z
    vi.setSystemTime(new Date('2026-12-31T23:26:00.000Z'));
    document.body.innerHTML = '';
    ensureSheetShells();
    seedBase();
  });

  afterEach(() => {
    vi.useRealTimers();
    setDefaultZone('UTC');
    document.body.innerHTML = '';
  });

  it('9. DST & blank=noon: exact UTC instants in America/New_York regardless of process TZ', () => {
    expect(windowBoundaryIso({ dateOpened: '2026-11-01', timeOpened: '09:00' }, 'open', { tz: 'America/New_York' }))
      .toBe('2026-11-01T14:00:00.000Z');
    expect(windowBoundaryIso({ dateOpened: '2026-10-31', timeOpened: '09:00' }, 'open', { tz: 'America/New_York' }))
      .toBe('2026-10-31T13:00:00.000Z');
    expect(windowBoundaryIso({ dateOpened: '2026-11-01', timeOpened: '21:30' }, 'open', { tz: 'America/New_York' }))
      .toBe('2026-11-02T02:30:00.000Z');
    // Blank time = 12:00 noon farm time
    const blankIso = windowBoundaryIso({ dateOpened: '2026-12-31', timeOpened: null }, 'open', { tz: 'America/New_York' });
    const noonIso = windowBoundaryIso({ dateOpened: '2026-12-31', timeOpened: '12:00' }, 'open', { tz: 'America/New_York' });
    expect(blankIso).toBe('2026-12-31T17:00:00.000Z');
    expect(instantsEqual(blankIso, noonIso)).toBe(true);
    expect(instantsEqual('2026-12-31T16:00:00.000Z', '2026-12-31T11:00:00-05:00')).toBe(true);
  });

  it('createObservation ignores any observedAt passed inside fields', () => {
    createObservation(OP, LOC_A, 'open', '00000000-0000-4000-8000-0000000000f1', '2026-12-31T16:00:00.000Z', {
      observedAt: '2026-12-31T23:26:00.000Z',
      forageHeightCm: 25,
    });
    const obs = getAll('paddockObservations')[0];
    expect(obs.observedAt).toBe('2026-12-31T16:00:00.000Z');
    expect(obs.createdAt).toBe('2026-12-31T23:26:00.000Z');
    expect(obs.forageHeightCm).toBe(25);
  });

  it('2. Place / createDestinationEvent: backdated single & multi paddocks, skips confinement and no_pasture', () => {
    const res = createDestinationEvent({
      state: { destFarmId: FARM, locationIds: [LOC_A, LOC_B], noPasture: false },
      operationId: OP,
      farmId: FARM,
      dateIn: '2026-12-28',
      timeIn: '08:30',
      groupSnapshots: [{ groupId: GRP_1, headCount: 40, avgWeightKg: 550 }],
      preGrazeValues: { forageHeightCm: 22 },
      sourceEventId: null,
    });
    expect(res.newPWs).toHaveLength(2);
    const obs = getAll('paddockObservations');
    expect(obs).toHaveLength(2);
    for (const o of obs) {
      expect(o.type).toBe('open');
      expect(o.observedAt).toBe('2026-12-28T13:30:00.000Z');
      expect(o.createdAt).toBe('2026-12-31T23:26:00.000Z');
    }

    // Confinement (preGrazeValues: null) and noPasture skip observation
    createDestinationEvent({
      state: { destFarmId: FARM, locationIds: [LOC_CONF], noPasture: false },
      operationId: OP,
      farmId: FARM,
      dateIn: '2026-12-28',
      timeIn: '08:30',
      groupSnapshots: [{ groupId: GRP_2, headCount: 20, avgWeightKg: 350 }],
      preGrazeValues: null,
      sourceEventId: null,
    });
    createDestinationEvent({
      state: { destFarmId: FARM, locationIds: [LOC_C], noPasture: true },
      operationId: OP,
      farmId: FARM,
      dateIn: '2026-12-28',
      timeIn: '08:30',
      groupSnapshots: [{ groupId: GRP_2, headCount: 20, avgWeightKg: 350 }],
      preGrazeValues: {},
      sourceEventId: null,
    });
    expect(getAll('paddockObservations')).toHaveLength(2);
  });

  it('1. Backdated Move: source close & dest open both get Move time, createdAt stays save time', () => {
    const srcEvt = { id: '00000000-0000-4000-8000-000000001001', operationId: OP, farmId: FARM, dateIn: '2026-12-29', timeIn: '09:00', dateOut: null, timeOut: null };
    const srcPw = { id: '00000000-0000-4000-8000-000000001002', operationId: OP, eventId: srcEvt.id, locationId: LOC_A, dateOpened: '2026-12-29', timeOpened: '09:00', dateClosed: null, timeClosed: null, areaPct: 100 };
    const srcGw = { id: '00000000-0000-4000-8000-000000001003', operationId: OP, eventId: srcEvt.id, groupId: GRP_1, dateJoined: '2026-12-29', timeJoined: '09:00', dateLeft: null, timeLeft: null, headCount: 40, avgWeightKg: 550 };
    seedBase({ events: [srcEvt], eventPaddockWindows: [srcPw], eventGroupWindows: [srcGw] });

    openMoveWizard(srcEvt, OP, FARM);
    // Step 1: choose New event -> Next
    document.querySelector('[data-testid="move-wizard-dest-new"]')?.click();
    document.querySelector('[data-testid="move-wizard-step-1-next"]').click();
    // Step 2: select Paddock B -> Next
    document.querySelector(`[data-testid="location-picker-item-${LOC_B}"]`).click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();

    // Step 3: set date out = 2026-12-31, time out = 11:00
    const dateOut = document.querySelector('[data-testid="move-wizard-date-out"]');
    const timeOut = document.querySelector('[data-testid="move-wizard-time-out"]');
    dateOut.value = '2026-12-31';
    dateOut.dispatchEvent(new Event('input', { bubbles: true }));
    dateOut.dispatchEvent(new Event('change', { bubbles: true }));
    timeOut.value = '11:00';
    timeOut.dispatchEvent(new Event('input', { bubbles: true }));
    timeOut.dispatchEvent(new Event('change', { bubbles: true }));

    // Go Back and forward, confirm final linked time is preserved
    const backBtn = [...document.querySelectorAll('#move-wizard-sheet-panel button')].find((b) => /back/i.test(b.textContent || ''));
    backBtn.click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();

    const confirmBtn = document.querySelector('[data-testid="move-wizard-save"]');
    confirmBtn.click();

    const closeObs = getAll('paddockObservations').find((o) => o.sourceId === srcPw.id && o.type === 'close');
    const openObs = getAll('paddockObservations').find((o) => o.locationId === LOC_B && o.type === 'open');
    expect(closeObs).toBeTruthy();
    expect(openObs).toBeTruthy();
    expect(closeObs.observedAt).toBe('2026-12-31T16:00:00.000Z');
    expect(openObs.observedAt).toBe('2026-12-31T16:00:00.000Z');
    expect(closeObs.createdAt).toBe('2026-12-31T23:26:00.000Z');
    expect(openObs.createdAt).toBe('2026-12-31T23:26:00.000Z');
  });

  it('3. Standalone close: backdated close stamps close obs with close time; earlier closed window keeps its own', () => {
    const evt = { id: '00000000-0000-4000-8000-000000002001', operationId: OP, farmId: FARM, dateIn: '2026-12-25', timeIn: '08:00', dateOut: null, timeOut: null };
    const pwClosed = { id: '00000000-0000-4000-8000-000000002002', operationId: OP, eventId: evt.id, locationId: LOC_A, dateOpened: '2026-12-25', timeOpened: '08:00', dateClosed: '2026-12-27', timeClosed: '10:00', areaPct: 100 };
    const pwOpen = { id: '00000000-0000-4000-8000-000000002003', operationId: OP, eventId: evt.id, locationId: LOC_B, dateOpened: '2026-12-27', timeOpened: '10:00', dateClosed: null, timeClosed: null, areaPct: 100 };
    const gw = { id: '00000000-0000-4000-8000-000000002004', operationId: OP, eventId: evt.id, groupId: GRP_1, dateJoined: '2026-12-25', timeJoined: '08:00', dateLeft: null, timeLeft: null, headCount: 40, avgWeightKg: 550 };
    const earlyCloseObs = { id: '00000000-0000-4000-8000-000000002005', operationId: OP, locationId: LOC_A, source: 'event', sourceId: pwClosed.id, type: 'close', observedAt: '2026-12-27T15:00:00.000Z', createdAt: '2026-12-27T15:05:00.000Z' };
    seedBase({ events: [evt], eventPaddockWindows: [pwClosed, pwOpen], eventGroupWindows: [gw], paddockObservations: [earlyCloseObs] });

    openCloseEventSheet(evt, OP);
    document.querySelector('[data-testid="close-event-date-out"]').value = '2026-12-30';
    document.querySelector('[data-testid="close-event-time-out"]').value = '14:00';
    document.querySelector('[data-testid="close-event-save"]').click();

    const newCloseObs = getAll('paddockObservations').find((o) => o.sourceId === pwOpen.id && o.type === 'close');
    expect(newCloseObs.observedAt).toBe('2026-12-30T19:00:00.000Z');
    expect(newCloseObs.createdAt).toBe('2026-12-31T23:26:00.000Z');
    expect(getById('paddockObservations', earlyCloseObs.id).observedAt).toBe('2026-12-27T15:00:00.000Z');
  });

  it('4. Prior-window offer & clamping: auto-close stamps close time and clamps move matching close obs only', () => {
    const evt = { id: '00000000-0000-4000-8000-000000003001', operationId: OP, farmId: FARM, dateIn: '2026-12-20', timeIn: '08:00', dateOut: null, timeOut: null };
    const pwOpen = { id: '00000000-0000-4000-8000-000000003002', operationId: OP, eventId: evt.id, locationId: LOC_A, dateOpened: '2026-12-20', timeOpened: '08:00', dateClosed: null, timeClosed: null, areaPct: 100 };
    const pwClamp = { id: '00000000-0000-4000-8000-000000003003', operationId: OP, eventId: evt.id, locationId: LOC_B, dateOpened: '2026-12-20', timeOpened: '08:00', dateClosed: '2026-12-30', timeClosed: '16:00', areaPct: 100 };
    const gw = { id: '00000000-0000-4000-8000-000000003004', operationId: OP, eventId: evt.id, groupId: GRP_1, dateJoined: '2026-12-20', timeJoined: '08:00', dateLeft: null, timeLeft: null, headCount: 40, avgWeightKg: 550 };
    const obsMatch = { id: '00000000-0000-4000-8000-000000003005', operationId: OP, locationId: LOC_B, source: 'event', sourceId: pwClamp.id, type: 'close', observedAt: '2026-12-30T21:00:00.000Z', createdAt: '2026-12-30T21:01:00.000Z' };
    const obsMismatch = { id: '00000000-0000-4000-8000-000000003006', operationId: OP, locationId: LOC_B, source: 'event', sourceId: pwClamp.id, type: 'close', observedAt: '2026-12-30T23:00:00.000Z', createdAt: '2026-12-30T23:01:00.000Z' };
    seedBase({
      events: [evt],
      eventPaddockWindows: [pwOpen, pwClamp],
      eventGroupWindows: [gw],
      paddockObservations: [obsMatch, obsMismatch],
    });

    applyPriorWindowEnds([gw], '2026-12-29', '11:00', { operationId: OP });

    const autoCloseObs = getAll('paddockObservations').find((o) => o.sourceId === pwOpen.id && o.type === 'close');
    expect(autoCloseObs.observedAt).toBe('2026-12-29T16:00:00.000Z');
    expect(getById('paddockObservations', obsMatch.id).observedAt).toBe('2026-12-29T16:00:00.000Z');
    expect(getById('paddockObservations', obsMismatch.id).observedAt).toBe('2026-12-30T23:00:00.000Z');

    // Also verify window-integrity applyGroupWindowClosePlan paddockClamps
    const pw2 = { id: '00000000-0000-4000-8000-000000003007', operationId: OP, eventId: evt.id, locationId: LOC_C, dateOpened: '2026-12-20', timeOpened: '08:00', dateClosed: '2026-12-30', timeClosed: '10:00', areaPct: 100 };
    const obsWi = { id: '00000000-0000-4000-8000-000000003008', operationId: OP, locationId: LOC_C, source: 'event', sourceId: pw2.id, type: 'close', observedAt: '2026-12-30T15:00:00.000Z', createdAt: '2026-12-30T15:01:00.000Z' };
    mergeRemote('eventPaddockWindows', [pw2]);
    mergeRemote('paddockObservations', [obsWi]);
    applyGroupWindowClosePlan({ toClose: [], toClamp: [], toReview: [] }, '2026-12-28', '09:00', { paddockClamps: [pw2] });
    expect(getById('paddockObservations', obsWi.id).observedAt).toBe('2026-12-28T14:00:00.000Z');
  });

  it('5. Sub-moves and strips: open, close, advance strip, end strip early each use own boundary', () => {
    const evt = { id: '00000000-0000-4000-8000-000000004001', operationId: OP, farmId: FARM, dateIn: '2026-12-20', timeIn: '08:00', dateOut: null, timeOut: null };
    const pwStrip = {
      id: '00000000-0000-4000-8000-000000004002', operationId: OP, eventId: evt.id, locationId: LOC_A,
      dateOpened: '2026-12-20', timeOpened: '08:00', dateClosed: null, timeClosed: null,
      isStripGraze: true, stripGroupId: '00000000-0000-4000-8000-000000004099', areaPct: 25,
    };
    seedBase({ events: [evt], eventPaddockWindows: [pwStrip] });

    // Advance strip: close strip 1 at Dec 22 15:00, open strip 2 at Dec 23 09:00
    openAdvanceStripSheet(evt, OP);
    const dates = [...document.querySelectorAll('#advance-strip-sheet-panel input[type="date"]')];
    const times = [...document.querySelectorAll('#advance-strip-sheet-panel input[type="time"]')];
    dates[0].value = '2026-12-22';
    times[0].value = '15:00';
    dates[1].value = '2026-12-23';
    times[1].value = '09:00';
    const advBtn = [...document.querySelectorAll('#advance-strip-sheet-panel button')].find((b) => b.dataset.testid !== 'advance-strip-end-early' && /advance/i.test(b.textContent || ''));
    advBtn.click();

    const strip1CloseObs = getAll('paddockObservations').find((o) => o.sourceId === pwStrip.id && o.type === 'close');
    const strip2Pw = getAll('eventPaddockWindows').find((w) => w.id !== pwStrip.id);
    const strip2OpenObs = getAll('paddockObservations').find((o) => o.sourceId === strip2Pw.id && o.type === 'open');
    expect(strip1CloseObs.observedAt).toBe('2026-12-22T20:00:00.000Z');
    expect(strip2OpenObs.observedAt).toBe('2026-12-23T14:00:00.000Z');

    // End strip 2 early at Dec 24 10:30
    openAdvanceStripSheet(evt, OP);
    const endDates = [...document.querySelectorAll('#advance-strip-sheet-panel input[type="date"]')];
    const endTimes = [...document.querySelectorAll('#advance-strip-sheet-panel input[type="time"]')];
    endDates[0].value = '2026-12-24';
    endTimes[0].value = '10:30';
    document.querySelector('[data-testid="advance-strip-end-early"]').click();
    const strip2CloseObs = getAll('paddockObservations').find((o) => o.sourceId === strip2Pw.id && o.type === 'close');
    expect(strip2CloseObs.observedAt).toBe('2026-12-24T15:30:00.000Z');

    // Sub-move open Paddock B at Dec 25 08:00, then sub-move close at Dec 26 16:00
    openSubmoveOpenSheet(evt, OP);
    document.querySelector('[data-testid="submove-open-date"]').value = '2026-12-25';
    document.querySelector('[data-testid="submove-open-time"]').value = '08:00';
    document.querySelector(`#submove-open-sheet-panel [data-testid="location-picker-item-${LOC_B}"]`).click();
    document.querySelector('[data-testid="submove-open-save"]').click();
    const subPw = getAll('eventPaddockWindows').find((w) => w.locationId === LOC_B);
    const subOpenObs = getAll('paddockObservations').find((o) => o.sourceId === subPw.id && o.type === 'open');
    expect(subOpenObs.observedAt).toBe('2026-12-25T13:00:00.000Z');

    openSubmoveCloseSheet(subPw);
    document.querySelector('[data-testid="submove-close-date"]').value = '2026-12-26';
    document.querySelector('[data-testid="submove-close-time"]').value = '16:00';
    document.querySelector('[data-testid="submove-close-save"]').click();
    const subCloseObs = getAll('paddockObservations').find((o) => o.sourceId === subPw.id && o.type === 'close');
    expect(subCloseObs.observedAt).toBe('2026-12-26T21:00:00.000Z');
  });

  it('6 & 7. Edit paddock window: moves aligned obs across DST Mar 8, leaves mismatched alone, add missing uses saved dates', () => {
    const evt = { id: '00000000-0000-4000-8000-000000005001', operationId: OP, farmId: FARM, dateIn: '2026-03-07', timeIn: '09:00', dateOut: '2026-03-10', timeOut: '15:00' };
    const pw = {
      id: '00000000-0000-4000-8000-000000005002', operationId: OP, eventId: evt.id, locationId: LOC_A,
      dateOpened: '2026-03-07', timeOpened: '09:00', dateClosed: '2026-03-10', timeClosed: '15:00', areaPct: 100,
    };
    const openAligned = { id: '00000000-0000-4000-8000-000000005003', operationId: OP, locationId: LOC_A, source: 'event', sourceId: pw.id, type: 'open', observedAt: '2026-03-07T14:00:00.000Z', createdAt: '2026-03-07T14:05:00.000Z', forageHeightCm: 20 };
    const closeMismatched = { id: '00000000-0000-4000-8000-000000005004', operationId: OP, locationId: LOC_A, source: 'event', sourceId: pw.id, type: 'close', observedAt: '2026-03-10T22:00:00.000Z', createdAt: '2026-03-10T22:05:00.000Z', residualHeightCm: 10 };
    seedBase({ events: [evt], eventPaddockWindows: [pw], paddockObservations: [openAligned, closeMismatched] });

    // Move opening across Mar 8, 2026 DST spring-forward: Mar 9 09:00 EDT = 13:00Z
    openEditPaddockWindowDialog(pw, evt, OP);
    const dateOpened = document.querySelectorAll('#edit-pw-panel input[type="date"]')[0];
    dateOpened.value = '2026-03-09';
    document.querySelector(`[data-testid="edit-pw-save-${pw.id}"]`).click();

    expect(getById('paddockObservations', openAligned.id).observedAt).toBe('2026-03-09T13:00:00.000Z');
    // Close observation was mismatched AND close side didn't change -> stays put
    expect(getById('paddockObservations', closeMismatched.id).observedAt).toBe('2026-03-10T22:00:00.000Z');

    // Values-only edit keeps timestamp
    openEditPaddockWindowDialog(getById('eventPaddockWindows', pw.id), evt, OP);
    document.querySelector(`[data-testid="edit-pw-save-${pw.id}"]`).click();
    expect(getById('paddockObservations', openAligned.id).observedAt).toBe('2026-03-09T13:00:00.000Z');
  });

  it('7b. Edit move time (both ends) and Edit event start move aligned observations and pin them', async () => {
    const src = { id: '00000000-0000-4000-8000-000000006001', operationId: OP, farmId: FARM, dateIn: '2026-12-20', timeIn: '08:00', dateOut: '2026-12-25', timeOut: '10:00' };
    const dst = { id: '00000000-0000-4000-8000-000000006002', operationId: OP, farmId: FARM, dateIn: '2026-12-25', timeIn: '10:00', dateOut: null, timeOut: null, sourceEventId: src.id };
    const pwSrc = { id: '00000000-0000-4000-8000-000000006003', operationId: OP, eventId: src.id, locationId: LOC_A, dateOpened: '2026-12-20', timeOpened: '08:00', dateClosed: '2026-12-25', timeClosed: '10:00', areaPct: 100 };
    const pwDst = { id: '00000000-0000-4000-8000-000000006004', operationId: OP, eventId: dst.id, locationId: LOC_B, dateOpened: '2026-12-25', timeOpened: '10:00', dateClosed: null, timeClosed: null, areaPct: 100 };
    const gwSrc = { id: '00000000-0000-4000-8000-000000006005', operationId: OP, eventId: src.id, groupId: GRP_1, dateJoined: '2026-12-20', timeJoined: '08:00', dateLeft: '2026-12-25', timeLeft: '10:00', headCount: 40, avgWeightKg: 550 };
    const gwDst = { id: '00000000-0000-4000-8000-000000006006', operationId: OP, eventId: dst.id, groupId: GRP_1, dateJoined: '2026-12-25', timeJoined: '10:00', dateLeft: null, timeLeft: null, headCount: 40, avgWeightKg: 550 };
    const obsSrcOpen = { id: '00000000-0000-4000-8000-000000006007', operationId: OP, locationId: LOC_A, source: 'event', sourceId: pwSrc.id, type: 'open', observedAt: '2026-12-20T13:00:00.000Z', createdAt: '2026-12-20T13:01:00.000Z' };
    const obsSrcClose = { id: '00000000-0000-4000-8000-000000006008', operationId: OP, locationId: LOC_A, source: 'event', sourceId: pwSrc.id, type: 'close', observedAt: '2026-12-25T15:00:00.000Z', createdAt: '2026-12-25T15:01:00.000Z' };
    const obsDstOpen = { id: '00000000-0000-4000-8000-000000006009', operationId: OP, locationId: LOC_B, source: 'event', sourceId: pwDst.id, type: 'open', observedAt: '2026-12-25T15:00:00.000Z', createdAt: '2026-12-25T15:01:00.000Z' };
    seedBase({
      events: [src, dst],
      eventPaddockWindows: [pwSrc, pwDst],
      eventGroupWindows: [gwSrc, gwDst],
      paddockObservations: [obsSrcOpen, obsSrcClose, obsDstOpen],
    });

    // Edit move time from Dec 25 10:00 -> Dec 26 14:00 (19:00Z)
    const planned = planEditMoveTime({ sourceEventId: src.id, destEventId: dst.id, newDate: '2026-12-26', newTime: '14:00' });
    expect(planned.plan).toBeTruthy();
    expect(planned.plan.pins[`paddockObservations:${obsSrcClose.id}`]).toBeDefined();
    expect(planned.plan.pins[`paddockObservations:${obsDstOpen.id}`]).toBeDefined();
    await editMoveTime({ sourceEventId: src.id, destEventId: dst.id, newDate: '2026-12-26', newTime: '14:00' }, { confirm: () => true });

    expect(getById('paddockObservations', obsSrcClose.id).observedAt).toBe('2026-12-26T19:00:00.000Z');
    expect(getById('paddockObservations', obsDstOpen.id).observedAt).toBe('2026-12-26T19:00:00.000Z');
    expect(getById('paddockObservations', obsSrcOpen.id).observedAt).toBe('2026-12-20T13:00:00.000Z');

    // Edit event start on src from Dec 20 08:00 -> Dec 19 07:00 (12:00Z)
    const startRes = await setEventStart(src.id, '2026-12-19', '07:00', { confirm: () => true });
    expect(startRes.updated).toBeGreaterThan(0);
    expect(getById('paddockObservations', obsSrcOpen.id).observedAt).toBe('2026-12-19T12:00:00.000Z');
  });

  it('11. Trample tie-break: equal observedAt picks later createdAt in either array order (close & open)', () => {
    const pw = { id: 'pw-tr', locationId: LOC_A, eventId: 'evt-tr', dateOpened: '2026-06-01', dateClosed: '2026-06-03', noPasture: false };
    const loc = { id: LOC_A, type: 'land', areaHectares: 2, forageTypeId: 'ft-1' };
    const forageTypes = { 'ft-1': { id: 'ft-1', name: 'Pasture', dmKgPerCmPerHa: 200 } };
    const openEarly = { id: 'o-1', locationId: LOC_A, source: 'event', sourceId: 'pw-tr', type: 'open', observedAt: '2026-06-01T16:00:00.000Z', createdAt: '2026-06-01T16:01:00.000Z', forageHeightCm: 20 };
    const openLate = { id: 'o-2', locationId: LOC_A, source: 'event', sourceId: 'pw-tr', type: 'open', observedAt: '2026-06-01T16:00:00.000Z', createdAt: '2026-06-01T17:00:00.000Z', forageHeightCm: 40 };
    const closeEarly = { id: 'c-1', locationId: LOC_A, source: 'event', sourceId: 'pw-tr', type: 'close', observedAt: '2026-06-03T16:00:00.000Z', createdAt: '2026-06-03T16:01:00.000Z', tramplePct: 10 };
    const closeLate = { id: 'c-2', locationId: LOC_A, source: 'event', sourceId: 'pw-tr', type: 'close', observedAt: '2026-06-03T16:00:00.000Z', createdAt: '2026-06-03T18:00:00.000Z', tramplePct: 50 };

    const r1 = trampleCredit(LOC_A, {
      locations: [loc], paddockWindows: [pw], forageTypes,
      observations: [openEarly, openLate, closeEarly, closeLate],
    });
    const r2 = trampleCredit(LOC_A, {
      locations: [loc], paddockWindows: [pw], forageTypes,
      observations: [closeLate, closeEarly, openLate, openEarly],
    });
    expect(r1.nKg).toBeGreaterThan(0);
    expect(r1.nKg).toBeCloseTo(r2.nKg, 9);
    const onlyLate = trampleCredit(LOC_A, {
      locations: [loc], paddockWindows: [pw], forageTypes,
      observations: [openLate, closeLate],
    });
    expect(r1.nKg).toBeCloseTo(onlyLate.nKg, 9);
  });

  it('13. Backup restore & sync pull preserve old mismatched timestamps verbatim', () => {
    const mismatchedObs = {
      id: '00000000-0000-4000-8000-000000007001',
      operationId: OP,
      locationId: LOC_A,
      source: 'event',
      sourceId: '00000000-0000-4000-8000-000000007002',
      type: 'open',
      observedAt: '2026-12-31T23:59:00.000Z',
      createdAt: '2026-12-31T23:59:00.000Z',
      updatedAt: '2026-12-31T23:59:00.000Z',
    };
    const legacyPw = {
      id: '00000000-0000-4000-8000-000000007002',
      operationId: OP,
      eventId: '00000000-0000-4000-8000-000000007003',
      locationId: LOC_A,
      dateOpened: '2026-12-01',
      timeOpened: '08:00',
      dateClosed: '2026-12-03',
      timeClosed: '10:00',
      areaPct: 100,
    };
    // Sync pull (mergeRemote) preserves mismatched timestamps verbatim
    seedBase({ eventPaddockWindows: [legacyPw], paddockObservations: [mismatchedObs] });
    expect(getById('paddockObservations', mismatchedObs.id).observedAt).toBe('2026-12-31T23:59:00.000Z');

    // Backup migration/restore preserves observed_at, created_at, updated_at verbatim
    const backup = {
      format: 'gtho-backup',
      schema_version: 81,
      exported_at: '2026-12-31T23:59:59.000Z',
      tables: {
        paddock_observations: [{
          id: mismatchedObs.id,
          operation_id: OP,
          location_id: LOC_A,
          source: 'event',
          source_id: legacyPw.id,
          type: 'open',
          observed_at: '2026-12-31T23:59:00.000Z',
          created_at: '2026-12-31T23:59:00.000Z',
          updated_at: '2026-12-31T23:59:00.000Z',
        }],
      },
    };
    const migrated = migrateBackupForward(backup);
    expect(migrated.error).toBeUndefined();
    const row = backup.tables.paddock_observations[0];
    expect(row.observed_at).toBe('2026-12-31T23:59:00.000Z');
    expect(row.created_at).toBe('2026-12-31T23:59:00.000Z');
    expect(row.updated_at).toBe('2026-12-31T23:59:00.000Z');
  });
});
