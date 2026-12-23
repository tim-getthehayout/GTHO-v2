# OI-0318 · OI-0319 · OI-0320 — Guided setup polish (build brief, rev 1, 2026-12-23)

**Status:** **READY FOR BUILD. 0 open questions.** Design ruling: build **OI-0318 only**. **Close OI-0319 and OI-0320 as superseded by D3-M1** (the editable draft table, migration 068, released Dec 14, 2026), with no code or SQL change.
**Queue:** Item #3 of Tim's unpaused queue, `t2592u`, Dec 23, 2026, 6:57 AM ET: *"Let's do the young stock and the rest you listed afterwards except for 0221 …"*. Orchestrator listed it as "Guided setup polish (OI-0318, OI-0319, OI-0320): plain labels on upload cards, write-once frozen plan, confirm perf".
**Inspected:** `/workspace/forgejo-gtho-v2` at `main` `43fcb58ce109a6fbfa114bcf7fb2f79eeb5e4a94` (`git log -n 2`: `43fcb58c` docs, `ce63de46` OI-0359). Read only. No app code edited, nothing committed or pushed.
**Step 1 rules applied:** docs bundled in the code PR, one branch for this stream (Rule 5); open questions settled before ready-for-build (Rule 5); block only on a real user-facing bug, failed gate or wrong shipped doc (Rule 4).

---

## 1. Verdict per item

| Item | OPEN_ITEMS status today | Live state at `43fcb58c` | Verdict |
|---|---|---|---|
| **OI-0318** plain labels on upload cards | OPEN, follow-up, not built | **Still valid, and wider than filed.** The mapping card still shows raw field names. Since D3-M1 went live, the **draft table headers** also show raw field names. | **BUILD** (client only) |
| **OI-0319** frozen card plan write-once | OPEN, "follow-up for D3-M1", not built | **Superseded.** With the draft on, confirm never writes a plan (it writes `plan: null`), and nothing a farmer sees reads `plan`. | **CLOSE as superseded**, no SQL |
| **OI-0320** `freezePlan` quadratic at confirm | OPEN, small perf follow-up, not built | **Superseded.** `freezePlan` only runs on the D3a card path, which the draft path replaced. | **CLOSE as superseded**, no code |

