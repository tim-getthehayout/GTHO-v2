# Print worksheet pagination fix: preg-check worksheet and certifier audit packet (2026-12-28)

**Status:** LOCKED (ready for build). Design, Monday Dec 28, 2026 (Orchestrator `ask-wrdujq` on Tim `t2752u`, plus `ask-mqamvx` on Tim `t2753u`).
**Base:** `main` @ `411f5f3aa85a` (schema 79, `RELEASED_SCHEMA_VERSION = 79`, `HELD_SCHEMA_VERSIONS = []`). Client-only. No migration, no SQL, no schema, connector or edge-function change.
**Branch:** `fix/print-worksheet-pagination`, cut from `main` **after** the in-flight Event Feed History PR (`fix/event-feed-history-newest-first`, brief `session_briefs/EVENT_FEED_HISTORY_NEWEST_FIRST_2026-12-28.md`) merges. This PR must not touch `src/features/events/detail.js`.
**Suggested PR docs line:** see "Docs" at the end.

## 1. Problem

Tim (`t2752u`, Dec 28, 2026, 4:36 PM ET, Desktop):

> "the preg check worksheet displays all teh candidates on the screen but when printing it does not go to teh second page. On teh current list it cuts off at "briar""

Tim (`t2753u`, Dec 28, 2026, 4:37 PM ET):

> "i think the lower margin should also be set at .5"

The preview in the worksheet sheet shows every candidate. The printed or saved PDF has only page 1. Every animal after the last row that fits on page 1 is missing, and so are the blank write-in rows and the footer.

## 2. Root cause

The print root is fine. The problem is the page (`html` and `body`) it hangs from.

**Where the worksheet prints from.** `openPregWorksheet` (`src/features/animals/preg-worksheet.js:258`) opens a bottom sheet. `mountPrint` (`:232-238`) appends `#preg-worksheet-print` directly to `document.body` (`:235`) and adds `body.printing-preg-worksheet` (`:236`). The Print button calls `window.print()` (`:398`) while that sheet is still open. So the print ancestors are only `body` and `html`. `#app` and the sheet (`.sheet-wrap`, hidden by `main.css:5123-5134`) are siblings, not ancestors.

**Why there is only one page.**

1. **Sheet scroll lock (desktop and phone).** While any sheet is open, `applyPageScrollLock` sets inline `overflow: hidden` on `body` and `html` (`src/ui/sheet.js:77-78`, called from `syncPageScrollLock` at `:99-102`). The lock is released only when the last sheet closes (`:86-97`). The preg-check sheet is open during print, so at print time `html` and `body` carry inline `overflow: hidden`. In headless Chrome this prints only the first page and drops the rest. The last row on page 1 also loses its bottom border, and the vertical rules run on to the bottom margin edge.
2. **Phone shell rule (phone widths, 899px and below).** `@media (max-width: 899px) { html, body { height: 100%; overflow: hidden; ... } }` (`src/styles/main.css:2396-2401`) clips the page to one viewport even without a sheet.
3. **The certifier audit packet has the same one-page result without a sheet.** It prints from its own page (`src/features/reports/certifier-packet.js:1636-1651`, print root appended to `body` at `:1648`, `window.print()` at `:1650`). On desktop, computed `overflow` on `html` and `body` is `visible`, yet Chrome still prints one page. Adding an explicit `html, body { overflow: visible }` or `html { height: auto }` inside `@media print` restores all pages (see §4). On phone widths, cause 2 applies to it as well.

**Print CSS that is already correct (not the cause).**
- `main.css:5170`: preg `thead { display: table-header-group; }`. `main.css:5176-5180`: preg `tr, td { break-inside: avoid; page-break-inside: avoid; }`.
- `main.css:5329-5331`: certifier `thead { display: table-header-group; }`. `main.css:5336-5341`: certifier `tr, h3, h4 { break-inside: avoid; }`. `main.css:5305-5308`: certifier `.reports-table-scroll { overflow: visible; }`.
- The print root is `display: block`, `position: static`, with no fixed height, transform or `contain`. No ancestor is flex or grid while printing (`#app` is `display: none`).

**Current `@page` margins (all four sides).**

