/* global btoa, atob */
/**
 * @file #437 PR C2 P3b (#558) — the six named reads: calculated answers for the farm's own
 * data. Brief: BOT_CONNECTOR_PR_C_2026-12-04.md §5 and Design ruling 2026-12-05 4:17 AM ET.
 *
 * Every result comes from the shared pure calcs or the farm-read port (never computed here),
 * for the bot's farm only, and carries as_of, calc_ids, an `unknown` reason list, the farm's
 * unit_system, canonical metric values and display strings in the farm's units. The farm is
 * named by the tool envelope that wraps every result. Rows are read through the bot's own
 * PostgREST client (read-rows.js); the browser store is never loaded. Allowed for look-only
 * connections (§4.8), so none of these is in tools.js WRITE_TOOLS.
 */
import { createFarmReadPort } from '../../assistant/farm-reads.js';
import {
  attachReadiness, readyChipKind, READY_CHIP_TEXT,
} from '../../events/rotation-calendar/readiness.js';
import { deriveEventStartDate, isManagementLocation } from '../../events/rotation-calendar/location-metrics.js';
import { isLactationPeriodsReleased, LACTATION_PERIODS_SCHEMA_VERSION } from '../../../data/schema-release.js';
import { liveBatches, batchDmFacts, computeOnHandDm, batchRemaining } from '../../../calcs/stored-forage-forecast.js';
import { groupFeedByLocation, indexBalancesByBatch, indexById } from '../../feed/feed-by-location.js';
import { projectEventFeedDays, formatFeedRemainingLabel, FEED_REMAINING_ESTIMATE_CAPTION } from '../../../calcs/event-feed-days.js';
import { computeFeedRunRate, DEFAULT_RUN_RATE_DAYS } from '../../../calcs/feed-run-rate.js';
import { getCalcByName } from '../../../utils/calc-registry.js';
import { calcMetadata, filterCalcs, sortedCalcs } from '../../../utils/calc-catalog.js';
import { convert, formatMeasure, formatPerArea } from '../../../utils/units-core.js';
import { computeImportedFertilityMap } from '../../../calcs/imported-fertility.js';
import { computeFarmNutrientBalance, stampStillInStorage } from '../../../calcs/farm-nutrient-balance.js';
import { importedConnectorLines, importedPerAreaDisplays } from '../../map/imported-format.js';
import { farmBalanceDisplay, confinementLine, sourceUnknownIntro } from '../../reports/farm-nutrient-format.js';
import { defaultMapWindow } from '../../../calcs/map-heat.js';
// Imported for their registerCalc side effects: every registered calc (calc_catalog lists them all;
// REC-1, DMI-8, FOR-4 are computed here). None of these modules touches the store.
import '../../../calcs/register-all.js';
import { withZone, farmZone } from '../../../calcs/primitives/time.js';
import { inMetricsPass } from '../../../calcs/metrics-memo.js';
import { ToolError } from './tools-errors.js';
import { createRowLoader } from './read-rows.js';
import { computeEventNpkToDateCore } from '../../../calcs/event-npk-core.js';
import { fertilizerHover } from '../../../calcs/fertilizer-equivalents.js';
import { handlePaddockNutrientDeposition } from './paddock-nutrient-deposition.js';
import { handleHerdIntake } from './herd-intake.js';
import { handleStoredFeedBudget } from './stored-feed-budget.js';
import { handleGroupMetrics } from './group-metrics.js';
import { handleFarmCosts } from './farm-costs.js';
import { handleMilkSummary } from './milk-summary.js';
import { handlePaddockFertilityResponse } from './paddock-fertility-response.js';
import { handleHayHarvestedByField } from './hay-harvested-by-field.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const NAMED_READ_NAMES = Object.freeze([
  'animal_reproductive_evidence', 'open_animal_set', 'paddock_grazing_evidence',
  'paddock_readiness', 'feed_inventory', 'event_feed_outlook', 'calc_catalog', 'paddock_imported_fertility',
  'paddock_nutrient_deposition', 'herd_intake', 'stored_feed_budget',
  'group_metrics', 'farm_costs', 'milk_summary', 'paddock_fertility_response', 'hay_harvested_by_field',
]);

/**
 * OI-0297: the calc ids each named read computes, declared once. A registry calc whose
 * `connector.tools` names a tool must be listed here for that tool (tests/unit/calc-catalog-sync.test.js
 * checks both ways), and every handler below reports these as its `calc_ids`.
 */
export const CALC_IDS = Object.freeze({
  animal_reproductive_evidence: Object.freeze([]),
  open_animal_set: Object.freeze([]),
  paddock_grazing_evidence: Object.freeze([]),
  paddock_readiness: Object.freeze(['REC-1', 'FOR-1', 'FOR-2', 'FOR-3', 'FOR-6', 'CAP-1', 'SUR-1', 'BRC-1']),
  feed_inventory: Object.freeze(['FED-8']),
  event_feed_outlook: Object.freeze(['DMI-8', 'FOR-4', 'FED-6', 'NPK-5']),
  // calc_catalog describes calcs; it computes none.
  calc_catalog: Object.freeze([]),
  paddock_imported_fertility: Object.freeze(['MAP-4', 'NPK-T']),
  paddock_nutrient_deposition: Object.freeze(['NPK-1', 'NPK-3', 'NPK-4', 'MAP-1', 'MAP-2', 'MAP-3', 'LOC-1', 'LOC-2', 'NPK-6', 'NPK-T']),
  herd_intake: Object.freeze(['DMI-1', 'DMI-1a', 'DMI-2', 'DMI-3', 'DMI-4', 'DMI-5', 'DMI-6', 'DMI-7', 'DMI-9', 'DMI-10', 'FOR-5', 'FED-7', 'FED-25', 'FED-27']),
  stored_feed_budget: Object.freeze(['FED-1', 'FED-2', 'FED-3', 'FED-4', 'FED-5', 'FED-9', 'FED-10', 'FED-11', 'FED-12', 'FED-13', 'FED-14', 'FED-15', 'FED-16', 'FED-17', 'FED-18', 'FED-19', 'FED-20', 'FED-21', 'FED-22', 'FED-23', 'FED-24', 'FED-26', 'WHT-1']),
  group_metrics: Object.freeze(['ANI-1', 'ANI-2', 'ANI-3', 'ANI-AU', 'ANI-AUD', 'ANI-ADA', 'ANI-LAC', 'REP-1']),
  farm_costs: Object.freeze(['CST-1', 'CST-2', 'CST-3', 'NPK-2']),
  milk_summary: Object.freeze(['MLK-1']),
  paddock_fertility_response: Object.freeze(['FOR-7', 'FOR-8', 'NPK-1', 'MAP-1', 'MAP-2', 'MAP-3', 'LOC-1', 'ANI-AU', 'ANI-AUD', 'FOR-1']),
  hay_harvested_by_field: Object.freeze(['FOR-9']),
});

const CATALOG_PAGE_MAX = 25;
const CATALOG_PAGE_DEFAULT = 10;

const intentProp = {
  type: 'string', minLength: 1, maxLength: 500,
  description: 'Required on every call: one short line saying what the farmer asked for.',
};
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const schema = (properties, required) => ({
  type: 'object', properties: { intent: intentProp, ...properties }, required: ['intent', ...required], additionalProperties: false,
});
const COMMON = ' Result carries as_of, calc_ids, an unknown list (reasons a value could not be known), the farm unit_system, metric values and display strings in the farm\'s units: quote display and never convert units yourself.';

