/**
 * #437 PR D brief §13 ruling 3 (2026-12-06 ~9:05 PM ET) and V2_MIGRATION_PLAN §5.3: onboarding
 * sessions and onboarding transcripts (assistant_conversations rows with a non-null session_id,
 * plus their assistant_transcript_turns) are excluded from backup, admin export, restore and the
 * demo clone in Phase 1. A restore never writes session_id, so the onboarding_sessions FK can't
 * break a restore into another project or the demo clone. Runs at a mocked ceiling 66 (065 and 066
 * are now released; the real ceiling is 66).
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ rows: {}, calls: [], proofs: [], missingTables: [] }));
vi.mock('../../src/data/schema-release.js', async (orig) => ({ ...(await orig()), RELEASED_SCHEMA_VERSION: 66 }));
vi.mock('../../src/data/supabase-client.js', async () => {
  const { makeBackupClient } = await import('./historical-backup-double.js');
  return { supabase: makeBackupClient(db) };
});
vi.mock('../../src/features/auth/session.js', () => ({ getUser: () => ({ id: 'user', email: 'test@example.test' }) }));
import { CustomSync } from '../../src/data/custom-sync.js';
import { _reset, setSyncAdapter } from '../../src/data/store.js';
import { BACKUP_TABLES, exportOperationBackup } from '../../src/data/backup-export.js';
import { importOperationBackup, CURRENT_SCHEMA_VERSION, FK_ORDER, validateBackup } from '../../src/data/backup-import.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { excludeOnboardingTranscripts } from '../../src/data/onboarding-transcripts.js';
import { cloneOperation, selectSourceOperation, EXCLUDED_TABLES, EMPTIED_TABLES } from '../../scripts/demo-clone.mjs';
import { dryRunReport } from './demo-clone-checks.js';
import { syntheticSource, DEMO_OP } from './demo-clone-fixture.js';

const OP = '00000000-0000-4000-8000-0000000065a1';
const SESSION = '00000000-0000-4000-8000-0000000065e1';
const PLAIN = '00000000-0000-4000-8000-0000000065c1';
const ONB = '00000000-0000-4000-8000-0000000065c2';
const conv = (id, sessionId, extra = {}) => ({ id, operation_id: OP, captured_at: '2026-12-06T20:00:00Z', feedback_module_pin: 'pin', conversation_runtime_pin: 'pin', session_id: sessionId, ...extra });
const turn = (id, conversationId, extra = {}) => ({ id, operation_id: OP, conversation_id: conversationId, turn_index: 1, corrects_turn_id: null, ...extra });

beforeEach(() => {
  localStorage.clear(); _reset();
  db.rows = {}; db.calls = []; db.proofs = []; db.missingTables = [];
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});
afterEach(() => { setSyncAdapter(null); vi.restoreAllMocks(); });

const insertedRows = table => db.calls.filter(c => c.table === table && c.operation === 'insert').flatMap(c => c.payload || []);

describe('065 onboarding transcripts stay out of backups (§13 ruling 3)', () => {
  it('runs at a mocked ceiling 66; onboarding_sessions is not a backup or restore table', () => {
    expect(CURRENT_SCHEMA_VERSION).toBe(66);
    expect(BACKUP_TABLES).not.toHaveProperty('onboarding_sessions');
    expect(FK_ORDER).not.toContain('onboarding_sessions');
    expect(BACKUP_TABLES).toHaveProperty('assistant_conversations');
  });

  it('excludeOnboardingTranscripts drops session conversations and their turns and strips session_id', () => {
    const tables = {
      assistant_conversations: [conv(PLAIN, null), conv(ONB, SESSION), { id: 'old', operation_id: OP }],
      assistant_transcript_turns: [turn('t1', PLAIN), turn('t2', ONB), turn('t3', ONB)],
    };
    expect(excludeOnboardingTranscripts(tables)).toEqual({ conversations: 1, turns: 2 });
    expect(tables.assistant_conversations.map(r => r.id)).toEqual([PLAIN, 'old']);
    for (const row of tables.assistant_conversations) expect(row).not.toHaveProperty('session_id');
    expect(tables.assistant_transcript_turns.map(r => r.id)).toEqual(['t1']);
  });

  it('export (CP-55 and the admin export) omits onboarding transcripts and carries no session_id', async () => {
    setSyncAdapter(new CustomSync());
    db.rows.operations = [{ id: OP, name: 'Farm', schema_version: 65 }];
    db.rows.onboarding_sessions = [{ id: SESSION, operation_id: OP }];
    db.rows.assistant_conversations = [conv(PLAIN, null), conv(ONB, SESSION)];
    db.rows.assistant_transcript_turns = [turn('t1', PLAIN), turn('t2', ONB)];
    const out = await exportOperationBackup(OP);
    const backup = JSON.parse(out.json);
    expect(backup.tables).not.toHaveProperty('onboarding_sessions');
    expect(backup.tables.assistant_conversations.map(r => r.id)).toEqual([PLAIN]);
    expect(backup.tables.assistant_conversations[0]).not.toHaveProperty('session_id');
    expect(backup.tables.assistant_transcript_turns.map(r => r.id)).toEqual(['t1']);
    expect(JSON.stringify(backup)).not.toContain(SESSION);
    expect(validateBackup(backup)).toEqual({ valid: true });
  });

  it('a restore on the same farm leaves the server\'s onboarding transcripts untouched and passes parity', async () => {
    setSyncAdapter(new CustomSync());
    db.rows.operations = [{ id: OP, name: 'Farm', schema_version: 65 }];
    db.rows.assistant_conversations = [conv(PLAIN, null), conv(ONB, SESSION)];
    db.rows.assistant_transcript_turns = [turn('t1', PLAIN), turn('t2', ONB, { corrects_turn_id: 't2x' })];
    const backup = JSON.parse((await exportOperationBackup(OP)).json);
    db.rows.assistant_conversations.push(conv('stale', null));
    db.calls = [];
    const result = await importOperationBackup(backup, OP, null, { skipAutoBackup: true });
    expect(result, result.error).toMatchObject({ success: true });
    expect(db.rows.assistant_conversations.map(r => r.id).sort()).toEqual([PLAIN, ONB].sort());
    expect(db.rows.assistant_conversations.find(r => r.id === ONB).session_id).toBe(SESSION);
    expect(db.rows.assistant_transcript_turns.find(r => r.id === 't2')).toMatchObject({ conversation_id: ONB, corrects_turn_id: 't2x' });
    for (const row of insertedRows('assistant_conversations')) expect(row).not.toHaveProperty('session_id');
    // Every delete / detach on the transcript tables was scoped away from session rows.
    for (const c of db.calls.filter(x => ['assistant_conversations', 'assistant_transcript_turns'].includes(x.table) && ['delete', 'update'].includes(x.operation))) {
      expect(c.scoped, `${c.operation} ${c.table}`).toBe(true);
    }
  });

  it('a restore into another project (no onboarding_sessions rows) works and writes no session_id', async () => {
    setSyncAdapter(new CustomSync());
    db.rows.operations = [{ id: OP, name: 'Farm', schema_version: 65 }];
    db.rows.assistant_conversations = [conv(PLAIN, null), conv(ONB, SESSION)];
    db.rows.assistant_transcript_turns = [turn('t1', PLAIN), turn('t2', ONB)];
    const backup = JSON.parse((await exportOperationBackup(OP)).json);
    db.rows = { operations: [{ id: OP, name: 'Farm', schema_version: 65 }] };
    db.calls = [];
    const result = await importOperationBackup(backup, OP, null, { skipAutoBackup: true });
    expect(result, result.error).toMatchObject({ success: true });
    expect(db.rows.assistant_conversations.map(r => r.id)).toEqual([PLAIN]);
    expect(db.rows.assistant_transcript_turns.map(r => r.id)).toEqual(['t1']);
    expect(JSON.stringify(insertedRows('assistant_conversations'))).not.toContain('session_id');
  });

  it('a hand-edited file carrying an onboarding transcript never writes it', async () => {
    setSyncAdapter(new CustomSync());
    db.rows.operations = [{ id: OP, name: 'Farm', schema_version: 65 }];
    const backup = { format: 'gtho-v2-backup', format_version: 1, schema_version: 65, operation_id: OP, tables: {
      operations: [{ id: OP, name: 'Farm', schema_version: 65 }],
      assistant_conversations: [conv(PLAIN, null), conv(ONB, SESSION)],
      assistant_transcript_turns: [turn('t1', PLAIN), turn('t2', ONB)],
    } };
    const result = await importOperationBackup(backup, OP, null, { skipAutoBackup: true });
    expect(result, result.error).toMatchObject({ success: true });
    expect(db.rows.assistant_conversations.map(r => r.id)).toEqual([PLAIN]);
    expect(db.rows.assistant_transcript_turns.map(r => r.id)).toEqual(['t1']);
    expect(JSON.stringify(insertedRows('assistant_conversations'))).not.toContain(SESSION);
  });

  it('an older (64) backup restores unaffected: the 64 → 65 step adds no session_id and only stamps', async () => {
    const old = { schema_version: 64, tables: { operations: [{ id: OP, schema_version: 64 }], assistant_conversations: [{ id: PLAIN, operation_id: OP }], assistant_transcript_turns: [turn('t1', PLAIN)] } };
    const before = structuredClone(old.tables.assistant_conversations);
    BACKUP_MIGRATIONS[64](old);
    expect(old.schema_version).toBe(65);
    expect(old.tables.operations[0].schema_version).toBe(65);
    expect(old.tables.assistant_conversations).toEqual(before);
    setSyncAdapter(new CustomSync());
    db.rows.operations = [{ id: OP, name: 'Farm', schema_version: 65 }];
    const backup = { format: 'gtho-v2-backup', format_version: 1, schema_version: 64, operation_id: OP, tables: {
      operations: [{ id: OP, name: 'Farm', schema_version: 64 }],
      assistant_conversations: [conv(PLAIN, undefined)].map(({ session_id, ...rest }) => rest),
      assistant_transcript_turns: [turn('t1', PLAIN)],
    } };
    const result = await importOperationBackup(backup, OP, null, { skipAutoBackup: true });
    expect(result, result.error).toMatchObject({ success: true });
    expect(db.rows.assistant_conversations.map(r => r.id)).toEqual([PLAIN]);
    expect(db.rows.assistant_conversations[0]).not.toHaveProperty('session_id');
    expect(db.rows.operations[0].schema_version).toBe(66);
  });

  it('the demo clone drops onboarding_sessions and every transcript, and its output passes the restore dry run', async () => {
    expect(EXCLUDED_TABLES.has('onboarding_sessions')).toBe(true);
    expect(EMPTIED_TABLES.has('assistant_conversations')).toBe(true);
    expect(EMPTIED_TABLES.has('assistant_transcript_turns')).toBe(true);
    const source = syntheticSource({ format: 'dir' });
    const realOp = source.tables.operations[0].id;
    source.tables.onboarding_sessions = [{ id: SESSION, operation_id: realOp }];
    source.tables.assistant_conversations = [{ ...conv(ONB, SESSION), operation_id: realOp }];
    source.tables.assistant_transcript_turns = [{ ...turn('t2', ONB), operation_id: realOp }];
    const { backup, summary } = cloneOperation(source, { demoOperationId: DEMO_OP, today: '2026-11-26' });
    expect(backup.tables).not.toHaveProperty('onboarding_sessions');
    expect(backup.tables.assistant_conversations).toEqual([]);
    expect(backup.tables.assistant_transcript_turns).toEqual([]);
    expect(JSON.stringify(backup)).not.toContain(SESSION);
    const report = await dryRunReport({ source, selectedTables: selectSourceOperation(globalThis.structuredClone(source)).tables, backup, summary, userPreferences: false });
    expect(report.preflight).toMatchObject({ validateBackup: true, preflightUnits: true, preflightAssistantRestore: true, errors: [] });
    expect(report.fk_integrity.failures).toEqual([]);
    expect(report.pass).toBe(true);
  });
});
