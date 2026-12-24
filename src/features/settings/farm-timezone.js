/**
 * @file Settings "Farm time zone" block (Item #5b, farm time zone Option B:
 * full list of time zones plus a warning that past day counts are recalculated).
 * Lives inside the Farm settings card, after its title and before the recovery
 * checkbox, with its own "Save time zone" button because it writes
 * operations.timezone, not farm_settings. Owner/admin get the editable block;
 * any other role, or a role still loading or unknown, sees the zone read-only.
 * Display and one operations update only: no stored date or time is rewritten.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getOperation, setOperationTimezone } from '../../data/store.js';
import { farmZone, isValidZone, deviceZone } from '../../calcs/primitives/time.js';
import { getCurrentUserRole } from './member-management.js';

/** Used only when the browser has no Intl.supportedValuesOf. */
export const FALLBACK_ZONES = Object.freeze([
  'UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix',
  'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu', 'America/Puerto_Rico',
  'America/Halifax', 'America/St_Johns', 'Europe/London', 'Europe/Paris', 'Europe/Berlin',
  'Australia/Sydney', 'Australia/Perth', 'Pacific/Auckland',
]);

const EDIT_ROLES = new Set(['owner', 'admin']);

/** Every zone the picker offers: the platform list (or the fallback) plus UTC, the stored zone and, for the fallback, the device zone. */
export function farmTimezoneChoices(storedZone, { supportedValuesOf = Intl.supportedValuesOf, device = deviceZone() } = {}) {
  let supported = null;
  if (typeof supportedValuesOf === 'function') {
    try { supported = supportedValuesOf.call(Intl, 'timeZone'); } catch { supported = null; }
  }
  const zones = new Set(['UTC']);
  if (Array.isArray(supported) && supported.length) {
    for (const zone of supported) zones.add(zone);
  } else {
    for (const zone of FALLBACK_ZONES) zones.add(zone);
    if (isValidZone(device)) zones.add(device);
  }
  // A valid stored zone that is not on the list (e.g. a legacy alias) stays listed and selected.
  if (isValidZone(storedZone)) zones.add(storedZone);
  return [...zones];
}

const areaOf = zone => (zone === 'UTC' ? 'UTC' : zone.includes('/') ? zone.slice(0, zone.indexOf('/')) : zone);

/** Zones grouped by area prefix; the "UTC" group first, the other groups and each group's zones alphabetical. */
export function groupFarmTimezones(zones) {
  const groups = new Map();
  for (const zone of zones) {
    const area = areaOf(zone);
    if (!groups.has(area)) groups.set(area, []);
    groups.get(area).push(zone);
  }
  const areas = [...groups.keys()].sort((a, b) => (a === 'UTC' ? -1 : b === 'UTC' ? 1 : a.localeCompare(b)));
  return areas.map(area => ({ area, zones: groups.get(area).sort((a, b) => a.localeCompare(b)) }));
}

/** Option label: the zone id with underscores turned into spaces. */
export const farmTimezoneLabel = zone => String(zone).replace(/_/g, ' ');

const foldFilter = text => String(text ?? '').toLowerCase().replace(/[_\s]+/g, ' ').trim();

/** True when the zone id or its label contains the filter, case-insensitively and ignoring _ / space differences. */
export function farmTimezoneMatches(zone, filter) {
  const needle = foldFilter(filter);
  if (!needle) return true;
  return foldFilter(zone).includes(needle);
}

/** The farm's stored zone when farmZone calls it known, otherwise null (not set). */
export function storedFarmTimezone(operation = getOperation()) {
  const zone = farmZone(operation);
  return zone.known ? zone.tz : null;
}

/**
 * Build the Farm time zone block. Renders read-only first, then swaps to the
 * editable block when the role resolves to owner or admin.
 */
