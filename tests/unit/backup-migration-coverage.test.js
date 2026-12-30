/**
 * Backup restore coverage (brief section 2): every table in the migrations is
 * either exported and restored, or named here as an exclusion.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BACKUP_TABLES, getBackupTableNames } from '../../src/data/backup-export.js';
import { BROWSER_FK_ORDER, FK_ORDER } from '../../src/data/backup-import.js';
import { SERVER_ASSISTANT_TABLES } from '../../src/features/assistant/schema.js';

const BACKUP_EXCLUSIONS = {
  "public.operation_members": "Access control, managed per project; never restored from a backup (§5.4).",
  "public.app_logs": "Diagnostic logs; unbounded growth (§5.4).",
  "public.release_notes": "Global published content (§5.4).",
  "public.assistant_session_checkpoints": "Backend-only assistant state (SERVER_ASSISTANT_TABLES, src/features/assistant/schema.js:18-22). These eight are named in FK_ORDER but filtered out of BROWSER_FK_ORDER.",
  "public.assistant_execution_results": "Backend-only assistant state (SERVER_ASSISTANT_TABLES, src/features/assistant/schema.js:18-22). These eight are named in FK_ORDER but filtered out of BROWSER_FK_ORDER.",
  "public.assistant_session_locks": "Backend-only assistant state (SERVER_ASSISTANT_TABLES, src/features/assistant/schema.js:18-22). These eight are named in FK_ORDER but filtered out of BROWSER_FK_ORDER.",
  "public.assistant_billing_policies": "Backend-only assistant state (SERVER_ASSISTANT_TABLES, src/features/assistant/schema.js:18-22). These eight are named in FK_ORDER but filtered out of BROWSER_FK_ORDER.",
  "public.assistant_billing_reservations": "Backend-only assistant state (SERVER_ASSISTANT_TABLES, src/features/assistant/schema.js:18-22). These eight are named in FK_ORDER but filtered out of BROWSER_FK_ORDER.",
  "public.assistant_billing_usage": "Backend-only assistant state (SERVER_ASSISTANT_TABLES, src/features/assistant/schema.js:18-22). These eight are named in FK_ORDER but filtered out of BROWSER_FK_ORDER.",
  "public.assistant_billing_settlements": "Backend-only assistant state (SERVER_ASSISTANT_TABLES, src/features/assistant/schema.js:18-22). These eight are named in FK_ORDER but filtered out of BROWSER_FK_ORDER.",
  "public.assistant_restore_fences": "Backend-only assistant state (SERVER_ASSISTANT_TABLES, src/features/assistant/schema.js:18-22). These eight are named in FK_ORDER but filtered out of BROWSER_FK_ORDER.",
  "connector_private.gate_keys": "Private connector gate key hashes.",
  "public.connector_connections": "Bot connections and one-time confirmation tokens.",
  "public.connector_confirm_tokens": "Bot connections and one-time confirmation tokens.",
  "public.connector_audit_events": "Server-side connector audit, call log, and undo records.",
  "public.connector_calls": "Server-side connector audit, call log, and undo records.",
  "public.connector_writes": "Server-side connector audit, call log, and undo records.",
  "public.connector_gaps": "Server-side connector reporting, consent, and reviewer state. Migration 060:53 says these connector tables are not in BACKUP_TABLES.",
  "public.connector_weekly_summaries": "Server-side connector reporting, consent, and reviewer state. Migration 060:53 says these connector tables are not in BACKUP_TABLES.",
  "public.connector_capture_optins": "Server-side connector reporting, consent, and reviewer state. Migration 060:53 says these connector tables are not in BACKUP_TABLES.",
  "public.connector_capture_optin_log": "Server-side connector reporting, consent, and reviewer state. Migration 060:53 says these connector tables are not in BACKUP_TABLES.",
  "public.connector_reviewers": "Server-side connector reporting, consent, and reviewer state. Migration 060:53 says these connector tables are not in BACKUP_TABLES.",
  "public.onboarding_sessions": "Private guided-setup session state (§5.4).",
  "public.operation_setup": "Server-side setup lifecycle state (src/data/schema-release.js:127-129).",
  "public.operation_setup_items": "Server-side setup lifecycle state (src/data/schema-release.js:127-129).",
  "public.operation_setup_cutover": "Server-side setup lifecycle state (src/data/schema-release.js:127-129).",
  "public.onboarding_files": "Owner-only guided-setup documents and mappings (067:6).",
  "public.onboarding_file_mappings": "Owner-only guided-setup documents and mappings (067:6).",
  "public.onboarding_drafts": "Owner-only guided-setup drafts and import progress (schema-release.js:145-146).",
  "public.onboarding_draft_imports": "Owner-only guided-setup drafts and import progress (schema-release.js:145-146).",
  "public.onboarding_draft_rows": "Owner-only guided-setup drafts and import progress (schema-release.js:145-146).",
  "public.user_profiles": "Per-person profile, not farm data (069:44).",
  "public.signup_alerts": "Server-only signup notification state (070:18).",
  "public.unit_standards_044": "CREATE TEMP TABLE ... ON COMMIT DROP at 044:9; exists only during that migration and is not a persistent table."
};

const ROOT = resolve(import.meta.dirname, '../..');

function stripComments(sql) {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    if (sql[i] === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") { j += 2; continue; }
        if (sql[j] === "'") { j++; break; }
        j++;
      }
      out += sql.slice(i, j);
      i = j;
    } else if (sql.startsWith('--', i)) {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
      out += ' ';
    } else if (sql.startsWith('/*', i)) {
      let depth = 1;
      let j = i + 2;
      while (j < sql.length && depth > 0) {
        if (sql.startsWith('/*', j)) { depth++; j += 2; }
        else if (sql.startsWith('*/', j)) { depth--; j += 2; }
        else j++;
      }
      if (depth > 0) throw new Error('Unterminated block comment');
      i = j;
      out += ' ';
    } else {
      out += sql[i++];
    }
  }
  return out;
}

