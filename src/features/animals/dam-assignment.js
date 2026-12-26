/** @file Assign an unassigned newborn to a dam, and the Field Mode babies picker.
 * Pure helpers take their data in. The write goes through one durable write and
 * the existing dam ↔ calving link (A1, Hs0, Sr0). The heifer prompt matches Record calving.
 */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { showToast } from '../../ui/toast.js';
import { getAll, getById, update, runDurableWrite } from '../../data/store.js';
import * as AnimalEntity from '../../entities/animal.js';
import { applyCalvingLinkSync } from './calving-sync.js';
import {
  deriveBullExposureIntervals,
  dueBandForFemale,
  toDateOnly,
} from '../../calcs/bull-exposure.js';
import { formatShortDate } from '../../utils/date-format.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { calendarDaysBetween } from '../../calcs/primitives/time.js';
import { animalDisplayName } from './animal-label.js';
import { isAnimalArchived } from '../cert/certification-helpers.js';

const NEWBORN_ROLES = new Set(['calf', 'lamb', 'kid', 'young']);
const CATTLE = new Set(['beef_cattle', 'dairy_cattle']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAM_WRAP = 'assign-dam-sheet-wrap';
const DAM_PANEL = 'assign-dam-sheet-panel';
const BABY_WRAP = 'assign-baby-sheet-wrap';
const BABY_PANEL = 'assign-baby-sheet-panel';

let damSheet = null;
let babySheet = null;

export function babySpecies(baby, classes) {
  if (!baby?.classId) return null;
  return (classes || []).find(c => c.id === baby.classId)?.species ?? null;
}

export function isUnassignedNewborn(animal, ctx = {}) {
  if (!animal) return false;
  if (ctx.operationId && animal.operationId !== ctx.operationId) return false;
  if (animal.isBulk === true) return false;
  if (animal.active === false || animal.cullDate || isAnimalArchived(animal)) return false;
  if (animal.damId) return false;
  const records = ctx.calvingRecords || [];
  if (records.some(r => r.calfId === animal.id)) return false;
  const classes = ctx.classes || ctx.animalClasses || [];
  const cls = classes.find(c => c.id === animal.classId);
  return !!(cls && NEWBORN_ROLES.has(cls.role));
}

function speciesMatches(babySpec, damSpec) {
  if (!babySpec || babySpec === 'other') return true;
  if (CATTLE.has(babySpec)) return CATTLE.has(damSpec);
  return damSpec === babySpec;
}

/** Eligible adult female for this baby. No-class dams need show-all unless the baby's species is unknown. */
export function isEligibleDam(dam, baby, ctx = {}, { showAll = false, speciesFilter = null } = {}) {
  if (!dam || !baby || dam.id === baby.id) return false;
  if (ctx.operationId && dam.operationId !== ctx.operationId) return false;
  if (dam.sex !== 'female' || dam.isBulk === true) return false;
  if (dam.active === false || dam.cullDate || isAnimalArchived(dam)) return false;
  const classes = ctx.classes || ctx.animalClasses || [];
  const cls = dam.classId ? classes.find(c => c.id === dam.classId) : null;
  if (cls && NEWBORN_ROLES.has(cls.role)) return false;
  const bSpec = babySpecies(baby, classes);
  const chipsApply = bSpec == null || bSpec === 'other';
  const filter = chipsApply && speciesFilter && speciesFilter !== 'all' ? speciesFilter : null;
  if (!cls) {
    if (filter) return false;
    if (bSpec == null) return true;
    return !!showAll;
  }
  if (bSpec && bSpec !== 'other' && !speciesMatches(bSpec, cls.species)) return false;
  if (filter && cls.species !== filter) return false;
  return true;
}

/** Nearest non-stillbirth calving day within 3 days of refDate. A tie keeps the later day. */
export function recentBirthDay(dam, records, refDate) {
  if (!dam?.id || !refDate) return null;
  let best = null;
  let bestDist = Infinity;
  for (const row of records || []) {
    if (row.damId !== dam.id || row.stillbirth === true) continue;
    const day = toDateOnly(row.calvedAt);
    if (!day) continue;
    const dist = Math.abs(calendarDaysBetween(refDate, day));
    if (!Number.isFinite(dist) || dist > 3) continue;
    if (best == null || dist < bestDist || (dist === bestDist && day > best)) {
      best = day;
      bestDist = dist;
    }
  }
  return best;
}

export function isLikelyDam(dam, baby, ctx, refDate, options = {}) {
  if (!isEligibleDam(dam, baby, ctx, { showAll: false, speciesFilter: options.speciesFilter || null })) return false;
  if (dam.confirmedBred === true) return true;
  return !!recentBirthDay(dam, ctx.calvingRecords, refDate);
}

function sortName(animal) {
  return String(animal?.tagNum || animal?.name || '');
}

function compareNatural(a, b) {
  return sortName(a).localeCompare(sortName(b), undefined, { numeric: true, sensitivity: 'base' });
}

function dueKey(dam, ctx) {
  const band = dueBandForFemale({
    animal: dam,
    animalClass: (ctx.classes || []).find(c => c.id === dam.classId) || null,
    intervals: ctx.intervals || [],
    breedingRecords: ctx.breedingRecords || [],
    calvingRecords: ctx.calvingRecords || [],
    farmSettings: ctx.farmSettings || null,
    asOfDate: ctx.asOfDate || getLocalTodayStr(),
  });
  return band.expectedCalving || band.earliestDue || null;
}

function compareLikely(a, b, ctx, refDate) {
  const rank = (dam) => (dam.confirmedBred === true ? 0 : (recentBirthDay(dam, ctx.calvingRecords, refDate) ? 1 : 2));
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  const da = dueKey(a, ctx);
  const db = dueKey(b, ctx);
  if (da && !db) return -1;
  if (!da && db) return 1;
  if (da && db && da !== db) return da.localeCompare(db);
  return compareNatural(a, b);
}

export function listDamCandidates({ baby, ctx, showAll = false, refDate, speciesFilter = null, search = '' }) {
  const eligible = (ctx.animals || []).filter(dam => isEligibleDam(dam, baby, ctx, { showAll: true, speciesFilter }));
  const likely = [];
  const others = [];
  for (const dam of eligible) {
    if (isLikelyDam(dam, baby, ctx, refDate, { speciesFilter })) likely.push(dam);
    else others.push(dam);
  }
  likely.sort((a, b) => compareLikely(a, b, ctx, refDate));
  others.sort(compareNatural);
  const autoShowAll = !showAll && likely.length === 0;
  const effectiveShowAll = showAll || autoShowAll;
  let dams = effectiveShowAll ? [...likely, ...others] : [...likely];
  const query = String(search || '').trim().toLowerCase();
  if (query) {
    dams = dams.filter(dam => `${dam.tagNum || ''} ${dam.eid || ''} ${dam.name || ''}`.toLowerCase().includes(query));
  }
  return { dams, likely, others, autoShowAll, showAll: effectiveShowAll };
}

export function damLabel(animal) {
  return animalDisplayName(animal);
}

function newbornWord(species) {
  if (species === 'beef_cattle' || species === 'dairy_cattle') return t('animal.nounCalf');
  if (species === 'sheep') return t('animal.nounLamb');
  if (species === 'goat') return t('animal.nounKid');
  return t('animal.nounNewborn');
}

export function babyLabel(baby, classes, { capital = false } = {}) {
  if (baby?.tagNum) return String(baby.tagNum);
  if (baby?.name) return String(baby.name);
  const word = newbornWord(babySpecies(baby, classes));
  return capital
    ? t('animal.assignDamUntaggedCap', { newborn: word })
    : t('animal.assignDamUntagged', { newborn: word });
}

export function eventWordForSpecies(species) {
  if (species === 'beef_cattle' || species === 'dairy_cattle') return t('animal.eventCalving');
  if (species === 'sheep') return t('animal.eventLambing');
  if (species === 'goat') return t('animal.eventKidding');
  return t('animal.eventBirth');
}

export function currentGroupName(animalId, memberships, groups) {
  const open = (memberships || []).filter(m => m.animalId === animalId && !m.dateLeft);
  if (!open.length) return t('animal.worksheetNoGroup');
  open.sort((a, b) => String(b.dateJoined || '').localeCompare(String(a.dateJoined || '')));
  const group = (groups || []).find(g => g.id === open[0].groupId);
  return group?.name || t('animal.worksheetNoGroup');
}

export function damStatusPhrase(dam, ctx, refDate) {
  const band = dueBandForFemale({
    animal: dam,
    animalClass: (ctx.classes || []).find(c => c.id === dam.classId) || null,
    intervals: ctx.intervals || [],
    breedingRecords: ctx.breedingRecords || [],
    calvingRecords: ctx.calvingRecords || [],
    farmSettings: ctx.farmSettings || null,
    asOfDate: ctx.asOfDate || getLocalTodayStr(),
  });
  if (dam.confirmedBred === true) {
    let phrase = t('animal.statusConfirmedBred');
    if (band.expectedCalving) phrase += ` · ${t('animal.statusDueOn', { date: formatShortDate(band.expectedCalving) })}`;
    else if (band.earliestDue && band.latestDue) {
      phrase += ` · ${t('animal.worksheetDueRange', {
        earliest: formatShortDate(band.earliestDue),
        latest: formatShortDate(band.latestDue),
      })}`;
    } else if (band.earliestDue) {
      phrase += ` · ${t('animal.worksheetDueOpen', { earliest: formatShortDate(band.earliestDue) })}`;
    }
    return phrase;
  }
  const gave = recentBirthDay(dam, ctx.calvingRecords, refDate);
  if (gave) return t('animal.statusGaveBirth', { date: formatShortDate(gave) });
  return t('animal.statusNotConfirmedBred');
}

export function defaultBirthDateFor(baby, today = getLocalTodayStr()) {
  const created = baby?.createdAt;
  if (!created) return today;
  const parsed = new Date(created);
  if (Number.isNaN(parsed.getTime())) return today;
  const local = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
  return local > today ? today : local;
}

function assignmentError({ baby, dam, birthDate, operationId, classes, animals, calvingRecords }) {
  const ctx = { operationId, classes, animals, calvingRecords };
  if (!baby || baby.operationId !== operationId || baby.damId || baby.active === false || baby.cullDate) {
    return t('animal.assignDamAlready');
  }
  if (!dam || !isEligibleDam(dam, baby, ctx, { showAll: true })) return t('animal.assignDamPickDam');
  if (!birthDate || !DATE_RE.test(birthDate)) return t('animal.assignDamBirthDateRequired');
  if (birthDate > getLocalTodayStr()) return t('animal.assignDamBirthDateFuture');
  if (dam.birthDate && DATE_RE.test(dam.birthDate) && birthDate < dam.birthDate) {
    return t('animal.assignDamBirthDateBeforeDam');
  }
  return null;
}

export function assignBabyToDam({ babyId, damId, birthDate, operationId }) {
  const animals = getAll('animals');
  const classes = getAll('animalClasses');
  const calvingRecords = getAll('animalCalvingRecords');
  const baby = animals.find(a => a.id === babyId) || null;
  const dam = animals.find(a => a.id === damId) || null;
  const opId = operationId || baby?.operationId;
  const effectiveBirth = baby?.birthDate || birthDate || '';
  const message = assignmentError({
    baby, dam, birthDate: effectiveBirth, operationId: opId, classes, animals, calvingRecords,
  });
  if (message) throw new Error(message);

  const oldBirth = baby.birthDate || null;
  const changes = { damId };
  if (!baby.birthDate) changes.birthDate = effectiveBirth;
  let syncResult = null;
  runDurableWrite(JSON.stringify([opId, 'assign-dam', crypto.randomUUID(), 1]), () => {
    update('animals', babyId, changes, AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    syncResult = applyCalvingLinkSync({
      before: { damId: null, birthDate: oldBirth },
      after: {
        id: babyId,
        damId,
        birthDate: effectiveBirth,
        sireAnimalId: baby.sireAnimalId ?? null,
        sireAiBullId: baby.sireAiBullId ?? null,
      },
      operationId: opId,
      confirmDeleteHandler: null,
    });
    if (syncResult?.then) throw new Error(t('animal.assignDamPickDam'));
    const ok = syncResult?.action === 'create'
      || (syncResult?.action === 'noop' && syncResult?.reason === 'already-exists');
    if (!ok) throw new Error(t('animal.assignDamPickDam'));
    return babyId;
  });

  const damClass = classes.find(c => c.id === dam.classId);
  if (damClass?.role === 'heifer') {
    const cow = getAll('animalClasses').find(c => c.role === 'cow' && c.species === damClass.species);
    if (cow && window.confirm(t('health.calvingReassignPrompt'))) {
      update('animals', dam.id, { classId: cow.id }, AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    }
  }
  return { babyId, action: syncResult.action, calvingRecordId: syncResult.calvingRecordId };
}

function loadCtx(operationId) {
  const animals = getAll('animals');
  const classes = getAll('animalClasses');
  const memberships = getAll('animalGroupMemberships');
  return {
    operationId,
    animals,
    classes,
    calvingRecords: getAll('animalCalvingRecords'),
    memberships,
    groups: getAll('groups'),
    breedingRecords: getAll('animalBreedingRecords'),
    farmSettings: getAll('farmSettings')[0] || null,
    intervals: deriveBullExposureIntervals({
      animals,
      animalClasses: classes,
      memberships,
      eventGroupWindows: getAll('eventGroupWindows'),
      cattleOnly: false,
    }),
  };
}

export function damSpeciesChipKeys(classes) {
  const present = new Set((classes || []).map(c => c.species));
  return ['beef_cattle', 'dairy_cattle', 'sheep', 'goat'].filter(s => present.has(s));
}

export function babySpeciesChipKeys(classes) {
  const present = new Set((classes || []).map(c => c.species));
  const keys = [];
  if ([...present].some(s => CATTLE.has(s))) keys.push('cattle');
  if (present.has('sheep')) keys.push('sheep');
  if (present.has('goat')) keys.push('goat');
  return keys;
}

function chipLabel(key) {
  if (key === 'all') return t('animal.filter.all');
  if (key === 'cattle') return t('animal.chipCattle');
  if (key === 'goat') return t('animal.chipGoats');
  if (key === 'sheep') return t('animal.species.sheep');
  return t(`animal.species.${key}`);
}

function compareBabies(a, b) {
  const da = a.birthDate || '';
  const db = b.birthDate || '';
  if (da && !db) return -1;
  if (!da && db) return 1;
  if (da !== db) return db.localeCompare(da);
  return compareNatural(a, b);
}

export function listUnassignedBabies({ animals, classes, calvingRecords, operationId, speciesKey = 'all' }) {
  const ctx = { operationId, classes, calvingRecords };
  let list = (animals || []).filter(animal => isUnassignedNewborn(animal, ctx));
  if (speciesKey === 'cattle') list = list.filter(animal => CATTLE.has(babySpecies(animal, classes)));
  else if (speciesKey === 'sheep') list = list.filter(animal => babySpecies(animal, classes) === 'sheep');
  else if (speciesKey === 'goat') list = list.filter(animal => babySpecies(animal, classes) === 'goat');
  list.sort(compareBabies);
  return list;
}

function ensureDamSheet() {
  ensureSheetDOM({
    wrapId: DAM_WRAP,
    panelId: DAM_PANEL,
    zIndex: 230,
    wrapTestId: 'assign-dam-sheet',
    panelStyle: { maxHeight: 'min(92dvh, 92vh)', overflowY: 'auto' },
    onBackdropClick: () => damSheet?.close(),
  });
  if (!damSheet) damSheet = new Sheet(DAM_WRAP);
}

function ensureBabySheet() {
  ensureSheetDOM({
    wrapId: BABY_WRAP,
    panelId: BABY_PANEL,
    zIndex: 220,
    wrapTestId: 'assign-baby-sheet',
    panelStyle: { maxHeight: 'min(92dvh, 92vh)', overflowY: 'auto' },
    onBackdropClick: () => babySheet?.close(),
  });
  if (!babySheet) babySheet = new Sheet(BABY_WRAP);
}

function showAssignedToast(babyId, damId) {
  const classes = getAll('animalClasses');
  const baby = getById('animals', babyId);
  const dam = getById('animals', damId);
  if (!baby || !dam) return;
  showToast(t('animal.assignDamDone', {
    baby: babyLabel(baby, classes),
    dam: damLabel(dam),
    event: eventWordForSpecies(babySpecies(dam, classes)),
    date: formatShortDate(baby.birthDate),
  }), 'assign-dam-toast');
}

export function openAssignDamSheet(baby, options = {}) {
  ensureDamSheet();
  const panel = document.getElementById(DAM_PANEL);
  if (!panel || !baby) return;
  clear(panel);
  const opId = options.operationId || baby.operationId;
  let search = '';
  let showAll = false;
  let selectedId = null;
  let speciesFilter = 'all';
  const classesNow = () => getAll('animalClasses');
  const spec = babySpecies(baby, classesNow());

  panel.appendChild(el('div', { className: 'sheet-handle' }));
  panel.appendChild(el('h2', { style: { fontSize: '18px', margin: '0 0 4px' } }, [
    t('animal.assignDamTitle', { baby: babyLabel(baby, classesNow()) }),
  ]));
  panel.appendChild(el('div', { style: { fontSize: '13px', color: 'var(--text2)', marginBottom: '8px' } }, [
    baby.birthDate
      ? t('animal.assignDamBorn', { date: formatShortDate(baby.birthDate) })
      : t('animal.assignDamNoBirthDate'),
  ]));

  let birthInput = null;
  if (!baby.birthDate) {
    birthInput = el('input', {
      type: 'date',
      value: defaultBirthDateFor(baby),
      max: getLocalTodayStr(),
      'data-testid': 'assign-dam-birth-date',
    });
    panel.appendChild(el('div', { className: 'field' }, [
      el('label', {}, [t('animal.birthDateShort')]),
      birthInput,
    ]));
  }

  const speciesRow = el('div', { className: 'agc-chips', 'data-testid': 'assign-dam-species-row' });
  const searchInput = el('input', {
    type: 'search',
    placeholder: t('animal.assignDamSearch'),
    'data-testid': 'assign-dam-search',
  });
  const noneNote = el('p', {
    className: 'form-hint',
    'data-testid': 'assign-dam-none-likely',
    style: { display: 'none' },
  }, [t('animal.assignDamNoneLikely')]);
  const list = el('div', { 'data-testid': 'assign-dam-list' });
  const showAllBox = el('input', { type: 'checkbox', 'data-testid': 'assign-dam-show-all' });
  const inline = el('p', { className: 'form-hint', 'data-testid': 'assign-dam-note' });
  const errEl = el('div', { className: 'auth-error', 'data-testid': 'assign-dam-error' });
  const confirmBtn = el('button', {
    type: 'button',
    className: 'btn btn-teal',
    'data-testid': 'assign-dam-confirm',
    disabled: true,
  }, [t('animal.assignDamConfirm')]);

  function refDate() {
    if (baby.birthDate) return baby.birthDate;
    const value = birthInput?.value;
    if (value && DATE_RE.test(value)) return value;
    return getLocalTodayStr();
  }
  function effectiveDate() {
    if (baby.birthDate) return baby.birthDate;
    const value = birthInput?.value;
    if (value && DATE_RE.test(value)) return value;
    return defaultBirthDateFor(baby);
  }

  function refresh() {
    const ctx = loadCtx(opId);
    const probe = listDamCandidates({
      baby, ctx, showAll, refDate: refDate(), speciesFilter, search: '',
    });
    if (probe.autoShowAll) showAll = true;
    showAllBox.checked = showAll;
    noneNote.style.display = probe.likely.length === 0 ? '' : 'none';
    const shown = listDamCandidates({
      baby, ctx, showAll, refDate: refDate(), speciesFilter, search,
    });
    if (selectedId && !shown.dams.some(dam => dam.id === selectedId)) selectedId = null;
    clear(speciesRow);
    if (spec == null) {
      const keys = ['all', ...damSpeciesChipKeys(ctx.classes)];
      if (keys.length > 1) {
        for (const key of keys) {
          speciesRow.appendChild(el('button', {
            type: 'button',
            className: `agc-chip${speciesFilter === key ? ' active' : ''}`,
            'data-testid': `assign-dam-species-${key}`,
            onClick: () => { speciesFilter = key; refresh(); },
          }, [chipLabel(key)]));
        }
      }
    }
    clear(list);
    for (const dam of shown.dams) {
      const cls = ctx.classes.find(c => c.id === dam.classId);
      list.appendChild(el('button', {
        type: 'button',
        className: selectedId === dam.id ? 'btn btn-teal' : 'btn btn-outline',
        'data-testid': `assign-dam-option-${dam.id}`,
        style: { display: 'block', width: '100%', textAlign: 'left', marginBottom: '4px' },
        onClick: () => { selectedId = dam.id; refresh(); },
      }, [
        `${damLabel(dam)} · ${cls?.name || t('animal.noClass')} · ${currentGroupName(dam.id, ctx.memberships, ctx.groups)}`,
        el('div', {}, [damStatusPhrase(dam, ctx, refDate())]),
      ]));
    }
    clear(inline);
    const picked = shown.dams.find(dam => dam.id === selectedId);
    if (picked && picked.confirmedBred !== true && !recentBirthDay(picked, ctx.calvingRecords, refDate())) {
      inline.appendChild(document.createTextNode(t('animal.assignDamNotBredNote', {
        dam: damLabel(picked),
        date: formatShortDate(effectiveDate()),
      })));
    }
    confirmBtn.disabled = !selectedId;
  }

  searchInput.addEventListener('input', () => { search = searchInput.value; refresh(); });
  showAllBox.addEventListener('change', () => { showAll = showAllBox.checked; refresh(); });
  birthInput?.addEventListener('change', () => refresh());
  confirmBtn.addEventListener('click', () => {
    errEl.textContent = '';
    try {
      assignBabyToDam({
        babyId: baby.id,
        damId: selectedId,
        birthDate: effectiveDate(),
        operationId: opId,
      });
      showAssignedToast(baby.id, selectedId);
      damSheet.close();
      options.onSuccess?.();
    } catch (err) {
      errEl.textContent = err?.message || t('animal.assignDamPickDam');
      refresh();
    }
  });

  if (spec == null) panel.appendChild(speciesRow);
  panel.appendChild(searchInput);
  panel.appendChild(noneNote);
  panel.appendChild(list);
  panel.appendChild(el('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', margin: '8px 0' } }, [
    showAllBox,
    t('animal.assignDamShowAll'),
  ]));
  panel.appendChild(inline);
  panel.appendChild(errEl);
  const footer = el('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } });
  if (options.showBack) {
    footer.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'assign-dam-back',
      onClick: () => { damSheet.close(); options.onBack?.(); },
    }, [t('action.back')]));
  }
  footer.appendChild(confirmBtn);
  footer.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-outline',
    onClick: () => damSheet.close(),
  }, [t('action.cancel')]));
  panel.appendChild(footer);
  refresh();
  damSheet.open();
}

