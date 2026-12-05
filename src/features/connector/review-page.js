/** @file #437 PR C2 (#561, brief §7.3) — the hidden reviewer route #/assistant-activity/review.
 * No menu entry. Takes ?farm=<operation id> (optional from, to, limit) and shows what
 * connector_review_calls returns, under a Redacted or Full banner. On 42501 it says only
 * "Not available". Read-only. */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getOperation } from '../../data/store.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import {
  parseReviewParams, resolveReviewWindow, isReviewFarmId, fetchReviewCalls, classifyRow,
} from './client/review.js';

const when = (iso) => (iso ? new Date(iso).toLocaleString() : '—');

function callRow(row) {
  const kind = classifyRow(row);
  const detail = [t('connector.review.rowDetail', {
    client: row.client ?? '—', status: row.status ?? '—', ms: row.latency_ms ?? '—', rows: row.row_count ?? '—',
  })];
  if (row.error_code) detail.push(` · ${row.error_code}`);
  // 060 redacts error_message through connector_shape ('<text>' when redacted; the real text when full).
  if (row.error_message != null && row.error_message !== '') {
    const msg = typeof row.error_message === 'string' ? row.error_message : JSON.stringify(row.error_message);
    detail.push(` · ${msg}`);
  }
  return el('div', { className: 'connector-row', 'data-testid': 'review-call', dataset: { shape: kind }, style: { padding: '8px 0', borderBottom: '0.5px solid var(--border)' } }, [
    el('div', { style: { fontWeight: '600' } }, [`${row.tool ?? '—'} · ${when(row.created_at)}`]),
    el('div', { className: 'form-hint' }, [row.intent ?? '']),
    el('div', { className: 'form-hint' }, detail),
    row.args === undefined ? null : el('pre', { className: 'form-hint', 'data-testid': 'review-args', style: { whiteSpace: 'pre-wrap' } }, [JSON.stringify(row.args)]),
    row.result_summary == null ? null : el('pre', { className: 'form-hint', 'data-testid': 'review-result', style: { whiteSpace: 'pre-wrap' } }, [JSON.stringify(row.result_summary)]),
  ]);
}

/** @param {HTMLElement} container @param {{hash?: string, client?: object, today?: string}} [deps] */
export async function renderAssistantReviewPage(container, deps = {}) {
  const params = parseReviewParams(deps.hash ?? (typeof window !== 'undefined' ? window.location.hash : ''));
  const farm = params.farm ?? getOperation()?.id ?? null;
  const body = el('div', { 'data-testid': 'review-body' });
  clear(container);
  container.appendChild(el('div', { className: 'card settings-card', 'data-testid': 'assistant-review' }, [
    el('h1', { className: 'screen-heading' }, [t('connector.review.title')]),
    body,
  ]));
  const unavailable = () => body.appendChild(el('p', { 'data-testid': 'review-unavailable' }, [t('connector.review.notAvailable')]));
  if (!isReviewFarmId(farm)) { unavailable(); return; }

  const window_ = resolveReviewWindow(params, deps.today ?? getLocalTodayStr(), { timeZone: deps.timeZone });
  let result;
  try {
    result = await fetchReviewCalls(farm, window_, deps);
  } catch {
    body.appendChild(el('p', { className: 'auth-error', 'data-testid': 'review-error' }, [t('connector.review.loadFailed')]));
    return;
  }
  if (result.status === 'unavailable') { unavailable(); return; }

  const own = getOperation()?.id === farm;
  const banner = result.banner === 'full'
    ? t(own ? 'connector.review.bannerFullMember' : 'connector.review.bannerFull')
    : result.banner === 'redacted' ? t('connector.review.bannerRedacted') : null;
  if (banner) body.appendChild(el('div', { className: 'form-hint', style: { fontWeight: '700' }, 'data-testid': 'review-banner', dataset: { mode: result.banner } }, [banner]));
  body.appendChild(el('div', { className: 'form-hint', 'data-testid': 'review-window' }, [
    t('connector.review.window', { from: window_.from, to: window_.to, limit: window_.limit }),
  ]));
  if (result.rows.length === 0) {
    body.appendChild(el('p', { 'data-testid': 'review-empty' }, [t('connector.review.empty')]));
    return;
  }
  for (const row of result.rows) body.appendChild(callRow(row));
}
