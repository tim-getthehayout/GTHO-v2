/**
 * @file Reports → Farm nutrient balance. Own date inputs for this visit only.
 * Does not write the Locations remembered window.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { formatShortDate } from '../../utils/date-format.js';
import { defaultMetricWindow } from '../events/rotation-calendar/location-metrics.js';
import { computeImportedFertilityMap } from '../../calcs/imported-fertility.js';
import { computeFarmNutrientBalance, stampStillInStorage } from '../../calcs/farm-nutrient-balance.js';
import { importedTotalComponentLines } from '../map/imported-format.js';
import { homeDmiCtxFromStore } from '../dashboard/home-dmi.js';
import { navigate } from '../../ui/router.js';
import { openBatchDetails } from '../feed/batch-detail.js';
import {
  farmBalanceDisplay, confinementLine, sourceUnknownIntro, storageTotalsLine,
} from './farm-nutrient-format.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The tab's own pick. Null means the current farm year. Not device storage. */
let remembered = null;

export function resetFarmNutrientWindow() {
  remembered = null;
}

function farmWindow(today, farmSettings) {
  if (remembered && ISO.test(remembered.start) && ISO.test(remembered.end)) return remembered;
  return defaultMetricWindow(today, farmSettings);
}

function line(testId, text) {
  return el('div', { className: 'ft-row-detail', 'data-testid': testId }, [text]);
}

export function renderFarmNutrientBalanceTab() {
  const root = el('div', { 'data-testid': 'reports-farm' });
  const paint = () => {
    clear(root);
    const today = getLocalTodayStr();
    const farmSettings = getAll('farmSettings')[0] || null;
    const window = farmWindow(today, farmSettings);
    const unitSystem = getUnitSystem();
    const ctx = homeDmiCtxFromStore();
    const locations = getAll('locations');
    const balance = computeFarmNutrientBalance({
      ...ctx, locations, windowStart: window.start, windowEnd: window.end, today,
    });
    const map = computeImportedFertilityMap(locations, { ...ctx, locations, today }, {
      windowStart: window.start, windowEnd: window.end, today,
    });
    stampStillInStorage(map.byLocation, balance, ctx.harvestEventFields);
    const display = farmBalanceDisplay(balance, unitSystem);

    const bar = el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } });
    const startInput = el('input', { type: 'date', 'data-testid': 'reports-farm-start', value: window.start });
    const endInput = el('input', { type: 'date', 'data-testid': 'reports-farm-end', value: window.end });
    const applyPick = () => {
      if (!startInput.isConnected) return;
      const start = startInput.value;
      const end = endInput.value;
      if (!ISO.test(start) || !ISO.test(end)) return;
      if (remembered && remembered.start === start && remembered.end === end) return;
      if (!remembered && start === window.start && end === window.end) {
        remembered = { start, end };
        return;
      }
      remembered = { start, end };
      paint();
    };
    startInput.addEventListener('change', applyPick);
    endInput.addEventListener('change', applyPick);
    bar.appendChild(startInput);
    bar.appendChild(endInput);
    bar.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      'data-testid': 'reports-farm-reset',
      onClick: () => { remembered = null; paint(); },
    }, [t('locations.farmYearDefault')]));
    root.appendChild(bar);
    root.appendChild(el('div', {
      className: 'ft-row-detail',
      'data-testid': 'reports-farm-period',
      dataset: { windowStart: window.start, windowEnd: window.end },
    }, [t('reports.periodLine', { start: formatShortDate(window.start), end: formatShortDate(window.end) })]));

    root.appendChild(line('reports-farm-heading', display.heading));
    root.appendChild(line('reports-farm-harvested', display.harvested));
    root.appendChild(line('reports-farm-storage-start', display.storage_start));
    root.appendChild(line('reports-farm-fed', display.fed));
    if (display.adjusted) root.appendChild(line('reports-farm-adjusted', display.adjusted));
    root.appendChild(line('reports-farm-storage-end', display.storage_end));
    root.appendChild(line('reports-farm-check', display.check));
    root.appendChild(line('reports-farm-received', display.received));
    root.appendChild(line('reports-farm-not-returned', display.not_returned));
    root.appendChild(line('reports-farm-storage-note', display.storage_note));
    if (display.empty_note) root.appendChild(line('reports-farm-empty', display.empty_note));

    root.appendChild(el('div', { className: 'species-header', style: { marginTop: 'var(--space-4)' } }, [t('reports.farmPaddocks')]));
    const paddocks = locations
      .filter((loc) => loc && !loc.archived)
      .map((loc) => ({ loc, row: map.byLocation.get(loc.id) }))
      .filter((item) => item.row?.eligible)
      .sort((a, b) => (a.loc.name || '').localeCompare(b.loc.name || '') || a.loc.id.localeCompare(b.loc.id));
    for (const { loc, row } of paddocks) {
      const block = el('div', { 'data-testid': `reports-farm-paddock-${loc.id}`, style: { marginBottom: 'var(--space-3)' } }, [
        el('div', { style: { fontWeight: '600' } }, [loc.name || '']),
      ]);
      for (const item of importedTotalComponentLines(row, unitSystem)) {
        block.appendChild(el('div', { className: 'ft-row-detail' }, [item.text]));
      }
      if (row.stillInStorageHay) {
        block.appendChild(el('div', {
          className: 'ft-row-detail',
          'data-testid': `reports-farm-storage-${loc.id}`,
        }, [storageTotalsLine({
          n: row.stillInStorageNKg, p: row.stillInStoragePKg, k: row.stillInStorageKKg,
        }, unitSystem)]));
      }
      root.appendChild(block);
    }

    if (balance.confinements.length) {
      root.appendChild(el('div', { className: 'species-header', style: { marginTop: 'var(--space-4)' } }, [t('reports.farmConfinements')]));
      for (const row of balance.confinements) {
        root.appendChild(el('div', {
          className: 'ft-row-detail',
          'data-testid': `reports-farm-confinement-${row.locationId}`,
        }, [confinementLine(row, unitSystem)]));
      }
    }

    if (balance.sourceUnknown.length) {
      const footer = el('div', { 'data-testid': 'reports-farm-source-unknown', style: { marginTop: 'var(--space-4)' } }, [
        el('div', {}, [sourceUnknownIntro(balance.sourceUnknown.length)]),
      ]);
      const operationId = getAll('operations')[0]?.id;
      for (const batch of balance.sourceUnknown) {
        footer.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-outline btn-xs',
          'data-testid': `reports-farm-source-${batch.batchId}`,
          onClick: () => {
            navigate('#/feed');
            openBatchDetails(batch.batchId, operationId);
          },
        }, [batch.name || '']));
      }
      root.appendChild(footer);
    }

    root.appendChild(line('reports-farm-not-counted', display.not_counted));
  };
  paint();
  return root;
}
