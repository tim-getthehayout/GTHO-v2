/** Compiled compatibility ceiling, NOT the highest written migration.
 * Release/publish is gated on Tim's approval, backup, and verified applies.
 * Schema 46 (animals.confirmed_bred_date), schema 47 (farm_settings
 * per-species preg-check thresholds), schema 48 (farm_settings
 * return-to-cycle days), schema 49 (farm_settings season default
 * month-days, #402), schema 50 (farm_settings
 * include_archived_locations_in_metrics, OI-0251), schema 51 (#449 dairy
 * milk), schema 52 (#436 / OI-0281 stored feed plan), schema 55 (#516
 * amount_source; #377 slice 3 plan locks and batches.include_in_budget),
 * schema 56 (#536 operation_members owner/admin RLS), schema 57 (#388
 * member-scoped INSERT RLS, anon write revoke, claim-RPC hardening) and
 * schema 59 (#487 additive indexes), schema 60 (#437 / #552 bot
 * connector), schema 61 (#437 PR B, connector share member names),
 * schema 62 (#600 All assignee), schema 63 (#612 Part 2,
 * animal_lactation_periods), schema 64 (#437 PR C1, connector write
 * tools), schema 65 (#437 PR D Phase 1a, onboarding), schema 66 (#437
 * P6f, guided-setup lifecycle), schema 67 (#437 PR D Phase 2 D3a,
 * guided-setup spreadsheet uploads), schema 68 (#437 PR D Phase 2
 * D3-M1, guided-setup editable draft table), schema 69 (signup
 * hardening, user_profiles), schema 70 (signup alert,
 * signup_alerts), schema 71 (guided-setup 60-day window), schema 72
 * (Farm Assistant location-to-location batch transfers), schema 73
 * (Farm Assistant stored-feed atomics), schema 74 (invite
 * landing, #630), schema 75 (supplier names on
 * stored-feed batches), schema 76 (certification
 * standards capture), schema 77 (declared grazing seasons, supplement log,
 * certification attachments), schema 78 (farm_settings unweaned ADG
 * defaults), schema 79 (weight refresh runs) and schema 80 (connector gaps
 * copied into farm Feedback), and schema 81 (paddock_observations.trample_pct)
 * are released after verified apply.
 * Schema 77 (declared grazing seasons, supplement log, certification attachments) is released.
 * Schema 78 (farm_settings unweaned ADG defaults) is released.
 * Schema 79 (weight refresh runs) is released.
 * Schema 80 (connector gaps copied into farm Feedback) is released.
 * Schema 81 (paddock_observations.trample_pct) is released by this release PR.
 * RELEASED_SCHEMA_VERSION is 81; HELD_SCHEMA_VERSIONS is [].
 * No runtime/localStorage flag may opt an unapplied schema into writes. */
