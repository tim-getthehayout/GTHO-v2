# MODULE_MAP — where code lives in `src/`

**Owner:** GTHO Design. **Built from:** the `src/` tree on Forgejo `main` `d019fdc1` (2026-12-29, after the Animals and `main.css` splits). Descriptions come from each folder's or file's own header comment, its exports, or its `DOCS_MAP.md` row. **Use:** find the folder a change belongs in before editing. Which docs describe each area is in [`DOCS_MAP.md`](DOCS_MAP.md). Update this map in the same pull request that adds, moves or splits a folder listed here.

## Entry and shared modules

| Path | What lives there |
|---|---|
| `src/main.js` | Application entry point: boot sequence, routes, sync triggers. |
| `src/data/store.js` | The store: state, actions (validate → mutate → persist → queue sync → notify), window splits, `getGroupCurrentFarm()`. |
| `src/data/custom-sync.js`, `sync-adapter.js`, `sync-queue-fold.js`, `write-order.js`, `unacked.js`, `sync-registry.js` | Sync to Supabase: push adapter, per-row write order, unacked marks. |
| `src/data/pull-remote.js` | Pulls remote data and merges it into the store; `getLastPulledAt()`. |
| `src/data/local-storage.js`, `cache-scope.js`, `supabase-client.js`, `supabase-pagination.js` | Local cache and write journal, cache-scope guard, Supabase client, pull paging. |
| `src/data/schema-release.js` | Compiled schema ceiling `RELEASED_SCHEMA_VERSION` and `HELD_SCHEMA_VERSIONS`. |
| `src/data/schema-columns.js` | Which columns are released at the current ceiling. |
| `src/data/backup-export.js`, `backup-import.js`, `backup-migrations.js`, `unit-backup.js`, `unit-restore-payload.js` | Backup export and restore (CP-55 / CP-56) and the backup migration chain. |
| `src/data/release-notes.js` | Plain-language "What's new" release notes, newest first. |
| `src/data/v1-migration.js`, `one-time-fixes.js`, `current-placement.js`, `push-all.js`, `log-flush.js`, `onboarding-held-state.js`, `onboarding-transcripts.js`, `unit-references.js` | v1 migration, one-time fixes, current placement, "Resync to server", log flush, guided-setup held state and transcripts, unit references. |
| `src/entities/*.js` | One file per table (kebab-case matching the table name): `FIELDS`, `validate()`, `toSupabaseShape()`, `fromSupabaseShape()`. |
| `src/calcs/` | Registered calculation formulas; `register-all.js` imports every module that calls `registerCalc()`. |
| `src/utils/calc-registry.js`, `calc-catalog.js` | Calculation registry and its catalog metadata. |
| `src/ui/dom.js` | DOM builder `el()`, `text()`, `clear()`. No `innerHTML`. |
| `src/ui/sheet.js`, `router.js`, `toast.js` | Sheet lifecycle, hash router, toasts. |
| `src/ui/header.js`, `sync-indicator.js`, `build-stamp.js` | App header (farm picker, sync, build stamp, user menu), shared sync-state icon and health snapshot, build stamp. |
| `src/ui/dmi-chart.js`, `explicit-observation-time.js` | DMI chart and explicit observation time. |
| `src/utils/` | `logger.js`, `units.js` / `units-core.js` / `unit-standards.js` / `feed-units.js` (metric internally, display converted), `date-utils.js`, `date-format.js`, `preferences.js`, `farm-scope.js`, `layout.js`, `theme.js`, `form-values.js`, `geo.js`, `geo-import.js` (parses boundary files from FieldMargin and peers into named polygons), `csv.js`, `escape-html.js`, `session-range.js`, `hay-harvested-format.js`. |
| `src/i18n/` | `t()` and locale files. |
| `src/pwa/` | `update.js` (update prompt), `banner.js`, `whats-new.js` ("What's new" dialog and "App updated" notice). |
| `src/platform/node-crypto-browser.js` | Browser stand-in for Node crypto. |
| `src/styles/` | App CSS, split into 20 slices (see below). |

## Feature folders (`src/features/`)

