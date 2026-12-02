# DOCS_MAP — code area → base-doc sections

**Owner:** GTHO Design (OI-0231). **Built from:** the `src/`, `supabase/`, `scripts/` and `.github/` tree on Forgejo `main` `b4cb9335`, 2026-11-18. **Updated** 2026-11-18: OI-0230 PR 1 as-built verified against PR #82 `d22e004`; `src/data/unacked.js` joins the sync row. New briefs carry Q1–Q6 locks; server guards remain specs, not applied.
**Use:** a PR that changes a file under a mapped area either updates the listed doc section(s) or says in its description `Docs unaffected because …` (the rule is in `AGENTS.md` → "Docs map rule"). The most specific row wins; a file in several rows owes all of them. A new top-level area or feature folder needs a row here in the same PR.
**Upkeep:** GTHO Design re-checks this map in the monthly docs drift check (OI-0231) and adds rows when the tree changes. Briefs listed are the current specs that extend a base section until their content is folded in.

Abbreviations: **ARCH** = `V2_APP_ARCHITECTURE.md`, **INFRA** = `V2_INFRASTRUCTURE.md`, **UX** = `V2_UX_FLOWS.md`, **DS** = `V2_DESIGN_SYSTEM.md`, **CALC** = `V2_CALCULATION_SPEC.md`, **SCHEMA** = `V2_SCHEMA_DESIGN.md`, **MIG** = `V2_MIGRATION_PLAN.md`.

## Data and sync layer