export const RELEASED_SCHEMA_VERSION = 81;
// OI-0251 Ap: farm_settings.include_archived_locations_in_metrics (050),
// released after verified apply. Reads still treat absent/null as true.
export const ARCHIVED_METRICS_SCHEMA_VERSION = 50;
// #437 PR B / §14 Q-T3 (061): farm_settings.connector_share_member_names.
// Released after the verified apply of 061 on v2 prod (2026-12-04 8:12:17 PM ET,
// ledger 20261205011217 connector_share_member_names; backup
// gtho-v2-prod-2026-12-04-pre-061, restore PASS).
export const CONNECTOR_SHARE_MEMBERS_SCHEMA_VERSION = 61;
// #449 dairy milk (051): milk_pickups, calf_milk_feedings, farm_settings dairy
// columns and groups.is_milking. Released after verified apply on v2 prod
// (2026-11-25 11:56:53 ET, ledger 20261125165653 dairy_milk; Tim card t1652s6519).
export const DAIRY_SCHEMA_VERSION = 51;
export const STORED_FEED_PLAN_SCHEMA_VERSION = 52;
// #436 / OI-0281 stored-feed plan (052): stored_feed_plans + stored_feed_plan_rows.
// Released after verified apply of 052. This release PR raises the ceiling;
// open it only after that apply. STAGED_COLUMNS[52] / STAGED_TABLES[52] stay as proofs.
// #516 Rc1 (055): stored_feed_plan_rows.amount_source. Released after the verified
// apply of 055 on v2 prod (2026-12-01 6:20 AM ET, ledger 20261201112053
// stored_feed_plan_amount_source; Tim card t1805s7160). This release PR raises the
// ceiling to 55 and clears the held set.
// #377 slice 3 (plan locks stored_feed_plan_locks, batches.include_in_budget) is
// appended to the same 055 file, so it is released by the same apply.
// STAGED_COLUMNS[55] / STAGED_TABLES[55] stay as proofs.
export const STORED_FEED_AMOUNT_SOURCE_SCHEMA_VERSION = 55;
export const STORED_FEED_LOCK_SCHEMA_VERSION = 55;
// #536 member permissions (056): operation_members owner/admin RLS, helper
// functions and the update-guard trigger. Policy and trigger only: no column or
// table, so STAGED_TABLES has no entry, STAGED_COLUMNS[56] is an empty proof (the
// restore column check needs an entry for the ceiling) and nothing in the client
// is gated on 56. Released after the verified apply of 056 on v2 prod (2026-12-02 5:07 AM ET,
// ledger 20261202100736 operation_members_owner_admin_rls; Tim card t1843s7330).
// This release PR raises the ceiling to 56 and clears the held set.
// #388 insert RLS (057): member-scoped INSERT policies, anon write revoke,
// claim-RPC hardening and the leftover _bak drop. Policy, grant and RPC only:
// no column or table, so STAGED_TABLES has no entry, STAGED_COLUMNS[57] is an
// empty proof, and nothing in the client is gated on 57. Released after the
// verified apply of 057 on v2 prod (2026-12-02 5:46 PM ET, ledger 20261202224623).
// #487 additive indexes (059): 127 plain single-column indexes. No column or
// table, so STAGED_TABLES has no entry, STAGED_COLUMNS[59] is an empty proof,
// and nothing in the client is gated on 59. Released after the verified apply
// of 059 on v2 prod (ledger 20261202233747 additive_indexes). 058 is an empty reserved slot.
// This release PR raises the ceiling to 59 and clears the held set.
// #437 PR A / #552 bot connector (060): the bot role, bot guards, connector and
// onboarding tables and RPCs. No column or table the client backs up or syncs,
// so STAGED_TABLES has no entry and STAGED_COLUMNS[60] is an empty proof.
// Released after the verified apply of 060 on v2 prod (2026-12-03 8:37 AM ET,
// ledger 20261203133734 bot_connector; Tim card t1928u; backup
// gtho-v2-prod-2026-12-03-pre-060). This release PR raises the ceiling to 60
// and clears the held set.
// #437 PR B (061): farm_settings.connector_share_member_names, the §14 Q-T3
// owner switch (off by default) for member names in the connector's begin_call /
// context reply. Released after the verified apply of 061 on v2 prod
// (2026-12-04 8:12:17 PM ET, ledger 20261205011217 connector_share_member_names;
// backup gtho-v2-prod-2026-12-04-pre-061, restore PASS).
// #600 slice 2 (062): todos.assign_to_all. The All assignee chip, card mark and
// personal-filter path are visible at this ceiling. Released after the verified
// apply of 062 on v2 prod (2026-12-04 8:13:03 PM ET, ledger 20261205011303
// todo_assign_to_all; same backup). This release PR raises the ceiling to 62
// and clears the held set.
export const ASSIGN_TO_ALL_SCHEMA_VERSION = 62;
// #612 Part 2 (063): animal_lactation_periods, dated lactation cohorts for
// female bulk lots. Released after the verified apply of 063 on v2 prod
// (2026-12-05 6:47 AM ET, ledger 20261205114611, stamp 63).
export const LACTATION_PERIODS_SCHEMA_VERSION = 63;
// #437 PR C1 (064): write-tool RPCs, access_level, member_user_id, and the
// look-only policy trio. No farm column the client backs up or syncs, so
// STAGED_TABLES has no entry and STAGED_COLUMNS[64] is an empty proof.
// Released after the verified apply of 064 on v2 prod (2026-12-05 6:57 AM ET,
// ledger 20261205115703, stamp 64; look-only trio on all 94 tables). This
// release PR raises the ceiling to 64 and clears the held set.
export const CONNECTOR_WRITES_SCHEMA_VERSION = 64;
// #437 PR D Phase 1a (065): bulk_insert caps keyed by tool, the set-based bulk insert,
// source_document tagging, the onboarding-live check (G1) and the transcript session link
// (G5, assistant_conversations.session_id). Released after the verified apply of 065 on v2
// prod (2026-12-07 10:24:10 AM ET, ledger 20261207152410 onboarding_pr_d, stamp 65; backup
// gtho-v2-prod-2026-12-07-pre-065, restore PASS; Tim card t2078s8298). This release PR raises
// the ceiling to 65 and clears the held set.
// The browser never writes session_id (the gtho-onboarding function will, with the service
// role), so no entity field is gated here; STAGED_COLUMNS[65] proves the column on restore.
export const ONBOARDING_PR_D_SCHEMA_VERSION = 65;
// #437 P6f (066): the guided-setup lifecycle (operation_setup, operation_setup_items,
// operation_setup_cutover), its guard triggers, three audit actions and the backfill of every
// existing operation to completed. Released after the verified apply of 066 on v2 prod
// (2026-12-08 6:34:31 PM ET, ledger 20261208233431 setup_lifecycle, both operations stamped 66;
// backup gtho-v2-prod-2026-12-08-pre-066, verified first: 94 tables, 15,156 rows, PGlite restore
// 0 mismatches; Tim card t2094s8367; file SHA-256
// 58cc0d222ac06c95a9aefe75609f68c3cf32eabfd4f690a333149e5ef5523a3d). The backfill set both
// operations completed / existing_farm with completed_by NULL. This release PR raises the ceiling
// to 66 and clears the held set. The three
// tables are server state read through gtho-onboarding: not in BACKUP_TABLES, not in the sync
// registry, so STAGED_TABLES has no entry and STAGED_COLUMNS[66] is an empty proof. The function
// and the app use the lifecycle only once the ceiling reaches 66 (isSetupLifecycleReleased).
export const SETUP_LIFECYCLE_SCHEMA_VERSION = 66;
// #437 PR D Phase 2 D3a (067): onboarding_files, onboarding_file_mappings, the private
// onboarding-documents bucket and operation_setup.upload_notice_accepted_*. Released after the
// verified apply of 067 on v2 prod (2026-12-13 9:09:47 AM ET, version 20261213140947
// onboarding_documents, all 3 operations stamped 67; backup gtho-v2-prod-2026-12-13-pre-067,
// restore-verified first; Tim card t2256s8991). This release PR raises the ceiling to 67 and clears
// the held set. Server state only: not in BACKUP_TABLES, not synced. The function and the app use
// uploads only once the ceiling reaches 67 (isOnboardingUploadsReleased).
export const ONBOARDING_UPLOADS_SCHEMA_VERSION = 67;
// #437 PR D Phase 2 D3-M1 (068): onboarding_drafts, onboarding_draft_imports,
// onboarding_draft_rows (owner-only guided-setup draft, with storage_location_name on batch rows)
// and onboarding_files kind 'pdf' plus page_count for D3c. Released after the verified apply of 068
// onboarding_draft_rows on v2 prod (2026-12-14 9:17:45 AM ET, ledger 20261214141745, all 4 operations
// stamped 68; backup gtho-v2-prod-2026-12-14-pre-068, verified first). This release PR raises the
// ceiling to 68 and clears the held set. Server state only: not in BACKUP_TABLES, not synced, so
// STAGED_TABLES has no entry and STAGED_COLUMNS[68] is an empty proof. The function fills the draft
// only once the ceiling reaches 68 (isOnboardingDraftReleased), and only after it is redeployed.
export const ONBOARDING_DRAFT_SCHEMA_VERSION = 68;
// Signup hardening (069; brief design-scratch/SIGNUP_HARDENING_2026-12-14.md §5, §7): user_profiles,
// one row per person (name, country, region, the first-run answers, profile_completed_at, prompt_seen_at,
// grandfathered), own-row RLS, and the grandfather backfill of every accepted member of an existing farm.
// Released after the verified apply of 069 user_profiles on v2 prod (2026-12-14 11:22:27 AM ET, ledger
// 20261214162227, all 3 operations at stamp 69; backup gtho-v2-prod-2026-12-14-pre-069, verified first; Tim
// card t2421s9603). This release PR raises the ceiling to 69 and clears the held set (067 / 068 pattern).
// Per person, not farm data: not in BACKUP_TABLES, not synced, so STAGED_TABLES has no entry and
// STAGED_COLUMNS[69] is an empty proof. The app reads and writes profiles and shows the profile questions
// and prompts; gtho-onboarding enforces the email + profile gate only once 69 is released
// (isUserProfilesReleased), and only after it is redeployed. The signup fields (auth metadata), Turnstile and the
// invite redirect need no table and work at the current ceiling.
export const USER_PROFILES_SCHEMA_VERSION = 69;
// Signup alert (070; brief SIGNUP_ALERT_2026-12-14): 070 adds server-only signup_alerts, its trigger on
// user_profiles and pg_net. RELEASED by this release PR, which raises the ceiling to 70 and clears the held set
// (067 / 068 / 069 pattern); merge it only after the verified apply of 070 on v2 prod (Tim's go-live card). Not farm data: not in BACKUP_TABLES, not synced, so
// STAGED_COLUMNS[70] is an empty proof. No app code reads it; the gtho-signup-alert function compiles in no ceiling.
export const SIGNUP_ALERTS_SCHEMA_VERSION = 70;
// Guided-setup 60-day window (071): widens onboarding_sessions_expires_check from 30 days to 60.
// RELEASED by this release PR, which raises the ceiling to 71 and clears the held set
// (067 / 068 / 069 / 070 pattern). Applied on v2 prod 2026-12-21 7:07:29 AM ET, ledger
// 20261221120729 guided_setup_60_days, all 3 operations at stamp 71 (Tim card t2561s10085,
// verified backup first). A CHECK only: not in BACKUP_TABLES, not synced, so STAGED_COLUMNS[71]
// stays as the empty proof. A new session lasts 60 days and extend is capped at 60 days from the
// start once the ceiling reaches 71 and 71 is not held (isGuidedSetup60DayReleased). The deployed
// gtho-onboarding function uses that only after it is redeployed. Existing sessions keep their expires_at.
export const GUIDED_SETUP_60_DAY_SCHEMA_VERSION = 71;
// Location-to-location batch transfers (072): connector_apply_batch_moves only.
// RELEASED by this release PR, which raises the ceiling to 72 and clears the held set
// (067 / 068 / 069 / 070 / 071 pattern). Applied on v2 prod 2026-12-21 1:46:29 PM ET, ledger
// 20261221184629 connector_batch_transfer, all 3 operations at stamp 72 (Tim card t2580s10155,
// backup gtho-v2-prod-2026-12-21-pre-072 verified first: PGlite restore 104/104 tables, 18,288 rows,
// 0 mismatches). No column or table, so STAGED_TABLES has no entry and STAGED_COLUMNS[72]
// stays as the empty proof. A transfer runs once the ceiling reaches 72 and 72 is not held
// (isConnectorBatchTransferReleased). The deployed gtho-mcp and gtho-onboarding functions use
// that only after they are redeployed.
export const CONNECTOR_BATCH_TRANSFER_SCHEMA_VERSION = 72;
// Farm Assistant stored-feed atomics (073): connector_apply_batch_placements and
// connector_apply_feed_deliveries.
// RELEASED by this release PR, which raises the ceiling to 73 and removes 73 from the held set
// (067 / 068 / 069 / 070 / 071 / 072 pattern). Applied on v2 prod 2026-12-23 8:57:28 AM ET, ledger
// 20261223135728 connector_batch_atomics, all 3 operations at stamp 73 (Tim card t2599s10239,
// approved 8:55 AM ET; backup gtho-v2-prod-2026-12-23-pre-073 verified first: parity 104 tables,
// 18,404 rows, 0 diffs). The RPCs are SECURITY INVOKER with EXECUTE for authenticated and
// service_role only. No column or table, so STAGED_TABLES has no entry and STAGED_COLUMNS[73]
// stays as the empty proof. A first placement and a feeding run once the ceiling reaches 73 and
// 73 is not held (isConnectorBatchAtomicsReleased). The deployed gtho-mcp and gtho-onboarding
// functions use that only after both are redeployed together. F1 (block direct stock edits) is
// not gated on this. Edge functions were untouched at apply: gtho-mcp still v28, gtho-onboarding still v23.
export const CONNECTOR_BATCH_ATOMICS_SCHEMA_VERSION = 73;

