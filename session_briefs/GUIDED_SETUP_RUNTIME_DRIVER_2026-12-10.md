# Guided setup run-time driver: load the setup prompt and skills from private Supabase Storage (PR C)

**Date:** 2026-12-10 (America/New_York / ET), ~11:15 AM ET | **Owner:** GTHO Design | **For:** GTHO Build
**Parent:** #437 PR D, [`ONBOARDING_PR_D_2026-12-06.md`](ONBOARDING_PR_D_2026-12-06.md) §3.9, §15 ruling 6 and §18 | **Related:** OI-0303 (learning loop, not built)
**Status:** **SPEC, decided by Tim's card t2124s8505 (Q1 A, Q2 A, Q3 B).** Not started. This is a **later PR** (PR C), after PR B (the greeting) is live. It needs its own `gtho-onboarding` redeploy, which is a **Tim go-live card**. **Q-R1 answered (Tim, card t2129s8526, Q-R1 A, 2026-12-10 11:08 AM ET): a rollback to the previous approved version needs no card, and Tim must be told right away (§10).**
**Does not write:** Design does not write `src/`, `tests/` or `supabase/`. Build writes the loader, the publish script and the tests from this brief.

## 0. One paragraph

Today the setup assistant's prompt and skills are generated into the function at build time (`scripts/bundle-onboarding-prompt.mjs` writes `src/features/onboarding/server/prompt-bundle.js`), so every wording refinement needs a code change and a redeploy. Tim asked for the prompt to behave like an editable `agent.md` driver, so the process can be refined without a redeploy, and for every change to come to him first (t2123u, Q2 A). The design: the repo folder `bots/templates/gtho-onboarding/` stays the **reviewed source**. A **publish step** copies a landed version into a **private Supabase Storage bucket** as an **immutable, versioned, hashed** object and, on Tim's card, repoints an **`active`** pointer. The function loads the active version (cached about 5 minutes), checks the hash and the tool names, and **falls back to the bundled copy** on any problem. Each session records the version it used. **No migration, no new secret.**

## 1. Tim's words and decisions

