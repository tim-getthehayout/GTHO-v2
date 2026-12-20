import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import * as FeedType from '../../src/entities/feed-type.js';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import { resetForms, seed, queueSpy, button, fill, OP, FARM } from './manual-entry-helpers.js';
import { getAll, getById, update, mergeRemote, setActiveFarm } from '../../src/data/store.js';
import * as EventEntity from '../../src/entities/event.js';
import * as Location from '../../src/entities/location.js';
import * as Window from '../../src/entities/event-paddock-window.js';
import * as GroupWindow from '../../src/entities/event-group-window.js';
import * as Group from '../../src/entities/group.js';
import * as Animal from '../../src/entities/animal.js';
import * as Membership from '../../src/entities/animal-group-membership.js';
import * as Weight from '../../src/entities/animal-weight-record.js';
import * as Batch from '../../src/entities/batch.js';
import * as Entry from '../../src/entities/event-feed-entry.js';
import * as Check from '../../src/entities/event-feed-check.js';
import * as Item from '../../src/entities/event-feed-check-item.js';
import * as Chart from '../../src/ui/dmi-chart.js';
import { renderDashboard } from '../../src/features/dashboard/index.js';
import { openEventDetailSheet, closeEventDetailSheet } from '../../src/features/events/detail.js';
import { openFeedCheckSheet } from '../../src/features/feed/check.js';
import { openEditFeedCheckDialog } from '../../src/features/events/edit-feed-check.js';
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function savePool(panel){ button(panel, 'Save').click(); panel.querySelector('[data-testid="pool-plausibility-save-anyway"]')?.click(); }
let event, dashboard, rendered, queued;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-10T12:00:00-05:00'));
  resetForms(); setActiveFarm(FARM);
  seed('feedTypes',FeedType,{id:'type',name:'Hay',category:'forage',unit:'bale'});
  event = seed('events', EventEntity, { id: 'event', farmId: FARM });
  seed('locations', Location, { id: 'pasture', farmId: FARM, name: 'Yard', type: 'confinement' });
  seed('eventPaddockWindows', Window, { eventId: event.id, locationId: 'pasture', dateOpened: '2026-11-05', timeOpened: '09:00' });
  seed('groups', Group, { id: 'herd', name: 'Herd' });
  seed('animals', Animal, { id: 'cow', tagNum: 'C1' });
  seed('animalWeightRecords', Weight, { animalId: 'cow', weightKg: 500, source: 'manual', recordedAt: '2026-11-01T00:00:00' });
  seed('animalGroupMemberships', Membership, { animalId: 'cow', groupId: 'herd', dateJoined: '2026-11-01' });
  seed('eventGroupWindows', GroupWindow, { eventId: event.id, groupId: 'herd', dateJoined: '2026-11-05', timeJoined: '09:00', headCount: 1, avgWeightKg: 500 });
  seed('batches', Batch, { id: 'hay', name: 'Hay', feedTypeId: 'type', unit: 'bale', quantity: 20, remaining: 8, weightPerUnitKg: 100, dmPct: 100 });
  seed('eventFeedEntries', Entry, { id: 'delivery', kind:'inventory_feeding',feedTypeId:'type',unitSnapshot:'bale',weightPerUnitKgSnapshot:100,dmPctSnapshot:100,eventId: event.id, locationId: 'pasture', batchId: 'hay', date: '2026-11-05', time: '10:00', quantity: 12 });
  const opening = seed('eventFeedChecks', Check, { eventId: event.id, date: '2026-11-05', time: '09:00' });
  seed('eventFeedCheckItems', Item, { feedCheckId: opening.id, locationId: 'pasture', batchId: 'hay', remainingQuantity: 2.5 });
  await flush();
  rendered = vi.spyOn(Chart, 'renderDmiChart'); queued = queueSpy();
  dashboard = document.createElement('main'); document.body.append(dashboard); renderDashboard(dashboard);
  openEventDetailSheet(event, OP, FARM);
});
afterEach(() => { closeEventDetailSheet(); dashboard?.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });
const latest = compact => rendered.mock.calls.filter(([, , options]) => !!options.compact === compact).at(-1)?.[0];
async function refreshed(work) {
  const detail = document.querySelector('[data-testid="detail-dmi-chart"]'), card = dashboard.querySelector('[data-testid="dashboard-card-grid"]');
  const oldDetail = detail.firstChild, oldCard = card.firstChild, count = rendered.mock.calls.length;
  work(); await flush(); expect(rendered.mock.calls.length).toBeGreaterThanOrEqual(count + 2);
  expect(detail.firstChild).not.toBe(oldDetail); expect(card.firstChild).not.toBe(oldCard);
  expect(latest(true).map(day => day.result)).toEqual(latest(false).map(day => day.result));
}
// Nov 5 09:00 → Nov 9 13:00 is 100 elapsed hours; each full bar day inside it holds 24 of them:
// 750 kg eaten → 180, 850 kg → 204.
it('mounted charts refresh through real check Save, item-only Edit and Delete without reopening', async () => {
  expect(rendered.mock.calls).toHaveLength(2);
  openFeedCheckSheet(event, OP); const panel = document.querySelector('#feed-check-sheet-panel');
  fill(panel, 'input[type="date"]', '2026-11-09', 'change'); fill(panel, 'input[type="time"]', '13:00'); fill(panel, 'input[type="number"]', '7');
  await refreshed(() => savePool(panel));
  const check = getAll('eventFeedChecks').find(row => row.date === '2026-11-09'), item = getAll('eventFeedCheckItems').find(row => row.feedCheckId === check.id);
  expect(queued('event_feed_checks').at(-1)).toMatchObject({ date: '2026-11-09', time: '13:00' });
  expect(latest(true)[0].result).toMatchObject({ status: 'actual', storedDmiKg: 180 });
  openEditFeedCheckDialog(check, item, event, OP); let edit = document.querySelector('#edit-fc-panel');
  fill(edit, 'input[type="time"]', '13:00'); fill(edit, 'input[type="number"]', '6');
  await refreshed(() => savePool(edit)); expect(latest(true)[0].result.storedDmiKg).toBe(204);
  openEditFeedCheckDialog(getById('eventFeedChecks', check.id), getAll('eventFeedCheckItems').find(row=>row.feedCheckId===check.id), event, OP); edit = document.querySelector('#edit-fc-panel');
  vi.spyOn(window, 'confirm').mockReturnValue(true); await refreshed(() => button(edit, 'Delete').click());
  expect(getById('eventFeedChecks', check.id)).toBeUndefined(); expect(latest(true)[0].result.storedDmiKg).toBe(12.5);
});
it('remote header/item and delivery changes redraw both charts; teardown and repeated mounts do not duplicate subscriptions', async () => {
  let check, item;
  await refreshed(() => { check = Check.create({ operationId: OP, eventId: event.id, date: '2026-11-09', time: '13:00' }); mergeRemote('eventFeedChecks', [check]); });
  await refreshed(() => { item = Item.create({ operationId: OP, feedCheckId: check.id, batchId:null,feedTypeId:'type',unitSnapshot:'bale',weightPerUnitKgSnapshot:100,dmPctSnapshot:100,locationId: 'pasture', remainingQuantity: 7 }); mergeRemote('eventFeedCheckItems', [item]); });
  expect(latest(true)[0].result.storedDmiKg).toBe(180);
  await refreshed(() => mergeRemote('eventFeedCheckItems', [{ ...item, remainingQuantity: 6, updatedAt: new Date().toISOString() }]));
  expect(latest(true)[0].result.storedDmiKg).toBe(204);
  // OI-0350: 08:59 clamps to 09:00 open (= opening check stamp), so delivery now ranks after the check.
  await refreshed(() => update('eventFeedEntries', 'delivery', { time: '08:59' }, Entry.validate, Entry.toSupabaseShape, 'event_feed_entries'));
  expect(latest(true)[0].result.storedDmiKg).toBe(204);
  renderDashboard(dashboard); openEventDetailSheet(event, OP, FARM); const count = rendered.mock.calls.length;
  update('eventFeedCheckItems', item.id, { remainingQuantity: 5 }, Item.validate, Item.toSupabaseShape, 'event_feed_check_items');
  await flush(); expect(rendered.mock.calls).toHaveLength(count + 2);
  closeEventDetailSheet(); dashboard.remove(); const closed = rendered.mock.calls.length;
  mergeRemote('eventFeedCheckItems', [{ ...item, remainingQuantity: 4, updatedAt: new Date().toISOString() }]);
  await flush(); expect(rendered.mock.calls).toHaveLength(closed);
});

