/**
 * Released Trampled (%) regression tests: unparseable number input, whole numbers only,
 * Move Wizard close, and the slider's visible label.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

vi.mock('../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    isTramplePctReleased: (...args) => (args.length === 0
      ? actual.isTramplePctReleased(81, [])
      : actual.isTramplePctReleased(...args)),
  };
});

import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { _reset, add, getAll, getById } from '../../src/data/store.js';
import { renderPostGrazeCard } from '../../src/features/observations/post-graze-card.js';
import { openCloseEventSheet } from '../../src/features/events/close.js';
import { openMoveWizard } from '../../src/features/events/move-wizard.js';
import { openSubmoveCloseSheet } from '../../src/features/events/submove.js';
import { openEditPaddockWindowDialog } from '../../src/features/events/edit-paddock-window.js';
import * as OpEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as LocEntity from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PwEntity from '../../src/entities/event-paddock-window.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as GwEntity from '../../src/entities/event-group-window.js';
import * as ObsEntity from '../../src/entities/paddock-observation.js';

const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const OP = id(1), FARM = id(2), LAND = id(3), LAND2 = id(4), EVT = id(5), PW = id(6), PW2 = id(7);
const ERROR = 'Enter a whole number from 0 to 100';

beforeAll(() => setLocale('en', en));
beforeEach(() => {
  localStorage.clear();
  _reset();
  document.body.innerHTML = '';
  add('operations', OpEntity.create({ id: OP, name: 'Test Farm', unitSystem: 'imperial' }), OpEntity.validate, OpEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  for (const [loc, name] of [[LAND, 'North Pasture'], [LAND2, 'South Pasture']]) {
    add('locations', LocEntity.create({ id: loc, operationId: OP, farmId: FARM, name, type: 'land', locationType: 'land', landUse: 'pasture', areaHa: 4, areaHectares: 4 }), LocEntity.validate, LocEntity.toSupabaseShape, 'locations');
  }
});

const q = (testId, root = document) => root.querySelector('[data-testid="' + testId + '"]');
const parts = (root = document) => ({
  root,
  num: q('obs-card-trample-pct', root),
  slider: q('obs-card-trample-slider', root),
  err: q('obs-card-trample-error', root),
  clear: q('obs-card-trample-clear', root),
});

function type(num, value, dispatch = true) {
  delete num.validity;
  num.value = value;
  if (dispatch) num.dispatchEvent(new Event('input', { bubbles: true }));
}

// A real browser reports "" for unparseable number text and sets validity.badInput.
function badInput(num, dispatch = true) {
  num.value = '';
  Object.defineProperty(num, 'validity', { configurable: true, get: () => ({ badInput: true }) });
  if (dispatch) num.dispatchEvent(new Event('input', { bubbles: true }));
}

function expectError(p) {
  expect(p.err.hidden).toBe(false);
  expect(p.err.querySelector('[aria-hidden="true"]').textContent).toBe('⚠');
  expect(p.err.textContent).toBe('⚠' + ERROR);
  expect(p.num.getAttribute('aria-invalid')).toBe('true');
}

function snapshot() {
  return JSON.stringify({
    events: getAll('events'),
    windows: getAll('eventPaddockWindows'),
    observations: getAll('paddockObservations'),
  });
}

function seed({ closed = false, cohort = false } = {}) {
  const evt = EventEntity.create({ id: EVT, operationId: OP, farmId: FARM, name: 'Graze', dateIn: '2026-05-01', ...(closed ? { dateOut: '2026-05-05' } : {}) });
  add('events', evt, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  const windows = [PwEntity.create({ id: PW, operationId: OP, eventId: EVT, locationId: LAND, dateOpened: '2026-05-01', ...(closed ? { dateClosed: '2026-05-05' } : {}) })];
  if (cohort) windows.push(PwEntity.create({ id: PW2, operationId: OP, eventId: EVT, locationId: LAND2, dateOpened: '2026-05-01' }));
  for (const pw of windows) add('eventPaddockWindows', pw, PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
  return { evt, windows };
}

function edit(savePrefix) {
  const { evt, windows } = seed({ closed: true });
  const obs = ObsEntity.create({ operationId: OP, locationId: LAND, observedAt: '2026-05-05T12:00:00Z', type: 'close', source: 'event', sourceId: PW, residualHeightCm: 10, tramplePct: 33 });
  add('paddockObservations', obs, ObsEntity.validate, ObsEntity.toSupabaseShape, 'paddock_observations');
  openEditPaddockWindowDialog(windows[0], evt, OP);
  return { ...parts(q('edit-pw-postgraze-' + PW)), save: () => q(savePrefix + PW).click(), obsId: obs.id };
}

const surfaces = {
  'Close Event': () => {
    const { evt } = seed();
    openCloseEventSheet(evt, OP);
    return { ...parts(q('close-event-postgraze')), save: () => q('close-event-save').click() };
  },
  'Move Wizard': () => {
    const { evt } = seed();
    add('groups', GroupEntity.create({ id: id(8), operationId: OP, farmId: FARM, name: 'Group' }), GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
    add('eventGroupWindows', GwEntity.create({ id: id(9), operationId: OP, eventId: EVT, groupId: id(8), dateJoined: '2026-05-01', headCount: 10, avgWeightKg: 450 }), GwEntity.validate, GwEntity.toSupabaseShape, 'event_group_windows');
    openMoveWizard(evt, OP, FARM, {});
    q('move-wizard-dest-new').click();
    q('move-wizard-step-1-next').click();
    q('location-picker-item-' + LAND2).click();
    q('move-wizard-step-2-next').click();
    return { ...parts(q('move-wizard-post-graze-card')), save: () => q('move-wizard-save').click() };
  },
  'Sub-move single close': () => {
    const { windows } = seed();
    openSubmoveCloseSheet(windows[0], OP);
    return { ...parts(q('submove-close-postgraze')), save: () => q('submove-close-save').click() };
  },
  'Sub-move cohort close': () => {
    const { windows } = seed({ cohort: true });
    openSubmoveCloseSheet(windows, OP);
    return { ...parts(q('submove-close-postgraze')), save: () => q('submove-close-save').click() };
  },
  'Edit paddock window card Save': () => edit('edit-pw-postgraze-save-'),
  'Edit paddock window main Save': () => edit('edit-pw-save-'),
};

describe('trample % validation on every close-out surface (released)', () => {
  for (const [name, open] of Object.entries(surfaces)) {
    describe(name, () => {
      for (const label of ['33e', '3e', '-']) {
        it('blocks Save for unparseable input ' + label, () => {
          const p = open();
          if (!p.obsId) type(p.num, '33');
          expect(p.slider.value).toBe('33');
          badInput(p.num);
          const before = snapshot();
          p.save();

          if (p.obsId) expect(getById('paddockObservations', p.obsId).tramplePct).toBe(33);
          expect(snapshot()).toBe(before);
          expectError(p);
          expect(p.slider.value).toBe('33');
          expect(p.slider.getAttribute('aria-valuetext')).toBe('33%');

          type(p.num, '40');
          p.save();
          expect(getAll('paddockObservations').filter((o) => o.type === 'close').map((o) => o.tramplePct))
            .toEqual(name === 'Sub-move cohort close' ? [40, 40] : [40]);
        });
      }

      it('blocks Save for unparseable input when no input event was dispatched', () => {
        const p = open();
        badInput(p.num, false);
        const before = snapshot();
        p.save();
        expect(snapshot()).toBe(before);
        expectError(p);
      });

      it('blocks Save for decimal input 33.5 without rounding', () => {
        const p = open();
        type(p.num, '33');
        type(p.num, '33.5');
        const before = snapshot();
        p.save();
        if (p.obsId) expect(getById('paddockObservations', p.obsId).tramplePct).toBe(33);
        expect(snapshot()).toBe(before);
        expectError(p);
        expect(p.num.value).toBe('33.5');
        expect(p.slider.value).toBe('33');
      });
    });
  }
});

describe('trample % card validation and accessibility (released)', () => {
  it('shows an error for unparseable input on a blank field and recovers with Clear, deletion, or the slider', () => {
    const card = renderPostGrazeCard();
    const p = parts(card.container);
    badInput(p.num);
    expect(card.validate()).toEqual({ valid: false, errors: [ERROR] });
    expectError(p);

    expect(p.clear.hidden).toBe(false);
    p.clear.click();
    delete p.num.validity;
    expect(p.err.hidden).toBe(true);
    expect(card.validate()).toEqual({ valid: true, errors: [] });
    expect(card.getValues().tramplePct).toBeNull();

    type(p.num, '20');
    badInput(p.num);
    type(p.num, '');
    expect(card.validate()).toEqual({ valid: true, errors: [] });
    expect(p.err.hidden).toBe(true);
    expect(p.slider.getAttribute('aria-valuetext')).toBe('Not recorded');
    expect(card.getValues().tramplePct).toBeNull();

    badInput(p.num);
    delete p.num.validity;
    p.slider.value = '0';
    p.slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(card.validate()).toEqual({ valid: true, errors: [] });
    expect(p.err.hidden).toBe(true);
    expect(card.getValues().tramplePct).toBe(0);
  });

  it('accepts whole numbers 0 through 100 and blank, and rejects fractions', () => {
    const card = renderPostGrazeCard();
    const p = parts(card.container);
    for (const value of ['0', '1', '33', '100']) {
      type(p.num, value);
      expect(card.validate()).toEqual({ valid: true, errors: [] });
      expect(card.getValues().tramplePct).toBe(Number(value));
    }
    for (const value of ['33.5', '0.1', '99.9']) {
      type(p.num, value, false);
      expect(card.validate()).toEqual({ valid: false, errors: [ERROR] });
      expectError(p);
    }
    type(p.num, '');
    expect(card.validate()).toEqual({ valid: true, errors: [] });
    expect(card.getValues().tramplePct).toBeNull();
  });

  it('ties the visible label to both the number input and the slider', () => {
    const first = renderPostGrazeCard();
    const second = renderPostGrazeCard();
    document.body.append(first.container, second.container);
    const labels = [first, second].map((card) => {
      const p = parts(card.container);
      const label = card.container.querySelector('.obs-trample-row > label');
      expect(label.textContent).toBe('Trampled (%)');
      expect(label.htmlFor).toBe(p.num.id);
      expect(label.id).toBeTruthy();
      expect(p.slider.getAttribute('aria-labelledby')).toBe(label.id);
      expect(document.getElementById(p.slider.getAttribute('aria-labelledby'))).toBe(label);
      return label.id;
    });
    expect(labels[0]).not.toBe(labels[1]);
  });
});

describe('trample % Move Wizard close (released)', () => {
  it('shows Trampled (%) on the post-graze close and saves it to the source window', () => {
    const p = surfaces['Move Wizard']();
    expect(p.num).not.toBeNull();
    expect(p.num.value).toBe('');
    type(p.num, '33');
    expect(p.slider.value).toBe('33');
    p.save();
    const obs = getAll('paddockObservations').filter((o) => o.type === 'close');
    expect(obs).toHaveLength(1);
    expect(obs[0].sourceId).toBe(PW);
    expect(obs[0].locationId).toBe(LAND);
    expect(obs[0].tramplePct).toBe(33);
    expect(getById('eventPaddockWindows', PW).dateClosed).toBeTruthy();
  });

  it('saves a blank Move Wizard value as null', () => {
    const p = surfaces['Move Wizard']();
    type(p.num, '33');
    p.clear.click();
    const residual = q('obs-card-residual-height', p.root);
    residual.value = '4';
    residual.dispatchEvent(new Event('input', { bubbles: true }));
    p.save();
    const obs = getAll('paddockObservations').filter((o) => o.type === 'close');
    expect(obs).toHaveLength(1);
    expect(obs[0].tramplePct).toBeNull();
  });
});
