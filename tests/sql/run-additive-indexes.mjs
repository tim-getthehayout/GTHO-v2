// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// PGLITE_MODULE points at a scratch-installed @electric-sql/pglite@0.5.15.
// Catalog tests for migration 059 (#487): 127 additive indexes, idempotent
// re-apply, additive-only catalog, and section 7 rollback.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');

const migration059 = readFileSync(new URL('../../supabase/migrations/059_additive_indexes.sql', import.meta.url), 'utf8');
const rollback059 = readFileSync(new URL('./059-additive-indexes-rollback.sql', import.meta.url), 'utf8');
const fixtureSql = readFileSync(new URL('./059-additive-indexes-fixture.sql', import.meta.url), 'utf8');

const INDEXES = [...migration059.matchAll(/CREATE INDEX IF NOT EXISTS (\w+) ON public\.(\w+) \((\w+)\);/g)]
  .map((m) => ({ name: m[1], table: m[2], column: m[3] }));
assert.equal(INDEXES.length, 127, 'migration must contain exactly 127 CREATE INDEX IF NOT EXISTS statements');
assert.equal(/CREATE\s+INDEX\s+CONCURRENTLY/i.test(migration059), false, '059 must not use CREATE INDEX CONCURRENTLY');

const OP = '00000000-0000-4000-8000-000000000001';
let passed = 0;

