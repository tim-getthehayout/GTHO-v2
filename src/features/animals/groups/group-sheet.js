import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { Sheet } from '../../../ui/sheet.js';
import { isDairyVisibleNow } from '../../milk/index.js';
import { isDairySchemaReleased, RELEASED_SCHEMA_VERSION } from '../../../data/schema-release.js';
import { getAll, add, update, remove, maybeSplitForGroup, archiveGroup } from '../../../data/store.js';
import { getUnitSystem } from '../../../utils/preferences.js';
import { display } from '../../../utils/units.js';
import * as GroupEntity from '../../../entities/group.js';
import * as MembershipEntity from '../../../entities/animal-group-membership.js';
import { animalDisplayName } from '../animal-label.js';
import { maybeShowEmptyGroupPrompt, groupEventHistoryCount } from '../empty-group-prompt.js';
import { showToast } from '../../../ui/toast.js';
import { latestWeightForAnimal } from '../../../calcs/window-helpers.js';
import { confirmCompositeReductions, applyCompositeReductions } from '../composite.js';
import { getLocalTodayStr } from '../../../utils/date-utils.js';
import { isAnimalArchived } from '../../cert/certification-helpers.js';

// Sheet instances
let groupSheet = null;

// ─── Group Sheet (Add/Edit) ────────────────────────────────────────────

function ensureGroupSheetDOM() {
  if (document.getElementById('group-sheet-wrap')) return;
  document.body.appendChild(el('div', { className: 'sheet-wrap', id: 'group-sheet-wrap', style: { zIndex: '210' } }, [
    el('div', { className: 'sheet-backdrop', onClick: () => groupSheet?.close() }),
    el('div', { className: 'sheet-panel', id: 'group-sheet-panel' }),
  ]));
}

