import { migrateUnitBackup } from './unit-backup.js';
import { excludeOnboardingTranscripts } from './onboarding-transcripts.js';
import { ASSISTANT_TABLES, SERVER_ASSISTANT_TABLES, HISTORICAL_FEEDBACK_FACTS, SUBMISSION_EXTENSION_COLUMNS } from '../features/assistant/schema.js';

/**
 * @file Backup migration chain registry — CP-55.
 * See V2_MIGRATION_PLAN.md §5.9.
 *
 * Each key is a `from_version` integer. The value is a function that receives
 * the backup JSON at that version and returns the backup JSON at the next version.
 * Applied in order during CP-56 import when backup.schema_version < current.
 *
 * Example (when migration 016 lands):
 *   15: (b) => { b.tables.new_table = []; b.schema_version = 16; return b; },
 */

export const BACKUP_MIGRATIONS = {
  // 014 → 015: schema_version column on operations (no backup shape change — column already in envelope)
  14: (b) => { b.schema_version = 15; return b; },
  // 015 → 016: invite_token on operation_members (CP-66). Not in backup (§5.4 excludes operation_members).
  15: (b) => { b.schema_version = 16; return b; },
  // 016 → 017: RLS policy fix (OI-0053). No backup shape change.
  16: (b) => { b.schema_version = 17; return b; },
  // 017 → 018: Granular RLS policies (OI-0054). No backup shape change.
  17: (b) => { b.schema_version = 18; return b; },
  // 018 → 019: Add operation_id to 4 child tables (OI-0055). Backfill from parent.
  18: (backup) => {
    const tables = {
      event_feed_check_items: { parentTable: 'event_feed_checks', fkCol: 'feed_check_id' },
      harvest_event_fields:   { parentTable: 'harvest_events',    fkCol: 'harvest_event_id' },
      survey_draft_entries:   { parentTable: 'surveys',           fkCol: 'survey_id' },
      todo_assignments:       { parentTable: 'todos',             fkCol: 'todo_id' },
    };
    for (const [table, { parentTable, fkCol }] of Object.entries(tables)) {
      const parentRows = backup.tables[parentTable] || [];
      const parentMap = Object.fromEntries(parentRows.map(r => [r.id, r.operation_id]));
      const rows = backup.tables[table] || [];
      for (const row of rows) {
        row.operation_id = parentMap[row[fkCol]] || backup.operation_id;
      }
    }
    backup.schema_version = 19;
    return backup;
  },
  // 019 → 020: Fix operation_members RLS recursion (OI-0058). No backup shape change.
  19: (b) => { b.schema_version = 20; return b; },
  // 020 → 021: Create event_observations table (OI-0063, SP-2). New table — old backups won't have it.
  20: (b) => { b.schema_version = 21; return b; },
  // 021 → 022: Add bale_ring_residue_count to event_observations + bale_ring_residue_diameter_ft to farm_settings (SP-9).
  21: (b) => { b.schema_version = 22; return b; },
  // 022 → 023: Add entry_type, destination_type, destination_event_id to event_feed_entries (SP-10 §8a).
  22: (b) => { b.schema_version = 23; return b; },
  // 023 → 024: OI-0090 / SP-11 Part 3 — groups.archived boolean → groups.archived_at timestamptz.
  23: (b) => {
    const rows = (b.tables && b.tables.groups) || b.groups || [];
    for (const g of rows) {
      if (g.archived === true) {
        g.archived_at = g.updated_at || b.exported_at || new Date().toISOString();
      } else {
        g.archived_at = null;
      }
      delete g.archived;
    }
    b.schema_version = 24;
    return b;
  },
  // 024 → 025: OI-0073 Part B — one-shot data cleanup (close orphan open event_group_windows).
  //            No backup shape change — data migration only.
  24: (b) => { b.schema_version = 25; return b; },
  // 025 → 026: OI-0099 Class B — animals.confirmed_bred boolean NOT NULL DEFAULT false.
  //            No-op: new column defaults to false, so backups from before this version
  //            (which have no confirmed_bred key on animals rows) resolve correctly when
  //            Supabase re-inserts them — the column default supplies the value.
  25: (b) => { b.schema_version = 26; return b; },
  // 026 → 027: OI-0111 — rename farm_settings.bale_ring_residue_diameter_ft →
  //            bale_ring_residue_diameter_cm and convert stored value (ft × 30.48).
  //            Part of the Settings UI unit-conversion sweep: the column was the
  //            single farm_settings holdout storing imperial natively; it now
  //            follows the metric-internal rule.
  26: (b) => {
    const rows = (b.tables && b.tables.farm_settings) || [];
    for (const fs of rows) {
      if (Object.prototype.hasOwnProperty.call(fs, 'bale_ring_residue_diameter_ft')) {
        const ft = fs.bale_ring_residue_diameter_ft;
        fs.bale_ring_residue_diameter_cm = ft != null
          ? Math.round(Number(ft) * 30.48 * 100) / 100
          : null;
        delete fs.bale_ring_residue_diameter_ft;
      }
    }
    b.schema_version = 27;
    return b;
  },
  // 027 → 028: OI-0117 — drop events.date_in and events.time_in. Event start
  //            datetime is now derived from the earliest child window
  //            (event_paddock_windows.date_opened / event_group_windows.date_joined).
  //            Backup import: if a v27 event's stored date_in disagrees with
  //            MIN(child opening), log the drift for OI-0115-era audit, then
  //            discard both columns — the target doesn't exist post-v28.
  27: (b) => {
    const events = (b.tables && b.tables.events) || [];
    const paddockWindows = (b.tables && b.tables.event_paddock_windows) || [];
    const groupWindows = (b.tables && b.tables.event_group_windows) || [];
    for (const evt of events) {
      const childDates = [];
      for (const pw of paddockWindows) if (pw.event_id === evt.id && pw.date_opened) childDates.push(pw.date_opened);
      for (const gw of groupWindows) if (gw.event_id === evt.id && gw.date_joined) childDates.push(gw.date_joined);
      const minChild = childDates.length ? childDates.slice().sort()[0] : null;
      if (minChild && evt.date_in && minChild !== evt.date_in) {
        // OI-0115 drift detected in this backup. Log so Tim can audit.
        // Logger imports in backup-migrations.js are discouraged to keep the
        // migration chain dependency-free; console.warn is fine here — the
        // v1→v2 migration file uses the same pattern.
        // eslint-disable-next-line no-console
        console.warn('[backup-migrations 27→28] OI-0115 drift in backup', {
          event_id: evt.id, stored_date_in: evt.date_in, min_child: minChild,
        });
      }
      delete evt.date_in;
      delete evt.time_in;
    }
    b.schema_version = 28;
    return b;
  },
  // 028 → 029: OI-0113 — drop event_observations table. Zero writers since
  //            OI-0112 (2026-04-18); zero readers since OI-0119 (2026-04-20).
  //            Older backups may carry the key with rows (e.g. the single
  //            pre-OI-0112 orphan observed on Tim's operation 2026-04-18).
  //            Discard the key — paddock_observations carries the equivalent
  //            data with source='event', type='open'/'close'.
  28: (b) => {
    if (b.tables) delete b.tables.event_observations;
    b.schema_version = 29;
    return b;
  },
  // 029 → 030: OI-0122 — backfill events.source_event_id for existing
  //            same-farm rotations. Backup shape unchanged — this is a
  //            data-only backfill on an already-specced column. Old backups
  //            that pre-date migration 030 retain whatever source_event_id
  //            their origin operation had at backup time; no transform
  //            needed on restore.
  29: (b) => { b.schema_version = 30; return b; },
  // 030 → 031: OI-0057 one-time animal_classes data patch (operation-scoped
  //            value reset against Tim's 'Down East Beef and Lamb'). Migration
  //            031 only UPDATEs existing rows; no schema or column-shape
  //            change. Older backups restore with whatever animal_classes
  //            values they carry — no transform needed.
  30: (b) => { b.schema_version = 31; return b; },
  // 031 → 032: OI-0133 — `groups.farm_id` dropped in migration 032. Group's
  //            current farm is derived at read time from the group's most
  //            recent open event_group_window → event.farm_id. Strip the
  //            column from groups rows in imports of older backups so
  //            v31-and-earlier exports still import cleanly under v32.
  31: (b) => {
    for (const g of (b.tables?.groups || [])) delete g.farm_id;
    b.schema_version = 32;
    return b;
  },
  // 032 → 033: OI-0138 — `operation_members.is_dev` column added (boolean,
  //            default false). Older backups don't carry the field; the column
  //            default applies on insert, so no transform is needed beyond the
  //            version stamp.
  32: (b) => { b.schema_version = 33; return b; },
  // 033 → 034: location perimeters (geojson, centroid, map_source) and todo
  //            map pins (point_lat, point_lng). Columns are nullable, so
  //            older backups restore without them.
  33: (b) => { b.schema_version = 34; return b; },
  // 034 → 035: OI-0102 — nullable event_paddock_windows.open_cohort_id.
  //            Older backups omit the column; the database default is null.
  34: (b) => { b.schema_version = 35; return b; },
  // 035 → 036: nullable batch_adjustments.adjustment_date. Older backups omit
  //            the column; the database default is null.
  35: (b) => { b.schema_version = 36; return b; },
  // 036 → 037: batch_location_balances, batch_moves, and nullable
  //            event_feed_entries.source_location_id. Older backups have no
  //            balance rows and no invented locations. The new column is omitted.
  36: (b) => {
    b.tables = b.tables || {};
    if (!b.tables.batch_location_balances) b.tables.batch_location_balances = [];
    if (!b.tables.batch_moves) b.tables.batch_moves = [];
    b.schema_version = 37;
    return b;
  },
  // 037 → 038: locations.type may be 'storage'. No new column. Older backups
  //            only contain confinement and land, which still pass the check.
  37: (b) => { b.schema_version = 38; return b; },
  // 038 → 039: animals.is_bulk (default false) and animals.bulk_head_count.
  //            Older backups are individuals: is_bulk false, head count null.
  38: (b) => {
    for (const a of (b.tables?.animals || [])) {
      if (a.is_bulk !== true) {
        a.is_bulk = false;
        a.bulk_head_count = null;
      } else if (a.bulk_head_count == null) {
        a.bulk_head_count = 0;
      }
    }
    b.schema_version = 39;
    return b;
  },
  // 039 → 040: additive host facts with explicit unknowns, preserving legacy history.
  39: (b) => {
    for (const table of ASSISTANT_TABLES) if (!SERVER_ASSISTANT_TABLES.has(table)) b.tables[table] ??= [];
    for (const row of b.tables.submissions || []) {
      for (const column of SUBMISSION_EXTENSION_COLUMNS) row[column] ??= null;
      for (const fieldName of HISTORICAL_FEEDBACK_FACTS) {
        if (b.tables.submission_field_states.some(state => state.submission_id === row.id && state.field_name === fieldName)) continue;
        b.tables.submission_field_states.push({
          id: crypto.randomUUID(), operation_id: row.operation_id, submission_id: row.id,
          field_name: fieldName, state: 'unknown', reason: null, source: 'host',
        });
      }
    }

    b.schema_version = 40;
    for (const op of b.tables.operations || []) op.schema_version = 40;
    return b;
  },

  // 040 → 041: empty-start discard RPC only (no backup table shape change)
  40: (b) => {
    b.schema_version = 41;
    for (const op of b.tables.operations || []) op.schema_version = 41;
    return b;
  },
  // Released 041 → 042: absent-only retained text; preserve supplied values.
  41: (b) => {
    for (const [table, field] of [['ai_bulls', 'epds'], ['animal_breeding_records', 'sire_name']]) {
      for (const row of b.tables[table] || []) if (!Object.hasOwn(row, field)) row[field] = null;
    }
    b.schema_version = 42;
    for (const op of b.tables.operations || []) op.schema_version = 42;
    return b;
  },
  // Additive pool shape only: no grouping, backfill or history rewriting.
  42: (b) => {
    for (const row of b.tables.event_feed_check_items || []) {
      for (const field of ['batch_id', 'feed_type_id', 'unit_snapshot', 'weight_per_unit_kg_snapshot', 'dm_pct_snapshot']) if (!Object.hasOwn(row, field)) row[field] = null;
    }
    for (const row of b.tables.event_feed_entries || []) {
      for (const field of ['batch_id', 'feed_type_id', 'unit_snapshot', 'weight_per_unit_kg_snapshot', 'dm_pct_snapshot', 'kind', 'transfer_id', 'return_batch_id', 'return_storage_location_id']) if (!Object.hasOwn(row, field)) row[field] = null;
    }
    b.schema_version = 43;
    for (const op of b.tables.operations || []) op.schema_version = 43;
    return b;
  },
  // 043 → 044: operation-owned custom units and exact legacy standard-ID mapping.
  // Released: exact legacy IDs map to fixed standards; other old rows become custom.
  43: (b) => {
    migrateUnitBackup(b);
    b.schema_version = 44;
    for (const op of b.tables.operations || []) op.schema_version = 44;
    return b;
  },
  // 044 → 045: new historical feeding and animal basis tables. Old backups have none.
  44: (b) => {
    b.tables.historical_feedings ??= [];
    b.tables.historical_animal_basis ??= [];
    b.schema_version = 45;
    for (const op of b.tables.operations || []) op.schema_version = 45;
    return b;
  },
  // 045 → 046: animals.confirmed_bred_date. Absent-only null; preserve supplied.
  45: (b) => {
    for (const row of b.tables.animals || []) {
      if (!Object.hasOwn(row, 'confirmed_bred_date')) row.confirmed_bred_date = null;
    }
    b.schema_version = 46;
    for (const op of b.tables.operations || []) op.schema_version = 46;
    return b;
  },
  // 046 → 047: farm_settings per-species preg-check thresholds. Absent-only defaults; preserve supplied.
  46: (b) => {
    for (const row of b.tables.farm_settings || []) {
      if (!Object.hasOwn(row, 'preg_check_min_days_since_exposure_cattle')) {
        row.preg_check_min_days_since_exposure_cattle = 35;
      }
      if (!Object.hasOwn(row, 'preg_check_min_days_post_calving_cattle')) {
        row.preg_check_min_days_post_calving_cattle = 45;
      }
      if (!Object.hasOwn(row, 'preg_check_min_days_since_exposure_sheep')) {
        row.preg_check_min_days_since_exposure_sheep = 25;
      }
      if (!Object.hasOwn(row, 'preg_check_min_days_post_calving_sheep')) {
        row.preg_check_min_days_post_calving_sheep = 30;
      }
      if (!Object.hasOwn(row, 'preg_check_min_days_since_exposure_goat')) {
        row.preg_check_min_days_since_exposure_goat = 25;
      }
      if (!Object.hasOwn(row, 'preg_check_min_days_post_calving_goat')) {
        row.preg_check_min_days_post_calving_goat = 30;
      }
    }
    b.schema_version = 47;
    for (const op of b.tables.operations || []) op.schema_version = 47;
    return b;
  },
  // 047 → 048: farm_settings return-to-cycle days. Absent-only defaults; preserve supplied.
  47: (b) => {
    for (const row of b.tables.farm_settings || []) {
      if (!Object.hasOwn(row, 'return_to_cycle_days_cattle')) {
        row.return_to_cycle_days_cattle = 45;
      }
      if (!Object.hasOwn(row, 'return_to_cycle_days_sheep')) {
        row.return_to_cycle_days_sheep = 25;
      }
      if (!Object.hasOwn(row, 'return_to_cycle_days_goat')) {
        row.return_to_cycle_days_goat = 25;
      }
    }
    b.schema_version = 48;
    for (const op of b.tables.operations || []) op.schema_version = 48;
    return b;
  },
  // 048 → 049: farm_settings season default month-days (#402). Absent-only
  // defaults Jan 1 – Dec 31 (the 049 column defaults); preserve supplied.
  48: (b) => {
    const defaults = { season_start_month: 1, season_start_day: 1, season_end_month: 12, season_end_day: 31 };
    for (const row of b.tables.farm_settings || []) {
      for (const [col, value] of Object.entries(defaults)) {
        if (!Object.hasOwn(row, col)) row[col] = value;
      }
    }
    b.schema_version = 49;
    for (const op of b.tables.operations || []) op.schema_version = 49;
    return b;
  },
  // 049 → 050: farm_settings include_archived_locations_in_metrics (OI-0251 Ap).
  // Absent-only default true (the 050 column default); preserve supplied.
  49: (b) => {
    for (const row of b.tables.farm_settings || []) {
      if (!Object.hasOwn(row, 'include_archived_locations_in_metrics')) {
        row.include_archived_locations_in_metrics = true;
      }
    }
    b.schema_version = 50;
    for (const op of b.tables.operations || []) op.schema_version = 50;
    return b;
  },
  // 050 → 051 (#449 dairy milk): both new tables empty; farm_settings dairy
  // defaults (auto / 1.0305073 / 1 / per_pickup) and groups.is_milking false.
  // Absent-only; supplied values are kept.
  50: (b) => {
    b.tables.milk_pickups ??= [];
    b.tables.calf_milk_feedings ??= [];
    const fsDefaults = { dairy_mode: 'auto', milk_kg_per_l: 1.0305073, milk_grazing_offset_days: 1, milk_totals_mode: 'per_pickup' };
    for (const row of b.tables.farm_settings || []) {
      for (const [col, value] of Object.entries(fsDefaults)) if (!Object.hasOwn(row, col)) row[col] = value;
    }
    for (const row of b.tables.groups || []) {
      if (!Object.hasOwn(row, 'is_milking')) row.is_milking = false;
    }
    b.schema_version = 51;
    for (const op of b.tables.operations || []) op.schema_version = 51;
    return b;
  },
  // 051 → 052 (#436 / OI-0281 stored-feed plan): both new tables empty.
  51: (b) => {
    b.tables.stored_feed_plans ??= [];
    b.tables.stored_feed_plan_rows ??= [];
    b.schema_version = 52;
    for (const op of b.tables.operations || []) op.schema_version = 52;
    return b;
  },
  // 052 → 053 and 053 → 054: no schema change here (055 is the next written
  // migration; Design left those two slots empty). Stamp only.
  52: (b) => {
    b.schema_version = 53;
    for (const op of b.tables.operations || []) op.schema_version = 53;
    return b;
  },
  53: (b) => {
    b.schema_version = 54;
    for (const op of b.tables.operations || []) op.schema_version = 54;
    return b;
  },
  // 054 → 055 (#516 Rc1): stored_feed_plan_rows.amount_source defaults to
  // 'herd' for older backups (absent-only; a supplied value is kept).
  // #377 slice 3 (same 055): batches.include_in_budget defaults to true
  // (absent-only); stored_feed_plan_locks is a new table, empty for an older backup.
  54: (b) => {
    b.tables.stored_feed_plan_locks ??= [];
    for (const row of b.tables.batches || []) {
      if (!Object.hasOwn(row, 'include_in_budget')) row.include_in_budget = true;
    }
    for (const row of b.tables.stored_feed_plan_rows || []) {
      if (!Object.hasOwn(row, 'amount_source')) row.amount_source = 'herd';
    }
    b.schema_version = 55;
    for (const op of b.tables.operations || []) op.schema_version = 55;
    return b;
  },
  // 055 → 056 (#536, released): operation_members policies, helpers and a trigger only.
  // No column or table change, and operation_members is not in backups. Stamp only.
  55: (b) => {
    b.schema_version = 56;
    for (const op of b.tables.operations || []) op.schema_version = 56;
    return b;
  },
  // 056 → 057 (#388, released): member-scoped INSERT RLS, anon write revoke, claim
  // RPC hardening and a leftover backup-table drop. No column or table the
  // client backs up. Stamp only.
  56: (b) => {
    b.schema_version = 57;
    for (const op of b.tables.operations || []) op.schema_version = 57;
    return b;
  },
  // 057 → 058: 058 reserved for #437; empty until it lands. Stamp only.
  57: (b) => {
    b.schema_version = 58;
    for (const op of b.tables.operations || []) op.schema_version = 58;
    return b;
  },
  // 058 → 059 (#487, released): 059 additive indexes, no data change. Stamp only.
  58: (b) => {
    /* 059 additive indexes, no data change */
    b.schema_version = 59;
    for (const op of b.tables.operations || []) op.schema_version = 59;
    return b;
  },
  // 059 → 060 (#437 / #552, released): bot role, connector and onboarding tables. None
  // of them is in BACKUP_TABLES. Stamp only.
  59: (b) => {
    /* 060 bot connector: no backup shape change */
    b.schema_version = 60;
    for (const op of b.tables.operations || []) op.schema_version = 60;
    return b;
  },
  // 060 → 061 (#437 PR B / §14 Q-T3, released): farm_settings.connector_share_member_names,
  // default false (absent-only; an explicit value in the backup is kept).
  // Applied 2026-12-04 8:12:17 PM ET, ledger 20261205011217 connector_share_member_names;
  // backup gtho-v2-prod-2026-12-04-pre-061.
  60: (b) => {
    for (const row of b.tables.farm_settings || []) {
      if (!Object.hasOwn(row, 'connector_share_member_names')) row.connector_share_member_names = false;
    }
    b.schema_version = 61;
    for (const op of b.tables.operations || []) op.schema_version = 61;
    return b;
  },
  // 061 → 062 (#600 slice 2, released): todos.assign_to_all defaults to
  // false (absent-only; a supplied value is kept).
  // Applied 2026-12-04 8:13:03 PM ET, ledger 20261205011303 todo_assign_to_all.
  61: (b) => {
    for (const row of b.tables.todos || []) {
      if (!Object.hasOwn(row, 'assign_to_all')) row.assign_to_all = false;
    }
    b.schema_version = 62;
    for (const op of b.tables.operations || []) op.schema_version = 62;
    return b;
  },
  // 062 → 063 (#612 Part 2, released): animal_lactation_periods, empty for an older backup.
  // Applied 2026-12-05 6:47 AM ET, ledger 20261205114611, stamp 63.
  62: (b) => {
    b.tables.animal_lactation_periods ??= [];
    b.schema_version = 63;
    for (const op of b.tables.operations || []) op.schema_version = 63;
    return b;
  },
  // 063 → 064 (#437 PR C1, released): write-tool RPCs, access levels and the member
  // link. None of the connector tables is in BACKUP_TABLES. Stamp only.
  // Applied 2026-12-05 6:57 AM ET, ledger 20261205115703, stamp 64.
  63: (b) => {
    /* 064 connector writes: no backup shape change */
    b.schema_version = 64;
    for (const op of b.tables.operations || []) op.schema_version = 64;
    return b;
  },
  // 064 → 065 (#437 PR D Phase 1a, released; applied 2026-12-07 10:24:10 AM ET, ledger
  // 20261207152410, stamp 65). Brief §13 ruling 3: onboarding transcripts are not
  // part of a backup, so this step adds no session_id (the column defaults to null on insert and
  // a restore never writes it). It only drops any onboarding transcript a file might carry, then
  // stamps 65. The other 065 objects are connector RPCs, CHECKs and policies, none in BACKUP_TABLES.
  64: (b) => {
    excludeOnboardingTranscripts(b.tables);
    b.schema_version = 65;
    for (const op of b.tables.operations || []) op.schema_version = 65;
    return b;
  },
  // 065 → 066 (#437 P6f, released; applied 2026-12-08 6:34:31 PM ET, ledger
  // 20261208233431, stamp 66): no-op for backups. operation_setup, operation_setup_items and
  // operation_setup_cutover are server state, not in BACKUP_TABLES; the stamp moves to 66.
  65: (b) => {
    b.schema_version = 66;
    for (const op of b.tables?.operations || []) op.schema_version = 66;
    return b;
  },
  // 066 → 067 (#437 PR D Phase 2 D3a, released; applied 2026-12-13 9:09:47 AM ET, version
  // 20261213140947, stamp 67): no-op for backups.
  // onboarding_files, onboarding_file_mappings and the bucket are server state, not in BACKUP_TABLES,
  // and are excluded from export, restore and the demo clone; operation_setup is not backed up either.
  66: (b) => {
    b.schema_version = 67;
    for (const op of b.tables?.operations || []) op.schema_version = 67;
    return b;
  },
  // 067 → 068 (#437 PR D Phase 2 D3-M1, released; applied 2026-12-14 9:17:45 AM ET, ledger
  // 20261214141745, stamp 68): no-op for backups.
  // onboarding_drafts, onboarding_draft_imports and onboarding_draft_rows are server state, not in
  // BACKUP_TABLES, and are excluded from export, restore and the demo clone (onboarding_files too).
  67: (b) => {
    b.schema_version = 68;
    for (const op of b.tables?.operations || []) op.schema_version = 68;
    return b;
  },
  // 068 → 069 (signup hardening, released; applied 2026-12-14 11:22:27 AM ET, ledger 20261214162227, stamp 69,
  // Tim card t2421s9603): no-op for backups. user_profiles is per
  // person, not farm data: not in BACKUP_TABLES, excluded from export, restore and the demo clone.
  68: (b) => {
    b.schema_version = 69;
    for (const op of b.tables?.operations || []) op.schema_version = 69;
    return b;
  },
  // 069 → 070 (signup alert, released by the release PR; merge only after the verified apply of 070 on v2 prod,
  // Tim's go-live card): no-op for backups. signup_alerts is server only, not farm data: not in
  // BACKUP_TABLES, excluded from export, restore and the demo clone.
  69: (b) => {
    b.schema_version = 70;
    for (const op of b.tables?.operations || []) op.schema_version = 70;
    return b;
  },
  // 070 → 071 (guided-setup 60-day window, released; applied 2026-12-21 7:07:29 AM ET, ledger
  // 20261221120729 guided_setup_60_days, all 3 operations at stamp 71; Tim card t2561s10085):
  // no-op for backups. The change is a CHECK on onboarding_sessions, which is not in BACKUP_TABLES.
  // Existing sessions keep their expires_at. The stamp moves to 71.
  70: (b) => {
    b.schema_version = 71;
    for (const op of b.tables?.operations || []) op.schema_version = 71;
    return b;
  },
  // 071 → 072 (Farm Assistant location-to-location batch transfers, released; applied 2026-12-21
  // 1:46:29 PM ET, ledger 20261221184629 connector_batch_transfer, all 3 operations at stamp 72;
  // Tim card t2580s10155, backup gtho-v2-prod-2026-12-21-pre-072 verified first: PGlite restore
  // 104/104 tables, 18,288 rows, 0 mismatches): no-op for backups. The change is one function.
  // No table or column is added, so nothing here is in BACKUP_TABLES. The stamp moves to 72.
  71: (b) => {
    b.schema_version = 72;
    for (const op of b.tables?.operations || []) op.schema_version = 72;
    return b;
  },
  // 72 → 073 (Farm Assistant stored-feed atomics, released; applied 2026-12-23 8:57:28 AM ET,
  // ledger 20261223135728 connector_batch_atomics, all 3 operations at stamp 73; Tim card
  // t2599s10239, backup gtho-v2-prod-2026-12-23-pre-073 verified first: parity 104 tables,
  // 18,404 rows, 0 diffs): no-op for backups. The change is two functions. No table or column
  // is added, so nothing here is in BACKUP_TABLES. The stamp moves to 73.
  72: (b) => {
    b.schema_version = 73;
    for (const op of b.tables?.operations || []) op.schema_version = 73;
    return b;
  },
  // 073 → 074 (invite landing preview, released; applied 2026-12-23 10:37:01 AM ET,
  // ledger 20261223153701 invite_landing_rpc, all 3 operations at stamp 74; Tim card
  // t2601s10255, backup gtho-v2-prod-2026-12-23-pre-074 verified first: parity 104 tables,
  // 18,404 rows, 0 diffs): no-op for backups. The change is two functions. No table or column
  // is added, so nothing here is in BACKUP_TABLES. The stamp moves to 74.
  73: (b) => {
    b.schema_version = 74;
    for (const op of b.tables?.operations || []) op.schema_version = 74;
    return b;
  },
  // 074 → 075 (supplier names on stored-feed batches, released; Tim card t2679s10590
  // approved the apply and go-live, Dec 25, 2026, 6:13 AM ET; backup
  // gtho-v2-prod-2026-12-24-pre-075 verified first: 104 tables, 19,510 rows, 0 count diffs,
  // 0 content diffs): batches.supplier = null only when absent (an existing supplier is kept).
  // The stamp moves to 75.
  74: (b) => {
    for (const row of b.tables.batches || []) {
      if (!Object.hasOwn(row, 'supplier')) row.supplier = null;
    }
    b.schema_version = 75;
    for (const op of b.tables?.operations || []) op.schema_version = 75;
    return b;
  },
  // 075 → 076 (certification standards capture, released; applied on prod Dec 26, 2026,
  // 3:47:01 PM ET, ledger 20261226204701 certification_standards_capture, all operations
  // at schema 76). Absent-only defaults. Existing values are kept. The stamp moves to 76.
  75: (b) => {
    const fill = (row, key, value) => {
      if (row && !Object.hasOwn(row, key)) row[key] = value;
    };
    const fillNulls = (row, keys) => {
      for (const key of keys) fill(row, key, null);
    };
    for (const row of b.tables?.operations || []) {
      fill(row, 'certification_standards', []);
      row.schema_version = 76;
    }
    for (const row of b.tables?.batches || []) {
      fillNulls(row, [
        'forage_crop_stage', 'grain_free_attested', 'organic_certified',
        'organic_certificate_ref', 'supplier_attestation_ref',
      ]);
    }
    for (const row of b.tables?.animals || []) {
      fillNulls(row, [
        'origin_type', 'born_raised_usa', 'source_farm', 'source_program_status',
        'acquired_date', 'aga_affidavit_received', 'aga_affidavit_ref',
        'exit_type', 'exit_destination', 'disqualified_at', 'disqualification_reason',
        'certifier_notified_at', 'archived_at',
      ]);
      fill(row, 'disqualified_standards', []);
    }
    for (const row of b.tables?.animal_treatments || []) {
      fillNulls(row, ['treatment_class', 'receipt_ref', 'archived_at']);
    }
    for (const row of b.tables?.event_paddock_windows || []) {
      fillNulls(row, ['confinement_reason', 'confinement_note']);
    }
    b.schema_version = 76;
    return b;
  },
  // 076 → 077 (certification seasons, supplement log, attachments; released; applied on prod
  // Dec 27, 2026, ledger 20261227071034 certification_seasons_supplements_attachments).
  // Older backups get the three new tables empty. File bytes live in storage, not in the JSON
  // backup. Stamp moves to 77.
  76: (b) => {
    b.tables ??= {};
    b.tables.grazing_seasons ??= [];
    b.tables.supplement_logs ??= [];
    b.tables.certification_attachments ??= [];
    b.schema_version = 77;
    for (const op of b.tables.operations || []) op.schema_version = 77;
    return b;
  },
  // 077 → 078 (farm_settings unweaned ADG defaults; released; applied on prod Dec 27, 2026,
  // ledger 20261227071041 farm_settings_unweaned_adg). Absent-only nulls. Existing values kept.
  77: (b) => {
    for (const row of b.tables?.farm_settings || []) {
      for (const key of ['unweaned_adg_calf_kg_day', 'unweaned_adg_lamb_kg_day', 'unweaned_adg_kid_kg_day']) {
        if (!Object.hasOwn(row, key)) row[key] = null;
      }
    }
    b.schema_version = 78;
    for (const op of b.tables?.operations || []) op.schema_version = 78;
    return b;
  },
  // 078 → 079 (weight refresh runs; released; applied on prod Dec 27, 2026,
  // ledger 20261227182726 weight_refresh_runs). Older backups get an empty table.
  // Stamp moves to 79.
  78: (b) => {
    b.tables ??= {};
    b.tables.weight_refresh_runs ??= [];
    b.schema_version = 79;
    for (const op of b.tables.operations || []) op.schema_version = 79;
    return b;
  },
  // 079 → 080 (connector gaps copied into farm Feedback; released).
  // No new table. Stamp moves to 80.
  79: (b) => {
    b.schema_version = 80;
    for (const op of b.tables?.operations || []) op.schema_version = 80;
    return b;
  },
  // 080 → 081 (paddock_observations.trample_pct; held, file only, not applied).
  // Absent-only null; existing values kept. Stamp moves to 81. Not used until 081 is released.
  80: (b) => {
    for (const row of b.tables?.paddock_observations || []) {
      if (!Object.hasOwn(row, 'trample_pct')) row.trample_pct = null;
    }
    b.schema_version = 81;
    for (const op of b.tables?.operations || []) op.schema_version = 81;
    return b;
  },
};