export const NAMED_READ_DEFS = Object.freeze([
  {
    name: 'animal_reproductive_evidence', title: 'Animal reproductive evidence',
    description: `One animal: its open/bred assessment plus breeding, heat and calving records.${COMMON}`,
    inputSchema: schema({ animal_id: { type: 'string', description: 'The animal id (a UUID).' } }, ['animal_id']), annotations: readOnly,
  },
  {
    name: 'open_animal_set', title: 'Open animal set',
    description: `The active female cow, heifer, ewe and doe set that is not confirmed bred, with head count and animals whose evidence is incomplete.${COMMON}`,
    inputSchema: schema({}, []), annotations: readOnly,
  },
  {
    name: 'paddock_grazing_evidence', title: 'Paddock grazing evidence',
    description: `One paddock: its latest closed grazing window and its current windows.${COMMON}`,
    inputSchema: schema({ location_id: { type: 'string', description: 'The location id (a UUID).' } }, ['location_id']), annotations: readOnly,
  },
  {
    name: 'paddock_readiness', title: 'Paddock readiness',
    description: `When paddocks are ready to graze again ("Ready (est.)" is an estimate). One location_id, or every active paddock by default. as_of defaults to the farm's local today.${COMMON}`,
    inputSchema: schema({
      location_id: { type: 'string', description: 'Optional location id (a UUID). Default: every active paddock.' },
      as_of: { type: 'string', description: 'Optional date, YYYY-MM-DD. Default: the farm\'s local today.' },
      include: { type: 'array', items: { type: 'string', enum: ['forage'] }, description: 'Optional extra blocks. Pass [forage] for standing DM, AUDs, graze days, forecast, capacity, quality and bale-ring cover (FOR-1/2/3/6, CAP-1, SUR-1, BRC-1).' },
      forecast_date: { type: 'string', description: 'Optional target date (YYYY-MM-DD) for FOR-6 forecast when include contains forage. Defaults to as_of.' },
    }, []), annotations: readOnly,
  },
  {
    name: 'feed_inventory', title: 'Feed inventory',
    description: `Stored feed on hand (dry matter) over live batches. A batch with an unknown weight or dry-matter percent stays unknown; it is never filled in. Each batch lists where it is stored (locations, or unplaced when it has no place yet), and by_location lists the same live batches by storage location, with null for unplaced stock; a batch left out of the feed budget is left out here too, unlike the app's Feed screen, which shows all physical stock.${COMMON}`,
    inputSchema: schema({}, []), annotations: readOnly,
  },
  {
    name: 'event_feed_outlook', title: 'Event feed outlook',
    description: `End-of-today estimate of feed days left for one open event (or every open event), with the reason when it cannot be shown, plus the farm's measured feed run rate.${COMMON}`,
    inputSchema: schema({ event_id: { type: 'string', description: 'Optional event id (a UUID). Default: every open event.' } }, []), annotations: readOnly,
  },
  {
    name: 'calc_catalog', title: 'Calculation catalog',
    description: `The app's own list of calculations, from the registry that computes them: id, title, category, the equation, inputs (with units), output, the source and ruling it rests on, where farmers see it, a worked example, and which assistant tool answers it. Use it to explain a number with the app's equation and source. Filter by id (an old id such as "Lactation status" also works), category, or q (words in the id, title, description or input names). Pages of ${CATALOG_PAGE_MAX} at most; pass next_cursor back to continue. It reads no farm data: nothing here is a farm value, so it carries no as_of or unit_system.`,
    inputSchema: schema({
      id: { type: 'string', description: 'One calc id, e.g. "FED-8". An alias also matches.' },
      category: { type: 'string', description: 'One category, e.g. "feed", "npk", "dmi".' },
      q: { type: 'string', maxLength: 200, description: 'Words to find in the id, title, description or input names.' },
      page_size: { type: 'integer', minimum: 1, maximum: CATALOG_PAGE_MAX, description: `Calcs per page (default ${CATALOG_PAGE_DEFAULT}).` },
      cursor: { type: 'string', description: 'next_cursor from the previous page of the same filter.' },
    }, []), annotations: readOnly,
  },
  {
    name: 'paddock_imported_fertility', title: 'Paddock imported fertility',
    description: 'Nutrient Flow net balance, per paddock, over a date range (MAP-4, the map\'s Nutrient Flow view). Livestock is manure N, P and K (elemental) times the stored-feed share of intake each day, added up. Residual Feed is leftover-hay NPK, using a hay-kind default percent when the batch and feed type have no test. Total is Livestock plus Residual (a skipped residual counts as 0). Bought stored feed stays on Livestock and Residual; own hay is Transferred in; hay harvested from the field is Transferred out; product fertilizer is Fertilizer. Manure spread from a confinement is part of Transferred in. Hauled-in manure is part of Fertilizer. Net is Livestock (bought) plus Residual (bought) plus Trampled Forage plus Fertilizer plus Transferred in minus Transferred out, and Net is the shaded value (green net gain, red net loss). Per area when the paddock has acreage. Also the stored-feed percent of intake, bale-grazed days, residual_source and residual_hay_kinds. partial is true when some livestock days could not be known; net_partial is true when Net is partial; a paddock with no knowable livestock day is unknown. One location_id, or every pasture and mixed-use paddock plus a crop field with a harvest, fertilizer or manure row in the window, by default; start and end default to the map\'s last 12 months through the farm\'s local today. With no location_id the result also includes farm_balance.' + COMMON,
    inputSchema: schema({
      location_id: { type: 'string', description: 'Optional location id (a UUID). Default: every pasture and mixed-use paddock, plus crop fields with a harvest, fertilizer or manure row in the range.' },
      start: { type: 'string', description: 'Optional first day, YYYY-MM-DD. Default: one year before end.' },
      end: { type: 'string', description: 'Optional last day, YYYY-MM-DD. Default: the farm\'s local today.' },
    }, []), annotations: readOnly,
  },
  {
    name: 'paddock_nutrient_deposition', title: 'Paddock nutrient deposition (N, P, K)',
    description: 'Calculated elemental N, P, K deposited per paddock by grazing animals and leftover hay at close (Locations screen figure, NPK-1 / LOC-1 / LOC-2 / NPK-6), plus implied pasture DM eaten (MAP-1; never growth or yield), bale-grazed subset (MAP-2 / MAP-3; never add to npk), and optional farmer-applied amendments (NPK-4, include_amendments: true; never add to npk). Values are calculated, not stored.' + COMMON,
    inputSchema: schema({
      location_id: { type: 'string', description: 'Optional location id (a UUID). Default: every pasture / mixed-use paddock.' },
      window_start: { type: 'string', description: 'Optional window start date, YYYY-MM-DD. Must be paired with window_end.' },
      window_end: { type: 'string', description: 'Optional window end date, YYYY-MM-DD. Must be paired with window_start.' },
      as_of: { type: 'string', description: "Optional date, YYYY-MM-DD. Default: the farm's local today." },
      include_amendments: { type: 'boolean', description: 'Optional flag (default false). When true, returns farmer-applied fertilizer/manure NPK (NPK-4) in amendments_applied.' },
    }, []), annotations: readOnly,
  },
  {
    name: 'herd_intake', title: 'Herd intake and pasture DM eaten',
    description: 'Calculated herd demand, stored DM fed, implied pasture DM eaten (never growth or yield), pasture/stored split, actual vs target DMI, feed days left, started units, plausibility checks and stocking efficiency (DMI-1..DMI-10, FOR-5, FED-7, FED-25, FED-27) by event, group or paddock scope. Values are calculated, not stored.' + COMMON,
    inputSchema: schema({
      scope: { type: 'string', enum: ['event', 'group', 'paddock'], description: 'Optional scope: "event" (default), "group", or "paddock".' },
      event_id: { type: 'string', description: 'Optional event id (a UUID) for scope "event".' },
      group_id: { type: 'string', description: 'Optional group id (a UUID) for scope "group".' },
      location_id: { type: 'string', description: 'Optional location id (a UUID) for scope "paddock".' },
      window_start: { type: 'string', description: 'Optional window start date, YYYY-MM-DD. Must be paired with window_end.' },
      window_end: { type: 'string', description: 'Optional window end date, YYYY-MM-DD. Must be paired with window_start.' },
      as_of: { type: 'string', description: "Optional date, YYYY-MM-DD. Default: the farm's local today." },
    }, []), annotations: readOnly,
  },
  {
    name: 'stored_feed_budget', title: 'Stored feed budget and winter history',
    description: 'Calculated stored-feed plan summary, plan lines, lock snapshot and variance, scorecard, last winter by month, winter hay history, residuals, manure remaining and on-hand DM (FED-1..FED-5, FED-9..FED-24, FED-26, WHT-1) matching the Feed budget screen. Values are calculated, not stored.' + COMMON,
    inputSchema: schema({
      section: { type: 'string', enum: ['summary', 'plan', 'lock', 'scorecard', 'last_winter', 'on_hand'], description: 'Optional section: "summary" (default), "plan", "lock", "scorecard", "last_winter", or "on_hand".' },
      farm_id: { type: 'string', description: "Optional farm id (a UUID). Default: the operation's single farm; required if multiple farms exist." },
      as_of: { type: 'string', description: "Optional date, YYYY-MM-DD. Default: the farm's local today." },
    }, []), annotations: readOnly,
  },
  {
    name: 'group_metrics', title: 'Group and animal metrics',
    description: `Group or animal head count, live weight, daily DMI target, membership-weighted animal-days, AU, forage-only AUD and AUD per acre (with partial marker and excluded AU-days), dry/lactating status, calf weaning target dates, and bull-exposure / preg-check / due-window reproduction summary (ANI-1/2/3, ANI-AU/AUD/ADA/LAC, REP-1).${COMMON}`,
    inputSchema: schema({
      scope: { type: 'string', enum: ['group', 'animal'], description: 'Optional: group (default) or animal.' },
      group_id: { type: 'string', description: 'Optional group id (UUID).' },
      animal_id: { type: 'string', description: 'Optional animal id (UUID, for animal scope).' },
      window_start: { type: 'string', description: 'Optional window start, YYYY-MM-DD (requires window_end).' },
      window_end: { type: 'string', description: 'Optional window end, YYYY-MM-DD (requires window_start).' },
      as_of: { type: 'string', description: 'Optional date, YYYY-MM-DD. Default: farm local today.' },
    }, []), annotations: readOnly,
  },
  {
    name: 'farm_costs', title: 'Farm feed and NPK costs',
    description: `Feed entry cost per event (CST-1), batch unit cost (CST-2), and NPK dollar value per period and per event using npk_price_history (NPK-2, CST-3). Missing NPK prices return unknown npk-price-missing and null values.${COMMON}`,
    inputSchema: schema({
      section: { type: 'string', enum: ['feed', 'npk_value', 'batches'], description: 'Optional: feed (default), npk_value, or batches.' },
      event_id: { type: 'string', description: 'Optional event id (UUID).' },
      window_start: { type: 'string', description: 'Optional window start, YYYY-MM-DD (requires window_end).' },
      window_end: { type: 'string', description: 'Optional window end, YYYY-MM-DD (requires window_start).' },
      as_of: { type: 'string', description: 'Optional date, YYYY-MM-DD. Default: farm local today.' },
    }, []), annotations: readOnly,
  },
  {
    name: 'milk_summary', title: 'Dairy milk summary',
    description: `Per-pickup milk totals (pickup + calf milk), daily spread totals, and milking-group grazing blocks offset by farm settings (MLK-1). Returns unknown dairy_off and empty items when dairy is not enabled for the farm.${COMMON}`,
    inputSchema: schema({
      section: { type: 'string', enum: ['pickups', 'daily', 'grazing'], description: 'Optional: pickups (default), daily, or grazing.' },
      window_start: { type: 'string', description: 'Optional window start, YYYY-MM-DD (requires window_end).' },
      window_end: { type: 'string', description: 'Optional window end, YYYY-MM-DD (requires window_start).' },
      as_of: { type: 'string', description: 'Optional date, YYYY-MM-DD. Default: farm local today.' },
    }, []), annotations: readOnly,
  },
  {
    name: 'paddock_fertility_response', title: 'Paddock lagged NPK vs pasture DM eaten (production proxy)',
    description: 'Calculated within-season comparison of each paddock’s prior-window animal-deposited NPK (manure + leftover hay, including bale-grazed subset) against its season pasture DM eaten (a production proxy — never call the figure true forage harvest or crop output), pasture AU-days, relative index against the farm median, validity flags, optional pre/post readings check, and within-season N/P/K correlation (FOR-7 / FOR-8). Always state the assumption that moves are forage-driven and that comparisons are within one season. Values are calculated, not stored.' + COMMON,
    inputSchema: schema({
      season_start: { type: 'string', description: 'Optional explicit season start date, YYYY-MM-DD. Must be paired with season_end.' },
      season_end: { type: 'string', description: 'Optional explicit season end date, YYYY-MM-DD. Must be paired with season_start.' },
      year: { type: 'integer', description: 'Optional integer year; selects the farm season whose start falls in that calendar year.' },
      season: { type: 'string', enum: ['current', 'last_completed'], description: 'Optional season selector: "last_completed" (default) or "current" (marks season_in_progress).' },
      anchor: { type: 'string', enum: ['first_graze', 'season_start'], description: 'Optional lag anchor: "first_graze" (default, first counted pasture day in season) or "season_start".' },
      lag_months: { type: 'integer', description: 'Optional prior-window length in months (integer 6–24, default 12).' },
      location_ids: { type: 'array', items: { type: 'string' }, description: 'Optional list of location UUIDs to inspect. Default: every eligible pasture / mixed-use paddock.' },
      as_of: { type: 'string', description: "Optional date, YYYY-MM-DD. Default: the farm's local today." },
    }, []), annotations: readOnly,
  },
  {
    name: 'hay_harvested_by_field', title: 'Hay harvested by field',
    description: 'Hay harvested, per field per farm season, with each cutting listed: as harvested (count and unit, and weight when known) with dry matter beside it, and DM per acre when the field has an area. Missing weight or DM % stays unknown and is never filled in. This is hay harvested only, not pasture DM eaten.' + COMMON,
    inputSchema: schema({
      location_id: { type: 'string', description: 'Optional location id (a UUID). Default: all fields with a harvest in the season.' },
      season_on: { type: 'string', description: 'Optional date inside the wanted farm season, YYYY-MM-DD. Default: as_of.' },
      as_of: { type: 'string', description: "Optional date, YYYY-MM-DD. Default: the farm's local today." },
    }, []), annotations: readOnly,
  },
]);

