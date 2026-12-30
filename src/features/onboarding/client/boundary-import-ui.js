/**
 * @file Guided-setup in-chat field boundary import (brief
 * session_briefs/ONBOARDING_BOUNDARY_IMPORT_SCOPE_2026-12-29.md §2, §3, §6, §7, §8).
 * Reads GeoJSON, KML and KMZ files on the device with the shared Map parser and
 * row model, shows an in-chat review card, and saves only when the farmer
 * presses Import selected. Nothing is uploaded and nothing goes to the AI.
 * Built with el() only (no innerHTML); every string through t().
 */
import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { getAll, getById } from '../../../data/store.js';
import { pullEntitiesStrict } from '../../../data/pull-remote.js';
import { parseBoundaryFile, KMZ_TOO_LARGE_MESSAGE } from '../../../utils/geo-import.js';
import { polygonAreaHectares } from '../../../utils/geo.js';
import { formatMeasure } from '../../../utils/units.js';
import {
  buildImportRows, choiceOptions, setRowChoice, applyImportRows,
} from '../../map/boundary-import-rows.js';

export const MAX_BOUNDARY_BYTES = 10 * 1024 * 1024;
export const MAX_KMZ_INFLATED_BYTES = 50 * 1024 * 1024;
export const MAX_BOUNDARY_FIELDS = 400;

const BOUNDARY_EXT_RE = /\.(?:geojson|json|kml|kmz)$/i;

/** True when the file name has a boundary-file extension (.geojson, .json, .kml, .kmz). */
export function isBoundaryFileName(name) {
  return BOUNDARY_EXT_RE.test(String(name || '').trim());
}

/** Map a parser error to an i18n key under onboarding.guided.boundary.error.*. */
function boundaryErrorKey(err) {
  if (err?.code === 'kmz-too-large' || err?.message === KMZ_TOO_LARGE_MESSAGE) {
    return 'onboarding.guided.boundary.error.kmzTooLarge';
  }
  const msg = String(err?.message || '');
  if (msg.includes('File is not GeoJSON or KML')) return 'onboarding.guided.boundary.error.notBoundary';
  if (msg.includes('This KML file could not be read')) return 'onboarding.guided.boundary.error.kmlUnreadable';
  if (msg.includes('No KML found inside this KMZ')) return 'onboarding.guided.boundary.error.kmzNoKml';
  if (msg.includes('unsupported compression method')) return 'onboarding.guided.boundary.error.kmzUnsupported';
  return 'onboarding.guided.boundary.error.unreadable';
}

/** Compute the effective state of one row given the current locations list. */
export function rowState(row, locations) {
  if (row.action === 'skip') return 'skip';
  if (row.action === 'create') return 'create';
  const loc = (locations || []).find((l) => l.id === row.matchId);
  return loc?.geojson ? 'replace' : 'attach';
}

/** Count rows by effective state and find duplicate target paddocks (display note only). */
export function summarizeBoundaryRows(rows, locations) {
  const byId = new Map((locations || []).map((l) => [l.id, l]));
  const targets = new Map();
  let attach = 0;
  let replace = 0;
  let create = 0;
  let skip = 0;
  for (const row of rows) {
    if (row.action === 'skip') { skip += 1; continue; }
    if (row.action === 'create') { create += 1; continue; }
    const loc = row.matchId ? byId.get(row.matchId) : null;
    if (loc?.geojson) replace += 1;
    else attach += 1;
    if (row.matchId) {
      const prev = targets.get(row.matchId) || { id: row.matchId, name: loc?.name || row.matchName || row.name, count: 0 };
      prev.count += 1;
      targets.set(row.matchId, prev);
    }
  }
  const duplicates = [...targets.values()].filter((entry) => entry.count >= 2);
  return { total: rows.length, attach, replace, create, skip, duplicates };
}

/** Format the worded summary line, e.g. "8 fields: 3 attach to existing paddocks, 1 replaces an existing outline, 4 new." */
export function formatBoundarySummary(counts) {
  const parts = [];
  if (counts.attach > 0) {
    parts.push(t(counts.attach === 1
      ? 'onboarding.guided.boundary.summary.attachOne'
      : 'onboarding.guided.boundary.summary.attachMany', { count: String(counts.attach) }));
  }
  if (counts.replace > 0) {
    parts.push(t(counts.replace === 1
      ? 'onboarding.guided.boundary.summary.replaceOne'
      : 'onboarding.guided.boundary.summary.replaceMany', { count: String(counts.replace) }));
  }
  if (counts.create > 0) {
    parts.push(t('onboarding.guided.boundary.summary.create', { count: String(counts.create) }));
  }
  if (counts.skip > 0) {
    parts.push(t('onboarding.guided.boundary.summary.skip', { count: String(counts.skip) }));
  }
  const head = t(counts.total === 1
    ? 'onboarding.guided.boundary.summary.headOne'
    : 'onboarding.guided.boundary.summary.headMany', { count: String(counts.total) });
  return parts.length ? `${head}: ${parts.join(', ')}.` : `${head}.`;
}

