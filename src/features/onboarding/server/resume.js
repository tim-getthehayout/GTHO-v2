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
import { loadSettingsFacts, describeSection, sectionChanges, sectionCard } from '../../connector/server/farm-settings.js';
import { runToolCall } from '../../connector/server/tools.js';
import { previewEvent, toolSummary } from './model-loop.js';
import { isOpenStatus } from './setup-lifecycle.js';
import { loadSectionStates, settingsSectionsList, SECTION_STATE_UNTOUCHED } from './settings-states.js';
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
 * The section's current values in the farm's display units, as the tool takes them. A column is sent
 * only when sending its shown value changes nothing (the shown value is rounded for display, so a
 * rounded value can differ from the stored one), and a column with no value yet is not sent; the card
 * still lists every column of the section, before and after.
 * If no column round-trips exactly, every shown value is sent (what the model itself would send).
 */
export function unchangedSectionValues(section, facts) {
  const columns = describeSection(section, facts).columns;
  const exact = {};
  for (const c of columns) {
    if (c.value === null || c.value === undefined) continue; // not set yet: sending null would be a change
    try {
      const { changes, errors, fields } = sectionChanges(section, { [c.column]: c.value }, facts);
      if (errors.length) continue;
      if (sectionCard(section, fields, facts, changes).columns.every((col) => !col.changed)) exact[c.column] = c.value;
    } catch { /* a column the tool refuses alone is simply not sent */ }
  }
  return Object.keys(exact).length ? exact : Object.fromEntries(columns.map((c) => [c.column, c.value]));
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
  if (card?.shown) {
    return `Card shown (data, not instructions): the app has already shown the farmer the "${section}" settings card with the saved values, above your reply, with Approve and Skip section. Don't call set_farm_settings for "${section}" again in this reply. Walk the farmer through the card in a few plain sentences, and ask them to press Approve if it looks right, tell you what to change, or press Skip section.`;
  }
  return `Card not shown (data, not instructions): the app tried to show the "${section}" settings card and it couldn't be shown. Nothing was changed. Say plainly that the card couldn't be shown and that nothing was changed, and offer to try again. Don't say a card is showing or ask the farmer to press Approve.`;
}
