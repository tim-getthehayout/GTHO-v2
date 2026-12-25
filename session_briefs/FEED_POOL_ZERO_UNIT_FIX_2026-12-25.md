# Feed pool check shows "kg" and loses the hay unit on an empty pool — fix brief (LOCKED)

**Status:** LOCKED (Dec 25, 2026, 7:19 AM ET). Ready for GTHO Build off `main` `62ca070c2ce529fd0bd7c2f1c0a9184c1edcedf6`.
**Source:** Tim bug reports `t2680u` (Dec 25, 2026, 6:41 AM ET), `t2682ua0` (6:42 AM ET), `t2682ua1` (6:43 AM ET):
> "Why did my feed check switch to KG instead of bales? For weight should be lbs anyway but unit on hay is bales"

**Base:** `main` `62ca070c2ce529fd0bd7c2f1c0a9184c1edcedf6` (schema 75 released). Line numbers below are from that commit.
**Scope:** client code only. No SQL, no migration, no schema bump (`RELEASED_SCHEMA_VERSION` stays 75, `HELD_SCHEMA_VERSIONS` stays empty), `TOOL_VERSION` stays `'16'`, no prod data writes, no edge-function redeploy.

---

## 1. What Tim saw

1. **Edit feed pool observation** (Dec 23, 2026, 8:00 AM, `Round bale- Grass → F - 5`): subline `0 kg · Blended feed`, input `Remaining: 1` `kg`. (Tim deleted this observation from his iPhone at 6:42:08 AM ET; it is preserved in backup `gtho-v2-prod-2026-12-24-pre-075`.)
2. **Feed pool check** (Dec 25, 2026, 6:42–6:43 AM):
   - `F - 1` (1 bale left): `1 Round bale · Blended feed` / `Remaining: 1 Round bale` — correct.
   - `F - 5` (0 left): `0 kg · Blended feed` / `Remaining: 0 kg` — wrong.
   - `F - 4` (1 bale left): `1 Round bale · Blended feed` / `Remaining: 1 Round bale` — correct.
   - `F - 3` (0 left): `0 kg · Blended feed` / `Remaining: 0 kg` — wrong.
3. In all three screenshots the checkbox sits flush against its label text (`Round bale- Grass → …`, `Mark as residual`) with no horizontal gap.

Prod facts (read-only, `sxkmultsfsmfcijvsauf`, Down East Beef & Lamb, `unit_system = 'imperial'`, `America/New_York`, `schema_version = 75`):
- Dec 23 `F - 5` check `8576c76e` / item `39cd95f3`: `remaining_quantity = 0`, `unit_snapshot = null`, `weight_per_unit_kg_snapshot = null`, `dm_pct_snapshot = null`.
- 8 older zero readings on `E - 1` and `D` (Beef & Lamb and Dairy) also have `unit_snapshot = null`.

The stored data is not wrong or corrupted. A zero reading is allowed without conversion snapshots (`src/entities/event-feed-check-item.js:47` requires snapshots only when `remainingQuantity > 0`; `src/calcs/feed-pools.js:18-19` "A confirmed empty observation has known zero masses without a conversion"). The bug is in how the unit is worked out and displayed.

## 2. Root cause

### 2a. Live "Feed pool check": an emptied pool forgets its unit
- `src/calcs/feed-pools.js:23` `empty()` starts every pool with `unit: null`.
- `src/calcs/feed-pools.js:38`: when a pool's mass reaches 0 (a zero reading, or removals that empty it), replay resets `unit: null, massBased: false, estimate: false`.
- `src/calcs/feed-pools.js:25` `add()` returns early for `quantity === 0`, so a zero reading never carries a unit into the pool.
- `src/features/feed/pool-forms.js:24` `describe()` then prints `feedQuantityLabel(pool.q ?? '?', pool.unit || 'kg')`, and `pool-forms.js:38` sets the unit `<span>` (and its `data-unit`) to `residual?.unitSnapshot || pool.unit || 'kg'`. With `unit: null` both fall back to the literal `'kg'`, so an emptied round-bale pool reads `0 kg` and the Remaining unit reads `kg`.
- `pool-forms.js:49` `refresh()` (date/time change) repeats the same `pool.unit || 'kg'`.