| Folder | What lives there |
|---|---|
| `amendments/` | Amendment entry with NPK preview and multi-paddock distribution; manure, NPK prices, soil tests, reference tables. |
| `animals/` | Animals screen: filter chips, groups, animal list, sheets. Split into subfolders (see below). |
| `assistant/` | In-app assistant: `client/` (panel, conversation, voice, push-to-talk, offline notes), `server/`, entry review, farm reads, artifacts. |
| `auth/` | Auth screen (login, signup, password reset, change password), boot gate, first load, invite claim, recovery, Turnstile. |
| `cert/` | Reusable certification attachments, fields and helpers. |
| `connector/` | Farm connector: `server/` (`gtho-mcp` tools, named reads, writes, provisioning), approve and review pages, Connected assistants, Assistant activity, share toggle, table catalog and rules. |
| `dashboard/` | Home screen: stats, view toggle, group and location cards, tasks, survey draft, weaning nudge; `home-dmi.js`, `home-npk.js`. |
| `dev-mode/` | Dev Mode shelf: audit, unit audit, logs, schema tools. |
| `events/` | Events screen (calendar and list view), move and place wizards, close, sub-move, window edits, event start; `rotation-calendar/`, `list-view/`. |
| `feed/` | Feed screen: feed types, batches, delivery, feed checks, pools, stored-feed plan and forecast. |
| `feedback/` | Feedback screen (admin view for managing submissions). |
| `field-mode/` | Field mode home: configurable tiles, event picker, interactive tasks. |
| `harvest/` | Harvest flow and harvest land. |
| `health/` | Animal health sheets: BCS, breeding, calving, heat, treatment, weight, reference tables. |
| `locations/` | Location, soil-test, survey and feed-type sheets, location card, land-use label. |
| `map/` | Farm map (Map view of Locations & Rotation): paddocks, drawing, FieldMargin import (`import-sheet.js`, `imported-*.js`), heat and bale-fed layers. |
| `milk/` | Dairy milk page (`#/milk`), milk calcs, dairy visibility. |
| `observations/` | Pre-graze, post-graze and survey observation cards. |
| `onboarding/` | Onboarding wizard and guided setup: `client/` (chat, cards, draft UI, uploads) and `server/` (`gtho-onboarding` handler, drafts, driver loading, uploads). |
| `profile/` | Signup hardening: profile gate card, form, prompt, rules, store, regions. |
| `reports/` | Reports hub and reports (DMI, stored feed, hay harvested, nutrient balance, certifier packet, map data). |
| `settings/` | Settings screen: farm settings, preferences, account, member management, sync status, backup, calculations, seasons, dairy, certification standards. |
| `surveys/` | Survey screen: create, draft entries, commit to observations. |
| `todos/` | Todos screen, cards, sheet, visibility. |

## `src/features/animals/` after the split

`index.js` is a thin entry (57 lines) that re-exports the same five public names: `renderAnimalsScreen`, `openGroupSheet`, `openClassesManager`, `findAnimalChildRecords`, `openAnimalSheet`. `tests/unit/animals-index-split.test.js` guards the structure and import cycles. `tests/helpers/animals-split-source.js` reads the split files together for tests that used to read `index.js`.

