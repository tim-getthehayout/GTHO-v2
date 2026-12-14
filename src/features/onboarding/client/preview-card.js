/**
 * @file #437 PR D D1b-2 slice 4 — the Approve card for one preview from the chat stream (brief §3.6,
 * §14 ruling 5, §15 rulings 3 and 5, I9). The card is named by its preview id only; Approve posts
 * that id with an idempotency key made once per card. A settings card shows each column's before
 * and after value in the farm's units. Built with el() only (no innerHTML).
 */
import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { errorKey, approveErrorKey } from './messages.js';
import { getAll } from '../../../data/store.js';

/** Settings column → label key (Settings screen labels where they exist). */
export const COLUMN_LABEL_KEYS = Object.freeze({
  storage_location: 'onboarding.guided.draft.storedAt',
  default_au_weight_kg: 'settings.auWeight',
  default_residual_height_cm: 'settings.residualHeight',
  default_utilization_pct: 'settings.utilizationPct',
  recovery_required: 'settings.recoveryRequired',
  default_recovery_min_days: 'settings.recoveryMinDays',
  default_recovery_max_days: 'settings.recoveryMaxDays',
  n_price_per_kg: 'settings.nPrice',
  p_price_per_kg: 'settings.pPrice',
  k_price_per_kg: 'settings.kPrice',
  feed_day_goal: 'settings.feedDayGoal',
  forage_quality_scale_min: 'settings.forageQualityMin',
  forage_quality_scale_max: 'settings.forageQualityMax',
  bale_ring_residue_diameter_cm: 'settings.baleRingDiameter',
  season_start_month: 'onboarding.guided.column.seasonStartMonth',
  season_start_day: 'onboarding.guided.column.seasonStartDay',
  season_end_month: 'onboarding.guided.column.seasonEndMonth',
  season_end_day: 'onboarding.guided.column.seasonEndDay',
  include_archived_locations_in_metrics: 'onboarding.guided.column.includeArchived',
  dairy_mode: 'onboarding.guided.column.dairyMode',
  milk_kg_per_l: 'onboarding.guided.column.milkDensity',
  milk_totals_mode: 'onboarding.guided.column.milkTotalsMode',
});
const SPECIES_COLUMN = /^(preg_check_min_days_since_exposure|preg_check_min_days_post_calving|return_to_cycle_days)_(cattle|sheep|goat)$/;
const SPECIES_KEY = { preg_check_min_days_since_exposure: 'settings.pregCheckMinDaysSinceExposure', preg_check_min_days_post_calving: 'settings.pregCheckMinDaysPostCalving', return_to_cycle_days: 'settings.returnToCycleDays' };

/** Plain label for a settings column. */
export function columnLabel(column) {
  const species = SPECIES_COLUMN.exec(column);
  if (species) return `${t(`onboarding.guided.species.${species[2]}`)}: ${t(SPECIES_KEY[species[1]])}`;
  return COLUMN_LABEL_KEYS[column] ? t(COLUMN_LABEL_KEYS[column]) : column;
}

/** A shown value as text: blank for null, Yes/No for booleans. */
export function valueText(value, unit) {
  if (value === null || value === undefined || value === '') return t('onboarding.guided.blank');
  if (value === true) return t('onboarding.guided.yes');
  if (value === false) return t('onboarding.guided.no');
  return unit && unit !== '%' ? `${value} ${unit}` : unit === '%' ? `${value}%` : String(value);
}

export const sectionOfLabel = (label) => (/^farm_settings:([a-z_]+)$/.exec(label ?? '') ?? [])[1] ?? null;

function settingsRows(settings) {
  // Guided setup chat polish item 6 (Tim t2198u, t2199u): one summary card type for every settings
  // section. A changed field shows "prior → requested", where prior is the current saved DB value
  // (the server builds `before` from the stored row on every preview, revisions included). An
  // unchanged field shows only its value. A card with zero diffs says "No changes".
  const rows = el('div', { className: 'guided-preview-columns', 'data-testid': 'guided-preview-settings' }, (settings.columns ?? []).map((c) => el('div', {
    className: `guided-preview-column${c.changed ? ' changed' : ''}`, 'data-testid': 'guided-preview-column', dataset: { column: c.column, changed: c.changed ? 'true' : 'false' },
  }, c.changed ? [
    el('span', { className: 'guided-preview-column-label' }, [columnLabel(c.column)]),
    el('span', { className: 'guided-preview-before', 'data-testid': 'guided-preview-before' }, [valueText(c.before, c.unit)]),
    el('span', { className: 'guided-preview-arrow' }, [' → ']),
    el('span', { className: 'guided-preview-after', 'data-testid': 'guided-preview-after' }, [valueText(c.after, c.unit)]),
  ] : [
    el('span', { className: 'guided-preview-column-label' }, [columnLabel(c.column)]),
    el('span', { className: 'guided-preview-value', 'data-testid': 'guided-preview-value' }, [valueText(c.after ?? c.before, c.unit)]),
  ])));
  if (settings.no_changes === true) {
    return el('div', {}, [el('div', { className: 'guided-preview-no-changes form-hint', 'data-testid': 'guided-preview-no-changes' }, [t('onboarding.guided.preview.noChanges')]), rows]);
  }
  return rows;
}

