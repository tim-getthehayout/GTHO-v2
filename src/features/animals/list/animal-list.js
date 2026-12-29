import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { isCertificationCaptureReleased } from '../../../data/schema-release.js';
import { getAll, resolveGroupCurrentPlacement } from '../../../data/store.js';
import { display } from '../../../utils/units.js';
import { openWeightSheet } from '../../health/weight.js';
import { openBcsSheet } from '../../health/bcs.js';
import { openTreatmentSheet } from '../../health/treatment.js';
import { openBreedingSheet } from '../../health/breeding.js';
import { renderLactationChip, renderDryOffButton, renderLotLactationChip, renderLambingButton, renderLotWeanButton } from '../lactation-ui.js';
import { animalDisplayName } from '../animal-label.js';
import { isRecheckFemale } from '../preg-worksheet.js';
import { animalHeadCount, latestWeightForAnimal } from '../../../calcs/window-helpers.js';
import {
  deriveBullExposureIntervals,
  pregnancyCheckAnimalIds,
  dueBandForFemale,
  hasConfirmedBredDateMissing,
} from '../../../calcs/bull-exposure.js';
import { assessOpenAnimal } from '../../assistant/farm-reads.js';
import { getLocalTodayStr } from '../../../utils/date-utils.js';
import { isAnimalArchived, formatStandardsList } from '../../cert/certification-helpers.js';
import { disqualifiedBadge, archivedBadge } from '../../cert/certification-fields.js';
import {
  selectedGroupIds,
  cullsSelected,
  selectedStatuses,
  missingWeightFilter,
  searchQuery,
  showArchivedAnimals,
  sortColumn,
  sortAsc,
  setSelectedGroupIds,
  setCullsSelected,
  setShowArchivedAnimals,
  setSortColumn,
  setSortAsc,
} from '../state/animals-state.js';
import { openAnimalSheet } from '../forms/animal-sheet.js';

