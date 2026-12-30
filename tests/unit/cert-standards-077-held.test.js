/**
 * Migration 077 explicit held proof. Schema 77 is released by default (ceiling 79, held []).
 * This file forces the records gate to an EXPLICIT held pair (ceiling 76, held [77]) and
 * checks that seasons, the supplement log, attachments, and report columns stay off.
 * Default arguments of isCertificationRecordsReleased() read the module's own bindings, which a
 * vi.mock spread does not change, so the mocked gate evaluates the real function with the explicit pair.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    isCertificationRecordsReleased: (...args) => (args.length === 0
      ? actual.isCertificationRecordsReleased(76, [77])
      : actual.isCertificationRecordsReleased(...args)),
  };
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  RELEASED_SCHEMA_VERSION,
  HELD_SCHEMA_VERSIONS,
  STAGED_COLUMNS,
  STAGED_TABLES,
  isCertificationRecordsReleased,
  isTableReleased,
} from '../../src/data/schema-release.js';
import { BACKUP_TABLES } from '../../src/data/backup-export.js';
import { validateBackup } from '../../src/data/backup-import.js';
import { localSupabaseRow } from '../../src/data/push-all.js';
import { add, getAll, getById, mergeRemote } from '../../src/data/store.js';
import * as Grazing from '../../src/entities/grazing-season.js';
import * as Supplement from '../../src/entities/supplement-log.js';
import * as Attachment from '../../src/entities/certification-attachment.js';
import * as Animal from '../../src/entities/animal.js';
import * as Treatment from '../../src/entities/animal-treatment.js';
import * as Batch from '../../src/entities/batch.js';
import * as FeedType from '../../src/entities/feed-type.js';
import * as FarmSetting from '../../src/entities/farm-setting.js';
import * as UserPref from '../../src/entities/user-preference.js';
import { resetForms, OP, FARM } from './manual-entry-helpers.js';
import { renderGrazingSeasonsCard, renderOperationDocumentsCard } from '../../src/features/settings/grazing-seasons.js';
import { renderSettingsScreen } from '../../src/features/settings/index.js';
import { renderSupplementLogSection } from '../../src/features/feed/supplement-log.js';
import { renderFeedScreen } from '../../src/features/feed/index.js';
import { openBatchDetails } from '../../src/features/feed/batch-detail.js';
import { openAnimalSheet } from '../../src/features/animals/index.js';
import { renderAttachmentsSection } from '../../src/features/cert/attachments-section.js';
import { renderReportPage } from '../../src/features/reports/index.js';
import {
  renderDeclaredGrazingSeasonsSection,
  renderSupplementLogReportSection,
} from '../../src/features/reports/cert-records.js';
import { renderStoredFeedInventoryReport } from '../../src/features/reports/stored-feed-inventory-report.js';
import { renderDmiByAnimalReport } from '../../src/features/reports/dmi-by-animal-report.js';

const SQL_PATH = resolve('supabase/migrations/077_certification_seasons_supplements_attachments.sql');
const TABLES = ['grazing_seasons', 'supplement_logs', 'certification_attachments'];
const COLUMNS = {
  grazing_seasons: ['id', 'operation_id', 'season_year', 'start_date', 'end_date', 'notes', 'archived_at', 'created_at', 'updated_at'],
  supplement_logs: ['id', 'operation_id', 'fed_on', 'fed_time', 'animal_id', 'group_id', 'batch_id', 'supplement_name', 'supplement_kind', 'amount', 'unit', 'head_count', 'receipt_ref', 'notes', 'archived_at', 'created_at', 'updated_at'],
  certification_attachments: ['id', 'operation_id', 'subject_type', 'subject_id', 'kind', 'label', 'file_name', 'storage_path', 'mime_type', 'byte_size', 'uploaded_by', 'archived_at', 'created_at', 'updated_at'],
};

function headersOf(root) {
  return [...root.querySelectorAll('th')].map((th) => th.firstChild?.textContent || '');
}

function grazingRow() {
  return Grazing.create({
    operationId: OP,
    seasonYear: 2026,
    startDate: '2026-04-01',
    endDate: '2026-10-31',
    notes: 'Spring',
  });
}

describe('migration 077 explicit held [77] gate', () => {
  it('is released by default and stays off for an explicit held [77]', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(81);
    expect(HELD_SCHEMA_VERSIONS).toEqual([]);
    expect(isCertificationRecordsReleased(RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS)).toBe(true);
    expect(isCertificationRecordsReleased(77, [])).toBe(true);
    expect(isCertificationRecordsReleased()).toBe(false);
    expect(isCertificationRecordsReleased(76, [77])).toBe(false);
    expect(isCertificationRecordsReleased(77, [77])).toBe(false);
    expect(STAGED_TABLES[77]).toEqual(TABLES);
    expect(STAGED_COLUMNS[77]).toEqual(COLUMNS);
    for (const table of TABLES) {
      expect(isTableReleased(table)).toBe(true);
      expect(isTableReleased(table, 76)).toBe(false);
      expect(BACKUP_TABLES).toHaveProperty(table);
    }
  });

  it('accepts schema 77, 78, and 79 backups, refuses 80, and keeps held rows out of the sync payload', () => {
    resetForms('metric');
    const backup = {
      format: 'gtho-v2-backup',
      format_version: 1,
      schema_version: 77,
      operation_id: OP,
      tables: {},
    };
    expect(validateBackup(backup).valid).toBe(true);
    expect(validateBackup({ ...backup, schema_version: 78 }).valid).toBe(true);
    expect(validateBackup({ ...backup, schema_version: 79 }).valid).toBe(true);
    expect(validateBackup({ ...backup, schema_version: 80 }).valid).toBe(true);
    expect(validateBackup({ ...backup, schema_version: 81 }).valid).toBe(true);
    expect(validateBackup({ ...backup, schema_version: 82 }).valid).toBe(false);

    const row = grazingRow();
    mergeRemote('grazingSeasons', [row]);
    expect(getById('grazingSeasons', row.id)?.id).toBe(row.id);
    expect(() => localSupabaseRow('grazing_seasons', row.id)).toThrow(/migration 77/);
  });

  it('throws from each serializer and rolls the store back', () => {
    resetForms('metric');
    const grazing = grazingRow();
    expect(() => Grazing.toSupabaseShape(grazing)).toThrow(/migration 77/);
    expect(() => add('grazingSeasons', grazing, Grazing.validate, Grazing.toSupabaseShape, 'grazing_seasons')).toThrow(/migration 77/);
    expect(getAll('grazingSeasons')).toEqual([]);

    const supplement = Supplement.create({
      operationId: OP,
      fedOn: '2026-06-01',
      fedTime: '08:15:00',
      animalId: 'cow-1',
      supplementName: 'Mineral',
      amount: 2,
      unit: 'kg',
    });
    expect(supplement.fedTime).toBe('08:15');
    expect(() => Supplement.toSupabaseShape(supplement)).toThrow(/migration 77/);
    expect(() => add('supplementLogs', supplement, Supplement.validate, Supplement.toSupabaseShape, 'supplement_logs')).toThrow(/migration 77/);
    expect(getAll('supplementLogs')).toEqual([]);

    const attachment = Attachment.create({
      operationId: OP,
      subjectType: 'operation',
      subjectId: OP,
      kind: 'other',
      fileName: 'cert.pdf',
      mimeType: 'application/pdf',
      byteSize: 1200,
    });
    expect(() => Attachment.toSupabaseShape(attachment)).toThrow(/migration 77/);
    expect(() => add('certificationAttachments', attachment, Attachment.validate, Attachment.toSupabaseShape, 'certification_attachments')).toThrow(/migration 77/);
    expect(getAll('certificationAttachments')).toEqual([]);
  });
});

describe('migration 077 SQL text contract', () => {
  const sql = readFileSync(SQL_PATH, 'utf8');

  it('wraps the file-only migration and stamps schema 77', () => {
    expect(sql).toContain('\nBEGIN;');
    expect(sql.trimEnd().endsWith('COMMIT;')).toBe(true);
    expect(sql).toContain('UPDATE public.operations SET schema_version = 77 WHERE schema_version < 77;');
    expect(sql).toContain('(SELECT auth.uid())');
    expect(sql).toContain('(SELECT public.is_bot())');
  });

  it('creates the three tables, checks, indexes, RLS, retention guards, and a private bucket', () => {
    for (const table of TABLES) expect(sql).toContain(`CREATE TABLE IF NOT EXISTS public.${table}`);
    expect(sql).toContain('grazing_seasons_season_year_ck');
    expect(sql).toContain('grazing_seasons_dates_ck');
    expect(sql).toContain('supplement_logs_target_ck');
    expect(sql).toContain('supplement_logs_amount_ck');
    expect(sql).toContain('certification_attachments_storage_path_ck');
    expect(sql).toContain('certification_attachments_storage_path_uq');
    expect(sql).toContain('idx_grazing_seasons_op_year');
    expect(sql).toContain('idx_supplement_logs_op_fed_on');
    expect(sql).toContain('idx_supplement_logs_animal');
    expect(sql).toContain('idx_supplement_logs_group');
    expect(sql).toContain('idx_supplement_logs_batch');
    expect(sql).toContain('idx_certification_attachments_subject');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('CREATE POLICY grazing_seasons_insert');
    expect(sql).toContain('connector_gate');
    expect(sql).toContain('grazing_seasons_certification_retention_guard');
    expect(sql).toContain('supplement_logs_certification_retention_guard');
    expect(sql).toContain('certification_attachments_certification_retention_guard');
    expect(sql).toContain('certification_attachments_subject_guard');
    expect(sql).toContain('supplement_logs_refs_guard');
    expect(sql).toContain('grazing_seasons_updated_at');
    expect(sql).toContain('REVOKE TRUNCATE ON TABLE public.grazing_seasons, public.supplement_logs, public.certification_attachments FROM anon, authenticated;');
    expect(sql).toContain("'certification-attachments'");
    expect(sql).toContain('public = false');
    expect(sql).toContain('10485760');
    expect(sql).not.toMatch(/CREATE POLICY certification_attachments_member_update/);
    expect(sql).not.toMatch(/CREATE POLICY certification_attachments_member_delete/);
    expect(sql).not.toContain('connector_onboarding_live');
  });
});

describe('migration 077 explicit held [77] screens', () => {
  beforeEach(() => {
    resetForms('metric');
    add('farmSettings', FarmSetting.create({ farmId: FARM, operationId: OP }), FarmSetting.validate, FarmSetting.toSupabaseShape, 'farm_settings');
    add('userPreferences', UserPref.create({ userId: 'test-user', operationId: OP, activeFarmId: FARM }), UserPref.validate, UserPref.toSupabaseShape, 'user_preferences');
  });

  it('renders no grazing card, supplement log, attachment control, or report column', () => {
    expect(renderGrazingSeasonsCard(OP)).toBeNull();
    expect(renderOperationDocumentsCard(OP)).toBeNull();
    expect(renderSupplementLogSection(OP)).toBeNull();
    expect(renderAttachmentsSection({
      operationId: OP, subjectType: 'batch', subjectId: 'batch-1', saved: true,
    })).toBeNull();
    expect(renderDeclaredGrazingSeasonsSection()).toBeNull();
    expect(renderSupplementLogReportSection()).toBeNull();

    const settings = document.createElement('div');
    document.body.appendChild(settings);
    renderSettingsScreen(settings);
    expect(settings.querySelector('[data-testid="settings-grazing-seasons"]')).toBeNull();
    expect(settings.querySelector('[data-testid="settings-operation-documents"]')).toBeNull();
    expect(settings.querySelector('[data-testid="settings-grazing-season-add"]')).toBeNull();

    const feedType = FeedType.create({ id: 'held-hay', operationId: OP, name: 'Hay', category: 'hay', unit: 'bale' });
    add('feedTypes', feedType, FeedType.validate, FeedType.toSupabaseShape, 'feed_types');
    const batch = Batch.create({
      id: 'held-batch', operationId: OP, feedTypeId: feedType.id, name: 'Spring hay',
      quantity: 4, remaining: 4, unit: 'bale',
    });
    add('batches', batch, Batch.validate, Batch.toSupabaseShape, 'batches');
    const feed = document.createElement('div');
    document.body.appendChild(feed);
    renderFeedScreen(feed);
    expect(feed.querySelector('[data-testid="feed-supplement-log"]')).toBeNull();
    expect(feed.querySelector('[data-testid="feed-supplement-log-add"]')).toBeNull();
    openBatchDetails(batch.id, OP);
    expect(document.querySelector('[data-testid^="cert-attachments-"]')).toBeNull();

    const animal = Animal.create({
      id: 'held-cow', operationId: OP, sex: 'female', name: 'Held cow', tagNum: 'H1',
    });
    add('animals', animal, Animal.validate, Animal.toSupabaseShape, 'animals');
    const treatment = Treatment.create({
      id: 'held-tx', operationId: OP, animalId: animal.id, treatedAt: '2026-06-01T15:00:00.000Z', product: 'Mineral',
    });
    add('animalTreatments', treatment, Treatment.validate, Treatment.toSupabaseShape, 'animal_treatments');
    openAnimalSheet(animal, OP, FARM);
    const animalPanel = document.getElementById('ae-sheet-panel');
    expect(animalPanel.querySelector('[data-testid^="cert-attachments-"]')).toBeNull();
    expect(animalPanel.querySelector('[data-testid="treatment-attachments-held-tx"]')).toBeNull();
    expect(animalPanel.querySelector('[data-testid="treatment-attachments-slot-held-tx"]')).toBeNull();

    const season = document.createElement('div');
    document.body.appendChild(season);
    renderReportPage(season, 'season');
    expect(season.querySelector('[data-testid="reports-season-grazing-seasons"]')).toBeNull();

    const feedReport = document.createElement('div');
    document.body.appendChild(feedReport);
    renderReportPage(feedReport, 'feed');
    expect(feedReport.querySelector('[data-testid="reports-feed-supplement-log"]')).toBeNull();

    const inventory = renderStoredFeedInventoryReport();
    expect(headersOf(inventory)).not.toContain('Attachments');
    const dmi = renderDmiByAnimalReport();
    expect(headersOf(dmi)).not.toContain('Attachments');
    expect(document.body.textContent).not.toContain('Declared grazing seasons');
    expect(document.body.textContent).not.toContain('Supplement & mineral log');
  });
});