const COUNT_KEYS = ['rows', 'duplicates', 'skipped', 'warnings', 'errors'];
/**
 * Feed-locations brief 7.2 point 4: plain labels for the two placement tables. A row shows the batch,
 * where it is stored and how much, in that order. Names come from the server, else this device,
 * else a plain word; a raw id never shows.
 */
const PLACEMENT_COLUMNS = Object.freeze({
  batch_location_balances: [['batch_id', 'batch'], ['location_id', 'storedAt'], ['quantity', 'quantityThere']],
  batch_moves: [['batch_id', 'batch'], ['to_location_id', 'placedAt'], ['quantity', 'quantity'], ['moved_at', 'date']],
});
const NAME_ENTITY = Object.freeze({ batch_id: 'batches', location_id: 'locations', to_location_id: 'locations' });

const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const plain = (v) => (typeof v === 'string' && v.trim() !== '' && !UUID_TEXT.test(v.trim()) ? v : null);

/** Name for the card: the server's name on the row, else the device's, else a plain word. Never an id. */
function nameOf(r, column, value) {
  const unknown = t('onboarding.guided.preview.placement.' + (column === 'batch_id' ? 'unknownBatch' : 'unknownPlace'));
  if (value === null || value === undefined || value === '') return t('onboarding.guided.blank');
  const fromServer = plain(r.names?.[column === 'batch_id' ? 'batch' : 'location']);
  if (fromServer) return fromServer;
  try {
    const fromDevice = plain(getAll(NAME_ENTITY[column]).find((x) => x.id === value)?.name);
    if (fromDevice) return fromDevice;
  } catch { /* the device store is not loaded: use the plain word */ }
  return unknown;
}

function placementText(r, table) {
  const values = r.after ?? r.values ?? {};
  const parts = PLACEMENT_COLUMNS[table].map(([column, key]) => {
    const shown = NAME_ENTITY[column] ? nameOf(r, column, values[column]) : valueText(values[column]);
    return t('onboarding.guided.preview.placement.' + key) + ': ' + shown;
  });
  return t('onboarding.guided.preview.row', { row: String(r.row ?? '') }) + ' ' + parts.join(', ');
}

function rowText(r, table) {
  if (PLACEMENT_COLUMNS[table]) return placementText(r, table);
  const values = r.after ?? r.values ?? {};
  const parts = Object.entries(values).filter(([k]) => !['id', 'operation_id', 'farm_id', 'created_at', 'updated_at'].includes(k))
    .map(([k, v]) => `${k}: ${v === null || v === undefined ? t('onboarding.guided.blank') : String(v)}`);
  return `${t('onboarding.guided.preview.row', { row: String(r.row ?? '') })} ${parts.join(', ')}`;
}

/**
 * @param {object} preview the stream's preview event
 * @param {{operationId: string, api: object, newKey?: () => string, onSaved?: (reply: object) => void}} deps
 */
