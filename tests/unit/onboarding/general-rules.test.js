/**
 * @file GENERAL_RULES joins the onboarding prompt after INSTRUCTIONS. The format
 * fence stays out of the model text. A folder with no rules file bundles as before.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ONBOARDING_PROMPT } from '../../../src/features/onboarding/server/prompt-bundle.js';
import { readTemplate, TEMPLATE_DIR, stripFormatBlock, assembleInstructions } from '../../../scripts/bundle-onboarding-prompt.mjs';
import { buildDriver } from '../../../scripts/publish-onboarding-driver.mjs';

const text = ONBOARDING_PROMPT.instructions;
const rulesAt = text.indexOf('<!-- general rules -->');
const skillAt = text.indexOf('<!-- skill: 01-guided-setup-arc.md -->');
const before = text.slice(0, rulesAt);
const rules = text.slice(rulesAt, skillAt);

describe('general rules in the onboarding prompt', () => {
  it('version 0.6.0, rules sit after INSTRUCTIONS and before skill 01, and the format fence is gone', () => {
    expect(ONBOARDING_PROMPT.version).toBe('0.6.0');
    expect(readTemplate(TEMPLATE_DIR).version).toBe('0.6.0');
    expect(rulesAt).toBeGreaterThan(0);
    expect(skillAt).toBeGreaterThan(rulesAt);
    expect(before.startsWith('# ')).toBe(true);
    expect(text).not.toContain('```format');
    expect(text).toContain('from the format block at the end of this file');
    expect(rules).toContain('Months are names, never numbers.');
    expect(text).not.toContain('Your feedback to GTHO');
    expect(text).not.toContain('quantity_with_unit');
  });

  it('the three moved voice lines are gone from INSTRUCTIONS and live in the rules', () => {
    expect(before).not.toContain("Use the farm's own names for things");
    expect(before).not.toContain('Never mix units in one sentence.');
    expect(before).not.toContain('Plain farm words, short sentences, one question at a time, warm and patient.');
    expect(rules).toContain("Use the farm's own names for things");
    expect(rules).toContain('Never mix units in one sentence.');
  });

  it('INSTRUCTIONS and skills 01 and 04 point at GENERAL_RULES', () => {
    expect(before).toContain('(GENERAL_RULES)');
    expect(before).toContain('Talk as GENERAL_RULES says');
    expect(before).toContain('(see GENERAL_RULES)');
    expect(before).toContain('GENERAL_RULES (right after these instructions)');
    expect(text).toContain('Labels, not codes: GENERAL_RULES.');
    expect(text).toContain('How units and rounding are written to the farmer: GENERAL_RULES.');
    expect(readFileSync('AGENTS.md', 'utf8')).toContain('**Farmer-facing copy (Tim t2470u, t2474u, 2026-12-14, standing rule):**');
    expect(readFileSync(join(TEMPLATE_DIR, 'CHANGELOG.md'), 'utf8')).toMatch(/^- 0\.6\.0 — 2026-12-20 — /m);
  });

  it('a template folder with no GENERAL_RULES.md bundles as it did before', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gtho-onb-norules-'));
    mkdirSync(join(dir, 'skills'));
    writeFileSync(join(dir, 'VERSION'), '0.1.0\n');
    writeFileSync(join(dir, 'INSTRUCTIONS.md'), 'Hello.\n');
    writeFileSync(join(dir, 'skills', '01-a.md'), 'Skill.\n');
    const template = readTemplate(dir);
    expect(template.instructions).not.toContain('<!-- general rules -->');
    expect(template.instructions).toContain('<!-- skill: 01-a.md -->');
    expect(stripFormatBlock('Keep this.\n\n<!-- for the card bundler -->\n```format\nempty: —\n```\n')).toBe('Keep this.');
    expect(assembleInstructions(['A', 'B'])).toBe('A\n\nB\n');
  });

  it('a published-driver dry run matches the bundled prompt at 0.6.0', async () => {
    const template = readTemplate(TEMPLATE_DIR);
    const driver = await buildDriver({ template, sourceCommit: 'local' });
    expect(driver.version).toBe('0.6.0');
    expect(driver.instructions).toBe(ONBOARDING_PROMPT.instructions);
  });
});