export function openGroupSheet(existingGroup, operationId) {
  ensureGroupSheetDOM();
  if (!groupSheet) groupSheet = new Sheet('group-sheet-wrap');
  const panel = document.getElementById('group-sheet-panel');
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));

  const isEdit = !!existingGroup;
  const unitSys = getUnitSystem();
  const colors = ['#639922', '#1D9E75', '#185FA5', '#BA7517', '#E24B4A', '#534AB7'];
  let selectedColor = existingGroup?.color || colors[0];
  const todayStr = getLocalTodayStr();

  // Track selected animal IDs for the picker
  const memberships = getAll('animalGroupMemberships').filter(m => !m.dateLeft);
  const currentGroupMembers = isEdit ? new Set(memberships.filter(m => m.groupId === existingGroup.id).map(m => m.animalId)) : new Set();
  const pickedAnimals = new Set(currentGroupMembers);

  panel.appendChild(el('div', { style: { fontSize: '16px', fontWeight: '600', marginBottom: '12px' } }, [isEdit ? 'Edit group' : 'Add group']));

  // Two-column: name + color (v1 layout)
  const nameInput = el('input', { type: 'text', placeholder: 'Cow herd, Yearlings…', value: existingGroup?.name || '' });
  const colorPicker = el('div', { style: { display: 'flex', gap: '8px', marginTop: '4px' } });
  function renderColorPicker() {
    clear(colorPicker);
    for (const c of colors) {
      colorPicker.appendChild(el('div', {
        style: { width: '28px', height: '28px', borderRadius: '50%', background: c, cursor: 'pointer', border: `2px solid ${c === selectedColor ? 'var(--text)' : 'transparent'}` },
        onClick: () => { selectedColor = c; renderColorPicker(); },
      }));
    }
  }
  renderColorPicker();

  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [el('label', {}, ['Group name']), nameInput]),
    el('div', { className: 'field' }, [el('label', {}, ['Color']), colorPicker]),
  ]));

  // #449 D-G (Tim t1645s6488 Q1): "Active milking group" switch, only when dairy
  // is visible for the active farm and schema 51 is released.
  const showMilking = isDairySchemaReleased(RELEASED_SCHEMA_VERSION) && isDairyVisibleNow();
  const milkingCheckbox = showMilking ? el('input', {
    type: 'checkbox',
    checked: existingGroup?.isMilking ? 'checked' : undefined,
    'data-testid': 'group-sheet-milking',
  }) : null;
  if (milkingCheckbox) {
    panel.appendChild(el('div', { className: 'field', 'data-testid': 'group-sheet-milking-field' }, [
      el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [milkingCheckbox, 'Active milking group']),
      el('div', { className: 'form-hint' }, ['Milk records show this group\'s grazing.']),
    ]));
  }

  panel.appendChild(el('div', { className: 'div' }));

  // Animal picker section
  panel.appendChild(el('div', { style: { fontSize: '13px', fontWeight: '600', marginBottom: '6px' } }, ['Animals in group']));
  panel.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text2)', marginBottom: '8px' } }, ['Tap to add/remove animals. Unassigned animals shown.']));

  const pickerEl = el('div', { style: { maxHeight: '220px', overflowY: 'auto', marginBottom: '10px' } });
  function renderAnimalPicker() {
    clear(pickerEl);
    const allAnimals = getAll('animals').filter(a => a.active !== false && !isAnimalArchived(a));
    const classes = getAll('animalClasses');
    const weightRecords = getAll('animalWeightRecords');

    for (const a of allAnimals) {
      const isPicked = pickedAnimals.has(a.id);
      const otherGroupMem = memberships.find(m => m.animalId === a.id && (!isEdit || m.groupId !== existingGroup?.id));
      const inOtherGroup = !!otherGroupMem && !isPicked;
      const cls = a.classId ? classes.find(c => c.id === a.classId) : null;
      const latestW = latestWeightForAnimal(weightRecords, a.id);
      const weightStr = latestW?.weightKg ? display(latestW.weightKg, 'weight', unitSys, 0) : '';
      const otherGrp = otherGroupMem ? getAll('groups').find(g => g.id === otherGroupMem.groupId) : null;

      pickerEl.appendChild(el('div', {
        style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 8px', background: isPicked ? 'var(--green-l)' : 'var(--bg2)', borderRadius: 'var(--radius)', marginBottom: '4px', cursor: 'pointer', border: `0.5px solid ${isPicked ? 'var(--green-l2)' : 'var(--border)'}`, opacity: inOtherGroup ? '0.45' : '1' },
        onClick: () => {
          if (isPicked) pickedAnimals.delete(a.id);
          else pickedAnimals.add(a.id);
          renderAnimalPicker();
        },
      }, [
        el('div', {
          style: { width: '16px', height: '16px', borderRadius: '50%', border: `1.5px solid ${isPicked ? 'var(--green)' : 'var(--border2)'}`, background: isPicked ? 'var(--green)' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: '0' },
        }, isPicked ? [el('svg', { width: '10', height: '10', viewBox: '0 0 12 12', fill: 'none' }, [el('polyline', { points: '2,6 5,9 10,3', stroke: 'white', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })])] : []),
        el('div', { style: { flex: '1', fontSize: '13px' } }, [
          el('strong', {}, [animalDisplayName(a)]),
          ' ',
          el('span', { style: { color: 'var(--text2)', fontSize: '11px' } }, [
            [a.sex, cls?.name, weightStr, otherGrp?.name].filter(Boolean).join(' \u00B7 '),
          ]),
        ]),
      ]));
    }
  }
  renderAnimalPicker();
  panel.appendChild(pickerEl);

  const statusEl = el('div', { className: 'auth-error' });
  panel.appendChild(statusEl);

  // OI-0164: Edit-mode footer is Cancel · Save · Archive · Delete. Archive is
  // primary destructive (preserves event history); Delete is gated on the same
  // event_group_windows count check the archived-row Delete uses.
  const eventCount = isEdit ? groupEventHistoryCount(existingGroup.id) : 0;
  const deleteDisabled = eventCount > 0;

  const cancelBtn = el('button', {
    className: 'btn btn-outline',
    'data-testid': 'group-sheet-cancel',
    onClick: () => groupSheet.close(),
  }, ['Cancel']);

  const saveBtn = el('button', {
    className: 'btn btn-green',
    'data-testid': 'group-sheet-save',
    onClick: () => {
      clear(statusEl);
      const name = nameInput.value.trim();
      if (!name) { statusEl.appendChild(el('span', {}, ['Name is required'])); return; }
      try {
        let groupId;
        if (isEdit) {
          update('groups', existingGroup.id, { name, color: selectedColor, ...(milkingCheckbox ? { isMilking: milkingCheckbox.checked } : {}) }, GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
          groupId = existingGroup.id;
        } else {
          const record = GroupEntity.create({ operationId, name, color: selectedColor, isMilking: milkingCheckbox ? milkingCheckbox.checked : false });
          add('groups', record, GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
          groupId = record.id;
        }
        // Sync memberships: add new, remove deselected. OI-0094 entry #1: collect
        // affected groupIds so we can split their open windows after all membership
        // mutations land.
        const affectedGroupIds = new Set();
        const currentMems = memberships.filter(m => m.groupId === groupId);
        const incomingIds = [...pickedAnimals].filter(id => !currentMems.some(m => m.animalId === id));
        const acceptedReductions = confirmCompositeReductions(groupId, incomingIds);
        for (const m of currentMems) {
          if (!pickedAnimals.has(m.animalId)) {
            update('animalGroupMemberships', m.id, { dateLeft: todayStr, reason: 'removed' }, MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
            affectedGroupIds.add(groupId);
          }
        }
        for (const animalId of pickedAnimals) {
          if (!currentMems.some(m => m.animalId === animalId)) {
            // Close any existing membership in another group
            const existingMem = memberships.find(m => m.animalId === animalId && m.groupId !== groupId);
            if (existingMem) {
              update('animalGroupMemberships', existingMem.id, { dateLeft: todayStr, reason: 'move' }, MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
              affectedGroupIds.add(existingMem.groupId);
            }
            const newMem = MembershipEntity.create({ operationId, animalId, groupId, dateJoined: todayStr, reason: isEdit ? 'move' : 'initial' });
            add('animalGroupMemberships', newMem, MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
            affectedGroupIds.add(groupId);
          }
        }
        applyCompositeReductions(acceptedReductions, operationId);
        for (const gid of affectedGroupIds) maybeSplitForGroup(gid, todayStr);
        // OI-0090: surface archive prompt for any group that just emptied out.
        for (const gid of affectedGroupIds) maybeShowEmptyGroupPrompt(gid);
        groupSheet.close();
      } catch (err) { statusEl.appendChild(el('span', {}, [err.message])); }
    },
  }, ['Save group']);

  const footerChildren = [cancelBtn, saveBtn];

  if (isEdit) {
    const archiveBtn = el('button', {
      className: 'btn btn-amber',
      'data-testid': 'group-sheet-archive',
      onClick: () => {
        archiveGroup(existingGroup.id);
        groupSheet.close();
        showToast(`Group ${existingGroup.name} archived`);
      },
    }, [t('group.archiveButton') || 'Archive']);

    const deleteBtn = el('button', {
      className: 'btn btn-outline',
      'data-testid': 'group-sheet-delete',
      style: {
        color: deleteDisabled ? 'var(--text2)' : 'var(--red)',
        borderColor: deleteDisabled ? 'var(--border)' : 'var(--red)',
        opacity: deleteDisabled ? '0.5' : '1',
        cursor: deleteDisabled ? 'not-allowed' : 'pointer',
      },
      title: deleteDisabled
        ? `This group is on ${eventCount} event(s). Archive instead to preserve history.`
        : '',
      onClick: () => {
        if (deleteDisabled) return;
        if (!confirm(`Delete group "${existingGroup.name}"?`)) return;
        remove('groups', existingGroup.id, 'groups');
        groupSheet.close();
      },
    }, ['Delete']);

    if (deleteDisabled) deleteBtn.setAttribute('disabled', '');

    footerChildren.push(archiveBtn, deleteBtn);
  }

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '12px' } }, footerChildren));

  groupSheet.open();
}