// Invite landing (#630, 074): get_invite_preview plus a case-insensitive
// claim_pending_invite.
// RELEASED by this release PR, which raises the ceiling to 74 and clears the held set
// (067 / 068 / 069 / 070 / 071 / 072 / 073 pattern). Applied on v2 prod 2026-12-23 10:37:01 AM ET,
// ledger #64 20261223153701 invite_landing_rpc, all 3 operations at stamp 74 (Tim card
// t2601s10255, approved 10:33 AM ET; backup gtho-v2-prod-2026-12-23-pre-074 verified first:
// parity 104 tables, 18,404 rows, 0 diffs). get_invite_preview is SECURITY DEFINER with
// search_path '' and a bot guard; claim_pending_invite now matches the invite email without
// regard to case. No column or table, so STAGED_TABLES has no entry and STAGED_COLUMNS[74]
// stays as the empty proof. The farm name and the invited-email prefill turn on once
// the ceiling reaches 74 and 74 is not held (isInviteLandingReleased).
// The web app uses that once this release is live. gtho-mcp and gtho-onboarding read the
// ceiling only after both are redeployed together (Tim card t2601s10255). Edge functions were
// untouched at apply: gtho-mcp v29, gtho-onboarding v24.
export const INVITE_LANDING_SCHEMA_VERSION = 74;
// Migration 075 (supplier names on stored-feed batches, batches.supplier).
// RELEASED by this release PR, which raises the ceiling to 75 and clears the held set
// (067 / 068 / 069 / 070 / 071 / 072 / 073 / 074 pattern). Tim approved the apply and go-live
// on card t2679s10590 (Dec 25, 2026, 6:13 AM ET) after the verified pre-075 backup
// gtho-v2-prod-2026-12-24-pre-075 (104 tables, 19,510 rows, 0 count diffs, 0 content diffs,
// SHA256SUMS 242/242 OK). Migration 075 was applied on prod (ledger 20261225111412
// batch_supplier). Schema 75 is released. After this release went live, gtho-mcp (v33) and
// gtho-onboarding (v26) were redeployed and are live at ceiling 75.
// STAGED_COLUMNS[75] stays as the restore proof for batches.supplier. The batch sheet Supplier
// field, the batch entity supplier payload, and the Reports #6/#7 Supplier column turn on once
// the ceiling reaches 75 and 75 is not held (isBatchSupplierReleased). That gate is open:
// the web app, gtho-mcp (v33) and gtho-onboarding (v26) are live at ceiling 75.
export const BATCH_SUPPLIER_SCHEMA_VERSION = 75;
// Migration 076 (certification standards capture).
// RELEASED by this release PR, which raises the ceiling to 76 and clears the held set
// (067 / 068 / 069 / 070 / 071 / 072 / 073 / 074 / 075 pattern). Applied on v2 prod
// Dec 26, 2026, 3:47:01 PM ET, ledger 20261226204701 certification_standards_capture,
// all operations at schema 76. Brief: session_briefs/CERTIFICATION_STANDARDS_PR2A_2026-12-26.md.
// STAGED_COLUMNS[76] stays as the restore proof for the 25 additive columns. Certification
// standards capture, archive-instead-of-delete, and the Reports Hub columns turn on once
// the ceiling reaches 76 and 76 is not held (isCertificationCaptureReleased). The web app
// uses that once this release is live. gtho-mcp and gtho-onboarding read the ceiling only
// after both are redeployed together by GTHO Design after this PR merges. TOOL_VERSION stays '16'.
export const CERTIFICATION_CAPTURE_SCHEMA_VERSION = 76;
// Migration 077 (declared grazing seasons, supplement log, certification attachments).
// RELEASED by this release PR, which raises the ceiling to 78 and clears the held set
// (067 / 068 / 069 / 070 / 071 / 072 / 073 / 074 / 075 / 076 pattern). Applied on v2 prod
// Dec 27, 2026, ledger 20261227071034 certification_seasons_supplements_attachments,
// together with 078 (ledger 20261227071041 farm_settings_unweaned_adg). Backup
// gtho-v2-prod-2026-12-27-pre-077-078 verified first (0 PGlite mismatches). Ledger
// has 68 rows. All 3 operations are at schema 78.
// STAGED_COLUMNS[77] and STAGED_TABLES[77] stay as the restore proofs. Declared grazing
// seasons, the supplement log, and private certification attachments turn on once the
// ceiling reaches 77 and 77 is not held (isCertificationRecordsReleased). The web app
// uses that once this release is live. gtho-mcp and gtho-onboarding read the ceiling only
// after both are redeployed together by GTHO Design after this PR merges. TOOL_VERSION stays '16'.
export const CERTIFICATION_RECORDS_SCHEMA_VERSION = 77;
// Migration 078 (farm_settings unweaned ADG defaults).
// RELEASED by this same release PR. Applied on v2 prod Dec 27, 2026, ledger
// 20261227071041 farm_settings_unweaned_adg. STAGED_COLUMNS[78] stays as the restore proof.
// Settings, Tools, Animals, and the weight-history tag turn on once the ceiling
// reaches 78 and 78 is not held (isUnweanedAdgReleased). gtho-mcp and gtho-onboarding
// are redeployed by GTHO Design after this PR merges. TOOL_VERSION stays '16'.
export const UNWEANED_ADG_SCHEMA_VERSION = 78;
// Migration 079 (weight refresh runs).
// RELEASED by this release PR, which raises the ceiling to 79 and clears the held set
// (067 / 068 / 069 / 070 / 071 / 072 / 073 / 074 / 075 / 076 / 077 / 078 pattern).
// Applied on v2 prod Dec 27, 2026, ledger 20261227182726 weight_refresh_runs.
// Backup gtho-v2-prod-2026-12-27-pre-079. Ledger has 69 rows. All 3 operations are at schema 79.
// STAGED_COLUMNS[79] and STAGED_TABLES[79] stay as the restore proofs. Animals Refresh past
// weights and Undo turn on once the ceiling reaches 79 and 79 is not held
// (isWeightRefreshRunsReleased). The web app uses that once this release is live.
// gtho-mcp and gtho-onboarding are redeployed by GTHO Design after this PR merges.
// TOOL_VERSION stays '16'.
export const WEIGHT_REFRESH_RUNS_SCHEMA_VERSION = 79;
// Migration 080 (connector gaps copied into farm Feedback).
// RELEASED by this release PR, which raises the ceiling to 80 and clears the held set.
// 080 is applied on prod at go-live under a Tim card, before this release PR merges; the apply ledger is recorded then.
// STAGED_COLUMNS[80] is the empty function-only proof (072–074 pattern) and stays after release.
// Disclosure wording turns on once the ceiling reaches 80 and 80 is not held (isGapFeedbackReleased).
// TOOL_VERSION stays '16'.
export const GAP_FEEDBACK_SCHEMA_VERSION = 80;
// Migration 081 (paddock_observations.trample_pct).
// RELEASED by this release PR, which raises the ceiling to 81 and clears the held set.
// 081 is applied on prod at go-live under a Tim card, before this release PR merges; the apply ledger is recorded then.
export const TRAMPLE_PCT_SCHEMA_VERSION = 81;
export const HELD_SCHEMA_VERSIONS = [];
// Retain this proof manifest after promotion: restore must still prove every
// prerequisite column. Entries <= the compiled ceiling are released, not held.
// The legacy export name is shared by the independent column-proof API.
export const STAGED_COLUMNS = {
  // 081 (paddock_observations.trample_pct, released). Proof for restore. No new table.
  81: {
    paddock_observations: ['trample_pct'],
  },
  // 080 (connector gaps copied into Feedback, released).
  // Function-only: empty proof, same as 072–074. Keep this proof after release.
  80: {},
  // 079 (weight refresh runs, released). Proof for restore.
  79: {
    weight_refresh_runs: [
      'id', 'operation_id', 'created_by', 'created_at', 'updated_at',
      'date_from', 'date_to', 'filter_summary', 'affected_windows',
      'undone_at', 'undone_by', 'undo_result',
    ],
  },
  // 078 (farm_settings unweaned ADG defaults, released). Proof for restore. No new table.
  78: {
    farm_settings: ['unweaned_adg_calf_kg_day', 'unweaned_adg_lamb_kg_day', 'unweaned_adg_kid_kg_day'],
  },
  // 077 (certification seasons, supplement log, attachments, released). Proof for restore.
  77: {
    grazing_seasons: ['id', 'operation_id', 'season_year', 'start_date', 'end_date', 'notes', 'archived_at', 'created_at', 'updated_at'],
    supplement_logs: ['id', 'operation_id', 'fed_on', 'fed_time', 'animal_id', 'group_id', 'batch_id', 'supplement_name', 'supplement_kind', 'amount', 'unit', 'head_count', 'receipt_ref', 'notes', 'archived_at', 'created_at', 'updated_at'],
    certification_attachments: ['id', 'operation_id', 'subject_type', 'subject_id', 'kind', 'label', 'file_name', 'storage_path', 'mime_type', 'byte_size', 'uploaded_by', 'archived_at', 'created_at', 'updated_at'],
  },
  // 076 (certification standards capture, released): 25 additive columns. Proof for restore.
  76: {
    operations: ['certification_standards'],
    batches: [
      'forage_crop_stage', 'grain_free_attested', 'organic_certified',
      'organic_certificate_ref', 'supplier_attestation_ref',
    ],
    animals: [
      'origin_type', 'born_raised_usa', 'source_farm', 'source_program_status',
      'acquired_date', 'aga_affidavit_received', 'aga_affidavit_ref',
      'exit_type', 'exit_destination',
      'disqualified_standards', 'disqualified_at', 'disqualification_reason', 'certifier_notified_at',
      'archived_at',
    ],
    animal_treatments: ['treatment_class', 'receipt_ref', 'archived_at'],
    event_paddock_windows: ['confinement_reason', 'confinement_note'],
  },
  // 075 (supplier names on stored-feed batches, released): batches.supplier.
  75: {
    batches: ['supplier'],
  },
  // 074 (invite landing, released): two functions. No backup column.
  // Empty proof so a ceiling of 74 can pass serverHasStagedColumns.
  74: {},
  // 073 (Farm Assistant stored-feed atomics, released): two functions. No backup column.
  // Empty proof so a ceiling of 73 can pass serverHasStagedColumns.
  73: {},
  // 072 (location-to-location batch transfers, released): a function only. No backup column.
  // Empty proof so a ceiling of 72 can pass serverHasStagedColumns.
  72: {},
  // 071 (guided-setup 60-day window, released): a CHECK on onboarding_sessions, which is not in
  // BACKUP_TABLES. Empty proof so a ceiling of 71 can pass serverHasStagedColumns.
  71: {},
  // 070 (signup alert, released): signup_alerts is server only, not in BACKUP_TABLES. Empty proof so a ceiling of
  // 70 can pass serverHasStagedColumns once released.
  70: {},
  // 069 (signup hardening, released): user_profiles is per person, not in BACKUP_TABLES. Empty proof so a
  // ceiling of 69 can pass serverHasStagedColumns.
  69: {},
  // 068 (#437 PR D Phase 2 D3-M1, released): server-only draft tables, none in BACKUP_TABLES. Empty proof so a
  // ceiling of 68 can pass serverHasStagedColumns.
  68: {},
  // 067 (#437 PR D Phase 2 D3a, released): server-only upload tables and two operation_setup columns,
  // none in BACKUP_TABLES. Empty proof so a ceiling of 67 can pass serverHasStagedColumns.
  67: {},
  // 066 (#437 P6f, released): server-only lifecycle tables, none in BACKUP_TABLES. Empty proof so a
  // ceiling of 66 can pass serverHasStagedColumns.
  66: {},
  // 065 (#437 PR D Phase 1a, released): the G5 transcript session link. assistant_conversations
  // is in BACKUP_TABLES, so a backup that carries session_id is refused below the ceiling.
  65: { assistant_conversations: ['session_id'] },
  // 064 (#437 PR C1, released): RPC, policy and connector_connections columns only.
  // None of the connector tables are in BACKUP_TABLES. Empty proof so a ceiling
  // of 64 can pass serverHasStagedColumns.
  64: {},
  // 063 (#612 Part 2, released): lactation cohorts for female bulk lots. Proven on restore at ceiling 63.
  63: { animal_lactation_periods: ['operation_id', 'animal_id', 'head_count', 'start_date', 'end_date', 'calved_on', 'notes', 'created_at', 'updated_at'] },
  // 062 (#600 slice 2, released): All assignee flag. Proven on restore at ceiling 62.
  62: { todos: ['assign_to_all'] },
  // 061 (#437 PR B, released): the Q-T3 switch. Proven on restore at ceiling 61.
  61: { farm_settings: ['connector_share_member_names'] },
  // 060 (#437 / #552): the 11 new tables are not in backups or the sync registry,
  // so no columns to prove. Kept so a ceiling of 60 can pass serverHasStagedColumns.
  60: {},
  // 059 (#487): indexes only, so no columns to prove. Kept so a ceiling of 59
  // can pass serverHasStagedColumns; the earlier steps are still proven on restore.
  59: {},
  // 057 (#388): policy, grant and RPC only, so no columns to prove. Kept so a
  // later ceiling of 57 or 59 can pass serverHasStagedColumns.
  57: {},
  // 056 (#536): policy and trigger only, so no columns to prove. Kept so a ceiling of 56
  // passes serverHasStagedColumns; the earlier steps are still proven on restore.
  56: {},
  55: {
    stored_feed_plan_rows: ['amount_source'],
    // #377 slice 3: the lock table (also in STAGED_TABLES) and the batch budget flag.
    stored_feed_plan_locks: ['operation_id', 'plan_id', 'locked_at', 'note', 'opening_on_hand_kg_dm', 'plan_snapshot', 'superseded_at'],
    batches: ['include_in_budget'],
  },
  52: {
    stored_feed_plans: ['operation_id', 'farm_id', 'period_start', 'period_end'],
    stored_feed_plan_rows: ['operation_id', 'plan_id', 'start_date', 'end_date'],
  },
  51: {
    farm_settings: ['dairy_mode', 'milk_kg_per_l', 'milk_grazing_offset_days', 'milk_totals_mode'],
    groups: ['is_milking'],
    milk_pickups: ['operation_id', 'farm_id', 'picked_up_at', 'weight_kg'],
    calf_milk_feedings: ['operation_id', 'farm_id', 'fed_at', 'volume_l', 'kg_per_l_snapshot'],
  },
  50: { farm_settings: ['include_archived_locations_in_metrics'] },
  49: {
    farm_settings: [
      'season_start_month',
      'season_start_day',
      'season_end_month',
      'season_end_day',
    ],
  },
  48: {
    farm_settings: [
      'return_to_cycle_days_cattle',
      'return_to_cycle_days_sheep',
      'return_to_cycle_days_goat',
    ],
  },
  47: {
    farm_settings: [
      'preg_check_min_days_since_exposure_cattle',
      'preg_check_min_days_post_calving_cattle',
      'preg_check_min_days_since_exposure_sheep',
      'preg_check_min_days_post_calving_sheep',
      'preg_check_min_days_since_exposure_goat',
      'preg_check_min_days_post_calving_goat',
    ],
  },
  46: { animals: ['confirmed_bred_date'] },
  45: {
    historical_feedings: ['operation_id', 'source_key', 'species', 'unit_snapshot', 'weight_per_unit_kg_snapshot', 'dm_pct_snapshot'],
    historical_animal_basis: ['operation_id', 'source_key', 'species', 'head_count', 'avg_weight_kg', 'dmi_pct_snapshot'],
  },
  44: { dose_units: ['operation_id'], input_product_units: ['operation_id'] },
  42: { ai_bulls: ['epds'], animal_breeding_records: ['sire_name'] },
  43: {
    event_feed_check_items: ['feed_type_id', 'unit_snapshot', 'weight_per_unit_kg_snapshot', 'dm_pct_snapshot'],
    event_feed_entries: ['feed_type_id', 'unit_snapshot', 'weight_per_unit_kg_snapshot', 'dm_pct_snapshot', 'kind', 'transfer_id', 'return_batch_id', 'return_storage_location_id'],
  },
};