export function renderPreviewCard(preview, { operationId, api, newKey = () => globalThis.crypto.randomUUID(), onSaved, onSkipped }) {
  const key = newKey();
  const section = sectionOfLabel(preview.label);
  const status = el('div', { className: 'guided-preview-status', 'data-testid': 'guided-preview-status', role: 'status' });
  const body = el('div', { className: 'guided-preview-body' });
  let page = preview.page ?? 1;
  const total = preview.total_pages ?? 1;

  function renderRows(rows, errors) {
    clear(body);
    if (preview.settings) { body.appendChild(settingsRows(preview.settings)); return; }
    const counts = preview.counts ?? {};
    const countText = COUNT_KEYS.filter((k) => Number.isFinite(counts[k])).map((k) => t(`onboarding.guided.preview.count.${k}`, { count: String(counts[k]) }));
    if (!countText.length && Number.isFinite(preview.row_count)) countText.push(t('onboarding.guided.preview.count.rows', { count: String(preview.row_count) }));
    if (countText.length) body.appendChild(el('div', { className: 'form-hint', 'data-testid': 'guided-preview-counts' }, [countText.join(' · ')]));
    body.appendChild(el('ul', { className: 'guided-preview-rows', 'data-testid': 'guided-preview-rows' }, (rows ?? []).map((r) => el('li', {}, [rowText(r, preview.table)]))));
    if (errors?.length) {
      body.appendChild(el('ul', { className: 'guided-preview-errors auth-error', 'data-testid': 'guided-preview-errors' }, errors.map((e) => el('li', {}, [
        `${t('onboarding.guided.preview.row', { row: String(e.row ?? '') })} ${String(e.message ?? '')}`,
      ]))));
    }
    if (total > 1) {
      body.appendChild(el('div', { className: 'btn-row' }, [
        el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-preview-prev', disabled: page <= 1, onClick: () => turnPage(page - 1) }, [t('onboarding.guided.preview.previous')]),
        el('span', { className: 'form-hint' }, [t('onboarding.guided.preview.page', { page: String(page), total: String(total) })]),
        el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-preview-next', disabled: page >= total, onClick: () => turnPage(page + 1) }, [t('onboarding.guided.preview.next')]),
      ]));
    }
  }

  async function turnPage(next) {
    try {
      const reply = await api.previewPage(operationId, preview.preview_id, next);
      if (reply?.error) { status.textContent = t(approveErrorKey(reply.error.code)); return; }
      page = reply.page ?? next;
      renderRows(reply.rows, reply.errors ?? preview.errors);
    } catch (err) {
      status.textContent = t(errorKey(err?.code));
    }
  }

  const approveRow = el('div', { className: 'btn-row' });
  const approve = el('button', { type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'guided-approve' }, [t('onboarding.guided.approve')]);
  approveRow.appendChild(approve);
  approve.addEventListener('click', async () => {
    if (approve.disabled || skipButton?.disabled || card.dataset.state === 'replaced') return;
    approve.disabled = true;
    if (skipButton) skipButton.disabled = true;
    status.textContent = t('onboarding.guided.saving');
    let reply;
    try {
      reply = await api.approve(operationId, preview.preview_id, key);
    } catch (err) {
      approve.disabled = false;
      if (skipButton) skipButton.disabled = false;
      status.textContent = t(errorKey(err?.code));
      return;
    }
    if (reply?.result?.status === 'committed') {
      card.dataset.state = 'saved';
      // Design slice 3 answer 5 / F2: saved stays true; a missed marker (state_recorded:false) is never shown as a failed save.
      status.textContent = reply.settings_section
        ? t(reply.settings_section.state_recorded === false ? 'onboarding.guided.savedMarkerMissed' : 'onboarding.guided.settingsSaved')
        : t('onboarding.guided.saved');
      approve.remove();
      skipButton?.remove();
      onSaved?.(reply, preview.label ?? null);
      return;
    }
    approve.disabled = false;
    if (skipButton) skipButton.disabled = false;
    // Slice 5: never the envelope's message (written for assistants; it may name the confirm token).
    status.textContent = t(approveErrorKey(reply?.error?.code));
  });

  // Item 6 (Tim t2198u): a settings card carries a secondary "Skip section" button. The farmer
  // presses it; it marks the section skipped through the owner-only settings_section action and
  // then starts the after-Approve turn, like Approve.
  let skipButton = null;
  if (section && typeof api.settingsSection === 'function') {
    skipButton = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-skip-section' }, [t('onboarding.guided.preview.skipSection')]);
    skipButton.addEventListener('click', async () => {
      if (skipButton.disabled || card.dataset.state !== 'open') return;
      skipButton.disabled = true;
      approve.disabled = true;
      let reply;
      try {
        reply = await api.settingsSection(operationId, section, 'skipped');
      } catch (err) {
        skipButton.disabled = false;
        approve.disabled = false;
        status.textContent = t(errorKey(err?.code));
        return;
      }
      card.dataset.state = 'skipped';
      approveRow.hidden = true;
      status.textContent = t(`onboarding.guided.section.${section}`) + ': ' + t('onboarding.guided.state.skipped');
      onSkipped?.(reply ?? {}, preview.label ?? null);
    });
    approveRow.appendChild(skipButton);
  }

  const title = section
    ? t('onboarding.guided.preview.settingsTitle', { section: t(`onboarding.guided.section.${section}`) })
    : String(preview.label ?? t('onboarding.guided.preview.title'));
  const card = el('div', { className: 'card guided-preview', 'data-testid': 'guided-preview', dataset: { state: 'open', ...(section ? { section } : {}) } }, [
    el('div', { className: 'guided-preview-title', style: { fontWeight: '600' } }, [title]),
    preview.source_document ? el('div', { className: 'form-hint' }, [t('onboarding.guided.preview.source', { source: String(preview.source_document) })]) : null,
    body,
    approveRow,
    status,
  ]);
  if (preview.label) card.dataset.label = String(preview.label);
  // Guided setup chat polish (brief 2026-12-10, item 4b): a newer card with the same label
  // supersedes this one. Only an open card is marked; a saved card stays saved.
  card.markReplaced = () => {
    if (card.dataset.state !== 'open') return;
    card.dataset.state = 'replaced';
    approve.disabled = true;
    approveRow.hidden = true;
    card.insertBefore(el('div', { className: 'guided-preview-replaced form-hint', 'data-testid': 'guided-preview-replaced' }, [t('onboarding.guided.preview.replaced')]), approveRow);
  };
  renderRows(preview.rows, preview.errors);
  return card;
}
