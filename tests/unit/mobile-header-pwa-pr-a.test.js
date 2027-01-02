/** @file PR A: narrow-phone header (Field pill, inline build stamp), 2026-12-24 release notes, SW updateViaCache. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { RELEASE_NOTES, latestReleaseId } from '../../src/data/release-notes.js';
import { readMainCssSource } from '../helpers/main-css-source.js';

const css = readMainCssSource();
const headerSrc = readFileSync('src/ui/header.js', 'utf8');
const updateSrc = readFileSync('src/pwa/update.js', 'utf8');

/** Body of the block that starts at the first `open` match, by brace counting. */
function blockAfter(src, open) {
  const start = src.search(open);
  expect(start).toBeGreaterThanOrEqual(0);
  const brace = src.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(brace + 1, i);
    }
  }
  throw new Error('unbalanced block');
}

describe('narrow-phone header', () => {
  it('keeps the Field pill on one line and unshrunk', () => {
    expect(headerSrc).toMatch(/className: `\$\{pillClass\} header-field-pill`/);
    expect(headerSrc).toContain("'data-testid': 'header-field-mode-toggle'");
    const rule = css.match(/\[data-testid="header-field-mode-toggle"\],\s*\n\.header-field-pill\s*\{([^}]*)\}/);
    expect(rule).toBeTruthy();
    expect(rule[1]).toMatch(/white-space:\s*nowrap/);
    expect(rule[1]).toMatch(/flex-shrink:\s*0/);
  });

  it('keeps the build stamp inline and right aligned under 480px, and shows the short tail', () => {
    const narrow = blockAfter(css, /@media \(max-width: 479px\)\s*\{/);
    const stamp = narrow.match(/\.header-build-stamp\s*\{([^}]*)\}/);
    expect(stamp).toBeTruthy();
    expect(stamp[1]).not.toMatch(/flex:\s*1 0 100%/);
    expect(stamp[1]).not.toMatch(/order:\s*-1/);
    expect(stamp[1]).toMatch(/text-align:\s*right/);
    expect(stamp[1]).toMatch(/white-space:\s*nowrap/);
    expect(stamp[1]).toMatch(/min-width:\s*0/);
    expect(stamp[1]).toMatch(/flex-shrink:\s*1/);
    expect(narrow).toMatch(/\.header-build-stamp-btn \.header-build-stamp-full\s*\{[^}]*display:\s*none/);
    expect(narrow).toMatch(/\.header-build-stamp-btn \.header-build-stamp-short\s*\{[^}]*display:\s*inline/);
    const right = narrow.match(/\.header-right\s*\{([^}]*)\}/);
    expect(right[1]).toMatch(/flex-wrap:\s*wrap/);
    expect(right[1]).toMatch(/justify-content:\s*flex-end/);
  });

  it('leaves the 480px to 899px stamp rule unchanged', () => {
    const phone = blockAfter(css, /\/\* Mobile polish: DEV MODE and the view name stay on one line\. \*\/\s*@media \(max-width: 899px\)\s*\{/);
    const stamp = phone.match(/\n  \.header-build-stamp\s*\{([^}]*)\}/);
    expect(stamp[1]).toMatch(/text-overflow:\s*ellipsis/);
  });

  it('does not touch bottom nav, app header shell, dvh or map rules', () => {
    // Guard only: PR A adds no rule for these (they belong to PR B).
    expect(css).not.toMatch(/\/\* Field pill stays one word[\s\S]{0,400}(bottom-nav|100dvh)/);
  });

  it('keeps the mobile 16px input floor as the last rule in main.css', () => {
    const tail = css.trimEnd();
    const idx = tail.lastIndexOf('/* Mobile polish: iOS Safari zooms the page');
    expect(idx).toBeGreaterThan(0);
    const last = tail.slice(idx);
    expect(last).toMatch(/@media \(max-width: 899px\)/);
    expect(last).toMatch(/font-size: 16px !important;/);
    expect(last.trimEnd().endsWith('}')).toBe(true);
    expect(last.split('{').length - 1).toBe(2);
  });
});

