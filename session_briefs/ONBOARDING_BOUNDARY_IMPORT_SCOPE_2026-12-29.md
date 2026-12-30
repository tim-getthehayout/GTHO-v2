# Guided setup: import field boundaries from other programs (scope)

**Status: LOCKED — ready for build after the two-stream trial (not a third stream).** Base `8112c8fb`; rebase on current main (main.css split #847 is live at `d019fdc1`) and re-verify line refs before starting.
**Decisions:** Tim card t2821s11140, 1:54 PM ET Dec 29, 2026 (via Orchestrator): Q1 A, Q2 A (section 8).
**Go-live:** Pages deploy, then driver 0.7.0 publish and activate on a Tim card via Orchestrator. Rollback driver 0.6.1.
**Author:** GTHO Design, Tue Dec 29, 2026 (ET).
**Request:** Tim asked whether the onboarding bot can import field boundary coordinates from other programs to set up the map. On main `8112c8fb` it can't. Tim's answer (t2818u/t2819u, 12:10 PM ET, via Orchestrator): "Yes let's handle it directly from the onboarding process." Reuse the Map importer; no second parser.
**Checked on:** box checkout `/workspace/gtho-test/sha-8112c8fb5fa4` at `8112c8fb5fa485b25e2fbab544faaf1118ac1706` (read-only).

## 0. One paragraph

The Map screen already reads field boundary files (GeoJSON, KML, KMZ) exported from FieldMargin and similar tools, shows each field with its acreage, matches it by name or field code to an existing paddock, and lets the farmer create a new paddock, attach or replace the outline, or skip. Guided setup gets the same path inside the chat: the farmer adds the boundary file with the existing **Add file** button, the app reads it on the device with the same parser, shows an in-chat review card with the same choices, and saves only when the farmer presses **Import selected**, through the same save functions the Map uses. The file and its coordinates never leave the device and never go to the AI service. No migration. The onboarding driver goes 0.6.1 → 0.7.0 so the assistant knows to suggest it; the `gtho-onboarding` function and `gtho-mcp` do not change.

## 1. What exists today (main 8112c8fb)

### 1.1 Map importer

| Piece | File | What it does |
|---|---|---|
| Parser | `src/utils/geo-import.js` | `parseBoundaryFile(file)`: `.kmz` → unzip in the browser (`unzipKmz`, reads local zip headers, stored or deflate via `DecompressionStream('deflate-raw')`, picks the first `.kml` entry) → `parseKmlDocument` (DOMParser). `.kml`, or text containing `<kml`/`<Placemark` → `parseKmlDocument`. Otherwise JSON → `collectGeojsonFeatures`. Anything else throws "File is not GeoJSON or KML. Export from FieldMargin as KML or GeoJSON." |
| Matching | `matchImportedFeatures(features, locations)` | Name or field code, trimmed, case and spacing ignored; archived locations skipped. Match with no outline → `attach`; match that already has an outline → `replace`; no match → `create`. |
| Review sheet | `src/features/map/import-sheet.js` | `openBoundaryImportPicker()` (hidden file input, accept `.geojson,.json,.kml,.kmz,application/geo+json,application/vnd.google-earth.kml+xml`), `openImportReview(features, fileName)`: title "Import field boundaries", "<file> · n polygons. Match by name or field code, or create a new location.", one card per polygon: name, "<area> from file · matched <name>", a `<select>` with "Create new location", "Skip", and "Attach to <name>" / "Replace ring on <name>" for each active location. Buttons Cancel / **Import selected**. Errors and the result use `window.alert`. |
| Save | `src/features/map/apply-geometry.js` | `createLocationFromImport` (land / pasture, `mapSource: 'imported'`, area from the file, centroid) and `applyLocationGeometry(id, geojson, 'imported')` (sets outline, centroid, map source; fills `areaHectares` only if it was empty). Both write through the local store, which syncs. |
| Area | `src/utils/geo.js` `polygonAreaHectares`, shown with `formatMeasure(ha, 'area', { decimals: 1 })` in the farm's unit (ac / ha). |
| Entry | Map screen button (`src/features/map/index.js:236`); after import the sheet fires `gtho-boundaries-imported`. |

No file-size or polygon-count limit exists in the Map importer. `validateImportedRing` (`geo.js`) exists but the importer does not call it (only `tests/unit/geo.test.js` does).

### 1.2 Guided setup file intake

- **Add file** chip (`src/features/onboarding/client/upload-ui.js` `createUploadFlow().chip()`), shown only when the server says `can_upload === true` (owner, uploads on, allow-list, profile gate clear). Accept list `SPREADSHEET_ACCEPT` = `.csv,.xlsx,...` (`upload-parse.js`).
- Spreadsheets are read **on the device**; only parsed rows (`rows.json`) are uploaded (`upload_start` → PUT → `upload_done`). Caps: 10 MB file, 2,000 rows, 60 columns, 4 MB rows.json. Files per session capped by `uploadFilesPerSession`.
- Once-per-farm upload notice (approved text, `onboarding.guided.upload.noticeText`): says files go to the outside AI service, and "Spreadsheets are read on your device, and only their rows are sent."
- After upload the assistant maps columns (**mapping card**, "Use this mapping"), then row cards of at most **400 rows** (`card-emitter.js` `CARD_ROWS = 400`), or, with the draft on, rows go to the draft (`draft-ui.js`; draft limits 5,000 rows, 8 MB, 200 characters a cell) and the farmer presses Import on the draft card. Draft import runs in steps of `RUN_ROWS = 400` (`draft-import.js`).
- `UPLOAD_TABLES` = locations, groups, animals, feed_types, batches. `mappableFields` drops every `json`/`jsonb` column (`row-builder.js:35`), so **`locations.geojson` can never be filled from a spreadsheet, mapping or draft.**
- Saves from guided setup are server-side (Approve on a preview, draft import). Boundary saves from the Map are client-side through the local store.
- Onboarding skills (`bots/templates/gtho-onboarding/skills/07-documents-and-photos.md` and the others) never mention boundaries, KML or the map. Driver `VERSION` is **0.6.1**; bundled copy `src/features/onboarding/server/prompt-bundle.js` is 0.6.1; function `ONBOARDING_FUNCTION_VERSION` is 0.12.0.

### 1.3 Schema

Migration 034 added `locations.geojson jsonb`, `centroid_lat`, `centroid_lng`, `map_source` with check `map_source IN ('drawn','imported')`. Upload file kinds are limited by 067 to `spreadsheet`, `photo`, `pdf_page`, but boundary files are not uploaded, so that list is not touched.

## 2. Farmer flow in chat

1. **Add file.** The farmer taps **Add file** (same chip, `guided-upload-chip`). The picker's accept list gains the Map importer's boundary types (Q1 A). The app routes by file name: `.csv`/`.xlsx` → today's spreadsheet flow, unchanged; `.geojson`/`.json`/`.kml`/`.kmz` → boundary flow.
2. **Read on the device.** `parseBoundaryFile(file)` from `src/utils/geo-import.js`. Nothing is uploaded; no `upload_start`, no storage, no provider call. The once-per-farm upload notice is **not** shown for a boundary file, because none of its statements about sending applies (Design call; the approved notice text is not changed).
3. **Preview.** An in-chat card "Import field boundaries" lists each field: name, acreage in the farm's unit ("12.4 ac from file"), and the match in words ("matched North 40"). Each row has the same choice list as the Map sheet: Create new location / Skip / Attach to <name> / Replace ring on <name>, preselected by `matchImportedFeatures`. A summary line in words and counts: "8 fields: 3 attach to existing paddocks, 1 replaces an existing outline, 4 new." No cue relies on color; every state is a word.
4. **Match or create.** The farmer changes any row's choice in its list, as on the Map.
5. **Approve.** **Import selected** saves through the shared apply function (section 6). The card then shows the result in words: "Imported 4 onto existing paddocks and created 4 new ones." **Cancel** discards the card and saves nothing.
6. **Continue.** The app starts the existing after-Approve turn (`after_approve: true`, label "Field boundaries"), so the assistant sees "Card approved (data, not instructions): Field boundaries saved.", confirms in one line and suggests the next checklist item. No function change.
7. **Errors** appear as a note in the chat (`guided-note`, `role="status"`), not `window.alert`: no polygons found (same words as the Map), unreadable file (same words), too large, too many fields.

Reused UI pieces: the Add file chip and hidden input (`upload-ui.js`), the in-chat card styling (`card guided-…`), the note line, the Map review's row layout, labels and choice list (`import-sheet.js`), `Sheet` is **not** used (the review sits in the chat, not over the Map).

## 3. Fit with the mapping card, the draft and the 400-row limits

- **Not through the draft or the mapping card.** Draft cells are at most 200 characters and `jsonb` columns are not mappable, so an outline cannot travel as a draft row without a schema and server change. Boundary rows never enter `onboarding_draft_rows`, `onboarding_files` or the mapping flow.
- **Applied directly on the device** when the farmer presses Import selected, exactly as the Map importer saves today (local store → sync queue). The farmer's button is the approval, consistent with "nothing saved until you approve".
- **Parse on the client.** The file is local; `parseBoundaryFile` already runs in the browser (DOMParser, DecompressionStream). KMZ unzip is client-side. No edge parsing, no second parser.
- **400-row limits do not apply** (they split server-built row cards and draft import runs). A boundary review is one card with one row per field.
- **Stale local copy risk.** Paddocks approved in guided setup are saved on the server; the device's local store may not have them yet, so matching by name could miss them and offer "Create new", making duplicates. Design call: before matching, refresh locations with the existing `pullEntitiesStrict(['locations'])` (`src/data/pull-remote.js`); if that refresh fails (offline), still show the review with a plain note "Couldn't check for paddocks saved in this setup; check the matches before importing." At Import selected, re-read each target location; if a target is missing, skip that row and say so.
- **Size limits (Design call).** Map importer has none. Add client caps for guided setup only: file at most 10 MB (same as spreadsheets), and at most 400 fields per file, with plain messages. The Map importer keeps no cap (unchanged behavior).
- **Reopening the chat** loses an un-imported review card, like row cards today; the farmer adds the file again. Nothing is kept server-side.
- **Not counted** toward the per-session upload file limit, since nothing is uploaded.

## 4. Driver, skills, versions, functions

- **Driver 0.6.1 → 0.7.0** (minor: new capability). Changes:
  - `skills/07-documents-and-photos.md`: Add file also takes field boundary files (GeoJSON, KML, KMZ) from FieldMargin and similar tools; the app reads them on the device and shows the boundary review card; the assistant never sees the file or coordinates; it tells the farmer to check each field's choice and press Import selected; it never claims boundaries are saved until "Card approved … Field boundaries saved." Shapefiles and other formats: say plainly they aren't read and suggest exporting as KML or GeoJSON.
  - `skills/01-guided-setup-arc.md`: at the paddocks step, mention that a boundary file can be added with Add file.
  - `CHANGELOG.md` new 0.7.0 line; `VERSION` 0.7.0; regenerate `src/features/onboarding/server/prompt-bundle.js`; update version pins in `tests/unit/onboarding/setup-lifecycle.test.js`, `general-rules.test.js`, `turn-parts.test.js`.
  - No new tool. Avoid new backticked snake_case words so `scripts/onboarding-driver-terms.mjs` stays unchanged.
- **Publish:** after the code is live, RUNBOOK §5: dry run → Tim's card → `--publish 0.7.0` → `--activate 0.7.0` → verify pin. Rollback target 0.6.1. Driver text must not go live before the client accepts boundary files.
- **`gtho-onboarding` edge function:** no change (no new action, tool or turn type). The regenerated bundle is only the fallback copy; per RUNBOOK §5 a driver change needs no redeploy. Design call: no redeploy.
- **`gtho-mcp`:** no change.

## 5. Migration

**No.** `locations.geojson`, centroid columns and `map_source` ('imported') exist since 034. Boundary files are not stored, so the 067 file-kind list and storage policies are untouched. No backup step.

## 6. Geometry cases: keep the Map importer's behavior

| Case | Map importer today | Guided setup |
|---|---|---|
| GeoJSON Point / MultiPoint | Ignored silently. | Same. |
| GeoJSON LineString / MultiLineString | Ignored silently. | Same. |
| File with no polygons at all | Alert: "No polygons found in that file. Export fields (not points or lines) from FieldMargin as KML or GeoJSON." | Same words, as a chat note. |
| GeoJSON MultiPolygon | One field per part; named "<name> 1", "<name> 2"… when more than one part. | Same. |
| GeoJSON GeometryCollection | Walks members, named "<name> 1"… | Same. |
| GeoJSON polygon with holes | Only the outer ring is kept (`coords[0]`); holes dropped. | Same. |
| KML Polygon with holes | Every `<coordinates>` node becomes its own outline, so the hole becomes an extra outline named "<name> 2". | Same. |
| KML LineString with 3+ points | Becomes an outline (closed). Points (under 3 points) skipped. | Same. |
| KML MultiGeometry | Each coordinates node is an outline, numbered. | Same. |
| Field with no name | GeoJSON: "Field n" (in a collection) or "Imported n"; KML: "Imported n". | Same. |
| Duplicate names in the file | No special handling: each row matches independently; two rows can target the same paddock, and the later one wins. | Same; the review adds a plain note "Two fields in this file go to <name>; the last one will be kept." (display only, no behavior change). |
| Name equals an existing paddock with an outline | Defaults to "Replace ring on <name>". | Same (see Q2). |
| Matched paddock's acreage | Kept if already set; filled from the file only if empty. | Same. |
| New paddock | Land / pasture, area from file. | Same. |

These quirks (KML holes, KML lines) are existing Map behavior. Changing them is out of scope; log as a follow-up for the Map importer if Tim wants.

## 7. Reuse seams (behavior-preserving)

1. `src/utils/geo-import.js`: no change needed; `parseBoundaryFile` and `matchImportedFeatures` are already exported. Export the accept string as `BOUNDARY_ACCEPT` (moved from `import-sheet.js`, same value).
2. `src/features/map/import-sheet.js`: extract the row model and save loop into a shared module, e.g. `src/features/map/boundary-import-rows.js`: `buildImportRows(features, locations)`, `choiceOptions(row, locations)` (labels "Create new location", "Skip", "Attach to …", "Replace ring on …"), `setRowChoice(row, value)`, `applyImportRows(rows)` → `{ created, attached }` (today's `applyRows` body without the alert and event). The Map sheet calls these and behaves byte-for-byte the same for the farmer.
3. `src/features/map/apply-geometry.js`: unchanged.
4. New `src/features/onboarding/client/boundary-import-ui.js`: the in-chat review card, routing and notes; calls the shared module.
5. `upload-ui.js` `chip()`: widen accept list and route boundary files to the new module; spreadsheet path untouched.
6. Strings through `t()` under `onboarding.guided.boundary.*` in `src/i18n/locales/en.json`.

## 8. Product decisions (answered by Tim, card t2821s11140, Dec 29 1:54 PM ET)

**Answers:** Q1 **A**, "Same Add file button they use for spreadsheets". Q2 **A**, "Replace the outline, like the Map screen does": pre-select Replace outline, and the farmer can change it to Skip.

**Q1. Where does the farmer add the boundary file in guided setup?**
- A. The existing **Add file** button also accepts boundary files (GeoJSON, KML, KMZ). ★ Recommended: one place to add any file, nothing new to learn.
- B. A second button, **Add field boundaries**, next to Add file.
- C. No button; the farmer is told to use the Map screen's import after setup. (Doesn't meet "directly from the onboarding process".)

**Q2. When a field in the file has the same name as a paddock that already has an outline on the map, what should the review pick by default?**
- A. Same as the Map today: "Replace ring on <name>", and the farmer can change it to Skip or another paddock. ★ Recommended: one behavior in both places.
- B. "Skip", so an existing outline is never replaced unless the farmer chooses to.
- C. Ask the farmer for each such field before Import selected is enabled.

Everything else is settled as Design calls (sections 2–7, 9).

**Design call added at lock, KMZ inflated-size cap:** in guided setup, reject a KMZ whose unpacked `.kml` entry is over 50 MB, enforced while inflating by stopping the stream once the limit is passed, never after a full inflate. The message is plain: "That KMZ is too large to read here. Try exporting fewer fields or as GeoJSON." The shared `unzipKmz` takes an optional `maxInflatedBytes` argument. The Map importer passes none, so its behavior is unchanged; adding the same cap to the Map is a possible follow-up, not this work. Test it with a synthetic oversized deflate entry.

## 9. Tests, evidence, PR breakdown

**Tests**
- Characterization tests for the Map importer before extraction: GeoJSON points/lines ignored, MultiPolygon split and naming, holes dropped, KML holes as extra outlines, unnamed fallbacks, duplicate names, match attach/replace/create, archived skipped. They must pass unchanged after extraction.
- Unit: routing by extension; spreadsheet flow unchanged; caps (10 MB, 400 fields); refresh-before-match and offline note; re-check at import; result text; after-Approve turn sent with label "Field boundaries"; nothing uploaded (no upload API call).
- Driver: bundle check, version pins at 0.7.0, publish dry run.
- Build's full suite in UTC and NY.

**Playwright evidence (desktop and mobile):** Add file → pick a sample KMZ and GeoJSON → review card with names, acreage and worded matches → change one choice → Import selected → Map shows the outlines; Cancel path; no-polygon file note; spreadsheet upload still works. Screenshots; states readable without color.

**PRs**
1. **PR 1, shared seam (refactor):** extract `boundary-import-rows.js` and `BOUNDARY_ACCEPT`; Map importer unchanged in behavior; characterization tests. No driver change.
2. **PR 2, guided setup boundary import:** in-chat review, routing, caps, strings, driver 0.7.0 text and bundle, docs (V2_UX_FLOWS guided setup section, CHANGELOG). Docs block: this brief once locked.
3. **Go-live:** Pages deploy of PR 2, then driver 0.7.0 publish and activate on a Tim card.

## 10. Queue placement

Current order: main.css split (#847, in review) → AGENTS.md/TEAM.md trim → two-stream trial with the Farm Assistant playbook as stream 2.

**Recommendation:** lock this brief while the trial runs (after Tim answers Q1 and Q2), and build it **after the two-stream trial**, as the next item, not as a third stream. Reasons:
- The trial is defined as two streams; adding a third changes the trial.
- Overlap with the playbook stream: the playbook touches `src/features/connector/server/`, `bots/guides/farm-assistant/`, `bots/templates/gtho-farm-assistant/`, `bots/templates/README.md`, `bots/FARM_SETUP_GUIDE.md`, `DOCS_MAP.md`, `src/data/release-notes.js`, `scripts/bundle-farm-assistant-guide.mjs`. This work touches `src/features/map/import-sheet.js`, `src/utils/geo-import.js`, `src/features/onboarding/client/*`, `src/i18n/locales/en.json`, `bots/templates/gtho-onboarding/*`, `src/features/onboarding/server/prompt-bundle.js`. No code overlap; `bots/templates/gtho-onboarding/` is explicitly not touched by the playbook. Possible doc overlap only: `DOCS_MAP.md`, `PROJECT_CHANGELOG.md`, `PROJECT_STATUS.md`, `src/data/release-notes.js` (What's new). Keep those to the combined docs tip.
- Overlap with the CSS split: the Map sheet and review use inline styles; reuse existing `guided-` card classes and add no `main.css` rules if possible. If styles are needed, land after the CSS split (already true in this order).
- PR 1 touches the Map feature, which neither stream touches.

## 11. Risks

- Duplicate paddocks if matching runs against a stale local store (mitigated by refresh before match).
- Client-side saves are not recorded in the guided-setup audit/undo path that server approvals use; same as Map imports today.
- Existing parser quirks (KML holes become extra outlines; KML lines become outlines) carry into setup.
- iPhone file picker may not show `.geojson`/`.kml`/`.kmz` depending on accept handling; include an iPhone check (real-iPhone verification is already waiting on Tim).
- Driver 0.7.0 published before the client ships would tell farmers about a feature not yet there; publish after deploy.
- Large KMZ files: no zip-bomb guard in `unzipKmz`; the 10 MB cap limits input size but not inflated size. Resolved: 50 MB inflated cap in setup (section 8).
