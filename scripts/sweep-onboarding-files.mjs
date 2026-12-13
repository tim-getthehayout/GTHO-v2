#!/usr/bin/env node
/**
 * #437 PR D Phase 2 D3a — retention sweep for guided-setup files (brief §4.7, Design §14 ruling 9).
 *
 *   node scripts/sweep-onboarding-files.mjs            dry run (default): lists what would happen
 *   node scripts/sweep-onboarding-files.mjs --apply    stamps missing delete_after, deletes past-due files
 *
 * Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from its environment (never printed, never an
 * argument; same pattern as publish-onboarding-driver.mjs). Service role, delete-only:
 *   1. files of ended or expired sessions with no delete_after get session end + 30 days;
 *   2. files whose delete_after is past have their objects removed through the Storage API (never SQL)
 *      and their row marked deleted.
 * Prints ids and counts only: no file names, no cell text. Do not run against prod without the
 * go-live card (the first dry run goes on that card).
 */
/* eslint-disable no-console -- a CLI that prints ids and counts only */
import process from 'node:process';

export const RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const BUCKET = 'onboarding-documents';

export function planSweep({ files, sessions, nowMs }) {
  const ended = new Map(sessions.filter((s) => s.status !== 'active').map((s) => [s.id, s]));
  const stamp = [];
  const remove = [];
  for (const f of files) {
    if (f.status === 'deleted') continue;
    if (!f.delete_after) {
      const s = ended.get(f.session_id);
      if (s) stamp.push({ id: f.id, delete_after: new Date(Date.parse(s.ended_at ?? s.expires_at) + RETENTION_DAYS * DAY_MS).toISOString() });
      continue;
    }
    if (Date.parse(f.delete_after) < nowMs) remove.push(f);
  }
  return { stamp, remove };
}

export const objectFolder = (f) => f.operation_id + '/' + f.session_id + '/' + f.id;

export async function runSweep({ fetch: fetchFn, supabaseUrl, serviceKey, apply = false, nowMs = Date.now(), print = console.log }) {
  const base = supabaseUrl.replace(/\/$/, '');
  const headers = (extra = {}) => ({ apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, Accept: 'application/json', ...extra });
  const get = async (path) => {
    const res = await fetchFn(base + '/rest/v1/' + path, { headers: headers() });
    if (!res.ok) throw new Error('read-failed ' + res.status);
    return res.json();
  };
  const files = await get('onboarding_files?select=id,operation_id,session_id,status,delete_after&status=neq.deleted&limit=10000');
  const ids = [...new Set(files.map((f) => f.session_id))];
  const sessions = ids.length ? await get('onboarding_sessions?select=id,status,ended_at,expires_at&id=in.(' + ids.join(',') + ')') : [];
  const plan = planSweep({ files, sessions, nowMs });
  print((apply ? 'APPLY' : 'DRY RUN') + ': ' + plan.stamp.length + ' to stamp, ' + plan.remove.length + ' to delete');
  for (const s of plan.stamp) print('stamp ' + s.id + ' delete_after ' + s.delete_after);
  for (const f of plan.remove) print('delete ' + f.id);
  if (!apply) return plan;
  for (const s of plan.stamp) {
    const res = await fetchFn(base + '/rest/v1/onboarding_files?id=eq.' + s.id + '&delete_after=is.null', {
      method: 'PATCH', headers: headers({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }), body: JSON.stringify({ delete_after: s.delete_after }),
    });
    if (!res.ok) throw new Error('stamp-failed ' + res.status);
  }
  for (const f of plan.remove) {
    const del = await fetchFn(base + '/storage/v1/object/' + BUCKET, {
      method: 'DELETE', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefixes: [objectFolder(f) + '/rows.json'] }),
    });
    if (!del.ok) throw new Error('object-delete-failed ' + del.status);
    const res = await fetchFn(base + '/rest/v1/onboarding_files?id=eq.' + f.id, {
      method: 'PATCH', headers: headers({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }), body: JSON.stringify({ status: 'deleted', deleted_at: new Date(nowMs).toISOString() }),
    });
    if (!res.ok) throw new Error('mark-failed ' + res.status);
  }
  return plan;
}

import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const isMain = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== '--apply');
  if (unknown.length) { console.error('sweep-onboarding-files: unknown argument ' + unknown[0]); process.exit(2); }
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) { console.error('sweep-onboarding-files: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required'); process.exit(2); }
  runSweep({ fetch: globalThis.fetch, supabaseUrl, serviceKey, apply: args.includes('--apply') })
    .catch((err) => { console.error('sweep-onboarding-files: ' + err.message); process.exit(1); });
}
