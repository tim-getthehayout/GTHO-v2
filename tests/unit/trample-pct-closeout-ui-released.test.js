/**
 * Migration 081 close-out UI — explicit RELEASED proof.
 * Forces isTramplePctReleased() to (81, []) to verify Trampled (%) rendering, sync,
 * validation, Clear, confinement/no_pasture hiding, and close/edit surface wiring.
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
import { _reset, add, getAll } from '../../src/data/store.js';
import { renderPostGrazeCard } from '../../src/features/observations/post-graze-card.js';
import { openCloseEventSheet } from '../../src/features/events/close.js';
import { openSubmoveCloseSheet } from '../../src/features/events/submove.js';
import { openEditPaddockWindowDialog } from '../../src/features/events/edit-paddock-window.js';
import * as OpEntity from '../../src/entities/operation.js';
import * as LocEntity from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PwEntity from '../../src/entities/event-paddock-window.js';
import * as ObsEntity from '../../src/entities/paddock-observation.js';

const OP_ID = '550e8400-e29b-41d4-a716-446655440000';
const FARM_ID = '660e8400-e29b-41d4-a716-446655440000';
const LAND_ID = '880e8400-e29b-41d4-a716-446655440001';
const CONF_ID = '880e8400-e29b-41d4-a716-446655440002';
const EVT_ID = '770e8400-e29b-41d4-a716-446655440001';
const PW_LAND = '990e8400-e29b-41d4-a716-446655440001';
const PW_CONF = '990e8400-e29b-41d4-a716-446655440002';

beforeAll(() => setLocale('en', en));

beforeEach(() => {
  localStorage.clear();
  _reset();
  document.body.innerHTML = '';
  add('operations', OpEntity.create({ id: OP_ID, name: 'Test Farm', unitSystem: 'imperial' }), OpEntity.validate, OpEntity.toSupabaseShape, 'operations');
  add('locations', LocEntity.create({ id: LAND_ID, operationId: OP_ID, farmId: FARM_ID, name: 'North Pasture', type: 'land', locationType: 'land', areaHa: 4 }), LocEntity.validate, LocEntity.toSupabaseShape, 'locations');
  add('locations', LocEntity.create({ id: CONF_ID, operationId: OP_ID, farmId: FARM_ID, name: 'Barn Lot', type: 'confinement', locationType: 'confinement', areaHa: 0.5 }), LocEntity.validate, LocEntity.toSupabaseShape, 'locations');
});

describe('trample % close-out UI — post-graze card (released)', () => {
  it('renders blank by default with 33% hint, number + slider in sync, Clear button, and no color-only track', () => {
    const card = renderPostGrazeCard();
    const num = card.container.querySelector('[data-testid="obs-card-trample-pct"]');
    const slider = card.container.querySelector('[data-testid="obs-card-trample-slider"]');
    const hint = card.container.querySelector('[data-testid="obs-card-trample-hint"]');
    const clearBtn = card.container.querySelector('[data-testid="obs-card-trample-clear"]');

    expect(num).not.toBeNull();
    expect(slider).not.toBeNull();
    expect(num.value).toBe('');
    expect(num.placeholder).toBe('Not recorded');
    expect(num.getAttribute('inputmode')).toBe('decimal');
    expect(num.min).toBe('0');
    expect(num.max).toBe('100');
    expect(num.step).toBe('1');
    expect(slider.type).toBe('range');
    expect(slider.min).toBe('0');
    expect(slider.max).toBe('100');
    expect(slider.step).toBe('1');
    expect(slider.value).toBe('0');
    expect(slider.getAttribute('aria-valuetext')).toBe('Not recorded');
    expect(slider.style.background).toBe('');
    expect(hint.textContent).toContain('33%');
    expect(card.getValues().tramplePct).toBeNull();
    expect(card.validate()).toEqual({ valid: true, errors: [] });

    // Type 33 -> syncs slider and aria-valuetext
    num.value = '33';
    num.dispatchEvent(new Event('input', { bubbles: true }));
    expect(slider.value).toBe('33');
    expect(slider.getAttribute('aria-valuetext')).toBe('33%');
    expect(card.getValues().tramplePct).toBe(33);

    // Move slider to 45 -> syncs number input
    slider.value = '45';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(num.value).toBe('45');
    expect(slider.getAttribute('aria-valuetext')).toBe('45%');
    expect(card.getValues().tramplePct).toBe(45);

    // Move slider to 0 -> records 0 (distinct from blank)
    slider.value = '0';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(num.value).toBe('0');
    expect(slider.getAttribute('aria-valuetext')).toBe('0%');
    expect(card.getValues().tramplePct).toBe(0);

    // Click Clear -> returns to blank (null)
    clearBtn.click();
    expect(num.value).toBe('');
    expect(slider.value).toBe('0');
    expect(slider.getAttribute('aria-valuetext')).toBe('Not recorded');
    expect(card.getValues().tramplePct).toBeNull();
  });

  it('validates 0..100 inclusive and shows icon + text error on out-of-range input', () => {
    const card = renderPostGrazeCard();
    const num = card.container.querySelector('[data-testid="obs-card-trample-pct"]');
    const err = card.container.querySelector('[data-testid="obs-card-trample-error"]');

    expect(err.hidden).toBe(true);

    for (const bad of ['-1', '101']) {
      num.value = bad;
      num.dispatchEvent(new Event('input', { bubbles: true }));
      const res = card.validate();
      expect(res.valid).toBe(false);
      expect(err.hidden).toBe(false);
      expect(err.textContent.trim().length).toBeGreaterThan(0);
      expect(err.querySelector('[aria-hidden="true"]')).not.toBeNull();
      expect(num.getAttribute('aria-invalid')).toBe('true');
    }

    num.value = '33';
    num.dispatchEvent(new Event('input', { bubbles: true }));
    expect(card.validate()).toEqual({ valid: true, errors: [] });
    expect(err.hidden).toBe(true);
    expect(num.hasAttribute('aria-invalid')).toBe(false);
  });

  it('hides Trampled (%) when hideTrample is true (confinement / no_pasture)', () => {
    const card = renderPostGrazeCard({ hideTrample: true });
    expect(card.container.querySelector('[data-testid="obs-card-trample-pct"]')).toBeNull();
    expect(card.container.querySelector('[data-testid="obs-card-trample-slider"]')).toBeNull();
    expect(Object.hasOwn(card.getValues(), 'tramplePct')).toBe(false);
  });
});

describe('trample % close-out UI — Close Event and Edit paddock window (released)', () => {
  it('Close Event writes tramplePct to land window close observation and hides it on confinement', () => {
    const evt = EventEntity.create({ id: EVT_ID, operationId: OP_ID, farmId: FARM_ID, name: 'Spring Graze', dateIn: '2026-05-01' });
    add('events', evt, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('eventPaddockWindows', PwEntity.create({ id: PW_LAND, operationId: OP_ID, eventId: EVT_ID, locationId: LAND_ID, dateOpened: '2026-05-01' }), PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
    add('eventPaddockWindows', PwEntity.create({ id: PW_CONF, operationId: OP_ID, eventId: EVT_ID, locationId: CONF_ID, dateOpened: '2026-05-01' }), PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');

    openCloseEventSheet(evt, OP_ID);
    const num = document.querySelector('[data-testid="close-event-postgraze"] [data-testid="obs-card-trample-pct"]');
    expect(num).not.toBeNull();
    // Inactive confinement card must not render Trampled (%)
    const inactive = document.querySelector(`[data-testid="close-event-postgraze-inactive-${CONF_ID}"]`);
    expect(inactive.querySelector('[data-testid="obs-card-trample-pct"]')).toBeNull();

    // Out-of-range blocks Save
    num.value = '150';
    num.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-testid="close-event-save"]').click();
    expect(getAll('paddockObservations')).toHaveLength(0);

    // Valid 33 saves onto land window only
    num.value = '33';
    num.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-testid="close-event-save"]').click();
    const obs = getAll('paddockObservations').filter((o) => o.type === 'close');
    expect(obs).toHaveLength(1);
    expect(obs[0].locationId).toBe(LAND_ID);
    expect(obs[0].tramplePct).toBe(33);
  });

  it('Edit paddock window loads, preserves, updates, and clears tramplePct, and blocks out-of-range Save', () => {
    const evt = EventEntity.create({ id: EVT_ID, operationId: OP_ID, farmId: FARM_ID, name: 'Closed Graze', dateIn: '2026-05-01', dateOut: '2026-05-05' });
    const pw = PwEntity.create({ id: PW_LAND, operationId: OP_ID, eventId: EVT_ID, locationId: LAND_ID, dateOpened: '2026-05-01', dateClosed: '2026-05-05' });
    const closeObs = ObsEntity.create({ operationId: OP_ID, locationId: LAND_ID, observedAt: '2026-05-05T12:00:00Z', type: 'close', source: 'event', sourceId: PW_LAND, residualHeightCm: 10, tramplePct: 33 });
    add('events', evt, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('eventPaddockWindows', pw, PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
    add('paddockObservations', closeObs, ObsEntity.validate, ObsEntity.toSupabaseShape, 'paddock_observations');

    openEditPaddockWindowDialog(pw, evt, OP_ID);
    const num = document.querySelector(`[data-testid="edit-pw-postgraze-${PW_LAND}"] [data-testid="obs-card-trample-pct"]`);
    const slider = document.querySelector(`[data-testid="edit-pw-postgraze-${PW_LAND}"] [data-testid="obs-card-trample-slider"]`);
    const residual = document.querySelector(`[data-testid="edit-pw-postgraze-${PW_LAND}"] [data-testid="obs-card-residual-height"]`);
    const saveCardBtn = document.querySelector(`[data-testid="edit-pw-postgraze-save-${PW_LAND}"]`);
    expect(num.value).toBe('33');
    expect(slider.value).toBe('33');

    // Editing residual height preserves tramplePct
    residual.value = '5';
    residual.dispatchEvent(new Event('input', { bubbles: true }));
    saveCardBtn.click();
    expect(getAll('paddockObservations').find((o) => o.id === closeObs.id).tramplePct).toBe(33);

    // Out-of-range blocks Save
    num.value = '120';
    num.dispatchEvent(new Event('input', { bubbles: true }));
    saveCardBtn.click();
    expect(getAll('paddockObservations').find((o) => o.id === closeObs.id).tramplePct).toBe(33);

    // Clear + Save clears to null
    document.querySelector(`[data-testid="edit-pw-postgraze-${PW_LAND}"] [data-testid="obs-card-trample-clear"]`).click();
    saveCardBtn.click();
    expect(getAll('paddockObservations').find((o) => o.id === closeObs.id).tramplePct).toBeNull();
  });

  it('Sub-move close writes tramplePct onto closed land window and omits it on confinement', () => {
    const evt = EventEntity.create({ id: EVT_ID, operationId: OP_ID, farmId: FARM_ID, name: 'Submove Graze', dateIn: '2026-05-01' });
    const pwLand = PwEntity.create({ id: PW_LAND, operationId: OP_ID, eventId: EVT_ID, locationId: LAND_ID, dateOpened: '2026-05-01' });
    add('events', evt, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('eventPaddockWindows', pwLand, PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');

    const pwConf = PwEntity.create({ id: PW_CONF, operationId: OP_ID, eventId: EVT_ID, locationId: CONF_ID, dateOpened: '2026-05-01' });
    add('eventPaddockWindows', pwConf, PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
    openSubmoveCloseSheet([pwLand, pwConf], OP_ID);
    const num = document.querySelector('[data-testid="submove-close-postgraze"] [data-testid="obs-card-trample-pct"]');
    expect(num).not.toBeNull();
    num.value = '40';
    num.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-testid="submove-close-save"]').click();
    const obs = getAll('paddockObservations').filter((o) => o.type === 'close' && o.sourceId === PW_LAND);
    expect(obs).toHaveLength(1);
    expect(obs[0].tramplePct).toBe(40);
    expect(getAll('paddockObservations').filter((o) => o.sourceId === PW_CONF)).toHaveLength(0);
  });
});
