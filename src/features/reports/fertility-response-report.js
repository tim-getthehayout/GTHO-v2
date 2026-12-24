/**
 * @file Reports → Response tab (OI-0300 phase A, 6b).
 * Renders FOR-7 / FOR-8 lagged NPK vs pasture DM eaten (production proxy)
 * using the exact shared computeFertilityResponse helper and farm-zone today.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getOperation } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { formatMeasure, formatPerArea } from '../../utils/units.js';
import { formatShortDate } from '../../utils/date-format.js';
import { farmZone, farmToday } from '../../calcs/primitives/time.js';
import {
  computeFertilityResponse,
  stepResponseSeason,
  FLAG_LEGEND,
} from '../../calcs/fertility-response.js';

function fmtNpkPerArea(kgPerHa, unitSystem) {
  return kgPerHa == null ? '—' : formatPerArea(kgPerHa, 'npk', { unitSystem });
}

function fmtDmPerArea(kgPerHa, unitSystem) {
  return kgPerHa == null ? '—' : formatPerArea(kgPerHa, 'weight', { unitSystem });
}

function fmtDmPerAud(kg, unitSystem) {
  return kg == null ? '—' : formatMeasure(kg, 'weight', { unitSystem });
}

function fmtAudsPerArea(audsPerHa, unitSystem) {
  return audsPerHa == null ? '—' : formatPerArea(audsPerHa, 'count', { unitSystem, decimals: 1 });
}

function loadStoreMetricCtx() {
  const farmSettingsRows = getAll('farmSettings') || [];
  return {
    locations: getAll('locations') || [],
    events: getAll('events') || [],
    paddockWindows: getAll('eventPaddockWindows') || [],
    groupWindows: getAll('eventGroupWindows') || [],
    memberships: getAll('animalGroupMemberships') || [],
    animals: getAll('animals') || [],
    animalClasses: getAll('animalClasses') || [],
    animalWeightRecords: getAll('animalWeightRecords') || [],
    calvingRecords: getAll('animalCalvingRecords') || [],
    animalLactationPeriods: getAll('animalLactationPeriods') || [],
    feedEntries: getAll('eventFeedEntries') || [],
    feedChecks: getAll('eventFeedChecks') || [],
    feedCheckItems: getAll('eventFeedCheckItems') || [],
    batches: getAll('batches') || [],
    feedTypes: getAll('feedTypes') || [],
    forageTypes: getAll('forageTypes') || [],
    batchNutritionalProfiles: getAll('batchNutritionalProfiles') || [],
    observations: getAll('paddockObservations') || [],
    farmSettings: farmSettingsRows[0] ?? null,
  };
}

function formatFlagLabel(flag) {
  return flag.replace(/_/g, ' ');
}

function buildStatusCell(row) {
  const wrap = el('div', { className: 'response-status-cell' });
  const badgeColor = row.status === 'ok'
    ? 'var(--green)'
    : row.status === 'caution'
      ? 'var(--amber)'
      : 'var(--text2)';
  wrap.appendChild(el('span', {
    className: `response-status-badge response-status-${row.status}`,
    'data-testid': `response-status-${row.location_id}`,
    style: {
      fontWeight: '600',
      textTransform: 'capitalize',
      color: badgeColor,
      marginRight: '6px',
    },
  }, [row.status]));

  for (const flag of row.flags || []) {
    wrap.appendChild(el('span', {
      className: 'response-flag-chip',
      title: FLAG_LEGEND[flag] || flag,
      'data-flag': flag,
      style: {
        display: 'inline-block',
        fontSize: '11px',
        padding: '1px 6px',
        borderRadius: '10px',
        border: '1px solid var(--border)',
        marginRight: '4px',
        marginTop: '2px',
        color: 'var(--text2)',
      },
    }, [formatFlagLabel(flag)]));
  }
  return wrap;
}

/**
 * Pure renderer helper exported for parity testing against computeFertilityResponse.
 */
export function computeResponseTabData(ctx, { tz, today, seasonOpts = {} }) {
  return computeFertilityResponse(ctx, {
    ...seasonOpts,
    today,
    tz,
  });
}