// ---------------------------------------------------------------- small helpers

const camelToSnake = (key) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
/** Plain deep key rename so results match the snake_case `list` / `get` output. Drops `geojson` (map shape, never an answer). */
function snake(value) {
  if (Array.isArray(value)) return value.map(snake);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) if (k !== 'geojson') out[camelToSnake(k)] = snake(v);
    return out;
  }
  return value;
}

function onlyArgs(args, allowed) {
  for (const key of Object.keys(args || {})) {
    if (!allowed.includes(key)) throw new ToolError('validation', `Unknown argument ${key.slice(0, 40)}.`);
  }
}
function uuidArg(args, name, { optional = false } = {}) {
  const value = args?.[name];
  if (value === undefined || value === null) {
    if (optional) return null;
    throw new ToolError('validation', `${name} is required (a UUID).`);
  }
  if (typeof value !== 'string' || !UUID.test(value)) throw new ToolError('validation', `${name} must be a UUID.`);
  return value;
}
function validDate(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** The farm's local calendar day. A missing or invalid timezone falls back to UTC and is reported. */
function farmToday(timezone, nowMs) {
  if (timezone) {
    try {
      const text = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs));
      if (DATE.test(text)) return { date: text, tzKnown: true };
    } catch { /* fall through to UTC */ }
  }
  return { date: new Date(nowMs).toISOString().slice(0, 10), tzKnown: false };
}

async function farmFacts({ rows, now, args }) {
  const operation = (await rows('operations'))[0] ?? null;
  const unitSystem = operation?.unitSystem === 'metric' ? 'metric' : 'imperial';
  const today = farmToday(operation?.timezone, now());
  let asOf = today.date;
  if (args && args.as_of !== undefined) {
    if (!validDate(args.as_of)) throw new ToolError('validation', 'as_of must be a date, YYYY-MM-DD.');
    asOf = args.as_of;
  }
  const unknown = today.tzKnown || args?.as_of !== undefined ? [] : ['farm-timezone-not-set'];
  // Per-request farm zone for the shared time primitives (never the client
  // module default); a missing zone falls back to UTC, as farmToday does.
  const tz = farmZone(operation, 'UTC').tz;
  return { operation, unitSystem, asOf, unknown, tz };
}

const uniq = (list) => [...new Set(list.filter(Boolean))];

function finish(facts, { calcIds, unknown = [], rows = 0, table, ...data }) {
  return {
    result: {
      as_of: facts.asOf,
      calc_ids: calcIds,
      unknown: uniq([...facts.unknown, ...unknown]),
      unit_system: facts.unitSystem,
      ...data,
    },
    rows,
    ...(table ? { table } : {}),
  };
}

function portFor(rows, begin, db, tz = null) {
  const actorId = db.actorUserId ?? begin.connection?.id;
  return {
    scope: { operationId: begin.farm.operation_id, actorId },
    // The bot's session was already verified as a member-bound assistant by connector_begin_call
    // (the gate, the one-farm pin and RLS); the port only needs the trusted yes.
    port: createFarmReadPort({ authorize: async () => true, getAll: (entity) => rows(entity), tz }),
  };
}

// ---------------------------------------------------------------- the three farm-read tools