export function openAssignBabySheet(options = {}) {
  ensureBabySheet();
  const panel = document.getElementById(BABY_PANEL);
  if (!panel) return;
  clear(panel);
  const opId = options.operationId || getAll('operations')[0]?.id || null;
  let speciesKey = options.speciesKey || 'all';
  panel.appendChild(el('div', { className: 'sheet-handle' }));
  panel.appendChild(el('h2', { style: { fontSize: '18px', margin: '0 0 8px' } }, [t('fieldMode.assignBabyTitle')]));
  const speciesRow = el('div', { className: 'agc-chips', 'data-testid': 'assign-baby-species-row' });
  const list = el('div', { 'data-testid': 'assign-baby-list' });
  const empty = el('p', { className: 'form-hint', 'data-testid': 'assign-baby-empty' }, [t('fieldMode.assignBabyNone')]);
  panel.appendChild(speciesRow);
  panel.appendChild(empty);
  panel.appendChild(list);
  panel.appendChild(el('div', { style: { marginTop: '8px' } }, [
    el('button', {
      type: 'button',
      className: 'btn btn-outline',
      onClick: () => babySheet.close(),
    }, [t('action.cancel')]),
  ]));

  function refresh() {
    const ctx = loadCtx(opId);
    const keys = babySpeciesChipKeys(ctx.classes);
    clear(speciesRow);
    if (keys.length > 1) {
      for (const key of ['all', ...keys]) {
        speciesRow.appendChild(el('button', {
          type: 'button',
          className: `agc-chip${speciesKey === key ? ' active' : ''}`,
          'data-testid': `assign-baby-species-${key}`,
          onClick: () => { speciesKey = key; refresh(); },
        }, [chipLabel(key)]));
      }
    }
    const babies = listUnassignedBabies({ ...ctx, speciesKey });
    empty.style.display = babies.length ? 'none' : '';
    clear(list);
    for (const baby of babies) {
      const cls = ctx.classes.find(c => c.id === baby.classId);
      const born = baby.birthDate
        ? t('animal.assignDamBorn', { date: formatShortDate(baby.birthDate) })
        : t('animal.assignDamNoBirthDate');
      list.appendChild(el('button', {
        type: 'button',
        className: 'btn btn-outline',
        'data-testid': `assign-baby-option-${baby.id}`,
        style: { display: 'block', width: '100%', textAlign: 'left', marginBottom: '4px' },
        onClick: () => openAssignDamSheet(baby, {
          showBack: true,
          operationId: opId,
          onSuccess: () => {
            const left = listUnassignedBabies({ ...loadCtx(opId), speciesKey: 'all' });
            if (left.length) refresh();
            else babySheet.close();
          },
        }),
      }, [
        `${babyLabel(baby, ctx.classes, { capital: true })} · ${cls?.name || t('animal.noClass')} · ${currentGroupName(baby.id, ctx.memberships, ctx.groups)}`,
        el('div', {}, [born]),
      ]));
    }
  }

  refresh();
  babySheet.open();
}