**OI-0354 conflict:** none. OI-0354 (Dec 20–21) shipped the Settings assistant link and Farm Assistant guide (5A, #767) and the 60-day guided-setup window (5B, #768/#769, migration 071). It did not touch upload cards, mappings, `plan` or `freezePlan`. None of the three items is partially shipped.

---

## 2. Why OI-0319 and OI-0320 are superseded (code facts)

The draft table (D3-M1, 068) was released on Dec 14, 2026 (`PROJECT_CHANGELOG.md`, 2026-12-14 entry). `src/data/schema-release.js:25` `RELEASED_SCHEMA_VERSION = 72`; 68 is released and not held, so `isOnboardingDraftReleased()` is true and `draftOn = uploadsOn && draftReleased` (`src/features/onboarding/server/handler.js:200`).

- **Confirm fills the draft, not cards.** `upload_mapping_confirm` → `mappingConfirm` (`src/features/onboarding/server/upload-actions.js:139–153`): when `draftReleased`, it returns `fillFromMapping` (`:143`) **before** `freezePlan`. `fillFromMapping` (`:186–193`) sets `status: 'confirmed', plan: null` (`:191`).
- **The client shows the draft.** `src/features/onboarding/client/upload-ui.js:408`: `if (reply.draft) { appendDraft(reply.draft); return; }`. Row cards (`renderRowCard`) are only reached from `reply.cards`.
- **`freezePlan`** (`src/features/onboarding/server/upload-files.js:144–163`) is called only at `:145`, on the D3a path. So the quadratic step (OI-0320) never runs live.
- **`plan`** is read only by `planOf` (`upload-files.js:173–177`), used by `buildCard` and by `upload_update_card` (`upload-actions.js:168`). `upload_update_card` is sent only from a rendered row card (`upload-ui.js:378`, `:392`). With the draft on, no row card is produced for mappings confirmed after Dec 14. An owner who writes `plan` by direct REST can at most make `upload_update_card` return an old-style row card to their own session. That card still needs Approve, and `bulk_insert` still validates. Nothing is saved without the farmer's Approve. This is the same "acceptable today, owner-only" risk the OI already records, and it is now off the farmer's path.
- Mappings confirmed on the D3a path between Dec 13 and Dec 14 belong to sessions that have since ended or expired (30-day file retention is counted from session end; the rows are server state).

**Ruling:** closing both is a Design call, not a product decision. It removes the SQL change OI-0319 would need, so there is **no migration, no apply card and no Tim card**. Do **not** delete the D3a card code in this PR. Removing dead code is out of scope and would be a separate cleanup item if wanted.

If a later change turns the D3a card path back on (draft off), reopen OI-0319 and OI-0320. Record that in both OPEN_ITEMS sections.

---

## 3. OI-0318: current live state

**Mapping card:** `renderMappingCard` in `src/features/onboarding/client/upload-ui.js:67–118`.
- `:65` `const fieldLabel = (field) => (field === 'group' ? t('onboarding.guided.upload.field.group') : field === 'date_joined' ? t('onboarding.guided.upload.field.dateJoined') : columnLabel(field));`
- Used for the column list (`:72`), constants (`:74`) and examples (`:77`).

**Label source today:** `columnLabel` in `src/features/onboarding/client/preview-card.js:41–45` looks up `COLUMN_LABEL_KEYS` (`:13–36`). That map holds **Settings columns only**, plus `storage_location` → "Stored at". For every upload field (`tag_num`, `birth_date`, …) it falls back to `return column`, the raw name. So the card shows "Tag → `tag_num`", "Born → `birth_date`". Unchanged since D3a (`96e02c06`).

**Draft table (new since the OI was filed):** `src/features/onboarding/client/draft-ui.js:190` `const label = (c) => (kinds.get(c) ? columnLabel(c) + ' (' + unitLabel(…) + ')' : columnLabel(c));`, used for the headers at `:191`. Columns come from the row values and refs (`:185`), plus the pseudo fields `group`, `date_joined` (animals) and `storage_location` (batches) (`:186`). Result: headers such as `tag_num`, `birth_date`, `group`, `date_joined`. Only `storage_location` is plain ("Stored at").

**Already plain (no change):**
- D3a row cards: `describeUploadRow` / `describeUploadCard` (`src/features/onboarding/client/card-template-render.js:775–817`) render from the card templates, e.g. "Tag 101" (`tests/unit/onboarding/card-template-render.test.js:172`). They are not shown live while the draft is on.
- Approve/preview cards: template-rendered.
- The mapping card's "added to notes" / "not kept" targets.

**Upload fields that need labels** (from `mappableFields(table, 72, {draft: true})`, `src/features/onboarding/server/row-builder.js:26–43`, evaluated on the identical `ce63de46` checkout):

| Table | Fields |
|---|---|
| locations | `farm_id`, `name`, `type`, `land_use`, `area_hectares`, `field_code`, `soil_type`, `forage_type_id`, `capture_percent`, `archived`, `centroid_lat`, `centroid_lng`, `map_source` |
| groups | `name`, `color`, `archived_at`, `is_milking` |
| animals | `class_id`, `tag_num`, `eid`, `name`, `sex`, `birth_date`, `weaned`, `weaned_date`, `notes`, `active`, `cull_date`, `cull_reason`, `cull_notes`, `confirmed_bred`, `is_bulk`, `bulk_head_count`, `confirmed_bred_date`, `group`, `date_joined` |
| feed_types | `name`, `category`, `unit`, `dm_pct`, `n_pct`, `p_pct`, `k_pct`, `default_weight_kg`, `cutting_number`, `forage_type_id`, `harvest_active`, `archived` |
| batches | `feed_type_id`, `name`, `batch_number`, `source`, `quantity`, `remaining`, `unit`, `weight_per_unit_kg`, `dm_pct`, `cost_per_unit`, `purchase_date`, `notes`, `archived`, `include_in_budget`, `storage_location` |

---

## 4. Build contract: OI-0318

**One PR**, branch e.g. `fix/oi-0318-upload-plain-labels`. Client only.

### 4.1 One shared label source
- Add **one** shared helper, e.g. `uploadFieldLabel(table, field)` in a small client module (or exported beside `columnLabel` in `preview-card.js`). `upload-ui.js` (mapping card: columns, constants, examples) and `draft-ui.js` (draft headers) both use it. Delete the local `fieldLabel` in `upload-ui.js:65`.
- The helper needs the table, because `name` and `type` mean different things per table. `renderMappingCard` has `mapping.table`; the draft sheet has `state.table`.
- Lookup order: table-specific label → shared label → `columnLabel(field)` (keeps Settings labels and "Stored at") → the raw field name as the last fallback. The last fallback must never throw.
- Keep the draft header unit suffix exactly as today: `label + ' (' + unitLabel(kind, system) + ')'`.
- Every label goes through `t()` with a key in `src/i18n/locales/en.json`. Reuse an existing key when its text fits. Add new keys under `onboarding.guided.upload.field.` only where no existing key fits. Do not change existing keys' text.

### 4.2 Locked labels (Design)
Use the app's own form labels. Sentence case as shown.

| Field | Label | Existing source |
|---|---|---|
| `tag_num` | Tag # | `animal.tagNum` |
| `eid` | EID | `animal.eid` |
| `name` (all tables) | Name | `animal.animalName` / `feed.feedTypeName` |
| `sex` | Sex | `animal.sex` |
| `birth_date` | Birth date | `animal.birthDateShort` |
| `class_id` | Class | `animal.class` |
| `group` | Group | `onboarding.guided.upload.field.group` |
| `date_joined` | Date joined | `onboarding.guided.upload.field.dateJoined` |
| `weaned` | Weaned | new key |
| `weaned_date` | Weaning date | `animal.weanDate` |
| `confirmed_bred` | Confirmed bred | `animal.statusConfirmedBred` |
| `confirmed_bred_date` | Confirmed bred date | `animal.confirmedBredDateLabel` |
| `active` | Active | `animal.active` |
| `cull_date` | Cull date | new key |
| `cull_reason` | Cull reason | new key (the cull sheet's `animal.cullReason` is just "Reason") |
| `cull_notes` | Cull notes | `animal.cullNotes` |
| `is_bulk` | Group composite | `animal.kindComposite` |
| `bulk_head_count` | Head count | `animal.bulkHeadCount` |
| `notes` | Notes | `animal.notes` |
| `type` (locations) | Type | template `records.locations.add` label "Type" |
| `land_use` | Land use | `location.landUse.label` |
| `area_hectares` | Area | template "Area" (the unit suffix or the units line gives ha/acres) |
| `field_code` | Field code | `location.fieldCode` |
| `soil_type` | Soil type | `location.soilType` |
| `forage_type_id` | Forage type | `location.forageType` / `feed.forageType` |
| `capture_percent` | Manure capture % | `location.capturePercent` |
| `farm_id` | Farm | `onboarding.farmLabel` |
| `centroid_lat` | Latitude | new key |
| `centroid_lng` | Longitude | new key |
| `map_source` | Map source | new key |
| `archived` / `archived_at` | Archived | `unitCatalog.archived` |
| `color` | Color | `animal.groupColor` |
| `is_milking` | Milking group | template `records.groups.add` |
| `category` | Category | `feed.category` |
| `unit` | Unit | `feed.unit` |
| `dm_pct` | Dry matter | template "Dry matter" |
| `n_pct` / `p_pct` / `k_pct` | N % / P % / K % | `feed.nPct` / `feed.pPct` / `feed.kPct` |
| `default_weight_kg` | Default weight per unit | `feed.defaultWeight` |
| `cutting_number` | Cutting # | `feed.cuttingNumber` |
| `harvest_active` | Harvest active | `feed.harvestActive` |
| `feed_type_id` | Feed type | `feed.batchFeedType` |
| `batch_number` | Batch # | `feed.batchNumber` |
| `source` | Source | `feed.batchSource` |
| `quantity` | Quantity | `feed.batchQuantity` |
| `remaining` | Remaining | `feed.batchRemaining` |
| `weight_per_unit_kg` | Weight per unit | `feed.batchWeightPerUnit` |
| `cost_per_unit` | Cost per unit | `feed.batchCostPerUnit` |
| `purchase_date` | Bought | template `records.batches.add` |
| `include_in_budget` | Include in budget and forecast | `feed.batchIncludeInBudget` |
| `storage_location` | Stored at | `onboarding.guided.draft.storedAt` (unchanged) |

If an existing key's text differs only in capitalisation from this table, use the key as it is. Do not add a duplicate key.

### 4.3 Not in scope
Server, edge function, model prompt/template (`bots/templates/gtho-onboarding`, `VERSION` 0.6.0 stays), driver, SQL, schema, D3a row-card code, draft editing behaviour, layout or colours.

---

## 5. Schema / migration / redeploy impact

- **No migration.** Latest migration on `main` is `072_connector_batch_transfer.sql`. `RELEASED_SCHEMA_VERSION = 72` and `HELD_SCHEMA_VERSIONS` unchanged. No `operations.schema_version` change.
- **No edge redeploy.** No `gtho-onboarding` or `gtho-mcp` code changes. The change ships with the normal Pages deploy after merge. No go-live card.
- **Coordination with OI-0355 F1–F3 PR 1** (held migration `073_connector_batch_atomics.sql`) and the youngstock bundle (OI-0356–0358, no migration): **no numbering collision**, because this PR adds no migration. Files touched are disjoint (client onboarding UI + i18n + tests + docs). Rebase on `main` before review if either lands first. If a future change reopens OI-0319 with SQL, its number is the next free one after `073` (so `074` if `073` is taken).

---

## 6. Tests and screenshots

**Unit (vitest):**
1. New test: for every table in §3, every field from `mappableFields(table, 72, {draft: true})` gets a label from `uploadFieldLabel` that is **not** the raw field name and contains no `_`. This guards against new mappable fields falling back to raw names.
2. Mapping card (`tests/unit/onboarding/upload-d3a.test.js` or a new file): an animals mapping "Tag → tag_num", "Born → birth_date", a constant, and examples render "Tag #", "Birth date", etc. Assert no `tag_num`/`birth_date` text in the card.
3. Draft table (`tests/unit/onboarding/draft-ui.test.js` or new): animals draft headers show "Tag #", "Group", "Date joined"; a batches draft shows "Stored at" unchanged; a unit column keeps its " (kg)"/" (lb)" suffix.
4. Existing upload, draft and preview-card tests stay green. `bundle-onboarding-cards --check` and `bundle-onboarding-prompt --check` stay clean (no template change expected).

**Full suite:** Build runs `run-pr.sh` on the PR head. These are not zone-sensitive changes, so one zone is enough unless CI says otherwise.

**Playwright screenshots (UI change):** mapping card and draft table, before and after, at desktop width and phone width (390 px), light mode. Use a fixture or mocked guided-setup session with an animals file (Tag, Born, Group columns) and a batches file with "Stored at". Attach them to the PR or link them.

---

## 7. Docs bundled in the PR

- This brief as `session_briefs/OI-0318_0320_GUIDED_SETUP_POLISH_2026-12-23.md`.
- `OPEN_ITEMS.md`: OI-0318 → built in this PR (then live after merge). OI-0319 and OI-0320 → **CLOSED: superseded by D3-M1 (068 released Dec 14, 2026)**. Add the §2 reason and the "reopen if the D3a card path returns" note. Update the index rows at `:87–89`.
- `PROJECT_STATUS.md` and `PROJECT_CHANGELOG.md`: one line each.
- Release notes / What's new: none needed (small wording polish inside guided setup).
- PR docs block: `Docs: session_briefs/OI-0318_0320_GUIDED_SETUP_POLISH_2026-12-23.md (bundled in this PR)`.

---

## 8. Open questions

**0 open questions. READY FOR BUILD.** The labels reuse the app's existing form wording (§4.2). Closing OI-0319 and OI-0320 follows from the released draft table and needs no product choice.