### 2b. "Edit feed pool observation": the edit rebuilds the pool from the check alone
- `src/features/feed/pool-forms.js:28`: `if (check) { const old = replayFeedPools({ ...input, entries: [], checks: [check] }); pools = old; … }`.
- With `entries: []` the deliveries are gone. The anchor for the edited check starts `empty()` (`unit: null`), and a zero child is skipped by `add()` (`feed-pools.js:25`, and `feed-pools.js:111`). So the edited pool has `unit: null` **even when the stored item has a unit**, and the same `'kg'` fallbacks at lines 24 and 38 print `kg`.
- The stored Dec 23 item already had `unit_snapshot = null` (it was saved while the pool was empty, see 2c), so nothing on the row could supply the unit either.

### 2c. Saving a zero reading on an empty pool stores no unit
- `src/features/feed/pool-ledger.js:75-77` replays the full history up to just before the check (`beforeRecord`), then `:84` calls `poolReading(pool, row.remainingQuantity, row.unit ?? pool.unit)`.
- `src/calcs/feed-pools.js:40-43` `poolConversion()` returns `null` when `pool.q <= 0`, and `:52` stores `unitSnapshot: conversion?.unitSnapshot ?? null`. So every zero reading saved on an already-empty pool is stored with `unit_snapshot = null` (the Dec 23 row and the 8 older rows). The payload's `data-unit` is not what gets stored.
- A positive amount on an empty pool is still refused (`feed-pools.js:49-50`). That stays.

### 2d. Why "kg" and not "lb"
The `'kg'` is a hardcoded literal fallback, not a farm-unit conversion. Mass-based pools already display through `formatMeasure(pool.q, 'weight')` (`pool-forms.js:23-24`, OI-0278 S3 row 37), which prints `lb` on an imperial farm. The empty-pool fallback skips that helper, so an imperial farm sees `kg`.

### 2e. "Blended feed" is not part of the unit bug
`t('pool.blended')` = `"Blended feed"` (`src/i18n/locales/en.json:39`) is the default pool-kind tag in `describe()` (`pool-forms.js:24`): `massBased ? t('pool.mass') : estimate ? t('pool.estimate') : t('pool.blended')`. It was added with the pool feature in `958f1ea9` (Nov 10, 2026) and matches the locked FA-26 / OI-0214 pool model, where leftovers from several batches of one feed type are blended by mass (`OPEN_ITEMS.md:709`, `:717`). The two other tags are `"Blended count estimate"` (deliveries with different kg/unit) and `"Mixed/unverified units — as-fed mass only until empty"`. Tim's own screenshots show `· Blended feed` on the correct `1 Round bale` rows too, and his report only questions the unit. **Decision: leave "Blended feed" unchanged. No question for Tim.**

### 2f. Checkbox gap
- `src/styles/main.css:194-198` global reset: `*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }`. This removes the browser's default checkbox margin.
- The pool forms put the checkbox straight before the text in a plain `<label>` with no gap:
  - `pool-forms.js:41` select checkbox: `el('label', {}, [selected, poolLabel(pool)])`
  - `pool-forms.js:43` residual checkbox: `el('label', { style: { display: 'block', marginTop: 'var(--space-3)' } }, [box, t('pool.markResidual')])` (vertical margin only)
  - `pool-forms.js:63` Move feed pool select checkbox: `el('label', {}, [selected, poolLabel(pool)])`
- No CSS rule adds checkbox spacing anywhere. The existing app pattern for checkbox + text is `src/features/events/rotation-calendar/calendar-grid.js:1400`: `style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }`.

## 3. Required behavior

