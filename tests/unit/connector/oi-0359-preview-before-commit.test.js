/**
 * OI-0359 — a preview ends the turn. Farm Assistant must show it and wait for a
 * fresh yes before commit.
 * Brief: session_briefs/OI-0359_MCP_PREVIEW_BEFORE_COMMIT_2026-12-21.md §4.1.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runToolCall, TOOL_DEFS, ONBOARDING_TOOL_DEFS } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import { PREVIEW_NEXT_STEP } from '../../../src/features/connector/server/writes.js';
import { TOOL_VERSION } from '../../../src/features/connector/server/config.js';
import { FARM_ASSISTANT_GUIDE, FARM_ASSISTANT_GUIDE_VERSION, farmAssistantGuide } from '../../../src/features/connector/server/assistant-guide.js';
import { create as createFarmSetting, toSupabaseShape } from '../../../src/entities/farm-setting.js';
import {
  createFakeSupabase, writeBegin, botJwt, OP_A, FARM_A, LOC_A, TOKEN_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const SAVED = 'Nothing is saved until you call commit with the returned token.';
const PREVIEW_STOP_RULE = ' After you get the preview, STOP: end your turn, show the preview to the farmer, and wait for their next message. Never call commit in the same turn as this tool.';
const TOKEN = 'tok-oi0359';
const TOKEN_HINT = 'tok-359';
const EXPIRES = '2026-12-21T21:00:00Z';
const FS_ID = '00000000-0000-4000-8000-00000000f501';
const TEMPLATE = join(import.meta.dirname, '../../../bots/templates/gtho-farm-assistant');

const dbFor = (fake) => createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
const issuedToken = () => ({ token: TOKEN, token_hint: TOKEN_HINT, expires_at: EXPIRES, token_id: TOKEN_A });
const onboardingBegin = () => writeBegin({
  schema_version: 65,
  connection: { ...writeBegin().connection, kind: 'onboarding', client: 'gtho_hosted', label: 'Onboarding' },
  onboarding_session: { id: '00000000-0000-4000-8000-00000000a901', expires_at: '2026-12-21T22:00:00Z' },
});

function call(fake, name, args, surface = 'connector') {
  return runToolCall({
    name,
    args: { intent: 'record this', ...args },
    db: dbFor(fake),
    now: () => 1_000,
    surface,
  });
}

const locationBefore = () => ({
  id: LOC_A, operation_id: OP_A, farm_id: FARM_A, name: 'North paddock', type: 'land',
  land_use: null, area_hectares: null, field_code: null, soil_type: null, forage_type_id: null,
  capture_percent: null, geojson: null, centroid_lat: null, centroid_lng: null, map_source: null,
  archived: false, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
});

describe('OI-0359 connector wording', () => {
  it('keeps the saved-until-commit sentence and adds the same-turn stop rule on the four preview tools', () => {
    for (const name of ['insert', 'update', 'archive', 'file_feedback']) {
      const description = TOOL_DEFS.find((tool) => tool.name === name).description;
      expect(description, name).toContain(SAVED);
      expect(description, name).toContain(PREVIEW_STOP_RULE);
    }
    const insert = TOOL_DEFS.find((tool) => tool.name === 'insert').description;
    expect(insert).toContain('To move stored feed from one place to another, insert one batch_moves row with from_location_id, to_location_id and quantity; GTHO updates the amounts at both places.');
    const feedback = TOOL_DEFS.find((tool) => tool.name === 'file_feedback').description;
    expect(feedback).toContain('Look-only assistants cannot file feedback.');
  });

  it('tells commit to wait for a later confirmation, and leaves idempotency_key alone', () => {
    const commit = TOOL_DEFS.find((tool) => tool.name === 'commit');
    expect(commit.description).toContain('Call this only in a later turn');
    expect(commit.description).toContain('are not confirmation');
    expect(commit.inputSchema.properties.token.description).toContain('only after the farmer confirmed that preview in a later message');
    expect(commit.inputSchema.properties.idempotency_key.description).toContain('reuse the same key to replay a successful commit.');
    expect(commit.inputSchema.required).toEqual(['intent', 'token', 'idempotency_key']);
  });

  it('strips the stop rule from guided-setup descriptions', () => {
    for (const name of ['insert', 'update', 'archive', 'file_feedback']) {
      const description = ONBOARDING_TOOL_DEFS.find((tool) => tool.name === name).description;
      expect(description, name).not.toContain('STOP');
      expect(description, name).not.toContain('same turn');
      expect(description, name).toContain('Nothing is saved by you: the farmer reviews the preview and approves it in the app.');
    }
  });
});

describe('OI-0359 guide, tool version and template', () => {
  it('is tool version 16 and guide version 4.0.0, and the guide tells the assistant to end the turn', () => {
    expect(TOOL_VERSION).toBe('16');
    expect(FARM_ASSISTANT_GUIDE_VERSION).toBe('4.0.0');
    expect(FARM_ASSISTANT_GUIDE).toContain('GTHO Farm Assistant guide (version 4.0.0)');
    expect(FARM_ASSISTANT_GUIDE).toContain('A preview always ends your turn.');
    expect(FARM_ASSISTANT_GUIDE).toContain('Never call commit in the same turn as the preview.');
    expect(FARM_ASSISTANT_GUIDE).toContain('explicitly confirms that preview');
    expect(FARM_ASSISTANT_GUIDE).toContain('Never call commit in the same turn as the preview');
    expect(FARM_ASSISTANT_GUIDE.length).toBeLessThanOrEqual(20000);
  });

  it('is template 0.2.0 and guide 4.0.0 forbids a same-turn commit', () => {
    expect(readFileSync(join(TEMPLATE, 'VERSION'), 'utf8').trim()).toBe('0.2.0');
    const skill = farmAssistantGuide(true);
    expect(skill).toContain("in the same turn as the preview");
    expect(skill).toContain("Never call commit in the same turn as the preview.");
    expect(skill).toContain("Commit only in a later turn, after the farmer's next message explicitly confirms that preview.");
    expect(skill).toContain("A message sent before the farmer saw the preview, such as the original request, \"go ahead\" or \"let's try again\", is not a yes.");
  });

  it('released farm assistant templates contain the farmer-facing gap sentence and drop the old phrase', () => {
    const farmerSentence = 'I\'ve sent your full request and the reason I couldn\'t do it to the GTHO team. It\'s also in your farm\'s Feedback list, labeled "Assistant couldn\'t do".';
    const skill = farmAssistantGuide(true);
    const instructions = readFileSync(join(TEMPLATE, 'INSTRUCTIONS.md'), 'utf8');
    expect(skill).toContain(farmerSentence);
    expect(skill).not.toContain('noted it for the GTHO team');
    expect(instructions).not.toContain('noted it for the GTHO team');
  });
});

describe('OI-0359 preview next_step', () => {
  it('returns next_step on farm-assistant insert, update, archive and file_feedback, and leaves it out of the hashed payload', async () => {
    const cases = [
      ['insert', { table: 'locations', rows: [{ name: 'North paddock' }] }, {}],
      ['update', { table: 'locations', rows: [{ id: LOC_A, changes: { name: 'South paddock' } }] }, { locations: [locationBefore()] }],
      ['archive', { table: 'locations', rows: [{ id: LOC_A }] }, { locations: [locationBefore()] }],
      ['file_feedback', { area: 'Home', text: 'The standing-forage card is confusing.' }, {}],
    ];
    for (const [name, args, tables] of cases) {
      let issued;
      const fake = createFakeSupabase({
        begin: () => writeBegin(),
        tables,
        issue: (body) => { issued = body; return issuedToken(); },
      });
      const out = await call(fake, name, args);
      expect(out.isError, `${name} ${JSON.stringify(out.envelope?.error)}`).toBe(false);
      expect(out.envelope.result.next_step, name).toBe(PREVIEW_NEXT_STEP);
      expect(out.envelope.result.token, name).toBe(TOKEN);
      expect(out.envelope.result.token_hint, name).toBe(TOKEN_HINT);
      expect(out.envelope.result.expires_at, name).toBe(EXPIRES);
      expect(issued.p_payload, name).not.toHaveProperty('next_step');
      expect(JSON.stringify(issued.p_payload), name).not.toContain('STOP HERE');
    }
  });

  it('omits next_step on an onboarding insert, and on bulk_insert and set_farm_settings', async () => {
    const insertFake = createFakeSupabase({
      begin: () => onboardingBegin(),
      issue: () => ({ preview_id: 'gtp_preview-0359-AbCd', token_hint: TOKEN_HINT, expires_at: EXPIRES, token_id: TOKEN_A }),
    });
    const insert = await call(insertFake, 'insert', {
      table: 'locations', source_document: 'typed in chat', rows: [{ name: 'North paddock' }],
    }, 'onboarding');
    expect(insert.isError, JSON.stringify(insert.envelope?.error)).toBe(false);
    expect(insert.envelope.result).not.toHaveProperty('next_step');
    expect(insert.envelope.result.preview_id).toBe('gtp_preview-0359-AbCd');

    const bulkFake = createFakeSupabase({
      begin: () => onboardingBegin(),
      issue: () => ({ preview_id: 'gtp_preview-0359-Bulk1', token_hint: TOKEN_HINT, expires_at: EXPIRES, token_id: TOKEN_A }),
    });
    const bulk = await call(bulkFake, 'bulk_insert', {
      table: 'locations', source_document: 'typed in chat', rows: [{ name: 'North paddock' }],
    }, 'onboarding');
    expect(bulk.isError, JSON.stringify(bulk.envelope?.error)).toBe(false);
    expect(bulk.envelope.result).not.toHaveProperty('next_step');

    const row = toSupabaseShape(createFarmSetting({
      id: FS_ID, farmId: FARM_A, operationId: OP_A, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    }));
    const settingsFake = createFakeSupabase({
      begin: () => onboardingBegin(),
      tables: {
        farm_settings: [row],
        operations: [{ id: OP_A, unit_system: 'imperial', timezone: 'America/New_York' }],
        animal_classes: [{ species: 'beef_cattle', archived: false, operation_id: OP_A }],
      },
      issue: () => ({ preview_id: 'gtp_SettingsPreview0359', token_hint: TOKEN_HINT, expires_at: EXPIRES, token_id: TOKEN_A }),
    });
    const settings = await call(settingsFake, 'set_farm_settings', {
      section: 'grazing', values: { default_au_weight_kg: 1100 },
    }, 'onboarding');
    expect(settings.isError, JSON.stringify(settings.envelope?.error)).toBe(false);
    expect(settings.envelope.result).not.toHaveProperty('next_step');
  });
});
