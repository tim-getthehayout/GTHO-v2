/**
 * Backup restore coverage (brief section 1): operations fields written by restore.
 * In-memory Supabase double only; synthetic IDs.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const db = vi.hoisted(() => ({ rows: {}, calls: [], proofs: [], missingTables: [], orders: [] }));
vi.mock('../../src/data/supabase-client.js', async () => {
  const { makeBackupClient } = await import('./historical-backup-double.js');
  return { supabase: makeBackupClient(db) };
});
vi.mock('../../src/features/auth/session.js', () => ({ getUser: () => ({ id: 'user', email: 'test@example.test' }) }));
import { CustomSync } from '../../src/data/custom-sync.js';
import { _reset, setSyncAdapter } from '../../src/data/store.js';
import { exportOperationBackup } from '../../src/data/backup-export.js';
import { importOperationBackup, validateBackup, CURRENT_SCHEMA_VERSION } from '../../src/data/backup-import.js';
import { supabase } from '../../src/data/supabase-client.js';

const OP = '00000000-0000-4000-8000-000000000901';
const OTHER = '00000000-0000-4000-8000-000000000902';
const CREATED = '2026-01-02T03:04:05Z';
const UPDATED = '2026-12-28T12:00:00Z';
const sorted = values => [...values].sort();

beforeEach(() => {
  localStorage.clear(); _reset();
  db.rows = {}; db.calls = []; db.proofs = []; db.missingTables = []; db.orders = [];
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  setSyncAdapter(new CustomSync());
  supabase.rpc.mockClear();
  db.rows.operations = [
    {
      id: OP, name: 'Current Farm', timezone: 'UTC', currency: 'EUR', archived: false,
      created_at: CREATED, updated_at: '2026-12-27T00:00:00Z', unit_system: 'imperial',
      schema_version: CURRENT_SCHEMA_VERSION, certification_standards: ['opt', 'nop'],
    },
    {
      id: OTHER, name: 'Second Farm', timezone: 'UTC', currency: 'USD', archived: false,
      created_at: CREATED, updated_at: '2026-12-27T00:00:00Z', unit_system: 'metric',
      schema_version: CURRENT_SCHEMA_VERSION, certification_standards: ['aga', 'opt'],
    },
  ];
});
afterEach(() => { setSyncAdapter(null); vi.restoreAllMocks(); });

const target = () => db.rows.operations.find(row => row.id === OP);
const restore = backup => importOperationBackup(backup, OP, null, { skipAutoBackup: true });
const operationWrites = () => db.calls.filter(c => c.table === 'operations' && c.operation !== 'select');

function backupOperation(overrides = {}, version = CURRENT_SCHEMA_VERSION) {
  return {
    id: OP, name: 'Backup Farm', timezone: 'America/New_York', currency: 'USD', archived: false,
    created_at: CREATED, updated_at: UPDATED, unit_system: 'metric', schema_version: version,
    certification_standards: ['aga', 'nop'], ...overrides,
  };
}

function envelope(operation, tables = {}, version = CURRENT_SCHEMA_VERSION) {
  return {
    format: 'gtho-v2-backup', format_version: 1, schema_version: version, operation_id: OP,
    tables: { operations: [operation], ...tables },
  };
}

async function expectRestored(backup) {
  const result = await restore(backup);
  expect(result.success, result.error).toBe(true);
}

function splitTopLevel(text) {
  const parts = [];
  let depth = 0, quote = false, current = '';
  for (const ch of text) {
    if (ch === "'") quote = !quote;
    if (!quote && ch === '(') depth++;
    if (!quote && ch === ')') depth--;
    if (ch === ',' && depth === 0 && !quote) { parts.push(current.trim()); current = ''; }
    else current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function operationColumnsFromMigrations() {
  const dir = resolve(import.meta.dirname, '../../supabase/migrations');
  const files = readdirSync(dir).filter(f => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const columns = [];
  const clean = s => s.split('"').join('').trim().toLowerCase();
  const col = '(?:"?[A-Za-z_][A-Za-z0-9_]*"?)';
  const table = '(?:(?:"?public"?\\s*\\.\\s*)?^?$)';
  void table;
  const opName = '(?:"?public"?\\s*\\.\\s*)?(?:"operations"|operations)';

  for (const file of files) {
    const sql = readFileSync(join(dir, file), 'utf8').replace(
      /'(?:''|[^'])*'|\/\*[\s\S]*?\*\/|--[^\n]*/g,
      m => m.startsWith("'") ? m : ' ',
    );
    const create = new RegExp('\\bCREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?' + opName + '\\s*\\(', 'i');
    const events = [];
    const made = sql.match(create);
    if (made) {
      events.push({
        at: made.index,
        apply: () => {
          const start = made.index + made[0].length;
          let depth = 1, end = start, quote = false;
          for (; end < sql.length && depth > 0; end++) {
            const ch = sql[end];
            if (ch === "'") quote = !quote;
            if (quote) continue;
            if (ch === '(') depth++;
            if (ch === ')') depth--;
          }
          if (depth !== 0) throw new Error(file + ': cannot parse operations table');
          for (const def of splitTopLevel(sql.slice(start, end - 1))) {
            if (/^(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY)\b/i.test(def)) continue;
            columns.push(clean(def.split(/\s+/)[0]));
          }
        },
      });
    }
    const alter = new RegExp('\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?' + opName + '\\s+([^;]+)', 'gi');
    for (const m of sql.matchAll(alter)) {
      events.push({
        at: m.index,
        apply: () => {
          for (const action of splitTopLevel(m[1])) {
            let c;
            if (/^ADD\s+(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY)\b/i.test(action)) continue;
            if ((c = action.match(new RegExp('^ADD\\s+(?:COLUMN\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?(' + col + ')', 'i')))) {
              const name = clean(c[1]);
              if (!columns.includes(name)) columns.push(name);
            } else if ((c = action.match(new RegExp('^DROP\\s+(?:COLUMN\\s+)?(?:IF\\s+EXISTS\\s+)?(' + col + ')', 'i')))) {
              if (/^DROP\s+(?:CONSTRAINT|INDEX)\b/i.test(action)) continue;
              const i = columns.indexOf(clean(c[1]));
              if (i !== -1) columns.splice(i, 1);
            } else if ((c = action.match(new RegExp('^RENAME\\s+(?:COLUMN\\s+)?(' + col + ')\\s+TO\\s+(' + col + ')', 'i')))) {
              if (/^RENAME\s+CONSTRAINT\b/i.test(action)) continue;
              const i = columns.indexOf(clean(c[1]));
              if (i === -1) throw new Error(file + ': cannot rename operations column ' + c[1]);
              columns[i] = clean(c[2]);
            }
          }
        },
      });
    }
    events.sort((a, b) => a.at - b.at).forEach(e => e.apply());
  }
  return columns;
}