// Whole tables created by a staged migration. Until the ceiling reaches the
// version, backup export/restore must not touch them (they may not exist yet).
// Kept after release, like STAGED_COLUMNS; entries <= the ceiling are released.
export const STAGED_TABLES = {
  45: ['historical_feedings', 'historical_animal_basis'],
  51: ['milk_pickups', 'calf_milk_feedings'],
  52: ['stored_feed_plans', 'stored_feed_plan_rows'],
  55: ['stored_feed_plan_locks'],
  63: ['animal_lactation_periods'],
  // 077 (declared grazing seasons, supplement log, certification attachments, released). Proof for restore.
  77: ['grazing_seasons', 'supplement_logs', 'certification_attachments'],
  // 079 (weight refresh runs, released). Proof for restore.
  79: ['weight_refresh_runs'],
};

/** #449: true once the dairy schema (051) is released in this build. */
export function isDairySchemaReleased(ceiling = RELEASED_SCHEMA_VERSION) {
  return ceiling >= DAIRY_SCHEMA_VERSION;
}

/** #436: true once the stored-feed plan schema (052) is released in this build. */
export function isStoredFeedPlanReleased(ceiling = RELEASED_SCHEMA_VERSION) {
  return ceiling >= STORED_FEED_PLAN_SCHEMA_VERSION;
}