| Rule | Where | Applies to | Top | Right | Bottom | Left |
|------|-------|-----------|-----|-------|--------|------|
| `@page { size: Letter portrait; margin: 0.5in; }` | `src/styles/main.css:5122` | Unnamed default page: the preg-check worksheet, and any browser print of another screen | 0.5in | 0.5in | **0.5in** | 0.5in |
| `@page certifierPacket { size: Letter landscape; margin: 0.4in; }` | `src/styles/main.css:5282-5285` (used by `page: certifierPacket` at `:5299`) | Certifier audit packet only | 0.4in | 0.4in | 0.4in | 0.4in |

So the preg-check bottom margin is **already 0.5in** in CSS, the same as its top, right and left. Measured on the fixed PDF at 144 dpi: the table sits 0.5in from the left and right edges, and the last row border on page 1 is 0.576in from the bottom edge. On the broken PDF, the cut-off vertical rules run down to 0.5in from the bottom edge. Tim may be reacting to that cut-off look. The fix still pins the bottom margin explicitly (see §3.2).

## 3. Fix (shared print layer, CSS only)

All changes go in `src/styles/main.css`. No JS change is needed. Do not change the sheet scroll lock in `src/ui/sheet.js`, because the screen needs it.

### 3.1 Let the printed page grow past one page

Add one new `@media print` block after the certifier print block (after `main.css:5347`):

```css
/* Print pagination: a printed worksheet or packet must flow onto more pages.
   The sheet scroll lock (src/ui/sheet.js) puts inline overflow:hidden on html and body,
   and the phone shell sets html, body { height: 100%; overflow: hidden }.
   Either one makes Chrome print only the first page. Screen behaviour is unchanged. */
@media print {
  html:has(body.printing-preg-worksheet),
  body.printing-preg-worksheet,
  html:has(body.printing-certifier-packet),
  body.printing-certifier-packet {
    overflow: visible !important;
    height: auto !important;
    max-height: none !important;
  }
}
```

- `!important` is required to beat the inline `overflow: hidden` that the sheet lock sets.
- The rules are scoped with the two `printing-*` body classes, so ordinary browser printing of other screens does not change.
- `:has()` is already used 47 times in `main.css`.

### 3.2 Pin the preg-check bottom margin at 0.5in, scoped to preg-check

The unnamed `@page` at `main.css:5122` is the default page for any print that has no named page. To keep the change preg-only, give the worksheet its own named page. Add this inside the same new `@media print` block:

```css
  @page pregWorksheet {
    size: Letter portrait;
    margin: 0.5in;
    margin-bottom: 0.5in; /* Tim t2753u: lower margin 0.5in */
  }
  body.printing-preg-worksheet #preg-worksheet-print {
    page: pregWorksheet;
  }
```

- Leave `main.css:5122` and the certifier `@page certifierPacket` (`:5282-5285`) unchanged.
- In the verification run, the named page gave the same Letter portrait output and the same 0.5in margins as today.

### 3.3 Repeating header and unsplit rows

Keep what is already there, and add assertions for it:
- `thead { display: table-header-group; }`: preg `main.css:5170`, certifier `:5329-5331`. Verified: page 2 of both fixed PDFs starts with the column header row.
- `tr { break-inside: avoid; page-break-inside: avoid; }`: preg `:5176-5180`, certifier `:5336-5341`. Verified: no row is split across pages in the fixed preg PDF.

## 4. Empirical confirmation (headless Chrome 157 via Playwright 1.59.1, `page.pdf({ preferCSSPageSize: true })`)

The real app modules ran from a /tmp copy of the checkout through Vite. A harness page seeded 80 beef cows (the last named `zzlast-animal`) plus the default 3 blank rows, then opened the real worksheet sheet or rendered the real certifier packet page and clicked its Print button. The "after" runs injected the §3 CSS with `addStyleTag`.

| Surface | Viewport | Before: pages | Before: last row in PDF | After: pages | After: last row in PDF |
|---------|----------|---------------|--------------------------|--------------|------------------------|
| Preg-check worksheet (sheet open) | 1440x900 desktop | 1 | no (stops at cow-014) | 6 | yes (`zzlast-animal` on page 6, plus footer) |
| Preg-check worksheet (sheet open) | 390x844 phone | 1 | no | 6 | yes |
| Certifier audit packet (80 herd rows) | 1440x900 desktop | 1 | no (stops at cow-005) | 12 | yes (`zzlas…` wrapped, plus the method section) |
| Certifier audit packet (80 herd rows) | 390x844 phone | 1 | no | 12 | yes |