| Code area | Docs | Briefs |
|---|---|---|
| `src/data/store.js` (actions, `persistMutation`, durable writes, `mergeRemote`, window splits, snapshot) | ARCH §4.1–§4.6; ARCH §5.2 (conflicts, pull merge) | `SYNC_DURABILITY_2026-11-18.md` (OI-0230), `WINDOW_INTEGRITY_2026-11-17.md` (OI-0226) |
| `src/data/custom-sync.js`, `sync-adapter.js`, `write-order.js`, `unacked.js` (OI-0230 PR 1, as-built PR #82 `d22e004`: per-row unacked marks, `_sync_unacked`) | ARCH §5.1, §5.2, §5.4; INFRA §3.5, §9 | `SYNC_DURABILITY_2026-11-18.md`, `SYNC_SERVER_GUARDS_2026-11-18.md` (E client handling), `WINDOW_INTEGRITY_2026-11-17.md` §3 (b), §7 |
| `src/data/local-storage.js` (entity cache, write journal, receipts) | ARCH §4.2 (durable writes), §5.2 | `SYNC_DURABILITY_2026-11-18.md` §4 A |
| `src/data/push-all.js` ("Resync to server") | ARCH §5.2 "Resync to server"; UX §20.3, §20.5; DS §4.7 | `SYNC_DURABILITY_2026-11-18.md` §4 D |
| `src/data/pull-remote.js`, `sync-registry.js` | ARCH §4.6, §5.2 (pull errors); INFRA §9 | `SYNC_DURABILITY_2026-11-18.md` §4 (slice C) |
| `src/data/log-flush.js`, `src/utils/logger.js` | INFRA §3.1–§3.5 | — |
| `src/data/supabase-client.js`, `src/features/auth/` | INFRA §5.1a, §5.2, §7.2; ARCH §5.2 (sign-out wipe) | `SESSION_BRIEF_2026-11-07_custom-domain-login-diagnosis.md` |
| `src/data/backup-export.js`, `backup-import.js`, `backup-migrations.js`, `unit-backup.js`, `unit-restore-payload.js` | ARCH §5.5; MIG §5 (§5.2–§5.14); AGENTS.md "Export/Import Spec Sync Rule" | — |
| `src/data/v1-migration.js` | MIG §1, §2; UX §20.3 (Migrate from v1) | — |
| `src/data/schema-columns.js`, `schema-release.js` | MIG §5.11, §5.11a; SCHEMA (released ceiling notes) | `HAY_FEEDING_BACKFILL_BUILD_LOCK_2026-11-17.md` |
| `src/data/unit-references.js`, `src/utils/unit-standards.js`, `src/utils/units.js`, `src/utils/feed-units.js` | INFRA §1; CALC §4.10 (UNT-1, UNT-2); MIG §5.7b | `FEED_UNIT_CLEANUP_PROPOSAL_2026-11-16.md`, `HOME_DMI_AND_UNITS_2026-11-23.md` (OI-0278 **LOCKED** Ua+Na+Pa+Fa+Da units everywhere: shared `formatMeasure`/`formatPerArea`/`unitSuffix` in `units.js`; t1357s5308) |
| `src/data/current-placement.js` | ARCH §4.6 | — |
| `src/data/cache-scope.js` (OI #478 (user, operation) cache-scope guard; wipe on sign-out) | ARCH §5.2; INFRA §5.2 | — |
| `src/data/supabase-pagination.js` | ARCH §5.2 (pull paging) | — |
| `src/data/one-time-fixes.js` | the OI named in each fix | — |
| `src/entities/*.js` | ARCH §3.1 (entity contract); SCHEMA (the entity's domain); MIG §5.3 (backup tables) | — |

## Calculations

| Code area | Docs |
|---|---|
| `src/utils/calc-registry.js` | CALC §1, §2, §3 |
| `src/calcs/core.js` | CALC ANI-1–ANI-3 / ANI-AU / ANI-AUD / ANI-ADA, NPK-1, NPK-3 (OI-0238 → TIM-3 presence durations), TIM-1–TIM-3, UNT-1; OI-0246 Locations management rollup (LOCKED formula S1/Ns day×acres, Kc NRCS class rates, C1 TIM-3 clip; see `LOCATIONS_MANAGEMENT_VIEW_2026-11-21.md` §11) |
| `src/calcs/advanced.js` | CALC CST-3, NPK-2, NPK-4, REC-1, SUR-1, UNT-2 |
| `src/calcs/feed-forage.js` | CALC DMI-1–DMI-8 (OI-0238 Step 0b partial-day estimated demand), FED-1–FED-5, FOR-1–FOR-6, CST-1, CST-2; brief `PARTIAL_DAY_ESTIMATED_DEMAND_2026-11-20.md`; OI-0242 reuses per-window `pickPreGraze` / FOR-1 for dashboard capacity (`MULTI_PADDOCK_DASHBOARD_FORAGE_2026-11-20.md`); brief `HOME_DMI_AND_UNITS_2026-11-23.md` (OI-0279 **LOCKED** per-class DMI % via shared group-day demand) |
| `src/calcs/feed-run-rate.js` | CALC FED-6, DMI-9; brief `FEED_RUN_RATE_PROPOSAL_2026-11-17.md`, `IMPLIED_PASTURE_DMI_2026-11-17.md`; OI-0246 implied pasture DMI F1 (eaten when measured; see `LOCATIONS_MANAGEMENT_VIEW_2026-11-21.md` §11); brief `HOME_DMI_AND_UNITS_2026-11-23.md` (OI-0279 **LOCKED** per-class DMI % via shared group-day demand) |
| `src/calcs/feed-check-plausibility.js` | CALC FED-7; brief `FEED_CHECK_PLAUSIBILITY_2026-11-17.md` |
| `src/calcs/bale-grazed.js` | CALC MAP-2 / §4.13 (bale-grazed days + hay DM/ha per location; wraps the F1 / Al1 / Sp-f hay helpers); UX §19.10; brief `ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md` (#533 Part B) |
| `src/calcs/bale-npk.js` | CALC MAP-3 / §4.13 (bale-grazing NPK on MAP-2 baleDays + leftover hay; wraps NPK-1, acre share, residual R1); UX §19.10 / §23.8 / §17.15; brief `ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md` Part D (#533) |
| `src/calcs/feed-pools.js`, `feed-state.js`, `event-feed-days.js` | CALC §4.2 (DMI-5 elapsed-hours split, DMI-8 + OI-0238 Step 0b), §4.6; ARCH §4.6 (`getLiveRemainingForMove`); brief `PARTIAL_DAY_ESTIMATED_DEMAND_2026-11-20.md` |
| `src/calcs/capacity.js` | CALC CAP-1 |
| `src/calcs/stored-forage-*.js` (`-lock`, `-fill`, `-forecast`, `-cost`, `-scorecard`), `stored-feed-plan.js`, `budget-batch-flag.js`, `budget-pool-flag.js`, `winter-history.js` | CALC FED-8–FED-23 (stored-forage plan, lock, on-hand series, variance); brief `STORED_FEED_BUDGET_2026-11-23.md`, `STORED_FORAGE_BUDGET_PROPOSAL_2026-11-16.md` |
| `src/calcs/event-dmi-actual.js`, `partial-day-demand.js`, `f1-close-allocation.js`, `metrics-memo.js` | CALC DMI-8, DMI-9, FED-6; briefs `DASHBOARD_DMI_ACTUAL_2026-11-23.md`, `PARTIAL_DAY_ESTIMATED_DEMAND_2026-11-20.md`, `F1_CLOSE_ALLOCATION_2026-11-22.md`, `PASTURE_DMI_DOUBLE_COUNT_2026-12-02.md` (#541 **LOCKED** Tim t1864s7438 **Ch1+Sx2**: one event-wide sweep-line allocation, per-day floor, close day to the close time, event-total line on the past block and sheet; CALC §4.2 / §4.13, UX §19.2 / §19.2.1) |
| `src/calcs/farm-season.js` | brief `FARM_SETTINGS_SEASON_DEFAULT_2026-11-22.md` (OI-0247) |
| `src/calcs/excretion-defaults.js`, `fertilizer-equivalents.js` | CALC NPK-1–NPK-4 |
| `src/calcs/bull-exposure.js` | SCHEMA §9.7/§9.9; UX §15.0; OI-0243/0244 due bands + preg-check protocol | `BULL_EXPOSURE_PREG_DUE_2026-11-21.md` (OI-0243), `MULTISPECIES_EXPOSURE_PREG_2026-11-21.md` (OI-0244), `CONFIRMED_BRED_DUE_RANGE_2026-11-21.md` (OI-0245 **SPEC LOCKED / READY FOR BUILD**; t776u / t775s3213) |
| `src/calcs/budget-period.js`, `src/features/feed/budget-period-store.js` | brief `STORED_FORAGE_BUDGET_PROPOSAL_2026-11-16.md` (OI-0221 D10), `IMPLIED_PASTURE_DMI_2026-11-17.md` (Q5), `FARM_SETTINGS_SEASON_DEFAULT_2026-11-22.md` (OI-0247 **SPEC LOCKED / READY FOR BUILD** per-farm Settings season default; t841s3483 Db), `STORED_FEED_BUDGET_2026-11-23.md` (OI-0281 **SPEC LOCKED** t1387s5445: date-range plan + month summary, % of need or fixed amount per line, savings vs hay eaten, Feed card + Home tile; migration needed) |
| `src/calcs/window-helpers.js` | ARCH §4.4, §4.4b; brief `PARTIAL_UNKNOWN_WEIGHTS_2026-11-22.md` (OI-0249 **SPEC LOCKED / READY FOR BUILD** — trust stored snapshot **Rt** (not **Rr**); unknown grain **Gg**; gated **Ww**; not list-parity), brief `HOME_DMI_AND_UNITS_2026-11-23.md` (OI-0277 **Hd3**: Home Total/Pasture DMI reuse `groupWindowsDailyDmiKg` per group-day; OI-0279 **LOCKED** per-class DMI % shared group-day function, t1360u) |
| `src/calcs/location-type.js`, `survey-bale-ring.js` | CALC §4.9 (SUR-2); UX §7.4 |

## Features (`src/features/`)

| Code area | Docs | Briefs |
|---|---|---|
| `animals/` (incl. Edit Animal, group weights, `calving-sync.js`) | UX §3.3, §14, §15.0–§15.2; DS §4.2; SCHEMA Domain 3, 9 | `FORM_ENTRY_AUDIT_2026-11-10.md`, `SESSION_BRIEF_2026-11-06_composite-bulk-animals.md`, `CONFIRMED_BRED_DATE_2026-11-18.md` (OI-0232), `CALVING_OFFSPRING_DEFAULTS_2026-12-02.md` (**LOCKED**, #540: class/group defaults, species filter, Tw0, Cy/Eb, Sr0; Kd2 scope only, apply later), `CONFIRMED_BRED_MAY1_BACKFILL_2026-11-19.md` (OI-0234), `ANIMALS_MULTI_FILTERS_2026-11-19.md` (OI-0235), `ANIMALS_FILTER_CASCADE_2026-11-20.md` (OI-0236), `BULK_GROUP_CULL_2026-11-20.md` (OI-0237), `IOS_SHEET_SCROLL_CULL_GATE_2026-11-20.md` (OI-0239 Edit Animal Cull outside `!isBulk`), `BULL_EXPOSURE_PREG_DUE_2026-11-21.md` (OI-0243 **LOCKED**/live Animals Pregnancy Check + Ux1 + Gh0/Gd0/Gc0 + F0), `MULTISPECIES_EXPOSURE_PREG_2026-11-21.md` (OI-0244 **SPEC LOCKED / READY FOR BUILD** sheep+goat exposure + Gs1 + Animals protocol dialog + M0 widen 047; t759s3139), `CONFIRMED_BRED_DUE_RANGE_2026-11-21.md` (OI-0245 **SPEC LOCKED / READY FOR BUILD** confirmed-bred due range / postpartum earliest + S1 editable return-to-cycle; t776u / t775s3213), `MISSING_WEIGHT_INDICATOR_2026-11-22.md` (OI-0248 **SPEC LOCKED / READY FOR BUILD** missing-weight indicator + conditional filter pill; t875s3595 **Ib+Mw+Ac+Pl+Pf+Pa+Sp** — Ac not Aa; no SQL), `PARTIAL_UNKNOWN_WEIGHTS_2026-11-22.md` (OI-0249 **SPEC LOCKED / READY FOR BUILD** require recorded weight going forward **Ca+Ce+Cb+Cw** only — not **Cm**/**Cc**; gated historical **Ww** **Bn+Ba+Be** + **Rt**; t901s3689 / t901u; does not reopen 0248), `HOME_DMI_AND_UNITS_2026-11-23.md` (OI-0278 S3 double weight labels; S4 excretion-rate relabel), `ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md` (#532 **LOCKED** Ck1+Sl1 group-tile checkbox + Showing line with Clear; UX §15.0) |
| `health/` | UX §14.1–§14.10; DS §7.4–§7.6; SCHEMA Domain 9 | `FORM_ENTRY_AUDIT_2026-11-10.md`, `BULL_EXPOSURE_PREG_DUE_2026-11-21.md` (OI-0243 **LOCKED**/live exposure/due/protocol; §9.7/§9.9 cited), `MULTISPECIES_EXPOSURE_PREG_2026-11-21.md` (OI-0244 **SPEC LOCKED / READY FOR BUILD** multispecies + protocol dialog; t759s3139), `CONFIRMED_BRED_DUE_RANGE_2026-11-21.md` (OI-0245 **SPEC LOCKED / READY FOR BUILD** confirmed-bred due range / postpartum earliest + S1 editable return-to-cycle; t776u / t775s3213) |
| `events/` (move wizard, close, sub-move, retro-place, edits, rotation calendar, list view) | UX §1, §2, §3, §6, §9, §11, §17.15, §17.15.1, §19; ARCH §4.4, §4.4b, §4.5; DS §4.3 | `WINDOW_INTEGRITY_2026-11-17.md`, `SCOPED_REMAINING_FEED_STAY_2026-11-20.md` (OI-0240), `PREGRAZE_EDIT_SAVE_COPY_2026-11-20.md` (OI-0241 **LOCKED** A+B+C), `LOCATIONS_MANAGEMENT_VIEW_2026-11-21.md` (OI-0246 **SPEC LOCKED / READY FOR BUILD** AGREED(W1…)+U0+F0+T0+C1+P1 + **La+Ta+Cb+Rb+Pb** list-parity / localStorage window + formula **S1+F1(DMI)+L1+H0+C1+Z1** / NPK **Ns+R1+Kc**; Calendar click unchanged; t784s3247 / t835s3460 / t841s3483 / t849s3511 / t862s3559); `FARM_SETTINGS_SEASON_DEFAULT_2026-11-22.md` (OI-0247 **SPEC LOCKED / READY FOR BUILD** Farm Settings season default for “Season default” / W1; t841s3483 Db — not list-parity); `PARTIAL_UNKNOWN_WEIGHTS_2026-11-22.md` (OI-0249 **SPEC LOCKED / READY FOR BUILD** per-group unknown season totals **Zp+Gg+Ua+Sc** amends Z1 application, **Rt** trust snapshot, **Ww** gated rewrite — not **Cm**/**Cc**, not list-parity / PR #123; t901s3689 / t901u); `SHEEP_PERIOD_BACKFILL_2026-11-22.md` (OI-0251 **PROPOSED** **Es+Ld+Ap+Go+Ox+Sc+Wt+D2+Hn+Nm+Gw+D0** Wt 70@100 lb; Ap archive + farm_settings include-archived-in-metrics pref; Ac/An alts; Ok confirm-rest; write gated; not list-parity); `LOCATIONS_FOLLOWUP_PASS_2026-11-23.md` (OI-0269 subscription-leak hotfix **READY**; OI-0271 `mixed_use` **READY**; OI-0273 Ready chip **LOCKED** Rg0+Ro0+Rp1; OI-0274 DMI/ac **LOCKED** Dl1+Do0+Ds1+Dp1+Dm1+Dc1; OI-0275 List parity **LOCKED** Lc0; OI-0276 NPK residual **LOCKED** amends R1; OI-0272 slider **DEFERRED**), `HOME_DMI_AND_UNITS_2026-11-23.md` (OI-0278 **LOCKED** S1 Calendar/List units + per-ha; S3 Event detail NPK metric wrong value + double units; OI-0279 per-class DMI % in Event detail, DMI-8 class map, calendar demand/NPK), `ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md` (#532/#533 Lb1 label "100% stored feed (bale grazing)" on the `no_pasture` checkbox, i18n `event.storedFeedOnly`; #533 Tr3 Bale days column + List Bale-grazed filter; UX §19.10, CALC §4.13 MAP-2), `PASTURE_DMI_DOUBLE_COUNT_2026-12-02.md` (#541 **LOCKED** Ch1+Sx2, UX §19.2 / §19.2.1) |
| `feed/` (delivery, feed check, pools, batches, transfers) | UX §4, §5, §6, §12, §13; DS §4.5; CALC §4.6 | `FEED_CHECK_PLAUSIBILITY_2026-11-17.md`, feed-batch and feed-day-goal briefs (2026-11-03/04), `SCOPED_REMAINING_FEED_STAY_2026-11-20.md` (OI-0240 move-wizard Feed Transfer on `scoped-remaining`), `HOME_DMI_AND_UNITS_2026-11-23.md` (OI-0278 S3 delivery/check fixed lb, mass pools fixed kg; OI-0279 run rate / forecast per-class demand) |
| `locations/` | UX §15.3; DS §4.4; SCHEMA Domain 2 | `SESSION_BRIEF_2026-10-04_OI-0102-multi-paddock-open.md`, `LOCATIONS_MANAGEMENT_VIEW_2026-11-21.md` (OI-0246 **SPEC LOCKED / READY FOR BUILD** AGREED(W1…)+U0+F0+T0+C1+P1 + **La+Ta+Cb+Rb+Pb** + formula **S1+F1(DMI)+L1+H0+C1+Z1** / NPK **Ns+R1+Kc**; Tim t784s3247 / t835s3460 / t841s3483 / t849s3511 / t862s3559; `#/locations` kept); `FARM_SETTINGS_SEASON_DEFAULT_2026-11-22.md` (OI-0247 **SPEC LOCKED / READY FOR BUILD** farm Settings season default; t841s3483 Db); `PARTIAL_UNKNOWN_WEIGHTS_2026-11-22.md` (OI-0249 **SPEC LOCKED / READY FOR BUILD** Locations season totals: per-group unknown **Zp+Gg+Ua+Sc**, not sticky Z1; **Rt** no read-time recalc; t901s3689 / t901u; not list-parity); `TIMELINE_PERIOD_TOTALS_2026-11-22.md` (OI-0250 **PROPOSED** Calendar period totals strip — **Sv+Pw+En+Nk+Pp+Uf+Sd+Af+Sq+D0**; t963u; after PR #126); `SHEEP_PERIOD_BACKFILL_2026-11-22.md` (OI-0251 **PROPOSED** **Es+Ld+Ap+Wt…** t982s3917 / t987s3936; Ap vs Ac/An); `LOCATIONS_FOLLOWUP_PASS_2026-11-23.md` (OI-0271 canonical `mixed_use` **READY**; OI-0273–0276 Locations metrics/readiness **LOCKED**), `HOME_DMI_AND_UNITS_2026-11-23.md` (OI-0278 S3 Est. available lbs DM, “Acres” sort label) |
| `map/`, `calcs/map-heat.js` | UX §17.7, §23 (Map screen, #526); CALC §4.13 (MAP-1); SCHEMA Domain 2 (geometry) | `SESSION_BRIEF_2026-10-04_farm-map-geometry.md`, `SESSION_BRIEF_2026-11-04_feed-batch-pasture-map.md`, `MAP_HEAT_526_2026-12-01.md` (#526 **LOCKED**), `ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md` (#533 Bale-grazed layer, UX §23.8; MAP-2 CALC §4.13) |
| `src/features/map/bale-fed-layer.js` | UX §23.8 (map Bale-grazed layer, picker value `bale_fed`); CALC §4.13 (MAP-2 over the shared map range); brief `ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md` §3 Part C (#533) |
| `observations/`, `surveys/` | UX §7; DS §3.16; SCHEMA Domain 6 | `PREGRAZE_EDIT_SAVE_COPY_2026-11-20.md` (OI-0241 **LOCKED** persistence + destination copy) |
| `amendments/` | UX §8; SCHEMA Domain 8 | `HOME_DMI_AND_UNITS_2026-11-23.md` (OI-0278 S4 manure/NPK kg + $/kg displays and inputs) |
| `harvest/` | UX §10; SCHEMA Domain 7 | `LOCATIONS_FOLLOWUP_PASS_2026-11-23.md` (OI-0271 canonical `mixed_use` **READY**) |
| `dashboard/` | UX §17.1–§17.8 (OI-0238 capacity end-of-today / after-today label; **OI-0242 SPEC LOCKED / READY FOR BUILD** A1+B1+C1+D1 multi-paddock forage aggregation — stop `openPws[0]`×total acres; label prior-event DMI chart days), §17.12, §17.13; DS §4.1, §3.13; ARCH §7.2; brief `PARTIAL_DAY_ESTIMATED_DEMAND_2026-11-20.md` | `MULTI_PADDOCK_DASHBOARD_FORAGE_2026-11-20.md` (OI-0242 **LOCKED**), `HOME_DMI_AND_UNITS_2026-11-23.md` (OI-0277 **Hd3** Total + Pasture DMI tiles, t1352s5286; OI-0278 S2 Home units; OI-0279 per-class DMI % at 11 DMI-2 sites), `DASHBOARD_DMI_ACTUAL_2026-11-23.md` (OI-0280 **SPEC LOCKED** t1382s5420 + t1387s5445: event card target vs hay eaten from checks, gap wording by context, amber >10% on stored-only; §10) |
| `todos/` | UX §17.8–§17.11 | — |
| `reports/` | ARCH §7.1; DS §4.6; CALC §2 (reference console) | `HOME_DMI_AND_UNITS_2026-11-23.md` (OI-0278 S4 NPK “kg” literal; OI-0279 per-class DMI % + BCS `classId` fix) |
| `field-mode/` | UX §16; DS §7.2, §7.3 | — |
| `milk/` (dairy milk page, `milk-calcs.js`, `visibility.js`), `settings/dairy-settings.js`, `entities/milk-pickup.js`, `entities/calf-milk-feeding.js` | UX §22 (also §1.7 note, §15.2, §16.4, §16.11, §20.1); DS §4.9, §4.1 (nav); SCHEMA Domain 12, §1.3, §3.3; MIG §5 / list 23a-23b | `DAIRY_MILK_2026-11-24.md` (#449) |
| `settings/` | UX §20; DS §4.7; ARCH §5.5 | `SYNC_DURABILITY_2026-11-18.md` §4 D (Resync), `FARM_SETTINGS_SEASON_DEFAULT_2026-11-22.md` (OI-0247 **SPEC LOCKED / READY FOR BUILD** Farm Settings season-default month/day; t841s3483 Db) |
| `onboarding/` | INFRA §5.1a; ARCH §5.2 (insert vs upsert, OI-0054) | — |
| `auth/` | INFRA §5.2; ARCH §5.2 (sign-out wipe) | `SESSION_BRIEF_2026-11-07_custom-domain-login-diagnosis.md` |
| `feedback/` | INFRA §4; UX §21 | — |
| `assistant/` (client, server, entities, entry review) | INFRA §8; ARCH §4.2 (durable writes) | `SESSION_BRIEF_2026-11-08_oi-0195-voice-ai-foundation.md`, `SESSION_BRIEF_2026-11-10_oi-0211-voice-start.md`, `LOCATIONS_FOLLOWUP_PASS_2026-11-23.md` (OI-0270 `OFFLINE_TEXT` copy **READY**), `HOME_DMI_AND_UNITS_2026-11-23.md` (OI-0278 S4 read payload `unitSystem` + formatted values) |
| `dev-mode/` | INFRA §3.6 (dev log viewer) | `SESSION_BRIEF_2026-05-01_oi0138-dev-mode-event-audit.md` |

## App shell, UI and platform

| Code area | Docs |
|---|---|
| `src/main.js` (boot, routes, sync triggers) | ARCH §6.3, §5.2 (flush triggers) |
| `src/ui/header.js` (sync indicator, user menu, build stamp) | UX §17.2; DS §3.14; INFRA §9 |
| `src/ui/dom.js`, `sheet.js`, `router.js`, `toast.js` | ARCH §6.1–§6.4; DS §3; brief `IOS_SHEET_SCROLL_CULL_GATE_2026-11-20.md` (OI-0239 Sheet body scroll-lock / iOS overflow) |
| `src/ui/dmi-chart.js`, `explicit-observation-time.js`, `build-stamp.js` | CALC §4.2 (charts); AGENTS.md "Delivery gate" (build stamp) |
| `src/styles/main.css` | DS §1, §2, §3, §5.4; brief `IOS_SHEET_SCROLL_CULL_GATE_2026-11-20.md` (OI-0239 `.sheet-panel` dvh / webkit overflow / overscroll) |
| `src/i18n/` | INFRA §2; DS §5.3 |
| `src/pwa/` | INFRA §7.3; brief `SESSION_BRIEF_2026-10-04_pwa-update-prompt.md` |
| `src/utils/date-*.js`, `preferences.js`, `validators.js`, `form-values.js`, `geo*.js` | ARCH §1.4, §3; brief `SESSION_BRIEF_2026-11-08_oi-0189-local-today.md` (dates) |
| `src/platform/` | INFRA §7.2 |
| `src/utils/farm-scope.js`, `layout.js`, `units-core.js` | ARCH §3 (farm scope); DS §3 (layout); INFRA §1 / CALC §4.10 (units core) |

## Database, scripts and CI

| Code area | Docs |
|---|---|
| `supabase/migrations/` | SCHEMA (the table's domain); MIG §5.3, §5.8, §5.9, §5.11a; INFRA §5.1 (RLS); AGENTS.md "Migration Execution Rule"; briefs `SYNC_SERVER_GUARDS_2026-11-18.md` (stale-write guard, insert RLS), `MEMBER_RLS_056_2026-12-01.md` (#536 `operation_members` owner/admin RLS, migration 056; apply gated), `CONFIRMED_BRED_DATE_2026-11-18.md`, `FARM_SETTINGS_SEASON_DEFAULT_2026-11-22.md` (OI-0247 **SPEC LOCKED / READY FOR BUILD** additive `farm_settings` season default; apply gated) |
| `supabase/functions/` | INFRA §8; brief `FARM_CONNECTOR_2026-11-23.md` (OI-0282 **SPEC LOCKED** farm-scoped `gtho-mcp` connector — bot login created in the connect step + Connected assistants list — usage capture, onboarding audit/undo) |
| `scripts/` | the OI or brief that owns the script (e.g. `oi-0222-backfill.mjs` → `HAY_FEEDING_BACKFILL_BUILD_LOCK_2026-11-17.md`) |
| `.github/workflows/`, `.githooks/` | INFRA §6.3; AGENTS.md "Git Workflow" |
| `tests/` only (no `src/` change) | Docs unaffected unless the PR changes what a doc says is tested (ARCH §5.4) |
