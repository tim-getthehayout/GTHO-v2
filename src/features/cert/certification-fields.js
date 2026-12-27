/** @file Shared certification capture controls. Screen copy comes from cert.* in en.json. */

import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import {
  triStateSelectValue, readTriStateSelect,
} from './certification-helpers.js';

/** Validation error: warning icon, text, and role=alert. Color is never the only signal. */
export function alertBanner(testId, message) {
  return el('p', {
    'data-testid': testId,
    role: 'alert',
    className: 'cert-warning',
  }, [
    el('span', { 'aria-hidden': 'true' }, ['\u26A0']),
    ' ',
    el('span', {}, [message]),
  ]);
}

export function warningBanner(testId, message) {
  return el('p', {
    'data-testid': testId,
    role: 'status',
    className: 'cert-warning',
  }, [
    el('span', { 'aria-hidden': 'true' }, ['\u26A0']),
    ' ',
    el('span', {}, [message]),
  ]);
}

export function shapeBadge(testId, icon, label) {
  return el('span', { 'data-testid': testId, className: 'cert-badge' }, [
    el('span', { 'aria-hidden': 'true' }, [icon]),
    ' ',
    el('span', {}, [label]),
  ]);
}

export function archivedBadge(testId = 'cert-archived-badge') {
  return shapeBadge(testId, '\u25A3', t('cert.archived'));
}

export function disqualifiedBadge(standardsLabel, testId = 'animal-disqualified-badge') {
  return shapeBadge(testId, '\u2298', t('cert.disqualifiedBadge', { standards: standardsLabel }));
}

export function enumSelect({ testId, value, options, blankLabel }) {
  const select = el('select', { className: 'auth-select', 'data-testid': testId }, [
    el('option', { value: '' }, [blankLabel]),
    ...options.map(([code, label]) => el('option', { value: code }, [label])),
  ]);
  select.value = options.some(([code]) => code === value) ? value : '';
  return select;
}

export function triStateSelect({ testId, value }) {
  const select = el('select', { className: 'auth-select', 'data-testid': testId }, [
    el('option', { value: '' }, [t('cert.notRecorded')]),
    el('option', { value: 'true' }, [t('cert.yes')]),
    el('option', { value: 'false' }, [t('cert.no')]),
  ]);
  select.value = triStateSelectValue(value);
  return select;
}

export function textInput({ testId, value, maxLength, placeholder }) {
  return el('input', {
    type: 'text',
    className: 'auth-input',
    'data-testid': testId,
    maxlength: String(maxLength),
    placeholder: placeholder || '',
    value: value || '',
  });
}

export function readEnum(select) {
  return select && select.value ? select.value : null;
}

export function readTriState(select) {
  return select ? readTriStateSelect(select.value) : null;
}

export function readText(input) {
  if (!input) return null;
  const trimmed = input.value.trim();
  return trimmed || null;
}