async function animalReproductiveEvidence(args, ctx) {
  onlyArgs(args, ['animal_id']);
  const animalId = uuidArg(args, 'animal_id');
  const rows = createRowLoader({ ...ctx, tool: 'animal_reproductive_evidence' });
  const facts = await farmFacts({ rows, now: ctx.now });
  const { scope, port } = portFor(rows, ctx.begin, ctx.db, facts.tz);
  const r = await port(scope, 'animal-reproductive-evidence', { animalId });
  if (r?.state === 'unknown') return finish(facts, { calcIds: CALC_IDS.animal_reproductive_evidence, unknown: [r.reason], animal: null });
  const unknown = r.open?.state === 'unknown' ? [r.open.reason] : [];
  return finish(facts, {
    calcIds: CALC_IDS.animal_reproductive_evidence, unknown, rows: 1,
    ...snake({
      animal: r.animal, animalClass: r.animalClass, open: r.open,
      breedingRecords: r.breedingRecords, heatRecords: r.heatRecords, calvingRecords: r.calvingRecords, display: r.display,
    }),
  });
}

async function openAnimalSet(args, ctx) {
  onlyArgs(args, []);
  const rows = createRowLoader({ ...ctx, tool: 'open_animal_set' });
  const facts = await farmFacts({ rows, now: ctx.now });
  const { scope, port } = portFor(rows, ctx.begin, ctx.db, facts.tz);
  const r = await port(scope, 'open-animal-set', {});
  const unknown = r.unresolvedAnimalIds.length ? ['incomplete-open-set-evidence'] : [];
  return finish(facts, {
    calcIds: CALC_IDS.open_animal_set, unknown, rows: r.animals.length,
    ...snake({ animals: r.animals, headCount: r.headCount, unresolvedAnimalIds: r.unresolvedAnimalIds, display: r.display }),
  });
}

async function paddockGrazingEvidence(args, ctx) {
  onlyArgs(args, ['location_id']);
  const locationId = uuidArg(args, 'location_id');
  const rows = createRowLoader({ ...ctx, tool: 'paddock_grazing_evidence' });
  const facts = await farmFacts({ rows, now: ctx.now });
  const { scope, port } = portFor(rows, ctx.begin, ctx.db, facts.tz);
  const r = await port(scope, 'paddock-grazing-evidence', { locationId });
  if (r?.state === 'unknown') return finish(facts, { calcIds: CALC_IDS.paddock_grazing_evidence, unknown: [r.reason], location: null });
  const unknown = r.lastClosed?.state === 'unknown' ? [r.lastClosed.reason] : [];
  return finish(facts, {
    calcIds: CALC_IDS.paddock_grazing_evidence, unknown, rows: 1,
    ...snake({ location: r.location, lastClosed: r.lastClosed, currentWindows: r.currentWindows, display: r.display }),
  });
}

// ---------------------------------------------------------------- paddock_readiness

async function paddockReadiness(args, ctx) {
  onlyArgs(args, ['location_id', 'as_of', 'include', 'forecast_date']);
  const wanted = uuidArg(args, 'location_id', { optional: true });
  let includeForage = false;
  if (args?.include !== undefined) {
    if (!Array.isArray(args.include) || args.include.some((x) => x !== 'forage')) {
      throw new ToolError('validation', 'include must be an array containing only "forage".');
    }
    includeForage = args.include.includes('forage');
  }
  if (args?.forecast_date !== undefined && !validDate(args.forecast_date)) {
    throw new ToolError('validation', 'forecast_date must be a date, YYYY-MM-DD.');
  }
  const rows = createRowLoader({ ...ctx, tool: 'paddock_readiness' });
  const facts = await farmFacts({ rows, now: ctx.now, args });
  const [locations, events, paddockWindows, observations, settings, forageTypes] = await Promise.all([
    rows('locations'), rows('events'), rows('eventPaddockWindows'), rows('paddockObservations'), rows('farmSettings'),
    includeForage ? rows('forageTypes') : Promise.resolve([]),
  ]);
  const requested = wanted ? locations.find((l) => l.id === wanted) : null;
  if (wanted && !requested) throw new ToolError('not_found', 'No such location on this farm.');
  const active = locations.filter((l) => isManagementLocation(l));
  const list = requested && !active.some((l) => l.id === requested.id) ? [...active, requested] : active;
  const farmSettings = settings[0] ?? {};
  const minRest = farmSettings.defaultRecoveryMinDays ?? 21;
  const maxRest = farmSettings.defaultRecoveryMaxDays ?? 35;
  const forecastDate = args?.forecast_date ?? facts.asOf;
  const forageById = new Map(forageTypes.map((ft) => [ft.id, ft]));
  const for1Fn = includeForage ? getCalcByName('FOR-1').fn : null;
  const for2Fn = includeForage ? getCalcByName('FOR-2').fn : null;
  const for3Fn = includeForage ? getCalcByName('FOR-3').fn : null;
  const for6Fn = includeForage ? getCalcByName('FOR-6').fn : null;
  const cap1Fn = includeForage ? getCalcByName('CAP-1').fn : null;
  const sur1Fn = includeForage ? getCalcByName('SUR-1').fn : null;
  const brc1Fn = includeForage ? getCalcByName('BRC-1').fn : null;

  const { paddocks, unknown } = withZone(facts.tz, () => inMetricsPass(() => {
    const attached = attachReadiness(list, {
      today: facts.asOf, paddockWindows, events, observations,
      defaultRecoveryMinDays: minRest,
      defaultRecoveryMaxDays: maxRest,
    });
    const byId = new Map(list.map((l) => [l.id, l]));
    const picked = wanted ? attached.filter((a) => a.locationId === wanted) : attached;
    const unk = [];
    const fmt = (kg) => formatMeasure(kg, 'weight', { unitSystem: facts.unitSystem });

    const out = picked.map(({ locationId, readiness }) => {
      if (readiness.mode === 'never') unk.push('never-grazed');
      if (readiness.mode === 'relative') unk.push('no-recovery-window');
      const kind = readyChipKind(readiness, { today: facts.asOf, minRestDays: minRest, isActive: readiness.mode === 'active' });
      const base = snake({
        locationId, name: byId.get(locationId)?.name ?? null,
        readiness: {
          mode: readiness.mode, label: readiness.label, confidence: readiness.confidence,
          earliestReturn: readiness.earliestReturn, windowCloses: readiness.windowCloses,
          daysSinceLastGraze: readiness.daysSinceLastGraze,
          relativeRank: readiness.relativeRank, peerCount: readiness.peerCount,
        },
        readyChip: kind ? READY_CHIP_TEXT[kind] : null,
        display: { label: readiness.label, readyChip: kind ? READY_CHIP_TEXT[kind] : null },
      });
      if (!includeForage) return base;

      const loc = byId.get(locationId);
      const locObs = observations
        .filter((o) => o.locationId === locationId && (!o.observedAt || String(o.observedAt).slice(0, 10) <= facts.asOf))
        .sort((a, b) => String(b.observedAt || '').localeCompare(String(a.observedAt || '')));
      const latest = locObs[0] ?? null;
      const ft = (loc?.forageTypeId && forageById.get(loc.forageTypeId)) || forageTypes[0] || null;
      const areaHa = Number(loc?.areaHectares);
      const hasArea = Number.isFinite(areaHa) && areaHa > 0;
      const dmPerCm = Number(ft?.dmKgPerCmPerHa);
      const growthCm = Number(ft?.growthCmPerDay ?? ft?.growthRateCmPerDay ?? farmSettings.defaultGrowthCmPerDay ?? 0.5);
      // Screen parity (locations/index.js): standing DM uses the forage type's minimum
      // residual (default 5 cm), the observation's forageCoverPct (default 80), and the
      // areaPct of the open paddock window on this location (default 100).
      const residualCm = Number(ft?.minResidualHeightCm ?? 5);
      // FOR-6 forecasts regrowth from the residual left at close.
      const forecastResidualCm = Number(latest?.residualHeightCm ?? ft?.minResidualHeightCm ?? 5);
      const heightCm = Number(latest?.forageHeightCm);
      const coverPct = Number(latest?.forageCoverPct ?? 80);
      const openPwForArea = paddockWindows.find((pw) => {
        if (pw.locationId !== locationId || pw.dateClosed) return false;
        const evt = events.find((e) => e.id === pw.eventId);
        return evt && !evt.dateOut;
      });
      const areaPct = Number(openPwForArea?.areaPct ?? 100);

      let standingDmKg = null;
      if (latest && hasArea && Number.isFinite(heightCm) && Number.isFinite(dmPerCm) && dmPerCm > 0) {
        standingDmKg = for1Fn({
          forageHeightCm: heightCm, residualHeightCm: residualCm,
          areaHectares: areaHa, areaPct, coverPct, dmKgPerCmPerHa: dmPerCm,
        });
      }
      const dmPerAudKg = Number(farmSettings.dmPerAudKg) > 0 ? Number(farmSettings.dmPerAudKg) : 12;
      const availableAuds = standingDmKg != null ? for2Fn({ availableDmKg: standingDmKg, dmPerAudKg }) : null;
      const estGrazeDays = standingDmKg != null ? for3Fn({ availableDmKg: standingDmKg, groupDmiKgPerDay: dmPerAudKg }) : null;
      const obsDate = latest?.observedAt ? String(latest.observedAt).slice(0, 10) : null;
      let forecast = null;
      if (obsDate && hasArea && Number.isFinite(dmPerCm) && dmPerCm > 0 && Number.isFinite(growthCm)) {
        forecast = for6Fn({
          observedAt: obsDate, residualHeightCm: forecastResidualCm,
          targetDate: forecastDate, areaHectares: areaHa, areaPct, coverPct,
          dmKgPerCmPerHa: dmPerCm, growthCmPerDay: growthCm,
          recoveryMinDays: minRest, recoveryMaxDays: maxRest,
        });
      }
      const capacity = forecast?.forecastDmKg != null
        ? cap1Fn({ forecastDmKg: forecast.forecastDmKg, groupDmiKgPerDay: [{ dmiKgPerDay: dmPerAudKg }], periodDays: 1 })
        : null;
      let quality = null; if (latest?.forageQuality) { try { quality = sur1Fn({ forageQuality: latest.forageQuality }); } catch { quality = null; } }
      // Observations store baleRingResidueCount; the diameter is the farm setting in cm,
      // converted to feet as the observation card does (observations/_shared.js).
      const ringCount = Number(latest?.baleRingResidueCount);
      const ringDiameterCm = farmSettings.baleRingResidueDiameterCm ?? null;
      const ringDiameterFt = ringDiameterCm != null ? (Number(ringDiameterCm) / convert(1, 'length', 'toMetric')) / 12 : 12;
      const baleRing = (ringCount > 0 && ringDiameterFt > 0 && hasArea)
        ? brc1Fn({ ringCount, ringDiameterFt, paddockAcres: areaHa / convert(1, 'area', 'toMetric') })
        : null;
      if (standingDmKg == null) unk.push('forage-observation-missing');

      return {
        ...base,
        forage: {
          forecast_date: forecastDate,
          observed_at: obsDate,
          standing_dm_kg: standingDmKg,
          available_auds: availableAuds,
          estimated_graze_days: estGrazeDays,
          forecast: forecast ? { forecast_dm_kg: forecast.forecastDmKg, confidence: forecast.confidence, display: fmt(forecast.forecastDmKg) } : null,
          capacity: capacity ? snake(capacity) : null,
          quality: quality ? snake(quality) : null,
          bale_ring_cover: baleRing ? snake(baleRing) : null,
          display: { standing_dm: standingDmKg == null ? null : fmt(standingDmKg) },
        },
      };
    });
    return { paddocks: out, unknown: unk };
  }));
  return finish(facts, {
    calcIds: includeForage ? CALC_IDS.paddock_readiness : ['REC-1'],
    unknown, rows: paddocks.length, table: 'locations', paddocks,
  });
}