export function renderFarmTimezoneBlock() {
  const block = el('div', { className: 'settings-field', 'data-testid': 'settings-farm-timezone' });
  block.appendChild(el('label', { className: 'form-label' }, [t('settings.farmTimezone')]));
  const body = el('div', { 'data-testid': 'settings-farm-timezone-body' });
  block.appendChild(body);

  const renderReadOnly = () => {
    clear(body);
    const stored = storedFarmTimezone();
    const text = stored ?? t('settings.farmTimezoneNotSet', { zone: farmTimezoneLabel(farmZone(getOperation()).tz) });
    body.appendChild(el('div', { 'data-testid': 'settings-farm-timezone-current' }, [stored ? farmTimezoneLabel(stored) : text]));
    body.appendChild(el('div', { className: 'form-hint', 'data-testid': 'settings-farm-timezone-readonly' }, [t('settings.farmTimezoneReadOnly')]));
  };

  const renderEditable = () => {
    clear(body);
    const stored = storedFarmTimezone();
    if (!stored) {
      body.appendChild(el('div', { className: 'form-hint', 'data-testid': 'settings-farm-timezone-not-set' }, [
        t('settings.farmTimezoneNotSet', { zone: farmTimezoneLabel(farmZone(getOperation()).tz) }),
      ]));
    }
    const filter = el('input', {
      type: 'text',
      className: 'auth-input',
      placeholder: t('settings.farmTimezoneFind'),
      'aria-label': t('settings.farmTimezoneFind'),
      autocomplete: 'off',
      'data-testid': 'settings-farm-timezone-filter',
    });
    const select = el('select', {
      className: 'auth-input',
      'aria-label': t('settings.farmTimezone'),
      'data-testid': 'settings-farm-timezone-select',
    });
    const placeholder = stored ? null : el('option', { value: '', 'data-testid': 'settings-farm-timezone-choose' }, [t('settings.farmTimezoneChoose')]);
    if (placeholder) select.appendChild(placeholder);
    const entries = [];
    for (const group of groupFarmTimezones(farmTimezoneChoices(stored))) {
      const groupEl = el('optgroup', { label: group.area });
      for (const zone of group.zones) {
        const option = el('option', { value: zone }, [farmTimezoneLabel(zone)]);
        groupEl.appendChild(option);
        entries.push({ zone, option, groupEl });
      }
      select.appendChild(groupEl);
    }
    select.value = stored ?? '';

    const warning = el('div', { className: 'form-hint', 'data-testid': 'settings-farm-timezone-warning', hidden: 'hidden' }, [t('settings.farmTimezoneWarning')]);
    const status = el('div', { className: 'auth-info', 'data-testid': 'settings-farm-timezone-status' });
    const save = el('button', {
      type: 'button',
      className: 'btn btn-green btn-sm',
      'data-testid': 'settings-farm-timezone-save',
    }, [t('settings.farmTimezoneSave')]);

    // Shown only while the selection differs from the stored zone, or the zone is not set and a zone is chosen.
    const syncWarning = () => {
      const chosen = select.value;
      const differs = stored ? Boolean(chosen) && chosen !== stored : Boolean(chosen);
      if (differs) warning.removeAttribute('hidden');
      else warning.setAttribute('hidden', '');
    };

    filter.addEventListener('input', () => {
      const current = select.value;
      const visibleGroups = new Set();
      for (const entry of entries) {
        const show = entry.zone === current || farmTimezoneMatches(entry.zone, filter.value);
        if (show) {
          entry.option.removeAttribute('hidden');
          visibleGroups.add(entry.groupEl);
        } else {
          entry.option.setAttribute('hidden', '');
        }
      }
      for (const entry of entries) {
        if (visibleGroups.has(entry.groupEl)) entry.groupEl.removeAttribute('hidden');
        else entry.groupEl.setAttribute('hidden', '');
      }
      // Filtering never changes the selection by itself.
      select.value = current;
    });
    select.addEventListener('change', () => {
      clear(status);
      status.className = 'auth-info';
      syncWarning();
    });

    save.addEventListener('click', () => {
      clear(status);
      const chosen = select.value;
      const currentStored = storedFarmTimezone();
      if (!chosen || !isValidZone(chosen)) {
        status.className = 'auth-error';
        status.appendChild(el('span', {}, [t('settings.farmTimezoneInvalid')]));
        return;
      }
      if (currentStored && chosen === currentStored) {
        status.className = 'auth-info';
        status.appendChild(el('span', {}, [t('settings.saved')]));
        warning.setAttribute('hidden', '');
        return;
      }
      try {
        setOperationTimezone(chosen);
      } catch (err) {
        // The server stays the authority; the stored zone stays as it was.
        status.className = 'auth-error';
        status.appendChild(el('span', {}, [err.message]));
        return;
      }
      // Saved: rebuild so the stored zone is selected and the not-set line goes.
      renderEditable();
      const fresh = body.querySelector('[data-testid="settings-farm-timezone-status"]');
      if (fresh) {
        fresh.className = 'auth-info';
        fresh.appendChild(el('span', {}, [t('settings.saved')]));
      }
    });

    syncWarning();
    body.appendChild(filter);
    body.appendChild(select);
    body.appendChild(warning);
    body.appendChild(el('div', { className: 'btn-row' }, [save]));
    body.appendChild(status);
  };

  renderReadOnly();
  const operationId = getOperation()?.id;
  if (operationId) {
    getCurrentUserRole(operationId).then((role) => {
      if (EDIT_ROLES.has(role)) renderEditable();
    }).catch(() => {});
  }
  return block;
}