it('the mounted inline delivery clock editor refreshes DMI without touching inventory or a focused draft on check refresh', async () => {
  const closing = seed('eventFeedChecks', Check, { eventId: event.id, date: '2026-11-09', time: '13:00' });
  const item = seed('eventFeedCheckItems', Item, { feedCheckId: closing.id, locationId: 'pasture', batchId: 'hay', remainingQuantity: 7 });
  await flush(); expect(latest(true)[0].result.storedDmiKg).toBe(180);
  button(document.querySelector('[data-testid="detail-feed-entries"]'), 'Edit').click();
  const form = document.querySelector('[data-testid="feed-entry-inline-form"]'), clock = form.querySelector('input[type="time"]');
  expect(clock.value).toBe('10:00'); fill(form, 'input[type="time"]', '08:59'); clock.focus();
  await refreshed(() => update('eventFeedCheckItems', item.id, { remainingQuantity: 6 }, Item.validate, Item.toSupabaseShape, 'event_feed_check_items'));
  expect(document.activeElement).toBe(clock); expect(clock.value).toBe('08:59'); expect(clock.isConnected).toBe(true);
  const inventory = JSON.stringify({ batch: getById('batches', 'hay'), balances: getAll('batchLocationBalances') });
  // OI-0350: 08:59 clamps to 09:00 open (= opening check stamp), so delivery now ranks after the check.
  await refreshed(() => button(form, 'Save changes').click()); expect(latest(true)[0].result.storedDmiKg).toBe(204);
  expect(getById('eventFeedEntries', 'delivery').time).toBe('08:59'); expect(queued('event_feed_entries').at(-1).time).toBe('08:59');
  expect(JSON.stringify({ batch: getById('batches', 'hay'), balances: getAll('batchLocationBalances') })).toBe(inventory);
  dashboard.remove(); document.querySelector('[data-testid="event-detail-view"]').remove(); const count = rendered.mock.calls.length;
  update('eventFeedEntries', 'delivery', { time: '09:01' }, Entry.validate, Entry.toSupabaseShape, 'event_feed_entries'); await flush();
  expect(rendered.mock.calls).toHaveLength(count);
});

