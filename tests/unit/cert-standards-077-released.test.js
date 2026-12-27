/**
 * Migration 077 released-state proof. The records gate is on by default at ceiling 78
 * with nothing held. Entity, screen, and report behavior is checked against that gate.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../src/features/settings/member-management.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    getCurrentUserRole: async () => (Object.hasOwn(globalThis, '__gthoCertRole') ? globalThis.__gthoCertRole : 'owner'),
  };
});

import { add, getAll, getById, update } from '../../src/data/store.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import {
  RELEASED_SCHEMA_VERSION,
  HELD_SCHEMA_VERSIONS,
  isCertificationRecordsReleased,
} from '../../src/data/schema-release.js';
import * as Grazing from '../../src/entities/grazing-season.js';
import * as Supplement from '../../src/entities/supplement-log.js';
import * as Attachment from '../../src/entities/certification-attachment.js';
import * as Animal from '../../src/entities/animal.js';
import * as Group from '../../src/entities/group.js';
import * as Batch from '../../src/entities/batch.js';
import * as FeedType from '../../src/entities/feed-type.js';
import * as Move from '../../src/entities/batch-move.js';
import * as Treatment from '../../src/entities/animal-treatment.js';
import * as Operation from '../../src/entities/operation.js';
import { resetForms, OP } from './manual-entry-helpers.js';
import { renderGrazingSeasonsCard, renderOperationDocumentsCard } from '../../src/features/settings/grazing-seasons.js';
import { renderSupplementLogSection } from '../../src/features/feed/supplement-log.js';
import { renderAttachmentsSection, attachmentKindLabel } from '../../src/features/cert/attachments-section.js';
import {
  ATTACHMENT_MAX_BYTES,
  SUPPLEMENT_UNITS,
  inclusiveDays,
  sanitizeAttachmentFileName,
} from '../../src/features/cert/certification-helpers.js';
import {
  renderDeclaredGrazingSeasonsSection,
  renderSupplementLogReportSection,
} from '../../src/features/reports/cert-records.js';
import { renderTreatmentsCertSection } from '../../src/features/reports/cert-columns.js';
import { storedFeedInventoryCsvModel } from '../../src/features/reports/stored-feed-inventory-report.js';
import { storedFeedTraceCsvModel } from '../../src/features/reports/stored-feed-trace-report.js';
import { dmiByAnimalCsvModel } from '../../src/features/reports/dmi-by-animal-report.js';
import { formatFarmDate } from '../../src/features/reports/report-period.js';
import { today } from '../../src/utils/date-utils.js';

const BANNED = ['Meets', 'Below', 'OPT', 'AGA', 'NOP'];
const EM = '\u2014';

function expectNeutral(root) {
  const text = root.textContent || '';
  for (const word of BANNED) expect(text).not.toContain(word);
}

function headersOf(root) {
  return [...root.querySelectorAll('th')].map((th) => th.firstChild?.textContent || '');
}

function setOnline(value) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
}

function setFile(input, file) {
  Object.defineProperty(input, 'files', { configurable: true, value: file ? [file] : [] });
}

function fileOf(name, type, bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 8);
  return new File([data], name, { type });
}

beforeEach(() => {
  resetForms('metric');
  globalThis.__gthoCertRole = 'owner';
  setOnline(true);
  window.confirm = () => true;
  window.open = vi.fn();
});

afterEach(() => {
  delete globalThis.__gthoCertRole;
  setOnline(true);
});

async function paintSeasons(role = 'owner') {
  globalThis.__gthoCertRole = role;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const card = renderGrazingSeasonsCard(OP);
  host.appendChild(card);
  await vi.waitFor(() => {
    expect(card.textContent).not.toContain('Loading');
  });
  card.querySelector('[data-testid="grazing-season-cancel"]')?.click();
  const show = card.querySelector('[data-testid="settings-grazing-seasons-show-archived"]');
  if (show?.checked) show.click();
  return card;
}

function fillSeason(card, { year, start, end, notes }) {
  card.querySelector('[data-testid="grazing-season-year"]').value = String(year);
  card.querySelector('[data-testid="grazing-season-start"]').value = start;
  card.querySelector('[data-testid="grazing-season-end"]').value = end;
  card.querySelector('[data-testid="grazing-season-notes"]').value = notes ?? '';
  card.querySelector('[data-testid="grazing-season-save"]').click();
}

function paintSupplements() {
  const section = renderSupplementLogSection(OP);
  document.body.appendChild(section);
  const show = section.querySelector('[data-testid="feed-supplement-log-show-archived"]');
  if (show?.checked) show.click();
  document.querySelector('[data-testid="supplement-log-cancel"]')?.click();
  return section;
}

function addAnimal(data) {
  const animal = Animal.create({ operationId: OP, sex: 'female', ...data });
  add('animals', animal, Animal.validate, Animal.toSupabaseShape, 'animals');
  return animal;
}

function addGroup(data) {
  const group = Group.create({ operationId: OP, ...data });
  add('groups', group, Group.validate, Group.toSupabaseShape, 'groups');
  return group;
}

function addBatch(data = {}) {
  const feedType = FeedType.create({
    id: data.feedTypeId || crypto.randomUUID(),
    operationId: OP,
    name: 'Hay',
    category: 'hay',
    unit: 'bale',
  });
  if (!getById('feedTypes', feedType.id)) {
    add('feedTypes', feedType, FeedType.validate, FeedType.toSupabaseShape, 'feed_types');
  }
  const batch = Batch.create({
    operationId: OP,
    feedTypeId: feedType.id,
    name: 'Spring hay',
    quantity: 10,
    remaining: 10,
    unit: 'bale',
    ...data,
    feedTypeId: feedType.id,
  });
  add('batches', batch, Batch.validate, Batch.toSupabaseShape, 'batches');
  return batch;
}

describe('migration 077 released default gate', () => {
  it('is released by default at ceiling 78 with nothing held', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(78);
    expect(HELD_SCHEMA_VERSIONS).toEqual([79]);
    expect(isCertificationRecordsReleased()).toBe(true);
  });
});

describe('077 released entities and backup migration', () => {
  it('round-trips grazing seasons, supplement logs, and attachments, including numeric strings', () => {
    const grazing = Grazing.create({
      operationId: OP,
      seasonYear: '2026',
      startDate: '2026-04-01',
      endDate: '2026-10-31',
      notes: '  Spring  ',
    });
    expect(grazing.seasonYear).toBe(2026);
    expect(grazing.notes).toBe('Spring');
    expect(Grazing.validate(grazing).valid).toBe(true);
    const grazingBack = Grazing.fromSupabaseShape(Grazing.toSupabaseShape(grazing));
    expect(grazingBack.seasonYear).toBe(2026);
    expect(grazingBack.notes).toBe('Spring');
    expect(Grazing.fromSupabaseShape({ season_year: '2026', start_date: '2026-04-01', end_date: '2026-10-31' }).seasonYear).toBe(2026);
    const early = Grazing.create({ operationId: OP, seasonYear: 2026, startDate: '2026-10-01', endDate: '2026-04-01' });
    expect(Grazing.validate(early).valid).toBe(false);
    const year = Grazing.create({ operationId: OP, seasonYear: 1999, startDate: '2026-04-01', endDate: '2026-10-01' });
    expect(Grazing.validate(year).errors.join(' ')).toMatch(/2000 and 2100/);

    const supplement = Supplement.create({
      operationId: OP,
      fedOn: '2026-06-01',
      fedTime: '08:15:00',
      animalId: crypto.randomUUID(),
      supplementName: ' Mineral ',
      amount: '2.5',
      unit: 'kg',
      headCount: '4',
    });
    expect(supplement.fedTime).toBe('08:15');
    expect(supplement.amount).toBe(2.5);
    expect(supplement.headCount).toBe(4);
    expect(Supplement.validate(supplement).valid).toBe(true);
    const supplementShape = Supplement.toSupabaseShape(supplement);
    expect(supplementShape.fed_time).toBe('08:15');
    expect(supplementShape.amount).toBe(2.5);
    expect(supplementShape.head_count).toBe(4);
    const supplementBack = Supplement.fromSupabaseShape({
      ...supplementShape,
      amount: '2.5',
      head_count: '4',
    });
    expect(supplementBack.amount).toBe(2.5);
    expect(supplementBack.headCount).toBe(4);
    expect(Supplement.validate(Supplement.create({
      operationId: OP, fedOn: '2026-06-01', supplementName: 'Mineral', amount: 1, unit: 'kg',
    })).errors.join(' ')).toMatch(/animalId or groupId/);
    expect(Supplement.validate(Supplement.create({
      operationId: OP, fedOn: '2026-06-01', animalId: 'cow', supplementName: 'Mineral', amount: 0, unit: 'kg',
    })).errors.join(' ')).toMatch(/greater than 0/);
    expect(SUPPLEMENT_UNITS).toEqual(['kg', 'lb', 'g', 'oz', 'bale', 'sq bale', 'ton', 'bag']);

    const attachment = Attachment.create({
      operationId: OP,
      subjectType: 'operation',
      subjectId: OP,
      kind: 'aga_appendix_d',
      label: '  Appendix  ',
      fileName: 'cert.pdf',
      mimeType: 'application/pdf',
      byteSize: '1200',
    });
    expect(Attachment.validate(attachment).valid).toBe(true);
    const attachmentBack = Attachment.fromSupabaseShape({
      ...Attachment.toSupabaseShape(attachment),
      byte_size: '1200',
    });
    expect(attachmentBack.byteSize).toBe(1200);
    expect(attachmentBack.label).toBe('Appendix');
    expect(attachmentBack.kind).toBe('aga_appendix_d');
    const badPath = { ...attachment, storagePath: 'elsewhere/cert.pdf' };
    expect(Attachment.validate(badPath).valid).toBe(false);
    expect(() => Attachment.toSupabaseShape(badPath)).toThrow(/storagePath/);
  });

  it('backup migration 76 to 77 keeps existing rows and adds the empty tables', () => {
    const existing = { id: 'season-1', operation_id: OP, season_year: 2026, start_date: '2026-04-01', end_date: '2026-10-31' };
    const backup = {
      schema_version: 76,
      tables: {
        operations: [{ id: OP, schema_version: 76 }],
        grazing_seasons: [existing],
      },
    };
    const out = BACKUP_MIGRATIONS[76](backup);
    expect(out.schema_version).toBe(77);
    expect(out.tables.grazing_seasons).toEqual([existing]);
    expect(out.tables.supplement_logs).toEqual([]);
    expect(out.tables.certification_attachments).toEqual([]);
    expect(out.tables.operations[0].schema_version).toBe(77);
  });

  it('sanitizes attachment file names the same way in both time zones', () => {
    expect(sanitizeAttachmentFileName('my file.pdf')).toBe('my_file.pdf');
    expect(sanitizeAttachmentFileName('../secret.pdf')).toBe('secret.pdf');
    expect(sanitizeAttachmentFileName(' my file.pdf')).toBe('my_file.pdf');
    expect(sanitizeAttachmentFileName('')).toBe('file');
    expect(inclusiveDays('2024-02-01', '2024-03-01')).toBe(30);
    expect(inclusiveDays('2023-02-01', '2023-03-01')).toBe(29);
    expect(inclusiveDays('2026-06-01', '2026-06-01')).toBe(1);
  });
});

describe('077 released grazing seasons', () => {
  it('lets an owner or admin save, warns on overlap with an icon and text, and counts inclusive days', async () => {
    const card = await paintSeasons('owner');
    expect(card.querySelector('[data-testid="cert-optional-records"]').textContent).toBe('Optional records for certification.');
    expect(card.querySelector('[data-testid="settings-grazing-season-add"]').style.minHeight).toBe('44px');
    card.querySelector('[data-testid="settings-grazing-season-add"]').click();
    expect(card.querySelector('[data-testid="grazing-season-year"]').value).toBe(today('UTC').slice(0, 4));
    expect(card.textContent).toContain('Save this record to attach files.');
    expect(card.querySelector('[data-testid^="cert-attachments-"]')).toBeNull();
    fillSeason(card, { year: 2024, start: '2024-02-01', end: '2024-03-01', notes: 'Leap' });
    const saved = getAll('grazingSeasons');
    expect(saved).toHaveLength(1);
    const days = card.querySelector(`[data-testid="grazing-season-days-${saved[0].id}"]`);
    expect(days.textContent).toBe(`${inclusiveDays('2024-02-01', '2024-03-01')} days`);
    expect(card.textContent).toContain(formatFarmDate('2024-02-01'));
    expect([...card.querySelectorAll('button')].map((button) => button.textContent.trim())).not.toContain('Delete');

    card.querySelector('[data-testid="settings-grazing-season-add"]').click();
    fillSeason(card, { year: 2024, start: '2024-03-01', end: '2024-03-01', notes: '' });
    const warning = card.querySelector('[data-testid="grazing-season-overlap-warning"]');
    expect(warning.getAttribute('role')).toBe('status');
    expect(warning.textContent).toContain('\u26A0');
    expect(warning.textContent).toContain('Overlaps another declared grazing season range. Saved anyway.');
    expect(getAll('grazingSeasons')).toHaveLength(2);

    card.querySelector('[data-testid="settings-grazing-season-add"]').click();
    fillSeason(card, { year: 2024, start: '2024-05-02', end: '2024-05-01', notes: '' });
    const error = card.querySelector('[data-testid="grazing-season-error"]');
    expect(error.getAttribute('role')).toBe('alert');
    expect(error.textContent).toContain('\u26A0');
    expect(error.textContent).toContain('End date must be on or after the start date.');
    expect(getAll('grazingSeasons')).toHaveLength(2);

    const first = getAll('grazingSeasons')[0];
    card.querySelector(`[data-testid="grazing-season-edit-${first.id}"]`).click();
    const attachments = card.querySelector('[data-testid="grazing-season-form"]').querySelectorAll(`[data-testid="cert-attachments-grazing_season-${first.id}"]`);
    expect(attachments).toHaveLength(1);
    card.querySelector('[data-testid="grazing-season-cancel"]').click();
    card.querySelector(`[data-testid="grazing-season-archive-${first.id}"]`).click();
    expect(getById('grazingSeasons', first.id).archivedAt).toBeTruthy();
    expect(card.querySelector(`[data-testid="grazing-season-row-${first.id}"]`)).toBeNull();
    card.querySelector('[data-testid="settings-grazing-seasons-show-archived"]').click();
    const badge = card.querySelector(`[data-testid="grazing-season-archived-${first.id}"]`);
    expect(badge.textContent).toContain('\u25A3');
    expect(badge.textContent).toContain('Archived');
    card.querySelector(`[data-testid="grazing-season-restore-${first.id}"]`).click();
    expect(getById('grazingSeasons', first.id).archivedAt).toBeNull();
  });

  it('keeps a team member and a missing role read-only, and hides the optional hint when a standard is on', async () => {
    update('operations', OP, { certificationStandards: ['aga'] }, Operation.validate, Operation.toSupabaseShape, 'operations');
    const admin = await paintSeasons('admin');
    expect(admin.querySelector('[data-testid="settings-grazing-season-add"]')).not.toBeNull();
    expect(admin.querySelector('[data-testid="cert-optional-records"]')).toBeNull();

    const member = await paintSeasons('team_member');
    expect(member.querySelector('[data-testid="settings-grazing-seasons-readonly-note"]').textContent)
      .toBe('Only operation owners and admins can change declared grazing seasons.');
    expect(member.querySelector('[data-testid="settings-grazing-season-add"]')).toBeNull();

    const missing = await paintSeasons(null);
    expect(missing.querySelector('[data-testid="settings-grazing-seasons-readonly-note"]')).not.toBeNull();
    expect(missing.querySelector('[data-testid="settings-grazing-season-add"]')).toBeNull();

    const documents = renderOperationDocumentsCard(OP);
    document.body.appendChild(documents);
    expect(documents.getAttribute('data-testid')).toBe('settings-operation-documents');
    expect(documents.querySelector('[data-testid="cert-optional-records"]')).toBeNull();
  });
});

describe('077 released supplement log', () => {
  it('requires a target and a positive amount, shows per head, and does not change inventory', () => {
    const cow = addAnimal({ id: 'cow-1', name: 'Daisy', tagNum: '12' });
    const lot = addAnimal({ id: 'lot-1', name: 'Steer lot', isBulk: true, bulkHeadCount: 12 });
    const culled = addAnimal({ id: 'culled-1', name: 'Old cow', active: false });
    const hidden = addAnimal({ id: 'archived-animal', name: 'Hidden', archivedAt: '2026-01-01T00:00:00.000Z' });
    const group = addGroup({ id: 'group-1', name: 'Cows' });
    addGroup({ id: 'group-archived', name: 'Old group', archivedAt: '2026-01-01T00:00:00.000Z' });
    const batch = addBatch({ id: 'batch-1', remaining: 10, quantity: 10 });
    addBatch({ id: 'batch-archived', archived: true, name: 'Old hay' });
    const move = Move.create({
      id: 'move-1', operationId: OP, batchId: batch.id, toLocationId: 'barn-1', quantity: 1, movedAt: '2026-06-01',
    });
    add('batchMoves', move, Move.validate, Move.toSupabaseShape, 'batch_moves');

    const section = paintSupplements();
    expect(section.textContent).toContain('No supplements or minerals recorded.');
    expect(section.querySelector('[data-testid="cert-optional-records"]').textContent).toBe('Optional records for certification.');
    expect(section.querySelector('[data-testid="feed-supplement-log-add"]').style.minHeight).toBe('44px');
    section.querySelector('[data-testid="feed-supplement-log-add"]').click();
    const panel = document.getElementById('supplement-log-sheet-panel');
    expect(panel.textContent).toContain('Save this entry to attach files.');
    expect(panel.textContent).toContain('Link only. Inventory is not changed.');
    const units = [...panel.querySelector('[data-testid="supplement-log-unit"]').options].map((option) => option.value);
    expect(units).toEqual(SUPPLEMENT_UNITS);
    expect(panel.querySelector('[data-testid="supplement-log-unit"]').value).toBe('kg');
    const animalOptions = [...panel.querySelector('[data-testid="supplement-log-animal"]').options].map((option) => option.value);
    expect(animalOptions).toContain(cow.id);
    expect(animalOptions).toContain(lot.id);
    expect(animalOptions).toContain(culled.id);
    expect(animalOptions).not.toContain(hidden.id);
    const groupOptions = [...panel.querySelector('[data-testid="supplement-log-group"]').options].map((option) => option.value);
    expect(groupOptions).toContain(group.id);
    expect(groupOptions).not.toContain('group-archived');
    const batchOptions = [...panel.querySelector('[data-testid="supplement-log-batch"]').options].map((option) => option.value);
    expect(batchOptions).toContain(batch.id);
    expect(batchOptions).not.toContain('batch-archived');

    panel.querySelector('[data-testid="supplement-log-save"]').click();
    expect(panel.querySelector('[data-testid="supplement-log-error"]').textContent).toContain('Choose an animal, a group, or both.');
    panel.querySelector('[data-testid="supplement-log-animal"]').value = cow.id;
    panel.querySelector('[data-testid="supplement-log-name"]').value = 'Mineral';
    panel.querySelector('[data-testid="supplement-log-amount"]').value = '0';
    panel.querySelector('[data-testid="supplement-log-save"]').click();
    expect(panel.querySelector('[data-testid="supplement-log-error"]').textContent).toContain('Amount must be greater than 0.');

    panel.querySelector('[data-testid="supplement-log-animal"]').value = lot.id;
    panel.querySelector('[data-testid="supplement-log-animal"]').dispatchEvent(new Event('change', { bubbles: true }));
    expect(panel.querySelector('[data-testid="supplement-log-lot-hint"]').textContent).toBe('Lot of 12 head.');
    panel.querySelector('[data-testid="supplement-log-time"]').value = '08:15:00';
    panel.querySelector('[data-testid="supplement-log-amount"]').value = '10';
    panel.querySelector('[data-testid="supplement-log-head"]').value = '4';
    panel.querySelector('[data-testid="supplement-log-batch"]').value = batch.id;
    panel.querySelector('[data-testid="supplement-log-save"]').click();

    const saved = getAll('supplementLogs');
    expect(saved).toHaveLength(1);
    expect(saved[0].fedTime).toBe('08:15');
    expect(saved[0].headCount).toBe(4);
    expect(section.querySelector(`[data-testid="supplement-log-per-head-${saved[0].id}"]`).textContent).toBe('Per head: 2.5 kg');
    expect(getById('batches', batch.id).remaining).toBe(10);
    expect(getAll('batchMoves')).toHaveLength(1);
    expect([...section.querySelectorAll('button')].map((button) => button.textContent.trim())).not.toContain('Delete');

    section.querySelector(`[data-testid="supplement-log-archive-${saved[0].id}"]`).click();
    expect(getById('supplementLogs', saved[0].id).archivedAt).toBeTruthy();
    expect(section.querySelector(`[data-testid="supplement-log-row-${saved[0].id}"]`)).toBeNull();
    section.querySelector('[data-testid="feed-supplement-log-show-archived"]').click();
    const badge = section.querySelector(`[data-testid="supplement-log-archived-${saved[0].id}"]`);
    expect(badge.textContent).toContain('\u25A3');
    expect(badge.textContent).toContain('Archived');
    section.querySelector(`[data-testid="supplement-log-restore-${saved[0].id}"]`).click();
    expect(getById('supplementLogs', saved[0].id).archivedAt).toBeNull();
  });
});

describe('077 released attachments', () => {
  function mount(subjectType, subjectId, storage) {
    const section = renderAttachmentsSection({
      operationId: OP,
      subjectType,
      subjectId,
      saved: true,
      storage,
    });
    document.body.appendChild(section);
    return section;
  }

  it('mounts every subject, validates the file, shows progress, and archives without deleting the object', async () => {
    expect(attachmentKindLabel('aga_appendix_d')).toBe('Appendix D affidavit');
    expectNeutral({ textContent: attachmentKindLabel('aga_appendix_d') });
    for (const subjectType of ['operation', 'batch', 'animal', 'treatment', 'supplement_log', 'grazing_season']) {
      const subjectId = crypto.randomUUID();
      const section = mount(subjectType, subjectId, { upload: vi.fn() });
      expect(section.getAttribute('data-testid')).toBe(`cert-attachments-${subjectType}-${subjectId}`);
      expect(section.textContent).toContain('Attachments (0)');
      expect(section.querySelector('[data-testid="cert-attachment-upload"]').style.minHeight).toBe('44px');
    }
    const unsaved = renderAttachmentsSection({ operationId: OP, subjectType: 'supplement_log', saved: false });
    expect(unsaved.textContent).toBe('Save this entry to attach files.');
    expect(unsaved.hasAttribute('data-testid')).toBe(false);
    const other = renderAttachmentsSection({ operationId: OP, subjectType: 'grazing_season', saved: false });
    expect(other.textContent).toBe('Save this record to attach files.');

    const storage = {
      upload: vi.fn(async (_path, _file, opts) => {
        opts.onProgress({ loaded: 50, total: 100 });
        const status = document.querySelector('[data-testid="cert-attachment-status"]');
        expect(status.textContent).toContain('\u2191');
        expect(status.textContent).toContain('Uploading… 50%');
        expect(document.querySelector('[data-testid="cert-attachment-progress"]').value).toBe(50);
        return { data: { path: 'ok' }, error: null };
      }),
      delete: vi.fn(),
      createSignedUrl: vi.fn(async () => ({ data: { signedUrl: 'https://example.com/cert' }, error: null })),
    };
    const section = mount('batch', 'batch-1', storage);
    const kind = section.querySelector('[data-testid="cert-attachment-kind"]');
    const file = section.querySelector('[data-testid="cert-attachment-file"]');
    const upload = () => section.querySelector('[data-testid="cert-attachment-upload"]').click();
    const errorText = () => section.querySelector('[data-testid="cert-attachment-error"]')?.textContent || '';

    setOnline(false);
    upload();
    expect(errorText()).toContain('Connect to the internet to upload or open attachments.');
    setOnline(true);
    upload();
    expect(errorText()).toContain('Choose a file to upload.');
    setFile(file, fileOf('empty.pdf', 'application/pdf', new Uint8Array()));
    upload();
    expect(errorText()).toContain('This file is empty.');
    setFile(file, fileOf('big.pdf', 'application/pdf', new Uint8Array(ATTACHMENT_MAX_BYTES + 1)));
    upload();
    expect(errorText()).toContain('File is too large. Maximum size is 10 MB.');
    setFile(file, fileOf('notes.txt', 'text/plain', new Uint8Array(8)));
    upload();
    expect(errorText()).toContain('Only PDF, JPEG, PNG, WebP, or HEIC files can be attached.');
    expect(errorText()).not.toContain('HEIF');
    setFile(file, fileOf('photo.heic', '', new Uint8Array(8)));
    upload();
    expect(errorText()).toContain('Choose a kind.');

    kind.value = 'other';
    setFile(file, fileOf('my file.pdf', 'application/pdf', new Uint8Array(8)));
    upload();
    await vi.waitFor(() => {
      expect(section.textContent).toContain('\u2713');
      expect(section.textContent).toContain('Uploaded');
    });
    expect(storage.delete).not.toHaveBeenCalled();
    const saved = getAll('certificationAttachments');
    expect(saved).toHaveLength(1);
    expect(saved[0].fileName).toBe('my_file.pdf');
    expect(section.textContent).toContain('\u25A4');
    expect([...section.querySelectorAll('button')].map((button) => button.textContent.trim())).not.toContain('Delete');

    let asked = null;
    window.confirm = (message) => { asked = message; return false; };
    section.querySelector(`[data-testid="cert-attachment-archive-${saved[0].id}"]`).click();
    expect(asked).toBe('Archive this attachment? It stays stored for certification records and can be restored.');
    expect(getById('certificationAttachments', saved[0].id).archivedAt).toBeNull();
    window.confirm = () => true;
    section.querySelector(`[data-testid="cert-attachment-archive-${saved[0].id}"]`).click();
    expect(getById('certificationAttachments', saved[0].id).archivedAt).toBeTruthy();
    section.querySelector(`[data-testid="cert-attachments-show-archived-batch-batch-1"]`).click();
    const badge = section.querySelector(`[data-testid="cert-attachment-archived-${saved[0].id}"]`);
    expect(badge.textContent).toContain('\u25A3');
    expect(badge.textContent).toContain('Archived');
    section.querySelector(`[data-testid="cert-attachment-restore-${saved[0].id}"]`).click();
    expect(getById('certificationAttachments', saved[0].id).archivedAt).toBeNull();
  });

  it('previews an image, opens a pdf, and warns when the object is missing', async () => {
    const image = Attachment.create({
      operationId: OP,
      subjectType: 'animal',
      subjectId: 'cow-1',
      kind: 'other',
      fileName: 'cow.png',
      mimeType: 'image/png',
      byteSize: 40,
    });
    const pdf = Attachment.create({
      operationId: OP,
      subjectType: 'animal',
      subjectId: 'cow-1',
      kind: 'other',
      fileName: 'plan.pdf',
      mimeType: 'application/pdf',
      byteSize: 40,
    });
    add('certificationAttachments', image, Attachment.validate, Attachment.toSupabaseShape, 'certification_attachments');
    add('certificationAttachments', pdf, Attachment.validate, Attachment.toSupabaseShape, 'certification_attachments');
    const storage = {
      upload: vi.fn(),
      createSignedUrl: vi.fn(async (_path, seconds, options) => {
        expect(seconds).toBe(300);
        if (options?.download) expect(options.download).toBe('cow.png');
        return { data: { signedUrl: 'https://example.com/cow.png' }, error: null };
      }),
    };
    const section = mount('animal', 'cow-1', storage);
    expect(section.textContent).toContain('\u25A3');
    expect(section.textContent).toContain('\u25A4');
    section.querySelector(`[data-testid="cert-attachment-preview-${image.id}"]`).click();
    await vi.waitFor(() => {
      expect(document.querySelector('[data-testid="cert-attachment-preview"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-testid="cert-attachment-preview"] img').getAttribute('src')).toBe('https://example.com/cow.png');
    section.querySelector(`[data-testid="cert-attachment-download-${image.id}"]`).click();
    await vi.waitFor(() => expect(storage.createSignedUrl).toHaveBeenCalled());

    storage.createSignedUrl.mockResolvedValue({ data: null, error: { message: 'missing' } });
    section.querySelector(`[data-testid="cert-attachment-preview-${image.id}"]`).click();
    await vi.waitFor(() => {
      const missing = section.querySelector(`[data-testid="cert-attachment-missing-${image.id}"]`);
      expect(missing.textContent).toContain('\u26A0');
      expect(missing.textContent).toContain('File not available');
    });

    storage.createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://example.com/plan.pdf' }, error: null });
    section.querySelector(`[data-testid="cert-attachment-preview-${pdf.id}"]`).click();
    await vi.waitFor(() => expect(window.open).toHaveBeenCalledWith('https://example.com/plan.pdf', '_blank', 'noopener'));
  });

  it('leaves the uploaded object in place when the metadata insert fails', async () => {
    const storage = {
      upload: vi.fn(async () => ({ data: { path: 'ok' }, error: null })),
      delete: vi.fn(),
    };
    const section = mount('operation', OP, storage);
    section.querySelector('[data-testid="cert-attachment-kind"]').value = 'other';
    setFile(section.querySelector('[data-testid="cert-attachment-file"]'), fileOf('cert.pdf', 'application/pdf', new Uint8Array(8)));
    const spy = vi.spyOn(Attachment, 'toSupabaseShape').mockImplementation(() => {
      throw new Error('metadata failed');
    });
    section.querySelector('[data-testid="cert-attachment-upload"]').click();
    await vi.waitFor(() => {
      expect(section.textContent).toContain('metadata failed');
    });
    expect(storage.delete).not.toHaveBeenCalled();
    expect(getAll('certificationAttachments')).toEqual([]);
    spy.mockRestore();
  });
});

describe('077 released reports', () => {
  it('adds declared grazing seasons and the supplement log without threshold words', async () => {
    const blobs = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      blobs.push(blob);
      return 'blob:cert';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const season = Grazing.create({
      operationId: OP,
      seasonYear: 2026,
      startDate: '2026-04-01',
      endDate: '2026-04-01',
      notes: null,
    });
    add('grazingSeasons', season, Grazing.validate, Grazing.toSupabaseShape, 'grazing_seasons');
    const archivedSeason = Grazing.create({
      operationId: OP,
      seasonYear: 2025,
      startDate: '2025-05-01',
      endDate: '2025-05-02',
      notes: 'Kept',
      archivedAt: '2026-01-01T00:00:00.000Z',
    });
    add('grazingSeasons', archivedSeason, Grazing.validate, Grazing.toSupabaseShape, 'grazing_seasons');
    const grazing = renderDeclaredGrazingSeasonsSection();
    document.body.appendChild(grazing);
    expect(grazing.textContent).toContain('Declared grazing seasons');
    expect(headersOf(grazing)).toEqual(['Year', 'Start', 'End', 'Days', 'Notes', 'Attachments', 'Archived']);
    expect(grazing.textContent).toContain(EM);
    expect(grazing.textContent).toContain('Archived');
    expect(grazing.textContent).toContain(formatFarmDate('2026-04-01'));
    expectNeutral(grazing);
    grazing.querySelector('[data-testid="reports-season-grazing-seasons-csv"]').click();
    const grazingCsv = await blobs.at(-1).text();
    expect(grazingCsv).toContain('Year,Start,End,Days,Notes,Attachments,Archived');
    expect(grazingCsv).toContain('2026-04-01,2026-04-01,1,,0,');

    const cow = addAnimal({ id: 'cow-1', name: 'Daisy', tagNum: '12' });
    const inside = Supplement.create({
      operationId: OP, fedOn: '2026-06-15', fedTime: '09:00', animalId: cow.id,
      supplementName: 'Mineral', amount: 4, unit: 'kg', headCount: 2,
    });
    const earlier = Supplement.create({
      operationId: OP, fedOn: '2026-06-15', fedTime: null, animalId: cow.id,
      supplementName: 'Salt', amount: 1, unit: 'kg',
    });
    const outside = Supplement.create({
      operationId: OP, fedOn: '2026-05-01', animalId: cow.id, supplementName: 'Old', amount: 1, unit: 'kg',
    });
    const archivedLog = Supplement.create({
      operationId: OP, fedOn: '2026-06-02', fedTime: '08:00', animalId: cow.id,
      supplementName: 'Kept mineral', amount: 1, unit: 'kg', archivedAt: '2026-06-03T00:00:00.000Z',
    });
    for (const row of [inside, earlier, outside, archivedLog]) {
      add('supplementLogs', row, Supplement.validate, Supplement.toSupabaseShape, 'supplement_logs');
    }
    const empty = renderSupplementLogReportSection({ period: { start: '2026-01-01', end: '2026-01-02', invalid: false } });
    expect(empty.textContent).toContain('Supplement & mineral log');
    expect(empty.textContent).toContain('No supplement or mineral entries in this period.');
    expect(empty.querySelector('[data-testid="reports-feed-supplement-log-csv"]')).not.toBeNull();
    expectNeutral(empty);

    const log = renderSupplementLogReportSection({ period: { start: '2026-06-01', end: '2026-06-30', invalid: false } });
    document.body.appendChild(log);
    expect(headersOf(log)).toEqual([
      'Date', 'Time', 'Supplement', 'Kind', 'Amount', 'Unit', 'Animal / lot', 'Group',
      'Head count', 'Per head', 'Batch', 'Receipt ref', 'Attachments', 'Archived',
    ]);
    const names = [...log.querySelectorAll('tbody tr')].map((row) => row.textContent);
    expect(names[0]).toContain('Mineral');
    expect(names[1]).toContain('Salt');
    expect(names.at(-1)).toContain('Kept mineral');
    expect(names.some((text) => text.includes('Kept mineral'))).toBe(true);
    expect(names.some((text) => text.includes('Old'))).toBe(false);
    expect(log.textContent).toContain(EM);
    expect(log.textContent).toContain('2');
    expectNeutral(log);
    log.querySelector('[data-testid="reports-feed-supplement-log-csv"]').click();
    const logCsv = await blobs.at(-1).text();
    expect(logCsv).toContain('Date,Time,Supplement,Kind,Amount,Unit,Animal / lot,Group,Head count,Per head,Batch,Receipt ref,Attachments,Archived');
    expect(logCsv).toContain('2026-06-15');
    expect(logCsv).not.toContain('2026-05-01');
  });

  it('appends attachment counts to inventory, trace, DMI, and treatments, and shows 0', () => {
    const cow = addAnimal({ id: 'cow-1', name: 'Daisy' });
    const batch = addBatch({ id: 'batch-1' });
    const inventoryRow = {
      name: 'Spring hay',
      batchId: batch.id,
      feedTypeName: 'Hay',
      source: 'purchase',
      originalQty: 10,
      unit: 'bale',
      onHandQty: 4,
      onHandDmKg: 0,
      locationName: 'Barn',
      date: '2026-06-01',
    };
    const on = storedFeedInventoryCsvModel({
      certRecordsReleased: true,
      groups: [{ rows: [inventoryRow] }],
    }, 'metric');
    expect(on.columns.at(-1).header).toBe('Attachments');
    expect(on.rows[0].attachments).toBe(0);
    const off = storedFeedInventoryCsvModel({
      certRecordsReleased: false,
      groups: [{ rows: [inventoryRow] }],
    }, 'metric');
    expect(off.columns.map((column) => column.header)).not.toContain('Attachments');

    const traceRow = {
      ...inventoryRow,
      noDeliveries: true,
      groups: [],
    };
    const traceOn = storedFeedTraceCsvModel({ certRecordsReleased: true }, 'metric', [traceRow]);
    expect(traceOn.columns.at(-1).header).toBe('Attachments');
    expect(traceOn.rows[0].attachments).toBe(0);
    const traceOff = storedFeedTraceCsvModel({ certRecordsReleased: false }, 'metric', [traceRow]);
    expect(traceOff.columns.map((column) => column.header)).not.toContain('Attachments');

    const dmiRow = {
      name: 'Daisy',
      animalId: cow.id,
      groupsLabel: '',
      daysInGroup: 1,
      pastureKg: 0,
      storedKg: 0,
      totalKg: 0,
      pastureDmiPct: 0,
      pastureDays: 1,
      storedOnlyDays: 0,
      isBulk: false,
      known: true,
    };
    const dmiOn = dmiByAnimalCsvModel([dmiRow], 'metric', false, true);
    expect(dmiOn.columns.at(-1).header).toBe('Attachments');
    expect(dmiOn.columns.at(-2).header).toBe('Flags');
    expect(dmiOn.rows[0].attachments).toBe(0);
    const dmiOff = dmiByAnimalCsvModel([dmiRow], 'metric', false, false);
    expect(dmiOff.columns.map((column) => column.header)).not.toContain('Attachments');

    const treatment = Treatment.create({
      id: 'tx-1', operationId: OP, animalId: cow.id, treatedAt: '2026-06-01T15:00:00.000Z', product: 'Mineral',
    });
    const host = document.createElement('div');
    renderTreatmentsCertSection(host, [treatment], { certRecordsReleased: true });
    const headers = headersOf(host);
    expect(headers.indexOf('Attachments')).toBe(headers.indexOf('Archived') - 1);
    expect(host.textContent).toContain('0');
    const hidden = document.createElement('div');
    renderTreatmentsCertSection(hidden, [treatment], { certRecordsReleased: false });
    expect(headersOf(hidden)).not.toContain('Attachments');
  });
});