/** #516: true once the amount_source column (055) is released in this build. */
export function isAmountSourceReleased(ceiling = RELEASED_SCHEMA_VERSION) {
  return ceiling >= STORED_FEED_AMOUNT_SOURCE_SCHEMA_VERSION;
}

/** #377 slice 3: true once the plan-lock table (055) is released in this build. */
export function isPlanLockReleased(ceiling = RELEASED_SCHEMA_VERSION) {
  return ceiling >= STORED_FEED_LOCK_SCHEMA_VERSION;
}

/** #377 slice 3 (Bf1): true once batches.include_in_budget (055) is released. Until then every batch is budgeted. */
export function isBatchBudgetFlagReleased(ceiling = RELEASED_SCHEMA_VERSION) {
  return ceiling >= STORED_FEED_LOCK_SCHEMA_VERSION;
}

/** True when `table` is not created by a schema above the compiled ceiling. */
export function isTableReleased(table, ceiling = RELEASED_SCHEMA_VERSION) {
  return !Object.entries(STAGED_TABLES).some(([version, tables]) => Number(version) > ceiling && tables.includes(table));
}
/** #600 slice 2: true once todos.assign_to_all (062) is released in this build. */
export function isAssignToAllReleased(ceiling = RELEASED_SCHEMA_VERSION) {
  return ceiling >= ASSIGN_TO_ALL_SCHEMA_VERSION;
}

