/**
 * @file Edit paddock window keeps untouched saved heights exactly
 * (brief session_briefs/OBSERVATION_HEIGHT_PRESERVE_EDIT_2026-12-30.md §4).
 * Main regressions fail on d369d72a, where saving re-converted the rounded display
 * (10 cm -> 3.9 in -> 9.905994650762889 cm).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { _reset, add, getAll, getById, remove, setSyncAdapter } from '../../src/data/store.js';
import { markEntries } from '../../src/data/unacked.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindowEntity from '../../src/entities/event-paddock-window.js';
import * as PaddockObsEntity from '../../src/entities/paddock-observation.js';
import { openEditPaddockWindowDialog } from '../../src/features/events/edit-paddock-window.js';
import { renderPostGrazeCard } from '../../src/features/observations/post-graze-card.js';
import { renderPreGrazeCard } from '../../src/features/observations/pre-graze-card.js';
import { renderSurveyCard } from '../../src/features/observations/survey-card.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import '../../src/calcs/survey-bale-ring.js';

const OP = '00000000-0000-0000-0000-0000000000aa';
const FARM = '00000000-0000-0000-0000-0000000000bb';
const LOC = '00000000-0000-0000-0000-0000000000c1';
const LOC2 = '00000000-0000-0000-0000-0000000000c2';
const EVT = '00000000-0000-0000-0000-0000000000d1';
const PW_OPEN = '00000000-0000-0000-0000-0000000000e1';
const PW_CLOSED = '00000000-0000-0000-0000-0000000000e2';
const PRE_ID = '00000000-0000-0000-0000-00000000f001';
const POST_ID = '00000000-0000-0000-0000-00000000f002';

beforeAll(() => setLocale('en', enLocale));

let writes;
function queueingAdapter() {
  return {
    enqueueWrite(table, record, operation) {
      writes.push({ table, record: structuredClone(record), operation });
      markEntries([{ table, record, operation, enqueued_at: new Date().toISOString() }]);
      return {
        entries: [{ table, record, operation }],
        result: Promise.resolve({ id: record.id, success: true }),
        cancel() {},
      };
    },
    scheduleFlush() {},
    push() {},
    pushBatch() {},
    pull() {},
  };
}

function seed(unitSystem = 'imperial', { pre = 20, residual = 10, defaultResidual = null } = {}) {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  writes = [];
  setSyncAdapter(queueingAdapter());
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({
    farmId: FARM, operationId: OP,
    ...(defaultResidual != null ? { defaultResidualHeightCm: defaultResidual } : {}),
  }), FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  add('locations', LocationEntity.create({
    id: LOC, operationId: OP, farmId: FARM, name: 'Home paddock',
    type: 'land', landUse: 'pasture', areaHectares: 2,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  add('locations', LocationEntity.create({
    id: LOC2, operationId: OP, farmId: FARM, name: 'North paddock',
    type: 'land', landUse: 'pasture', areaHectares: 2,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  add('events', EventEntity.create({ id: EVT, operationId: OP, farmId: FARM, type: 'graze', dateOut: null }),
    EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  add('eventPaddockWindows', PaddockWindowEntity.create({
    id: PW_OPEN, operationId: OP, eventId: EVT, locationId: LOC2,
    dateOpened: '2026-04-10', timeOpened: '08:30', areaPct: 100,
  }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
  add('eventPaddockWindows', PaddockWindowEntity.create({
    id: PW_CLOSED, operationId: OP, eventId: EVT, locationId: LOC,
    dateOpened: '2026-04-10', timeOpened: '09:00',
    dateClosed: '2026-04-15', timeClosed: '17:00', areaPct: 100,
  }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
  if (pre !== undefined) {
    add('paddockObservations', PaddockObsEntity.create({
      id: PRE_ID, operationId: OP, locationId: LOC, observedAt: '2026-04-10T09:00:00Z',
      type: 'open', source: 'event', sourceId: PW_CLOSED, forageHeightCm: pre, notes: 'pre',
    }), PaddockObsEntity.validate, PaddockObsEntity.toSupabaseShape, 'paddock_observations');
    add('paddockObservations', PaddockObsEntity.create({
      id: '00000000-0000-0000-0000-00000000f003', operationId: OP, locationId: LOC2, observedAt: '2026-04-16T08:30:00Z',
      type: 'open', source: 'event', sourceId: PW_OPEN, forageHeightCm: pre, notes: 'pre-open',
    }), PaddockObsEntity.validate, PaddockObsEntity.toSupabaseShape, 'paddock_observations');
  }
  if (residual !== undefined) {
    add('paddockObservations', PaddockObsEntity.create({
      id: POST_ID, operationId: OP, locationId: LOC, observedAt: '2026-04-15T17:00:00Z',
      type: 'close', source: 'event', sourceId: PW_CLOSED, residualHeightCm: residual, notes: 'post',
    }), PaddockObsEntity.validate, PaddockObsEntity.toSupabaseShape, 'paddock_observations');
  }
}

afterEach(() => setSyncAdapter(null));

function openDialog(pwId) {
  openEditPaddockWindowDialog(getById('eventPaddockWindows', pwId), getById('events', EVT), OP);
  return document.getElementById('edit-pw-panel');
}
const q = (panel, sel) => panel.querySelector(sel);
const residualInput = (panel) => q(panel, '[data-testid="obs-card-residual-height"]');
const preInput = (panel) => q(panel, '[data-testid="obs-card-forage-height"]');
const postNotes = (panel) => q(panel, '[data-testid="obs-post-graze-card"] [data-testid="obs-card-notes"]');
const preNotes = (panel) => q(panel, '[data-testid="obs-pre-graze-card"] [data-testid="obs-card-notes"]');

function saveVia(panel, pwId, how) {
  if (how === 'post-card') q(panel, `[data-testid="edit-pw-postgraze-save-${pwId}"]`).click();
  else if (how === 'pre-card') q(panel, `[data-testid="edit-pw-pregraze-save-${pwId}"]`).click();
  else if (how === 'main') q(panel, `[data-testid="edit-pw-save-${pwId}"]`).click();
  else if (how === 'blur') {
    const area = [...panel.querySelectorAll('input')].find((i) => i.type === 'number' && i !== residualInput(panel) && !i.dataset.testid?.startsWith('obs-'));
    (area || panel.querySelector('input[type="date"]')).dispatchEvent(new Event('blur'));
  }
}

function queuedObs(id) {
  return writes.filter((w) => w.table === 'paddock_observations' && w.record.id === id);
}

describe('1. imperial residual 10 cm stays exactly 10 on each Edit save path', () => {
  beforeEach(() => seed('imperial'));
  for (const how of ['post-card', 'main', 'blur']) {
    it(`${how}: change only notes, residual stays 10`, () => {
      const panel = openDialog(PW_CLOSED);
      expect(residualInput(panel).value).toBe('3.9');
      postNotes(panel).value = 'note only';
      saveVia(panel, PW_CLOSED, how);
      expect(getById('paddockObservations', POST_ID).residualHeightCm).toBe(10);
      expect(getById('paddockObservations', POST_ID).notes).toBe('note only');
      const queued = queuedObs(POST_ID);
      expect(queued.length).toBeGreaterThan(0);
      expect(queued.at(-1).record.residual_height_cm).toBe(10);
    });
  }

  it('change only Trampled (%) and save with the post-graze card Save', () => {
    const panel = openDialog(PW_CLOSED);
    const trample = q(panel, '[data-testid="obs-card-trample-pct"]');
    expect(trample).toBeTruthy();
    trample.value = '33';
    trample.dispatchEvent(new Event('input'));
    saveVia(panel, PW_CLOSED, 'post-card');
    const row = getById('paddockObservations', POST_ID);
    expect(row.tramplePct).toBe(33);
    expect(row.residualHeightCm).toBe(10);
  });
});

describe('2. imperial pre-graze 20 cm stays exactly 20 on each Edit save path', () => {
  beforeEach(() => seed('imperial'));
  for (const [pwId, obsId] of [[PW_CLOSED, PRE_ID], [PW_OPEN, '00000000-0000-0000-0000-00000000f003']]) {
    const paths = pwId === PW_CLOSED ? ['pre-card', 'main', 'blur'] : ['pre-card', 'main'];
    for (const how of paths) {
      it(`${pwId === PW_CLOSED ? 'closed' : 'open'} window, ${how}`, () => {
        const panel = openDialog(pwId);
        expect(preInput(panel).value).toBe('7.9');
        preNotes(panel).value = 'pre note only';
        saveVia(panel, pwId, how);
        expect(getById('paddockObservations', obsId).forageHeightCm).toBe(20);
        expect(getById('paddockObservations', obsId).notes).toBe('pre note only');
        const queued = queuedObs(obsId);
        expect(queued.length).toBeGreaterThan(0);
        expect(queued.at(-1).record.forage_height_cm).toBe(20);
      });
    }
  }
});

describe('3. independent fields', () => {
  beforeEach(() => seed('imperial'));
  it('changing only residual converts residual and keeps pre-graze exact', () => {
    const panel = openDialog(PW_CLOSED);
    residualInput(panel).value = '5';
    saveVia(panel, PW_CLOSED, 'main');
    expect(getById('paddockObservations', POST_ID).residualHeightCm).toBe(5 / 0.393701);
    expect(getById('paddockObservations', PRE_ID).forageHeightCm).toBe(20);
  });
  it('changing only pre-graze converts pre-graze and keeps residual exact', () => {
    const panel = openDialog(PW_CLOSED);
    preInput(panel).value = '12';
    saveVia(panel, PW_CLOSED, 'main');
    expect(getById('paddockObservations', PRE_ID).forageHeightCm).toBe(12 / 0.393701);
    expect(getById('paddockObservations', POST_ID).residualHeightCm).toBe(10);
  });
});

describe('4. clear and invalid', () => {
  beforeEach(() => seed('imperial'));
  it('clearing either height saves null', () => {
    const panel = openDialog(PW_CLOSED);
    residualInput(panel).value = '';
    preInput(panel).value = '';
    saveVia(panel, PW_CLOSED, 'main');
    expect(getById('paddockObservations', POST_ID).residualHeightCm).toBeNull();
    expect(getById('paddockObservations', PRE_ID).forageHeightCm).toBeNull();
  });
  it('zero or negative saves null, as today', () => {
    let panel = openDialog(PW_CLOSED);
    residualInput(panel).value = '0';
    preInput(panel).value = '-2';
    saveVia(panel, PW_CLOSED, 'main');
    expect(getById('paddockObservations', POST_ID).residualHeightCm).toBeNull();
    expect(getById('paddockObservations', PRE_ID).forageHeightCm).toBeNull();
  });
});

describe('5. change and restore; repeated saves', () => {
  beforeEach(() => seed('imperial'));
  it('change residual then restore the initial display keeps the original', () => {
    const panel = openDialog(PW_CLOSED);
    residualInput(panel).value = '5';
    residualInput(panel).value = '3.9';
    saveVia(panel, PW_CLOSED, 'post-card');
    expect(getById('paddockObservations', POST_ID).residualHeightCm).toBe(10);
  });
  it('retyping the metric-equivalent display form 3.90 keeps the original', () => {
    const panel = openDialog(PW_CLOSED);
    residualInput(panel).value = '3.90';
    saveVia(panel, PW_CLOSED, 'post-card');
    expect(getById('paddockObservations', POST_ID).residualHeightCm).toBe(10);
  });
  it('save, close, reopen and save three times keeps 10', () => {
    for (let i = 0; i < 3; i++) {
      const panel = openDialog(PW_CLOSED);
      expect(residualInput(panel).value).toBe('3.9');
      saveVia(panel, PW_CLOSED, 'main');
      expect(getById('paddockObservations', POST_ID).residualHeightCm).toBe(10);
      expect(getById('paddockObservations', PRE_ID).forageHeightCm).toBe(20);
    }
  });
  it('saving a changed value twice from the same card stores the same converted value', () => {
    const panel = openDialog(PW_CLOSED);
    residualInput(panel).value = '5';
    saveVia(panel, PW_CLOSED, 'post-card');
    const first = getById('paddockObservations', POST_ID).residualHeightCm;
    expect(first).toBe(5 / 0.393701);
    saveVia(panel, PW_CLOSED, 'post-card');
    expect(getById('paddockObservations', POST_ID).residualHeightCm).toBe(first);
  });
});

describe('6. metric', () => {
  beforeEach(() => seed('metric'));
  it('unchanged metric heights stay exact', () => {
    const panel = openDialog(PW_CLOSED);
    expect(residualInput(panel).value).toBe('10');
    expect(preInput(panel).value).toBe('20');
    postNotes(panel).value = 'metric note';
    saveVia(panel, PW_CLOSED, 'main');
    expect(getById('paddockObservations', POST_ID).residualHeightCm).toBe(10);
    expect(getById('paddockObservations', PRE_ID).forageHeightCm).toBe(20);
  });
  it('edited metric height saves the new cm; cleared metric height saves null', () => {
    let panel = openDialog(PW_CLOSED);
    residualInput(panel).value = '12';
    saveVia(panel, PW_CLOSED, 'post-card');
    expect(getById('paddockObservations', POST_ID).residualHeightCm).toBe(12);
    panel = openDialog(PW_CLOSED);
    preInput(panel).value = '';
    saveVia(panel, PW_CLOSED, 'pre-card');
    expect(getById('paddockObservations', PRE_ID).forageHeightCm).toBeNull();
  });
});

describe('7. edge values', () => {
  it('previously rounded 9.906 cm stays 9.906', () => {
    seed('imperial', { residual: 9.906 });
    const panel = openDialog(PW_CLOSED);
    expect(residualInput(panel).value).toBe('3.9');
    saveVia(panel, PW_CLOSED, 'post-card');
    expect(getById('paddockObservations', POST_ID).residualHeightCm).toBe(9.906);
  });
  it('0.1 cm imperial displays as 0.0 and stays 0.1 when untouched', () => {
    seed('imperial', { residual: 0.1 });
    const panel = openDialog(PW_CLOSED);
    expect(residualInput(panel).value).toBe('0.0');
    saveVia(panel, PW_CLOSED, 'post-card');
    expect(getById('paddockObservations', POST_ID).residualHeightCm).toBe(0.1);
  });
  it('saved null with no default stays null', () => {
    seed('imperial', { residual: null });
    for (const fs of getAll('farmSettings')) remove('farmSettings', fs.id);
    const panel = openDialog(PW_CLOSED);
    expect(residualInput(panel).value).toBe('');
    saveVia(panel, PW_CLOSED, 'post-card');
    expect(getById('paddockObservations', POST_ID).residualHeightCm).toBeNull();
  });
  it('a new blank post-graze card saves null', () => {
    seed('imperial');
    const card = renderPostGrazeCard({ farmSettings: null, initialValues: {} });
    expect(card.getValues().residualHeightCm).toBeNull();
  });
  it('an untouched farm default residual is saved as the default itself', () => {
    seed('imperial');
    const card = renderPostGrazeCard({ farmSettings: { defaultResidualHeightCm: 10 }, initialValues: {} });
    expect(card.container.querySelector('[data-testid="obs-card-residual-height"]').value).toBe('3.9');
    expect(card.getValues().residualHeightCm).toBe(10);
  });
});

describe('8. other shared surfaces: post-graze, pre-graze and survey cards', () => {
  beforeEach(() => seed('imperial'));
  it('post-graze card (Close Event, move wizard) keeps an untouched height and converts a typed one', () => {
    const card = renderPostGrazeCard({ initialValues: { residualHeightCm: 10 } });
    const input = card.container.querySelector('[data-testid="obs-card-residual-height"]');
    expect(input.value).toBe('3.9');
    expect(card.getValues().residualHeightCm).toBe(10);
    input.value = '5';
    expect(card.getValues().residualHeightCm).toBe(5 / 0.393701);
  });
  it('pre-graze card keeps an untouched height and converts a typed one', () => {
    const card = renderPreGrazeCard({ initialValues: { forageHeightCm: 20 } });
    const input = card.container.querySelector('[data-testid="obs-card-forage-height"]');
    expect(input.value).toBe('7.9');
    expect(card.getValues().forageHeightCm).toBe(20);
    input.value = '12';
    expect(card.getValues().forageHeightCm).toBe(12 / 0.393701);
  });
  it('survey card keeps an untouched draft height and converts a typed one', () => {
    const card = renderSurveyCard({ farmSettings: null, initialValues: { forageHeightCm: 20 } });
    const input = card.container.querySelector('[data-testid="obs-card-forage-height"]');
    expect(input.value).toBe('7.9');
    expect(card.getValues().forageHeightCm).toBe(20);
    input.value = '12';
    expect(card.getValues().forageHeightCm).toBe(12 / 0.393701);
  });
});

describe('9. Trampled (%) error text', () => {
  beforeEach(() => seed('imperial', { residual: 10 }));
  const ERR = 'Enter a whole number from 0 to 100';
  for (const bad of ['33.5', '-1', '101']) {
    it(`${bad} shows the whole-number error with the warning icon and blocks Save`, () => {
      const panel = openDialog(PW_CLOSED);
      const input = q(panel, '[data-testid="obs-card-trample-pct"]');
      input.value = bad;
      input.dispatchEvent(new Event('input'));
      const err = q(panel, '[data-testid="obs-card-trample-error"]');
      expect(err.hidden).toBe(false);
      expect(err.textContent).toContain('⚠');
      expect(err.textContent).toContain(ERR);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      saveVia(panel, PW_CLOSED, 'post-card');
      expect(getById('paddockObservations', POST_ID).tramplePct ?? null).toBeNull();
      expect(getById('paddockObservations', POST_ID).residualHeightCm).toBe(10);
    });
  }
  it('unparseable input shows the whole-number error with the warning icon and blocks Save', () => {
    const panel = openDialog(PW_CLOSED);
    const input = q(panel, '[data-testid="obs-card-trample-pct"]');
    input.value = '';
    Object.defineProperty(input, 'validity', { configurable: true, get: () => ({ badInput: true }) });
    input.dispatchEvent(new Event('input'));
    const err = q(panel, '[data-testid="obs-card-trample-error"]');
    expect(err.hidden).toBe(false);
    expect(err.textContent).toContain('⚠');
    expect(err.textContent).toContain(ERR);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    saveVia(panel, PW_CLOSED, 'post-card');
    expect(getById('paddockObservations', POST_ID).tramplePct ?? null).toBeNull();
  });
  it('blank, 0 and 100 still save', () => {
    for (const [value, expected] of [['', null], ['0', 0], ['100', 100]]) {
      document.body.innerHTML = '';
      const panel = openDialog(PW_CLOSED);
      const input = q(panel, '[data-testid="obs-card-trample-pct"]');
      input.value = value;
      input.dispatchEvent(new Event('input'));
      saveVia(panel, PW_CLOSED, 'post-card');
      expect(getById('paddockObservations', POST_ID).tramplePct ?? null).toBe(expected);
    }
  });
});