export function createAnimalList(visit) {
  const { operationId, farmId, unitSys, showingWrap, animalListWrap, animalsAfterGroupsFilter, animalsAfterSpeciesFilter, animalsAfterClassFilter, viewPoolForMissingWeight, animalHasMissingWeight, recheckStatusActive, clearIncludeRechecksIfHidden, pruneChildFilters, refreshBatchWeightsButton, filteredCountLabel } = visit;
  function renderAll() { return visit.renderAll(); }

  function renderAnimalList() {
    const scrollTop = animalListWrap.scrollTop;
    // Keep one status node so a list refresh announces only when the words change.
    const existingCount = animalListWrap.querySelector('[data-testid="animals-filtered-count"]');
    if (existingCount) existingCount.remove();
    clear(animalListWrap);

    const memberships = getAll('animalGroupMemberships').filter(m => !m.dateLeft);
    const classes = getAll('animalClasses');
    const groups = getAll('groups');
    const weightRecords = getAll('animalWeightRecords');

    // Cascade: groups → species → class → missing-weight → status → search.
    const todayStr = getLocalTodayStr();
    let filtered = animalsAfterGroupsFilter();
    filtered = animalsAfterSpeciesFilter(filtered);
    filtered = animalsAfterClassFilter(filtered);
    if (missingWeightFilter) {
      filtered = filtered.filter(a => animalHasMissingWeight(a.id, weightRecords, todayStr));
    }

    // Exposure derive (compute-on-read) for Pregnancy Check + due bands.
    const allMembershipsHistory = getAll('animalGroupMemberships');
    const eventGroupWindows = getAll('eventGroupWindows');
    const calvingRecords = getAll('animalCalvingRecords');
    const animalLactationPeriods = getAll('animalLactationPeriods');
    const lactCtx = { calvingRecords, animalLactationPeriods, animals: getAll('animals'), animalClasses: classes };
    const breedingRecords = getAll('animalBreedingRecords');
    const farmSettings = getAll('farmSettings')[0] || null;
    const exposureIntervals = deriveBullExposureIntervals({
      animals: getAll('animals'),
      animalClasses: classes,
      memberships: allMembershipsHistory,
      eventGroupWindows,
      cattleOnly: false,
    });
    const pregCheckIds = selectedStatuses.has('pregnancy_check')
      ? pregnancyCheckAnimalIds({
        animals: getAll('animals'),
        animalClasses: classes,
        intervals: exposureIntervals,
        calvingRecords,
        farmSettings,
      })
      : null;

    // Status filter. Pregnancy Check → D0 set (does not require Open).
    // Pregnancy Check mutually exclusive with Confirmed bred (enforced on click).
    // Open uses assessOpenAnimal (B0-extend: cow/heifer/ewe/doe).
    // Rechecks are added here, before search, and never duplicate an id.
    const preStatus = filtered.slice();
    clearIncludeRechecksIfHidden();
    const recheckMarkedIds = new Set();
    if (selectedStatuses.size > 0) {
      filtered = filtered.filter(a => {
        if (selectedStatuses.has('pregnancy_check')) {
          return pregCheckIds.has(a.id);
        }
        const isBred = a.confirmedBred === true;
        if (selectedStatuses.has('confirmed_bred') && isBred) return true;
        if (selectedStatuses.has('open')) {
          const cls = classes.find(c => c.id === a.classId);
          const open = assessOpenAnimal(a, cls);
          return open.state === 'known' && open.value === true;
        }
        return false;
      });
    }

    if (visit.includeRechecks && recheckStatusActive()) {
      const allAnimals = getAll('animals');
      const seen = new Set(filtered.map(a => a.id));
      for (const animal of preStatus) {
        if (!isRecheckFemale(animal, { classes, animals: allAnimals, calvingRecords })) continue;
        recheckMarkedIds.add(animal.id);
        if (!seen.has(animal.id)) {
          filtered.push(animal);
          seen.add(animal.id);
        }
      }
    }

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(a => {
        const tag = (a.tagNum || '').toLowerCase();
        const eid = (a.eid || '').toLowerCase();
        const name = (a.name || '').toLowerCase();
        const cls = a.classId ? (classes.find(c => c.id === a.classId)?.name || '').toLowerCase() : '';
        return tag.includes(q) || eid.includes(q) || name.includes(q) || cls.includes(q);
      });
    }

    // Build lookup maps
    const membershipMap = new Map();
    for (const m of memberships) { if (!membershipMap.has(m.animalId)) membershipMap.set(m.animalId, m); }
    const latestWeightMap = new Map();
    for (const w of weightRecords) {
      if (!w.animalId || latestWeightMap.has(w.animalId)) continue;
      const latest = latestWeightForAnimal(weightRecords, w.animalId, todayStr);
      if (latest) latestWeightMap.set(w.animalId, latest);
    }

    // Sort
    filtered.sort((a, b) => {
      let va, vb;
      if (sortColumn === 'tag') { va = a.tagNum || a.name || ''; vb = b.tagNum || b.name || ''; }
      else if (sortColumn === 'class') { va = classes.find(c => c.id === a.classId)?.name || ''; vb = classes.find(c => c.id === b.classId)?.name || ''; }
      else if (sortColumn === 'group') {
        const ga = membershipMap.get(a.id)?.groupId; const gb = membershipMap.get(b.id)?.groupId;
        va = ga ? (groups.find(g => g.id === ga)?.name || '') : ''; vb = gb ? (groups.find(g => g.id === gb)?.name || '') : '';
      } else if (sortColumn === 'weight') {
        va = latestWeightMap.get(a.id)?.weightKg ?? 0; vb = latestWeightMap.get(b.id)?.weightKg ?? 0;
        return sortAsc ? va - vb : vb - va;
      }
      va = String(va).toLowerCase(); vb = String(vb).toLowerCase();
      return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
    });

    visit.visibleAnimalIds = filtered.map(a => a.id);
    visit.visibleRecheckIds = filtered.filter(a => recheckMarkedIds.has(a.id)).map(a => a.id);
    const visibleRecheckSet = new Set(visit.visibleRecheckIds);

    const countText = filteredCountLabel(filtered, viewPoolForMissingWeight());
    const countEl = existingCount || el('div', {
      'data-testid': 'animals-filtered-count',
      role: 'status',
      'aria-live': 'polite',
      style: {
        fontSize: '13px',
        color: 'var(--text2)',
        margin: '0 0 6px',
        fontWeight: 'normal',
        whiteSpace: 'normal',
        maxWidth: '100%',
      },
    });
    if (countEl.textContent !== countText) countEl.textContent = countText;
    animalListWrap.appendChild(countEl);
    refreshBatchWeightsButton(filtered.filter(a => a.active !== false && !isAnimalArchived(a)));

    // Sort header
    function sortEl(label, col) {
      const isActive = sortColumn === col;
      return el('span', {
        style: { cursor: 'pointer', color: isActive ? 'var(--green)' : 'var(--text2)', fontWeight: isActive ? '600' : '400' },
        onClick: () => { if (sortColumn === col) setSortAsc(!sortAsc); else { setSortColumn(col); setSortAsc(true); } renderAnimalList(); },
      }, [label + (isActive ? (sortAsc ? ' \u2191' : ' \u2193') : '')]);
    }

    if (isCertificationCaptureReleased()) {
      animalListWrap.appendChild(el('label', {
        style: { display: 'flex', alignItems: 'center', gap: '8px', margin: '4px 0 8px', fontSize: '13px' },
      }, [
        el('input', {
          type: 'checkbox',
          'data-testid': 'animals-show-archived',
          checked: showArchivedAnimals,
          onChange: (event) => {
            setShowArchivedAnimals(!!event.target.checked);
            renderAll();
          },
        }),
        t('cert.showArchived'),
      ]));
    }

    animalListWrap.appendChild(el('div', { style: { display: 'flex', gap: '10px', padding: '4px 0 6px', borderBottom: '0.5px solid var(--border)', fontSize: '11px' } }, [
      el('div', { style: { width: '22px', flexShrink: '0' } }),
      el('div', { style: { flex: '1' } }, [sortEl('Tag / ID', 'tag'), ' \u00B7 ', sortEl('Class', 'class'), ' \u00B7 ', sortEl('Group', 'group')]),
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [sortEl('Weight', 'weight')]),
    ]));

    if (!filtered.length) {
      animalListWrap.appendChild(el('div', { className: 'empty' }, ['No animals match this filter']));
      animalListWrap.scrollTop = scrollTop;
      return;
    }

    // Animal rows
    for (const animal of filtered) {
      const mem = membershipMap.get(animal.id);
      const grp = mem ? groups.find(g => g.id === mem.groupId) : null;
      const cls = animal.classId ? classes.find(c => c.id === animal.classId) : null;
      const latestW = latestWeightMap.get(animal.id);
      const weightDisplay = latestW?.weightKg ? display(latestW.weightKg, 'weight', unitSys, 0) : '—';
      const missingWeight = animalHasMissingWeight(animal.id, weightRecords, todayStr);
      const isCulled = animal.active === false;

      // Location badge — inherit the group's current placement (OI-0205)
      let locBadge = null;
      if (grp) {
        const animalPlacement = resolveGroupCurrentPlacement(grp.id);
        if (animalPlacement.placed && animalPlacement.displayName) {
          locBadge = el('span', { className: 'badge bt', style: { fontSize: '10px' } }, [animalPlacement.displayName]);
        }
      }

      // OI-0093: no checkbox column; row's Edit button is the primary per-animal action.
      const row = el('div', {
        'data-testid': `animal-row-${animal.id}`,
        style: { padding: '8px 0', borderBottom: '0.5px solid var(--border)', opacity: isCulled ? '0.5' : '1' },
      }, [
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, [
          el('div', { style: { flex: '1', minWidth: '0', cursor: 'pointer' }, onClick: () => openAnimalSheet(animal, operationId, farmId) }, [
            el('div', { style: { fontSize: '13px', fontWeight: '600' } }, [
              animalDisplayName(animal), ' ',
              visibleRecheckSet.has(animal.id)
                ? el('span', {
                  className: 'animal-recheck-badge',
                  'data-testid': `animal-recheck-${animal.id}`,
                }, [t('animal.recheckLabel')])
                : null,
              el('span', { style: { fontSize: '11px', color: 'var(--text2)', fontWeight: '400' } }, [animal.sex === 'female' ? '\u2640' : '\u2642']),
              animal.isBulk ? el('span', { style: { fontSize: '11px', color: 'var(--text2)', fontWeight: '400' } }, [` ${animalHeadCount(animal)} head`]) : null,
              (isCertificationCaptureReleased() && animal.disqualifiedStandards?.length)
                ? disqualifiedBadge(formatStandardsList(animal.disqualifiedStandards), `animal-disqualified-badge-${animal.id}`)
                : null,
              isAnimalArchived(animal) ? archivedBadge(`animal-archived-badge-${animal.id}`) : null,
              locBadge ? [' ', locBadge] : null,
              renderLactationChip(animal, todayStr, lactCtx),
              renderLotLactationChip(animal, todayStr, lactCtx),
            ].flat().filter(Boolean)),
            el('div', { style: { fontSize: '11px', color: 'var(--text2)' } }, [
              `${animal.isBulk ? 'Group composite \u00B7 ' : ''}${cls?.name || 'No class'} \u00B7 ${grp?.name || 'No group'}`,
            ]),
            missingWeight
              ? el('div', {
                style: { marginTop: '3px' },
                'data-testid': `animal-missing-weight-${animal.id}`,
              }, [
                el('span', {
                  className: 'badge badge-amber',
                  style: { fontSize: '10px' },
                }, [t('animal.missingWeightIndicator') || 'Missing weight']),
              ])
              : null,
            (() => {
              const showDue = selectedStatuses.has('pregnancy_check')
                || animal.confirmedBred === true
                || exposureIntervals.some(r => r.femaleId === animal.id && r.includeInView);
              if (!showDue && !hasConfirmedBredDateMissing(animal)) return null;
              const band = dueBandForFemale({
                animal,
                animalClass: cls,
                intervals: exposureIntervals,
                breedingRecords,
                calvingRecords,
                farmSettings,
              });
              const bits = [];
              if (hasConfirmedBredDateMissing(animal)) {
                bits.push(t('animal.confirmedBredDateMissing'));
              } else if (band.confirmedOn) {
                bits.push(t('animal.confirmedOn', { date: band.confirmedOn }));
              }
              if (band.expectedCalving) {
                bits.push(t('animal.expectedCalving', { date: band.expectedCalving }));
              }
              if (band.earliestDue || band.latestDue) {
                const dueLabel = band.latestDue
                  ? `${band.earliestDue || '—'} – ${band.latestDue}`
                  : `${band.earliestDue || '—'} – …`;
                bits.push(t('animal.dueBand', { range: dueLabel }));
              }
              if (band.missingExposure) {
                bits.push(t('animal.dueMissingExposure') || 'No exposure in view');
              } else if (band.ambiguousExposure) {
                bits.push(t('animal.dueAmbiguousExposure') || 'Ambiguous exposure');
              }
              if (band.missingCalving && (animal.confirmedBred === true || selectedStatuses.has('pregnancy_check'))) {
                bits.push(t('animal.dueMissingCalving') || 'No calving record');
              }
              if (!bits.length) return null;
              return el('div', {
                style: { fontSize: '11px', color: 'var(--green)', marginTop: '2px' },
                'data-testid': `animal-due-${animal.id}`,
              }, [bits.join(' · ')]);
            })(),
          ]),
          el('div', { style: { textAlign: 'right', flexShrink: '0' } }, [
            el('div', { style: { fontSize: '13px', fontWeight: '600' } }, [weightDisplay]),
          ]),
        ]),
        // Quick-action buttons
        el('div', { style: { display: 'flex', gap: '5px', marginTop: '5px', flexWrap: 'wrap' } }, [
          el('button', { className: 'btn btn-outline btn-xs', onClick: () => openAnimalSheet(animal, operationId, farmId) }, ['Edit']),
          el('button', { className: 'btn btn-outline btn-xs', onClick: () => openWeightSheet(animal, operationId) }, ['\u2696 Weight']),
          animal.isBulk ? null : el('button', { className: 'btn btn-outline btn-xs', onClick: () => openTreatmentSheet(animal, operationId) }, ['\uD83D\uDC89 Treatment']),
          !animal.isBulk && animal.sex === 'female' ? el('button', { className: 'btn btn-outline btn-xs', onClick: () => openBreedingSheet(animal, operationId) }, ['\u2640 Breeding']) : null,
          renderDryOffButton(animal, todayStr, lactCtx),
          renderLambingButton(animal, todayStr),
          renderLotWeanButton(animal, todayStr, lactCtx),
          animal.isBulk ? null : el('button', { className: 'btn btn-outline btn-xs', onClick: () => openBcsSheet(animal, operationId) }, ['\uD83D\uDCCA BCS']),
        ].filter(Boolean)),
      ]);

      animalListWrap.appendChild(row);
    }

    animalListWrap.scrollTop = scrollTop;
  }

  /** #532 Sl1: "Showing: …" with Clear, only while a group or Culls filter is on. Names are text nodes. */
  function renderShowingLine() {
    clear(showingWrap);
    if (!cullsSelected && selectedGroupIds.size === 0) return;
    const names = cullsSelected
      ? (t('animal.cullsChip') || 'Culls')
      : getAll('groups').filter(g => !g.archivedAt && selectedGroupIds.has(g.id)).map(g => g.name).join(', ');
    showingWrap.appendChild(el('div', {
      className: 'animals-showing-line',
      'data-testid': 'animals-showing-line',
      role: 'status',
      style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', margin: '0 0 8px', fontSize: '13px' },
    }, [
      el('span', {}, [`${t('animal.filterShowing') || 'Showing:'} `, names]),
      el('button', {
        className: 'btn btn-outline btn-xs',
        'data-testid': 'animals-showing-clear',
        onClick: () => {
          setSelectedGroupIds(new Set());
          setCullsSelected(false);
          pruneChildFilters();
          renderAll();
        },
      }, [t('animal.filterShowingClear') || 'Clear']),
    ]));
  }

  return { renderAnimalList, renderShowingLine };
}