/** #612 Part 2: true once animal_lactation_periods (063) is released in this build. */
export function isLactationPeriodsReleased(ceiling = RELEASED_SCHEMA_VERSION) {
  return ceiling >= LACTATION_PERIODS_SCHEMA_VERSION;
}

/** #437 P6f: the guided-setup lifecycle (066) is used only once the client releases 66. */
export function isSetupLifecycleReleased(ceiling = RELEASED_SCHEMA_VERSION) {
  return Number.isInteger(ceiling) && ceiling >= SETUP_LIFECYCLE_SCHEMA_VERSION;
}

/** #437 PR D Phase 2 D3a: file uploads in guided setup (067) are used only once the client releases 67. */
export function isOnboardingUploadsReleased(ceiling = RELEASED_SCHEMA_VERSION) {
  return Number.isInteger(ceiling) && ceiling >= ONBOARDING_UPLOADS_SCHEMA_VERSION;
}

/**
 * #437 PR D Phase 2 D3-M1: the guided-setup draft table (068) is used only once 68 is released
 * (ceiling >= 68 and 68 not held). Until then file mappings keep the D3a row cards.
 */
export function isOnboardingDraftReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling) && ceiling >= ONBOARDING_DRAFT_SCHEMA_VERSION && !held.includes(ONBOARDING_DRAFT_SCHEMA_VERSION);
}

