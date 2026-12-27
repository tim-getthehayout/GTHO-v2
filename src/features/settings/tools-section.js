/** @file Settings > Tools section — operation-wide utilities.
 *
 * OI-0132 Class B ships the first tool: backfill calving records from lineage.
 * Future tools (imports, diagnostics, repair routines) can add their own row to
 * this card without creating parallel sections elsewhere in Settings.
 */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { backfillCalvingRecords } from '../animals/backfill-calving-records.js';
import { isCurrentUserDev } from '../../data/store.js';
import { navigate } from '../../ui/router.js';
import { CALCULATIONS_ROUTE } from './calculations.js';
import { openRefreshPastWeightsSheet } from './refresh-past-weights.js';
import { isUnweanedAdgReleased, isWeightRefreshRunsReleased } from '../../data/schema-release.js';
import { openUnweanedAdgSheet } from '../animals/unweaned-adg-sheet.js';

export function renderToolsSection(operationId) {
  const children = [
    el('h3', { className: 'settings-section-title' }, [t('tools.title')]),
    renderBackfillCalvingRow(operationId),
    renderUnweanedAdgRow(operationId),
    renderRefreshPastWeightsRow(operationId),
    // OI-0297 P1: every farm member sees the calculations (methods only, no farm data); not dev-gated.
    renderCalculationsLink(),
  ].filter(Boolean);
  // OI-0146 Doorway A: Dev tools link — only visible to members with
  // `is_dev = true`. Sits at the bottom of the Tools card so it doesn't push
  // higher-traffic actions (backfill calving) down the screen.
  if (isCurrentUserDev(operationId)) {
    children.push(renderDevToolsLink());
  }
  return el('div', { className: 'card settings-card', 'data-testid': 'settings-tools-section' }, children);
}

function renderCalculationsLink() {
  return el('div', {
    className: 'tools-row',
    style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', marginTop: 'var(--space-3)' },
    'data-testid': 'tools-calculations-row',
  }, [
    el('div', { style: { fontWeight: '600' } }, [t('tools.calculations.title')]),
    el('div', { className: 'form-hint' }, [t('tools.calculations.description')]),
    el('button', {
      className: 'btn btn-outline',
      'data-testid': 'settings-calculations-link',
      onClick: () => navigate(CALCULATIONS_ROUTE),
    }, [t('tools.calculations.open')]),
  ]);
}

function renderDevToolsLink() {
  const btn = el('button', {
    className: 'btn btn-outline',
    'data-testid': 'settings-dev-tools-link',
    onClick: () => navigate('#/dev'),
  }, [t('settings.devToolsButtonLabel')]);
  return el('div', {
    className: 'tools-row',
    style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', marginTop: 'var(--space-3)' },
  }, [
    el('div', { style: { fontWeight: '600' } }, [t('settings.devToolsButtonLabel')]),
    el('div', { className: 'form-hint' }, [t('settings.devToolsHelperText')]),
    btn,
  ]);
}

function renderUnweanedAdgRow(operationId) {
  if (!isUnweanedAdgReleased()) return null;
  const confirm = el('div', { 'data-testid': 'adg-confirm', role: 'status' });
  return el('div', {
    className: 'tools-row',
    style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', marginTop: 'var(--space-3)' },
    'data-testid': 'tools-unweaned-adg-row',
  }, [
    el('div', { style: { fontWeight: '600' } }, [t('adg.toolsTitle')]),
    el('div', { className: 'form-hint' }, [t('adg.toolsDescription')]),
    el('button', {
      type: 'button',
      className: 'btn btn-outline adg-hit',
      'data-testid': 'tools-unweaned-adg-open',
      onClick: () => openUnweanedAdgSheet({ operationId, confirmEl: confirm }),
    }, [t('adg.open')]),
    confirm,
  ]);
}

function renderRefreshPastWeightsRow(operationId) {
  if (isWeightRefreshRunsReleased()) return null;
  return el('div', {
    className: 'tools-row',
    style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', marginTop: 'var(--space-3)' },
    'data-testid': 'tools-refresh-past-weights-row',
  }, [
    el('div', { style: { fontWeight: '600' } }, [t('tools.refreshPastWeights.title')]),
    el('div', { className: 'form-hint' }, [t('tools.refreshPastWeights.description')]),
    el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'tools-refresh-past-weights-open',
      onClick: () => openRefreshPastWeightsSheet(operationId),
    }, [t('tools.refreshPastWeights.open')]),
  ]);
}

function renderBackfillCalvingRow(operationId) {
  const summaryPanel = el('div', { 'data-testid': 'tools-backfill-calving-summary' });
  const runBtn = el('button', {
    className: 'btn btn-outline',
    'data-testid': 'tools-backfill-calving-run',
  }, [t('tools.backfillCalving.run')]);

  async function onRun() {
    runBtn.disabled = true;
    runBtn.textContent = t('tools.backfillCalving.running');
    clear(summaryPanel);
    try {
      const result = await backfillCalvingRecords(operationId);
      renderSummary(summaryPanel, result);
    } finally {
      runBtn.disabled = false;
      runBtn.textContent = t('tools.backfillCalving.runAgain');
    }
  }
  runBtn.addEventListener('click', onRun);

  return el('div', {
    className: 'tools-row',
    style: { display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' },
  }, [
    el('div', { style: { fontWeight: '600' } }, [t('tools.backfillCalving.title')]),
    el('div', { className: 'form-hint' }, [t('tools.backfillCalving.description')]),
    runBtn,
    summaryPanel,
  ]);
}

function renderSummary(container, result) {
  const { created, skippedNoBirthDate, skippedDamMissing, skippedAlreadyExists, skippedError } = result;
  const total = created + skippedNoBirthDate + skippedDamMissing + skippedAlreadyExists + skippedError;
  if (total === 0) {
    container.appendChild(el('div', {
      className: 'form-hint',
      'data-testid': 'tools-backfill-calving-empty',
    }, [t('tools.backfillCalving.summary.empty')]));
    return;
  }
  const rows = [
    el('div', { 'data-testid': 'tools-backfill-calving-summary-created' }, [
      t('tools.backfillCalving.summary.created', { N: created }),
    ]),
    el('div', { 'data-testid': 'tools-backfill-calving-summary-noBirthDate' }, [
      t('tools.backfillCalving.summary.skippedNoBirthDate', { N: skippedNoBirthDate }),
    ]),
    el('div', { 'data-testid': 'tools-backfill-calving-summary-damMissing' }, [
      t('tools.backfillCalving.summary.skippedDamMissing', { N: skippedDamMissing }),
    ]),
    el('div', { 'data-testid': 'tools-backfill-calving-summary-alreadyExists' }, [
      t('tools.backfillCalving.summary.skippedAlreadyExists', { N: skippedAlreadyExists }),
    ]),
  ];
  if (skippedError > 0) {
    rows.push(el('div', {
      'data-testid': 'tools-backfill-calving-summary-error',
      style: { color: 'var(--red, #d33)' },
    }, [t('tools.backfillCalving.summary.skippedError', { N: skippedError })]));
  }
  container.appendChild(el('div', {
    style: { marginTop: 'var(--space-2)', display: 'flex', flexDirection: 'column', gap: '4px' },
  }, rows));
}