Single-property probes on the preg worksheet at 1440: `overflow: visible` without `!important` stays at 1 page, because the inline lock wins. `overflow: visible !important` gives 6 pages. `height: auto` gives 6 pages. At 390, `html` computed height is the 844px viewport before the fix and 8398px after `height: auto`.

Evidence files (box):
- `/tmp/gd213/evidence-preg-1440-before.pdf`, `/tmp/gd213/evidence-preg-1440-before-1.png`
- `/tmp/gd213/evidence-preg-1440-after.pdf`, `/tmp/gd213/evidence-preg-1440-after-1.png`, `/tmp/gd213/evidence-preg-1440-after-2.png`
- `/tmp/gd213/evidence-cert-1440-before.pdf`, `/tmp/gd213/evidence-cert-1440-before-1.png`
- `/tmp/gd213/evidence-cert-1440-after.pdf`, `/tmp/gd213/evidence-cert-1440-after-01.png`, `/tmp/gd213/evidence-cert-1440-after-02.png`
- Phone-width PDFs: `/tmp/gd213/evidence-{preg,cert}-390-{before,after}.pdf`
- Harness pages: `/tmp/gd213/app/gd213-harness.html`, `/tmp/gd213/app/gd213-cert.html`. Proposed CSS: `/tmp/gd213/final.css`.

## 5. Scope: every printable surface

`rg "window.print|@media print|printing-" src/` finds exactly two print entry points and two `@media print` blocks.

| Surface | Print entry | Print container | Affected | Bottom margin today | Bottom margin after |
|---------|-------------|-----------------|----------|---------------------|---------------------|
| Preg-check worksheet, from Animals (`animals-preg-worksheet`) | `preg-worksheet.js:398` `window.print()` | `#preg-worksheet-print` on `body`, sheet open | **Yes** | 0.5in (`main.css:5122`) | 0.5in, pinned on `@page pregWorksheet` |
| Preg-check worksheet, from Reports → Animals (`reports-preg-worksheet`) | same function `openPregWorksheet` | same | **Yes** (same code path) | 0.5in | 0.5in |
| Certifier audit packet, Reports (`certifier-packet-print`, "Print / Save as PDF"), including its 24-column herd traceability table | `certifier-packet.js:1650` | `#certifier-packet-print` on `body`, no sheet | **Yes** | 0.4in (`main.css:5284`) | 0.4in, unchanged |
| Field Mode | none (no print entry) | none | No | n/a | n/a |
| Reports hub reports, feed, weight and batch screens, CSV exports | none (no `window.print`) | none | No | n/a | n/a |
| Plain browser print (Ctrl+P) of any other screen | browser | app shell | Not a designed print surface. Not changed, because the fix is scoped to the two `printing-*` classes | 0.5in (`main.css:5122`) | 0.5in |

The earlier "24-col herd print word-breaking" follow-up is about header text breaking into single letters in the certifier herd table. It is visible in the evidence, and it is **not** part of this fix.

## 6. Tests

Fixtures use placeholder data only. If an email is ever needed, use `@example.com`.

**6.1 Unit / CSS test** (Vitest, e.g. `tests/unit/print-worksheet-pagination.test.js`), reading `src/styles/main.css`:
- An `@media print` rule sets `overflow: visible !important`, `height: auto !important` and `max-height: none !important` on `html:has(body.printing-preg-worksheet)`, `body.printing-preg-worksheet`, `html:has(body.printing-certifier-packet)` and `body.printing-certifier-packet`.
- `@page pregWorksheet` has `size: Letter portrait`, `margin: 0.5in` and `margin-bottom: 0.5in`, and `body.printing-preg-worksheet #preg-worksheet-print` has `page: pregWorksheet`.
- `@page certifierPacket` still has `margin: 0.4in` (no change).
- Preg `thead { display: table-header-group }` and `tr { break-inside: avoid }` are still present, and so are the certifier equivalents.

**6.2 DOM test** (jsdom, extend `tests/unit/oi-0353-herd-field-workflow.test.js` or the new file):
- After `openPregWorksheet(...)`, `document.getElementById('preg-worksheet-print').parentElement === document.body`, `document.body.classList.contains('printing-preg-worksheet')` is true, and `document.body.style.overflow === 'hidden'`. This documents the lock the print CSS has to override.
- After Close, the print root is gone and the body class is removed.