describe('restore operations.certification_standards', () => {
  it('round-trips certification standards through export and restore without changing another operation', async () => {
    const other = globalThis.structuredClone(db.rows.operations[1]);
    const exported = JSON.parse((await exportOperationBackup(OP)).json);
    expect(exported.tables.operations[0].certification_standards).toEqual(['opt', 'nop']);
    target().certification_standards = ['aga'];
    await expectRestored(exported);
    expect(target().certification_standards).toEqual(['opt', 'nop']);
    expect(db.rows.operations.find(row => row.id === OTHER)).toEqual(other);
  });

  it('writes an empty array and clears the current standards', async () => {
    target().certification_standards = ['aga', 'opt'];
    await expectRestored(envelope(backupOperation({ certification_standards: [] })));
    const [update] = operationWrites();
    expect(Object.hasOwn(update.payload, 'certification_standards')).toBe(true);
    expect(update.payload.certification_standards).toEqual([]);
    expect(target().certification_standards).toEqual([]);
  });

  it('writes exactly the eight allowed operations fields and preserves id and created_at', async () => {
    const op = backupOperation({ created_at: '2020-01-01T00:00:00Z', unexpected_field: 'ignored' });
    await expectRestored(envelope(op));
    const writes = operationWrites();
    expect(writes).toHaveLength(1);
    const [update] = writes;
    expect(update.operation).toBe('update');
    expect(update.filters).toEqual([['id', OP]]);
    expect(Object.keys(update.payload).sort()).toEqual([
      'archived', 'certification_standards', 'currency', 'name',
      'schema_version', 'timezone', 'unit_system', 'updated_at',
    ]);
    expect(update.payload).toEqual({
      name: 'Backup Farm',
      timezone: 'America/New_York',
      currency: 'USD',
      unit_system: 'metric',
      schema_version: CURRENT_SCHEMA_VERSION,
      archived: false,
      certification_standards: ['aga', 'nop'],
      updated_at: '2026-12-28T12:00:00Z',
    });
    expect(target().id).toBe(OP);
    expect(target().created_at).toBe(CREATED);
  });

  const always = ['currency', 'name', 'schema_version', 'timezone', 'unit_system', 'updated_at'];
  it.each([
    ['certification absent', ['certification_standards'], sorted([...always, 'archived'])],
    ['certification null', [], sorted([...always, 'archived'])],
    ['certification and archived absent', ['certification_standards', 'archived'], always],
  ])('keeps the stored value when %s', async (_label, absent, expected) => {
    const op = backupOperation(absent.length ? {} : { certification_standards: null });
    for (const key of absent) delete op[key];
    await expectRestored(envelope(op));
    const [update] = operationWrites();
    expect(sorted(Object.keys(update.payload))).toEqual(expected);
    expect(update.payload).not.toHaveProperty('certification_standards');
    expect(target().certification_standards).toEqual(['opt', 'nop']);
  });

  it('restores a schema-75 backup without the field as an empty array and leaves the caller input unchanged', async () => {
    target().certification_standards = ['opt'];
    const op = backupOperation({}, 75);
    delete op.certification_standards;
    const backup = envelope(op, {}, 75);
    await expectRestored(backup);
    expect(target().certification_standards).toEqual([]);
    expect(Object.hasOwn(backup.tables.operations[0], 'certification_standards')).toBe(false);
  });

  it('keeps a certification value carried by a schema-75 backup', async () => {
    target().certification_standards = ['opt'];
    await expectRestored(envelope(backupOperation({ certification_standards: ['nop'] }, 75), {}, 75));
    expect(target().certification_standards).toEqual(['nop']);
  });

  it.each([
    ['string', 'nop'],
    ['object', {}],
    ['null entry', [null]],
    ['unknown entry', ['unknown']],
  ])('rejects invalid certification standards before any write: %s', async (_label, value) => {
    const backup = envelope(backupOperation({ certification_standards: value }));
    const before = globalThis.structuredClone(db.rows);
    expect(validateBackup(backup)).toEqual({ valid: false, error: 'Invalid certification standards in backup.' });
    const result = await restore(backup);
    expect(result.success).toBe(false);
    expect(db.calls.filter(c => ['delete', 'insert', 'update', 'upsert'].includes(c.operation))).toEqual([]);
    expect(supabase.rpc.mock.calls.filter(([name]) => name === 'assistant_restore_prepare')).toEqual([]);
    expect(db.rows).toEqual(before);
  });

  it('accepts duplicate certification standards, as the database does', () => {
    expect(validateBackup(envelope(backupOperation({ certification_standards: ['nop', 'nop'] })))).toEqual({ valid: true });
  });

  it('restores the data and columns added by migrations 076 through 080', async () => {
    const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
    const row = (n, extra) => ({ id: id(n), operation_id: OP, created_at: CREATED, updated_at: UPDATED, ...extra });
    const data = {
      batches: row(1, {
        forage_crop_stage: 'vegetative', grain_free_attested: true, organic_certified: true,
        organic_certificate_ref: 'cert-1', supplier_attestation_ref: 'supplier-1',
      }),
      animals: row(2, {
        dam_id: null, sire_animal_id: null,
        origin_type: 'purchased', born_raised_usa: true, source_farm: 'Synthetic Farm',
        source_program_status: 'aga_certified', acquired_date: '2026-03-01',
        aga_affidavit_received: true, aga_affidavit_ref: 'affidavit-1', exit_type: 'sold',
        exit_destination: 'Synthetic Destination', disqualified_standards: ['opt'],
        disqualified_at: UPDATED, disqualification_reason: 'Synthetic reason',
        certifier_notified_at: UPDATED, archived_at: UPDATED,
      }),
      animal_treatments: row(3, { treatment_class: 'synthetic', receipt_ref: 'receipt-1', archived_at: UPDATED }),
      event_paddock_windows: row(4, { confinement_reason: 'synthetic', confinement_note: 'Synthetic note' }),
      farm_settings: row(5, { unweaned_adg_calf_kg_day: 1.1, unweaned_adg_lamb_kg_day: 0.3, unweaned_adg_kid_kg_day: 0.2 }),
      grazing_seasons: row(6, { season_year: 2026, start_date: '2026-03-01', end_date: '2026-10-31', notes: 'Synthetic season', archived_at: null }),
      supplement_logs: row(7, {
        fed_on: '2026-04-01', fed_time: '08:00', animal_id: id(2), batch_id: id(1),
        supplement_name: 'Synthetic supplement', supplement_kind: 'mineral', amount: 2,
        unit: 'kg', head_count: 1, receipt_ref: 'receipt-2', notes: null, archived_at: null,
      }),
      certification_attachments: row(8, {
        subject_type: 'operation', subject_id: OP, kind: 'certificate', label: 'Synthetic label',
        file_name: 'synthetic.pdf', storage_path: 'synthetic/synthetic.pdf', mime_type: 'application/pdf',
        byte_size: 123, uploaded_by: null, archived_at: null,
      }),
      weight_refresh_runs: row(9, {
        created_by: null, date_from: '2026-04-01', date_to: '2026-04-02',
        filter_summary: { synthetic: true }, affected_windows: [], undone_at: null, undone_by: null, undo_result: null,
      }),
    };
    for (const [table, value] of Object.entries(data)) db.rows[table] = [globalThis.structuredClone(value)];
    const exported = JSON.parse((await exportOperationBackup(OP)).json);
    Object.keys(data).forEach((table, i) => {
      if (i % 2 === 0) db.rows[table] = [{ id: data[table].id, operation_id: OP, changed: true }];
      else db.rows[table] = [];
    });
    await expectRestored(exported);
    for (const [table, value] of Object.entries(data)) {
      expect(exported.tables[table], table).toEqual([value]);
      expect(db.rows[table], table).toEqual(exported.tables[table]);
    }
  });

  it('classifies every operations column in the migrations as written or deliberately preserved', async () => {
    await expectRestored(envelope(backupOperation()));
    const [update] = operationWrites();
    const operationColumns = operationColumnsFromMigrations();
    expect(sorted(operationColumns)).toEqual([
      'archived', 'certification_standards', 'created_at', 'currency', 'id',
      'name', 'schema_version', 'timezone', 'unit_system', 'updated_at',
    ]);
    expect(sorted(operationColumns)).toEqual(sorted([...Object.keys(update.payload), 'id', 'created_at']));
  });
});
