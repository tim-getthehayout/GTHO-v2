/**
 * Migration 080 is released by the release PR. The ceiling is 80 and schema 81 is held.
 * isGapFeedbackReleased() reads the module's own bindings unless a caller passes a pair.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  HELD_SCHEMA_VERSIONS,
  RELEASED_SCHEMA_VERSION,
  STAGED_COLUMNS,
  STAGED_TABLES,
  GAP_FEEDBACK_SCHEMA_VERSION,
  isGapFeedbackReleased,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { CURRENT_SCHEMA_VERSION } from '../../src/data/backup-import.js';
import { FARM_ASSISTANT_GUIDE_VERSION } from '../../src/features/connector/server/assistant-guide.js';
import { TOOL_VERSION } from '../../src/features/connector/server/config.js';

describe('connector gaps to feedback 080 released', () => {
  it('releases the ceiling at 80 with only schema 81 held', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(80);
    expect(CURRENT_SCHEMA_VERSION).toBe(80);
    expect(HELD_SCHEMA_VERSIONS).toEqual([81]);
    expect(GAP_FEEDBACK_SCHEMA_VERSION).toBe(80);
    expect(isGapFeedbackReleased()).toBe(true);
    expect(isGapFeedbackReleased(79, [])).toBe(false);
    expect(isGapFeedbackReleased(80, [80])).toBe(false);
    expect(isGapFeedbackReleased(80, [])).toBe(true);
    expect(isGapFeedbackReleased(81, [])).toBe(true);
    expect(STAGED_COLUMNS[80]).toEqual({});
    expect(STAGED_TABLES[80]).toBeUndefined();
    expect(FARM_ASSISTANT_GUIDE_VERSION).toBe('4.0.0');
    expect(TOOL_VERSION).toBe('16');
    const files = readdirSync(resolve(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(files.at(-1)).toBe('081_paddock_observation_trample_pct.sql');
    const backup = { schema_version: 79, tables: { operations: [{ schema_version: 79 }] } };
    expect(BACKUP_MIGRATIONS[79](backup)).toEqual({ schema_version: 80, tables: { operations: [{ schema_version: 80 }] } });
  });
});