- **t2123u (Dec 10, 10:52 AM ET):** "the guided setup should probably use a agent.md or something like that as the driver so no re-deploy is needed to refine the process. Would also be good to be able tro learn from each setup that come sthrough and improve teh process based on actual usage. (and build that concept in to the MD file with some sort of check with me when it wants to make a change"
- **Card t2124s8505 (Dec 10, 10:53 AM ET), as relayed by Orchestrator:**
  - **Q1 A** "A private file store in the app's backend, no database change (recommended)": Supabase Storage, private bucket, no migration.
  - **Q2 A** "Every change comes to me on a card showing what and why (recommended)": nothing goes live without Tim's yes.
  - **Q3 B** "No, ship the greeting now and redeploy again later": PR B first; this is a separate later PR with a second redeploy card.
  - **Q4 B** (learning loop may use outside farms' full conversations with a disclosure): OI-0303, not this PR.

## 2. What exists today (read-only check of `origin/main` `9e0da441`)

- `scripts/bundle-onboarding-prompt.mjs` `readTemplate(dir)` returns `{version, instructions}`: `INSTRUCTIONS.md`, then each `skills/*.md` in name order, each preceded by `<!-- skill: <file> -->`. `renderBundle` writes the generated `src/features/onboarding/server/prompt-bundle.js` (`ONBOARDING_PROMPT`). `--check` fails when the bundle is stale.
- `createOnboardingHandler({ prompt = ONBOARDING_PROMPT })` in `handler.js` decides `guidedReady` from `prompt.instructions` and `prompt.version`, and passes `prompt` to `createTurnRunner`. `turn.js` computes `conversationPins(prompt)` (`conversation_runtime_pin = gtho-onboarding@<prompt.version>`, `build_stamp = gtho-onboarding-fn@<ONBOARDING_FUNCTION_VERSION>`) and calls `ensureConversation` on the first turn.
- Tests (`tests/unit/onboarding/turn-parts.test.js`): the bundle is fresh; the bundled prompt names **exactly** `ONBOARDING_TOOL_NAMES` (found as backticked names among the known tool names; `commit` must not appear).
- The function already holds the service key (`config.serviceKey`) and an admin client; it needs **no new secret** to read Storage.
- The only Storage precedent is migration 040's private bucket for assistant artifacts (inserted into `storage.buckets` by migration, no `storage.objects` policies, bytes only through the service role). This brief needs no migration (Q1 A): its bucket is created once by the publish script (§6).
- **The audit table cannot take a new action without a migration** (`connector_audit_events.action` has a CHECK list), so this brief does not add audit actions. It logs through the function's structured log and records the version on the conversation row.

## 3. The design

### 3.1 Source of truth and flow

1. Design edits `bots/templates/gtho-onboarding/` (and bumps `VERSION`, adds a `CHANGELOG.md` line). It lands through Git Bridge as a docs commit, exactly as today.
2. **A change that should go live comes to Tim on a card** (§5). On his yes, Build runs the **publish step** on the landed commit.
3. The function loads the active version at run time. The **bundled copy** is still generated at build time and stays as the fallback, so a redeploy is never needed to change wording but is still safe.

### 3.2 What the driver is, and is not

- **Is:** the shared prompt and skills text (what `readTemplate` produces) plus a small manifest.
- **Is not:** the model name, the limits, the tool list or the walls. Model and limits stay secrets (a model change stays a Tim card, §15 ruling 2c). The **tool list is code** (`ONBOARDING_TOOL_NAMES`). The walls (I1 to I10: owner-only, no commit tool, farm-pinned login, data-never-instructions, limits, approve-only saves) are code and the database, never the driver. **A driver cannot add a tool, widen a limit or turn off a wall.**

### 3.3 Bucket and objects

- **Bucket:** one **private** bucket, working name **`gtho-onboarding-driver`** (Build may rename; it must be private, `public = false`).
- **Access:** **no `storage.objects` policy** for `anon` or `authenticated`. Only the service role can read or write. The function (service key) reads; the publish script (service key) writes. Farmers, the model and the browser can neither read nor write; **no signed URL is ever issued**.
- **Immutable version objects:** `versions/<semver>/driver.json`:

```json
{
  "schema": 1,
  "version": "0.2.0",
  "instructions": "<the full prompt text, exactly what readTemplate produces>",
  "sha256": "<hex sha256 of the UTF-8 bytes of `instructions`>",
  "tools": ["context", "list_tables", "…"],
  "terms": ["grazing", "feeding", "nutrient_prices", "…"],
  "source_commit": "<git sha the files came from>",
  "published_at": "2026-12-10T16:00:00Z",
  "card": "t0000s0000"
}
```

- **Never overwritten.** The publish step writes with no upsert and refuses if the version exists. A mistake is fixed by publishing a **new** version.
- **Active pointer:** one small object `active.json`:

```json
{ "schema": 1, "version": "0.2.0", "sha256": "<same sha256>", "previous": "0.1.0", "blocked": [], "activated_at": "2026-12-10T16:05:00Z", "card": "t0000s0000" }
```

  `active.json` is the **only mutable object**. `blocked` lists versions that must not be used even by a session pinned to them (§3.6).
- **Size limits:** `instructions` at most **120,000 characters** (today's bundle is under 50,000); `driver.json` at most 256 KiB.

### 3.4 Who can write, and what needs a card

- **Only the publish step (`scripts/publish-onboarding-driver.mjs`, service role) writes** to the bucket. It reads the service key from its environment on the machine that runs it, never prints it and never takes it as an argument.
- **Publishing a NEW version, and activating one that is not the previous approved version, need Tim's card** (Q2 A; rollback excepted, next bullet). The script enforces it as a **required `--card <id>` argument** for any write except `--rollback` (the id is stored in `driver.json` and `active.json`; a rollback records none and is marked `kind: rollback`). A dry run (no `--card`) builds the object, runs every check in §3.5 and prints the plain-words summary for the card; it writes nothing and needs no card.
- **Rollback needs no card (Tim, card t2129s8526, Q-R1 A).** Build or Orchestrator may roll back to the **previous approved version** (the `previous` value in `active.json`) without a card, and **Tim must be told right away**. The script's `--rollback` therefore does not take `--card`. It is refused when `previous` is missing, blocked, or was never approved. It logs the change (a `history/` object marked `rollback`, with who ran it and why) and prints the message for Orchestrator to pass to Tim. Adding the rolled-back-from version to `blocked` is allowed in the same run (§3.6).
- A card shows (§5): the version, what changed in plain words, why (evidence), the diff against the active version, the rollback target, and a plain statement that the walls and tools are unchanged.
- The function and the model have **no write path**. There is no tool that edits the driver (the prompt says so, `INSTRUCTIONS.md` §8).

### 3.5 What the function does at load time

New module (Build names it, for example `src/features/onboarding/server/driver-loader.js`), used where `prompt` is used today. Injectable `fetch` and `now` so it tests without a network.

1. **Resolve the version for a turn** (§3.6): the session's pin if it has one, else the active version.
2. **Cache.** The `active.json` result and each loaded version are kept in memory for **about 5 minutes** (a constant, `DRIVER_CACHE_MS = 300_000`). Inside the window there is **no** Storage call. A publish therefore reaches new sessions within about 5 minutes per function instance; no "refresh now" is needed. Version objects are immutable, so a loaded version never needs re-checking except for `blocked`.
3. **Fetch.** `GET` the object from Storage with the service key, a **2 s timeout**, at most **two** small reads per refresh (`active.json`, then `versions/<v>/driver.json` only when it is not cached).
4. **Verify, all of these, or reject:**
   - valid JSON, `schema` 1, `version` valid semver, equal to the pointer's version;
   - size within the limits above;
   - **`sha256(instructions)` equals both `driver.json.sha256` and `active.json.sha256`** (Web Crypto, no dependency);
   - **tools:** every name in `tools` is in the running function's `ONBOARDING_TOOL_NAMES` (so a driver written for a newer function than the one deployed is rejected); `commit` is never allowed; and every backticked name in `instructions` that is a known tool name (`TOOL_NAMES`, `ONBOARDING_TOOL_NAMES`, `commit`) is in `tools`. The same scan the bundle test uses decides what counts as "named";
   - **unregistered tool names:** every other backticked snake_case token that contains an underscore must be in the manifest's `terms` list (section ids, item ids, state names, and the like). A name that is neither a registered tool nor a declared term (for example a tool that does not exist) is **rejected**. The publish dry run builds `terms` and fails on an unexplained token, so Design sees it before a card. (Today's v0.2.0 text has about 25 such tokens, mostly table, column, error-code and id names such as `nutrient_prices`, `animal_classes`, `source_document` and `not_writable`; that is the first `terms` list, and Design reviews it once.)
5. **Fallback.** On **any** failure (not published, network or Storage error, timeout, bad JSON, hash mismatch, tool or term check, oversize, blocked) the function uses, in order: the **last good cached copy of the same version** if it has one, else the active version if that loads, else the **bundled copy**. It logs one structured line `{type:'driver-fallback', reason:<code>, version:<attempted>}` with **no content and no secret**, once per cache window per reason, not per request. **A guided setup never stops because the loader failed.**
6. **Never trusted on read:** the loaded text is used only as the model's `instructions`, as today (I8). It is never executed, never rendered to the browser and never merged with farm data.

### 3.6 Pinning, rollback and `blocked`

- **A session is pinned to the version active at its first turn** (for the greeting, its kickoff). That version goes into `conversation_runtime_pin` (`gtho-onboarding@<version>`, the existing format) when `ensureConversation` first writes the row. **Every later turn of that session loads the pinned version** (immutable, verified, cached). A session therefore never changes behaviour half-way through.
- **When the bundled copy was used** instead (fallback), the pin is `gtho-onboarding@<bundled version>+bundled`. Build confirms nothing parses the pin before relying on the suffix; if something does, use the plain format and a log line instead.
- **Pinned version unavailable or `blocked`:** the turn uses the active version (or the bundled copy if that fails too) and logs `driver-fallback` with reason `pin-unavailable` or `pin-blocked`. The pin on the row is not rewritten.
- **Rollback = repoint `active`.** The publish script `--activate <older version> --card <id>` rewrites `active.json` (new sessions get it within about 5 minutes). If a bad version already pinned sessions, add it to `blocked` in the same write; those sessions move to the active version on their next turn. A rollback is **audited** by the `active.json` history (below) and the log. **No card is needed for a rollback to the previous approved version (Tim, card t2129s8526, Q-R1 A); Tim must be told right away.** Going back to any other older version needs a card. Use the script's `--rollback` (below).
- **`--rollback` (new, Q-R1 A).** `scripts/publish-onboarding-driver.mjs --rollback --by <Build|Orchestrator> --reason "<plain words>"`, with no `--card`. It reads `active.json`, checks that its `previous` is a published version that was active before and is not `blocked`, then rewrites `active.json` to point at `previous` (the old active version becomes the new `previous`, so undoing a rollback (going back to the version just left) is a card decision, because the answer covers only the previous approved version). It writes `history/<UTC timestamp>-<version>.json` with `kind: rollback`, `from`, `to`, `by`, `reason` and `notified_orchestrator_at`. It prints a short notice: "Rolled the setup instructions back from <from> to <to>. Tell Tim right away (Q-R1 A)." The person who ran it sends that notice to Orchestrator at once. A `--block-current` option adds the version being left to `blocked`, for a bad version that sessions may have pinned.
- **History:** every write of `active.json` also writes `history/<UTC timestamp>-<version>.json` (the old and new pointer values and the card). That gives a trail with no audit-table change.

## 4. What this PR changes (for Build's scope check)

- **New:** the loader module; `scripts/publish-onboarding-driver.mjs` (with `--dry-run` as the default, `--init` to create the bucket, `--publish <version> --card <id>`, `--activate <version> --card <id>`, `--block <version> --card <id>`, `--rollback` (no card, previous approved version only)); tests; RUNBOOK additions.
- **Changed:** the handler and turn runner to resolve the driver per turn instead of using a build-time constant (the injected `prompt` stays the bundled fallback); `ONBOARDING_FUNCTION_VERSION` bumps minor (if PR B is `0.4.0`, this is `0.5.0`).
- **Unchanged:** the generator, the committed bundle and the "bundle is fresh" test (the bundle is still the fallback and still tested); every wall; the secrets list (still nine); no migration; no new table.

## 5. The card for a driver change (Q2 A)

Every driver change comes to Tim on one card from Orchestrator, with: the **version** (old to new), **what changed** in plain words (not a raw diff, but the diff is linked), **why** (the evidence, or "Design's own change" with the reason), **risk** ("the walls, tools, limits and model are unchanged"), and the **rollback target**. His yes authorises publishing and activating **exactly that version**. Any later edit is a new version and a new card. The one exception is a **rollback to the previous approved version**, which needs no card but must be told to Tim right away (Q-R1 A, §3.4, §3.6). The same rule is written into `INSTRUCTIONS.md` (§8) so the assistant and anyone reading the driver see it.

## 6. One-time setup, and go-live

1. **Bucket creation is a one-time setup step**, run by `publish-onboarding-driver.mjs --init` with the service role (a Storage API call, not a migration): creates `gtho-onboarding-driver` as private, with a file size limit and `application/json` only. It is a **production change, so it rides on the loader's go-live card** (the same card that approves the redeploy); it is not a separate card.
2. **Go-live order (one card):**
   1. Merge PR C; redeploy `gtho-onboarding`. With no bucket yet, every turn uses the bundled copy and logs `driver-fallback` reason `not-published` (no behaviour change).
   2. Run `--init`.
   3. Publish the **same version as the bundled one** and activate it (first active = bundled content, so nothing changes for farmers).
   4. Verify: start a test setup and read its `conversation_runtime_pin`; confirm no `+bundled` suffix; confirm the log shows a load, not a fallback.
3. Every later change is only steps "card, publish, activate, verify". No redeploy.

## 7. Cost, metering and caching

- Storage reads use the service key and cost **no provider tokens**; they are not counted in the onboarding request caps, the monthly stop or the $50 provider backstop.
- At most about two small GETs per instance per 5 minutes in steady state. A burst of new instances after a deploy is bounded by the same cache and the 2 s timeout.
- Nothing is metered per farm for loading the driver. Metering of turns is unchanged.

## 8. Acceptance tests

**Loader (unit, injected fetch and clock):**
- **R1** a valid active version loads and is used as `instructions`; its version is the session pin.
- **R2** inside 5 minutes there is one fetch total; after 5 minutes `active.json` is read again; a new version object is fetched once and cached.
- **R3** sha mismatch (object versus `driver.json.sha256`, or versus `active.json.sha256`) falls back, logs `driver-fallback` with a reason, and never throws to the farmer.
- **R4** a driver whose `tools` contains a name not in `ONBOARDING_TOOL_NAMES`, or that names `commit`, or that names a known tool absent from its own `tools`, is rejected.
- **R5** an undeclared backticked snake_case token with an underscore is rejected; the same token listed in `terms` is accepted.
- **R6** oversize, bad JSON, wrong `schema`, wrong semver and a pointer/object version mismatch are each rejected to the fallback.
- **R7** Storage error, 404 and a timeout over 2 s fall back (last good cached copy first, then bundled); the turn still succeeds.
- **R8** a session pinned to 0.2.0 keeps 0.2.0 after `active` moves to 0.3.0; a pin that is `blocked` or missing uses the active version and logs it; the pin on the row is not rewritten.
- **R9** fallback to the bundled copy writes `gtho-onboarding@<bundled>+bundled` (or the logged-only alternative if Build finds the suffix unsafe).
- **R10** no log line, error or response contains the driver text, the service key or an object URL with a token.
- **R11** `guidedReady` stays true with the bundled copy when Storage is unreachable.
- **R12** the function's import graph stays DOM-free and store-free (the existing test).

**Publish script (unit, fake Storage):**
- **P1** default is a dry run and writes nothing.
- **P2** any write without `--card` exits non-zero, **except `--rollback`**, which writes without `--card` but only when the target is the previous approved version.
- **P2a** `--rollback` refuses (non-zero, nothing written) when `active.json` has no `previous`, when `previous` is `blocked`, or when `previous` was never active. It requires `--by` and `--reason`.
- **P2b** a successful `--rollback` rewrites `active.json`, writes one `history/` object with `kind: rollback`, and prints the "Tell Tim right away" notice; `--block-current` adds the version left to `blocked`.
- **P3** `--publish` refuses an existing version (no overwrite).
- **P4** the `instructions` it builds are byte-identical to `readTemplate` for the same folder, and the sha256 matches an independent hash.
- **P5** the tool and term checks of §3.5 run at publish, so a bad driver never reaches the bucket.
- **P6** `--activate` writes `active.json` and one `history/` object; `--block` adds to `blocked`.
- **P7** the service key is read from the environment only and never printed.

**Runbook checks (Build adds to `supabase/functions/gtho-onboarding/RUNBOOK.md`):**
- read-only SQL that `storage.buckets` shows the bucket with `public = false`, and that no policy on `storage.objects` grants `anon` or `authenticated` access to it;
- watch the function log for `driver-fallback` (any `hash`, `tools` or `terms` reason after go-live is urgent; `not-published` before the first publish is expected);
- after each activation, one test session and a read of its `conversation_runtime_pin`;
- the rollback steps of §3.6, including `--rollback` (no card) and the rule to tell Tim right away through Orchestrator;

## 9. Interaction with the other items

- **PR B (greeting):** ships first with prompt v0.2.0 bundled. The first active driver is that same version (§6 step 3).
- **Self-improvement rule and OI-0303:** the rule lives in `INSTRUCTIONS.md` §8. The learning loop proposes driver edits; its proposals enter this same card-then-publish path and nothing else.
- **Disclosure (ONBOARDING_PR_D §18.7):** the driver holds no farm data and no personal data, so loading it adds nothing to what farmers are told. The learning loop is the part that touches the notices.
- **ZDR:** loading the driver is a Storage read, not a provider call. Nothing here changes the ZDR state or gates.

## 10. Open questions for Tim

- **Q-R1. May a rollback to the previous approved version happen without a new card?** Rolling back only returns to text Tim already approved, and it is the fast fix if a new version misbehaves.
  - **A ★.** Yes: Build or Orchestrator may repoint `active` to the **previous approved version** at once (and block the bad one), and must tell Tim straight away. Anything other than "the previous approved version" still needs a card.
  - B. No, every rollback needs a card too (slower; a bad version stays live until Tim answers).
  - **ANSWERED: A (Tim, card t2129s8526, 2026-12-10 11:08 AM ET, "Yes, roll back and tell me right away (recommended)", via Orchestrator).** Build or Orchestrator may roll back to the previous approved version without a card, and Tim must be told right away. A **new** version still needs a card (t2124s8505 Q2 A). Script: `--rollback` (§3.6, tests P2 to P2b).

Everything else here is a Design default under Q1 A, Q2 A and Q3 B: the bucket name, the 5-minute cache, the 2-second timeout, the size limits and the pin rules can be changed by a Design ruling without a Tim card.
