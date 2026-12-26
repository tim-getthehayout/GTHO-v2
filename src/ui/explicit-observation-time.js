/** A historical observation must use an entered or explicitly confirmed clock. */
import { el } from './dom.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import { localFormTimestamp } from '../utils/form-values.js';
import { t } from '../i18n/i18n.js';
export function explicitObservationTime(state, dateInput, timeInput) {
  const hint = el('div', { className: 'form-hint', 'data-testid': 'explicit-time' });
  const confirm = el('button', { type: 'button', className: 'btn btn-outline btn-xs', onClick: () => {
    if (!confirm.isConnected || !timeInput.value) return;
    state.time = timeInput.value; state.explicitTimeDate = dateInput.value; refresh();
  } });
  function refresh() {
    const historical = dateInput.value !== getLocalTodayStr();
    if (historical && !timeInput.value) hint.textContent = t('manualEntry.enterTime');
    else if (historical && state.explicitTimeDate !== dateInput.value) hint.textContent = t('manualEntry.explicitTime');
    else hint.textContent = t('manualEntry.timeReadback', { time: timeInput.value || '00:00' });
    confirm.textContent = t('manualEntry.confirmTime', { time: timeInput.value || '—' });
    confirm.hidden = !historical || state.explicitTimeDate === dateInput.value || !timeInput.value;
  }
  dateInput.addEventListener('change', () => {
    if (!dateInput.isConnected) return;
    if (state.date !== dateInput.value) {
      state.date = dateInput.value; state.explicitTimeDate = null;
      if (state.date !== getLocalTodayStr()) { state.time = ''; timeInput.value = ''; }
    }
    refresh();
  });
  const entered = () => {
    if (!timeInput.isConnected) return;
    state.time = timeInput.value; state.explicitTimeDate = timeInput.value ? dateInput.value : null; refresh();
  };
  timeInput.addEventListener('input', entered); timeInput.addEventListener('change', entered);
  timeInput.addEventListener('blur', () => {
    if (timeInput.isConnected && timeInput.value && state.explicitTimeDate !== dateInput.value) {
      state.time = timeInput.value; state.explicitTimeDate = dateInput.value; refresh();
    }
  });
  refresh(); return el('div', {}, [hint, confirm]);
}
export function validateObservationTime(state) {
  if (state.date !== getLocalTodayStr() && !state.time) throw new Error(t('manualEntry.enterTime'));
  if (state.date !== getLocalTodayStr() && state.explicitTimeDate !== state.date) throw new Error(t('manualEntry.explicitTime'));
  localFormTimestamp(state.date, state.time);
}
