# Move wizard residual hint (OI-0289 / #583)

**Status:** **SPEC LOCKED / READY FOR BUILD** 2026-12-04 7:26 AM ET.
**Authority:** Design lock. Issue #583 already said no Tim decision is required. This brief answers Build's lock questions against the live code on main `3d2a5b7`.
**Issue:** #583 (labels locked + build queue after this lock). **OI:** OI-0289.
**Package:** **D0** — no SQL, no migration. Size S (well under one session).
**Related:** OI-0259 (blank / non-numeric / negative remaining already blocked), OI-0136, OI-0162, V2_UX_FLOWS §6, #437 PR B (no file overlap; may proceed in parallel, t1976u), Tim's feed-batch move request (t1977u / t1978u; separate OI, no file overlap).
**Queue:** Independent of the connector and of the feed-batch move. Build's second parallel item after that move request (t1978u). Does not jump a Tim-card item.

---

## 1. Problem

In the Move wizard Feed Transfer step, choosing **Move to new paddock** with remaining **0** fails the Save pre-flight in `src/features/events/move-wizard.js` (the `poolWritesEnabled()` branch around line 768):

```js
if (!poolConversion(pool) || !Number.isFinite(qty) || qty <= 0 || qty > pool.q + 1e-8) {
  statusEl.textContent = t('pool.unavailable');
  return;
}
```

`pool.unavailable` is: "This pool needs a usable conversion and an available positive quantity before carrying it."

That copy is for a pool that cannot be carried (missing conversion, or no positive quantity available to move). When the farmer has deliberately entered remaining 0 under Move, it reads as if the pool is broken. The right action is to pick **Leave as residual** with 0 (that path already records a close reading of 0 and does not transfer).

This is pre-existing. It is not a #574 or #582 regression. Noticed 2026-12-03.

---

## 2. Locked behaviour

### 2.1 Copy and key

Add one key to `src/i18n/locales/en.json` (the only locale file), next to the other `event.feedTransfer*` strings:

| Key | Copy |
|---|---|
| `event.feedTransferNothingToCarry` | Nothing to carry — choose Leave as residual. |

The em dash matches `event.feedTransferAllZero`. "Leave as residual" is the exact radio label (`event.feedTransferResidualLabel`). Do not reuse `pool.unavailable` for this case.

### 2.2 Behaviour table

The table is for a leftover stored-feed line that the wizard is already showing (pools with live remaining `<= 0` are already skipped, OI-0162-A). The OI-0259 gate runs first, then the Move pre-flight.

| Remaining input | Choice | Conversion | Save result |
|---|---|---|---|
| Blank | Move or Residual | any | `event.feedTransferResidualAmountBlocked` (OI-0259, unchanged) |
| Non-numeric | Move or Residual | any | `event.feedTransferResidualAmountBlocked` (OI-0259, unchanged) |
| Negative (e.g. `-1`, `-2`) | Move or Residual | any | `event.feedTransferResidualAmountBlocked` (OI-0259, unchanged) — **not** the new hint |
| Numeric `0` (including `0.0` and `-0`) | **Move to new paddock** | usable (`poolConversion(pool)` is truthy) | **New hint** `event.feedTransferNothingToCarry`. No writes. |
| Numeric `0` | **Move to new paddock** | missing or unusable | `pool.unavailable` (conversion takes priority) |
| Numeric `0` | **Leave as residual** | any | Existing Residual path: close reading of 0, no dest transfer. Already valid. |
| Positive, `<= pool.q` | **Move to new paddock** | usable | Existing carry path. Unchanged. |
| Positive, `> pool.q` | **Move to new paddock** | usable or not | `pool.unavailable` (cannot carry more than available). Unchanged. |
| Positive | **Move to new paddock** | missing or unusable | `pool.unavailable`. Unchanged. |

### 2.3 Check order

Do not rewrite the OI-0259 loop (currently just above the pool pre-flight). It already blocks blank, non-numeric, and `Number(v) < 0` with `event.feedTransferResidualAmountBlocked` for both Move and Residual.

Split the combined condition in the `poolWritesEnabled()` Move pre-flight. After OI-0259 has passed, for each Move-choice line:

1. If `!poolConversion(pool)` **or** `qty > pool.q + 1e-8` → `pool.unavailable` and return. (`!Number.isFinite(qty)` should not occur after OI-0259 except Infinity, which falls into the over-available branch.)
2. Else if `qty === 0` (treat `-0` as 0) → `event.feedTransferNothingToCarry` and return. No writes.
3. Else carry as today.

### 2.4 Negative remaining ruling

**Negative remaining stays the OI-0259 blocked-save error.** It does not get the new hint.

The remaining input is `type="number"` with `min="0"` and no prefill (`src/features/events/move-wizard.js` around line 511). `min="0"` does not reliably stop a typed negative from reaching Save; the OI-0259 gate is the real block, and existing tests already cover it:

- `tests/unit/move-wizard-residual-input.test.js` — "Residual with negative input blocks Save"; "Move with NaN or negative remaining blocks Save"
- `tests/unit/move-wizard-step3-close-check.test.js` — "blocks Save on Move when remaining is blank, NaN, or negative"

