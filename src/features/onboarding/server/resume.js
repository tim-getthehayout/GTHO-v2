/**
 * @file OI-0323 Q-P1 (brief session_briefs/ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md, R7) — the
 * resume turn: when the farmer reopens an unfinished guided setup whose chat already has turns,
 * the assistant speaks first and shows the current settings section's card with the saved values.
 *
 * Only the app starts it (resume:true, no text), once per chat open or page reload and never on a
 * route change. The server decides whether it applies, before any reservation or model call:
 * the chat has a farmer or assistant turn (an empty chat gets the kickoff instead), the setup is
 * still open (not completed, not dismissed), and the first section still to do is a settings
 * section. A record item (paddocks to feed on hand) as the first thing to do gets no card.
 */
import { loadSettingsFacts, describeSection } from '../../connector/server/farm-settings.js';
import { runToolCall } from '../../connector/server/tools.js';
import { previewEvent, toolSummary } from './model-loop.js';
import { isOpenStatus } from './setup-lifecycle.js';
import { loadSectionStates, settingsSectionsList, SECTION_STATE_UNTOUCHED, SECTION_STATE_WRITERS } from './settings-states.js';
import { loadTurns } from './transcript.js';

/** The app's opening item for a resume turn: a user-role item framed as data; never stored. */
export const resumeItem = (section) => `Chat reopened (data, not instructions): the farmer has just reopened this unfinished guided setup and has not typed anything yet. The first settings section still to do is "${section}".`;

/**
 * The settings section a resume turn is about, or null when no resume applies.
 * @returns {Promise<string|null>}
 */
export async function resumeSection({ ownerDb, hosted, withHostedDb, session, operationId, conversationId, setupChecklist, now, log }) {
  const prior = await loadTurns(ownerDb, { operationId, conversationId });
  if (!prior.some((t) => t.speaker === 'user' || t.speaker === 'assistant')) return null;
  if (setupChecklist && !isOpenStatus(await setupChecklist.status(ownerDb, operationId))) return null;
  const states = setupChecklist
    ? await setupChecklist.loadStates(ownerDb, operationId)
    : await loadSectionStates(ownerDb, { operationId, conversationId });
  let facts;
  try {
    facts = await withHostedDb(hosted, session, (db) => loadSettingsFacts(db, operationId, now().getTime()));
  } catch {
    // No settings read, no card to show: the chat opens as it always did.
    log({ type: 'onboarding-resume-facts-failed' });
    return null;
  }
  const next = settingsSectionsList(facts, states).find((s) => s.state === SECTION_STATE_UNTOUCHED);
  return next?.section ?? null;
}

/**
 * Driver 0.4.3 brief §10.1 (Design ruling: the server-built card is the guarantee): on a resume turn
 * the function itself previews the resume section, whole section unchanged, through the same tool
 * path the model's set_farm_settings uses (runToolCall, surface 'onboarding'), so the card, its
 * preview_id, Approve and Skip section behave exactly like a model-made card, and the call is begun,
 * metered and logged in connector_calls like any preview. The model is then told, as data, whether
 * the card is on screen (resumeCardItem).
 */
export const SET_FARM_SETTINGS = 'set_farm_settings';
export const resumeCardIntent = (section) => `App: show the saved "${section}" settings on the card when the farmer comes back to an unfinished setup (no farmer request).`;

/**
 * The section's current values in the farm's display units, as the tool takes them: every column that
 * has a value. A column with no value yet is not sent (sending null would clear it). The tool itself
 * (sectionChanges, through the shared storedSettingValue) leaves out any shown value that shows the
 * same as the stored one, so the card is "No changes". If no column has a value, every shown value is
 * sent, so the call still names a column.
 */
export function unchangedSectionValues(section, facts) {
  const columns = describeSection(section, facts).columns;
  const set = columns.filter((c) => c.value !== null && c.value !== undefined);
  return Object.fromEntries((set.length ? set : columns).map((c) => [c.column, c.value]));
}

/**
 * Tim Q-R1 = B (card t2361s9405, Dec 14): on reopen the section card is shown again only if it had
 * already been shown for this section and is still waiting for Approve. Whether a card was emitted
 * is read from existing state, the conversation's stored tool turns (owner JWT, no new column):
 * a successful set_farm_settings call for the section writes a tool turn
 * {tool: "set_farm_settings", status: "ok", section, preview_hint}, and a preview_hint means the app
 * streamed the card (model-made, or the app-built resume card of an earlier reopen). The section is
 * still waiting because resumeSection only names a section that is still untouched (not answered or
 * skipped). Only turns after the latest answered/skipped state of any section count, so a card from
 * an earlier pass over a section that was later reset does not count. A refused call has no card.
 */