// ---------------------------------------------------------------- feed_inventory

async function feedInventory(args, ctx) {
  onlyArgs(args, []);
  const rows = createRowLoader({ ...ctx, tool: 'feed_inventory' });
  const facts = await farmFacts({ rows, now: ctx.now });
  const [batches, feedTypes, balances, locations] = await Promise.all([
    rows('batches'), rows('feedTypes'), rows('batchLocationBalances'), rows('locations'),
  ]);
  const balancesByBatch = indexBalancesByBatch(balances);
  const locationsById = indexById(locations);
  const fmt = (kg) => formatMeasure(kg, 'weight', { unitSystem: facts.unitSystem });
  const onHand = computeOnHandDm({ batches, feedTypes });
  const typeName = new Map(feedTypes.map((f) => [f.id, f.name]));
  const stocked = liveBatches(batches).filter((b) => batchRemaining(b) > 0);
  const unknown = [];
  const list = stocked.map((b) => {
    const f = batchDmFacts(b, feedTypes);
    if (f.unknownWeight) unknown.push('unknown-batch-weight');
    if (f.unknownDm) unknown.push('unknown-batch-dm-pct');
    const placeRows = balancesByBatch.get(b.id) || [];
    // Per-place DM is FED-8's own batchDmFacts with the holding as the quantity.
    const places = placeRows.filter((row) => Number(row.quantity) > 1e-9).map((row) => {
      const at = batchDmFacts({ ...b, remaining: Number(row.quantity) }, feedTypes);
      return {
        location_id: row.locationId, name: locationsById.get(row.locationId)?.name ?? null,
        remaining: at.remaining, dm_kg: at.dmKg, display: { dm: at.dmKg == null ? null : fmt(at.dmKg) },
      };
    }).sort((x, y) => String(x.name ?? '').localeCompare(String(y.name ?? ''), undefined, { sensitivity: 'base' }));
    return {
      batch_id: b.id, name: b.name, feed_type_id: b.feedTypeId, feed_type: typeName.get(b.feedTypeId) ?? null,
      unit: b.unit, remaining: f.remaining,
      weight_per_unit_kg: f.weightKg, dm_pct: f.dmPct, dm_kg: f.dmKg,
      unknown_weight: f.unknownWeight, unknown_dm_pct: f.unknownDm,
      display: { dm: f.dmKg == null ? null : fmt(f.dmKg), weight_per_unit: f.weightKg == null ? null : fmt(f.weightKg) },
      locations: places, unplaced: placeRows.length === 0,
    };
  });
  const byLocation = groupFeedByLocation({ batches: stocked, balances, locations, feedTypes }).map((s) => ({
    location_id: s.locationId, name: s.locationId ? s.name : null, batch_count: s.rows.length,
    batches: s.rows.map((r) => ({ batch_id: r.batch.id, name: r.batch.name, remaining: r.quantity, unit: r.batch.unit })),
  }));
  const partial = onHand.unknown.length > 0;
  return finish(facts, {
    calcIds: CALC_IDS.feed_inventory, unknown, rows: list.length, table: 'batches',
    on_hand_dm_kg: onHand.dmKg, on_hand_is_partial: partial, batches: list, by_location: byLocation,
    display: { on_hand_dm: fmt(onHand.dmKg) },
  });
}

// ---------------------------------------------------------------- event_feed_outlook

/** Pure twin of buildDmi8ChartContext (src/features/events/dmi-chart-context.js) over loaded rows. */
export function buildEventOutlookContext(event, r) {
  const eventId = event.id;
  const paddockWindows = r.eventPaddockWindows.filter((pw) => pw.eventId === eventId);
  const groupWindows = r.eventGroupWindows.filter((gw) => gw.eventId === eventId);
  const feedEntries = r.eventFeedEntries.filter((fe) => fe.eventId === eventId);
  const feedChecks = r.eventFeedChecks.filter((fc) => fc.eventId === eventId);
  const feedCheckItems = r.eventFeedCheckItems.filter((fci) => feedChecks.some((fc) => fc.id === fci.feedCheckId));
  const byId = (list) => new Map(list.map((row) => [row.id, row]));
  const locationById = byId(r.locations);
  const forageById = byId(r.forageTypes);
  const batchById = byId(r.batches);

  const locations = {};
  const forageTypes = {};
  for (const pw of paddockWindows) {
    const loc = locationById.get(pw.locationId);
    if (!loc) continue;
    locations[pw.locationId] = {
      areaHa: loc.areaHectares ?? loc.areaHa, forageTypeId: loc.forageTypeId ?? null, name: loc.name, type: loc.type ?? null,
    };
    const ft = loc.forageTypeId ? forageById.get(loc.forageTypeId) : null;
    if (ft) {
      forageTypes[pw.locationId] = {
        dmKgPerCmPerHa: ft.dmKgPerCmPerHa, minResidualHeightCm: ft.minResidualHeightCm, utilizationPct: ft.utilizationPct,
      };
    }
  }
  const batches = {};
  for (const row of [...feedEntries, ...feedCheckItems]) {
    if (batches[row.batchId]) continue;
    const b = batchById.get(row.batchId);
    if (b) batches[row.batchId] = { weightPerUnitKg: b.weightPerUnitKg, dmPct: b.dmPct, feedTypeId: b.feedTypeId, unit: b.unit };
  }
  const animalClasses = {};
  for (const cls of r.animalClasses) {
    animalClasses[cls.id] = {
      id: cls.id, species: cls.species, role: cls.role, defaultWeightKg: cls.defaultWeightKg,
      dmiPct: cls.dmiPct, dmiPctLactating: cls.dmiPctLactating,
      excretionNRate: cls.excretionNRate, excretionPRate: cls.excretionPRate, excretionKRate: cls.excretionKRate,
    };
  }
  const eventStart = deriveEventStartDate(eventId, { paddockWindows, groupWindows, event });
  return {
    event: { ...event, dateIn: eventStart }, eventStart,
    groupWindows, memberships: r.animalGroupMemberships, animals: r.animals, animalWeightRecords: r.animalWeightRecords,
    calvingRecords: r.animalCalvingRecords,
    animalLactationPeriods: r.animalLactationPeriods ?? [],
    feedEntries, feedChecks, feedCheckItems, batches, feedTypes: r.feedTypes,
    paddockWindows, observations: r.paddockObservations.filter((o) => o.type === 'open' && o.source === 'event'),
    forageTypes, locations, animalClasses,
  };
}