### 3.1 An emptied pool keeps the unit it had
- When replay empties a pool (`feed-pools.js:38`) or a pool is emptied by a zero reading, the pool keeps, for display and for stamping zero readings, the unit mode it had just before it became empty:
  - count pool in `bale` → `bale` (shown `Round bale` / `Round bales`);
  - mass-based pool (mixed/unverified units, canonical `kg`) → mass mode, shown through `formatMeasure` in the farm weight unit (`lb` imperial, `kg` metric).
- **Arithmetic is unchanged.** The reset of `q`, `m`, `d`, `estimate` and of the sticky mixed-unit mode stays exactly as today: "Mixed/unverified unit mode is sticky until an explicit empty reading" (`feed-pools.js:112`). A later delivery into the emptied pool starts a fresh unit mode exactly as today (`feed-pools.js:29-30`). Only the remembered display/stamp unit survives the empty state. How that remembered unit is carried (for example a separate field that no arithmetic reads) is Build's choice, as long as every existing reader of `pool.unit`, `pool.q`, `pool.m`, `pool.d`, `pool.massBased` sees unchanged values for non-empty pools and unchanged arithmetic everywhere.
- Existing consumers must not change results: `src/calcs/feed-run-rate.js:135` (`pool.massBased || !pool.unit ? null : pool.q`), `poolDailyObservation`, DMI-5/DMI-8, F1 close allocation, plausibility. If the remembered unit is kept in `pool.unit` itself, Build must prove these readers are unaffected (an empty pool has `q = 0`, but tests must show it).

### 3.2 Unit when the pool never held feed
If no delivery or reading before this point gives a unit (a pool known only from zero readings, or a brand-new pool), use the feed type's own unit (`feedTypes[feedTypeId].unit`, folded with `foldFeedUnit`). Feed type units are entered purchase units and stay as entered (OI-0278 **Pa**). If even that is missing, show the bare number with no unit; never print a guessed `kg`.

### 3.3 Zero readings store the unit when it can be derived
- `poolReading()` for `quantity === 0`: store `unitSnapshot` = the pool's unit before this reading (3.1/3.2). `weightPerUnitKgSnapshot` and `dmPctSnapshot` stay `null` for a zero reading (unchanged; the entity allows it).
- For a mass-based pool the stored unit is canonical `'kg'`, as for positive mass-based readings (`feed-pools.js:42`).
- Positive readings are unchanged: same conversion requirement, same refusal on an empty pool or above available feed (`feed-pools.js:49-50`), same snapshot values.
- Replay must ignore the stored unit of a zero child exactly as today (`add()` returns early at `quantity === 0`), so newly stamped zero rows do not change any pool arithmetic, DMI or report.

### 3.4 Edit rebuilds from the full history
- `pool-forms.js:28`: the edited observation's displayed unit and hint come from the full event history replayed up to just before the edited check (`beforeRecord` of that check, the same cut `pool-ledger.js:75` uses), not from `entries: []` + the check alone. The displayed remaining quantity stays the stored reading of the edited observation (or the residual quantity when marked residual, `pool-forms.js:36`, `:39`).
- A stored `unit_snapshot` on the edited item may be used when present, but a `null` snapshot (Dec 23 row, the 8 older rows) must still resolve through history, so old rows display correctly without any data rewrite.
- `refresh()` on date/time change (`pool-forms.js:49`) uses the same unit rule, including when editing.
- The edit form's card list: pools shown stay the pools represented by the edited check (unchanged filtering by `item`).

### 3.5 No hardcoded `'kg'` fallback in pool unit display or pool reading payloads
Replace each fallback with the rule in 3.1/3.2, and show mass-mode amounts with `formatMeasure(…, 'weight')`:

