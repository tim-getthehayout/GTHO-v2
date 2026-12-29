import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { getAll, add, update, maybeSplitForGroup } from '../../../data/store.js';
import { getUnitSystem } from '../../../utils/preferences.js';
import { display, convert } from '../../../utils/units.js';
import * as AnimalEntity from '../../../entities/animal.js';
import * as MembershipEntity from '../../../entities/animal-group-membership.js';
import * as WeightRecordEntity from '../../../entities/animal-weight-record.js';
import { animalDisplayName } from '../animal-label.js';
import { syncCalvingRecordForAnimal } from '../calving-sync.js';
import { maybeShowEmptyGroupPrompt } from '../empty-group-prompt.js';
import { latestWeightForAnimal } from '../../../calcs/window-helpers.js';
import { confirmCompositeReductions, applyCompositeReductions } from '../composite.js';
import { getLocalTodayStr } from '../../../utils/date-utils.js';
import { animalSheet } from '../state/animals-state.js';

export async function saveAnimal(existingAnimal, sexState, inputs, operationId, farmId, previousGroupId, statusEl) {
  clear(statusEl);
  if (inputs.certReady) await inputs.certReady;
  // #540 Sc1: a dam/class species mismatch introduced in this session blocks Save.
  const speciesCheck = inputs.classFilter?.check();
  if (speciesCheck?.error) {
    statusEl.appendChild(el('span', { 'data-testid': 'edit-animal-class-species-error' }, [speciesCheck.error]));
    return;
  }
  const isComposite = existingAnimal ? existingAnimal.isBulk === true : inputs.kind?.value === 'composite';
  let bulkHeadCount = null;
  if (isComposite) {
    const parsed = Number(inputs.bulkHeadCount?.value);
    if (!Number.isInteger(parsed) || parsed < (existingAnimal ? 0 : 1)) {
      statusEl.appendChild(el('span', {}, [t('animal.bulkHeadCountRequired')]));
      return;
    }
    bulkHeadCount = parsed;
  }
  const data = {
    operationId,
    tagNum: isComposite ? null : (inputs.tagNum.value.trim() || null),
    name: isComposite
      ? (inputs.compositeName?.value?.trim() || null)
      : (inputs.name?.value?.trim?.() || inputs.tagNum.value.trim() || null),
    eid: isComposite ? null : (inputs.eid.value.trim() || null),
    sex: sexState.value,
    classId: inputs.classId.value || null,
    isBulk: isComposite,
    bulkHeadCount,
    birthDate: isComposite ? null : (inputs.birthDate.value || null),
    notes: inputs.notes.value.trim() || null,
    // OI-0099 Class A: damId + weaned + weanedDate.
    damId: isComposite ? null : (inputs.damId?.value || null),
    weaned: inputs.weaned ? inputs.weaned.checked : null,
    weanedDate: inputs.weaned && inputs.weaned.checked
      ? (inputs.weanedDate?.value || null)
      : null,
    // OI-0099 Class B sire picker: mutual exclusivity via shim getters on inputs.
    sireAnimalId: isComposite ? null : (inputs.sireAnimalId?.value || null),
    sireAiBullId: isComposite ? null : (inputs.sireAiBullId?.value || null),
    // OI-0099 Class B confirmedBred: new column migration 026.
    confirmedBred: inputs.confirmedBred ? inputs.confirmedBred.checked : false,
    // OI-0232 (#387): date only while ticked; untick (or no box) → null.
    confirmedBredDate: inputs.confirmedBred && inputs.confirmedBred.checked
      ? (inputs.confirmedBredDate?.value || null)
      : null,
  };
  if (typeof inputs.certRead === 'function') Object.assign(data, inputs.certRead());

  // OI-0232 (#387): no future date, none before a known birth date. Inline
  // error under the field; nothing is written.
  const bredErrEl = inputs.confirmedBredDateError;
  if (bredErrEl) {
    clear(bredErrEl);
    bredErrEl.className = '';
  }
  if (data.confirmedBredDate) {
    const errEl = bredErrEl;
    const fail = (key) => {
      if (errEl) {
        errEl.className = 'auth-error';
        errEl.appendChild(el('span', {}, [t(key)]));
      } else {
        statusEl.appendChild(el('span', {}, [t(key)]));
      }
    };
    if (data.confirmedBredDate > getLocalTodayStr()) {
      fail('animal.confirmedBredDateFuture');
      return;
    }
    if (data.birthDate && data.confirmedBredDate < data.birthDate) {
      fail('animal.confirmedBredDateBeforeBirth');
      return;
    }
  }

  // Pair rule for new input: a confirmed-bred date only while Confirmed bred is ticked.
  // The form builds data that way already; this guards any future edit of the builder.
  if (AnimalEntity.confirmedBredInputErrors(data).length) {
    statusEl.appendChild(el('span', {}, [t('animal.confirmedBredDateNeedsBred')]));
    return;
  }

  // OI-0132 Class A hard gate: damId set without birthDate is an inline error.
  // Catches both "set dam on calf with no birthDate" and "clear birthDate on
  // calf with damId" — either leaves a calving record we can't stamp a
  // calved_at on.
  if (data.damId && !data.birthDate) {
    statusEl.appendChild(el('span', {}, [t('animal.birthDateRequiredWhenDamSet')]));
    return;
  }

  // OI-0132 Class A atomicity: A3 (damId cleared) requires the confirm dialog
  // to fire BEFORE the animal update lands. If the farmer cancels, the whole
  // save is aborted — neither the animal row nor the calving record mutates.
  if (existingAnimal && existingAnimal.damId && !data.damId) {
    const dam = getAll('animals').find(a => a.id === existingAnimal.damId);
    const damName = animalDisplayName(dam);
    const proceed = window.confirm(t('animal.clearDamConfirm', { damName }));
    if (!proceed) return;
  }

  const newGroupId = inputs.groupId.value || null;
  const todayStr = getLocalTodayStr();
  const unitSysNow = getUnitSystem();
  const hasRecordedWeight = !!(existingAnimal && latestWeightForAnimal(
    getAll('animalWeightRecords'), existingAnimal.id, todayStr,
  ));
  let weightToWriteKg = null;
  if (isComposite) {
    const perHead = parseFloat(inputs.totalWeight?.value);
    if (Number.isFinite(perHead) && perHead > 0 && bulkHeadCount > 0) {
      const perKg = unitSysNow === 'imperial' ? convert(perHead, 'weight', 'toMetric') : perHead;
      weightToWriteKg = perKg * bulkHeadCount;
    }
  } else {
    const entered = parseFloat(inputs.recordedWeight?.value);
    if (Number.isFinite(entered) && entered > 0) {
      weightToWriteKg = unitSysNow === 'imperial' ? convert(entered, 'weight', 'toMetric') : entered;
    }
  }
  // Ca+Ce+Cb+Cw: block until a recorded weight is on file or entered.
  // Class default may be confirmed, which then writes a real record (not a silent default).
  if (!hasRecordedWeight && !(weightToWriteKg > 0)) {
    const cls = data.classId ? getAll('animalClasses').find(c => c.id === data.classId) : null;
    const defKg = Number(cls?.defaultWeightKg);
    if (Number.isFinite(defKg) && defKg > 0 && (!isComposite || bulkHeadCount > 0)) {
      const recordKg = isComposite ? defKg * bulkHeadCount : defKg;
      const shown = isComposite
        ? `${display(defKg, 'weight', unitSysNow, 0)} \u00d7 ${bulkHeadCount}`
        : display(defKg, 'weight', unitSysNow, 0);
      const proceed = window.confirm(t('animal.useClassDefaultWeightConfirm', { weight: shown }));
      if (!proceed) {
        statusEl.appendChild(el('span', {}, [t('animal.recordedWeightRequired')]));
        return;
      }
      weightToWriteKg = recordKg;
    } else {
      statusEl.appendChild(el('span', {}, [t('animal.recordedWeightRequired')]));
      return;
    }
  }
  try {
    let animalId;
    const before = existingAnimal
      ? { damId: existingAnimal.damId || null, birthDate: existingAnimal.birthDate || null, sireAnimalId: existingAnimal.sireAnimalId || null }
      : { damId: null, birthDate: null, sireAnimalId: null };
    if (existingAnimal) {
      update('animals', existingAnimal.id, data, AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
      animalId = existingAnimal.id;
    } else {
      const record = AnimalEntity.create(data);
      add('animals', record, AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
      animalId = record.id;
    }

    // OI-0132 Class A: mirror the damId / birthDate transition onto
    // animal_calving_records. Confirm dialog is bypassed (null handler) because
    // A3's gate already fired above — if we reached here the user confirmed.
    await syncCalvingRecordForAnimal({
      before,
      after: {
        id: animalId,
        damId: data.damId,
        birthDate: data.birthDate,
        sireAnimalId: data.sireAnimalId,
        sireAiBullId: data.sireAiBullId,
      },
      operationId,
      confirmDeleteHandler: () => true,
    });

    if (weightToWriteKg > 0) {
      const previous = latestWeightForAnimal(getAll('animalWeightRecords'), animalId, todayStr);
      const unchanged = previous && Math.abs(previous.weightKg - weightToWriteKg) < 0.05;
      if (!unchanged) {
        const weightRec = WeightRecordEntity.create({
          operationId,
          animalId,
          recordedAt: new Date().toISOString(),
          weightKg: weightToWriteKg,
          source: 'manual',
        });
        add('animalWeightRecords', weightRec, WeightRecordEntity.validate, WeightRecordEntity.toSupabaseShape, 'animal_weight_records');
      }
    }

    const acceptedReductions = (!isComposite && newGroupId && newGroupId !== previousGroupId)
      ? confirmCompositeReductions(newGroupId, [animalId])
      : [];

    if (newGroupId !== previousGroupId) {
      if (previousGroupId) {
        const mems = getAll('animalGroupMemberships');
        const oldMem = mems.find(m => m.animalId === animalId && m.groupId === previousGroupId && !m.dateLeft);
        if (oldMem) update('animalGroupMemberships', oldMem.id, { dateLeft: todayStr, reason: 'move' }, MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
      }
      if (newGroupId) {
        const newMem = MembershipEntity.create({ operationId, animalId, groupId: newGroupId, dateJoined: todayStr, reason: previousGroupId ? 'move' : 'initial' });
        add('animalGroupMemberships', newMem, MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
      }
      applyCompositeReductions(acceptedReductions, operationId);
      // OI-0094 entry #3: split both source (if any) and target (if any) groups' open windows.
      if (previousGroupId) maybeSplitForGroup(previousGroupId, todayStr);
      if (newGroupId) maybeSplitForGroup(newGroupId, todayStr);
      // OI-0090: moving an animal may empty the source group.
      if (previousGroupId) maybeShowEmptyGroupPrompt(previousGroupId);
    }
    animalSheet.close();
  } catch (err) { statusEl.appendChild(el('span', {}, [err.message])); }
}
