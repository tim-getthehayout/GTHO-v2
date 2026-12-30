/**
 * @file Reports -> Hay harvested tab (OI-0299, 6c).
 * Renders FOR-9 hay harvested per field per farm season, with cuttings listed,
 * as harvested with DM beside it, standing on its own (never added to pasture
 * DM eaten). Uses farm-local today from farmToday(farmZone(operation).tz).
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getOperation } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { farmZone, farmToday, withZone } from '../../calcs/primitives/time.js';
import {
  computeHayHarvestedByField,
  hayHarvestedSeason,
  stepHayHarvestedSeason,
} from '../../calcs/hay-harvested.js';
import {
  formatHayWeight,
  formatHayPerArea,
  formatHayQuantity,
  formatAsHarvestedList,
} from '../../utils/hay-harvested-format.js';
import { feedUnitLabel } from '../../utils/feed-units.js';
import { unitLabel } from '../../utils/units-core.js';
import { toDisplayValue } from '../settings/unit-convert.js';
import { csvFilename } from '../../utils/csv.js';
import { csvExportButton } from './report-table.js';
import { readReportFarm } from './report-period.js';

// Visit-only season anchor (not persisted to device storage).
let activeSeasonOn = null;

/** Reset visit-only season selection (used by tests). */
export function resetHayHarvestedTabState() {
  activeSeasonOn = null;
}

function partialSuffix(isPartial) {
  return isPartial ? t('locations.partial') : '';
}

function buildTotalsSummaryText(agg, unitSystem) {
  const parts = [];
  const countText = formatAsHarvestedList(agg.asHarvested);
  if (countText !== '—') parts.push(countText);

  const wtText = agg.asHarvestedWeightKg == null
    ? '—'
    : `${formatHayWeight(agg.asHarvestedWeightKg, unitSystem)}${partialSuffix(agg.asHarvestedWeightPartial)}`;
  parts.push(wtText);

  const dmAmount = agg.dmKg == null
    ? '—'
    : `${formatHayWeight(agg.dmKg, unitSystem)}${partialSuffix(agg.dmPartial)}`;
  parts.push(t('reports.hayDm', { amount: dmAmount }));

  const perArea = formatHayPerArea(agg.dmPerHa, unitSystem);
  if (perArea != null) {
    parts.push(`${perArea}${partialSuffix(agg.dmPerHaPartial)}`);
  }

  return parts.join(' · ');
}

function csvWeight(kg, unitSystem) {
  if (kg == null || !Number.isFinite(Number(kg))) return null;
  const n = Number(kg);
  return toDisplayValue(n, { measureType: 'weight' }, unitSystem);
}

/** Flat CSV rows from the same hay-harvested result the screen draws. Unknown weight and DM stay empty. */
export function hayHarvestedCsvModel(result, unitSystem) {
  const unit = unitLabel('weight', unitSystem);
  const columns = [
    { key: 'field', header: 'Field', type: 'text' },
    { key: 'cutting', header: 'Cutting', type: 'text' },
    { key: 'date', header: 'Date', type: 'date' },
    { key: 'feedType', header: 'Feed type', type: 'text' },
    { key: 'quantity', header: 'Quantity', type: 'number' },
    { key: 'unit', header: 'Unit', type: 'text' },
    { key: 'weight', header: `As-harvested weight (${unit})`, type: 'number' },
    { key: 'dm', header: `DM (${unit})`, type: 'number' },
  ];
  const rows = [];
  for (const field of result?.fields || []) {
    for (const cutting of field.cuttings || []) {
      const cuttingLabel = cutting.cuttingNumber != null
        ? t('reports.hayCutting', { n: cutting.cuttingNumber })
        : t('reports.hayCuttingUnknown');
      for (const line of cutting.lines || []) {
        rows.push({
          field: field.name || '',
          cutting: cuttingLabel,
          date: line.date || '',
          feedType: line.feedTypeName || '',
          quantity: line.quantity ?? null,
          unit: feedUnitLabel(line.unit, line.quantity),
          weight: csvWeight(line.asHarvestedWeightKg, unitSystem),
          dm: csvWeight(line.dmKg, unitSystem),
        });
      }
    }
  }
  return { columns, rows };
}

function buildUnknownHints(reasons) {
  const hints = [];
  if (reasons.includes('weight_missing')) hints.push(t('reports.hayWeightMissing'));
  if (reasons.includes('dm_pct_missing')) hints.push(t('reports.hayDmMissing'));
  if (!hints.length && reasons.includes('quantity_invalid')) hints.push('—');
  return hints.join(', ');
}

