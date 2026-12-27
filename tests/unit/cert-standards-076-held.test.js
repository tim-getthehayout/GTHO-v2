/**
 * Migration 076 explicit held proof. Schema 76 is released by default (ceiling 76, held []).
 * This file forces the certification gate to an EXPLICIT held pair (ceiling 76, held [76]) and
 * checks that capture fields, archive-instead-of-delete, and the Reports Hub columns stay off.
 * Default arguments of isCertificationCaptureReleased() read the module's own bindings, which a
 * vi.mock spread does not change, so the mocked gate evaluates the real function with the explicit pair.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

vi.mock('../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    isCertificationCaptureReleased: (...args) => (args.length === 0
      ? actual.isCertificationCaptureReleased(76, [76])
      : actual.isCertificationCaptureReleased(...args)),
  };
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, isCertificationCaptureReleased,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { add, getAll, getById, update } from '../../src/data/store.js';
import * as Store from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as Batch from '../../src/entities/batch.js';
import * as Animal from '../../src/entities/animal.js';
import * as Treatment from '../../src/entities/animal-treatment.js';
import * as PaddockWindow from '../../src/entities/event-paddock-window.js';
import * as Location from '../../src/entities/location.js';
import * as FeedType from '../../src/entities/feed-type.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as EventEntity from '../../src/entities/event.js';
import * as TreatmentType from '../../src/entities/treatment-type.js';
import * as Balance from '../../src/entities/batch-location-balance.js';
import * as Move from '../../src/entities/batch-move.js';
import { resetForms, seed, OP, FARM } from './manual-entry-helpers.js';
import { renderCertificationStandardsCard } from '../../src/features/settings/certification-standards.js';
import { openBatchSheet } from '../../src/features/feed/batch-sheets.js';
import { deleteBatchWithLocations } from '../../src/features/feed/batch-balances.js';
import { renderFeedScreen } from '../../src/features/feed/index.js';
import { openBatchDetails } from '../../src/features/feed/batch-detail.js';
import { openAnimalSheet, renderAnimalsScreen } from '../../src/features/animals/index.js';
import { confirmPartialBulkCull, undoPartialBulkCull, openCullSheet } from '../../src/features/animals/cull-sheet.js';
import { undoCompositeSplit } from '../../src/features/animals/split-heads.js';
import { openTreatmentSheet } from '../../src/features/health/treatment.js';
import { shouldOfferConfinementCapture } from '../../src/features/events/no-pasture.js';
import { openEditPaddockWindowDialog } from '../../src/features/events/edit-paddock-window.js';
import { renderStoredFeedInventoryReport } from '../../src/features/reports/stored-feed-inventory-report.js';
import { renderStoredFeedTraceReport } from '../../src/features/reports/stored-feed-trace-report.js';
import { renderDmiByAnimalReport } from '../../src/features/reports/dmi-by-animal-report.js';
import { renderReportPage } from '../../src/features/reports/index.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';

const SQL = resolve('supabase/migrations/076_certification_standards_capture.sql');
const COLUMNS = {
  operations: ['certification_standards'],
  batches: [
    'forage_crop_stage', 'grain_free_attested', 'organic_certified',
    'organic_certificate_ref', 'supplier_attestation_ref',
  ],
  animals: [
    'origin_type', 'born_raised_usa', 'source_farm', 'source_program_status',
    'acquired_date', 'aga_affidavit_received', 'aga_affidavit_ref',
    'exit_type', 'exit_destination',
    'disqualified_standards', 'disqualified_at', 'disqualification_reason', 'certifier_notified_at',
    'archived_at',
  ],
  animal_treatments: ['treatment_class', 'receipt_ref', 'archived_at'],
  event_paddock_windows: ['confinement_reason', 'confinement_note'],
};

beforeAll(() => setLocale('en', en));

function headersOf(root) {
  return [...root.querySelectorAll('th')].map((th) => th.firstChild.textContent);
}

describe('migration 076 explicit held [76] gate', () => {
  it('is released by default and stays off for an explicit held [76]', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77, 78]);
    expect(isCertificationCaptureReleased(RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS)).toBe(true);
    expect(isCertificationCaptureReleased(76, [])).toBe(true);
    expect(isCertificationCaptureReleased()).toBe(false);
    expect(isCertificationCaptureReleased(75, [76])).toBe(false);
    expect(isCertificationCaptureReleased(76, [76])).toBe(false);
    expect(STAGED_COLUMNS[76]).toEqual(COLUMNS);
    const names = Object.values(COLUMNS).flat();
    expect(names).toHaveLength(25);
    expect(new Set(names).size).toBe(24);
  });

  it('omits every 076 column from the five entity payloads and stamps onboarding at 76', () => {
    const operation = OperationEntity.create({
      name: 'Held farm', certificationStandards: ['opt', 'aga'],
    });
    const opShape = OperationEntity.toSupabaseShape(operation);
    expect(opShape).not.toHaveProperty('certification_standards');
    const onboard = OperationEntity.toOnboardingSupabaseShape(operation);
    expect(onboard.schema_version).toBe(76);
    expect(onboard).not.toHaveProperty('certification_standards');

    const batch = Batch.create({
      name: 'Hay', operationId: OP, feedTypeId: 'ft', quantity: 1, remaining: 1, unit: 'bale',
      forageCropStage: 'boot', grainFreeAttested: false, organicCertified: true,
      organicCertificateRef: 'OC', supplierAttestationRef: 'SA',
    });
    const batchShape = Batch.toSupabaseShape(batch);
    for (const column of COLUMNS.batches) expect(batchShape).not.toHaveProperty(column);

    const animal = Animal.create({
      operationId: OP, sex: 'female', originType: 'purchased', bornRaisedUsa: false,
      sourceFarm: 'North', sourceProgramStatus: 'aga_certified', acquiredDate: '2026-01-02',
      agaAffidavitReceived: true, agaAffidavitRef: 'D-1', exitType: 'sold', exitDestination: 'East',
      disqualifiedStandards: ['aga'], disqualifiedAt: '2026-12-26T12:00:00.000Z',
      disqualificationReason: 'treated', certifierNotifiedAt: '2026-12-27T12:00:00.000Z',
      archivedAt: '2026-12-28T12:00:00.000Z',
    });
    const animalShape = Animal.toSupabaseShape(animal);
    for (const column of COLUMNS.animals) expect(animalShape).not.toHaveProperty(column);

    const treatment = Treatment.create({
      operationId: OP, animalId: animal.id, treatedAt: '2026-12-01T12:00:00.000Z',
      treatmentClass: 'antibiotic', receiptRef: 'R-1', archivedAt: '2026-12-02T12:00:00.000Z',
    });
    const treatmentShape = Treatment.toSupabaseShape(treatment);
    for (const column of COLUMNS.animal_treatments) expect(treatmentShape).not.toHaveProperty(column);

    const window = PaddockWindow.create({
      operationId: OP, eventId: 'ev', locationId: 'loc', dateOpened: '2026-12-01',
      confinementReason: 'breeding', confinementNote: 'Barn',
    });
    const windowShape = PaddockWindow.toSupabaseShape(window);
    for (const column of COLUMNS.event_paddock_windows) expect(windowShape).not.toHaveProperty(column);
  });
});

describe('migration 076 SQL text contract', () => {
  const sql = readFileSync(SQL, 'utf8');

  it('wraps the file-only migration and stamps schema 76', () => {
    expect(sql).toContain('\nBEGIN;');
    expect(sql.trimEnd().endsWith('COMMIT;')).toBe(true);
    expect(sql).toContain('UPDATE public.operations SET schema_version = 76 WHERE schema_version < 76;');
  });

  it('defines all 25 columns, the checks, and both guards', () => {
    for (const column of Object.values(COLUMNS).flat()) expect(sql).toContain(column);
    expect(sql).toContain('ALTER TABLE public.animals');
    expect(sql).toContain('ALTER TABLE public.animal_treatments');
    expect(sql).toContain('char_length');
    expect(sql).toContain('length(btrim');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.guard_animals_disqualification()');
    expect(sql).toMatch(/guard_animals_disqualification\(\)[\s\S]*?LANGUAGE plpgsql\s+SET search_path = public, pg_temp/);
    expect(sql).toContain("current_user NOT IN ('authenticated', 'anon') OR auth.uid() IS NULL");
    expect(sql).toContain('IS NOT DISTINCT FROM');
    expect(sql).toContain('is_bot()');
    expect(sql).toContain('is_operation_admin');
    expect(sql).toContain("ERRCODE = '42501'");
    expect(sql).toContain('CREATE TRIGGER animals_disqualification_guard');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.guard_animals_disqualification() FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.guard_certification_record_delete()');
    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain('assistant_restore_fences');
    expect(sql.split('BEFORE DELETE').length - 1).toBe(3);
    expect(sql).toContain('batches_certification_retention_guard');
    expect(sql).toContain('animals_certification_retention_guard');
    expect(sql).toContain('animal_treatments_certification_retention_guard');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.guard_certification_record_delete() FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('REVOKE TRUNCATE ON TABLE public.batches, public.animals, public.animal_treatments FROM anon, authenticated;');
  });
});

describe('migration 076 explicit held [76] screens', () => {
  beforeEach(() => {
    resetForms('metric');
    update('operations', OP, { certificationStandards: ['aga', 'opt'], timezone: 'America/New_York' },
      OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  });

  it('renders no certification card, batch fields, animal fields, treatment class, or paddock reason', () => {
    expect(renderCertificationStandardsCard(OP)).toBeNull();

    const wrap = document.createElement('div');
    wrap.id = 'batch-sheet-wrap';
    wrap.className = 'sheet-wrap';
    const panel = document.createElement('div');
    panel.id = 'batch-sheet-panel';
    wrap.appendChild(panel);
    document.body.appendChild(wrap);
    seed('locations', Location, { id: 'barn', farmId: FARM, name: 'Barn', type: 'storage' });
    seed('feedTypes', FeedType, { id: 'hay', name: 'Hay', category: 'hay', unit: 'bale' });
    openBatchSheet(null, OP);
    expect(panel.querySelector('[data-testid="batch-cert-section"]')).toBeNull();
    expect(panel.querySelector('[data-testid="batch-crop-stage"]')).toBeNull();

    const animal = Animal.create({
      id: 'held-cow', operationId: OP, sex: 'female', name: 'Held cow', tagNum: 'H1',
      originType: 'purchased', disqualifiedStandards: ['aga'],
    });
    add('animals', animal, Animal.validate, Animal.toSupabaseShape, 'animals');
    openAnimalSheet(animal, OP, FARM);
    const animalPanel = document.getElementById('ae-sheet-panel');
    expect(animalPanel.querySelector('[data-testid="animal-cert-origin-section"]')).toBeNull();
    expect(animalPanel.querySelector('[data-testid="animal-origin-select"]')).toBeNull();
    expect(animalPanel.querySelector('[data-testid="animal-delete-btn"]')).not.toBeNull();
    expect(animalPanel.querySelector('[data-testid="animal-archive-held-cow"]')).toBeNull();
    expect(animalPanel.querySelector('[data-testid="treatment-archive-held-tx"]')).toBeNull();
    expect(animalPanel.querySelector('[data-testid="animal-treatments-show-archived"]')).toBeNull();

    const list = document.createElement('div');
    document.body.appendChild(list);
    renderAnimalsScreen(list);
    expect(list.querySelector('[data-testid="animals-show-archived"]')).toBeNull();

    openCullSheet(animal, OP);
    expect(document.querySelector('[data-testid="cull-exit-section"]')).toBeNull();

    const type = TreatmentType.create({
      id: 'tt-held', operationId: OP, name: 'Draxxin', categoryId: '00000000-0000-4000-8000-000000000099',
    });
    add('treatmentTypes', type, TreatmentType.validate, TreatmentType.toSupabaseShape, 'treatment_types');
    openTreatmentSheet(animal, OP);
    expect(document.querySelector('[data-testid="treatment-class-select"]')).toBeNull();
    expect(document.querySelector('[data-testid="treatment-aga-antibiotic-warning"]')).toBeNull();

    const loc = Location.create({
      id: 'pasture-held', operationId: OP, farmId: FARM, name: 'North', type: 'land', landUse: 'pasture',
    });
    add('locations', loc, Location.validate, Location.toSupabaseShape, 'locations');
    const event = EventEntity.create({ id: 'ev-held', operationId: OP, farmId: FARM });
    add('events', event, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    const pw = PaddockWindow.create({
      id: 'pw-held', operationId: OP, eventId: event.id, locationId: loc.id,
      dateOpened: '2026-12-01', dateClosed: '2026-12-20', noPasture: true,
      confinementReason: 'breeding', confinementNote: 'Barn',
    });
    add('eventPaddockWindows', pw, PaddockWindow.validate, PaddockWindow.toSupabaseShape, 'event_paddock_windows');
    expect(shouldOfferConfinementCapture(OP, pw)).toBe(false);
    openEditPaddockWindowDialog(pw, event, OP);
    expect(document.querySelector('[data-testid="edit-pw-pw-held-confinement-fields"]')).toBeNull();
  });

  it('shows no certification columns on inventory, trace, DMI, or the animals treatments table', () => {
    add('farms', FarmEntity.create({ id: 'farm-held', operationId: OP, name: 'Oak' }),
      FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
    add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
      FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
    add('batches', Batch.create({
      id: 'b-held', operationId: OP, feedTypeId: 'hay', name: 'Bought hay',
      source: 'purchase', quantity: 10, remaining: 4, unit: 'bale', purchaseDate: '2026-06-01',
      forageCropStage: 'boot',
    }), Batch.validate, Batch.toSupabaseShape, 'batches');
    add('animalTreatments', Treatment.create({
      id: 'tx-held', operationId: OP, animalId: 'held-cow', treatedAt: '2026-06-01T12:00:00.000Z',
      treatmentClass: 'antibiotic',
    }), Treatment.validate, Treatment.toSupabaseShape, 'animal_treatments');
    window.location.hash = '#/reports/storedFeedInventory?start=2026-01-01&end=2026-12-31';
    const inventory = document.createElement('main');
    document.body.appendChild(inventory);
    inventory.appendChild(renderStoredFeedInventoryReport());
    expect(headersOf(inventory)).not.toContain('Crop stage');
    window.location.hash = '#/reports/storedFeedTrace?start=2026-01-01&end=2026-12-31';
    const trace = document.createElement('main');
    document.body.appendChild(trace);
    trace.appendChild(renderStoredFeedTraceReport());
    expect(headersOf(trace)).not.toContain('Crop stage');
    const dmi = document.createElement('main');
    document.body.appendChild(dmi);
    dmi.appendChild(renderDmiByAnimalReport());
    expect(headersOf(dmi)).not.toContain('Origin');
    const animals = document.createElement('main');
    document.body.appendChild(animals);
    renderReportPage(animals, 'animals');
    expect(animals.querySelector('[data-testid="reports-animals-treatments-cert"]')).toBeNull();
  });
});

describe('migration 076 explicit held [76] deletes', () => {
  beforeEach(() => {
    resetForms('metric');
    vi.stubGlobal('confirm', () => true);
  });

  it('still deletes a batch, its balances, and its moves from the card and the detail', () => {
    const barn = Location.create({ id: 'barn-d', operationId: OP, farmId: FARM, name: 'Barn', type: 'storage' });
    add('locations', barn, Location.validate, Location.toSupabaseShape, 'locations');
    const batch = Batch.create({
      id: 'batch-del', operationId: OP, feedTypeId: 'hay', name: 'Delete me',
      quantity: 4, remaining: 4, unit: 'bale',
    });
    add('batches', batch, Batch.validate, Batch.toSupabaseShape, 'batches');
    add('batchLocationBalances', Balance.create({
      id: 'bal-del', operationId: OP, batchId: batch.id, locationId: barn.id, quantity: 4,
    }), Balance.validate, Balance.toSupabaseShape, 'batch_location_balances');
    add('batchMoves', Move.create({
      id: 'move-del', operationId: OP, batchId: batch.id, toLocationId: barn.id, quantity: 4, movedAt: '2026-12-01',
    }), Move.validate, Move.toSupabaseShape, 'batch_moves');
    localStorage.setItem('gtho_feed_view', 'batch');
    const screen = document.createElement('div');
    document.body.appendChild(screen);
    renderFeedScreen(screen);
    const cardDelete = screen.querySelector('[data-testid="feed-batch-delete-batch-del"]');
    expect(cardDelete).not.toBeNull();
    cardDelete.click();
    expect(getById('batches', batch.id)).toBeFalsy();
    expect(getAll('batchLocationBalances')).toHaveLength(0);
    expect(getAll('batchMoves')).toHaveLength(0);

    const again = Batch.create({
      id: 'batch-del-2', operationId: OP, feedTypeId: 'hay', name: 'Detail delete',
      quantity: 2, remaining: 2, unit: 'bale',
    });
    add('batches', again, Batch.validate, Batch.toSupabaseShape, 'batches');
    add('batchLocationBalances', Balance.create({
      operationId: OP, batchId: again.id, locationId: barn.id, quantity: 2,
    }), Balance.validate, Balance.toSupabaseShape, 'batch_location_balances');
    renderFeedScreen(screen);
    openBatchDetails(again.id, OP);
    const detailDelete = document.querySelector('[data-testid="feed-batch-detail-delete-batch-del-2"]');
    expect(detailDelete).not.toBeNull();
    detailDelete.click();
    expect(getById('batches', again.id)).toBeFalsy();
    expect(getAll('batchLocationBalances').some((row) => row.batchId === again.id)).toBe(false);
    expect(typeof deleteBatchWithLocations).toBe('function');
  });

  it('still removes an animal that has no child records, and undo still removes the spawned lot', () => {
    const animal = Animal.create({ id: 'del-cow', operationId: OP, sex: 'female', name: 'Delete cow', tagNum: 'D1' });
    add('animals', animal, Animal.validate, Animal.toSupabaseShape, 'animals');
    const removeSpy = vi.spyOn(Store, 'remove');
    openAnimalSheet(animal, OP, FARM);
    document.querySelector('[data-testid="animal-delete-btn"]').click();
    expect(removeSpy).toHaveBeenCalledWith('animals', animal.id, 'animals', { rejectOnFk: true });
    expect(getById('animals', animal.id)).toBeFalsy();
    removeSpy.mockRestore();

    const lot = Animal.create({
      id: 'lot-src', operationId: OP, sex: 'female', name: 'Lot', isBulk: true, bulkHeadCount: 10,
    });
    add('animals', lot, Animal.validate, Animal.toSupabaseShape, 'animals');
    const culled = confirmPartialBulkCull({
      animal: lot, cullDate: '2026-12-01', cullReason: 'Sold', headsToCull: 2, operationId: OP,
    });
    expect(getById('animals', culled.culledLotId)).toBeTruthy();
    undoPartialBulkCull(culled.undo);
    expect(getById('animals', culled.culledLotId)).toBeFalsy();
    expect(getById('animals', lot.id).bulkHeadCount).toBe(10);

    const spawned = Animal.create({
      id: 'split-new', operationId: OP, sex: 'female', name: 'Split lot', isBulk: true, bulkHeadCount: 3,
    });
    add('animals', spawned, Animal.validate, Animal.toSupabaseShape, 'animals');
    const source = getById('animals', lot.id);
    undoCompositeSplit({
      kind: 'partial-composite-split',
      sourceAnimalId: source.id,
      sourceHeadBefore: 10,
      newAnimalId: spawned.id,
    });
    expect(getById('animals', spawned.id)).toBeFalsy();
    expect(getById('animals', source.id).bulkHeadCount).toBe(10);
  });
});

describe('migration 076 backup step exists for a later restore', () => {
  it('is a function that fills absent defaults only', () => {
    expect(typeof BACKUP_MIGRATIONS[75]).toBe('function');
    const backup = {
      schema_version: 75,
      tables: {
        operations: [{ id: 'op', schema_version: 75, certification_standards: ['aga'] }],
        animals: [{ id: 'a', origin_type: 'purchased' }],
      },
    };
    const out = BACKUP_MIGRATIONS[75](backup);
    expect(out.schema_version).toBe(76);
    expect(out.tables.operations[0].certification_standards).toEqual(['aga']);
    expect(out.tables.animals[0].origin_type).toBe('purchased');
    expect(out.tables.animals[0].disqualified_standards).toEqual([]);
  });
});