**6.3 Playwright print-to-PDF test** (`tests/e2e/print-worksheet-pagination.spec.js`), with `page.pdf({ preferCSSPageSize: true })` after `page.emulateMedia({ media: 'print' })`. Count pages with `pdfinfo` or a PDF parser, and read the text with `pdftotext` or pdf.js.
- **Preg-check worksheet:** seed at least 80 candidate females, open the worksheet from Animals, and keep the sheet open. Print to PDF. Assert **at least 2 pages**, that the **last row's tag/name is in the PDF text**, that the footer text is present, and that **page 2 starts with the column header** ("Tag / Name").
- **Preg-check margin:** render page 1 to PNG (`pdftoppm -r 144`) and find the lowest horizontal table rule. Assert its distance from the bottom edge is **at least 0.5in** (measured 0.576in) and that the rule exists, meaning the last row on page 1 has its bottom border. Alternatively, assert the `@page pregWorksheet` CSS from 6.1 in the same spec.
- **Certifier audit packet:** seed at least 80 herd rows (for example, animals born in the period), open Reports → Certifier audit packet and click Print / Save as PDF. Assert **at least 2 pages**, that the **last herd row is in the PDF text** (match on the wrapped prefix if the column is narrow), that a later section (for example "How dry matter and pasture share are counted") is present, and that page 2 repeats the table header.
- Run each case at desktop 1440x900 and phone 390x844.
- Pagination does not depend on dates, so one time zone is enough. Run UTC and America/New_York only if a test asserts printed date text (the certifier "Generated" line).
- Before the fix, these PDF assertions fail with 1 page. Include that as the red/green proof in the PR.

**6.4 Regression:** run the existing preg-check worksheet unit tests (`tests/unit/oi-0353-herd-field-workflow.test.js`) and certifier packet tests (`tests/unit/certifier-audit-packet.test.js`), plus the full suite on the box test runner.

## 7. Evidence to attach to the PR

- PDF page counts before and after for both surfaces at desktop and phone widths (table in §4).
- Screenshots of page 1 and page 2 of the fixed PDF for the preg-check worksheet and for the certifier audit packet.
- The measured preg-check page-1 bottom gap (at least 0.5in).

## 8. Docs to bundle in the code PR

- `PROJECT_CHANGELOG.md`: one row for the fix. Printed preg-check worksheets and certifier audit packets now continue onto more pages, the column header repeats on each page, and the preg-check bottom margin is pinned at 0.5in. Client-only, no migration, schema stays 79.
- `PROJECT_STATUS.md`: note the fix and its state.
- `src/data/release-notes.js` (What's new): one farmer-facing line, e.g. "Printed preg-check worksheets and certifier audit packets now include every page, not just the first."
- Brief path for the repo: `session_briefs/PRINT_WORKSHEET_PAGINATION_FIX_2026-12-28.md`.

## 9. Sequencing and limits

- Build after the in-flight Event Feed History PR merges, from `main` at that time.
- Do not touch `src/features/events/detail.js`.
- Do not change `src/ui/sheet.js`, `src/features/animals/preg-worksheet.js` or `src/features/reports/certifier-packet.js` unless a test needs a hook. The fix is CSS only.
- No migration, no schema change, no deploy beyond the normal Pages publish after merge.

## 10. Design defaults taken

1. Fix at the shared print layer in `main.css`, scoped to `body.printing-preg-worksheet` and `body.printing-certifier-packet`, so both affected surfaces are fixed in one PR.
2. Override with CSS `!important` instead of changing the sheet scroll lock or adding beforeprint/afterprint JS.
3. Reset both `overflow` and `height`/`max-height` on `html` and `body`, which covers the sheet lock, the phone `height: 100%` rule, and the certifier case.
4. Put the preg-check margins on a new named page `pregWorksheet` so the bottom-margin pin cannot affect other prints that use the unnamed default `@page`. All four preg margins stay 0.5in.
5. Leave the certifier packet margins at 0.4in on all sides.
6. Keep the existing repeating `thead` and `tr { break-inside: avoid }` rules and add test assertions for them.
7. Do not change the certifier 24-column header word-breaking (existing follow-up).
8. Do not change plain browser printing of other screens.

## 11. Open product questions

None.

## Docs

Docs: session_briefs/PRINT_WORKSHEET_PAGINATION_FIX_2026-12-28.md (bundled PROJECT_CHANGELOG.md, PROJECT_STATUS.md, What's new).
