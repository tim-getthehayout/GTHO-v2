/**
 * Migration 076 as released. The live module is released by default (ceiling 78, held []),
 * so the default gate shows certification capture, archive-instead-of-delete, and the Reports
 * Hub columns. No mock forces the gate. Owner/admin role is stubbed for the capture screens.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../src/features/settings/member-management.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    getCurrentUserRole: async () => globalThis.__gthoCertRole ?? 'owner',
  };
});

import { RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, isCertificationCaptureReleased } from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { add, getAll, getById, update } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as Batch from '../../src/entities/batch.js';
import * as Animal from '../../src/entities/animal.js';
import * as Treatment from '../../src/entities/animal-treatment.js';
import * as PaddockWindow from '../../src/entities/event-paddock-window.js';
import * as Location from '../../src/entities/location.js';
import * as FeedType from '../../src/entities/feed-type.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as EventEntity from '../../src/entities/event.js';
import * as TreatmentType from '../../src/entities/treatment-type.js';
import * as Balance from '../../src/entities/batch-location-balance.js';
import * as Move from '../../src/entities/batch-move.js';
import * as Weight from '../../src/entities/animal-weight-record.js';
import * as Group from '../../src/entities/group.js';
import { resetForms, seed, fill, button, OP, FARM } from './manual-entry-helpers.js';
import { renderCertificationStandardsCard } from '../../src/features/settings/certification-standards.js';
import { openBatchSheet } from '../../src/features/feed/batch-sheets.js';
import { deleteBatchWithLocations } from '../../src/features/feed/batch-balances.js';
import { renderFeedScreen } from '../../src/features/feed/index.js';
import { openBatchDetails } from '../../src/features/feed/batch-detail.js';
import { openAnimalSheet, renderAnimalsScreen, openGroupSheet } from '../../src/features/animals/index.js';
import { confirmPartialBulkCull, undoPartialBulkCull, openCullSheet } from '../../src/features/animals/cull-sheet.js';
import { undoCompositeSplit } from '../../src/features/animals/split-heads.js';
import { openTreatmentSheet } from '../../src/features/health/treatment.js';
import { openPaddockWindows } from '../../src/features/events/open-cohort.js';
import { openEditPaddockWindowDialog } from '../../src/features/events/edit-paddock-window.js';
import { renderStoredFeedInventoryReport, storedFeedInventoryCsvModel } from '../../src/features/reports/stored-feed-inventory-report.js';
import { renderStoredFeedTraceReport } from '../../src/features/reports/stored-feed-trace-report.js';
import { renderDmiByAnimalReport, dmiByAnimalCsvModel } from '../../src/features/reports/dmi-by-animal-report.js';
import { renderReportPage } from '../../src/features/reports/index.js';
import { appendAnimalCertScreenColumns } from '../../src/features/reports/cert-columns.js';
import { renderSortableTable } from '../../src/features/reports/report-table.js';
import {
  optNoticeDeadlineDate, formatAffidavitScreen, formatExitScreen, formatTriState, formatStandardsList,
} from '../../src/features/cert/certification-helpers.js';
import * as Csv from '../../src/utils/csv.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';

const EM = '\u2014';
const TYPE_ID = '00000000-0000-4000-8000-00000000aa01';

beforeAll(() => setLocale('en', en));

beforeEach(() => {
  globalThis.__gthoCertRole = 'owner';
  resetForms('metric');
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete globalThis.__gthoCertRole;
});

function setStandards(codes, timezone = 'UTC') {
  update('operations', OP, { certificationStandards: codes, timezone },
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
}

function mountBatchSheet(existing = null) {
  const wrap = document.createElement('div');
  wrap.id = 'batch-sheet-wrap';
  wrap.className = 'sheet-wrap';
  const panel = document.createElement('div');
  panel.id = 'batch-sheet-panel';
  wrap.appendChild(panel);
  document.body.appendChild(wrap);
  openBatchSheet(existing, OP);
  return panel;
}

function headersOf(root) {
  return [...root.querySelectorAll('th')].map((th) => th.firstChild.textContent);
}

function csvText(root, testId = 'reports-csv-export') {
  const spy = vi.spyOn(Csv, 'downloadCsv').mockImplementation(() => {});
  try {
    root.querySelector(`[data-testid="${testId}"]`).click();
    return spy.mock.calls.at(-1)[1].replace(/^\uFEFF/, '');
  } finally {
    spy.mockRestore();
  }
}

function mountAnimals() {
  const root = document.createElement('div');
  document.body.appendChild(root);
  renderAnimalsScreen(root);
  const box = root.querySelector('[data-testid="animals-show-archived"]');
  if (box?.checked) box.click();
  root.querySelector('[data-testid="animals-filter-all"]')?.click();
  return root;
}

describe('migration 076 released default gate', () => {
  it('is released by default at ceiling 78 with nothing held', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(78);
    expect(HELD_SCHEMA_VERSIONS).toEqual([79]);
    expect(isCertificationCaptureReleased()).toBe(true);
  });
});

describe('migration 076 released entity round trip', () => {
  it('keeps null distinct from false, sorts standards, and trims text', () => {
    expect(isCertificationCaptureReleased()).toBe(true);

    const operation = OperationEntity.create({
      name: 'Released farm',
      certificationStandards: ['opt', 'bogus', 'aga', 'aga'],
    });
    expect(operation.certificationStandards).toEqual(['aga', 'opt']);
    expect(OperationEntity.validate(operation).valid).toBe(true);
    const opShape = OperationEntity.toSupabaseShape(operation);
    expect(opShape.certification_standards).toEqual(['aga', 'opt']);
    expect(opShape.schema_version).toBeUndefined();
    expect(OperationEntity.fromSupabaseShape(opShape).certificationStandards).toEqual(['aga', 'opt']);
    expect(OperationEntity.toOnboardingSupabaseShape(operation).schema_version).toBe(78);

    const batch = Batch.create({
      name: 'Hay', operationId: OP, feedTypeId: 'ft', quantity: 1, remaining: 1, unit: 'bale',
      grainFreeAttested: false, organicCertified: null, organicCertificateRef: '  OC-1  ',
      supplierAttestationRef: '   ', forageCropStage: 'boot',
    });
    expect(batch.grainFreeAttested).toBe(false);
    expect(batch.organicCertified).toBeNull();
    expect(batch.organicCertificateRef).toBe('OC-1');
    expect(batch.supplierAttestationRef).toBeNull();
    expect(Batch.validate(batch).valid).toBe(true);
    const batchShape = Batch.toSupabaseShape(batch);
    expect(batchShape.grain_free_attested).toBe(false);
    expect(batchShape.organic_certified).toBeNull();
    expect(batchShape.organic_certificate_ref).toBe('OC-1');
    const batchBack = Batch.fromSupabaseShape(batchShape);
    expect(batchBack.grainFreeAttested).toBe(false);
    expect(batchBack.organicCertified).toBeNull();
    expect(batchBack.forageCropStage).toBe('boot');
    const longRef = Batch.create({
      name: 'Hay', operationId: OP, feedTypeId: 'ft', quantity: 1, remaining: 1, unit: 'bale',
      organicCertificateRef: 'x'.repeat(121),
    });
    expect(Batch.validate(longRef).valid).toBe(false);
    const badStage = Batch.create({
      name: 'Hay', operationId: OP, feedTypeId: 'ft', quantity: 1, remaining: 1, unit: 'bale',
      forageCropStage: 'not-a-stage',
    });
    expect(badStage.forageCropStage).toBe('not-a-stage');
    expect(Batch.validate(badStage).valid).toBe(false);

    const animal = Animal.create({
      operationId: OP, sex: 'female', originType: 'purchased', bornRaisedUsa: false,
      agaAffidavitReceived: null, sourceFarm: '  North Farm  ',
      disqualifiedStandards: ['opt', 'nope', 'aga', 'aga'],
      exitType: 'sold', exitDestination: '  East buyer  ',
    });
    expect(animal.bornRaisedUsa).toBe(false);
    expect(animal.agaAffidavitReceived).toBeNull();
    expect(animal.sourceFarm).toBe('North Farm');
    expect(animal.exitDestination).toBe('East buyer');
    expect(animal.disqualifiedStandards).toEqual(['aga', 'opt']);
    expect(Animal.validate(animal).valid).toBe(true);
    const animalShape = Animal.toSupabaseShape(animal);
    expect(animalShape.born_raised_usa).toBe(false);
    expect(animalShape.aga_affidavit_received).toBeNull();
    expect(animalShape.disqualified_standards).toEqual(['aga', 'opt']);
    const animalBack = Animal.fromSupabaseShape(animalShape);
    expect(animalBack.bornRaisedUsa).toBe(false);
    expect(animalBack.agaAffidavitReceived).toBeNull();
    expect(animalBack.disqualifiedStandards).toEqual(['aga', 'opt']);
    expect(animalBack.originType).toBe('purchased');
    const tooLong = Animal.create({ operationId: OP, sex: 'female', sourceFarm: 'y'.repeat(121) });
    expect(Animal.validate(tooLong).valid).toBe(false);
    const badOrigin = Animal.create({ operationId: OP, sex: 'female', originType: 'imported' });
    expect(badOrigin.originType).toBe('imported');
    expect(Animal.validate(badOrigin).valid).toBe(false);

    const treatment = Treatment.create({
      operationId: OP, animalId: 'a', treatedAt: '2026-12-01T12:00:00.000Z',
      treatmentClass: 'vaccine', receiptRef: '  R-9  ',
    });
    expect(treatment.receiptRef).toBe('R-9');
    expect(Treatment.validate(treatment).valid).toBe(true);
    const treatmentShape = Treatment.toSupabaseShape(treatment);
    expect(treatmentShape.treatment_class).toBe('vaccine');
    expect(treatmentShape.receipt_ref).toBe('R-9');
    expect(treatmentShape.archived_at).toBeNull();
    expect(Treatment.fromSupabaseShape(treatmentShape).treatmentClass).toBe('vaccine');
    const badClass = Treatment.create({
      operationId: OP, animalId: 'a', treatedAt: '2026-12-01T12:00:00.000Z', treatmentClass: 'tonic',
    });
    expect(Treatment.validate(badClass).valid).toBe(false);
    const longReceipt = Treatment.create({
      operationId: OP, animalId: 'a', treatedAt: '2026-12-01T12:00:00.000Z', receiptRef: 'z'.repeat(121),
    });
    expect(Treatment.validate(longReceipt).valid).toBe(false);

    const window = PaddockWindow.create({
      operationId: OP, eventId: 'ev', locationId: 'loc', dateOpened: '2026-12-01',
      confinementReason: 'breeding', confinementNote: '  Night pen  ',
    });
    expect(window.confinementNote).toBe('Night pen');
    expect(PaddockWindow.validate(window).valid).toBe(true);
    const windowShape = PaddockWindow.toSupabaseShape(window);
    expect(windowShape.confinement_reason).toBe('breeding');
    expect(windowShape.confinement_note).toBe('Night pen');
    expect(PaddockWindow.fromSupabaseShape(windowShape).confinementReason).toBe('breeding');
    const longNote = PaddockWindow.create({
      operationId: OP, eventId: 'ev', locationId: 'loc', dateOpened: '2026-12-01',
      confinementNote: 'n'.repeat(501),
    });
    expect(PaddockWindow.validate(longNote).valid).toBe(false);
  });

  it('fills a version 75 backup forward without overwriting values that are already set', () => {
    const backup = {
      schema_version: 75,
      tables: {
        operations: [
          { id: 'op', schema_version: 75, certification_standards: ['aga'] },
          { id: 'op2', schema_version: 75 },
        ],
        batches: [
          { id: 'b1', forage_crop_stage: 'boot' },
          { id: 'b2' },
        ],
        animals: [
          { id: 'a1', origin_type: 'purchased' },
          { id: 'a2' },
        ],
        animal_treatments: [{ id: 't1' }],
        event_paddock_windows: [{ id: 'w1', confinement_note: 'Kept' }],
      },
    };
    const out = BACKUP_MIGRATIONS[75](JSON.parse(JSON.stringify(backup)));
    expect(out.schema_version).toBe(76);
    expect(out.tables.operations[0].certification_standards).toEqual(['aga']);
    expect(out.tables.operations[0].schema_version).toBe(76);
    expect(out.tables.operations[1].certification_standards).toEqual([]);
    expect(out.tables.batches[0].forage_crop_stage).toBe('boot');
    expect(out.tables.batches[0].grain_free_attested).toBeNull();
    expect(out.tables.batches[1].organic_certified).toBeNull();
    expect(out.tables.batches[1].supplier_attestation_ref).toBeNull();
    expect(out.tables.animals[0].origin_type).toBe('purchased');
    expect(out.tables.animals[0].archived_at).toBeNull();
    expect(out.tables.animals[0].disqualified_standards).toEqual([]);
    expect(out.tables.animals[1].origin_type).toBeNull();
    expect(out.tables.animals[1].disqualified_standards).toEqual([]);
    expect(out.tables.animal_treatments[0].treatment_class).toBeNull();
    expect(out.tables.animal_treatments[0].archived_at).toBeNull();
    expect(out.tables.event_paddock_windows[0].confinement_note).toBe('Kept');
    expect(out.tables.event_paddock_windows[0].confinement_reason).toBeNull();
  });
});

describe('migration 076 released settings', () => {
  it('lets an owner save standards and still save OPT without NOP', async () => {
    setStandards(['nop']);
    const card = renderCertificationStandardsCard(OP);
    document.body.appendChild(card);
    await vi.waitFor(() => expect(card.querySelector('[data-testid="settings-cert-aga"]')).toBeTruthy());
    card.querySelector('[data-testid="settings-cert-aga"]').click();
    card.querySelector('[data-testid="settings-cert-nop"]').click();
    card.querySelector('[data-testid="settings-cert-opt"]').click();
    const warning = card.querySelector('[data-testid="cert-opt-without-nop-warning"]');
    expect(warning).not.toBeNull();
    expect(warning.getAttribute('role')).toBe('status');
    expect(warning.querySelector('[aria-hidden="true"]').textContent).toBe('\u26A0');
    expect(warning.textContent.length).toBeGreaterThan(2);
    card.querySelector('[data-testid="settings-cert-save"]').click();
    expect(getById('operations', OP).certificationStandards).toEqual(['aga', 'opt']);
  });

  it('shows a read-only list to a member', async () => {
    globalThis.__gthoCertRole = 'member';
    setStandards(['aga', 'nop']);
    const card = renderCertificationStandardsCard(OP);
    document.body.appendChild(card);
    await vi.waitFor(() => expect(card.querySelector('[data-testid="settings-cert-standards-readonly"]')).toBeTruthy());
    expect(card.querySelector('[data-testid="settings-cert-aga"]')).toBeNull();
    expect(card.querySelector('[data-testid="settings-cert-save"]')).toBeNull();
    expect(card.querySelector('[data-testid="settings-cert-standards-readonly"]').textContent).toContain('AGA');
    expect(card.querySelector('[data-testid="settings-cert-standards-readonly"]').textContent).toContain('NOP');
  });
});

describe('migration 076 released batch sheet', () => {
  beforeEach(() => {
    seed('locations', Location, { id: 'barn', farmId: FARM, name: 'Hay barn', type: 'storage' });
    seed('feedTypes', FeedType, { id: 'hay', name: 'Grass hay', category: 'hay', unit: 'bale' });
  });

  function saveNew(panel, name) {
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-feed-type"]', 'hay', 'change');
    panel.querySelector('[data-testid="batch-sheet-name"]').value = name;
    panel.querySelector('[data-testid="batch-sheet-quantity"]').value = '5';
    panel.querySelector('[data-testid="batch-sheet-unit"]').value = 'bale';
    panel.querySelector('[data-testid="batch-location-item-barn"]').click();
    panel.querySelector('[data-testid="batch-sheet-save"]').click();
    return getAll('batches').find((row) => row.name === name);
  }

  it('keeps not recorded distinct from no, and shows organic fields for NOP', () => {
    setStandards(['aga']);
    const blank = mountBatchSheet();
    expect(blank.querySelector('[data-testid="batch-cert-section"]')).not.toBeNull();
    expect(blank.querySelector('[data-testid="batch-organic-certified"]')).toBeNull();
    expect(saveNew(blank, 'Blank grain').grainFreeAttested).toBeNull();

    document.body.replaceChildren();
    const noPanel = mountBatchSheet();
    noPanel.querySelector('[data-testid="batch-grain-free"]').value = 'false';
    expect(saveNew(noPanel, 'No grain').grainFreeAttested).toBe(false);

    document.body.replaceChildren();
    setStandards(['nop']);
    const organic = mountBatchSheet();
    expect(organic.querySelector('[data-testid="batch-organic-certified"]')).not.toBeNull();
    expect(organic.querySelector('[data-testid="batch-organic-cert-ref"]')).not.toBeNull();
    organic.querySelector('[data-testid="batch-organic-certified"]').value = 'true';
    organic.querySelector('[data-testid="batch-organic-cert-ref"]').value = '  OC-9  ';
    const saved = saveNew(organic, 'Organic hay');
    expect(saved.organicCertified).toBe(true);
    expect(saved.organicCertificateRef).toBe('OC-9');
  });
});

describe('migration 076 released animal and cull capture', () => {
  function cow(extra = {}) {
    const animal = Animal.create({
      id: extra.id || 'cow-1', operationId: OP, sex: 'female', name: extra.name || 'Daisy', tagNum: extra.tagNum || 'C1',
      ...extra,
    });
    add('animals', animal, Animal.validate, Animal.toSupabaseShape, 'animals');
    return animal;
  }

  function weigh(animalId) {
    add('animalWeightRecords', Weight.create({
      operationId: OP, animalId, recordedAt: '2026-12-01T12:00:00.000Z', weightKg: 400, source: 'manual',
    }), Weight.validate, Weight.toSupabaseShape, 'animal_weight_records');
  }

  it('shows origin and the AGA affidavit, and the 10-day OPT notice for both farm zones', async () => {
    expect(optNoticeDeadlineDate('2026-12-26T03:00:00Z', 'America/New_York')).toBe('2027-01-04');
    expect(optNoticeDeadlineDate('2026-12-26T03:00:00Z', 'UTC')).toBe('2027-01-05');

    setStandards(['aga', 'opt'], 'America/New_York');
    const animal = cow({ isBulk: true, bulkHeadCount: 6, name: 'Lot Daisy' });
    weigh(animal.id);
    openAnimalSheet(getById('animals', animal.id), OP, FARM);
    const panel = document.getElementById('ae-sheet-panel');
    await vi.waitFor(() => expect(panel.querySelector('[data-testid="animal-origin-select"]')).toBeTruthy());
    expect(panel.querySelector('[data-testid="animal-cert-lot-hint"]').textContent).toContain('6');
    expect(panel.querySelector('[data-testid="animal-aga-affidavit"]')).not.toBeNull();
    expect(panel.querySelector('[data-testid="animal-disq-lot-hint"]')).not.toBeNull();
    panel.querySelector('[data-testid="animal-origin-select"]').value = 'purchased';
    panel.querySelector('[data-testid="animal-aga-affidavit"]').value = 'true';
    panel.querySelector('[data-testid="animal-aga-affidavit-ref"]').value = 'D-14';
    panel.querySelector('[data-testid="animal-disqualified-opt"]').click();
    const date = panel.querySelector('[data-testid="animal-disqualified-date"]');
    date.value = '2026-12-26';
    date.dispatchEvent(new Event('change', { bubbles: true }));
    const warning = panel.querySelector('[data-testid="animal-opt-notice-warning"]');
    expect(warning.getAttribute('role')).toBe('status');
    expect(warning.querySelector('[aria-hidden="true"]').textContent).toBe('\u26A0');
    expect(warning.textContent).toContain('2027-01-05');
    button(panel, 'Save').click();
    await vi.waitFor(() => expect(getById('animals', animal.id).originType).toBe('purchased'));
    expect(getById('animals', animal.id).agaAffidavitReceived).toBe(true);
    expect(getById('animals', animal.id).agaAffidavitRef).toBe('D-14');
    expect(getById('animals', animal.id).disqualifiedStandards).toEqual(['opt']);
    expect(getById('animals', animal.id).disqualifiedAt).toBe('2026-12-26T12:00:00.000Z');

    setStandards(['opt'], 'UTC');
    openAnimalSheet(getById('animals', animal.id), OP, FARM);
    const again = document.getElementById('ae-sheet-panel');
    await vi.waitFor(() => expect(again.querySelector('[data-testid="animal-opt-notice-warning"]')).toBeTruthy());
    expect(again.querySelector('[data-testid="animal-opt-notice-warning"]').textContent).toContain('2027-01-05');
  });

  it('keeps disqualification unchanged when a member edits other fields', async () => {
    globalThis.__gthoCertRole = 'member';
    setStandards(['opt'], 'UTC');
    const animal = cow({
      notes: 'old note',
      disqualifiedStandards: ['opt', 'aga'],
      disqualifiedAt: '2026-12-01T12:00:00.000Z',
      disqualificationReason: 'Antibiotic',
      certifierNotifiedAt: '2026-12-02T12:00:00.000Z',
    });
    weigh(animal.id);
    openAnimalSheet(animal, OP, FARM);
    const panel = document.getElementById('ae-sheet-panel');
    await vi.waitFor(() => expect(panel.querySelector('[data-testid="animal-disqualification-readonly-note"]')).toBeTruthy());
    expect(panel.querySelector('[data-testid="animal-disqualified-opt"]')).toBeNull();
    const notes = [...panel.querySelectorAll('input[type="text"]')].find((node) => node.value === 'old note');
    notes.value = 'new note';
    button(panel, 'Save').click();
    await vi.waitFor(() => expect(getById('animals', animal.id).notes).toBe('new note'));
    const saved = getById('animals', animal.id);
    expect(saved.disqualifiedStandards).toEqual(['aga', 'opt']);
    expect(saved.disqualifiedAt).toBe('2026-12-01T12:00:00.000Z');
    expect(saved.disqualificationReason).toBe('Antibiotic');
    expect(saved.certifierNotifiedAt).toBe('2026-12-02T12:00:00.000Z');
  });

  it('copies exit type onto a partial culled lot and reuses the cull date', () => {
    setStandards(['aga']);
    const lot = cow({ id: 'cull-lot', name: 'Cull lot', isBulk: true, bulkHeadCount: 8, tagNum: null });
    openCullSheet(getById('animals', lot.id), OP);
    const panel = document.getElementById('cull-sheet-panel');
    expect(panel.querySelector('[data-testid="cull-exit-section"]')).not.toBeNull();
    expect(panel.querySelector('[data-testid="cull-exit-destination"]').getAttribute('placeholder')).toBe('Buyer, processor, or destination');
    panel.querySelector('[data-testid="cull-exit-type"]').value = 'sold';
    panel.querySelector('[data-testid="cull-exit-destination"]').value = 'East buyer';
    panel.querySelector('[data-testid="cull-heads-input"]').value = '2';
    panel.querySelector('[data-testid="cull-date-input"]').value = '2026-12-11';
    panel.querySelector('[data-testid="cull-confirm"]').click();
    const spawned = getAll('animals').find((row) => row.id !== lot.id && row.active === false);
    expect(spawned.exitType).toBe('sold');
    expect(spawned.exitDestination).toBe('East buyer');
    expect(spawned.cullDate).toBe('2026-12-11');
    expect(getById('animals', lot.id).bulkHeadCount).toBe(6);
    expect(getById('animals', lot.id).exitType == null).toBe(true);
  });
});

describe('migration 076 released treatment sheet', () => {
  it('records class and receipt, and the AGA antibiotic warning does not block save', () => {
    setStandards(['aga']);
    const animal = Animal.create({ id: 'tx-cow', operationId: OP, sex: 'female', name: 'Treated', tagNum: 'T1' });
    add('animals', animal, Animal.validate, Animal.toSupabaseShape, 'animals');
    add('treatmentTypes', TreatmentType.create({
      id: TYPE_ID, operationId: OP, name: 'Draxxin', categoryId: '00000000-0000-4000-8000-000000000099',
    }), TreatmentType.validate, TreatmentType.toSupabaseShape, 'treatment_types');
    openTreatmentSheet(animal, OP);
    const panel = document.getElementById('treatment-sheet-panel');
    const classSelect = panel.querySelector('[data-testid="treatment-class-select"]');
    expect(classSelect).not.toBeNull();
    classSelect.value = 'antibiotic';
    classSelect.dispatchEvent(new Event('change', { bubbles: true }));
    const warning = panel.querySelector('[data-testid="treatment-aga-antibiotic-warning"]');
    expect(warning.getAttribute('role')).toBe('status');
    expect(warning.querySelector('[aria-hidden="true"]').textContent).toBe('\u26A0');
    expect(warning.textContent).toContain('Antibiotic');
    panel.querySelector('[data-testid="treatment-receipt-ref-input"]').value = 'INV-3';
    const typeSelect = [...panel.querySelectorAll('select')].find((node) => [...node.options].some((opt) => opt.value === TYPE_ID));
    typeSelect.value = TYPE_ID;
    button(panel, 'Save').click();
    const saved = getAll('animalTreatments').find((row) => row.animalId === animal.id);
    expect(saved).toBeTruthy();
    expect(saved.treatmentClass).toBe('antibiotic');
    expect(saved.receiptRef).toBe('INV-3');
  });
});

describe('migration 076 released paddock confinement', () => {
  it('saves a reason for no-pasture and for a confinement location, and clears it on open pasture', () => {
    setStandards(['aga']);
    const pasture = Location.create({
      id: 'pasture-r', operationId: OP, farmId: FARM, name: 'North', type: 'land', landUse: 'pasture',
    });
    const storm = Location.create({
      id: 'pasture-storm', operationId: OP, farmId: FARM, name: 'Storm field', type: 'land', landUse: 'pasture',
    });
    const pen = Location.create({
      id: 'pen-r', operationId: OP, farmId: FARM, name: 'Sick pen', type: 'confinement',
    });
    for (const loc of [pasture, storm, pen]) {
      add('locations', loc, Location.validate, Location.toSupabaseShape, 'locations');
    }
    const event = EventEntity.create({ id: 'ev-r', operationId: OP, farmId: FARM });
    const closedEvent = EventEntity.create({ id: 'ev-closed', operationId: OP, farmId: FARM });
    add('events', event, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('events', closedEvent, EventEntity.validate, EventEntity.toSupabaseShape, 'events');

    const openPasture = openPaddockWindows({
      operationId: OP, eventId: event.id, locationIds: [pasture.id], dateOpened: '2026-12-01',
      noPasture: false, confinementReason: 'breeding', confinementNote: 'should drop',
    })[0];
    expect(openPasture.confinementReason).toBeNull();
    expect(openPasture.confinementNote).toBeNull();

    const noPasture = openPaddockWindows({
      operationId: OP, eventId: event.id, locationIds: [storm.id], dateOpened: '2026-12-02',
      noPasture: true, confinementReason: 'inclement_weather', confinementNote: 'Ice',
    })[0];
    expect(noPasture.confinementReason).toBe('inclement_weather');
    expect(noPasture.confinementNote).toBe('Ice');

    const closed = PaddockWindow.create({
      id: 'pw-closed', operationId: OP, eventId: closedEvent.id, locationId: storm.id,
      dateOpened: '2026-11-01', dateClosed: '2026-11-20', noPasture: true,
    });
    add('eventPaddockWindows', closed, PaddockWindow.validate, PaddockWindow.toSupabaseShape, 'event_paddock_windows');
    openEditPaddockWindowDialog(closed, closedEvent, OP);
    const reason = document.querySelector('[data-testid="edit-pw-pw-closed-reason"]');
    expect(reason).not.toBeNull();
    expect(document.querySelector('[data-testid="edit-pw-pw-closed-confinement-fields"]').style.display).not.toBe('none');
    reason.value = 'breeding';
    document.querySelector('[data-testid="edit-pw-pw-closed-note"]').value = 'Night pen';
    document.querySelector('[data-testid="edit-pw-save-pw-closed"]').click();
    expect(getById('eventPaddockWindows', closed.id).confinementReason).toBe('breeding');
    expect(getById('eventPaddockWindows', closed.id).confinementNote).toBe('Night pen');

    const penWindow = PaddockWindow.create({
      id: 'pw-pen', operationId: OP, eventId: closedEvent.id, locationId: pen.id,
      dateOpened: '2026-11-01', dateClosed: '2026-11-10', noPasture: false,
    });
    add('eventPaddockWindows', penWindow, PaddockWindow.validate, PaddockWindow.toSupabaseShape, 'event_paddock_windows');
    openEditPaddockWindowDialog(penWindow, closedEvent, OP);
    expect(document.querySelector('[data-testid="edit-pw-pw-pen-confinement-fields"]').style.display).not.toBe('none');
    document.querySelector('[data-testid="edit-pw-pw-pen-reason"]').value = 'night_confinement';
    document.querySelector('[data-testid="edit-pw-pw-pen-note"]').value = 'Barn';
    document.querySelector('[data-testid="edit-pw-save-pw-pen"]').click();
    expect(getById('eventPaddockWindows', penWindow.id).confinementReason).toBe('night_confinement');
    expect(getById('eventPaddockWindows', penWindow.id).confinementNote).toBe('Barn');
  });
});

describe('migration 076 released archive instead of delete', () => {
  beforeEach(() => {
    vi.stubGlobal('confirm', () => true);
    setStandards(['aga']);
  });

  it('hides batch Delete, and deleteBatchWithLocations archives without removing stock', () => {
    const barn = Location.create({ id: 'barn-a', operationId: OP, farmId: FARM, name: 'Barn', type: 'storage' });
    add('locations', barn, Location.validate, Location.toSupabaseShape, 'locations');
    seed('feedTypes', FeedType, { id: 'hay', name: 'Hay', category: 'hay', unit: 'bale' });
    const batch = Batch.create({
      id: 'batch-arch', operationId: OP, feedTypeId: 'hay', name: 'Keep me',
      quantity: 4, remaining: 4, unit: 'bale',
    });
    add('batches', batch, Batch.validate, Batch.toSupabaseShape, 'batches');
    add('batchLocationBalances', Balance.create({
      id: 'bal-a', operationId: OP, batchId: batch.id, locationId: barn.id, quantity: 4,
    }), Balance.validate, Balance.toSupabaseShape, 'batch_location_balances');
    add('batchMoves', Move.create({
      id: 'move-a', operationId: OP, batchId: batch.id, toLocationId: barn.id, quantity: 4, movedAt: '2026-12-01',
    }), Move.validate, Move.toSupabaseShape, 'batch_moves');
    localStorage.setItem('gtho_feed_view', 'batch');
    const screen = document.createElement('div');
    document.body.appendChild(screen);
    renderFeedScreen(screen);
    expect(screen.querySelector('[data-testid="feed-batch-delete-batch-arch"]')).toBeNull();
    expect(screen.querySelector('[data-testid="feed-batch-archive-batch-arch"]')).not.toBeNull();
    openBatchDetails(batch.id, OP);
    expect(document.querySelector('[data-testid="feed-batch-detail-delete-batch-arch"]')).toBeNull();
    expect(document.querySelector('[data-testid="feed-batch-detail-archive-batch-arch"]')).not.toBeNull();
    deleteBatchWithLocations(batch.id);
    expect(getById('batches', batch.id).archived).toBe(true);
    expect(getById('batchLocationBalances', 'bal-a')).toBeTruthy();
    expect(getById('batchMoves', 'move-a')).toBeTruthy();
  });

  it('archives an animal that has a weight record, hides it until Show archived, and restores it', () => {
    const animal = Animal.create({ id: 'arch-cow', operationId: OP, sex: 'female', name: 'Archive cow', tagNum: 'A1' });
    const culled = Animal.create({
      id: 'arch-cull', operationId: OP, sex: 'female', name: 'Culled archive', tagNum: 'A2',
      active: false, cullDate: '2026-12-01', archivedAt: '2026-12-02T12:00:00.000Z',
    });
    const bull = Animal.create({ id: 'live-bull', operationId: OP, sex: 'male', name: 'Live bull', tagNum: 'B1' });
    const archivedBull = Animal.create({
      id: 'arch-bull', operationId: OP, sex: 'male', name: 'Archived bull', tagNum: 'B2',
      archivedAt: '2026-12-03T12:00:00.000Z',
    });
    const dam = Animal.create({ id: 'live-dam', operationId: OP, sex: 'female', name: 'Live dam', tagNum: 'D1' });
    const archivedDam = Animal.create({
      id: 'arch-dam', operationId: OP, sex: 'female', name: 'Archived dam', tagNum: 'D2',
      archivedAt: '2026-12-03T12:00:00.000Z',
    });
    for (const row of [animal, culled, bull, archivedBull, dam, archivedDam]) {
      add('animals', row, Animal.validate, Animal.toSupabaseShape, 'animals');
    }
    add('animalWeightRecords', Weight.create({
      operationId: OP, animalId: animal.id, recordedAt: '2026-12-01T12:00:00.000Z', weightKg: 400, source: 'manual',
    }), Weight.validate, Weight.toSupabaseShape, 'animal_weight_records');
    openAnimalSheet(animal, OP, FARM);
    expect(document.querySelector('[data-testid="animal-delete-btn"]')).toBeNull();
    document.querySelector('[data-testid="animal-archive-arch-cow"]').click();
    const archived = getById('animals', animal.id);
    expect(archived.archivedAt).toBeTruthy();
    expect(archived.active).not.toBe(false);
    expect(getAll('animalWeightRecords').some((row) => row.animalId === animal.id)).toBe(true);

    const list = mountAnimals();
    expect(list.querySelector('[data-testid="animal-row-arch-cow"]')).toBeNull();
    expect(list.querySelector('[data-testid="animals-show-archived"]')).not.toBeNull();
    list.querySelector('[data-testid="animals-show-archived"]').click();
    const shown = document.querySelector('[data-testid="animals-list"]');
    expect(shown.querySelector('[data-testid="animal-row-arch-cow"]')).not.toBeNull();
    const badge = shown.querySelector('[data-testid="animal-archived-badge-arch-cow"]');
    expect(badge.querySelector('[aria-hidden="true"]').textContent).toBe('\u25A3');
    expect(badge.textContent).toContain('Archived');
    document.querySelector('[data-testid="animals-chip-culls"]').click();
    const cullList = document.querySelector('[data-testid="animals-list"]');
    expect(cullList.querySelector('[data-testid="animal-row-arch-cull"]')).not.toBeNull();
    expect(cullList.querySelector('[data-testid="animal-archived-badge-arch-cull"]')).not.toBeNull();
    document.querySelector('[data-testid="animals-show-archived"]').click();
    expect(document.querySelector('[data-testid="animal-row-arch-cull"]')).toBeNull();
    document.querySelector('[data-testid="animals-filter-all"]').click();

    openAnimalSheet(getById('animals', animal.id), OP, FARM);
    expect(document.querySelector('[data-testid="animal-sheet-archived-arch-cow"]')).not.toBeNull();
    document.querySelector('[data-testid="animal-restore-arch-cow"]').click();
    expect(getById('animals', animal.id).archivedAt).toBeNull();

    const group = Group.create({ id: 'grp-1', operationId: OP, name: 'Herd' });
    add('groups', group, Group.validate, Group.toSupabaseShape, 'groups');
    openGroupSheet(group, OP);
    const picker = document.getElementById('group-sheet-panel').textContent;
    expect(picker).toContain('D1');
    expect(picker).toContain('A1');
    expect(picker).not.toContain('D2');

    const calf = Animal.create({
      id: 'calf-1', operationId: OP, sex: 'female', name: 'Calf', tagNum: 'K1', damId: archivedDam.id,
    });
    add('animals', calf, Animal.validate, Animal.toSupabaseShape, 'animals');
    openAnimalSheet(calf, OP, FARM);
    const damSelect = document.querySelector('[data-testid="edit-animal-dam-select"]');
    expect([...damSelect.options].some((opt) => opt.value === dam.id)).toBe(true);
    expect([...damSelect.options].some((opt) => opt.value === archivedDam.id)).toBe(true);
    document.querySelector('[data-testid="sire-mode-animal"]').click();
    expect(document.querySelector('[data-testid="sire-animal-live-bull"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="sire-animal-arch-bull"]')).toBeNull();
  });

  it('archives a culled lot and a split lot on undo and restores the source head count', () => {
    const lot = Animal.create({
      id: 'undo-lot', operationId: OP, sex: 'female', name: 'Undo lot', isBulk: true, bulkHeadCount: 9,
    });
    add('animals', lot, Animal.validate, Animal.toSupabaseShape, 'animals');
    const culled = confirmPartialBulkCull({
      animal: lot, cullDate: '2026-12-04', cullReason: 'Sold', headsToCull: 3, operationId: OP,
      exitType: 'sold', exitDestination: 'West',
    });
    expect(getById('animals', culled.culledLotId).exitDestination).toBe('West');
    undoPartialBulkCull(culled.undo);
    expect(getById('animals', culled.culledLotId).archivedAt).toBeTruthy();
    expect(getById('animals', lot.id).bulkHeadCount).toBe(9);

    const spawned = Animal.create({
      id: 'undo-split', operationId: OP, sex: 'female', name: 'Undo split', isBulk: true, bulkHeadCount: 2,
    });
    add('animals', spawned, Animal.validate, Animal.toSupabaseShape, 'animals');
    undoCompositeSplit({
      kind: 'partial-composite-split',
      sourceAnimalId: lot.id,
      sourceHeadBefore: 9,
      newAnimalId: spawned.id,
    });
    expect(getById('animals', spawned.id).archivedAt).toBeTruthy();
    expect(getById('animals', lot.id).bulkHeadCount).toBe(9);
  });

  it('archives and restores a treatment, and hides archived history until Show archived', () => {
    const animal = Animal.create({ id: 'hist-cow', operationId: OP, sex: 'female', name: 'History', tagNum: 'H9' });
    add('animals', animal, Animal.validate, Animal.toSupabaseShape, 'animals');
    const row = Treatment.create({
      id: 'hist-tx', operationId: OP, animalId: animal.id, treatedAt: '2026-12-05T12:00:00.000Z',
      product: 'Draxxin', treatmentClass: 'antibiotic',
    });
    add('animalTreatments', row, Treatment.validate, Treatment.toSupabaseShape, 'animal_treatments');
    openAnimalSheet(animal, OP, FARM);
    expect(document.querySelector('[data-testid="treatment-archive-hist-tx"]')).not.toBeNull();
    document.querySelector('[data-testid="treatment-archive-hist-tx"]').click();
    expect(getById('animalTreatments', row.id).archivedAt).toBeTruthy();
    expect(document.querySelector('[data-testid="treatment-history-hist-tx"]')).toBeNull();
    document.querySelector('[data-testid="animal-treatments-show-archived"]').click();
    expect(document.querySelector('[data-testid="treatment-history-hist-tx"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="treatment-archived-badge-hist-tx"]').textContent).toContain('Archived');
    document.querySelector('[data-testid="treatment-restore-hist-tx"]').click();
    expect(getById('animalTreatments', row.id).archivedAt).toBeNull();
    const toggle = document.querySelector('[data-testid="animal-treatments-show-archived"]');
    if (toggle?.checked) toggle.click();
  });
});

describe('migration 076 released reports', () => {
  beforeEach(() => {
    add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
      FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  });

  it('adds inventory, trace, and DMI columns, with an em dash on screen and an empty CSV cell', () => {
    const animal = Animal.create({
      id: 'rep-cow', operationId: OP, sex: 'female', name: 'Report cow', tagNum: 'R1',
      originType: 'purchased', bornRaisedUsa: false, agaAffidavitReceived: true, agaAffidavitRef: 'D-2',
      exitType: 'sold', exitDestination: 'East', disqualifiedStandards: ['opt', 'aga'],
    });
    add('animals', animal, Animal.validate, Animal.toSupabaseShape, 'animals');
    add('batches', Batch.create({
      id: 'rep-batch', operationId: OP, feedTypeId: 'hay', name: 'Report hay',
      source: 'purchase', quantity: 8, remaining: 3, unit: 'bale', purchaseDate: '2026-06-01',
      forageCropStage: 'boot', grainFreeAttested: false, organicCertified: null,
    }), Batch.validate, Batch.toSupabaseShape, 'batches');
    window.location.hash = '#/reports/storedFeedInventory?start=2026-01-01&end=2026-12-31';
    const inventory = document.createElement('main');
    document.body.appendChild(inventory);
    inventory.appendChild(renderStoredFeedInventoryReport());
    const invHeaders = headersOf(inventory);
    expect(invHeaders).toContain('Crop stage');
    expect(invHeaders).toContain('Grain-free');
    expect(invHeaders.indexOf('Date')).toBeLessThan(invHeaders.indexOf('Crop stage'));
    expect(inventory.textContent).toContain('Boot');
    expect(inventory.textContent).toContain('No');
    expect(inventory.textContent).not.toMatch(/Meets|Below/);
    const invCsv = csvText(inventory);
    const invLines = invCsv.split('\r\n');
    expect(invLines[0].split(',')).toEqual(expect.arrayContaining(['Crop stage', 'Grain-free', 'Organic', 'Organic cert ref', 'Supplier ref']));
    expect(invLines[1]).toContain('Boot');
    expect(invLines[1]).toContain('No');
    expect(invCsv).not.toContain(EM);
    expect(invCsv).not.toMatch(/Meets|Below/);
    const model = storedFeedInventoryCsvModel({ certReleased: true, groups: [] }, 'metric');
    expect(model.columns.map((col) => col.header)).toContain('Crop stage');

    window.location.hash = '#/reports/storedFeedTrace?start=2026-01-01&end=2026-12-31';
    const trace = document.createElement('main');
    document.body.appendChild(trace);
    trace.appendChild(renderStoredFeedTraceReport());
    expect(headersOf(trace)).toContain('Supplier ref');
    expect(csvText(trace).split('\r\n')[0]).toContain('Crop stage');

    const dmi = document.createElement('main');
    document.body.appendChild(dmi);
    dmi.appendChild(renderDmiByAnimalReport());
    const dmiHeaders = headersOf(dmi);
    expect(dmiHeaders).toContain('Origin');
    expect(dmiHeaders).toContain('Disqualified');
    expect(dmiHeaders.indexOf('Stored-only days')).toBeLessThan(dmiHeaders.indexOf('Origin'));
    expect(dmiHeaders.indexOf('Origin')).toBeLessThan(dmiHeaders.indexOf('Partial / unknown'));
    const dmiCsvHeader = csvText(dmi).split('\r\n')[0].split(',');
    expect(dmiCsvHeader).toContain('Origin');
    expect(dmiCsvHeader).toContain('AGA affidavit ref');
    expect(dmiCsvHeader.indexOf('Stored-only days')).toBeLessThan(dmiCsvHeader.indexOf('Origin'));
    expect(dmiCsvHeader.indexOf('Exit destination')).toBeLessThan(dmiCsvHeader.indexOf('Lot head count'));
    const emptyModel = dmiByAnimalCsvModel([], 'metric', false);
    expect(emptyModel.columns.map((col) => col.header)).not.toContain('Origin');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const cols = [];
    appendAnimalCertScreenColumns(cols);
    cols.push({ key: 'flags', header: 'Flags', sortValue: () => '', cell: () => '' });
    renderSortableTable(host, {
      columns: cols,
      rows: [{ animalId: animal.id }],
      sort: { key: 'origin', dir: 'asc' },
      onSort: () => {},
    });
    expect(host.textContent).toContain('Purchased');
    expect(host.textContent).toContain('No');
    expect(host.textContent).toContain('Yes (D-2)');
    expect(host.textContent).toContain(`Sold ${EM} East`);
    const disq = host.querySelector('[data-testid="reports-dmi-disqualified-rep-cow"]');
    expect(disq.querySelector('[aria-hidden="true"]').textContent).toBe('\u2298');
    expect(disq.textContent).toContain('AGA, OPT');
    expect(disq.textContent).not.toContain('Disqualified:');
    expect(formatAffidavitScreen(null, null)).toBe(EM);
    expect(formatExitScreen(null, null)).toBe(EM);
    expect(formatTriState(null, { csv: true })).toBe('');
    expect(formatTriState(false)).toBe('No');
    expect(formatStandardsList(['opt', 'aga'], { csv: true })).toBe('AGA, OPT');
    expect(host.textContent).not.toMatch(/Meets|Below/);
  });

  it('lists archived treatments on the animals report and in treatments-certification.csv', () => {
    const animal = Animal.create({ id: 'tx-rep', operationId: OP, sex: 'female', name: 'Treated cow', tagNum: 'TR' });
    add('animals', animal, Animal.validate, Animal.toSupabaseShape, 'animals');
    add('treatmentTypes', TreatmentType.create({
      id: TYPE_ID, operationId: OP, name: 'Penicillin', categoryId: '00000000-0000-4000-8000-000000000099',
    }), TreatmentType.validate, TreatmentType.toSupabaseShape, 'treatment_types');
    add('animalTreatments', Treatment.create({
      id: 'tx-live', operationId: OP, animalId: animal.id, treatmentTypeId: TYPE_ID,
      treatedAt: '2026-12-01T12:00:00.000Z', product: null, treatmentClass: 'antibiotic', receiptRef: null,
    }), Treatment.validate, Treatment.toSupabaseShape, 'animal_treatments');
    add('animalTreatments', Treatment.create({
      id: 'tx-arch', operationId: OP, animalId: animal.id, treatmentTypeId: TYPE_ID,
      treatedAt: '2026-11-01T12:00:00.000Z', product: 'Old drug', treatmentClass: 'vaccine',
      receiptRef: 'R-1', archivedAt: '2026-11-02T12:00:00.000Z',
    }), Treatment.validate, Treatment.toSupabaseShape, 'animal_treatments');
    const page = document.createElement('main');
    document.body.appendChild(page);
    renderReportPage(page, 'animals');
    const section = page.querySelector('[data-testid="reports-animals-treatments-cert"]');
    expect(section).not.toBeNull();
    expect(section.querySelector('[data-testid="reports-animals-treatments-cert-table"]')).not.toBeNull();
    expect(headersOf(section)).toContain('Archived');
    expect(section.textContent).toContain('Old drug');
    expect(section.textContent).toContain('Archived');
    expect(section.textContent).toContain(EM);
    const spy = vi.spyOn(Csv, 'downloadCsv').mockImplementation(() => {});
    section.querySelector('[data-testid="reports-animals-treatments-cert-csv"]').click();
    expect(spy.mock.calls.at(-1)[0]).toBe('treatments-certification.csv');
    const csv = spy.mock.calls.at(-1)[1].replace(/^\uFEFF/, '');
    spy.mockRestore();
    expect(csv.split('\r\n')[0]).toBe('Date,Animal,Treatment type,Product,Treatment class,Receipt ref,Attachments,Archived');
    expect(csv).toContain('Archived');
    expect(csv).toContain('Antibiotic');
    expect(csv).not.toContain(EM);
    expect(csv).not.toMatch(/Meets|Below/);
    const productCol = csv.split('\r\n')[0].split(',').indexOf('Product');
    const blankProduct = csv.split('\r\n').find((line) => line.includes('2026-12-01'));
    expect(blankProduct.split(',')[productCol]).toBe('');
  });
});