| Path | What lives there |
|---|---|
| `state/animals-state.js` | Shared screen state (`unsubs`, the group, species, class and status filters, `cullsSelected`, `missingWeightFilter`, `searchQuery`, archived toggles, `sortColumn`, `sortAsc`, `animalSheet`) with a setter for each. |
| `screen/animals-screen.js` | `renderAnimalsScreen`: setup, subscriptions, re-render. |
| `screen/animals-actions-bar.js` | `createAnimalsActionsBar`: the actions bar and batch weights button. |
| `filters/animal-filter-header.js` | `createAnimalFilterHeader`: group filter cards and the filter header. |
| `filters/animal-filter-pipeline.js` | `createAnimalFilterPipeline`: applies the group, species, class and other filters. |
| `list/animal-list.js` | `createAnimalList`: the animal list and "showing" line. |
| `groups/groups-list.js`, `group-sheet.js`, `split-group-sheet.js` | Groups list (`createGroupsList`), `openGroupSheet`, `openSplitGroupSheet`. |
| `managers/classes-manager.js`, `treatments-manager.js`, `ai-sires-manager.js` | Classes, treatments and AI sires managers. |
| `weights/group-weights-sheet.js` | `openGroupWeightsSheet`. |
| `reproduction/preg-check-settings-dialog.js` | `openPregCheckSettingsDialog`. |
| `forms/animal-sheet.js` | `openAnimalSheet`: sheet setup, notes and certification, cull section, save controls. |
| `forms/animal-identity-fields.js`, `animal-weight-fields.js`, `animal-dam-fields.js`, `animal-sire-fields.js` | Section builders for the animal sheet: `buildAnimalIdentityFields`, `buildAnimalWeightFields`, `buildAnimalDamFields`, `buildAnimalSireFields`. |
| `forms/save-animal.js` | `saveAnimal`. |
| `detail/animal-detail-sections.js` | `buildAnimalDetailSections`. |
| `detail/animal-removal.js` | `findAnimalChildRecords`, delete, archive and restore from Edit Animal. |
| Top-level files | `animal-label.js`, `backfill-calving-records.js`, `birth-flow.js`, `calving-sync.js`, `cert-capture.js`, `class-species-filter.js`, `composite.js`, `cull-sheet.js`, `dam-assignment.js`, `empty-group-prompt.js`, `lactation-actions.js`, `lactation-ui.js`, `preg-worksheet.js`, `refresh-past-weights-sheet.js`, `split-heads.js`, `unweaned-adg.js`, `unweaned-adg-sheet.js`. |

The `.farmId` grep contract in `AGENTS.md` covers `index.js` and every split folder above.

## `src/styles/` slices

`main.css` is only the 20 ordered `@import` lines. **Never reorder the imports or the slices**: the cascade depends on the original order. Put a new rule in the slice whose section it belongs to, at the position the cascade needs. `tests/helpers/main-css-source.js` rebuilds the full CSS for tests that read `main.css`. Each boundary's blank separator line sits at the start of the next slice, so no slice ends with a blank line.

| Slice | Main sections (from its section comments) |
|---|---|
| `01-tokens-base.css` | Design tokens, dark mode tokens, reset, form controls. |
| `02-shell-layout.css` | App shell, sheets, desktop grid layout, sidebar. |
| `03-auth-buttons-forms.css` | Auth overlay, buttons, cards. |
| `04-onboarding-settings-lists.css` | Wizard, species grid, review card, Settings, sync status, filter pills, type badges. |
| `05-groups-animals-events.css` | Group cards, class rows, animal table, search bar, event list and cards. |
| `06-observations-dashboard.css` | Observation fields, member management. |
| `07-header.css` | Header bar, farm picker button, build stamp, What's new. |
| `08-menus-bottom-nav-shell.css` | Farm picker overlay and menu, user menu, farm chips, mobile bottom nav. |
| `09-dashboard-todos-banners.css` | Dashboard stats, metric cells, view toggle, group cards, tasks. |
| `10-calendar-locations.css` | Rotation calendar header strip, toolbar, legend. |
| `11-calendar-scroll-rows.css` | Calendar scroll owner, scroll rail, sub-move connectors. |
| `12-calendar-grid-blocks.css` | Calendar grid, paddock column, timeline, ticks, today line, past blocks. |
| `13-calendar-sidebar-events.css` | Calendar sidebar, empty state, Events list view, mobile events screen. |
| `14-backup-animals-filters-feedback.css` | Export and import backup, V1 card, badge and button styles, Animals filter header. |
| `15-map.css` | Map view. |
| `16-assistant-preg-worksheet-connector.css` | Assistant push-to-talk, preg-check worksheet, Connected assistants. |
| `17-certifier-print-setup-chat.css` | Certifier audit packet, print pagination, event feed history, setup chat panel. |
| `18-reports-milk.css` | Reports hub Phase 1, Milk page. |
| `19-feed-plan-guided-chat.css` | Stored-feed plan card, forecast, scorecard, guided setup chat. |
| `20-reports-hub-sheets-weights.css` | Reports hub landing, bottom sheets (More, App version, Sync status), mobile Map controls drawer, Refresh past weights, Calf Weight Adjust. |