| File:line | Today | Required |
|---|---|---|
| `src/features/feed/pool-forms.js:24` `describe()` | `feedQuantityLabel(pool.q ?? '?', pool.unit \|\| 'kg')` | remembered/derived unit; mass mode via `formatMeasure` |
| `src/features/feed/pool-forms.js:38` unit `<span>` + `data-unit` | `residual?.unitSnapshot \|\| pool.unit \|\| 'kg'` | displayed label from the rule; `data-unit` keeps the canonical stored unit (`bale`, `kg`, …), never a display label such as `Round bale` or `lb` |
| `src/features/feed/pool-forms.js:49` `refresh()` | `pool.unit \|\| 'kg'` | same rule; the "unit changed" comparison must compare canonical units so it does not clear the input or show `pool.unitChanged` just because a label differs |
| `src/features/feed/pool-forms.js:63` Move feed pool "Amount to move (…)" | `pool.unit \|\| 'kg'` | same rule (move skips empty pools at `:63`, but a mass-mode pool must show `lb` on imperial) |
| `src/features/events/close.js:81` (+ display `:109`) | `unit: pool.unit \|\| 'kg'` | same rule; zero pools are listed on close |
| `src/features/events/submove.js:263` (+ display `:292`) | `unit: pool.unit \|\| 'kg'` | same rule |
| `src/features/events/move-wizard.js:142` (+ display `:576`, writes `:712`, `:951`) | `unit: pool.unit \|\| 'kg'` | same rule for the payload unit; wizard skips `total <= 0` rows for display (`:571`) |
| `src/features/events/prior-window-offer.js:95` | `unit: pool.unit \|\| 'kg'` | same rule for the close-reading payload unit |

Canonical internal `'kg'` stays as is (not display fallbacks): `src/calcs/feed-pools.js:37`, `:42`, `:113`.

Payload note: `data-unit` / `unit` in a reading is only checked for positive readings (`feed-pools.js:49`); for zero readings the stored snapshot comes from the replayed pool (3.3). Keep that invariant: the payload unit must stay canonical so positive saves keep passing the `foldFeedUnit(unit) !== conversion.unitSnapshot` check.

### 3.6 Checkbox gap
- Add a horizontal gap between the checkbox and its label text on the Feed pool check / Edit feed pool observation select label (`pool-forms.js:41`), the `Mark as residual` label (`:43`), and the Move feed pool select label (`:63`).
- Use the existing pattern: label `display: flex` (keep `display: block` stacking for the residual label by wrapping, or use inline-flex), `align-items: center`, `gap: var(--space-2)` (4px) minimum; `var(--space-3)` (8px) is acceptable. Keep the residual label's `marginTop: var(--space-3)`.
- Do not change the global reset.