function renderCuttingBlock(cutting, unitSystem) {
  const headingText = cutting.cuttingNumber != null
    ? t('reports.hayCutting', { n: cutting.cuttingNumber })
    : t('reports.hayCuttingUnknown');

  const block = el('div', {
    className: 'hay-cutting-block',
    'data-testid': `reports-hay-cutting-${cutting.cuttingNumber ?? 'unknown'}`,
    style: {
      marginTop: 'var(--space-3)',
      paddingTop: 'var(--space-2)',
      borderTop: '1px solid var(--border)',
    },
  });

  block.appendChild(el('div', {
    style: { fontWeight: '600', fontSize: '13px', marginBottom: 'var(--space-1)', color: 'var(--text)' },
  }, [headingText]));

  for (const line of cutting.lines) {
    const qtyText = formatHayQuantity(line.quantity, line.unit);
    const wtText = formatHayWeight(line.asHarvestedWeightKg, unitSystem);
    const dmAmount = formatHayWeight(line.dmKg, unitSystem);
    const dmText = t('reports.hayDm', { amount: dmAmount });
    const feedName = line.feedTypeName || '—';
    const baseText = `${line.date} · ${feedName} · ${qtyText} · ${wtText} · ${dmText}`;
    const hint = buildUnknownHints(line.unknown);

    const rowEl = el('div', {
      className: 'hay-cutting-line',
      'data-testid': `reports-hay-line-${line.rowId ?? 'row'}`,
      style: {
        fontSize: '13px',
        color: 'var(--text2)',
        padding: '2px 0',
        lineHeight: '1.4',
        overflowWrap: 'anywhere',
      },
    }, [baseText]);

    if (hint) {
      rowEl.appendChild(el('span', {
        className: 'hay-unknown-hint',
        style: { marginLeft: '6px', color: 'var(--amber, #b45309)', fontSize: '12px' },
      }, [`(${hint})`]));
    }

    block.appendChild(rowEl);
  }

  return block;
}

function renderFieldCard(field, unitSystem) {
  const titleText = `${field.name ?? field.locationId}${field.archived ? t('reports.hayArchived') : ''}`;
  const card = el('div', {
    className: 'card hay-field-card',
    'data-testid': `reports-hay-field-${field.locationId}`,
    style: { padding: '14px 16px', marginBottom: 'var(--space-3)' },
  });

  card.appendChild(el('div', {
    style: { fontWeight: '700', fontSize: '15px', marginBottom: '4px', overflowWrap: 'anywhere' },
  }, [titleText]));

  card.appendChild(el('div', {
    className: 'hay-field-totals',
    'data-testid': `reports-hay-field-totals-${field.locationId}`,
    style: { fontSize: '14px', fontWeight: '500', color: 'var(--text)', overflowWrap: 'anywhere' },
  }, [buildTotalsSummaryText(field, unitSystem)]));

  for (const cutting of field.cuttings) {
    card.appendChild(renderCuttingBlock(cutting, unitSystem));
  }

  return card;
}