/** Load 063 rows for outlook when released. Empty success is real data (no flag).
 * Flag only when the farm stamp is still below 63 or the select fails. */
async function loadOutlookLactationPeriods(rowsOf, stamp) {
  if (!isLactationPeriodsReleased()) return { rows: [], unknown: false };
  if (!Number.isInteger(stamp) || stamp < LACTATION_PERIODS_SCHEMA_VERSION) {
    return { rows: [], unknown: true };
  }
  try {
    return { rows: await rowsOf('animalLactationPeriods'), unknown: false };
  } catch {
    return { rows: [], unknown: true };
  }
}

const OUTLOOK_ENTITIES = [
  'events', 'eventPaddockWindows', 'eventGroupWindows', 'eventFeedEntries', 'eventFeedChecks', 'eventFeedCheckItems',
  'batches', 'feedTypes', 'forageTypes', 'locations', 'animals', 'animalClasses', 'animalWeightRecords',
  'animalCalvingRecords', 'animalGroupMemberships', 'paddockObservations', 'groups', 'npkPriceHistory',
];

async function eventFeedOutlook(args, ctx) {
  onlyArgs(args, ['event_id']);
  const wanted = uuidArg(args, 'event_id', { optional: true });
  const rowsOf = createRowLoader({ ...ctx, tool: 'event_feed_outlook' });
  const facts = await farmFacts({ rows: rowsOf, now: ctx.now });
  const loaded = await Promise.all(OUTLOOK_ENTITIES.map((e) => rowsOf(e)));
  const r = Object.fromEntries(OUTLOOK_ENTITIES.map((e, i) => [e, loaded[i]]));
  const stamp = Number(ctx.begin?.schema_version);
  const lactation = await loadOutlookLactationPeriods(rowsOf, stamp);
  r.animalLactationPeriods = lactation.rows;
  const dmi8 = getCalcByName('DMI-8');
  const for4 = getCalcByName('FOR-4');
  if (!dmi8?.fn || !for4?.fn) throw new ToolError('internal', 'The read failed. Try again.');

  const requested = wanted ? r.events.find((e) => e.id === wanted) : null;
  if (wanted && !requested) throw new ToolError('not_found', 'No such event on this farm.');
  const open = wanted ? [requested] : r.events.filter((e) => !e.dateOut);
  const fmt = (kg) => formatMeasure(kg, 'weight', { unitSystem: facts.unitSystem });
  const unknown = [];
  const fmtNpk = (kg) => formatMeasure(kg, 'npk', { unitSystem: facts.unitSystem });
  const events = open.map((event) => {
    const ctxRows = buildEventOutlookContext(event, r);
    const { p, npk } = withZone(facts.tz, () => inMetricsPass(() => ({
      p: projectEventFeedDays({ dmi8Fn: dmi8.fn, for4Fn: for4.fn, ctx: ctxRows, today: facts.asOf }),
      npk: computeEventNpkToDateCore(event, {
        events: r.events,
        groupWindows: r.eventGroupWindows,
        paddockWindows: r.eventPaddockWindows,
        memberships: r.animalGroupMemberships,
        animals: r.animals,
        animalClasses: r.animalClasses,
        animalWeightRecords: r.animalWeightRecords,
        npkPriceHistory: r.npkPriceHistory,
      }, { today: facts.asOf }),
    })));
    if (!p.visible) unknown.push(p.reason);
    return {
      event_id: event.id, visible: p.visible, reason: p.reason, is_pure_confinement: p.isPureConfinement,
      days: p.days, remaining_stored_dm_kg: p.remainingStoredDmKg, remaining_pasture_dm_kg: p.remainingPastureDmKg,
      demand_kg_per_day: p.demandKg,
      caption: FEED_REMAINING_ESTIMATE_CAPTION,
      display: p.visible ? {
        label: formatFeedRemainingLabel(p.days),
        remaining_stored_dm: fmt(p.remainingStoredDmKg), remaining_pasture_dm: fmt(p.remainingPastureDmKg), demand_per_day: fmt(p.demandKg),
      } : null,
      npk_to_date: {
        label: 'Event total (all paddocks of this event)',
        n_kg: npk.nKg,
        p_kg: npk.pKg,
        k_kg: npk.kKg,
        value: npk.value,
        display: {
          n: fmtNpk(npk.nKg),
          p: fmtNpk(npk.pKg),
          k: fmtNpk(npk.kKg),
          as_fertilizer: fertilizerHover(npk.pKg, npk.kKg, { unitSystem: facts.unitSystem }),
        },
      },
    };
  });

  const classes = {};
  for (const cls of r.animalClasses) classes[cls.id] = cls;
  const locations = {};
  for (const loc of r.locations) locations[loc.id] = loc;
  const run = withZone(facts.tz, () => computeFeedRunRate({
    today: facts.asOf, days: DEFAULT_RUN_RATE_DAYS, periodStart: null,
    events: r.events.map((e) => ({
      id: e.id, dateOut: e.dateOut ?? null,
      dateIn: deriveEventStartDate(e.id, { paddockWindows: r.eventPaddockWindows, groupWindows: r.eventGroupWindows, event: e }),
    })),
    entries: r.eventFeedEntries, checks: r.eventFeedChecks, items: r.eventFeedCheckItems,
    batches: r.batches, feedTypes: r.feedTypes,
    groupWindows: r.eventGroupWindows, memberships: r.animalGroupMemberships,
    animals: r.animals, animalWeightRecords: r.animalWeightRecords, animalClasses: classes,
    calvingRecords: r.animalCalvingRecords, animalLactationPeriods: r.animalLactationPeriods,
    paddockWindows: r.eventPaddockWindows, locations,
    groups: r.groups.map((g) => ({ id: g.id, name: g.name })),
  }));
  if (!run.measuredDays) unknown.push('no-measured-feed-days');
  if (lactation.unknown) unknown.push('lactation-periods-not-included');
  return finish(facts, {
    calcIds: CALC_IDS.event_feed_outlook, unknown, rows: events.length, table: 'events',
    events,
    run_rate: {
      window_days: run.windowDays, measured_days: run.measuredDays, last_measured_date: run.lastMeasuredDate,
      dm_kg_per_day: run.rate.dmKgPerDay, units_per_day: run.rate.unitsPerDay,
      forecast_dm_kg_per_day: run.rate.forecastDmKgPerDay, pct_of_forecast: run.rate.pctOfForecast,
      display: { dm_per_day: run.rate.dmKgPerDay == null ? null : fmt(run.rate.dmKgPerDay) },
    },
  });
}

// ---------------------------------------------------------------- calc_catalog (OI-0297 P1)