Those tests must keep passing. A preliminary note that the hint might include `<= 0` (negatives) is withdrawn: the issue body already kept negatives on the blocked-save error, and the live gate already does that.

### 2.5 Non-pool dry-run path (below line 768) — out of scope

The `pool.unavailable` check lives only inside `if (poolWritesEnabled()) { ... continue; }`. The dry-run immediately below (the `FeedEntryEntity.create` / `validate` path) runs only when `poolWritesEnabled()` is false. It never shows `pool.unavailable`. A remaining of 0 under Move there fails `FeedEntryEntity.validate` with the raw entity string `quantity must be a positive number`.

`poolWritesEnabled` is `RELEASED_SCHEMA_VERSION >= 43`. Prod and current main are schema 60, so that fallback is not live. Do not retarget the legacy validator message in this PR.

---

## 3. Files

| File | Change |
|---|---|
| `src/features/events/move-wizard.js` | Split the ~768 pre-flight as in §2.3. Status uses `t('event.feedTransferNothingToCarry')` for the zero-Move hint. |
| `src/i18n/locales/en.json` | Add the key in §2.1. |
| `tests/unit/move-wizard-step3-close-check.test.js` and/or `tests/unit/move-wizard-residual-input.test.js` | Add the tests in §4. Prefer the schema-48 / pool-writes close-check file for the hint and conversion cases; keep the existing OI-0259 cases in both files. |

Do not touch `supabase/`. Do not change Residual-save behaviour, skip-on-zero rendering, or `feedTransferResidualAmountBlocked` copy.

---

## 4. Tests to add

1. **Move + remaining `0` + usable conversion** → status matches the new copy (or `/nothing to carry/i` plus `/leave as residual/i`). No dest event, no new close-reading check, no dest carry. This is the bug.
2. **Move + remaining `0` + missing or unusable conversion** → `pool.unavailable` (match `/usable conversion/` or `/unavailable/i`). Not the new hint. No writes.
3. **Existing:** Move or Residual with blank, non-numeric, or negative remaining still shows `event.feedTransferResidualAmountBlocked`. Must keep passing; do not retarget negatives to the new hint.
4. **Move + positive qty within `pool.q`** still carries (existing close-check test). Unchanged.
5. **Residual + remaining `0`** still saves a close reading of 0 and writes no dest carry. Add if not already present.
6. The new i18n key exists and equals the locked copy.

---

## 5. Out of scope

- The non-pool dry-run path (§2.5).
- Changing OI-0259, the `min="0"` attribute, or blocked-save copy.
- Auto-switching the radio to Leave as residual, or carrying 0.
- Pools already hidden by skip-on-zero (`group.total <= 0`).
- `#579` / OI-0287, `#572`, Edit move time, or connector / PR B files.
- SQL or a migration.

---

## 6. S1–S8 review criteria

Design will review the PR head against this rubric. Build should pre-flight it.

| # | Gate | Pass means |
|---|---|---|
| **S1 Scope** | Only the Move pre-flight hint in §2–§3. | No dry-run / pre-43 path change; no OI-0259 rewrite; no Residual-save change; no connector or #579 files; no SQL. |
| **S2 Data / schema** | D0. | No migration, no schema-release marker change, no prod write. |
| **S3 Messages** | Locked key and copy; check order in §2.3. | `event.feedTransferNothingToCarry` is used only for Move + numeric 0 + usable conversion. `pool.unavailable` still covers missing/unusable conversion and over-available qty. Negatives and blanks stay `event.feedTransferResidualAmountBlocked`. |
| **S4 Writes** | Hint and blocked-save are pre-flight. | Zero writes on the hint path and on every blocked-save path. Residual + 0 still writes only the close reading. |
| **S5 i18n** | One new `event.feedTransfer*` key. | Copy matches §2.1 exactly. No reuse of `pool.unavailable` for the zero-Move case. |
| **S6 Tests** | §4 matrix, Design can re-run. | Tests 1 and 2 are present. Existing negative/blank tests still pass and still assert the blocked-save copy. Existing tests are not weakened. |
| **S7 Docs** | Docs block in the PR body. | This brief followed; no prod UUIDs or project ref. `Docs unaffected because` only if a mapped area truly did not change — otherwise update the mapped docs (DOCS_MAP: `events/`, UX §6). |
| **S8 Residual** | Nothing left half-in. | Legacy dry-run message left as out of scope, not silently "fixed." No extra Feed Transfer behaviour shipped. |

---

## 7. Docs block (for the code PR body)

Use this block (adjust only if a listed file truly did not change):

```
Docs:
- session_briefs/MOVE_RESIDUAL_HINT_583_2026-12-04.md (followed; OI-0289 / #583)
- OPEN_ITEMS.md (OI-0289 already locked on the docs tip)
- V2_UX_FLOWS.md §6 (zero-remaining Move hint; already on the docs tip — rebase or note if this tip is not yet on main)
- DOCS_MAP.md (`events/` pointer; already on the docs tip)
- No SQL. No migration.
```

Code PRs merge on Design PASS plus this docs block (Tim t1927u). Design reviews S1–S8 and pays particular attention to S3, S4, S6 tests 1–3, and S8.

---

## 8. Open questions

None that only Tim can answer. Build should follow this brief; do not wait on another card.
