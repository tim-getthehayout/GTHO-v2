/** @file #437 PR B §6 Q-T3 — "share member names with connected assistants"
 * (farm_settings.connector_share_member_names, schema 61, released). One write path shared by the
 * Connected assistants screen and the Farm Settings card. Owner/admin only (the 061 trigger also
 * enforces it: a team member's change is not kept, a bot's is refused). Off by default.
 * The bot never writes this column; PR C's update tool must refuse it (table-rules OWNER_ONLY_COLUMNS).
 */
import { getAll, update } from '../../../data/store.js';
import { RELEASED_SCHEMA_VERSION, CONNECTOR_SHARE_MEMBERS_SCHEMA_VERSION } from '../../../data/schema-release.js';
import { validate as validateFarmSetting, toSupabaseShape as fsToSb } from '../../../entities/farm-setting.js';

export const SHARE_ROLES = Object.freeze(['owner', 'admin']);

/** Shown and sent only once 061 is released (same pattern as the schema-50 toggle). */
export function isShareMemberNamesReleased(ceiling = RELEASED_SCHEMA_VERSION) {
  return ceiling >= CONNECTOR_SHARE_MEMBERS_SCHEMA_VERSION;
}

export const canChangeShareMemberNames = (role) => SHARE_ROLES.includes(role);

/** On only when every farm of the operation has it on (begin_call fails closed the same way). */
export function getShareMemberNames(rows = getAll('farmSettings')) {
  return rows.length > 0 && rows.every((fs) => fs.connectorShareMemberNames === true);
}

/** The only writer: sets the switch on every farm_settings row of the operation. */
export function setShareMemberNames(on, role, rows = getAll('farmSettings')) {
  if (!isShareMemberNamesReleased()) throw new Error(`Sharing member names requires schema ${CONNECTOR_SHARE_MEMBERS_SCHEMA_VERSION}`);
  if (!canChangeShareMemberNames(role)) throw new Error('Only the farm owner or an admin can change this.');
  for (const fs of rows) {
    update('farmSettings', fs.id, { connectorShareMemberNames: on === true }, validateFarmSetting, fsToSb, 'farm_settings');
  }
}
