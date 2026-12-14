/** @file Design review round 2: + Add feed saves the paddock the farmer picked on every line (M13). */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { openAddMode, closeForm, renderInlineFeedForm, getFormState } from '../../src/features/events/feed-entry-inline-form.js';
import { _reset, add, getAll, setSyncAdapter } from '../../src/data/store.js';
import * as BatchEntity from '../../src/entities/batch.js';
import * as PwEntity from '../../src/entities/event-paddock-window.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as OperationEntity from '../../src/entities/operation.js';

const OP = '00000000-0000-0000-0000-0000000013aa';
const EV = '00000000-0000-0000-0000-0000000013cc';
const FARM = '00000000-0000-0000-0000-0000000013ab';
const NORTH = '00000000-0000-0000-0000-0000000013d1';
const SOUTH = '00000000-0000-0000-0000-0000000013d2';
const EAST = '00000000-0000-0000-0000-0000000013d3';
const WEST = '00000000-0000-0000-0000-0000000013d4';
const HAY = '00000000-0000-0000-0000-0000000013e1';
const SIL = '00000000-0000-0000-0000-0000000013e2';
const FT = '00000000-0000-0000-0000-0000000013bb';

function seed() {
  _reset();
  setSyncAdapter(null);
  add('operations', OperationEntity.create({ id: OP, name: 'Farm', timezone: 'America/New_York' }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  for (const [id, name] of [[NORTH, 'North'], [SOUTH, 'South'], [EAST, 'East'], [WEST, 'West']]) {
    add('locations', LocationEntity.create({ id, operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture' }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  }
  // North, East and West are open now; South closed long ago.
  const windows = [
    { id: 'w-n', locationId: NORTH, dateOpened: '2026-05-01', timeOpened: null },
    { id: 'w-s', locationId: SOUTH, dateOpened: '2026-05-05', timeOpened: '06:00', dateClosed: '2026-05-12', timeClosed: null },
    { id: 'w-e', locationId: EAST, dateOpened: '2026-05-12', timeOpened: null },
    { id: 'w-w', locationId: WEST, dateOpened: '2026-05-20', timeOpened: null },
  ];
  for (const w of windows) add('eventPaddockWindows', PwEntity.create({ ...w, eventId: EV, operationId: OP }), PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
  for (const [id, name] of [[HAY, 'Hay'], [SIL, 'Silage']]) {
    add('batches', BatchEntity.create({ id, operationId: OP, feedTypeId: FT, name, quantity: 100, remaining: 90, unit: 'bale', weightPerUnitKg: 20, dmPct: 85 }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  }
}

describe('+ Add feed saves the picked paddock (M13)', () => {
  const event = { id: EV, operationId: OP, dateIn: '2026-05-01', dateOut: null };
  beforeEach(() => { seed(); closeForm(); });
  afterEach(() => closeForm());

  it('picking an older open paddock saves it on both lines, not the newest paddock', () => {
    openAddMode(event);
    const box = document.createElement('div');
    document.body.appendChild(box);
    renderInlineFeedForm(box, { event, operationId: OP });
    const select = box.querySelector('[data-testid="feed-form-paddock"]');
    expect([...select.options].map(o => o.textContent)).toEqual(['West', 'East', 'North']);
    expect(getFormState().locationId).toBe(WEST);

    // Pick East (not the newest, West).
    select.value = EAST;
    select.dispatchEvent(new Event('change'));
    expect(getFormState().locationId).toBe(EAST);

    // Two batches, a quantity on each.
    for (const name of ['Hay', 'Silage']) {
      const card = [...box.querySelectorAll('.batch-sel')].find(n => n.textContent.trim().startsWith(name));
      expect(card).toBeTruthy();
      card.click();
    }
    // The form re-rendered on each pick; the paddock stays East.
    expect(box.querySelector('[data-testid="feed-form-paddock"]').value).toBe(EAST);
    const qty = [...box.querySelectorAll('input.qty-val')];
    expect(qty).toHaveLength(2);
    for (const input of qty) {
      input.value = '3';
      input.dispatchEvent(new Event('input'));
    }
    const date = box.querySelector('input[type="date"]');
    box.querySelector('[data-testid="feed-form-save"]').click();

    const saved = getAll('eventFeedEntries');
    expect(saved).toHaveLength(2);
    expect(saved.map(e => e.batchId).sort()).toEqual([HAY, SIL].sort());
    expect(saved.map(e => e.locationId)).toEqual([EAST, EAST]);
    box.remove();
  });
});