## 4. Edge cases (must be covered)
1. **Emptied count pool** (Tim's case): round-bale pool read to 0 → next Feed pool check shows `0 Round bales · Blended feed`, Remaining unit `Round bale`, imperial and metric alike.
2. **Edit of a historical zero reading with `unit_snapshot = null`**: Dec 23 `F - 5` row and the 8 older rows on `E - 1` / `D` display the unit from history (for example `Round bale`), with no data rewrite.
3. **Edit of a zero reading whose pool still had feed just before it** (first zero after stock): unit from the stock before the check.
4. **Emptied mass-based pool** (mixed/unverified units): shows `0 lb` on imperial, `0 kg` on metric; a later delivery still starts a fresh unit mode as today.
5. **Pool emptied by removals/carry rather than a zero reading**: same remembered unit.
6. **Pool known only from zero readings / no deliveries**: feed type unit; if missing, bare number, no `kg`.
7. **Mixed-unit historical deliveries** then emptied: display mass mode in farm weight unit; arithmetic unchanged.
8. **Residual-marked zero check**: residual quantity and its unit shown as today when the residual row has a unit; otherwise the rule above.
9. **Positive amount entered on an empty pool**: still refused with the existing error; no write.
10. **Non-empty pools**: every label, unit, `data-unit`, hint and saved snapshot byte-for-byte unchanged (`1 Round bale · Blended feed`).
11. **No-op edit** of an existing observation still preserves legacy child IDs and payloads exactly (`pool-ledger.js:43`, `:71`, `:138`). Opening and saving without changes must not rewrite an old `unit_snapshot = null` row.
12. **Delivery at the same stamp as the check** stays after the check (`feed-pools.js:56`, `:68`); the "before" cut must keep that order.

## 5. Tests and evidence
- **Unit, `src/calcs/feed-pools.js`**: emptied count pool keeps remembered unit; emptied mass pool keeps mass mode for display; later delivery resets mode as today; arithmetic (`q`, `m`, `d`, `massBased`, `estimate`) unchanged versus `62ca070c` on existing fixtures; `poolReading(pool, 0)` stores derived `unitSnapshot` (count unit, canonical `kg` for mass mode, feed type unit when never stocked, `null` only when nothing is derivable); `poolReading(pool, >0)` unchanged, including refusal on empty pool.
- **Unit, `pool-ledger.js`**: saving 0 on an empty pool stores the derived `unit_snapshot` and null weight/DM snapshots; no-op edit leaves old null-unit rows untouched; later-observation conflict guard unchanged.
- **DOM tests**: `Feed pool check` with empty + non-empty pools (imperial and metric); `Edit feed pool observation` on a zero `unit_snapshot: null` row; close, sub-move and move-wizard pool lines for a zero pool; Move feed pool unit label for a mass-mode pool on imperial (`lb`).
- **Checkbox gap**: DOM/Playwright check that the horizontal distance between each checkbox's right edge and its label text's left edge is ≥ 4px on all three labels.
- **Playwright screenshots at 390×844** (iPhone size Tim used): Feed pool check with F-style empty and non-empty pools; Edit feed pool observation on a zero row; imperial and metric. Plus Build's full box suite (`/workspace/gtho-test/run-pr.sh`), both zones only if a zone-sensitive path changes.
- Existing pinned tests to re-check: `tests/unit/oi-0278-s3-s4-units.test.js:72` pins the `describe()` mass-mode expression; `tests/unit/manual-feed-pools.test.js`, `tests/unit/oi-0350-feed-event-workflow.test.js`, `tests/unit/features/feed/feed-check-plausibility-ui.test.js`.

## 6. Non-goals
- No schema migration, no SQL, no prod DB writes. The 8 older zero readings on `E - 1` / `D` (and the deleted Dec 23 row) are **not** backfilled; they display correctly through history (3.4). A backfill would be an optional separate prod data change needing its own Tim card.
- No change to the "Blended feed" / "Blended count estimate" / "Mixed/unverified units" wording.
- No change to pool arithmetic, DMI, plausibility, residual rules, or the refusal of a positive amount on an empty pool.
- No change to the global CSS reset or to checkboxes outside the three pool-form labels.
- PR #803's two non-blocking follow-ups stay **out** of this PR: (a) duplicated `validateBackup({ … schema_version: 75 })` assertions in released-ceiling suites; (b) stale "applies 075 on prod in parallel" wording in `PROJECT_CHANGELOG.md` / `schema-release.js` comment. They belong in a separate later tidy.

## 7. `## Docs` block for the PR
Build copies this locked brief verbatim to `session_briefs/FEED_POOL_ZERO_UNIT_FIX_2026-12-25.md` and adds a `PROJECT_CHANGELOG.md` row in the code PR. Design docs (`V2_*.md`, `OPEN_ITEMS.md`, `PROJECT_STATUS.md`) are read-only for Build; Design updates `V2_UX_FLOWS.md` (feed pool check / edit) after merge if needed, per `DOCS_MAP.md` row `feed/`.

```
## Docs
Docs: Design brief session_briefs/FEED_POOL_ZERO_UNIT_FIX_2026-12-25.md (Tim t2680u / t2682u, Dec 25 2026: emptied feed pool and edited zero reading show "kg" instead of the hay unit; checkbox flush against its label). Client-only: no SQL, no migration; RELEASED_SCHEMA_VERSION stays 75.
```

## 8. Open questions
None. "Blended feed" is defined by the pool model (2e) and is not what Tim questioned.
