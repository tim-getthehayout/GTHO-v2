/**
 * Farm Assistant playbook propagation PR B (brief sections 5 and 10.2).
 * The thin template 0.2.0 has no skills; its playbook is served as the Farm Assistant guide.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../..');
const TEMPLATE = join(ROOT, 'bots/templates/gtho-farm-assistant');
const read = (name) => readFileSync(join(TEMPLATE, name), 'utf8');

describe('Farm Assistant thin template 0.2.0', () => {
  it('is version 0.2.0 with the brief instructions and no skills', () => {
    expect(read('VERSION')).toBe('0.2.0\n');
    const brief = readFileSync(join(ROOT, 'session_briefs/FARM_ASSISTANT_PLAYBOOK_PROPAGATION_2026-12-29.md'), 'utf8');
    const block = brief.split('<!-- BEGIN TEMPLATE 0.2.0 -->')[1].split('<!-- END TEMPLATE 0.2.0 -->')[0];
    const fence = String.fromCharCode(96).repeat(3);
    const expected = block.split(fence + 'markdown\n')[1].split(fence)[0];
    expect(expected.length).toBeGreaterThan(0);
    expect(read('INSTRUCTIONS.md')).toBe(expected);
    expect(existsSync(join(TEMPLATE, 'skills'))).toBe(false);
  });

  it('tells the assistant to call context and read assistant_guide, without naming playbook details', () => {
    const instructions = read('INSTRUCTIONS.md');
    const plain = instructions.split(String.fromCharCode(96)).join('');
    expect(plain).toContain('call context');
    expect(instructions).toContain('assistant_guide');
    for (const name of ['batch_moves', 'event_feed_entries', 'event_feed_checks']) {
      expect(instructions).not.toContain(name);
    }
  });

  it('starts its changelog with 0.2.0', () => {
    const first = read('CHANGELOG.md').split('\n').find((line) => line.startsWith('- '));
    expect(first.startsWith('- 0.2.0 — 2026-12-29 — Thin template.')).toBe(true);
  });
});