async function check(name, work) {
  const db = await fixture();
  try {
    await work(db);
    passed += 1;
    console.log(`PASS ${name}`);
  } finally {
    await db.close();
  }
}

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    ${fixtureSql}
    INSERT INTO public.operations(id, schema_version) VALUES ('${OP}', 57);
    INSERT INTO public.app_logs(id, operation_id) VALUES ('00000000-0000-4000-8000-000000000010', '${OP}');
    CREATE INDEX idx_fixture_preexisting ON public.operations (schema_version);
    ALTER TABLE public.farms ENABLE ROW LEVEL SECURITY;
    CREATE POLICY farms_select ON public.farms FOR SELECT TO authenticated USING (true);
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated;
  `);
  return db;
}

function sortRows(rows) {
  return [...rows].map((row) => Object.fromEntries(Object.entries(row).sort(([a], [b]) => a.localeCompare(b))))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

async function catalog(db) {
  const indexes = (await db.query(`
    SELECT n.nspname AS schema, c.relname AS name, i.indisvalid, i.indisunique,
           t.relname AS tbl, a.attname AS first_col
    FROM pg_class c
    JOIN pg_index i ON i.indexrelid = c.oid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_class t ON t.oid = i.indrelid
    LEFT JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = i.indkey[0]
    WHERE n.nspname IN ('public', 'auth') AND c.relkind = 'i'
    ORDER BY 1, 2
  `)).rows;
  const policies = (await db.query(`
    SELECT schemaname, tablename, policyname, cmd, roles::text, qual, with_check
    FROM pg_policies
    ORDER BY 1, 2, 3
  `)).rows;
  const grants = (await db.query(`
    SELECT n.nspname AS schema, c.relname AS name, c.relacl::text AS acl
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'S', 'v')
    ORDER BY 1, 2
  `)).rows;
  const columns = (await db.query(`
    SELECT table_schema, table_name, column_name, data_type, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema IN ('public', 'auth')
    ORDER BY 1, 2, 3
  `)).rows;
  const tables = (await db.query(`
    SELECT c.relname AS name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
    ORDER BY 1
  `)).rows;
  const counts = [];
  for (const row of tables) {
    const n = (await db.query(`SELECT count(*)::int AS n FROM public.${row.name}`)).rows[0].n;
    counts.push({ schema: 'public', name: row.name, n });
  }
  const stamp = (await db.query('SELECT DISTINCT schema_version::int AS v FROM public.operations ORDER BY 1')).rows;
  return {
    indexes: sortRows(indexes),
    policies: sortRows(policies),
    grants: sortRows(grants),
    columns: sortRows(columns),
    counts: sortRows(counts),
    stamp,
  };
}

function indexNames(snap) {
  return snap.indexes.map((row) => row.name).sort();
}

await check('6.1 catalog: 127 named indexes exist, are valid, and lead with the listed column', async (db) => {
  await db.exec(migration059);
  const rows = (await db.query(`
    SELECT c.relname AS name, i.indisvalid, t.relname AS tbl, a.attname AS first_col
    FROM pg_class c
    JOIN pg_index i ON i.indexrelid = c.oid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_class t ON t.oid = i.indrelid
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = i.indkey[0]
    WHERE n.nspname = 'public' AND i.indisvalid
      AND c.relname = ANY (${"ARRAY['" + INDEXES.map((idx) => idx.name).join("', '") + "']"})
    ORDER BY 1
  `)).rows;
  assert.equal(rows.length, 127);
  const byName = new Map(rows.map((row) => [row.name, row]));
  for (const idx of INDEXES) {
    const row = byName.get(idx.name);
    assert.ok(row, `missing ${idx.name}`);
    assert.equal(row.indisvalid, true, idx.name);
    assert.equal(row.tbl, idx.table, idx.name);
    assert.equal(row.first_col, idx.column, `${idx.name} should lead with ${idx.column}`);
  }
  assert.equal((await db.query('SELECT DISTINCT schema_version::int AS v FROM public.operations')).rows[0].v, 59);
});

await check('6.1 (b) every public operation_id table except app_logs has a leading operation_id index', async (db) => {
  await db.exec(migration059);
  const rows = (await db.query(`
    SELECT c.relname,
           EXISTS (SELECT 1 FROM pg_index i
                   WHERE i.indrelid = c.oid AND i.indisvalid
                     AND i.indkey[0] = a.attnum) AS has_leading
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'operation_id' AND NOT a.attisdropped
    WHERE n.nspname = 'public' AND c.relkind = 'r'
    ORDER BY 1
  `)).rows;
  const uncovered = rows.filter((row) => row.relname !== 'app_logs' && !row.has_leading).map((row) => row.relname);
  assert.deepEqual(uncovered, []);
  const logs = rows.find((row) => row.relname === 'app_logs');
  assert.ok(logs, 'app_logs must exist with operation_id');
  assert.equal(logs.has_leading, false, 'Ix4: app_logs must not gain an operation_id index');
});

await check('6.1 (c) every FK column has a leading index (section 8.2 returns zero rows)', async (db) => {
  await db.exec(migration059);
  const rows = (await db.query(`
    SELECT c.conrelid::regclass AS tbl, a.attname AS first_col
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
      AND NOT EXISTS (SELECT 1 FROM pg_index i
                      WHERE i.indrelid = c.conrelid AND i.indisvalid
                        AND i.indkey[0] = c.conkey[1])
    ORDER BY 1, 2
  `)).rows;
  assert.deepEqual(rows, []);
});

await check('6.2 re-applying 059 is a no-op and leaves the catalog unchanged', async (db) => {
  await db.exec(migration059);
  const afterFirst = await catalog(db);
  await db.exec(migration059);
  const afterSecond = await catalog(db);
  assert.deepEqual(afterSecond, afterFirst);
  assert.equal(afterSecond.stamp[0].v, 59);
});

await check('6.3 additive only: policies, grants, columns and row counts are unchanged', async (db) => {
  const before = await catalog(db);
  await db.exec(migration059);
  const after = await catalog(db);
  assert.deepEqual(after.policies, before.policies);
  assert.deepEqual(after.grants, before.grants);
  assert.deepEqual(after.columns, before.columns);
  assert.deepEqual(after.counts, before.counts);
  assert.deepEqual(before.stamp, [{ v: 57 }]);
  assert.deepEqual(after.stamp, [{ v: 59 }]);
  const added = indexNames(after).filter((name) => !indexNames(before).includes(name));
  assert.deepEqual(added, INDEXES.map((idx) => idx.name).sort());
  assert.equal(added.length, 127);
  assert.ok(indexNames(after).includes('idx_fixture_preexisting'));
});

await check('6.4 rollback restores the pre-apply index set and stamp 57', async (db) => {
  const before = await catalog(db);
  await db.exec(migration059);
  await db.exec(rollback059);
  const after = await catalog(db);
  assert.deepEqual(indexNames(after), indexNames(before));
  assert.deepEqual(after.indexes, before.indexes);
  assert.deepEqual(after.policies, before.policies);
  assert.deepEqual(after.grants, before.grants);
  assert.deepEqual(after.columns, before.columns);
  assert.deepEqual(after.counts, before.counts);
  assert.deepEqual(after.stamp, [{ v: 57 }]);
});

console.log(`OK ${passed} checks`);
