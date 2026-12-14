/**
 * @file Feed-locations D2 (brief 7.2 point 4, Tim Q-L4 B): the Approve card for the two placement
 * tables shows plain labels and farm names, never column names or ids the device knows. No new
 * card type: the same bulk preview card. Synthetic ids only.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import en from '../../../src/i18n/locales/en.json';
import { setLocale } from '../../../src/i18n/i18n.js';
import { renderPreviewCard } from '../../../src/features/onboarding/client/preview-card.js';
import { mergeRemote, _reset } from '../../../src/data/store.js';

beforeAll(() => setLocale('en', en));

const OP = '00000000-0000-4000-8000-00000000b001';
const BATCH = '00000000-0000-4000-8000-0000000000b1';
const BARN = '00000000-0000-4000-8000-0000000000c1';
const PAD = '00000000-0000-4000-8000-0000000000c2';
const API = { approve: async () => ({}), previewPage: async () => ({}) };
const card = (table, rows) => renderPreviewCard({ tool: 'bulk_insert', table, preview_id: 'gtp_FakePlacementPreview0001', label: 'Insert ' + rows.length + ' ' + table, counts: { rows: rows.length }, page: 1, total_pages: 1, rows: rows.map((after, i) => ({ row: i + 1, after })), errors: [] }, { operationId: OP, api: API, newKey: () => 'key-placement-0001' });
const rowsOf = (el) => [...el.querySelectorAll('[data-testid="guided-preview-rows"] li')].map((li) => li.textContent);

describe('placement cards (feed-locations 7.2 point 4)', () => {
  beforeEach(() => {
    _reset();
    mergeRemote('batches', [{ id: BATCH, operationId: OP, name: 'Orchard grass 2026' }]);
    mergeRemote('locations', [{ id: BARN, operationId: OP, name: 'Hay barn' }, { id: PAD, operationId: OP, name: 'Field pad' }]);
  });

  it('batch_location_balances: Batch, Stored at, Quantity there, with the names the device knows', () => {
    const el = card('batch_location_balances', [{ id: 'r1', operation_id: OP, batch_id: BATCH, location_id: BARN, quantity: 40 }, { id: 'r2', operation_id: OP, batch_id: BATCH, location_id: PAD, quantity: 20 }]);
    expect(rowsOf(el)).toEqual([
      'Row 1: Batch: Orchard grass 2026, Stored at: Hay barn, Quantity there: 40',
      'Row 2: Batch: Orchard grass 2026, Stored at: Field pad, Quantity there: 20',
    ]);
  });

  it('batch_moves: Batch, Placed at, Quantity, Date; no from place, no column names', () => {
    const el = card('batch_moves', [{ id: 'm1', operation_id: OP, batch_id: BATCH, from_location_id: null, to_location_id: BARN, quantity: 40, moved_at: '2026-11-20' }]);
    expect(rowsOf(el)).toEqual(['Row 1: Batch: Orchard grass 2026, Placed at: Hay barn, Quantity: 40, Date: 2026-11-20']);
    expect(el.textContent).not.toMatch(/to_location_id|moved_at|from_location_id|batch_id/);
  });

  it('a name the device does not have yet falls back to the stored value, and a missing value reads as blank', () => {
    const unknown = '00000000-0000-4000-8000-0000000000c7';
    const el = card('batch_location_balances', [{ batch_id: BATCH, location_id: unknown, quantity: null }]);
    expect(rowsOf(el)).toEqual(['Row 1: Batch: Orchard grass 2026, Stored at: ' + unknown + ', Quantity there: ' + en.onboarding.guided.blank]);
  });

  it('every other table keeps its row text', () => {
    const el = card('batches', [{ id: 'b', name: 'Hay', operation_id: OP }]);
    expect(rowsOf(el)[0]).toBe('Row 1: name: Hay');
  });
});
