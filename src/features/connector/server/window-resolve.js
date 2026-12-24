/**
 * @file Shared date-window resolver for connector named reads (OI-0297 PR-1 §4.2).
 * Handles optional window_start / window_end (both or neither, YYYY-MM-DD, end >= start)
 * with default defaultMetricWindow(asOf, farmSettings). Future windows are allowed (0 days).
 */
import { defaultMetricWindow } from '../../events/rotation-calendar/location-metrics.js';
import { resolveFarmSeason } from '../../../calcs/farm-season.js';
import { ToolError } from './tools-errors.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidYmd(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Resolve [start, end] for a named read.
 * @param {{ window_start?: string, window_end?: string }} args
 * @param {object|null} farmSettings
 * @param {string} asOf - YYYY-MM-DD farm-local today (or requested as_of)
 * @returns {{
 *   start: string,
 *   end: string,
 *   countedThrough: string,
 *   source: 'farm_season' | 'requested',
 *   farmSeason: { start: string, end: string } | null,
 * }}
 */
export function resolveWindow(args, farmSettings, asOf) {
  const hasStart = args?.window_start !== undefined && args?.window_start !== null;
  const hasEnd = args?.window_end !== undefined && args?.window_end !== null;
  if (hasStart !== hasEnd) {
    throw new ToolError('validation', 'window_start and window_end must be provided together (both or neither).');
  }
  const defaultWin = defaultMetricWindow(asOf, farmSettings);
  const season = resolveFarmSeason(farmSettings);
  const farmSeason = season ? { start: defaultWin.start, end: defaultWin.end } : null;

  let start = defaultWin.start;
  let end = defaultWin.end;
  let source = 'farm_season';

  if (hasStart && hasEnd) {
    if (!isValidYmd(args.window_start)) throw new ToolError('validation', 'window_start must be a date, YYYY-MM-DD.');
    if (!isValidYmd(args.window_end)) throw new ToolError('validation', 'window_end must be a date, YYYY-MM-DD.');
    if (args.window_end < args.window_start) {
      throw new ToolError('validation', 'window_end must be on or after window_start.');
    }
    start = args.window_start;
    end = args.window_end;
    source = 'requested';
  }

  const countedThrough = end < asOf ? end : asOf;
  return { start, end, countedThrough, source, farmSeason };
}