function stateBadgeText(state) {
  return t(`onboarding.guided.boundary.state.${state}`);
}

/**
 * Render the in-chat boundary review card.
 * Status cues always use words and symbols, never colour alone.
 */
export function renderBoundaryReviewCard({ fileName, rows, locations, offlineNote = false, onImport, onCancel }) {
  const card = el('div', {
    className: 'card guided-preview guided-boundary-card',
    'data-testid': 'guided-boundary-card',
    dataset: { state: 'open' },
  });
  card.appendChild(el('div', { className: 'guided-preview-title', style: { fontWeight: '600', marginBottom: '4px' } }, [
    t('onboarding.guided.boundary.title'),
  ]));
  const subtitleKey = rows.length === 1
    ? 'onboarding.guided.boundary.subtitleOne'
    : 'onboarding.guided.boundary.subtitleMany';
  card.appendChild(el('div', { className: 'form-hint', 'data-testid': 'guided-boundary-subtitle', style: { marginBottom: '6px' } }, [
    t(subtitleKey, { file: fileName || t('onboarding.guided.boundary.fileFallback'), count: String(rows.length) }),
  ]));

  if (offlineNote) {
    card.appendChild(el('div', {
      className: 'form-hint guided-boundary-offline',
      'data-testid': 'guided-boundary-offline-note',
      role: 'status',
      style: { marginBottom: '6px' },
    }, [t('onboarding.guided.boundary.offlineNote')]));
  }

  const summaryEl = el('div', {
    'data-testid': 'guided-boundary-summary',
    role: 'status',
    style: { fontSize: '12px', color: 'var(--text2)', marginBottom: '8px' },
  });
  card.appendChild(summaryEl);

  const dupEl = el('div', { 'data-testid': 'guided-boundary-duplicates' });
  card.appendChild(dupEl);

  const list = el('div', { 'data-testid': 'guided-boundary-rows' });
  card.appendChild(list);

  const selects = [];
  const badges = [];

  function syncSummary() {
    const counts = summarizeBoundaryRows(rows, locations);
    summaryEl.textContent = formatBoundarySummary(counts);
    clear(dupEl);
    for (const d of counts.duplicates) {
      const key = d.count === 2
        ? 'onboarding.guided.boundary.duplicateTwo'
        : 'onboarding.guided.boundary.duplicateMany';
      dupEl.appendChild(el('div', {
        className: 'form-hint',
        'data-testid': 'guided-boundary-duplicate-note',
        role: 'status',
        style: { marginBottom: '6px' },
      }, [t(key, { name: d.name, count: String(d.count) })]));
    }
    rows.forEach((row, i) => {
      const st = rowState(row, locations);
      badges[i].textContent = stateBadgeText(st);
      badges[i].dataset.rowState = st;
    });
  }

  rows.forEach((row) => {
    const ha = polygonAreaHectares(row.geojson);
    const areaText = formatMeasure(ha, 'area', { decimals: 1 });
    const detailText = row.matchName
      ? t('onboarding.guided.boundary.detailMatched', { area: areaText, match: row.matchName })
      : t('onboarding.guided.boundary.detailUnmatched', { area: areaText });

    const st = rowState(row, locations);
    const badge = el('span', {
      'data-testid': 'guided-boundary-row-state',
      dataset: { rowState: st },
      style: {
        fontSize: '11px', fontWeight: '600', padding: '1px 6px', borderRadius: '6px',
        border: '0.5px solid var(--border)', background: 'var(--bg)', color: 'var(--text2)', whiteSpace: 'nowrap',
      },
    }, [stateBadgeText(st)]);
    badges.push(badge);

    const header = el('div', {
      style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' },
    }, [
      el('div', { style: { fontWeight: '600', fontSize: '13px' } }, [row.name]),
      badge,
    ]);

    const select = el('select', {
      className: 'auth-select',
      'data-testid': 'guided-boundary-select',
      'aria-label': t('onboarding.guided.boundary.choiceAria', { name: row.name }),
    }, choiceOptions(row, locations).map((o) =>
      el('option', { value: o.value, selected: o.selected }, [o.label]),
    ));
    select.addEventListener('change', () => {
      setRowChoice(row, select.value);
      syncSummary();
    });
    selects.push(select);

    const item = el('div', {
      'data-testid': 'guided-boundary-row',
      style: {
        padding: '8px 10px', border: '0.5px solid var(--border)', borderRadius: '8px',
        marginBottom: '6px', background: 'var(--bg2)',
      },
    }, [
      header,
      el('div', {
        'data-testid': 'guided-boundary-row-detail',
        style: { fontSize: '11px', color: 'var(--text2)', marginBottom: '6px' },
      }, [detailText]),
      select,
    ]);
    list.appendChild(item);
  });

  syncSummary();

  const statusEl = el('div', {
    className: 'form-hint',
    'data-testid': 'guided-boundary-status',
    role: 'status',
    style: { marginTop: '6px' },
  });
  card.appendChild(statusEl);

  const cancelBtn = el('button', {
    type: 'button',
    className: 'btn btn-outline btn-sm',
    'data-testid': 'guided-boundary-cancel',
  }, [t('onboarding.guided.boundary.cancel')]);
  const importBtn = el('button', {
    type: 'button',
    className: 'btn btn-green btn-sm',
    'data-testid': 'guided-boundary-import',
  }, [t('onboarding.guided.boundary.importSelected')]);

  cancelBtn.addEventListener('click', () => {
    if (card.dataset.state !== 'open') return;
    card.dataset.state = 'cancelled';
    card.remove();
    onCancel?.();
  });

  importBtn.addEventListener('click', async () => {
    if (card.dataset.state !== 'open') return;
    importBtn.disabled = true;
    cancelBtn.disabled = true;
    for (const s of selects) s.disabled = true;
    try {
      const resultText = await onImport?.(rows);
      card.dataset.state = 'imported';
      statusEl.textContent = resultText || '';
    } catch (err) {
      importBtn.disabled = false;
      cancelBtn.disabled = false;
      for (const s of selects) s.disabled = false;
      statusEl.className = 'auth-error';
      statusEl.textContent = err?.message || t('onboarding.guided.boundary.error.saveFailed');
    }
  });

  card.appendChild(el('div', { className: 'btn-row', style: { marginTop: '8px' } }, [cancelBtn, importBtn]));
  return card;
}

