# GTHO v2 — Migration Plan

**Status:** APPROVED
**Source:** Prior ARCHITECTURE.md §14, §18, §19, §20
**Purpose:** Define how v1 data moves to v2, the rollout phases, and the cutover plan.

---

## 1. Migration Pipeline

### 1.1 Overview

```
v1 Supabase → Export JSON → Transform → Validate → Import → v2 Supabase
```

This is a one-time migration for Tim's data. There is one user, one operation.

### 1.2 Transform Steps

| Step | What | Details |
|------|------|---------|
| ID Remap | All IDs → fresh UUIDs | Maintain FK relationships. Map table: {old_id: new_uuid} per table. |
| Name Normalize | Field names → canonical glossary | v1 field aliases → v2 canonical names (see V2_APP_ARCHITECTURE.md §8) |
| Unit Convert | Imperial → metric | weight_lbs → weight_kg, area_acres → area_hectares, height_inches → height_cm |
| Schema Map | v1 table shapes → v2 table shapes | pastures → locations (add type/land_use), events (drop pastureId/animalCount), etc. |
| Table Split | Mega-tables → normalized | animal_health_events → animal_bcs_scores + animal_treatments + animal_breeding_records + animal_heat_records + animal_calving_records (5-way split per A34) |
| JSONB Extract | JSONB blobs → proper tables | operation_settings.data → operations columns, survey.draft_ratings → survey_draft_entries, residual_checks.type_checks → event_feed_check_items |

### 1.3 Validation

After transform, before import:
- FK resolution: every FK points to a record that exists
- Required fields: no NULLs in NOT NULL columns
- Type checks: UUIDs are valid, dates parse, numbers are numeric
- Orphan detection: child records without parents flagged
- Duplicate detection: no duplicate PKs

### 1.4 Audit Report

After migration, generate:
- Record counts per table (v1 vs v2)
- ID remap statistics
- Validation failures (with row-level detail)
- Orphaned records
- Skipped records (and why)
- **Unparseable doses** (CSV download) — animal tag, date, raw dose text, treatment type. Auto-downloads alongside the import results. Tim reviews and manually fixes in v2 if needed.
- **NPK parity check** — for every migrated event with v1 `event_npk_deposits` data, compare v2 NPK-1 calc output against v1 stored values. Flag deltas > 1% with per-event detail. See §2.23.

### 1.5 v1 Export Shape

v1's `exportDataJSON()` serializes the entire `S` state object via `JSON.stringify(S, null, 2)`. The backup is a flat JSON object with the keys below. This is the authoritative input shape for CP-57 transforms.

**Source:** v1 `ensureDataArrays()` + ARCHITECTURE.md Data Model section. Pinned to v1 codebase as of 2026-04-14.

**Arrays (26):**

| v1 Key | Description | §2 Transform |
|--------|-------------|--------------|
| `pastures` | All locations. `locationType`: `"pasture"` or `"confinement"` | §2.1 |
| `events` | Grazing events. Nested: `feedEntries[]`, `groups[]`, `feedResidualChecks[]`, `npkLedger[]`, `subMoves[]`, `forageCoverIn`, `forageCoverOut` | §2.2, §2.3, §2.4, §2.5, §2.6 |
| `feedTypes` | Feed type templates (unit, DM%, category, NPK%, forageTypeId, cuttingNum, harvestActive, defaultWeightLbs) | §2.24 |
| `batches` | Feed batches (typeId links to feedType) | §2.16 |
| `manureBatches` | Manure batches from confinement events | §2.19 |
| `inputProducts` | Commercial amendment products | §2.24 |
| `inputApplications` | Amendment application records | §2.20 |
| `animalClasses` | Species/class definitions (weight, DMI%) | §2.14 |
| `animalGroups` | Named herd compositions (id, name, color, animalIds[], classes[], archived) | §2.13 |
| `animals` | Individual animal records | §2.15 |
| `users` | Farm users (legacy shim — retained for todo assignment) | §2.24 (operation_members) |
| `todos` | Farm task records | §2.21 |
| `feedback` | Submissions (Supabase table: `submissions`) | §2.24 |
| `surveys` | Pasture survey ratings | §2.11 |
| `treatmentTypes` | Treatment type templates (id, name, category, archived) | §2.24 |
| `aiBulls` | AI sire records | §2.24 |
| `paddockObservations` | Unified paddock condition log | §2.12 |
| `animalWeightRecords` | Weight time series (id, animalId, recordedAt, weightLbs, note, source) | §2.9 |
| `animalGroupMemberships` | Group membership ledger (id, animalId, groupId, dateJoined, dateLeft) | §2.24 |
| `inputApplicationLocations` | Amendment location ledger (id, applicationId, pastureId, acres, NPK lbs) | §2.20 |
| `manureBatchTransactions` | Manure batch transaction ledger | §2.19 |
| `farms` | Farm grouping for all land | §2.8 (merge into v2 farms) |
| `soilTests` | Soil test records per field | §2.22 |
| `forageTypes` | Forage nutritional reference library (id, name, dmPct, NPK per tonne DM, isSeeded) | §2.10 |
| `harvestEvents` | Harvest events with nested `fields[]` | §2.18 |
| `batchNutritionalProfiles` | Per-batch NPK data (empty — Tim has no feed test data) | §2.24 (straight remap) |

**Objects/Scalars:**

| v1 Key | Description | §2 Transform |
|--------|-------------|--------------|
| `herd` | Legacy herd summary {name, type, count, weight, dmi} | §2.8 (herd.name → operations.name). Rest dropped — superseded by animalGroups. |
| `settings` | All settings — see sub-fields below | §2.8 (split across operations, farms, farm_settings, user_preferences) |
| `errorLog` | Client-side error log (capped 200) | Dropped. Diagnostic noise. |
| `setupUpdatedAt` | ISO timestamp for Drive merge | Dropped. v2 uses per-record updated_at. |
| `testerName` | Farmer name for feedback attribution | Dropped. v2 uses auth identity. |
| `version` | Legacy field (always `'v1.2'`) | Dropped. |
| `_herdMigrated` | Migration flag | Dropped. |
| `_groupsMigrated` | Migration flag | Dropped. |
| `_paddocksMigrated` | Migration flag | Dropped. |

**`settings` sub-fields (relevant to migration):**

| v1 Sub-field | Default | §2 Target |
|-------------|---------|-----------|
| `nPrice` / `pPrice` / `kPrice` | 0.55 / 0.65 / 0.42 | §2.8 farm_settings (convert $/lb → $/kg) + §2.25 npk_price_history |
| `nExc` / `pExc` / `kExc` | 0.32 / 0.09 / 0.30 | §2.8 → animal_classes excretion rates (if populated) |
| `manureVolumeRate` | 65 gal/AU/day | §2.8 farm_settings.default_manure_rate_kg_per_day |
| `manureLoadLbs` | 8000 | Dropped. v2 uses spreaders table (§2.24). |
| `manureVolumeUnit` | `'loads'` | Dropped. Display pref only. |
| `homeStats` | Array of stat keys | §2.24 user_preferences |
| `homeStatPeriod` | `'7d'` | §2.24 user_preferences |
| `homeViewMode` | `'groups'` | §2.24 user_preferences |
| `auWeight` | 1000 lbs | §2.8 farm_settings.default_au_weight_kg (× 0.453592) |
| `recoveryRequired` | false | §2.8 farm_settings |
| `recoveryMinDays` / `recoveryMaxDays` | 30 / 60 | §2.8 farm_settings |
| `thresholds` | {} | §2.8 farm_settings (threshold_* fields) |
| `feedDayGoal` | 90 | §2.8 farm_settings |
| `weanTargets` | {cattle:205, sheep:60, goat:60} | §2.14 animal_classes.weaning_age_days |
| `residualGrazeHeight` | (from operations row) | §2.8 farm_settings.default_residual_height_cm (× 2.54) |
| `forageUtilizationPct` | (from operations row) | §2.8 farm_settings.default_utilization_pct |
| `dmPerAUD` | (from operations row) | Dropped. v2 derives from per-class DMI (A39). |

### 1.6 CP-57 Architecture — Reuse of CP-56 Import Pipeline

CP-57's job is: read v1 JSON → apply 24 transforms → produce a v2-shaped backup envelope (same format as CP-55 §5.2) → feed that envelope into the CP-56 import pipeline (§5.7).

**Why reuse:** CP-56 already handles FK-ordering (§5.3a), wholesale replace, parity check, progress UI, and error handling. Building a parallel write path would duplicate all of that.

**CP-56 steps that CP-57 skips:**
- **Auto-backup (§5.7 step 4):** On first migration the v2 operation is empty — there is nothing to back up. CP-57 skips the auto-backup step when the target operation has no existing data. (On subsequent re-runs where data already exists, the auto-backup runs normally.)

**Synthesized envelope:**
- `format`: `"gtho-v2-backup"`
- `format_version`: current (currently `1`)
- `schema_version`: current build's schema version (read dynamically per §5.11)
- `exported_at`: migration timestamp
- `exported_by`: Tim's auth identity
- `operation_id`: the new v2 operation UUID
- `build_stamp`: current build
- `counts`: computed from transformed data
- `tables`: all transformed v2 tables

### 1.7 CP-57 Tool UX

The v1 migration tool lives in **Settings → Import**, alongside the existing CP-56 "Import backup" option. Two entry points in the same section:
- "Import backup" — restores a v2 backup (CP-56)
- "Import from v1" — reads a v1 JSON export, transforms, and imports (CP-57 → CP-56)

**Input:** File upload. Tim exports from v1 via `exportDataJSON()`, picks the file in v2.

**Re-run:** Allowed. Since CP-56 does a wholesale replace, re-running replaces whatever's there. Useful if the first attempt fails or Tim wants to re-run with updated v1 data.

**Post-cutover cleanup:** Remove the "Import from v1" option after Tim is live on v2 and migration is verified (OI-0036).

---

## 2. Key Transform Decisions

### 2.1 pastures → locations

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id (bigint or text) | id (uuid) | Remap |
| location_type ('paddock'/'drylot'/'barn') | type + land_use | 'drylot' or 'barn' → type='confinement'. 'paddock' → type='land', land_use='pasture' |
| acres | area_hectares | × 0.404686 |
| residual_graze_height (inches) | — | Dropped. Belongs on forage_type. |
| forage_type_id (text) | forage_type_id (uuid) | Remap |

### 2.2 events

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id (bigint) | id (uuid) | Remap |
| pasture_id | — | Dropped. Becomes event_paddock_window. |
| animal_count | — | Dropped. Becomes event_group_window.head_count. |
| avg_weight | — | Dropped. Becomes event_group_window.avg_weight_kg (convert lbs→kg). |
| status | — | Dropped. Derived from date_out. |
| no_pasture | — | Dropped. Inferred from location type, or set on paddock window. |
| — | source_event_id | NULL for all migrated events. New in v2 (GH-5, migration 014) — links cross-farm moves. v1 has no equivalent; all migrated events are origin events. |

### 2.3 event_sub_moves → event_paddock_windows

v1 sub-moves become additional paddock windows on the parent event. The "anchor paddock" becomes the first paddock window (same date_opened as event date_in).

**Strip grazing columns (A45 — new in v2):** All migrated paddock windows default to full-paddock — `is_strip_graze = false`, `strip_group_id = NULL`, `area_pct = 100`. v1 has no strip graze concept. These match the column defaults in migration 005 (`is_strip_graze DEFAULT false`, `area_pct DEFAULT 100`), but the migration tool sets them explicitly for clarity. Strip grazing is a v2-only workflow; users who want it on previously-migrated events would need to close and re-create.

