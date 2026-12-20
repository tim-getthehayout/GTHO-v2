/**
 * @file Guided-setup card bundler. cards.md is compiled into the client module;
 * a stale module or a bad template fails the check.
 */
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  CARDS_FILE, RULES_FILE, OUT_FILE, FORMAT_DEFAULTS, NOT_ARCHIVABLE, ROW_FIELDS,
  parseFormat, parseCards, lint, loadBundle, renderModule,
} from '../../../scripts/bundle-onboarding-cards.mjs';
import { CARD_FORMAT, CARD_TEMPLATES } from '../../../src/features/onboarding/client/card-templates.js';

const rules = readFileSync(RULES_FILE, 'utf8');
const cards = readFileSync(CARDS_FILE, 'utf8');

describe('guided-setup card bundler', () => {
  it('the Design drop-ins are the reviewed bytes', () => {
    const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
    expect(sha(RULES_FILE)).toBe('5ca1788dbb323835f9adce1e3823e3603e9d06fb7df635e9a04251b0f02a31ba');
    expect(sha(CARDS_FILE)).toBe('374ccb86d0cbf96f19068ee6e67426313963c207cf404efd4740970170dd6adf');
  });

  it('the generated module matches the templates, and the shipped format matches the defaults', () => {
    const loaded = loadBundle(cards, rules);
    expect(loaded.errors).toEqual([]);
    expect(readFileSync(OUT_FILE, 'utf8')).toBe(renderModule(loaded));
    expect(CARD_FORMAT).toEqual(FORMAT_DEFAULTS);
    expect(readFileSync(OUT_FILE, 'utf8')).not.toMatch(/^import /m);
  });

  it('a missing format block warns once and keeps every default', () => {
    const parsed = parseFormat('no fence here');
    expect(parsed.warnings).toEqual(['format block missing']);
    expect(parsed.format).toEqual(FORMAT_DEFAULTS);
  });

  it('a missing key inside a present block warns for that key and keeps its default', () => {
    const parsed = parseFormat(rules.replace('empty: —\n', ''));
    expect(parsed.warnings).toContain('format key missing: empty');
    expect(parsed.format.empty).toBe('—');
  });

  it('an out-of-range value warns and keeps the default', () => {
    const parsed = parseFormat(rules.replace('month_style: long', 'month_style: numeric'));
    expect(parsed.warnings.some((w) => w.includes('bad month_style'))).toBe(true);
    expect(parsed.format.month_style).toBe('long');
  });

  it('archive cards are refused for the four tables that have none', () => {
    for (const table of NOT_ARCHIVABLE) expect(CARD_TEMPLATES[`records.${table}.archive`]).toBeUndefined();
    const parsed = parseCards(cards);
    const withArchive = { ...parsed.cards, 'records.animals.archive': { title: 'x', row: '{name}', labels: {}, maps: {} } };
    expect(lint(withArchive).some((e) => e.includes('archive card is not allowed for animals'))).toBe(true);
  });

  it('an unknown placeholder is a template error', () => {
    const parsed = parseCards(cards);
    const bad = {
      ...parsed.cards,
      'records.locations.add': { ...parsed.cards['records.locations.add'], row: '{name} · {not_a_field}' },
    };
    expect(lint(bad).some((e) => e.includes('unknown placeholder {not_a_field}'))).toBe(true);
  });

  it('the row allowlist is exported for every record table', () => {
    expect(ROW_FIELDS.locations).toContain('area_hectares');
    expect(ROW_FIELDS.batch_moves).toContain('quantity_with_unit');
    expect(ROW_FIELDS.animals).toContain('tag_num');
  });
});