export function renderResponseTab() {
  const root = el('div', { 'data-testid': 'reports-response-tab' });
  const unitSystem = getUnitSystem();
  const op = getOperation();
  const tz = farmZone(op).tz;
  const today = farmToday(tz);
  const ctx = loadStoreMetricCtx();

  let seasonOpts = {}; // default: last_completed

  const bodyEl = el('div', { 'data-testid': 'response-tab-body' });
  root.appendChild(bodyEl);

  const render = () => {
    clear(bodyEl);
    const data = computeResponseTabData(ctx, { tz, today, seasonOpts });
    const { season, rows, farm_summary, assumption } = data;
    const areaUnit = unitSystem === 'imperial' ? 'ac' : 'ha';

    // Header + season controls
    const headerRow = el('div', {
      style: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        marginBottom: '8px',
      },
    });
    headerRow.appendChild(el('h2', {
      style: { margin: '0', fontSize: '1.15rem' },
    }, ['Response (production proxy)']));

    const nav = el('div', {
      'data-testid': 'response-season-nav',
      style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
    });
    const prevBtn = el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      'data-testid': 'response-prev-season',
      onClick: () => {
        const prev = stepResponseSeason(season.start, -1, ctx.farmSettings, today);
        seasonOpts = { season_start: prev.start, season_end: prev.end };
        render();
      },
    }, ['‹ Previous season']);

    const seasonLabel = el('span', {
      'data-testid': 'response-season-label',
      style: { fontWeight: '600', fontSize: '13px' },
    }, [
      `${formatShortDate(season.start)} – ${formatShortDate(season.end)}${season.in_progress ? ' (in progress)' : ''}`,
    ]);

    const nextBtn = el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      'data-testid': 'response-next-season',
      onClick: () => {
        const next = stepResponseSeason(season.start, 1, ctx.farmSettings, today);
        seasonOpts = { season_start: next.start, season_end: next.end };
        render();
      },
    }, ['Next season ›']);

    nav.appendChild(prevBtn);
    nav.appendChild(seasonLabel);
    nav.appendChild(nextBtn);
    headerRow.appendChild(nav);
    bodyEl.appendChild(headerRow);

    // Anchor note
    bodyEl.appendChild(el('p', {
      'data-testid': 'response-anchor-note',
      style: { margin: '0 0 8px 0', fontSize: '13px', color: 'var(--text2)' },
    }, [`Prior ${data.lag_months} months before each paddock's first grazing day`]));

    // Assumption banner
    bodyEl.appendChild(el('div', {
      'data-testid': 'response-assumption-banner',
      style: {
        padding: '10px 12px',
        marginBottom: '12px',
        borderRadius: '6px',
        border: '1px solid var(--border)',
        background: 'var(--bg2)',
        fontSize: '12.5px',
        color: 'var(--text2)',
      },
    }, [assumption]));

    // Table inside .reports-table-scroll
    const eligibleRows = rows.filter((r) => r.eligible);
    if (!eligibleRows.length) {
      bodyEl.appendChild(el('p', {
        'data-testid': 'response-empty',
        style: { color: 'var(--text2)' },
      }, ['No eligible pasture paddocks found for this farm.']));
      return;
    }

    const scrollWrap = el('div', {
      className: 'reports-table-scroll',
      'data-testid': 'response-table-scroll',
    });
    const table = el('table', {
      className: 'data-table',
      'data-testid': 'response-table',
      style: { width: '100%', borderCollapse: 'collapse', fontSize: '13px' },
    });

    const thead = el('thead');
    const headTr = el('tr');
    const headers = [
      'Paddock',
      `Prior N / ${areaUnit}`,
      `Prior P / ${areaUnit}`,
      `Prior K / ${areaUnit}`,
      'Bale days',
      `Pasture DM eaten / ${areaUnit}`,
      `Pasture AU-days / ${areaUnit}`,
      'DM / AU-day',
      'Index',
      'Status & flags',
    ];
    for (const h of headers) {
      headTr.appendChild(el('th', { style: { textAlign: 'left', whiteSpace: 'nowrap', padding: '6px 8px' } }, [h]));
    }
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = el('tbody');
    const partialSuffix = ` (${t('locations.partial') || 'partial'})`;
    for (const row of eligibleRows) {
      const tr = el('tr', {
        'data-testid': `response-row-${row.location_id}`,
        'data-status': row.status,
      });

      const isExcluded = row.status === 'excluded';
      const priorN = row.npk_prior ? fmtNpkPerArea(row.npk_prior.n_per_ha, unitSystem) : '—';
      const priorP = row.npk_prior ? fmtNpkPerArea(row.npk_prior.p_per_ha, unitSystem) : '—';
      const priorK = row.npk_prior ? fmtNpkPerArea(row.npk_prior.k_per_ha, unitSystem) : '—';
      const baleDays = row.npk_prior_bale ? String(row.npk_prior_bale.bale_days) : '—';
      const dmPerArea = isExcluded ? '—' : (fmtDmPerArea(row.pasture_dm_eaten_per_ha, unitSystem) + (row.partial ? partialSuffix : ''));
      const audsPerArea = isExcluded ? '—' : fmtAudsPerArea(row.pasture_auds_per_ha, unitSystem);
      const dmPerAud = isExcluded ? '—' : fmtDmPerAud(row.dm_per_aud_kg, unitSystem);
      const idxStr = isExcluded || row.production_index == null ? '—' : row.production_index.toFixed(2);

      const cells = [
        row.name,
        priorN,
        priorP,
        priorK,
        baleDays,
        dmPerArea,
        audsPerArea,
        dmPerAud,
        idxStr,
      ];
      for (const val of cells) {
        tr.appendChild(el('td', { style: { padding: '6px 8px', whiteSpace: 'nowrap' } }, [val]));
      }
      const statusTd = el('td', { style: { padding: '6px 8px' } });
      statusTd.appendChild(buildStatusCell(row));
      tr.appendChild(statusTd);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    scrollWrap.appendChild(table);
    bodyEl.appendChild(scrollWrap);

    // Farm summary line
    const summaryParts = [
      `Valid paddocks: ${farm_summary.valid_paddocks}`,
      `Median pasture DM eaten: ${fmtDmPerArea(farm_summary.median_dm_per_ha, unitSystem)}`,
    ];
    if (farm_summary.r != null) {
      const rStrs = [`N r = ${farm_summary.r.toFixed(2)}`];
      if (farm_summary.r_p != null) rStrs.push(`P r = ${farm_summary.r_p.toFixed(2)}`);
      if (farm_summary.r_k != null) rStrs.push(`K r = ${farm_summary.r_k.toFixed(2)}`);
      summaryParts.push(`Correlation (${rStrs.join(', ')}) — ${farm_summary.correlation_note}`);
    } else if (farm_summary.small_sample) {
      summaryParts.push('Small sample (fewer than 5 valid paddocks; correlation hidden)');
    }

    bodyEl.appendChild(el('div', {
      'data-testid': 'response-farm-summary',
      style: {
        marginTop: '12px',
        fontSize: '13px',
        color: 'var(--text2)',
        fontWeight: '500',
      },
    }, [summaryParts.join(' · ')]));
  };

  render();
  return root;
}