// UTF-8 in, base64url out: btoa alone throws on characters outside Latin-1, and the registry text uses
// —, ×, ≤, ° and ₂. TextEncoder / TextDecoder exist in Deno and Node; the byte loop uses neither runtime's extras.
function toB64(text) {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/** Throws on anything that is not base64url of UTF-8 JSON; the caller turns that into a validation error. */
function fromB64(text) {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('not base64url');
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function catalogArg(args, name, max) {
  const value = args?.[name];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new ToolError('validation', `${name} must be a non-empty string up to ${max} characters.`);
  return value.trim();
}

/** The registry's metadata, read-only. No farm rows are read, so there is no as_of or unit_system. */
async function calcCatalog(args) {
  onlyArgs(args, ['id', 'category', 'q', 'page_size', 'cursor']);
  const id = catalogArg(args, 'id', 80);
  const category = catalogArg(args, 'category', 40);
  const q = catalogArg(args, 'q', 200);
  const pageSize = args.page_size ?? CATALOG_PAGE_DEFAULT;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > CATALOG_PAGE_MAX) {
    throw new ToolError('validation', `page_size is 1–${CATALOG_PAGE_MAX}.`);
  }
  const key = JSON.stringify([id, category, q]);
  let offset = 0;
  if (args.cursor !== undefined && args.cursor !== null) {
    try {
      const c = JSON.parse(fromB64(String(args.cursor)));
      if (c?.v === 1 && Number.isInteger(c.o) && c.o >= 0 && c.k === key) offset = c.o;
      else throw new Error('foreign cursor');
    } catch {
      throw new ToolError('validation', 'cursor does not belong to this filter. Start again without it.');
    }
  }
  const matched = filterCalcs(sortedCalcs(), { id: id ?? undefined, category: category ?? undefined, q: q ?? undefined });
  const page = matched.slice(offset, offset + pageSize);
  const more = offset + pageSize < matched.length;
  return {
    result: {
      calc_ids: page.map((calc) => calc.name),
      unknown: [],
      total: sortedCalcs().length,
      matched: matched.length,
      calcs: page.map(calcMetadata),
      next_cursor: more ? toB64(JSON.stringify({ v: 1, o: offset + pageSize, k: key })) : null,
    },
    rows: page.length,
    ...(more ? { more: true } : {}),
  };
}

// ---------------------------------------------------------------- paddock_imported_fertility

const IMPORTED_ENTITIES = [
  'events', 'eventPaddockWindows', 'eventGroupWindows', 'eventFeedEntries', 'eventFeedChecks', 'eventFeedCheckItems',
  'batches', 'feedTypes', 'forageTypes', 'batchNutritionalProfiles', 'locations', 'animals', 'animalClasses', 'animalWeightRecords',
  'animalCalvingRecords', 'animalGroupMemberships', 'paddockObservations', 'groups',
  'harvestEvents', 'harvestEventFields', 'amendments', 'amendmentLocations',
  'manureBatches', 'batchAdjustments',
];

/** MAP-4 per paddock from the same pure calc the map uses (brief §8); no new math here. */
async function paddockImportedFertility(args, ctx) {
  onlyArgs(args, ['location_id', 'start', 'end']);
  const wanted = uuidArg(args, 'location_id', { optional: true });
  for (const key of ['start', 'end']) {
    if (args?.[key] !== undefined && !validDate(args[key])) throw new ToolError('validation', key + ' must be a date, YYYY-MM-DD.');
  }
  const rowsOf = createRowLoader({ ...ctx, tool: 'paddock_imported_fertility' });
  const facts = await farmFacts({ rows: rowsOf, now: ctx.now });
  const end = args?.end ?? facts.asOf;
  const start = args?.start ?? defaultMapWindow(end).start;
  if (start > end) throw new ToolError('validation', 'start must be on or before end.');
  const loaded = await Promise.all(IMPORTED_ENTITIES.map((e) => rowsOf(e)));
  const r = Object.fromEntries(IMPORTED_ENTITIES.map((e, i) => [e, loaded[i]]));
  const lactation = await loadOutlookLactationPeriods(rowsOf, Number(ctx.begin?.schema_version));
  const requested = wanted ? r.locations.find((l) => l.id === wanted) : null;
  if (wanted && !requested) throw new ToolError('not_found', 'No such location on this farm.');
  const active = r.locations.filter((l) => !l.archived);
  const list = requested ? [requested] : active;
  // One metrics pass for the whole-farm call, as the browser map path does
  // (imported-layer.js), so the pass memo serves repeated group-day and hay
  // helpers. The memo changes no number.
  const importedCtx = {
    events: r.events, paddockWindows: r.eventPaddockWindows, groupWindows: r.eventGroupWindows,
    memberships: r.animalGroupMemberships, animals: r.animals, animalClasses: r.animalClasses,
    animalWeightRecords: r.animalWeightRecords, calvingRecords: r.animalCalvingRecords,
    animalLactationPeriods: lactation.rows, locations: r.locations, groups: r.groups,
    feedEntries: r.eventFeedEntries, feedChecks: r.eventFeedChecks, feedCheckItems: r.eventFeedCheckItems,
    batches: r.batches, feedTypes: r.feedTypes, forageTypes: r.forageTypes, batchNutritionalProfiles: r.batchNutritionalProfiles,
    observations: r.paddockObservations,
    harvestEvents: r.harvestEvents, harvestEventFields: r.harvestEventFields,
    amendments: r.amendments, amendmentLocations: r.amendmentLocations,
    manureBatches: r.manureBatches, batchAdjustments: r.batchAdjustments,
  };
  let farm = null;
  const map = withZone(facts.tz, () => inMetricsPass(() => {
    const result = computeImportedFertilityMap(list, importedCtx, { windowStart: start, windowEnd: end, today: facts.asOf });
    // Whole-farm calls reuse this map; a single-location map covers one paddock only.
    farm = computeFarmNutrientBalance({
      ...importedCtx, windowStart: start, windowEnd: end, today: facts.asOf,
    }, requested ? null : result);
    stampStillInStorage(result.byLocation, farm, r.harvestEventFields);
    return result;
  }));
  const unknown = [];
  if (lactation.unknown) unknown.push('lactation-periods-not-included');
  const u = { unitSystem: facts.unitSystem };
  const paddocks = [];
  for (const loc of list) {
    const row = map.byLocation.get(loc.id);
    if (!row?.eligible && !requested) continue;
    if (row?.unknown) unknown.push('imported-fertility-unknown');
    else if (row?.partial) unknown.push('imported-fertility-partial');
    else if (row?.netPartial) unknown.push('nutrient-flow-partial');
    const eligible = !!row?.eligible;
    const known = eligible && !row.unknown;
    const dash = !!row?.residualDash;
    const trDash = !!row?.trampleDash;
    const perArea = known ? importedPerAreaDisplays(row, facts.unitSystem) : null;
    const lines = known ? importedConnectorLines(row, facts.unitSystem) : null;
    const bought = (value) => (known ? value : null);
    const boughtHa = (value) => (known && row.hasArea ? value : null);
    const resBought = (value) => (known && !dash ? value : null);
    paddocks.push({
      location_id: loc.id, name: loc.name ?? null, eligible, status: row?.status ?? 'ineligible',
      area_hectares: row?.hasArea ? Number(row.areaHectares) : null,
      imported_n_kg: known ? row.importedNKg : null,
      imported_p_kg: known ? row.importedPKg : null,
      imported_k_kg: known ? row.importedKKg : null,
      imported_npk_kg: known ? row.importedNpkKg : null,
      imported_npk_per_ha: known && row.hasArea ? row.importedNpkPerHa : null,
      livestock_n_kg: known ? row.importedNKg : null,
      livestock_p_kg: known ? row.importedPKg : null,
      livestock_k_kg: known ? row.importedKKg : null,
      livestock_npk_kg: known ? row.importedNpkKg : null,
      livestock_npk_per_ha: known && row.hasArea ? row.importedNpkPerHa : null,
      residual_n_kg: eligible && !dash ? row.residualNKg : null,
      residual_p_kg: eligible && !dash ? row.residualPKg : null,
      residual_k_kg: eligible && !dash ? row.residualKKg : null,
      residual_npk_kg: eligible && !dash ? row.residualNpkKg : null,
      residual_npk_per_ha: eligible && !dash && row.hasArea && row.residualNpkKg != null ? row.residualNpkKg / Number(row.areaHectares) : null,
      total_n_kg: known ? row.totalNKg : null,
      total_p_kg: known ? row.totalPKg : null,
      total_k_kg: known ? row.totalKKg : null,
      total_npk_kg: known ? row.totalNpkKg : null,
      total_npk_per_ha: known && row.hasArea ? row.totalNpkPerHa : null,
      livestock_bought_n_kg: bought(row.livestockBoughtNKg),
      livestock_bought_p_kg: bought(row.livestockBoughtPKg),
      livestock_bought_k_kg: bought(row.livestockBoughtKKg),
      livestock_bought_npk_kg: bought(row.livestockBoughtNpkKg),
      livestock_bought_npk_per_ha: boughtHa(row.livestockBoughtNpkPerHa),
      residual_bought_n_kg: resBought(row.residualBoughtNKg),
      residual_bought_p_kg: resBought(row.residualBoughtPKg),
      residual_bought_k_kg: resBought(row.residualBoughtKKg),
      residual_bought_npk_kg: resBought(row.residualBoughtNpkKg),
      residual_bought_npk_per_ha: known && !dash && row.hasArea ? row.residualBoughtNpkPerHa : null,
      fertilizer_n_kg: bought(row.fertilizerNKg),
      fertilizer_p_kg: bought(row.fertilizerPKg),
      fertilizer_k_kg: bought(row.fertilizerKKg),
      fertilizer_npk_kg: bought(row.fertilizerNpkKg),
      fertilizer_npk_per_ha: boughtHa(row.fertilizerNpkPerHa),
      transferred_in_n_kg: bought(row.transferredInNKg),
      transferred_in_p_kg: bought(row.transferredInPKg),
      transferred_in_k_kg: bought(row.transferredInKKg),
      transferred_in_npk_kg: bought(row.transferredInNpkKg),
      transferred_in_npk_per_ha: boughtHa(row.transferredInNpkPerHa),
      transferred_out_n_kg: bought(row.transferredOutNKg),
      transferred_out_p_kg: bought(row.transferredOutPKg),
      transferred_out_k_kg: bought(row.transferredOutKKg),
      transferred_out_npk_kg: bought(row.transferredOutNpkKg),
      transferred_out_npk_per_ha: boughtHa(row.transferredOutNpkPerHa),
      net_n_kg: bought(row.netNKg),
      net_p_kg: bought(row.netPKg),
      net_k_kg: bought(row.netKKg),
      net_npk_kg: bought(row.netNpkKg),
      net_npk_per_ha: boughtHa(row.netNpkPerHa),
      harvest_skipped: known ? row.harvestSkipped : null,
      fertilizer_skipped: known ? row.fertilizerSkipped : null,
      net_partial: known ? !!row.netPartial : null,
      manure_spread_in_n_kg: known ? row.manureSpreadInNKg : null,
      manure_spread_in_p_kg: known ? row.manureSpreadInPKg : null,
      manure_spread_in_k_kg: known ? row.manureSpreadInKKg : null,
      manure_hauled_in_n_kg: known ? row.manureHauledInNKg : null,
      manure_hauled_in_p_kg: known ? row.manureHauledInPKg : null,
      manure_hauled_in_k_kg: known ? row.manureHauledInKKg : null,
      manure_skipped: known ? (row.manureSkipped ?? 0) : null,
      still_in_storage_n_kg: row?.stillInStorageNKg ?? 0,
      still_in_storage_p_kg: row?.stillInStoragePKg ?? 0,
      still_in_storage_k_kg: row?.stillInStorageKKg ?? 0,
      residual_source: eligible ? (row.residualSource || 'none') : null,
      residual_hay_kinds: eligible ? (row.residualDefaultKinds || []) : null,
      residual_skipped: eligible ? (row.residualSkipped ?? 0) : null,
      trample_n_kg: eligible && !trDash ? (row.trampleNKg ?? 0) : null,
      trample_p_kg: eligible && !trDash ? (row.tramplePKg ?? 0) : null,
      trample_k_kg: eligible && !trDash ? (row.trampleKKg ?? 0) : null,
      trample_npk_kg: eligible && !trDash ? (row.trampleNpkKg ?? 0) : null,
      trample_npk_per_ha: eligible && !trDash && row.hasArea && row.trampleNpkKg != null ? row.trampleNpkKg / Number(row.areaHectares) : null,
      trample_source: eligible ? (row.trampleSource || 'none') : null,
      trample_hay_kinds: eligible ? (row.trampleDefaultKinds || []) : null,
      trample_skipped: eligible ? (row.trampleSkipped ?? 0) : null,
      stored_pct_of_dmi: row?.storedPctOfDmi ?? null,
      // An ineligible location has every value null.
      bale_days: eligible ? (row.baleDays ?? 0) : null,
      leftover_npk_kg: row?.leftoverNpkKg ?? null,
      partial: !!row?.partial,
      feed_check_needed: !!row?.feedCheckNeeded,
      display: known ? {
        imported_npk: formatMeasure(row.importedNpkKg, 'npk', u),
        imported_npk_per_area: row.hasArea ? formatPerArea(row.importedNpkPerHa, 'npk', u) : null,
        livestock_npk_per_area: perArea.livestock,
        residual_npk_per_area: perArea.residual,
        trample_npk_per_area: perArea.trample,
        total_npk_per_area: perArea.total,
        fertilizer_npk_per_area: perArea.fertilizer,
        transferred_in_npk_per_area: perArea.transferredIn,
        transferred_out_npk_per_area: perArea.transferredOut,
        net_npk_per_area: perArea.net,
        livestock_line: lines.livestock,
        residual_line: lines.residual,
        trample_line: lines.trample,
        fertilizer_line: lines.fertilizer,
        transferred_in_line: lines.transferredIn,
        transferred_out_line: lines.transferredOut,
        net_line: lines.net,
        total_line: lines.total,
      } : null,
    });
  }
  const kgBag = (bag) => ({ n_kg: bag?.n ?? 0, p_kg: bag?.p ?? 0, k_kg: bag?.k ?? 0 });
  const nutrientBag = (row, key) => (row.estimated && row[key] ? kgBag(row[key]) : null);
  const farmBalance = !wanted && farm ? {
    harvested: kgBag(farm.harvested),
    storage_start: kgBag(farm.storageStart),
    fed: kgBag(farm.fed),
    adjusted: kgBag(farm.adjusted),
    storage_end: kgBag(farm.storageEnd),
    received_from_own_hay: kgBag(farm.receivedFromOwnHay),
    not_returned: kgBag(farm.notReturned),
    partial: !!farm.partial,
    skipped: farm.skipped ?? 0,
    source_unknown_batches: {
      count: farm.sourceUnknown.length,
      batches: farm.sourceUnknown.map((batch) => ({ batch_id: batch.batchId, name: batch.name })),
    },
    confinements: farm.confinements.map((row) => ({
      location_id: row.locationId,
      name: row.name,
      capture_percent: row.estimated ? row.capturePercent : null,
      captured: nutrientBag(row, 'captured'),
      spread: nutrientBag(row, 'spread'),
      stockpile: nutrientBag(row, 'stockpile'),
      not_captured: nutrientBag(row, 'notCaptured'),
      exceeds_capture: !!row.exceedsCapture,
      partial: !!row.partial,
    })),
    display: {
      ...farmBalanceDisplay(farm, facts.unitSystem),
      confinements: farm.confinements.map((row) => confinementLine(row, facts.unitSystem)),
      source_unknown: farm.sourceUnknown.length ? sourceUnknownIntro(farm.sourceUnknown.length) : '',
    },
  } : null;
  return finish(facts, {
    calcIds: CALC_IDS.paddock_imported_fertility, unknown, rows: paddocks.length, table: 'locations',
    start, end, paddocks,
    ...(farmBalance ? { farm_balance: farmBalance } : {}),
  });
}

const siblingHelpers = (toolName) => ({
  onlyArgs,
  uuidArg,
  farmFacts,
  finish,
  calcIds: CALC_IDS[toolName],
});

export const NAMED_READ_HANDLERS = Object.freeze({
  animal_reproductive_evidence: animalReproductiveEvidence,
  open_animal_set: openAnimalSet,
  paddock_grazing_evidence: paddockGrazingEvidence,
  paddock_readiness: paddockReadiness,
  feed_inventory: feedInventory,
  event_feed_outlook: eventFeedOutlook,
  calc_catalog: calcCatalog,
  paddock_imported_fertility: paddockImportedFertility,
  paddock_nutrient_deposition: (args, ctx) => handlePaddockNutrientDeposition(args, ctx, siblingHelpers('paddock_nutrient_deposition')),
  herd_intake: (args, ctx) => handleHerdIntake(args, ctx, siblingHelpers('herd_intake')),
  stored_feed_budget: (args, ctx) => handleStoredFeedBudget(args, ctx, siblingHelpers('stored_feed_budget')),
  group_metrics: (args, ctx) => handleGroupMetrics(args, ctx, siblingHelpers('group_metrics')),
  farm_costs: (args, ctx) => handleFarmCosts(args, ctx, siblingHelpers('farm_costs')),
  milk_summary: (args, ctx) => handleMilkSummary(args, ctx, siblingHelpers('milk_summary')),
  paddock_fertility_response: (args, ctx) => handlePaddockFertilityResponse(args, ctx, siblingHelpers('paddock_fertility_response')),
  hay_harvested_by_field: (args, ctx) => handleHayHarvestedByField(args, ctx, siblingHelpers('hay_harvested_by_field')),
});
