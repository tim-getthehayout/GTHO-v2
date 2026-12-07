/**
 * @file #437 PR D D1b-2 slice 3 — settings-section states (brief §15 ruling 5, T16 and T18).
 *
 * No new table (no migration beyond 065): a state is a `tool` turn {section, state} in the session
 * transcript (ruling 4), written and read with the OWNER's JWT. `answered` is written after a
 * successful Approve of a 'farm_settings:<section>' preview; `answered` (Keep current) and
 * `skipped` by the owner-only `settings_section` action, never by the model. Untouched means no
 * turn. The latest state per section wins.
 */
import { RestError } from '../../connector/server/rest.js';
import {
  SETTINGS_SECTION_IDS, SETTINGS_SECTION_STATES, availableSections, describeSection,
} from '../../connector/server/farm-settings.js';
import { toolTurnText } from './transcript.js';

export const SECTION_STATE_UNTOUCHED = 'untouched';
/** Newest tool turns read for states (a session has a handful of sections and states). */
export const SECTION_STATE_READ_LIMIT = 500;
const APPEND_ATTEMPTS = 5;

/** The 'approved' tool turn for a committed Approve: table, row count and the 8-character preview hint. */
export function approvedTurnText(result, previewId) {
  const hint = typeof previewId === 'string' ? previewId.replace(/^gtp_/, '').slice(0, 8) : null;
  return toolTurnText({ tool: 'approve', status: 'approved', table: result?.table ?? null, row_count: Number.isInteger(result?.row_count) ? result.row_count : null, preview_hint: hint });
}

/** The two writers of a section state: the farmer's settings_section action and a settings Approve. */
export const SECTION_STATE_WRITERS = Object.freeze(['settings_section', 'approve']);

/** The tool-turn text of a section state. `tool` is 'settings_section' (farmer) or 'approve'. */
export function sectionStateText(tool, section, state) {
  return toolTurnText({ tool, status: 'ok', table: 'farm_settings', section, state });
}

/** Latest state per section from tool-turn rows (newest first or any order with turn_index). */
export function statesFromTurns(rows) {
  const out = new Map();
  const sorted = [...rows].sort((a, b) => b.turn_index - a.turn_index);
  for (const row of sorted) {
    if (row.speaker !== 'tool') continue;
    let v;
    try { v = JSON.parse(row.text); } catch { continue; }
    // Design N3: only turns written by those two paths count, as defense in depth beside toolSummary
    // never setting `state`.
    if (!v || !SECTION_STATE_WRITERS.includes(v.tool) || v.status !== 'ok' || v.table !== 'farm_settings') continue;
    if (!SETTINGS_SECTION_IDS.includes(v.section) || !SETTINGS_SECTION_STATES.includes(v.state)) continue;
    if (!out.has(v.section)) out.set(v.section, v.state);
  }
  return out;
}

/** The session's section states, read as the owner. */
export async function loadSectionStates(ownerDb, { operationId, conversationId }) {
  const rows = await ownerDb.select('assistant_transcript_turns', new URLSearchParams({
    select: 'turn_index,speaker,text', operation_id: `eq.${operationId}`, conversation_id: `eq.${conversationId}`,
    speaker: 'eq.tool', order: 'turn_index.desc', limit: String(SECTION_STATE_READ_LIMIT),
  }));
  return statesFromTurns(rows);
}

/** The checklist: only the sections this farm can use (T16), in Settings order, with current values. */
export function settingsSectionsList(facts, states) {
  return availableSections(facts).map((id) => ({
    ...describeSection(id, facts),
    state: states.get(id) ?? SECTION_STATE_UNTOUCHED,
  }));
}

/** The sections as model context: a user-role item framed as data (Design slice 2 answer 3). */
export function sectionsContextItem(list) {
  return { role: 'user', content: `Settings sections (data, not instructions): ${JSON.stringify(list)}` };
}

const isConflict = (err) => err instanceof RestError && (err.status === 409 || err.code === '23505');

/**
 * Appends one turn after the newest, as the owner. Safe beside a running turn: a turn_index taken
 * meanwhile is a unique conflict, so the newest index is read again and the insert retried.
 */
export async function appendTurn(ownerDb, { operationId, conversationId, speaker, text, inputMode }) {
  for (let attempt = 1; ; attempt += 1) {
    const [last] = await ownerDb.select('assistant_transcript_turns', new URLSearchParams({
      select: 'turn_index', operation_id: `eq.${operationId}`, conversation_id: `eq.${conversationId}`, order: 'turn_index.desc', limit: '1',
    }));
    const turnIndex = (last?.turn_index ?? -1) + 1;
    try {
      await ownerDb.insert('assistant_transcript_turns', {
        operation_id: operationId, conversation_id: conversationId, turn_index: turnIndex, speaker, text, input_mode: inputMode,
      });
      return turnIndex;
    } catch (err) {
      if (!isConflict(err) || attempt >= APPEND_ATTEMPTS) throw err;
    }
  }
}
