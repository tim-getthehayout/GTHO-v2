# gtho-mcp — operator notes

Build-owned operating notes for the `gtho-mcp` Edge Function (the farm connector MCP server, #437 PR B and C). The guided-setup function has its own notes in `../gtho-onboarding/RUNBOOK.md`.

## Release gate: deploy only at or above the stamped schema (OI-0324, brief `session_briefs/ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md`, "Dec 13 ruling" R8)

Its write tools refuse a farm stamped above the build's compiled ceiling (`RELEASED_SCHEMA_VERSION` in `src/data/schema-release.js`) with `schema_ahead` (`assertCeiling`, `src/features/connector/server/writes.js`). So after a migration apply, merge the release PR that raises the ceiling to the new stamp and clears `HELD_SCHEMA_VERSIONS` in the same window, pull main, then run the check and the deploy together (the deploy is on Tim's go-live card):

```
node scripts/check-release-ceiling.mjs --function gtho-mcp && npx -y supabase@2.122.1 functions deploy gtho-mcp --project-ref sxkmultsfsmfcijvsauf
```

The check is read only. It compares the ceiling compiled into this checkout with the highest `operations.schema_version` in prod and exits 0 (safe), 1 (refused: ceiling below the stamp) or 2 (could not decide; treat as a refusal). It reads the stamp with the service key in the environment (`SUPABASE_URL` of the prod project and `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_SECRET_KEYS`, never an argument, never printed), or from `--stamp <n>` taken from the read-only SQL `select max(schema_version) from public.operations;`. Full detail: `../gtho-onboarding/RUNBOOK.md` section 8.
