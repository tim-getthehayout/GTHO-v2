/**
 * @file #437 PR D D1b-2 slice 4 — is the bootstrap's operation and owner membership on the server
 * yet (brief §3.1 hand-off, §15 ruling 7, T3)? The chat waits for both acks: offline, the rows
 * are held and the hand-off screen shows the offline message; once acked it opens the chat.
 */
import { getAll } from '../../../data/store.js';
import { listUnacked } from '../../../data/unacked.js';

/**
 * @param {{userId: string|null|undefined, operations?: object[], members?: object[], unacked?: object[]}} [input]
 * @returns {{ready: boolean, operationId: string|null}}
 */
export function bootstrapAcked({ userId, operations = getAll('operations'), members = getAll('operationMembers'), unacked = listUnacked() } = {}) {
  const operation = operations[0];
  if (!operation || !userId) return { ready: false, operationId: operation?.id ?? null };
  const member = members.find((m) => m.operationId === operation.id && m.userId === userId && m.role === 'owner');
  const pending = (table, id) => unacked.some((mark) => mark.table === table && mark.id === id);
  const ready = !!member && !pending('operations', operation.id) && !pending('operation_members', member.id);
  return { ready, operationId: operation.id };
}