it('mounted Dashboard and Detail label partial pool brackets Forecast and complete brackets Actual, keeping target summaries explicit',async()=>{
 seed('feedTypes',FeedType,{id:'straw-type',name:'Straw',category:'forage',unit:'bale'});
 seed('batches',Batch,{id:'straw',name:'Straw',feedTypeId:'straw-type',unit:'bale',quantity:10,remaining:7,weightPerUnitKg:100,dmPct:100});
 seed('eventFeedEntries',Entry,{eventId:event.id,locationId:'pasture',batchId:'straw',feedTypeId:'straw-type',kind:'inventory_feeding',date:'2026-11-05',time:'10:00',quantity:3,unitSnapshot:'bale',weightPerUnitKgSnapshot:100,dmPctSnapshot:100});
 const opening=getAll('eventFeedChecks').find(row=>row.date==='2026-11-05');seed('eventFeedCheckItems',Item,{feedCheckId:opening.id,locationId:'pasture',feedTypeId:'straw-type',remainingQuantity:2,unitSnapshot:'bale',weightPerUnitKgSnapshot:100,dmPctSnapshot:100});await flush();
 const saveType=(type,quantity)=>{openFeedCheckSheet(event,OP);const panel=document.querySelector('#feed-check-sheet-panel');fill(panel,'[data-testid="pool-date"]','2026-11-09','change');fill(panel,'[data-testid="pool-time"]','13:00');for(const id of ['type','straw-type'])panel.querySelector(`[data-testid="pool-select-${id}-pasture"]`).checked=id===type;fill(panel,`[data-testid="pool-remaining-${type}-pasture"]`,String(quantity));savePool(panel);expect(panel.querySelector('.auth-error').textContent).toBe('');};
 saveType('type',7);await flush();
 for(const root of [dashboard,document.querySelector('[data-testid="detail-dmi-chart"]')]){const bar=root.querySelector('[data-dmi-date="2026-11-08"]');expect(bar.dataset.dmiStatus).toBe('estimated');expect(bar.textContent).toContain('Forecast');expect(root.querySelector('[data-testid="dmi-today-status"]').textContent).toBe('Forecast');}
 expect(document.querySelector('[data-testid="detail-hero-line"]').textContent).toContain('DMI target (forecast)');expect(document.querySelector('[data-testid="detail-dmi-npk"]').textContent).toContain('DMI target (forecast)');expect(dashboard.querySelector('[data-testid="dashboard-loc-card-event"]').textContent).toContain('DMI target (forecast)');
 saveType('straw-type',2);await flush();
 for(const root of [dashboard,document.querySelector('[data-testid="detail-dmi-chart"]')]){const bar=root.querySelector('[data-dmi-date="2026-11-08"]');expect(bar.dataset.dmiStatus).toBe('actual');expect(bar.textContent).toContain('Actual');expect(bar.textContent).not.toContain('Forecast');}
});