/**
 * Handle a boundary file chosen through guided setup's Add file button.
 * Reads on device, enforces setup-only caps (10 MB file, 50 MB inflated KMZ,
 * 400 fields), refreshes locations before matching, renders the in-chat review
 * card, and saves through the shared Map apply function on Import selected.
 */
export async function handleBoundaryFile(file, {
  messages,
  afterCard,
  refreshLocations = () => pullEntitiesStrict(['locations']),
  getLocations = () => getAll('locations'),
  getLocationById = (id) => getById('locations', id),
  parseFile = parseBoundaryFile,
  applyRows = applyImportRows,
} = {}) {
  const say = (key, vars) => messages.appendChild(
    el('div', { className: 'guided-note form-hint', 'data-testid': 'guided-note', role: 'status' }, [t(key, vars)]),
  );

  if (file.size > MAX_BOUNDARY_BYTES) {
    say('onboarding.guided.boundary.error.tooLarge');
    return false;
  }

  let features;
  try {
    features = await parseFile(file, { maxInflatedBytes: MAX_KMZ_INFLATED_BYTES });
  } catch (err) {
    say(boundaryErrorKey(err));
    return false;
  }

  if (!features.length) {
    say('onboarding.guided.boundary.error.noPolygons');
    return false;
  }

  if (features.length > MAX_BOUNDARY_FIELDS) {
    say('onboarding.guided.boundary.error.tooManyFields', {
      count: String(features.length),
      max: String(MAX_BOUNDARY_FIELDS),
    });
    return false;
  }

  let offlineNote = false;
  try {
    await refreshLocations();
  } catch {
    offlineNote = true;
  }

  const locations = getLocations();
  const rows = buildImportRows(features, locations);

  const card = renderBoundaryReviewCard({
    fileName: file.name,
    rows,
    locations,
    offlineNote,
    onCancel: () => say('onboarding.guided.boundary.cancelled'),
    onImport: (currentRows) => {
      const missingNames = [];
      const toApply = currentRows.map((row) => {
        if (row.action === 'skip' || row.action === 'create') return row;
        if (row.matchId && !getLocationById(row.matchId)) {
          missingNames.push(row.name);
          return { ...row, action: 'skip' };
        }
        return row;
      });
      const { created, attached } = applyRows(toApply);
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('gtho-boundaries-imported'));
      }
      let msg = t('onboarding.guided.boundary.result', {
        attached: String(attached),
        created: String(created),
      });
      if (missingNames.length) {
        msg += ' ' + t('onboarding.guided.boundary.missingSkipped', {
          count: String(missingNames.length),
          names: missingNames.join(', '),
        });
      }
      if (created + attached > 0) {
        afterCard?.(t('onboarding.guided.boundary.afterApproveLabel'), 'approved');
      }
      return msg;
    },
  });
  messages.appendChild(card);
  return true;
}