const ID = '(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)';
const NAME = ID + '(?:\\s*\\.\\s*' + ID + ')?';

function ident(s) {
  const t = s.trim();
  return t.startsWith('"') ? t.slice(1, -1).split('""').join('"') : t.toLowerCase();
}

function qualified(s) {
  const parts = s.match(new RegExp(ID, 'g'));
  return parts.length === 1 ? 'public.' + ident(parts[0]) : ident(parts[0]) + '.' + ident(parts[1]);
}

function readMigrationFiles() {
  const dir = join(ROOT, 'supabase/migrations');
  return readdirSync(dir)
    .filter(name => name.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .map(name => ({ name, sql: readFileSync(join(dir, name), 'utf8') }));
}

function parseMigrationTables(files) {
  const tables = new Set();
  for (const file of files) {
    let sql;
    try { sql = stripComments(file.sql); }
    catch (error) { throw new Error(file.name + ': ' + error.message, { cause: error }); }

    const fail = (detail) => { throw new Error(file.name + ': ' + detail); };
    const events = [];

    const create = new RegExp('\\bCREATE\\s+(?:(?:OR\\s+REPLACE|UNLOGGED|GLOBAL|LOCAL|TEMP|TEMPORARY|FOREIGN)\\s+)*TABLE\\b', 'gi');
    const createBody = new RegExp('^\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(' + NAME + ')(?=[\\s(;]|$)', 'i');
    for (const m of sql.matchAll(create)) {
      const start = m.index + m[0].length;
      const rest = sql.slice(start, start + 300);
      const parsed = rest.match(createBody);
      if (!parsed || /^\s*\./.test(rest.slice(parsed[0].length)) || /^\s*['"]?\s*%/.test(rest)) {
        fail('Cannot parse table creation: ' + (m[0] + rest.split(';')[0].slice(0, 100)).replace(/\s+/g, ' '));
      }
      if (/%/.test(parsed[1])) fail('Dynamic table creation: ' + parsed[1]);
      const name = qualified(parsed[1]);
      events.push({ at: m.index, apply: () => tables.add(name) });
    }

    const drop = new RegExp('\\bDROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?', 'gi');
    for (const m of sql.matchAll(drop)) {
      const tail = sql.slice(m.index + m[0].length);
      const end = tail.search(/[;']/);
      let list = (end === -1 ? tail : tail.slice(0, end)).trim();
      list = list.replace(/\s*\b(?:CASCADE|RESTRICT)\s*$/i, '').trim();
      const names = list.split(',').map(s => {
        const t = s.trim();
        if (!new RegExp('^' + NAME + '$', 'i').test(t)) fail('Cannot parse DROP TABLE: ' + list);
        return qualified(t);
      });
      events.push({ at: m.index, apply: () => names.forEach(n => tables.delete(n)) });
    }

    const alter = new RegExp('\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(' + NAME + ')([^;]*)', 'gi');
    for (const m of sql.matchAll(alter)) {
      const from = qualified(m[1]);
      const rename = m[2].match(new RegExp('^\\s+RENAME\\s+TO\\s+(' + ID + ')', 'i'));
      const move = m[2].match(new RegExp('^\\s+SET\\s+SCHEMA\\s+(' + ID + ')', 'i'));
      if (!rename && !move) continue;
      const [schema, table] = from.split('.');
      const to = rename ? schema + '.' + ident(rename[1]) : ident(move[1]) + '.' + table;
      events.push({
        at: m.index,
        apply: () => {
          if (!tables.delete(from)) fail('Cannot rename or move unknown table ' + from);
          tables.add(to);
        },
      });
    }

    events.sort((a, b) => a.at - b.at).forEach(e => e.apply());
  }
  return [...tables].sort();
}

const sorted = values => [...values].sort();
const pub = values => values.map(v => 'public.' + v);
const union = (...lists) => [...new Set(lists.flat())];
const diff = (a, b) => sorted([...a].filter(v => !new Set(b).has(v)));
const intersection = (a, b) => sorted([...a].filter(v => new Set(b).has(v)));
const duplicates = values => sorted(values.filter((v, i) => values.indexOf(v) !== i));

function coverage({ migrations, exported, restored, exclusions }) {
  const X = Object.keys(exclusions);
  return {
    exportMissing: diff(migrations, union(pub(exported), X)),
    restoreMissing: diff(migrations, union(pub(restored), X)),
    exportUnknown: diff(pub(exported), migrations),
    restoreUnknown: diff(pub(restored), migrations),
    exportOverlap: intersection(pub(exported), X),
    restoreOverlap: intersection(pub(restored), X),
    staleExclusions: diff(X, migrations),
  };
}

function unclassifiedMessage(tables) {
  return tables.map(t => t + ': add it to both backup lists or to BACKUP_EXCLUSIONS with a reason.').join('\n');
}

function repositoryState() {
  return {
    migrations: parseMigrationTables(readMigrationFiles()),
    exported: Object.keys(BACKUP_TABLES),
    restored: [...BROWSER_FK_ORDER],
    exclusions: { ...BACKUP_EXCLUSIONS },
  };
}

describe('backup tables match the migration tables', () => {
  it('export and restore list the same tables without duplicates', () => {
    const E = Object.keys(BACKUP_TABLES);
    const R = [...BROWSER_FK_ORDER];
    const X = Object.keys(BACKUP_EXCLUSIONS);
    expect(sorted(E)).toEqual(sorted(R));
    expect(sorted(getBackupTableNames())).toEqual(sorted(E));
    expect(duplicates(E)).toEqual([]);
    expect(duplicates(R)).toEqual([]);
    expect(duplicates(FK_ORDER)).toEqual([]);
    expect(duplicates(X)).toEqual([]);
  });

  it('every migration table is exported and restored or explicitly excluded', () => {
    const c = coverage(repositoryState());
    expect(c.exportMissing, unclassifiedMessage(c.exportMissing)).toEqual([]);
    expect(c.restoreMissing, unclassifiedMessage(c.restoreMissing)).toEqual([]);
  });

  it('has no backup entries or exclusions for nonexistent tables, and no overlapping exclusions', () => {
    const s = repositoryState();
    const c = coverage(s);
    expect(c.exportUnknown).toEqual([]);
    expect(c.restoreUnknown).toEqual([]);
    expect(c.exportOverlap).toEqual([]);
    expect(c.restoreOverlap).toEqual([]);
    expect(c.staleExclusions).toEqual([]);
    for (const reason of Object.values(BACKUP_EXCLUSIONS)) {
      expect(typeof reason).toBe('string');
      expect(reason.trim().length).toBeGreaterThan(0);
    }
  });

  it('leaves only server assistant tables out of browser restore', () => {
    const s = repositoryState();
    expect(sorted(FK_ORDER.filter(t => !s.restored.includes(t)))).toEqual(sorted([...SERVER_ASSISTANT_TABLES]));
    expect(diff(pub(FK_ORDER), s.migrations)).toEqual([]);
  });

  it('parses creation, quoted names, schemas, comments, drops and renames in order', () => {
    const files = [
      {
        name: '001_first.sql',
        sql: [
          'create',
          'table if not exists',
          'public."one" (id uuid);',
          'CREATE TABLE private_schema.two (id uuid);',
          'CREATE GLOBAL TEMPORARY TABLE tmp_three (id uuid);',
          '-- CREATE TABLE commented_line (id uuid);',
          '/* CREATE TABLE commented_block (id uuid); */',
          'CREATE VIEW a_view AS SELECT 1;',
          'CREATE TABLE dropped (id uuid);',
          'CREATE TABLE old_name (id uuid);',
          'CREATE TABLE pair_a (id uuid);',
          'CREATE TABLE pair_b (id uuid);',
          'CREATE UNLOGGED TABLE moving (id uuid);',
        ].join('\n'),
      },
      {
        name: '002_second.sql',
        sql: [
          'DROP TABLE IF EXISTS dropped CASCADE;',
          'ALTER TABLE old_name RENAME TO new_name;',
          'ALTER TABLE moving SET SCHEMA private_schema;',
          'DROP TABLE IF EXISTS public.pair_a,',
          '  pair_b RESTRICT;',
        ].join('\n'),
      },
    ];
    expect(parseMigrationTables(files)).toEqual([
      'private_schema.moving', 'private_schema.two', 'public.new_name', 'public.one', 'public.tmp_three',
    ]);
  });

  it.each([
    "CREATE TABLE %I (id uuid);",
    "EXECUTE format('CREATE TABLE %I.%I (id uuid)', s, t);",
    "CREATE TABLE ' || table_name || ' (id uuid);",
    'CREATE TABLE ;',
  ])('fails with the migration filename for an unparseable creation: %s', sql => {
    expect(() => parseMigrationTables([{ name: '999_bad.sql', sql }])).toThrow(/999_bad\.sql/);
  });

  it('reports an unclassified table, a removed backup table, and an overlapping exclusion', () => {
    const s = repositoryState();
    const withNew = {
      ...s,
      migrations: parseMigrationTables([
        ...readMigrationFiles(),
        { name: '999_fixture.sql', sql: 'CREATE TABLE public.unclassified_fixture (id uuid);' },
      ]),
    };
    expect(coverage(withNew).exportMissing).toEqual(['public.unclassified_fixture']);
    expect(coverage(withNew).restoreMissing).toEqual(['public.unclassified_fixture']);
    expect(unclassifiedMessage(coverage(withNew).exportMissing)).toContain('public.unclassified_fixture');

    const included = s.exported.find(t => t !== 'operations');
    const removed = { ...s, exported: s.exported.filter(t => t !== included) };
    expect(coverage(removed).exportMissing).toEqual(['public.' + included]);

    const overlapping = { ...s, exclusions: { ...s.exclusions, ['public.' + included]: 'fixture overlap' } };
    expect(coverage(overlapping).exportOverlap).toEqual(['public.' + included]);
  });
});