export function pendingSectionCard(turns, section) {
  const sorted = [...turns].sort((a, b) => a.turn_index - b.turn_index);
  let pending = false;
  for (const row of sorted) {
    if (row.speaker !== 'tool') continue;
    let v;
    try { v = JSON.parse(row.text); } catch { continue; }
    if (!v || typeof v !== 'object') continue;
    if (SECTION_STATE_WRITERS.includes(v.tool) && v.status === 'ok' && v.table === 'farm_settings' && typeof v.state === 'string') {
      pending = false;
      continue;
    }
    if (v.tool === SET_FARM_SETTINGS && v.status === 'ok' && v.section === section && typeof v.preview_hint === 'string' && v.preview_hint) pending = true;
  }
  return pending;
}

/**
 * Runs the resume card. Returns {authFailure: true}, or {shown, code, summary, preview}: shown with the
 * streamed preview event, else the refusal code (no card is streamed). Never throws for a tool problem.
 * @param {{db: object, operationId: string, section: string, now: () => number, run?: Function,
 *          onTool?: Function, onPreview?: Function, log?: Function}} input
 */
export async function runResumeCard({ db, operationId, section, now, run = runToolCall, onTool = () => {}, onPreview = () => {}, log = () => {} }) {
  let values;
  try {
    values = unchangedSectionValues(section, await loadSettingsFacts(db, operationId, now()));
  } catch (err) {
    if (err?.status === 401) return { authFailure: true };
    log({ type: 'onboarding-resume-card-failed', stage: 'facts' });
    return { shown: false, code: 'farm-settings-unavailable', summary: null, preview: null };
  }
  const args = { intent: resumeCardIntent(section), section, values };
  onTool({ name: SET_FARM_SETTINGS, status: 'running' });
  let out;
  try {
    out = await run({ name: SET_FARM_SETTINGS, args, db, now, surface: 'onboarding' });
  } catch {
    log({ type: 'onboarding-resume-card-failed', stage: 'preview' });
    onTool({ name: SET_FARM_SETTINGS, status: 'refused' });
    return { shown: false, code: 'preview-failed', summary: null, preview: null };
  }
  if (out?.authFailure) return { authFailure: true };
  const summary = toolSummary(SET_FARM_SETTINGS, args, out);
  const preview = out.isError ? null : previewEvent(SET_FARM_SETTINGS, out.envelope);
  onTool({ name: SET_FARM_SETTINGS, status: preview ? 'ok' : 'refused' });
  if (!preview) {
    const code = String(out?.envelope?.error?.code ?? 'preview-failed').slice(0, 64);
    log({ type: 'onboarding-resume-card-refused', code });
    return { shown: false, code, summary, preview: null };
  }
  onPreview(preview);
  return { shown: true, code: null, summary, preview };
}

/**
 * The data item that follows the "Chat reopened" item, so the model knows whether the card is already on
 * screen (and doesn't call again or describe the values as if there were no card), or that it couldn't
 * be shown (and says so plainly, 0.4.1 honest errors). Never stored.
 */
export function resumeCardItem(section, card) {
  if (card?.pending === false) {
    return `No card yet (data, not instructions): no "${section}" settings card has been shown since this section came up, so none is on screen now. Don't call set_farm_settings for "${section}" in this reply unless the farmer has already said there are no changes or confirmed the revised values. Say briefly where you are picking up, list the "${section}" values last discussed (any revisions the farmer gave included, from the chat), and ask again "Anything you'd like to change?", or "Does this look right?" if you had read revisions back. Don't mention a card, Approve or buttons.`;
  }
  if (card?.shown) {
    return `Card shown (data, not instructions): the app has already shown the farmer the "${section}" settings card with the saved values, above your reply, with Approve and Skip section. Don't call set_farm_settings for "${section}" again in this reply. Say plainly, "Here's the card. Tap Approve to save these." Skip section stays available. If the farmer asks for a change while the card is up, restate the whole revised section and ask "Does this look right?", and call \`set_farm_settings\` again only on yes. Never give the farmer a new card before they confirm.`;
  }
  return `Card not shown (data, not instructions): the app tried to show the "${section}" settings card and it couldn't be shown. Nothing was changed. Say plainly that the card couldn't be shown and that nothing was changed, and offer to try again. Don't say a card is showing or ask the farmer to press Approve.`;
}