### 2.4 event_group_memberships → event_group_windows

v1 group memberships become group windows. head_snapshot → head_count, weight_snapshot → avg_weight_kg (convert to metric).

### 2.5 event_feed_deliveries → event_feed_entries

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| sub_move_id | location_id | If sub_move_id set: look up sub-move's pasture_id → remap to location UUID. If null: delivery was to anchor paddock — resolve via event's first paddock window (earliest date_opened) → use that location_id. v1 ties feed to event_id, not to a paddock directly. |
| qty (can be negative for transfers) | quantity (always positive) | Take absolute value. If negative, create entry on destination event with source_event_id. |
| transfer_pair_id | source_event_id | Find paired entry, link to its event_id. |

### 2.6 event_feed_residual_checks → event_feed_checks + event_feed_check_items

Split JSONB type_checks into normalized rows:
- Parent: id, event_id, date, is_close_reading, notes
- Children: one row per entry in type_checks array → feed_check_id, batch_id, location_id, remaining_quantity

### 2.7 animal_health_events → 5 tables + weight records

Split by type field:

| v1 type | v1 subtype | v2 Table | Key Transforms |
|---------|-----------|----------|----------------|
| 'bcs' | — | animal_bcs_scores | score → score (keep numeric). likelyCull → likely_cull. |
| 'treatment' | — | animal_treatments | dose (freeform text) → dose_amount (numeric) + dose_unit_id (FK). treatmentTypeId → treatment_type_id (remap). |
| 'breeding' | 'ai' or 'bull' | animal_breeding_records | method = subtype. sireRegNum dropped (resolve via FK). aiBullId → sire_ai_bull_id (remap). bullAnimalId → sire_animal_id (remap). |
| 'breeding' | 'heat' | animal_heat_records | date → observed_at. Notes only. Per A34: heats are separate from breeding. |
| 'calving' | — | animal_calving_records | animalId → dam_id. Link calf via calf_id (remap from v1 calf record if exists). Birth weight → animal_weight_records row (source='calving'). dried_off_date: NULL for all migrated records (new in v2 per A38). |

**Notes:**
- v1 type='note' → `animal_notes` table rows (one per note). `noted_at` from the health event date. `note` from the health event text. v2 has a dedicated `animal_notes` table (migration 012, per OI-0003) — routing notes here preserves per-note timestamps as first-class records. Any pre-existing v1 `animals.notes` free-text stays in the v2 `animals.notes` field as-is (it may contain context that predates the health events system). Minor duplication is possible if v1 wrote the same note to both places — accepted; Tim's note volume is low and doubles are harmless.
- v1 dose is freeform text (e.g., "10ml", "2 tabs"). Best-effort parse: regex extracts number → dose_amount, unit string → match to dose_units row. Unparseable entries: copy raw dose text to treatment notes field, leave dose_amount/dose_unit_id NULL. Unparseable doses are exported as a **CSV audit file** (auto-downloaded alongside import results) with columns: animal tag, date, raw dose text, treatment type. See §1.4.
- Birth weight extracted from calving records becomes a separate animal_weight_records row — do not store on calving record (v2 schema stores weight history separately).

### 2.8 operation_settings JSONB → operations + farms + farm_settings

v1 stores all config in a single JSONB blob on `operation_settings.data`. v2 splits this across three tables:

**operations:**

| v1 JSONB key | v2 Field | Transform |
|-------------|----------|-----------|
| herdName | name | Direct copy |
| — | timezone | New in v2. Set to Tim's timezone during migration. |
| — | currency | Default 'USD' (v1 has no currency field). |
| — | unit_system | Default `'imperial'`. v1 has no unit toggle — it operates exclusively in imperial units (lbs, acres, inches). New operations created post-migration default to `'imperial'` and can switch in Settings. |
| — | schema_version | Set to the current schema version at time of migration. Read dynamically — same constant or derivation that CP-55 export uses per §5.11. Required so subsequent CP-55 backups carry the correct version. |

**farms** (create one "Home Farm" record per A18):

| v1 JSONB key | v2 Field | Transform |
|-------------|----------|-----------|
| — | id | New UUID |
| — | operation_id | FK to migrated operation |
| — | name | "Home Farm" (or derive from herdName) |

**farm_settings** (1:1 child of farms):

| v1 JSONB key | v2 Field | Transform |
|-------------|----------|-----------|
| auWeight | default_au_weight_kg | × 0.453592 (lbs→kg) |
| residualGrazeHeight | default_residual_height_cm | × 2.54 (inches→cm) |
| forageUtilizationPct | default_utilization_pct | Direct (already %) |
| recoveryRequired | recovery_required | Direct (boolean) |
| recoveryMinDays | default_recovery_min_days | Direct |
| recoveryMaxDays | default_recovery_max_days | Direct |
| nPrice | n_price_per_kg | ÷ 0.453592 (per-lb → per-kg). v1 stores per-lb. |
| pPrice | p_price_per_kg | ÷ 0.453592 |
| kPrice | k_price_per_kg | ÷ 0.453592 |
| volumeRate | default_manure_rate_kg_per_day | Convert lbs→kg |
| audsTarget% | threshold_aud_target_pct | Direct |
| audsWarning% | threshold_aud_warn_pct | Direct |
| pasturePercent target/warn | threshold_rotation_target_pct / threshold_rotation_warn_pct | Direct |
| npkPerAcre | threshold_npk_warn_per_ha | Convert per-acre → per-ha (÷ 0.404686) |
| costPerDay target/warn | threshold_cost_per_day_target / threshold_cost_per_day_warn | Direct (currency amount) |
| — | feed_day_goal | Default 90 (new in v2 per A43) |
| — | forage_quality_scale_min | Default 1 (new in v2 per A41) |
| — | forage_quality_scale_max | Default 100 (new in v2 per A41) |

**Dropped v1 keys:** herdType (A19 — species defined by animal_classes), herdCount/herdWeight (derived), dmPerAud (A39 — now per-class), selectedMetrics/periodFilter (UI prefs → user_preferences), manure loadLbs (A22 — now spreaders table), wean targets (moved to animal_classes.weaning_age_days), version, testerName, syncQueue.

### 2.9 animal_weight_records

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| animalId | animal_id (uuid) | Remap |
| weightLbs | weight_kg | × 0.453592 |
| recordedAt | recorded_at | Direct (timestamptz) |
| — | source | 'import' for all migrated records |
| notes | notes | Direct |

### 2.10 forage_types

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| name | name | Direct |
| dm_pct | dm_pct | Direct |
| n_per_tonne_dm | n_per_tonne_dm | Direct |
| p_per_tonne_dm | p_per_tonne_dm | Direct |
| k_per_tonne_dm | k_per_tonne_dm | Direct |
| dm_lbs_per_inch_per_acre | dm_kg_per_cm_per_ha | × 0.4412 (lbs→kg ÷ inch→cm ÷ acre→ha) |
| — | min_residual_height_cm | Populate from v1 global setting if available (× 2.54 to metric). |
| — | utilization_pct | Populate from v1 global setting (per A15 — moved from global to per-type). |
| — | archived | false (v1 uses hard delete) |

### 2.11 surveys → surveys + survey_draft_entries

**surveys (parent):**

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| status | status | Direct ('draft' or 'committed') |
| — | survey_date | Extract from v1 created_at or earliest observation date |
| — | type | 'bulk' (v1 surveys are always multi-paddock) |

**survey_draft_entries** (extract from draftRatings JSONB):

Each key in `draftRatings` is a paddock ID. Each value becomes a row:

| v1 JSONB field | v2 Field | Transform |
|---------------|----------|-----------|
| (key) | location_id | Remap paddock ID |
| vegHeight | forage_height_cm | × 2.54 (inches→cm) |
| forageCoverPct | forage_cover_pct | Direct |
| rating | forage_quality | Direct (v1 is 0–100, v2 default scale is 1–100 per A41 — no conversion needed) |
| forageQuality | forage_condition | Direct ('Poor'→'poor', 'Fair'→'fair', 'Good'→'good', 'Excellent'→'excellent' — lowercase normalize) |
| recoveryMinDays | recovery_min_days | Direct |
| recoveryMaxDays | recovery_max_days | Direct |
| notes | notes | Direct |

**Note:** Only extract draft entries for surveys still in 'draft' status. Committed surveys already wrote to paddock_observations.