/**
 * Signup hardening: user_profiles (069) is read and written, and the email + profile gate is enforced,
 * only once 69 is released (ceiling >= 69 and 69 not held).
 */
export function isUserProfilesReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling) && ceiling >= USER_PROFILES_SCHEMA_VERSION && !held.includes(USER_PROFILES_SCHEMA_VERSION);
}

/** 070 signup alert: true only once the ceiling reaches 70 and 70 is not held. Bookkeeping only (no reader). */
export function isSignupAlertsReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling) && ceiling >= SIGNUP_ALERTS_SCHEMA_VERSION && !held.includes(SIGNUP_ALERTS_SCHEMA_VERSION);
}

/**
 * Guided-setup 60-day window (071): true only once the ceiling reaches 71 and 71 is not held.
 * Until then a new session lasts 7 days and extend stops at 30 days from the start.
 */
export function isGuidedSetup60DayReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling) && ceiling >= GUIDED_SETUP_60_DAY_SCHEMA_VERSION && !held.includes(GUIDED_SETUP_60_DAY_SCHEMA_VERSION);
}

/**
 * Farm Assistant location-to-location batch transfers (072): true only once the ceiling
 * reaches 72 and 72 is not held. Until then a move between places is refused as a first placement.
 */
export function isConnectorBatchTransferReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling) && ceiling >= CONNECTOR_BATCH_TRANSFER_SCHEMA_VERSION && !held.includes(CONNECTOR_BATCH_TRANSFER_SCHEMA_VERSION);
}

