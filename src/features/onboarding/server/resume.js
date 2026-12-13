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
import { loadSettingsFacts } from '../../connector/server/farm-settings.js';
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