### 2.12 paddock_observations

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| pastureId | location_id | Remap |
| observedAt | observed_at | Direct |
| source | source | Map: 'survey' → 'survey', 'event_open'/'event_close' → 'event', 'sub_move_open'/'sub_move_close' → 'event' |
| sourceId | source_id | Remap to new event/survey UUID |
| vegHeight | forage_height_cm | × 2.54 |
| forageCoverPct | forage_cover_pct | Direct |
| forageQuality | forage_quality | Direct (v1 stores 0–100 numeric, matches v2 default scale) |
| forageCondition | forage_condition | Direct (lowercase normalize) |
| recoveryMinDays | recovery_min_days | Direct |
| recoveryMaxDays | recovery_max_days | Direct |
| notes | notes | Direct |
| — | residual_height_cm | NULL (v1 doesn't capture separately) |
| — | bale_ring_residue_count | NULL (new in v2) |

**Dropped:** pastureName (resolve via FK), confidenceRank (v2 derives from source type).

### 2.13 groups

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| name | name | Direct |
| operation_id | farm_id | Remap to new farm UUID (per A30 — groups are farm-scoped in v2) |

### 2.14 animal_classes

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| name | name | Direct |
| species | species | Map: 'cattle' → 'beef_cattle' (Tim's operation is all beef). Multi-species operations would need per-class mapping. |
| weight | default_weight_kg | × 0.453592 |
| dmi_pct | dmi_pct | Direct |
| — | dmi_pct_lactating | NULL (new in v2 per A38). Seed with NRCS defaults post-migration. |
| — | excretion_n_rate, excretion_p_rate, excretion_k_rate | NULL. Seed with NRCS defaults post-migration (per A39, A40). |
| — | weaning_age_days | Populate from v1 operation_settings wean targets by species |
| — | role | Map from species + class name heuristic (e.g., "Cow" → 'cow', "Calf" → 'calf') |
| — | archived | `false` for all migrated classes. v1 uses hard delete — any class present in the export is active. |

### 2.15 animals

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| tag | tag | Direct |
| name | name | Direct |
| sex | sex | Direct |
| class_id | class_id | Remap |
| damId | dam_id | Remap (nullable) |
| birthDate | birth_date | Direct |
| — | sire_animal_id | Populate from v1 breeding/calving records if linkable |
| — | sire_ai_bull_id | Populate from v1 breeding records if linkable |
| notes | notes | Direct |
| archived | archived | Direct |

**Dropped:** weaned (derived in v2 from calving timeline per A38), weanTargetDate (class-level per A14), weightHistory[] (superseded by animal_weight_records table).

### 2.16 batches

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| feed_type_id | feed_type_id | Remap |
| name | name | Direct |
| quantity | quantity | Direct (already in feed-type units) |
| remaining | remaining | Direct |
| unit | unit | Direct |
| weight_per_unit_kg | weight_per_unit_kg | × 0.453592 (v1 column is misnamed — stores lbs despite `_kg` suffix) |
| dm_pct | dm_pct | Direct |
| — | cost_per_unit | Migrate from v1 feed_type cost if per-batch cost not available |
| — | source | 'purchase' (default; 'harvest' if linked to harvest_event) |
| purchase_date | purchase_date | Direct |
| notes | notes | Direct |

### 2.17 batch_adjustments (extract from JSONB)

v1 stores adjustments as an embedded array on each batch record. Each element becomes a row:

| v1 Array Element | v2 Field | Transform |
|-----------------|----------|-----------|
| — | id (uuid) | New UUID |
| (parent batch) | batch_id | Remap |
| previousQty | previous_qty | Direct |
| newQty | new_qty | Direct |
| — | delta | Compute: new_qty - previous_qty |
| reason | reason | Direct |
| — | adjusted_by | NULL (v1 doesn't track who adjusted) |
| timestamp | created_at | Direct |

### 2.18 harvest_events + harvest_event_fields

**harvest_events:**

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| date | date | Direct |
| notes | notes | Direct |

**harvest_event_fields:**

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| harvest_event_id | harvest_event_id | Remap |
| pasture_id | location_id | Remap |
| feed_type_id | feed_type_id | Remap |
| quantity | quantity | Direct |
| weight_per_unit_kg | weight_per_unit_kg | × 0.453592 (v1 stores lbs despite column name) |
| dm_pct | dm_pct | Direct |
| cutting_number | cutting_number | Direct |
| batch_id | batch_id | Remap (nullable) |

### 2.19 manure_batches + manure_batch_transactions

**manure_batches:**

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| label | label | Direct |
| source_location_id | source_location_id | Remap |
| estimated_volume_lbs | estimated_volume_kg | × 0.453592 (v1 stores lbs) |
| n_lbs | n_kg | × 0.453592 |
| p_lbs | p_kg | × 0.453592 |
| k_lbs | k_kg | × 0.453592 |
| — | s_kg through cl_kg (10 elements) | NULL (v1 tracks N/P/K only; expanded panel is new per A36) |

**manure_batch_transactions:**

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| batch_id | batch_id | Remap |
| type | type | Direct ('input' or 'application') |
| transaction_date | transaction_date | Direct |
| volume_lbs | volume_kg | × 0.453592 |
| source_event_id | source_event_id | Remap (nullable) |
| amendment_id | amendment_id | Remap (nullable) |

### 2.20 input_applications → amendments + amendment_locations

v1's `input_applications` + `input_application_locations` map to v2's `amendments` + `amendment_locations`:

**amendments:**

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| applied_at | applied_at | Direct |
| input_product_id | input_product_id | Remap |
| — | source_type | 'product' (manure amendments are separate path) |
| — | spreader_id | NULL (v1 uses global manure_load_kg, not per-spreader) |
| total_qty | total_qty | Direct |
| notes | notes | Direct |

**amendment_locations:**

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| application_id | amendment_id | Remap |
| pasture_id | location_id | Remap |
| qty | qty | Direct |
| n_kg, p_kg, k_kg | n_kg, p_kg, k_kg | Direct |
| — | s_kg through cl_kg (10 elements) | NULL (v1 tracks N/P/K only) |
| area_acres | area_ha | × 0.404686 |

### 2.21 todos → todos + todo_assignments

**todos:**

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| title | title | Direct |
| body | body | Direct |
| status | status | Direct |
| due_date | due_date | Direct |

**todo_assignments** (extract from assignedTo JSONB array):

Each element in `assignedTo[]` becomes a row:

| v1 Array Element | v2 Field | Transform |
|-----------------|----------|-----------|
| — | id (uuid) | New UUID |
| (parent todo) | todo_id | Remap |
| userId | member_id | Remap to operation_members UUID |

### 2.22 soil_tests

| v1 Field | v2 Field | Transform |
|----------|----------|-----------|
| id | id (uuid) | Remap |
| land_id | location_id | Remap |
| date | test_date | Direct |
| n, p, k | n, p, k | v1 stores in lbs/acre (unit field defaults 'lbs/acre'). Convert to v2 unit (kg/ha): × 1.12085 (lbs/acre → kg/ha). |
| unit | — | Dropped (v2 uses metric internally) |
| pH | ph | Direct |
| organicMatter | organic_matter | Direct |
| — | s through cl (10 elements) | NULL (v1 tracks N/P/K only) |
| lab | lab_name | Direct |
| notes | notes | Direct |

### 2.23 event_npk_deposits — drop (validation only)

v1 stores pre-calculated NPK excretion values per event. v2 computes NPK on read (A2) — no target table exists.

**Action:** Do not import. Instead, use v1 `event_npk_deposits` data during the **validation step** (§1.3) to cross-check that v2's on-the-fly NPK calculations produce comparable results for migrated events. Include in the audit report (§1.4) as a "calculation parity" section: for each migrated event, compare v1 stored NPK vs v2 computed NPK, flag any deltas > 1%.

### 2.24 Straight remap tables

These tables need ID remapping and operation_id scoping but no structural changes:

- **feed_types** — remap IDs. Move cost_per_unit to batch level if not already (v2 stores cost on batch, not type).
- **ai_bulls** — remap IDs. Field names align.
- **batch_nutritional_profiles** — empty (Tim has no feed test data). No v1 data to migrate.
- **treatment_types** — remap IDs. treatment_categories extracted if v1 has implicit categories.
- **input_products** — remap IDs. input_product_categories extracted if v1 has implicit categories.
- **spreaders** — empty (new in v2 per A22). No v1 data to migrate. Tim can set up spreaders in v2 if/when needed.
- **operation_members** — remap IDs. Role mapping if v1 roles differ.
- **user_preferences** — new table. Populate from v1 operation_settings UI prefs (selectedMetrics, periodFilter, etc.). `active_farm_id = NULL` — puts migrated user in "All farms" mode (v1 has no multi-farm concept; with one farm post-migration the UX is identical, and the preference is neutral if a second farm is added later).

### 2.25 npk_price_history

v1 stores only current NPK prices in `operation_settings` JSONB (`nPrice`/`pPrice`/`kPrice`). Tim has never changed these values, so there is no price history to extract.

**Action:** Create one `npk_price_history` row with all three prices:
- `effective_date` = migration date
- `n_price_per_kg` = v1 `nPrice` converted from $/lb → $/kg (÷ 0.453592, same conversion as §2.8 farm_settings)
- `p_price_per_kg` = v1 `pPrice` converted from $/lb → $/kg
- `k_price_per_kg` = v1 `kPrice` converted from $/lb → $/kg
- `farm_id` = FK to the migrated farm

This seeds the price history so v2 reports can look up prices by date from day one.

---

## 3. Rollout Phases

### Phase 1 — Scaffold (Checkpoints 1-6)

Build the app shell: Vite, store, entities, SyncAdapter, router, Sheet class, DOM builder, i18n, units, logger, calc-registry. App boots, routes, persists, syncs. No features.

**Gate:** App shell loads, routes work, store persists to localStorage, sync adapter connects to Supabase, all entity shape round-trips pass.

### Phase 2 — Core Loop (Checkpoints 7-14)

Create/edit/delete grazing events, location management, animal/group management, basic dashboard, offline create + sync. Farmer can track grazing.

**Gate:** Can create an event, add paddock/group windows, deliver feed, do a feed check, close the event via move wizard, see it on dashboard.

### Phase 3 — Assessment (Checkpoints 15-21)

Pasture surveys, feed management (transfers, inventory), calculation engine (NPK, DMI, cost, forage) with registerCalc(), reports, offline-capable.

**Gate:** All 35 registered calculations tested (per approved V2_CALCULATION_SPEC.md). Survey workflow complete. Reports render correctly.

### Phase 4 — Advanced (Checkpoints 22-32)

Voice and AI assistant (shared conversation module; see `V2_INFRASTRUCTURE.md` §8 and OI-0195), rotation calendar, season comparison, export/import, v1→v2 migration tool, multi-farm, settings screen with calc reference console.

**Gate:** A confirmed voice or text write creates a valid event through the store and sync queue after a review card. (The older “Voice field mode (5 checkpoints)” line never listed those checkpoints and is retired; do not invent them.) Read-only questions and spoken feedback are in product scope but are not this gate by themselves. Migration tool successfully imports Tim's v1 data. Reference console shows all calcs.

### Phase 5 — Polish

PWA optimization, offline sync hardening, performance, accessibility, feedback system, production migration testing, cutover.

**Gate:** Lighthouse PWA score > 90. All 14 sync scenarios pass. Tim's full dataset migrated and verified.

---

## 4. Cutover Plan

### 4.1 Pre-Cutover

1. Run migration tool against v1 production data → v2 staging
2. Tim verifies: spot-check events, feed entries, surveys, NPK calculations
3. Fix any migration issues, re-run
4. Repeat until clean

### 4.2 Cutover Day

1. Tim stops using v1
2. Final migration run (captures any last-minute v1 data)
3. Tim verifies v2 data
4. DNS/domain swap: getthehayout.com → v2 GitHub Pages
5. v1 remains accessible at a subdomain (legacy.getthehayout.com) for reference

### 4.3 Post-Cutover

- v1 Supabase project kept read-only for 90 days
- After 90 days with no issues, v1 project archived
- Key rotation on v2 Supabase (rotate service role key, update .env.build, verify edge functions)

---

## 5. Backup Format (CP-55 / CP-56)

This section defines v2's own backup/restore format — separate from the v1→v2 migration tool in §1–2. v1→v2 migration reads v1's export shape and applies 24 transforms. This section defines the v2 JSON backup that v2 exports and re-imports into itself to protect against data loss, to move an operation between Supabase projects, and to seed test/staging environments.

**Scope note.** CP-55 implements the export. CP-56 implements the import. Both read from this single canonical format definition. Any schema or state-shape change must update this section in the same commit — see `CLAUDE.md` → "Export/Import Spec Sync Rule."

### 5.1 Design Principles

1. **Round-trip or nothing.** Export → Import on the same schema version must reproduce state byte-equivalent (modulo timestamp metadata fields). If a field is not in this spec, it is not backed up.
2. **Forward-compatible import.** Backups taken on older schema versions must import into newer builds via a migration chain — one migration function per schema version bump, applied in order.
3. **Reject newer backups.** A backup whose `schema_version` is greater than the current build refuses to import, with a clear error. Users must update their client first.
4. **Operation-scoped.** One backup contains exactly one operation's data. Multi-operation users export one file per operation.
5. **No auth material.** Access control (operation_members, RLS rules, auth tokens, passwords) is never in the backup. Access control belongs to the Supabase project, not the data.
6. **Diagnostic noise excluded.** `app_logs` is not in the backup. Logs are recovery scaffolding, not user data.

### 5.2 File Format

**File name:** `gtho-v2-backup__{operation-slug}__{YYYY-MM-DD_HHmm}__schema-v{N}.json`

- `operation-slug` = kebab-case of `operations.name`, truncated to 48 chars, ASCII-only (non-ASCII replaced with `-`).
- `YYYY-MM-DD_HHmm` = export timestamp in operation's configured timezone (fallback: UTC).
- `N` = `schema_version` (integer).

**MIME:** `application/json`. **Encoding:** UTF-8. **Line endings:** `\n`. **Indentation:** 2-space pretty-print (readable by humans; small enough for any real-world operation).

**Top-level shape:**

```json
{
  "format": "gtho-v2-backup",
  "format_version": 1,
  "schema_version": 14,
  "exported_at": "2026-04-13T18:22:00Z",
  "exported_by": {
    "user_id": "uuid",
    "email": "tim@6knot.com"
  },
  "operation_id": "uuid",
  "build_stamp": "b20260413.1822",
  "counts": {
    "farms": 2,
    "events": 847,
    "animals": 312,
    "batches": 56,
    "todos": 14
  },
  "tables": {
    "operations": [ /* 1 row */ ],
    "farms": [ /* N rows */ ],
    /* ... all included tables ... */
  }
}
```

The `counts` block is metadata for the import preview sheet (V2_UX_FLOWS.md §20.3); CP-55 populates it on export, CP-56 reads it to build the confirm dialog without parsing every table first.

`format_version` ticks independently of `schema_version` — `format_version` covers changes to the envelope itself (e.g., if `counts` becomes nested, or `exported_by` adds fields). `schema_version` covers changes to what's inside `tables`.

### 5.3 Tables Included

Every released table in V2_SCHEMA_DESIGN.md is included **except** the exclusions in §5.4. The authoritative list as of **`schema_version` 81 (2027-01-01) contains 76 tables**, including `operations`, matching `BACKUP_TABLES` in `src/data/backup-export.js` and `BROWSER_FK_ORDER` in `src/data/backup-import.js`. Migration 081 is released in the client (§5.11), was applied in production on 2026-12-30, and adds no table.

**D1 — Operation & Farm Setup**
operations, farms, farm_settings, user_preferences

**D2 — Locations**
locations, forage_types

**D3 — Animals & Groups**
animal_classes, animals, groups, animal_group_memberships

**D4 — Feed Inventory**
feed_types, batches, batch_adjustments, batch_location_balances, batch_moves, historical_feedings, historical_animal_basis, milk_pickups, calf_milk_feedings, stored_feed_plans, stored_feed_plan_rows, stored_feed_plan_locks

**D5 — Event System**
events, event_paddock_windows, event_group_windows, event_feed_entries, event_feed_checks, event_feed_check_items

**D6 — Surveys**
surveys, survey_draft_entries, paddock_observations

**D7 — Harvest**
harvest_events, harvest_event_fields

**D8 — Nutrients & Amendments**
input_product_categories, input_product_units, input_products, spreaders, soil_tests, amendments, amendment_locations, manure_batches, manure_batch_transactions, npk_price_history

**D9 — Livestock Health**
ai_bulls, treatment_categories, treatment_types, dose_units, animal_bcs_scores, animal_treatments, animal_breeding_records, animal_heat_records, animal_calving_records, animal_weight_records, animal_notes, animal_lactation_periods, grazing_seasons, supplement_logs, certification_attachments, weight_refresh_runs

**D10 — Feed Quality**
batch_nutritional_profiles

**D11 — App Infrastructure**
submissions, submission_field_states, submission_repro_steps, todos, todo_assignments, assistant_conversations, assistant_transcript_turns, voice_entry_attempts, assistant_proposals, assistant_proposal_revisions, assistant_field_mappings, assistant_review_cards, assistant_review_confirmations, assistant_testing_consents, assistant_testing_audio, offline_voice_notes

**Units (044 / OI-0216):** `dose_units` and `input_product_units` have nullable `operation_id`: NULL standards are read-only, non-null rows are operation-owned customs. Since compiled ceiling 44 CP-55 filters unit reads server-side to the exporting operation's custom rows, excluding standards, and paginates in unique-ID order. 044 was applied (2026-11-11) and released at ceiling 44, so this is current released behavior. CP-56 removes units from `REFERENCE_TABLES` but explicitly skips unit deletes and UPSERTs only validated customs by ID; extra target customs remain unchanged. See §5.7b. `release_notes` stays excluded.

**Per-operation seed tables** (`treatment_categories`, `treatment_types`, `input_product_categories`, `forage_types`, `animal_classes`) have `operation_id` and follow the normal delete-then-insert path like all other operation-scoped tables. They are included in exports because users extend them beyond the default seed data.

The domain grouping above is for human readability. **Implementers must use §5.3a below for the authoritative insert/delete order** — domain order is not FK-safe on its own.

**OI-0195 host-adoption impact (2026-11-08; historical design note, implemented by migration 040).** `submissions` is already in D11 above. Its additive columns, `submission_field_states`, `submission_repro_steps`, and all new operation-scoped artifact tables in `V2_SCHEMA_DESIGN.md` §11.2b join the existing CP-55/CP-56 serialization/backup set the same way submissions does: assistant_conversations, assistant_transcript_turns, assistant_proposals, assistant_proposal_revisions, assistant_field_mappings, assistant_review_cards, assistant_review_confirmations, assistant_session_checkpoints, voice_entry_attempts, assistant_execution_results, assistant_testing_consents, assistant_testing_audio and offline_voice_notes. Preserve UUIDs, operation scope, relationships, history, build stamps, explicit fact states and timestamps. Older backups missing shared facts import as NULL/unknown, not invented classification, capture/filing time or consent; ask only on reopening. contract_version is not envelope build_stamp/schema_version or submission version. FK/cyclic nullable links require dependency-aware round-trip serialization/restoration when implemented; this note does not change current insert/delete ordering or registry. Testing/offline audio entries contain opaque metadata references: serializing those rows does not copy audio bytes or guarantee recoverability of a device-local recording on another device. The JSON backup still contains no audio bytes. Migration 040 subsequently implemented the adapter and added the assistant tables to the insert/delete order in §5.3a; the backup exception below supersedes this paragraph where they conflict.

**OI-0195 backup exception and restore fence (Tim, 2026-11-09; testing scope).** Superseding the list above where they conflict: `assistant_session_checkpoints` and `assistant_execution_results` are server-authoritative and are **excluded** from browser CP-55/CP-56, together with `assistant_session_locks`, `assistant_billing_policies`, `assistant_billing_reservations`, `assistant_billing_usage`, `assistant_billing_settlements` and `assistant_restore_fences` (see `V2_SCHEMA_DESIGN.md` §11.2c). The remaining OI-0195 tables and additive submissions columns stay in the backup set as above. CP-55/CP-56 is therefore not complete assistant recovery; the backend-authorized backup/recovery path is deferred. Before any destructive restore step, CP-56 runs the membership-checked SECURITY DEFINER probe and fence (`assistant_restore_prepare` / `finish` / `abort`). It reveals only whether the operation has rows in the protected tables, holds a durable fence so new protected rows cannot appear during the restore, and refuses a restore that would conflict with retained server authority before anything destructive happens. No GRANT loosening, no `service_role` in the PWA, no row contents, no expiry or takeover. The adapter is implemented in migration 040 (merged on Forgejo main as PR #38, `eb04c197`) and is part of the released schema.

**Migration 065 (#437 PR D, onboarding; APPLIED 2026-12-07 10:24:10 AM ET, ledger `20261207152410 onboarding_pr_d`, released).** 065 adds no table. It adds nullable `assistant_conversations.session_id` (FK to `onboarding_sessions`) and nullable `connector_confirm_tokens.source_document`, and puts a restrictive `connector_onboarding_live` policy on every public table. Backup rules (brief §13 rulings 3 and 7):
- `onboarding_sessions` stays out of backups along with the other 060 connector tables (V2_SCHEMA_DESIGN.md: none of them are in CP-55).
- Onboarding transcripts are **excluded** in Phase 1: `assistant_conversations` rows with a non-null `session_id` and their `assistant_transcript_turns` are left out of CP-55 export, admin export, CP-56 restore and the demo clone. Other assistant transcripts keep their current OI-0195 handling.
- No backup carries `session_id`. Backup, admin export, restore and the demo clone exclude every onboarding conversation and its turns, and strip `session_id` from the conversations that stay (all null). The `BACKUP_MIGRATIONS[64]` step (64 → 65) only stamps 65 and drops any onboarding conversation and turns a file carries; it adds no `session_id`. CP-56 never writes `session_id`, and a restore leaves the server's onboarding transcripts untouched (delete, detach and parity checks skip them), so restoring into another project or the demo clone can't break that FK.
- `connector_writes.source_document` (064 already took it from each row's `source_document`): 065 takes it from the confirm token on token-bound commits, and from the row otherwise. Onboarding tokens must carry a `source_document` (1..120).
- Farm records the onboarding assistant saved (locations, groups, animals and so on) are ordinary rows and are backed up as normal. `connector_writes.source_document` and the token column stay in the excluded connector tables.
- Schema stamp 65 has the usual §5.11a `BACKUP_MIGRATIONS[64]` entry (§5.9). Schema 65 is released.

**Migration 066 (#437 P6f, guided-setup lifecycle; APPLIED to prod 2026-12-08 6:34:31 PM ET, see the apply record at the end of this paragraph).** 066 adds three tables, none of them in `BACKUP_TABLES` or the sync registry: `operation_setup` (one row per operation: `status` `not_started` / `in_progress` / `completed` / `dismissed`, `status_reason`, `completed_at` / `completed_by`, `dismissed_at` / `dismissed_by`; CHECK `operation_setup_completed_pair` lets a backfill row with `status_reason = 'existing_farm'` have `completed_at` set and `completed_by` NULL, Dec 8 Build clarification Q1), `operation_setup_items` (stored checklist item states `answered` / `skipped`) and `operation_setup_cutover` (one row: the moment 066 was applied, for the §7 restore rule). `operation_setup` and `operation_setup_items` reference `operations(id) ON DELETE CASCADE`; `operation_setup_cutover` has no FK. 066 also adds the owner-only guard triggers `operation_setup_guard` and `operation_setup_items_guard`, member-read / owner-write RLS, and the restrictive `connector_onboarding_live` policy on the three new tables (no connector look-only policies, Q6), and widens the `connector_audit_events` action CHECK with `setup_finished`, `setup_dismissed`, `setup_reopened`. Backup rules (lifecycle brief §7):
- The three tables are server state read through the function, like sessions: excluded from CP-55 export, admin export, CP-56 restore and the demo clone. A restore does not delete the `operations` row, so it does not cascade-delete a lifecycle row.
- **Backfill (Q-L3 A, data write):** 066 inserts one `completed` row (`status_reason = 'existing_farm'`, `completed_at = now()`, `completed_by` NULL) for every operation that exists at apply time. Backups do not carry these rows; a farm that loses its row is read by the §7 restore rule (created before the cutover: `completed`).
- Schema stamp 66 needs the usual §5.11a `BACKUP_MIGRATIONS[65]` entry, which stamps the envelope and each `operations` row to 66 (no table content change). Schema 66 is released. The backfill was a data write made under Tim's apply card after a verified backup.

**066 apply record (2026-12-08, GTHO Design, under Tim card t2094s8367).** Backup `gtho-v2-prod-2026-12-08-pre-066` verified first (94 tables, 15,156 rows, PGlite restore, 0 mismatches). Applied 6:34:31 PM ET Dec 8, 2026; ledger `20261208233431` `setup_lifecycle`; file sha256 `58cc0d222ac06c95a9aefe75609f68c3cf32eabfd4f690a333149e5ef5523a3d` (matches `supabase/migrations/066_setup_lifecycle.sql` on main). Backfill: 2/2 operations `completed` / `existing_farm`, `completed_by` NULL; both stamped schema 66. **At that apply checkpoint: applied 66, released 65** (HELD [66]; schema 66 is now released) until Build's release PR (`RELEASED_SCHEMA_VERSION` 66, HELD []). Then `gtho-onboarding` is redeployed, which needs a Tim go-live card. **The setup actions keep returning 400 until both are done.**

**Migration 067 (#437 PR D Phase 2 D3a, OI-0313 file and document import; APPLIED 2026-12-13 9:09:47 AM ET, and released by PR #731 at `54a8bcb6`; earlier merged held in #727 at `a4046eab`).** 067 includes the `plan` column and `operation_id` on `onboarding_file_mappings`, `onboarding_file_mappings` itself, and the `operation_setup` upload notice columns (`upload_notice_accepted_at`, `upload_notice_accepted_by`). 067 creates the private `onboarding-documents` bucket (`public = false`, 8 MB, MIME `image/jpeg` and `application/json`, 040-style guarded insert) and two tables, neither in `BACKUP_TABLES` or the sync registry: `onboarding_files` (uploaded file rows; brief §4.7) and `onboarding_file_mappings` (proposed and confirmed column mappings and the per-row leave-out list; brief §14 ruling 1). `onboarding_file_mappings` also carries its own `operation_id`, matched to the file's farm by its guard trigger (brief §14.1 ruling 20; one guard function per table, ruling 21), and a `plan` jsonb column that stores the card plan frozen when the farmer confirms the mapping (version 1, optional `card_of` and `existing_rows`; brief §14.1 ruling 30). `onboarding_files` references `operations(id)` and `onboarding_sessions(id)` ON DELETE CASCADE; `onboarding_file_mappings` references `onboarding_files` ON DELETE CASCADE. 067 also adds `operation_setup.upload_notice_accepted_at` and `upload_notice_accepted_by` for the once-per-farm upload notice (§14 ruling 7), owner-only RLS with `NOT is_bot()`, guard triggers and the restrictive `connector_onboarding_live` policy on the new tables, and `storage.objects` select, insert and delete policies for `authenticated` on the bucket (uuid-prefix regex guard, `is_operation_owner` on the first folder). No new audit actions. Backup rules (brief §7):
- The bucket and both tables are server state read through the function, like the 066 lifecycle tables: excluded from CP-55 export, admin export, CP-56 restore and the demo clone. Stored objects are not copied by any backup. A restore does not delete the `operations` row, so it does not cascade-delete a file or mapping row.
- Schema stamp 67 has the usual §5.11a `BACKUP_MIGRATIONS` entry, a no-op 66 → 67. Schema 67 was released by PR #731 (brief §14 ruling 2); uploads are gated on `isOnboardingUploadsReleased()`.

**Migrations 068–075 (applied and released).** 068 `onboarding_drafts`, `onboarding_draft_imports` and `onboarding_draft_rows`; 069 `user_profiles`; and 070 `signup_alerts` are excluded from CP-55 export and CP-56 restore (§5.4). 071 widens the `onboarding_sessions.expires_at` limit to 60 days; 072–074 add or replace functions only. 075 adds nullable `batches.supplier`.

**Migration 076 (certification standards capture; APPLIED 2026-12-26 3:47:01 PM ET, released).** Adds certification columns to `operations`, `batches`, `animals`, `animal_treatments` and `event_paddock_windows` (`V2_SCHEMA_DESIGN.md` Domain 15). No new table. CP-55 exports all of them. CP-56 restores the `batches`, `animals`, `animal_treatments` and `event_paddock_windows` columns with their rows. **Known gap (2026-12-29):** the CP-56 update of `operations` writes only `name`, `timezone`, `currency`, `unit_system`, `schema_version`, `archived` and `updated_at`; it does not restore `certification_standards`, leaving the target operation's current value unchanged. The 076 retention guards refuse signed-in hard deletes on `batches`, `animals` and `animal_treatments` except inside the restore fence, so the fenced wholesale restore still works.

**Migration 077 (certification records; APPLIED 2026-12-27 2:10:34 AM ET, released).** Adds `grazing_seasons`, `supplement_logs` and `certification_attachments` to CP-55/CP-56. The same retention guard protects these tables, with the same restore-fence exception. JSON backups carry attachment **metadata only**. File copies are not yet in the production backup: the pre-077/078, pre-079 and pre-080 production backups contain the public schema plus storage bucket definitions and storage policies, with no file copies. A storage-object step is being added to the pre-apply backup procedure and must be in place before farmers upload certification files (see `session_briefs/CERTIFICATION_STANDARDS_PR2B_2026-12-26.md` §3.4).

**Migration 078 (unweaned daily gain; APPLIED 2026-12-27 2:10:41 AM ET, released).** Adds nullable `farm_settings.unweaned_adg_calf_kg_day`, `unweaned_adg_lamb_kg_day` and `unweaned_adg_kid_kg_day`, exported and restored with `farm_settings`.

**Migration 079 (weight refresh runs; APPLIED 2026-12-27 1:27:26 PM ET, released).** Adds `weight_refresh_runs` to CP-55/CP-56. RLS limits this table to owners and admins.

**Migration 080 (assistant gaps to Feedback; APPLIED 2026-12-29 9:28:22 AM ET, released).** Copies assistant gap reports into `submissions`, including a one-time database backfill. No table or column change; copied rows are ordinary `submissions` rows in CP-55/CP-56. Restoring an older backup does not rerun that backfill.

### 5.3a Insert / Delete Order (FK-Dependency Ordering)

Supabase enforces foreign-key integrity at write time. A wholesale replace that ignores FK ordering fails immediately:

- **Inserts** must run parents → children (a child row cannot reference a parent that has not been inserted yet).
- **Deletes** must run children → parents (a parent row cannot be deleted while child rows still reference it — unless the FK is `ON DELETE CASCADE`, in which case the child is implicitly removed with its parent, but relying on that silently loses audit trail and is forbidden in the restore path).

**Rule:** Inserts iterate the list below top-to-bottom. Deletes iterate the list bottom-to-top. The list below is the authoritative ordering for CP-56 and must be updated in lockstep with any schema change that adds a new table or FK (per the Export/Import Spec Sync Rule).

1. `operations`
2. `farms`
3. `forage_types`
4. `animal_classes`
5. `feed_types`
6. `ai_bulls`
7. `spreaders`
8. `input_product_categories`
9. `input_product_units` — 044 adds nullable operation FK; customs restore after `operations`, before products/amendments. No unit deletes.
10. `treatment_categories`
11. `dose_units` — 044 adds nullable operation FK; customs restore after `operations`, before treatments. No unit deletes.
12. `farm_settings` — column `bale_ring_residue_diameter_ft` renamed to `bale_ring_residue_diameter_cm` in migration 027 (OI-0111). CP-55/CP-56 handle the rename via `BACKUP_MIGRATIONS[26]` (multiplies `_ft` value × 30.48 when migrating schema_version 26 → 27). No FK ordering change.
13. `user_preferences`
14. `locations`
15. `animals` — **two-pass** because of self-referential `dam_id` / `sire_animal_id`: pass 1 inserts all rows with self-FKs set to `NULL`; pass 2 issues `UPDATE` statements to set `dam_id` and `sire_animal_id`.
16. `groups` — FK to `farms` dropped in migration 032 (OI-0133). `groups.farm_id` column removed; the group's current farm is derived at read time from the latest open `event_group_window → event.farm_id`. CP-55/CP-56 handle the drop via `BACKUP_MIGRATIONS[31]` (strips `farm_id` from every groups row when migrating schema_version 31 → 32). Position in this list unchanged — groups still depends on `operations` via `operation_id`; only the `farms` edge is gone.
17. `batches`
18. `treatment_types`
19. `input_products`
20. `animal_group_memberships`
21. `batch_adjustments`
22. `batch_location_balances` — migration 037. Quantity of one batch at one location. Depends on `batches` and `locations`.
23. `batch_moves` — migration 037. Append-only transfers. `from_location_id` is nullable (first placement). Depends on `batches` and `locations`.
24. `historical_feedings` — migration 045. Depends on `operations`, and nullable `farms`, `feed_types` and `groups`.
25. `historical_animal_basis` — migration 045. Depends on `operations`, and nullable `farms`, `groups` and `animal_classes`.
26. `milk_pickups` — migration 051 (#449; schema 51 released 2026-11-25 in 03e0aa1, 051 applied). Depends on `operations` and `farms`.
27. `calf_milk_feedings` — migration 051 (#449; applied, schema 51 released). Depends on `operations`, `farms` and (nullable, ON DELETE SET NULL) `groups`.
28. `stored_feed_plans` — migration 052 (#436 / OI-0281, applied and released). Depends on `operations` and `farms`.
29. `stored_feed_plan_rows` — migration 052 (#436 / OI-0281, applied and released). Depends on `stored_feed_plans` (ON DELETE CASCADE). `amount_source` added by migration 055.
30. `stored_feed_plan_locks` — migration 055. Depends on `stored_feed_plans` (ON DELETE CASCADE) and `operations`.
31. `batch_nutritional_profiles`
32. `soil_tests`
33. `surveys`
34. `events` — **two-pass** because of self-referential `source_event_id`: pass 1 inserts with `source_event_id` set to `NULL`; pass 2 `UPDATE`s to set `source_event_id`.
35. `manure_batches`
36. `amendments`
37. `amendment_locations`
38. `manure_batch_transactions`
39. `npk_price_history`
40. `event_paddock_windows`
41. `event_group_windows`
42. `event_feed_entries` — nullable `source_location_id` (migration 037) references `locations`, which is earlier in this list. `location_id` remains the delivery paddock. Migration 043 (applied and released) adds nullable `feed_type_id` (→ `feed_types`), `return_batch_id` (→ `batches`) and `return_storage_location_id` (→ `locations`), all earlier in this list. `transfer_id` is a shared durable UUID token, not an FK, so it does not require two-pass restore. No table or position change.
43. `event_feed_checks`
44. `event_feed_check_items` — migration 043 (applied and released) adds nullable `feed_type_id` (→ `feed_types`). Same position.
45. `paddock_observations`
46. `survey_draft_entries`
47. `harvest_events`
48. `harvest_event_fields`
49. `animal_weight_records`
50. `animal_treatments`
51. `animal_bcs_scores`
52. `animal_breeding_records`
53. `animal_heat_records`
54. `animal_calving_records`
55. `animal_notes`
56. `animal_lactation_periods` — migration 063 (#612 / OI-0293 Part 2, applied 2026-12-05 and released with schema 64). Depends on `operations` and `animals`. Includes the connector look-only policy trio because `connector_can_save()` exists.
57. `grazing_seasons` — migration 077. Depends on `operations`.
58. `supplement_logs` — migration 077. Depends on `operations` and nullable `animals`, `groups` and `batches`; each referenced record must be in the same operation.
59. `certification_attachments` — migration 077. FK only to `operations`. Its polymorphic `subject_id` is checked on insert, so it comes after `batches`, `animals`, `animal_treatments`, `grazing_seasons` and `supplement_logs`. Metadata only.
60. `weight_refresh_runs` — migration 079 (Refresh past weights undo log). Depends only on `operations`. Applied on v2 prod Dec 27, 2026 (ledger `20261227182726 weight_refresh_runs`) and released with schema 79. CP-55 exports it and CP-56 inserts it after `certification_attachments`. The app never deletes a row. If `connector_can_save()` exists at apply time, 079 also adds the connector look-only policy trio.
61. `todos`
62. `todo_assignments`
63. `assistant_conversations` — migration 040: depends on `operations`, `onboarding_sessions`.
64. `assistant_transcript_turns` — migration 040: depends on `operations`, `assistant_conversations`. **Two-pass** for self-FK `corrects_turn_id`.
65. `voice_entry_attempts` — migration 040: depends on `operations`, `assistant_conversations`. **Two-pass** for self-FK `previous_attempt_id`.
66. `assistant_proposals` — migration 040: depends on `operations`, `assistant_conversations`, `voice_entry_attempts`.
67. `assistant_proposal_revisions` — migration 040: depends on `operations`, `assistant_proposals`. **Two-pass** for self-FK `superseded_by_id`.
68. `assistant_field_mappings` — migration 040: depends on `operations`, `voice_entry_attempts`, `assistant_proposal_revisions`, `assistant_transcript_turns`. **Two-pass** for self-FK `correction_predecessor_id`.
69. `assistant_review_cards` — migration 040: depends on `operations`, `assistant_proposal_revisions`.
70. `assistant_review_confirmations` — migration 040: depends on `operations`, `auth.users`, `assistant_proposal_revisions`, `assistant_transcript_turns`, `assistant_review_cards`.
71. `submissions`
72. `submission_field_states` — migration 040: depends on `operations`, `submissions`.
73. `submission_repro_steps` — migration 040: depends on `operations`, `submissions`.
74. `assistant_testing_consents` — migration 040: depends on `operations`, `auth.users`, `assistant_conversations`.
75. `assistant_testing_audio` — migration 040: depends on `operations`, `assistant_conversations`, `voice_entry_attempts`, `assistant_testing_consents`.
76. `offline_voice_notes` — migration 040: depends on `operations`, `assistant_conversations`, `voice_entry_attempts`, `assistant_execution_results`.

**Note on migration 066 (#437 P6f; applied to prod 2026-12-08 6:34:31 PM ET, §5.3 apply record).** 066 adds `operation_setup`, `operation_setup_items` and `operation_setup_cutover`. They are **not** placed in this insert/delete order because they are **not** in `BACKUP_TABLES` or the sync registry (§5.3, lifecycle brief §7): CP-55 does not export them and CP-56 does not insert or delete them. `operation_setup` and `operation_setup_items` reference `operations(id) ON DELETE CASCADE`, and a restore does not delete `operations`, so no ordering change follows.

**Note on migration 067 (#437 PR D Phase 2 D3a, OI-0313; APPLIED 2026-12-13 9:09:47 AM ET, and released by PR #731 at `54a8bcb6`; earlier merged held in #727 at `a4046eab`).** 067 includes the `plan` column and `operation_id` on `onboarding_file_mappings`, `onboarding_file_mappings` itself, and the `operation_setup` upload notice columns. 067 adds `onboarding_files` and `onboarding_file_mappings`, the private `onboarding-documents` bucket, and two `operation_setup` columns for the upload notice. The new tables and the bucket are **not** placed in this insert/delete order because they are **not** in `BACKUP_TABLES` or the sync registry (§5.3): CP-55 does not export them and CP-56 does not insert or delete them. `onboarding_files` references `operations(id)` ON DELETE CASCADE, `onboarding_file_mappings` references `onboarding_files` ON DELETE CASCADE and `operations(id)` ON DELETE CASCADE through its own `operation_id` (its `plan` jsonb column is part of the same table), and a restore does not delete `operations`, so no ordering change follows. The notice columns sit on `operation_setup`, which is already outside the backup set (note on 066 above).

**Note on migrations 068–081.** 068–070 add only excluded tables (§5.4). 075, 076 and 078 add columns to existing tables without foreign keys. 077 adds `grazing_seasons`, `supplement_logs` and `certification_attachments`, listed above after `animal_lactation_periods` and before `weight_refresh_runs` (079). 080 adds no foreign key. The eight server-authoritative assistant tables are omitted from this browser restore list; the importer also skips them (§5.4). Migration 081 (released; applied in production on 2026-12-30) adds only nullable `paddock_observations.trample_pct`; it changes no ordering.

**Note on `event_observations` removal (2026-04-20, OI-0113, migration 029).** The table was dropped after OI-0112 migrated every writer and OI-0119 migrated the last reader (DMI-8) to `paddock_observations`. Prior revisions of this list had `event_observations` at position 32 with `event_paddock_windows` as its parent; the drop removed that entry and renumbered positions 33–50 up by one. CP-56's 28→29 migration rule discards the key from older backups (`src/data/backup-migrations.js` entry 28).

**Verification rule.** During CP-56 implementation, Claude Code must cross-check this list against every `FOREIGN KEY` / `REFERENCES` clause in `supabase/migrations/*.sql`. If any FK points from a table to one that appears later in this list (an "upward" reference), the list is wrong and must be corrected in the same commit.

**Two-pass tables.** Any table with a self-referential nullable FK uses the two-pass pattern above. As of `schema_version` 81, these are `animals` (`dam_id`, `sire_animal_id`), `events` (`source_event_id`), `assistant_transcript_turns` (`corrects_turn_id`), `voice_entry_attempts` (`previous_attempt_id`), `assistant_proposal_revisions` (`superseded_by_id`) and `assistant_field_mappings` (`correction_predecessor_id`), matching `TWO_PASS_TABLES` in `src/data/backup-import.js`. When a new self-referential FK lands, flag it as impacting §5.3a and extend the two-pass list here.

**References to excluded tables.** `todo_assignments.user_id`, `todos.created_by` and `batch_adjustments.adjusted_by` reference `operation_members`, which is excluded from the backup (§5.4). `user_preferences.user_id`, `assistant_review_confirmations.actor_id` and `assistant_testing_consents.actor_id` reference `auth.users`. `offline_voice_notes.confirmed_execution_result_id` can reference the excluded `assistant_execution_results`. Restoring an operation into a Supabase project that does not already have the referenced rows will fail. This is accepted: backups are intended to restore into the same project or one where operation access has been re-provisioned first.

### 5.4 Tables Excluded

- **`operation_members`** — access control, managed per-Supabase-project, never in the backup.
- **`app_logs`** — diagnostic noise (A24). Grows unbounded. Not part of user data.
- **`release_notes`** — global published content, not per-operation.
- **Onboarding sessions and transcripts (065, Phase 1)** — `onboarding_sessions`, and `assistant_conversations` rows with a non-null `session_id` plus their `assistant_transcript_turns`, are left out of export, admin export, restore and the demo clone. See §5.3 and the #437 PR D brief §13 ruling 3.

- **Server-authoritative assistant tables (040)** — `assistant_session_checkpoints`, `assistant_execution_results`, `assistant_session_locks`, `assistant_billing_policies`, `assistant_billing_reservations`, `assistant_billing_usage`, `assistant_billing_settlements` and `assistant_restore_fences` (§5.3).
- **Connector tables (060)** — `connector_connections`, `connector_audit_events`, `onboarding_sessions`, `connector_calls`, `connector_confirm_tokens`, `connector_writes`, `connector_gaps`, `connector_weekly_summaries`, `connector_capture_optins`, `connector_capture_optin_log` and `connector_reviewers`, plus private `connector_private.gate_keys`.
- **Guided setup (066–068)** — `operation_setup`, `operation_setup_items`, `operation_setup_cutover`, `onboarding_files`, `onboarding_file_mappings`, `onboarding_drafts`, `onboarding_draft_imports` and `onboarding_draft_rows`.
- **Personal signup data (069–070)** — `user_profiles` (one row per person, not farm data) and `signup_alerts` (server only).
- **Migration-only temporary table (044)** — `unit_standards_044` exists only during migration 044 (`CREATE TEMP TABLE ... ON COMMIT DROP`).
- **Storage file bytes** — JSON backups carry metadata only. This includes `certification_attachments` files in the private `certification-attachments` bucket (§5.3).

`tests/unit/backup-migration-coverage.test.js` checks that every table in the migrations is both exported and restored, or is named as an exclusion above.

### 5.5 Column Serialization Rules

- **UUIDs:** serialized as lowercase canonical strings (`xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`).
- **Timestamps:** ISO 8601 UTC with `Z` suffix. Nanosecond precision is truncated to millisecond.
- **Dates:** `YYYY-MM-DD`.
- **Numerics:** JSON numbers. No quoting. NaN/Infinity are invalid and must not appear.
- **Enums:** lowercase string, matching the CHECK constraint exactly.
- **Booleans:** JSON `true`/`false`.
- **Nullable columns:** `null`, not omitted.
- **JSONB columns:** nested JSON object (not a stringified blob).
- **Arrays:** JSON arrays (e.g., `paddocks[]`, `assignedTo[]` — though most array-like v1 shapes are normalized in v2).

All values are stored in **metric** (V2_INFRASTRUCTURE.md §1.1). The backup is unit-system-agnostic; `operations.unit_system` is exported like any other column and controls display only.

**Client columns from migrations 042 and 043 (applied and released).** Released with compiled ceiling 44 (PR #56, `ce1c987d`, published 2026-11-11); they serialize under the ordinary rules above:

- `animal_breeding_records.sire_name` and `ai_bulls.epds` (042 / stamp 42): optional unstructured text. Preserve the exact entered text and JSON `null`. Do not parse, coerce, infer names from sire references, or invent trait structure. Older backups that omit the keys migrate missing fields to `null` without overwriting a supplied value.
- Pool contract columns (043 / stamp 43) on `event_feed_entries` and `event_feed_check_items`: `batch_id` becomes nullable on both; both gain `feed_type_id`, `unit_snapshot`, `weight_per_unit_kg_snapshot` and `dm_pct_snapshot`; entries also gain `kind`, `transfer_id`, `return_batch_id` and `return_storage_location_id`. `kind` values are `inventory_feeding`, `pool_carry` and `pool_removal`, or JSON `null` for a legacy row. `transfer_id` is a shared durable UUID token, not a cyclic entry FK. Return links are `return_batch_id` and `return_storage_location_id` (returned-feed batch option A). Preserve supplied values and links; default only absent keys to `null`. Inventory feedings and legacy (`kind` null) rows still require `batch_id`. The prior 042/043 apply gates are historical; 044 still requires Tim's explicit yes at the time plus a backup first.

**Columns and tables from migrations 045–080.** These serialize under the ordinary rules above, including the `text[]` certification columns from 076 and the JSONB fields of `weight_refresh_runs` from 079. `certification_attachments.storage_path` is exported as text; the file itself is not exported.

**Column (migration 081, released in the client; applied in production on 2026-12-30).** `paddock_observations.trample_pct` is part of released export and restore at schema 81. It serializes as a JSON number or `null`.

### 5.6 Export Procedure (CP-55)

1. **Online check.** Refuse export if the sync queue has pending writes or the app is offline. The backup must include the latest committed state; pending writes risk truncation. Show toast: "Sync pending — retry when sync completes."
2. **Resolve operation scope.** Backup contains the operation identified by the user's currently-selected operation. If a user belongs to multiple operations, the UI picks the active one implicitly; no operation picker in the export flow.
3. **Read from Supabase, not local store.** At released ceiling 44, unit reads filter to the operation’s customs on the server, excluding NULL-scope standards; order pages by unique ID. Export reads fresh from Supabase to ensure the backup reflects the server of record, not a stale local cache. A long-lived operation export may require pagination per table (1000 rows per page).
4. **Assemble envelope.** Fill `format`, `format_version` (currently `1`), `schema_version`, `exported_at`, `exported_by`, `operation_id`, `build_stamp`, `counts`, and each table's row array.
5. **Write & download.** Serialize with `JSON.stringify(envelope, null, 2)`. Create a blob, trigger download via hidden `<a download>`. Name per §5.2.
6. **Log the export.** `logger.info('backup', 'export complete', { operation_id, row_count, file_bytes })`. No app_logs row for the contents — only the event of exporting.
7. **Progress UI.** Show a progress sheet ("Exporting… 40%") that updates per table. For operations with >10,000 total rows, the export must not block the main thread; use `setTimeout` yields between tables.

### 5.7 Import Procedure (CP-56)

CP-56 detail lives here as the single source of truth. This section, together with §5.2, §5.3, §5.3a, §5.4, §5.5, §5.8, and §5.9, is the complete CP-56 specification. The `github/issues/cp-56-*.md` file is a thin pointer to this section.

1. **File validation.** Parse JSON. Reject if `format !== "gtho-v2-backup"`. Reject if `format_version` is greater than the current build's supported `format_version`. Reject if `schema_version` is greater than the current build's `schema_version`. All three reject paths show a clear error naming the mismatch and what to do (upgrade client, or use an older backup).
2. **Pending-writes gate.** Refuse import if the sync queue has pending writes or the app is offline. The wholesale replace would silently overwrite unsynced local work. Toast: "Sync pending — retry when sync completes." Same gate CP-55 uses on export (§5.6.1).
3. **Preview sheet.** Read `counts`, render preview: target operation name ("Replacing data in: {operations.name}"), export date (`exported_at` in operation timezone), exporter email, schema version, counts (farms, events, animals, batches, todos). Two buttons: `[Cancel]` and `[Replace All Data]` (red, `--danger`). Second tap on Replace triggers a second-step confirm: "This cannot be undone. Replace all operation data?" Only the second Yes proceeds.
4. **Auto-backup of current state** (the revert safety net). Before the destructive replace runs, CP-56 calls the CP-55 export path (§5.6) to produce a fresh backup of the current operation state and triggers a browser download with the name `gtho-v2-auto-backup-before-restore__{operation-slug}__{YYYY-MM-DD_HHmm}__schema-v{N}.json`. If the auto-backup export fails for any reason (network, CP-55 refusal, download blocked), CP-56 halts with a clear error — the import does not proceed without a safety net. A toast confirms: "Saved a backup of your current data to Downloads as {filename}." See §5.7a for the full revert mechanism rationale.
5. **Migrate the imported backup forward if needed (before step 4 and any fence/mutation, per §5.7b).** If `backup.schema_version < current.schema_version`, apply `BACKUP_MIGRATIONS` (§5.9) in order — one function per version bump. After the chain, assert `backup.schema_version === current.schema_version` before continuing. If any migration is missing for a required `from_version`, refuse with a clear error naming the gap.
6. **Wholesale replace — transaction strategy.** Client-side per-table replace, in FK-dependency order per §5.3a, with halt-on-first-failure. Iterate §5.3a bottom-to-top for deletes, then top-to-bottom for inserts:
   - **Deletes:** iterate §5.3a **bottom-to-top**. For each table, `DELETE FROM {table} WHERE operation_id = $1` (for `operation_id`-scoped tables) except `operations` and `operation_members`, which are not deleted. Every operation-scoped user-data table has a direct `operation_id` column per Design Principle #8 — no indirect queries through parent FKs are needed.
   - **Inserts:** iterate §5.3a **top-to-bottom**. For each table, insert backup rows in batches of up to 500 rows per `POST`. Self-referential tables (§5.3a — the six tables listed there) use the two-pass pattern: pass 1 inserts with self-FKs `NULL`; pass 2 issues `UPDATE` statements to set them.
   - **Operations:** restore updates only `name`, `timezone`, `currency`, `unit_system`, `schema_version` and `updated_at`, plus `archived` and `certification_standards` when the backup carries a non-null value. An empty `certification_standards` array clears the current standards. Pre-076 backups restore `certification_standards` as an empty array if the field is absent. The target's `id` and `created_at` are not changed.
   - **On any failure**, halt immediately. Log `logger.error('backup', 'import failed', { stage, table, error })`. Do not attempt to continue with subsequent tables.
   - **Units:** skip deletes; custom-only ID UPSERT after typed preflight, grouped by present-column set (§5.7b). Standards are never restored or overwritten. Unit parity counts only target-operation customs and accepts a superset because extra target customs remain unchanged. Below ceiling 44, unit writes/parity are skipped.
   - No atomicity across tables. The auto-backup file from step 4 is the rollback mechanism.
7. **Re-seed local store.** After the last successful insert, call `store.hydrate()` to reload state from Supabase into local memory. All subscribers re-render.
8. **Post-import parity check.** Compare `counts` in the imported backup against post-import row counts in Supabase for each counted table (farms, events, animals, batches, todos). Also compare `backup.tables[t].length` against post-import row counts for every other table in §5.3a. Operation-scoped tables use `WHERE operation_id = $1` for counting. At ceiling 44 units count only operation customs and permit actual ≥ expected (target extras are retained); below 44 unit parity is skipped. On mismatch, surface a report sheet listing per-table expected vs actual, and instruct the user: "Import verification failed. Your pre-import backup is saved in Downloads as {filename} — import that file to return to your prior state."
9. **Log the import.** `logger.info('backup', 'import complete', { operation_id, row_count, migrations_applied })` on success. Error paths log via `logger.error('backup', 'import failed', { stage, ... })`.
10. **Progress UI.** Non-blocking progress sheet names the current phase and table: `Validating` → `Saving current data (auto-backup)` → `Migrating (vN → vM)` → `Replacing data ({table})` → `Refreshing` → `Verifying`. Phase label is visible throughout.

### 5.7a Revert Mechanism (Design Decision)

The revert safety net for CP-56 is an **auto-downloaded pre-import backup file**, not an in-app stash.

**How revert works.** If a user wants to undo an import — either because the post-import parity check failed, because the imported data turned out to be wrong, or because they changed their mind — they import the auto-backup file that CP-56 downloaded to their disk in step 4 above. There is no in-app "Revert" button. Revert = "Settings → Import backup → pick the `gtho-v2-auto-backup-before-restore__…` file."

**Why not localStorage / IndexedDB / Supabase side table.** A pre-import snapshot of a real operation routinely exceeds localStorage's ~5 MB per-origin quota. IndexedDB solves size but adds a second durable-storage surface to maintain. A Supabase side table would require schema, RLS, retention policy, and cleanup — a meaningful build for a recovery path that is rarely exercised. The auto-downloaded file reuses the CP-55 export code, has no size limit, is durable across browser-data wipes, and gives the user explicit ownership of their recovery path.

**Tradeoffs accepted.** The user sees two downloads in quick succession (auto-backup, then any other artifact the session produces). The preview sheet copy warns of this explicitly. The user is responsible for not deleting the auto-backup file before they are confident the new import is good. After 30 days or whatever their own retention habits are, the file is their responsibility.

**Failure mode.** If CP-56 cannot produce the auto-backup (sync queue pending, offline, download blocked, disk full), it halts before the destructive replace. The import does not proceed without a safety net — this is a hard rule. The user sees a clear error and can retry after resolving the underlying issue.

### 5.7b Units 044 preflight and custom-only restore (OI-0216)

PR #55 merged at `6d5893ab` on 2026-11-11. **Migration 044 was applied 2026-11-11 at 9:54 AM ET** (migration ledger 20261111145401) after Tim's 9:52 AM ET yes and a pre-044 SQL/JSON table backup, and the compatible ceiling-44 client (PR #56, `ce1c987d`) was published in the same session (`b2026-11-11.1457-ce1c987`). Production stamp is 44. This contract describes released behavior, not permission for a live restore.

Before auto-backup, the assistant restore fence, self-link detachment or any domain mutation: verify staged columns for the compiled version, clone the backup, run its forward chain, reject foreign scope, then complete read-only unit preflight. The caller's backup object is not mutated on failed classification. Target unit reads are paginated in unique-ID order. Known target standard IDs are removed from the unit write plan; references must resolve to a target standard or an incoming custom. Unknown/foreign references, duplicate IDs, same-name/different-ID conflicts, archived-name reservations and ownership errors fail closed. Identity is never inferred from names.

Build fresh payloads allowing only `id`, `operation_id`, `name`, `archived`, `created_at`, `updated_at`. Validate UUIDs and target ownership, nonempty NFC-normalized names, boolean-or-null archive, and non-null calendar-valid explicit-zone ISO timestamps when supplied (microseconds/offsets retained). Reject unknown columns rather than forwarding them. These unit-specific rules override §5.5/§5.8 generic omission, timestamp and extra-column rules. Missing optional metadata stays absent; explicit false/null remain supplied values.

At ceiling 44, the membership-checked read-only `unit_restore_id_conflicts` RPC detects RLS-hidden UUID conflicts and PostgreSQL-native `lower(btrim(name))` conflicts before mutation. **Accepted residual N2:** an accepted member can learn one bit about whether a supplied foreign unit UUID exists. No names, owners or contents are returned. This bounded existence oracle is accepted, not zero disclosure. App NFC/trim/lower and DB collation are not byte-identical; server checks remain authoritative.

Units are explicitly never deleted. UPSERT only validated custom payloads by `id`, before all dependent products/amendments/treatments. Group by identical sets of present columns **before** 500-row batching: omitted metadata stays out of that request's conflict UPDATE column list, preserving existing values; minimally specified new rows use DB defaults (`defaultToNull: false`). Explicit metadata wins. Customs absent from the backup remain unchanged; standards are never written. Non-unit restore semantics remain unchanged.

Invalid unit inputs fail before any mutation. This is **not** full transactional restore: later network failures, concurrent catalog changes and unrelated invalid domain rows can still leave a partial restore. The auto-backup is still the recovery mechanism. Full transactional restore is open, unscheduled OI-0217; no server transaction interface is invented here. FA-30's guarded server write function is cancelled, not implemented by the read-only preflight RPC.

### 5.8 Missing-Table and Missing-Column Handling

- **Missing table in backup** (because it did not exist at export time): CP-56 treats it as an empty array. No error.
- **Missing column in a row** (because the column was added after export): CP-56 uses the column's default per V2_SCHEMA_DESIGN.md. Non-nullable columns without a default cause a per-row error surfaced in the import report.
- **Extra table in backup** (because the table was removed between export and import): CP-56 drops the extra table silently, logs a warning. A migration function registered for that version bump can re-home the data if needed.
- **Extra column in a row** (because the column was removed): dropped silently.
- **Renamed column:** the migration function for the version bump that did the rename maps old name → new name explicitly. Backups taken before the rename transform through the migration; the raw JSON keys never match the post-rename schema without it.

### 5.9 Migration Chain Registry

`src/data/backup-migrations.js`:

```
export const BACKUP_MIGRATIONS = {
  // from_version → transform(backup) → backup at next version
  // Example (no entries yet because CP-55 is the first version):
  // 14: (b) => { b.tables.whatever.forEach(r => r.new_field = defaultValue); b.schema_version = 15; return b; },
};
```

When the schema next changes, the diff flags "CP-55/CP-56 spec impact" and a migration entry is added here in lockstep. The initial CP-55 export ships with `schema_version = 14` (latest migration number applied as of 2026-04-13) and an empty `BACKUP_MIGRATIONS`. The live registry in `src/data/backup-migrations.js` has grown with later applied migrations; the empty example above is historical.

**Compiled ceiling versus written files.** The released importer's restore and write ceiling is the compiled `RELEASED_SCHEMA_VERSION` (81 on 2027-01-01, with `HELD_SCHEMA_VERSIONS = []`; also exposed as `CURRENT_SCHEMA_VERSION` in the importer), not the highest file in `supabase/migrations/`. File presence is not proof of live server compatibility or of a raised restore ceiling.

**042 / 043 / 044 backup steps — released with compiled ceiling 44 (042/043/044 applied):**

- `BACKUP_MIGRATIONS[41]` (41→42, FA-10b / migration 042): for `ai_bulls.epds` and `animal_breeding_records.sire_name`, default only absent keys to `null` and preserve supplied values. Advance both the envelope `schema_version` and each `operations.schema_version` to 42.
- `BACKUP_MIGRATIONS[42]` (42→43, FA-26 / migration 043): on `event_feed_check_items` and `event_feed_entries`, default only absent identity, conversion, kind, transfer and return fields (including an absent `batch_id`) to `null` and preserve supplied values and links. No grouping, backfill or history rewrite. Advance envelope and operations stamps to 43.
- `BACKUP_MIGRATIONS[43]` (43→44 / migration 044): `migrateUnitBackup` uses the exact legacy-ID map, never names, to rewrite child references in treatments/amendments/products. Drop known fixed/legacy standard rows by ID; assign all remaining old unit rows to the backup operation as customs and normalize names. Unknown IDs with standard-equivalent names fail preflight rather than being remapped. Advance envelope and operations stamps to 44. This step is released with ceiling 44.

These steps are released at compiled ceiling 44 (PR #56). The importer still rejects higher operation stamps, mislabeled payloads that contain unreleased columns, and — while the ceiling is below 43 — batchless `event_feed_entries` or `event_feed_check_items` rows, as well as any requested stamp above the released ceiling. All of those refusals must happen before auto-backup, fence, delete or insert. A well-formed older backup that still has `batch_id` on every feed entry and check child can be migrated forward in a future 43-compatible release: preserved `batch_id`, new columns defaulted to `null`, and the 043 check constraints satisfied. Rows that lack both `batch_id` and the new identity fields fail closed on insert.

**Later backup steps (45→80, all released).** Each step also advances the envelope `schema_version` and every `operations` row to the target version. Column defaults fill only absent keys and preserve supplied values; table defaults add an empty array only when the table is missing.

| Step | Backup change |
|------|---------------|
| 44→45 | Adds empty `historical_feedings` and `historical_animal_basis`. |
| 45→46 | Adds `animals.confirmed_bred_date` = NULL. |
| 46→47 | Adds `farm_settings` pregnancy-check thresholds: since exposure 35 (cattle), 25 (sheep), 25 (goat); post-calving 45, 30, 30. |
| 47→48 | Adds `farm_settings` return-to-cycle days: cattle 45, sheep 25, goat 25. |
| 48→49 | Adds `farm_settings` season defaults: January 1 to December 31. |
| 49→50 | Adds `farm_settings.include_archived_locations_in_metrics` = true. |
| 50→51 | Adds empty `milk_pickups` and `calf_milk_feedings`, dairy defaults on `farm_settings`, and `groups.is_milking` = false. |
| 51→52 | Adds empty `stored_feed_plans` and `stored_feed_plan_rows`. |
| 54→55 | Adds empty `stored_feed_plan_locks`, `batches.include_in_budget` = true and `stored_feed_plan_rows.amount_source` = `herd`. |
| 60→61 | Adds `farm_settings.connector_share_member_names` = false. |
| 61→62 | Adds `todos.assign_to_all` = false. |
| 62→63 | Adds empty `animal_lactation_periods`. |
| 64→65 | Removes onboarding transcripts and strips `session_id` (§5.3). |
| 74→75 | Adds `batches.supplier` = NULL. |
| 75→76 | Adds the 076 columns: `operations.certification_standards` and `animals.disqualified_standards` = [], all others NULL. |
| 76→77 | Adds empty `grazing_seasons`, `supplement_logs` and `certification_attachments`. |
| 77→78 | Adds the three `farm_settings.unweaned_adg_*_kg_day` columns = NULL. |
| 78→79 | Adds empty `weight_refresh_runs`. |
| 79→80 | Stamp only; does not copy assistant gaps into Feedback. |
| 52→54, 55→60, 63→64, 65→74 | Stamp only. |

**80→81 (released).** `BACKUP_MIGRATIONS[80]` adds `paddock_observations.trample_pct` = NULL where absent. Schema 81 is released in this tree; the released importer refuses backups newer than 81.

### 5.10 Security & Privacy

- Backups contain PII (user email, farm addresses if stored, animal identifiers, veterinary notes). The export triggers a download to the user's device; it is not automatically uploaded anywhere.
- The UI warns before export: "This file contains your full operation data including animal records and notes. Store it somewhere private."
- There is no in-app backup history or cloud backup storage in CP-55/CP-56. Users manage files themselves. A cloud backup feature is a Phase 3.5+ consideration.
- `exported_by.email` is included for provenance. If this is later determined to be a leak vector (e.g., sharing backups between users), replace with `user_id` only in a future `format_version` bump.

### 5.11 Schema Version Stamping

The live server stamp lives in `operations.schema_version` (column `INTEGER NOT NULL DEFAULT 1`) and advances when a migration actually runs. CP-55 reads that operation stamp into the backup envelope. CP-56 uses the envelope and operation stamps to select the migration chain.

**File presence is not application, and it is not a restore or write ceiling.** As of 2027-01-01, production is at stamp 81: the newest production ledger entry is #71, `20261230134231 paddock_observation_trample_pct` (applied 2026-12-30, 8:42:31 AM ET). The compiled `RELEASED_SCHEMA_VERSION` on main is 81 (`CURRENT_SCHEMA_VERSION` in the importer). Migration 081 (`081_paddock_observation_trample_pct.sql`, adding `paddock_observations.trample_pct`) is **released in this tree** (`RELEASED_SCHEMA_VERSION = 81`, `HELD_SCHEMA_VERSIONS = []`) and was applied on prod on 2026-12-30. File presence alone still proves neither server compatibility nor released client support for any later migration.

**Writer rule (Design, 2026-11-11; implemented in [PR #56](https://git.sarnford.com/Homelab/GTHO-v2/pulls/56)):** For existing operations, only migration SQL and CP-56 restore write `operations.schema_version`. Ordinary operation updates, cached writes, queue replay and Push All omit it, so a stale cached stamp cannot lower the server stamp. New-operation creation is the initialization exception: stamp at the compiled ceiling, not the old default 14. CP-55 refuses export if the operation stamp is missing; do not substitute a guessed stamp. This client writer rule is not a DB-level monotonicity guarantee: OI-0218 tracks a later never-decrease guard, unscheduled, with no SQL now.

A future 042-compatible release also requires an independent successful read-only zero-row column proof for `ai_bulls.epds` and `animal_breeding_records.sire_name` before any restore or stamp 42; the 041 RPC proves only 041. A future 043-compatible release requires the same proof for both the prerequisite 042 columns and all 043 columns. Ceiling 44 additionally proves both unit `operation_id` columns through `STAGED_COLUMNS[44]`, without removing earlier manifests. Operation stamps and the 041 RPC alone never prove these shapes. The 040/041 restore fences remain in force. Reject requested stamps above the released ceiling. Advance the compiled release only after Tim's separate approval, backup, apply and live column, policy and history verification for that step.

**Pre-CP-55 data.** Migration `015_schema_version_stamp.sql` added `operations.schema_version` (default 14). CP-55 refuses to export an operation whose stamp is missing.

### 5.11a Schema Version Bump Convention

**Rule: "always do it, no judgment calls."** Every new migration file must:

1. **End with `UPDATE operations SET schema_version = N;`** where N is the migration number. This stamps the DB. No exceptions — even migrations that only add an index or tweak a constraint bump the version.
2. **Add a `BACKUP_MIGRATIONS` entry** in `src/data/backup-migrations.js`. If the migration does not change the shape of backup data, add a no-op entry that just ticks the version: `N-1: (b) => { b.schema_version = N; return b; },`. If it does change shape (new column, renamed field, new table), add the actual transform.
3. **If the migration adds a table or FK**, update §5.3 (table list) and §5.3a (FK-dependency ordering) in this file.

**Why "always":** "Sometimes" requires Claude Code to make a judgment call about whether a particular migration needs a bump or a registry entry. Judgment calls are where things get missed. The cost of a no-op migration entry is one line of code. The cost of a missed entry is a broken backup chain that nobody notices until a user tries to restore.

**Enforcement:** CLAUDE.md "Code Quality Checks" item #6 repeats this rule. It is verified before every commit.

**Client release (042, 043, 044).** All three are applied and released at compiled ceiling 44 (2026-11-11). The SQL file, the stamp inside that file, and the matching `BACKUP_MIGRATIONS` entry are still written in lockstep. The compiled restore and write ceiling stays at the last compatible release (80 as of 2026-12-29) until Tim approves, a backup is taken, the migration is applied and verified, and a coordinated release raises the ceiling. A runtime or localStorage flag must not opt an unapplied schema into writes or restore.

### 5.12 Round-Trip Test

Every new migration adds a round-trip test in `tests/unit/backup-roundtrip.spec.js`:

1. Build a seeded state at `schema_version = N` (fixture JSON).
2. Export. Assert every included table, every column, every row present and byte-equal to expected.
3. Import the just-exported backup on a clean state. Assert the state matches the original seed.
4. Import a backup fixture at `schema_version = N-1`. Assert the migration chain runs and final state matches the expected post-migration seed.

This test is the canary for "did we forget to flag an export/import spec impact?" — if a schema change lands without updating §5.3 and the test fixture, the round-trip fails.

### 5.13 CP-55 acceptance addendum (migrations 042 and 043)

Migrations 042, 043 and 044 are applied (production stamp was 44 when 044 was applied on 2026-11-11 after a backup and Tim's yes), and their client writes/restore were released at compiled ceiling 44 (PR #56, published 2026-11-11). This addendum does not authorize a live export, restore, or new-shape consumer release.

After a verified compatible release, `exportOperationBackup` serializes `ai_bulls.epds` and `animal_breeding_records.sire_name`, and all nullable pool identity, conversion, kind, transfer and return fields and links, through the existing table arrays without changing the table set, exclusions, FK order or `format_version`. Round-trip punctuation, blanks as `null`, supplied `null`, and legacy absent fields. No live export or restore was run for this docs sync. Pool replay and forms, linked carry and returned-batch transactions, batchless report visibility, and real form-to-record acceptance remain pending beyond this contract-groundwork shape; this addendum does not claim the pool feature is complete.

### 5.14 CP-56 acceptance addendum (migrations 042 and 043)

Migrations 042, 043 and 044 are applied (production stamp was 44 when 044 was applied on 2026-11-11 after a backup and Tim's yes), and their client writes/restore were released at compiled ceiling 44 (PR #56, published 2026-11-11).

Verify absent-only defaults and supplied-value preservation in the staged 41→42 and 42→43 steps, envelope and operations stamps, and that a legacy restore into a still-41-compatible release is unchanged because the held steps do not run. Fail closed before auto-backup, fence, delete or insert for unsupported stamps, new-column or batchless payloads in a falsely older envelope, or missing live columns when a raised ceiling would restore the new shape. At the time, the compiled ceiling was to stay at 41 until the coordinated post-apply release; these migrations are now released. A future 43-compatible restore of a well-formed older backup must preserve existing `batch_id` values and default only absent new fields to `null`. This addendum covers those nullable fields, links and fail-closed gates; it does not claim pool feature implementation is complete.

---

*End of document. For data schemas see V2_SCHEMA_DESIGN.md. For code patterns see V2_APP_ARCHITECTURE.md. For formulas see V2_CALCULATION_SPEC.md. For UX flows see V2_UX_FLOWS.md.*