export function renderHayHarvestedTab() {
  const root = el('div', {
    className: 'reports-hay-harvested',
    'data-testid': 'reports-hay-harvested',
  });

  const draw = () => {
    clear(root);
    const operation = getOperation();
    const tz = farmZone(operation).tz;
    const today = farmToday(tz);
    const unitSystem = getUnitSystem();
    const farmSettingsRows = getAll('farmSettings') || [];
    const farmSettings = farmSettingsRows[0] ?? null;

    const currentSeason = withZone(tz, () => hayHarvestedSeason(today, farmSettings));
    const onDate = activeSeasonOn || today;

    const result = withZone(tz, () => computeHayHarvestedByField({
      harvestEvents: getAll('harvestEvents') || [],
      harvestEventFields: getAll('harvestEventFields') || [],
      batches: getAll('batches') || [],
      feedTypes: getAll('feedTypes') || [],
      locations: getAll('locations') || [],
      farmSettings,
      today,
      on: onDate,
    }));

    const isCurrentSeason = result.season.start === currentSeason.start
      && result.season.end === currentSeason.end;

    // Header
    root.appendChild(el('h3', {
      style: { margin: '0 0 var(--space-1) 0', fontSize: '18px' },
    }, [t('reports.tabHayHarvested')]));

    const seasonLineText = t('reports.haySeasonLine', {
      start: result.season.start,
      end: result.season.end,
    }) + (result.season.inProgress ? t('reports.hayInProgress') : '');

    root.appendChild(el('div', {
      'data-testid': 'reports-hay-season-line',
      style: { fontSize: '13px', color: 'var(--text2)', marginBottom: 'var(--space-3)' },
    }, [seasonLineText]));

    // Season stepper
    const stepper = el('div', {
      className: 'hay-season-stepper',
      style: {
        display: 'flex',
        flexWrap: 'wrap',
        gap: 'var(--space-2)',
        marginBottom: 'var(--space-4)',
      },
    });

    stepper.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      'data-testid': 'reports-hay-prev',
      onClick: () => {
        const prev = withZone(tz, () => stepHayHarvestedSeason(result.season, -1, farmSettings));
        activeSeasonOn = prev.start;
        draw();
      },
    }, [t('reports.hayPrevSeason')]));

    const nextBtn = el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      'data-testid': 'reports-hay-next',
      disabled: isCurrentSeason,
      onClick: () => {
        if (isCurrentSeason) return;
        const next = withZone(tz, () => stepHayHarvestedSeason(result.season, 1, farmSettings));
        activeSeasonOn = next.start === currentSeason.start && next.end === currentSeason.end
          ? null
          : next.start;
        draw();
      },
    }, [t('reports.hayNextSeason')]);
    stepper.appendChild(nextBtn);
    root.appendChild(stepper);
    if (isCurrentSeason) {
      nextBtn.setAttribute('aria-describedby', 'reports-hay-latest-season');
      root.appendChild(el('div', {
        id: 'reports-hay-latest-season',
        'data-testid': 'reports-hay-latest-season',
        style: { fontSize: '13px', color: 'var(--text2)', margin: 'calc(-1 * var(--space-3)) 0 var(--space-3)' },
      }, [t('reports.hayLatestSeason')]));
    }

    const model = hayHarvestedCsvModel(result, unitSystem);
    root.appendChild(csvExportButton({
      filename: csvFilename({
        farmName: readReportFarm().farmName,
        reportKey: 'hayHarvested',
        start: result.season.start,
        end: result.season.end,
      }),
      columns: model.columns,
      rows: model.rows,
    }));

    const outside = result.outsideSeasonRows || 0;
    const undated = result.undatedRows || 0;
    if (outside > 0 || undated > 0) {
      const note = el('div', {
        'data-testid': 'reports-hay-unplaced-note',
        style: { color: 'var(--text2)', margin: '0 0 var(--space-3)', fontSize: '14px' },
      });
      if (outside > 0) {
        note.appendChild(el('div', {}, [
          outside === 1 ? t('reports.hayOutsideSeasonOne') : t('reports.hayOutsideSeasonMany', { count: outside }),
        ]));
      }
      if (undated > 0) {
        note.appendChild(el('div', {}, [
          undated === 1 ? t('reports.hayUndatedOne') : t('reports.hayUndatedMany', { count: undated }),
        ]));
      }
      root.appendChild(note);
    }

    if (!result.fields.length) {
      root.appendChild(el('div', {
        className: 'card',
        'data-testid': 'reports-hay-empty',
        style: { padding: 'var(--space-6)', textAlign: 'center', color: 'var(--text2)' },
      }, [t('reports.hayEmpty')]));
      return;
    }

    // Farm total card when more than one field is listed
    if (result.fields.length > 1) {
      const farmCard = el('div', {
        className: 'card hay-farm-total-card',
        'data-testid': 'reports-hay-farm-total',
        style: {
          padding: '14px 16px',
          marginBottom: 'var(--space-4)',
          borderLeft: '3px solid var(--green, #16a34a)',
        },
      });
      farmCard.appendChild(el('div', {
        style: { fontWeight: '700', fontSize: '15px', marginBottom: '4px' },
      }, [t('reports.hayFarmTotal')]));
      farmCard.appendChild(el('div', {
        'data-testid': 'reports-hay-farm-total-line',
        style: { fontSize: '14px', fontWeight: '500', overflowWrap: 'anywhere' },
      }, [buildTotalsSummaryText(result.farmTotal, unitSystem)]));
      root.appendChild(farmCard);
    }

    for (const field of result.fields) {
      root.appendChild(renderFieldCard(field, unitSystem));
    }
  };

  draw();
  return root;
}
