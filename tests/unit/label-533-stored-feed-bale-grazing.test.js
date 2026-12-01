/** @file #533 Lb1 — the 100% stored feed checkbox reads "100% stored feed (bale grazing)" everywhere. */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { renderStoredFeedOnlyCheckbox } from '../../src/features/events/no-pasture.js';

const LABEL = '100% stored feed (bale grazing)';

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

describe('#533 Part A label rename (Lb1)', () => {
  it('en.json event.storedFeedOnly is exactly the new label', () => {
    expect(enLocale.event.storedFeedOnly).toBe(LABEL);
  });

  it('the checkbox renders the new label, from en.json and from the inline fallback', () => {
    setLocale('en', enLocale);
    expect(renderStoredFeedOnlyCheckbox({ testId: 'a' }).container.textContent).toBe(LABEL);
    setLocale('en', {});
    expect(renderStoredFeedOnlyCheckbox({ testId: 'b' }).container.textContent).toBe(LABEL);
    setLocale('en', enLocale);
  });

  it('all five checkbox hosts use the shared checkbox (so all five read the new label)', () => {
    const hosts = {
      'Create event': 'src/features/events/index.js',
      'Place wizard': 'src/features/events/place-wizard.js',
      'Move wizard': 'src/features/events/move-wizard.js',
      'Sub-move': 'src/features/events/submove.js',
      'Edit paddock window': 'src/features/events/edit-paddock-window.js',
    };
    for (const [name, file] of Object.entries(hosts)) {
      const src = readFileSync(file, 'utf8');
      expect(src, name).toMatch(/renderStoredFeedOnlyCheckbox\(\{/);
    }
  });

  it('no "100% Stored Feed" text is left anywhere in src/', () => {
    const offenders = walk('src').filter(f => /\.(js|json|css|html)$/.test(f))
      .filter(f => /100% Stored Feed/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
