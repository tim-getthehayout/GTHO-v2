import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { Sheet } from '../../../ui/sheet.js';
import { getAll, add, update, remove } from '../../../data/store.js';
import { getUnitSystem } from '../../../utils/preferences.js';
import { convert, unitLabel, formatMeasure, shortUnit } from '../../../utils/units.js';
import * as AnimalClassEntity from '../../../entities/animal-class.js';
import { ANIMAL_CLASSES_BY_SPECIES } from '../../onboarding/seed-data.js';
import { DEFAULT_EXCRETION_RATES } from '../../../calcs/excretion-defaults.js';

let classSheet = null;

// ─── Classes Manager Sheet ──────────────────────────────────────────────

function ensureClassesSheetDOM() {
  if (document.getElementById('manage-classes-wrap')) return;
  document.body.appendChild(el('div', { className: 'sheet-wrap', id: 'manage-classes-wrap', style: { zIndex: '210' } }, [
    el('div', { className: 'sheet-backdrop', onClick: () => classSheet?.close() }),
    el('div', { className: 'sheet-panel', id: 'manage-classes-panel', style: { maxHeight: 'min(90dvh, 90vh)', overflowY: 'auto' } }),
  ]));
}

export function openClassesManager(operationId) {
  ensureClassesSheetDOM();
  if (!classSheet) classSheet = new Sheet('manage-classes-wrap');
  const panel = document.getElementById('manage-classes-panel');
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));

  const unitSys = getUnitSystem();

  panel.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' } }, [
    el('div', { style: { fontSize: '16px', fontWeight: '600' } }, ['Animal classes']),
    el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, ['Weight and DMI defaults per class']),
  ]));

  const classList = el('div', { style: { marginBottom: '12px' } });
  function renderClassList() {
    clear(classList);
    const classes = getAll('animalClasses');
    for (const cls of classes) {
      // OI-0278 S3 row 50: one short unit ("1,100 lb"), not "1100 lbs lbs".
      const weightDisplay = cls.defaultWeightKg ? formatMeasure(cls.defaultWeightKg, 'weight', { unitSystem: unitSys }) : '—';
      const isArchived = cls.archived;
      classList.appendChild(el('div', {
        style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderBottom: '0.5px solid var(--border)', fontSize: '13px', opacity: isArchived ? '0.45' : '1' },
      }, [
        el('span', {}, [
          el('strong', {}, [cls.name]), ' ',
          el('span', { className: 'badge bb' }, [cls.species || '']), ' ',
          el('span', { className: 'badge bt' }, [weightDisplay]), ' ',
          cls.dmiPct ? el('span', { className: 'badge bg' }, [`${cls.dmiPct}% DMI`]) : null,
        ].filter(Boolean)),
        el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
          el('button', { className: 'btn btn-outline btn-xs', 'data-testid': `class-edit-${cls.id}`, onClick: () => openClassEditForm(cls) }, ['Edit']),
          el('button', { style: { border: 'none', background: 'transparent', color: 'var(--text2)', cursor: 'pointer', fontSize: '16px' }, onClick: () => { if (confirm(`Delete class "${cls.name}"?`)) { remove('animalClasses', cls.id, 'animal_classes'); renderClassList(); } } }, ['\u00D7']),
        ]),
      ]));
    }
  }
  renderClassList();
  panel.appendChild(classList);

  panel.appendChild(el('div', { className: 'div' }));

  // OI-0128: Shared Add/Edit form — 11 fields, dual-purpose. `editingClassId`
  // null → Add; set → Edit (species/role locked, Save writes update instead
  // of add). Species + role are create-only: changing either would cascade
  // through downstream calcs and memberships.
  let editingClassId = null;

  const formTitle = el('div', { style: { fontSize: '13px', fontWeight: '600', marginBottom: '8px' } }, ['Add class']);
  panel.appendChild(formTitle);

  const inputs = {};
  inputs.name = el('input', { type: 'text', placeholder: 'Cow, Heifer, Steer…', 'data-testid': 'class-form-name' });
  inputs.species = el('select', { 'data-testid': 'class-form-species' }, [
    el('option', { value: 'beef_cattle' }, ['Beef cattle']),
    el('option', { value: 'dairy_cattle' }, ['Dairy cattle']),
    el('option', { value: 'sheep' }, ['Sheep']),
    el('option', { value: 'goat' }, ['Goats']),
    el('option', { value: 'other' }, ['Other']),
  ]);
  inputs.role = el('select', { 'data-testid': 'class-form-role' });
  function rebuildRoleOptions(speciesKey, selected) {
    clear(inputs.role);
    const rolesForSpecies = ANIMAL_CLASSES_BY_SPECIES[speciesKey]?.map(c => c.role) ?? [];
    if (rolesForSpecies.length === 0) {
      inputs.role.appendChild(el('option', { value: '' }, ['—']));
      return;
    }
    for (const r of rolesForSpecies) {
      const opt = el('option', { value: r }, [r]);
      if (r === selected) opt.selected = true;
      inputs.role.appendChild(opt);
    }
  }
  rebuildRoleOptions('beef_cattle');
  inputs.species.addEventListener('change', () => rebuildRoleOptions(inputs.species.value));

  inputs.defaultWeightKg = el('input', { type: 'number', placeholder: '1200', step: '1', 'data-testid': 'class-form-weight' });
  inputs.dmiPct = el('input', { type: 'number', placeholder: '2.5', step: '0.1', min: '0.5', max: '6', 'data-testid': 'class-form-dmi-pct' });
  inputs.dmiPctLactating = el('input', { type: 'number', placeholder: '3.0', step: '0.1', min: '0.5', max: '6', 'data-testid': 'class-form-dmi-lactating' });
  inputs.excretionNRate = el('input', { type: 'number', placeholder: String(DEFAULT_EXCRETION_RATES.n), step: '0.001', 'data-testid': 'class-form-excretion-n' });
  inputs.excretionPRate = el('input', { type: 'number', placeholder: String(DEFAULT_EXCRETION_RATES.p), step: '0.001', 'data-testid': 'class-form-excretion-p' });
  inputs.excretionKRate = el('input', { type: 'number', placeholder: String(DEFAULT_EXCRETION_RATES.k), step: '0.001', 'data-testid': 'class-form-excretion-k' });
  inputs.weaningAgeDays = el('input', { type: 'number', placeholder: '205', step: '1', min: '0', 'data-testid': 'class-form-weaning' });
  inputs.archived = el('input', { type: 'checkbox', 'data-testid': 'class-form-archived' });

  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [el('label', {}, ['Class name *']), inputs.name]),
    el('div', { className: 'field' }, [el('label', {}, ['Species']), inputs.species]),
  ]));
  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [el('label', {}, ['Role']), inputs.role]),
    el('div', { className: 'field' }, [el('label', {}, [`Default weight (${unitLabel('weight', unitSys)})`]), inputs.defaultWeightKg]),
  ]));
  // OI-0278 S4 (Appendix B): the rate is a ratio, so it only relabels (no conversion).
  const excretionW = shortUnit('weight', unitSys);
  const excretionUnit = `${excretionW} / 1000 ${excretionW} BW / day`;
  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [el('label', {}, [t('animal.dmiPct')]), inputs.dmiPct]),
    el('div', { className: 'field' }, [
      el('label', {}, [t('animal.dmiPctLactating')]),
      inputs.dmiPctLactating,
      el('div', { className: 'form-hint', 'data-testid': 'class-form-dmi-lactating-hint' }, [t('animal.dmiPctLactatingHint')]),
    ]),
  ]));
  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [el('label', {}, [`Excretion N (${excretionUnit})`]), inputs.excretionNRate]),
    el('div', { className: 'field' }, [el('label', {}, [`Excretion P (${excretionUnit})`]), inputs.excretionPRate]),
  ]));
  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [el('label', {}, [`Excretion K (${excretionUnit})`]), inputs.excretionKRate]),
    el('div', { className: 'field' }, [el('label', {}, ['Weaning age (days)']), inputs.weaningAgeDays]),
  ]));
  panel.appendChild(el('div', { className: 'field' }, [
    el('label', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [inputs.archived, ' Archived (hide from pickers; historical rows kept)']),
  ]));

  const addStatusEl = el('div', { className: 'auth-error' });
  panel.appendChild(addStatusEl);

  const saveBtn = el('button', { className: 'btn btn-green', 'data-testid': 'class-form-save' }, ['Add class']);
  const cancelEditLink = el('button', {
    className: 'btn btn-outline btn-sm',
    'data-testid': 'class-form-cancel-edit',
    style: { display: 'none' },
  }, ['Cancel edit']);

  function resetForm() {
    editingClassId = null;
    inputs.name.value = '';
    inputs.species.value = 'beef_cattle';
    rebuildRoleOptions('beef_cattle');
    inputs.defaultWeightKg.value = '';
    inputs.dmiPct.value = '';
    inputs.dmiPctLactating.value = '';
    inputs.excretionNRate.value = '';
    inputs.excretionPRate.value = '';
    inputs.excretionKRate.value = '';
    inputs.weaningAgeDays.value = '';
    inputs.archived.checked = false;
    inputs.species.disabled = false;
    inputs.role.disabled = false;
    formTitle.textContent = 'Add class';
    saveBtn.textContent = 'Add class';
    cancelEditLink.style.display = 'none';
  }

  function populateForm(cls) {
    inputs.name.value = cls.name ?? '';
    inputs.species.value = cls.species ?? 'beef_cattle';
    rebuildRoleOptions(cls.species ?? 'beef_cattle', cls.role);
    inputs.defaultWeightKg.value = cls.defaultWeightKg != null
      ? (unitSys === 'imperial'
          ? convert(cls.defaultWeightKg, 'weight', 'toImperial').toFixed(0)
          : String(cls.defaultWeightKg))
      : '';
    inputs.dmiPct.value = cls.dmiPct ?? '';
    inputs.dmiPctLactating.value = cls.dmiPctLactating ?? '';
    inputs.excretionNRate.value = cls.excretionNRate ?? '';
    inputs.excretionPRate.value = cls.excretionPRate ?? '';
    inputs.excretionKRate.value = cls.excretionKRate ?? '';
    inputs.weaningAgeDays.value = cls.weaningAgeDays ?? '';
    inputs.archived.checked = !!cls.archived;
  }

  function openClassEditForm(cls) {
    populateForm(cls);
    editingClassId = cls.id;
    inputs.species.disabled = true;
    inputs.role.disabled = true;
    formTitle.textContent = `Edit ${cls.name}`;
    saveBtn.textContent = 'Save changes';
    cancelEditLink.style.display = '';
    if (typeof panel.scrollTo === 'function') {
      panel.scrollTo({ top: panel.scrollHeight, behavior: 'smooth' });
    }
  }

  saveBtn.addEventListener('click', () => {
    clear(addStatusEl);
    let defaultWeightKg = parseFloat(inputs.defaultWeightKg.value);
    if (!Number.isFinite(defaultWeightKg) || defaultWeightKg < 0) defaultWeightKg = null;
    if (defaultWeightKg != null && unitSys === 'imperial') {
      defaultWeightKg = convert(defaultWeightKg, 'weight', 'toMetric');
    }
    const numOrNull = (v) => {
      const n = parseFloat(v);
      return Number.isFinite(n) ? n : null;
    };
    const intOrNull = (v) => {
      const n = parseInt(v, 10);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const data = {
      name: inputs.name.value.trim(),
      species: inputs.species.value,
      role: inputs.role.value || null,
      defaultWeightKg,
      dmiPct: numOrNull(inputs.dmiPct.value),
      dmiPctLactating: numOrNull(inputs.dmiPctLactating.value),
      excretionNRate: numOrNull(inputs.excretionNRate.value),
      excretionPRate: numOrNull(inputs.excretionPRate.value),
      excretionKRate: numOrNull(inputs.excretionKRate.value),
      weaningAgeDays: intOrNull(inputs.weaningAgeDays.value),
      archived: !!inputs.archived.checked,
    };
    try {
      if (editingClassId == null) {
        const record = AnimalClassEntity.create({ operationId, ...data });
        add('animalClasses', record, AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
      } else {
        // Species + role locked on edit — drop them from the patch.
        const patch = { ...data };
        delete patch.species;
        delete patch.role;
        update('animalClasses', editingClassId, patch, AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
      }
      resetForm();
      renderClassList();
    } catch (err) {
      addStatusEl.appendChild(el('span', {}, [err.message]));
    }
  });

  cancelEditLink.addEventListener('click', () => { resetForm(); });

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '8px' } }, [
    saveBtn,
    cancelEditLink,
    el('button', { className: 'btn btn-outline', onClick: () => classSheet.close() }, ['Done']),
  ]));

  classSheet.open();
}