describe('2027-01-01 release notes', () => {
  it('is the newest entry, newest first, with the release-notes schema', () => {
    const first = RELEASE_NOTES[0];
    expect(first.id).toBe('2027-01-01');
    expect(first.date).toBe('2027-01-01');
    expect(latestReleaseId()).toBe('2027-01-01');
    expect(Object.keys(first).sort()).toEqual(['date', 'highlights', 'id', 'title']);
    expect(first.highlights).toHaveLength(3);
    expect(first.highlights[2]).toBe("Forecast DMI by group: past dates now show the animals that were on the farm on the selected date, in the group first recorded for them, and no longer count animals that arrived later. The All groups total weight shows its unit.");
    expect(first.highlights[1]).toBe("Paddock readings added when you move, open or close a stay are now dated to that stay's start or end time, not when you tapped Save.");
    expect(first.title).toBe('Recent intake on the Home event card');
    expect(first.highlights[0]).toContain('less than 12 hours');
    expect(first.highlights[0]).toContain('event average intake');
    const dec28 = RELEASE_NOTES.find((entry) => entry.id === '2026-12-28');
    expect(dec28.date).toBe('2026-12-28');
    expect(dec28.highlights).toHaveLength(4);
    expect(dec28.highlights[0]).toContain('Feed Entries and Feed Checks now both show the newest first');
    expect(dec28.highlights[0]).toContain('latest 3 until you tap Show all');
    expect(dec28.highlights[1]).toContain('Printed preg-check worksheets and certifier audit packets now include every page, not just the first.');
    expect(dec28.highlights[2]).toContain("The map's date range now ends on today's date each time you open GTHO or log in.");
    expect(dec28.highlights[3]).toContain('Include rechecks checkbox adds animals already confirmed bred');
    expect(dec28.title).toBe('Feed history, multi-page printing and map date range');
    const dec27 = RELEASE_NOTES.find((entry) => entry.id === '2026-12-27');
    expect(dec27.date).toBe('2026-12-27');
    expect(dec27.highlights).toHaveLength(9);
    expect(dec27.highlights[8]).toContain('Refresh past weights');
    expect(dec27.highlights[0]).toContain('certification threshold callouts');
    expect(dec27.highlights[2]).toContain('Batch weights');
    expect(dec27.highlights[3]).toContain('On a phone, the Animals filters now scroll away with the list');
    expect(dec27.highlights[4]).toContain('Calf Weight Adjust');
    expect(dec27.highlights[5]).toContain('filters are together at the top');
    expect(dec27.title).toBe('Certification notes on the Season report. Batch weights follows your filters');
    const dec26 = RELEASE_NOTES.find((entry) => entry.id === '2026-12-26');
    expect(dec26.date).toBe('2026-12-26');
    expect(dec26.highlights).toHaveLength(9);
    expect(dec26.highlights[6]).toContain('how many animals match your filters');
    expect(dec26.title).toBe('Backdated feed checks ask for a time');
    expect(dec26.highlights[0]).toContain('enter a time, including AM/PM');
    for (let i = 1; i < RELEASE_NOTES.length; i += 1) {
      expect(RELEASE_NOTES[i - 1].date > RELEASE_NOTES[i].date).toBe(true);
    }
    const prior = RELEASE_NOTES.find((entry) => entry.id === '2026-12-25');
    expect(prior.date).toBe('2026-12-25');
    expect(prior.title).toBe('Feed checks list hay that is left');
    expect(prior.highlights).toHaveLength(5);
    const dec24 = RELEASE_NOTES.find((entry) => entry.id === '2026-12-24');
    expect(dec24.date).toBe('2026-12-24');
    expect(dec24.highlights).toHaveLength(8);
    const text = [dec24.title, ...dec24.highlights].join('\n');
    expect(text).toMatch(/Farm time zone/);
    expect(text).toMatch(/plural/);
    expect(text).toMatch(/Response/);
    expect(text).toMatch(/Hay harvested/);
    expect(text).toMatch(/More/);
    expect(text).not.toMatch(/OI-\d|#\d{2,}|\bPR\b|gtho-mcp|src\//);
    expect([prior.title, ...prior.highlights].join('\n')).not.toMatch(/OI-\d|#\d{2,}|\bPR\b|gtho-mcp|src\//);
    const newest = [first.title, ...first.highlights].join('\n');
    expect(newest).not.toMatch(/OI-\d|#\d{2,}|\bPR\b|gtho-mcp|src\//);
  });
});

describe('service worker registration', () => {
  it("passes updateViaCache: 'none' to navigator.serviceWorker.register", () => {
    const calls = updateSrc.match(/navigator\.serviceWorker\.register\([^)]*\)/g) || [];
    expect(calls).toHaveLength(1);
    expect(calls[0]).toBe("navigator.serviceWorker.register(base + 'sw.js', { scope: base, updateViaCache: 'none' })");
  });
});