/**
 * Farm Assistant stored-feed atomics (073): true only once the ceiling reaches 73 and 73 is not held.
 * Until then a first placement still has to match a balance already stored, and a feeding does not change stock.
 */
export function isConnectorBatchAtomicsReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling) && ceiling >= CONNECTOR_BATCH_ATOMICS_SCHEMA_VERSION && !held.includes(CONNECTOR_BATCH_ATOMICS_SCHEMA_VERSION);
}

/**
 * Invite landing preview (#630, 074): true only once the ceiling reaches 74 and 74 is not held.
 * Until then get_invite_preview is not called. An invite link still opens Create your account
 * with generic copy, and the confirmation redirect still carries the invite token.
 */
export function isInviteLandingReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling) && ceiling >= INVITE_LANDING_SCHEMA_VERSION && !held.includes(INVITE_LANDING_SCHEMA_VERSION);
}

/**
 * true only once the ceiling reaches 75 and 75 is not held. Until then the batch sheet hides Supplier,
 * the batch entity does not send supplier, and Reports #6/#7 show no Supplier column.
 */
export function isBatchSupplierReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling) && ceiling >= BATCH_SUPPLIER_SCHEMA_VERSION && !held.includes(BATCH_SUPPLIER_SCHEMA_VERSION);
}

/**
 * Certification standards capture (076): true only once the ceiling reaches 76 and 76 is not held.
 * Until then capture fields, archive-instead-of-delete, and the Reports Hub columns stay off.
 */
export function isCertificationCaptureReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling) && ceiling >= CERTIFICATION_CAPTURE_SCHEMA_VERSION && !held.includes(CERTIFICATION_CAPTURE_SCHEMA_VERSION);
}

/**
 * Certification records (077): declared grazing seasons, the supplement log, and
 * private attachments. True only once the ceiling reaches 77 and 77 is not held.
 */
export function isCertificationRecordsReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling)
    && ceiling >= CERTIFICATION_RECORDS_SCHEMA_VERSION
    && !held.includes(CERTIFICATION_RECORDS_SCHEMA_VERSION);
}

/**
 * Unweaned ADG defaults (078): true only once the ceiling reaches 78 and 78 is not held.
 * Until then Settings, Tools, Animals, and weight-history badges stay off, and the
 * three farm_settings columns are not pushed.
 */
export function isUnweanedAdgReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling)
    && ceiling >= UNWEANED_ADG_SCHEMA_VERSION
    && !held.includes(UNWEANED_ADG_SCHEMA_VERSION);
}

/**
 * Weight refresh runs (079): true only once the ceiling reaches 79 and 79 is not held.
 * Animals then shows Refresh past weights for an owner or admin, and Undo works across
 * devices. Settings → Tools no longer has the older past-weight row.
 */
export function isWeightRefreshRunsReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling)
    && ceiling >= WEIGHT_REFRESH_RUNS_SCHEMA_VERSION
    && !held.includes(WEIGHT_REFRESH_RUNS_SCHEMA_VERSION);
}

/**
 * Gap reports copied into farm Feedback (080): true only once the ceiling reaches 80
 * and 80 is not held. Until then report_gap, the guide, and too_large keep today's wording.
 * The two reportGap bug fixes are not gated on this.
 */
export function isGapFeedbackReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling)
    && ceiling >= GAP_FEEDBACK_SCHEMA_VERSION
    && !held.includes(GAP_FEEDBACK_SCHEMA_VERSION);
}

/**
 * Grazing close-out trample percentage (081): true only once the ceiling reaches 81
 * and 81 is not held. Until then toSupabaseShape() omits trample_pct so nothing writes
 * the unapplied column.
 */
export function isTramplePctReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS) {
  return Number.isInteger(ceiling)
    && ceiling >= TRAMPLE_PCT_SCHEMA_VERSION
    && !held.includes(TRAMPLE_PCT_SCHEMA_VERSION);
}
