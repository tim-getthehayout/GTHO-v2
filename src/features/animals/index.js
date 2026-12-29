/** @file Animals screen — V1 parity rebuild. Single-page layout: filter chips, groups, animal list, sheets. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { isCertificationCaptureReleased } from '../../data/schema-release.js';
import { getAll, remove, subscribe, getActiveFarmId, reactivateGroup, resolveGroupCurrentPlacement, isCurrentUserOwnerOrAdmin } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { display } from '../../utils/units.js';
import { openWeightSheet, renderWeightSheetMarkup } from '../health/weight.js';
import { openBcsSheet, renderBcsSheetMarkup } from '../health/bcs.js';
import { openTreatmentSheet, renderTreatmentSheetMarkup } from '../health/treatment.js';
import { openBreedingSheet, renderBreedingSheetMarkup } from '../health/breeding.js';
import { renderHeatSheetMarkup } from '../health/heat.js';
import { renderCalvingSheetMarkup } from '../health/calving.js';
import { renderLactationChip, renderDryOffButton, renderLotLactationChip, renderLambingButton, renderLotWeanButton } from './lactation-ui.js';
import { openCullFromGroupCard, livingCompositesInGroup } from './cull-sheet.js';
import { animalDisplayName } from './animal-label.js';
import { openAssignBabySheet } from './dam-assignment.js';
import { openRecordBirthSheet } from './birth-flow.js';
import { openPregWorksheet, isRecheckFemale } from './preg-worksheet.js';
import { animalHeadCount, latestWeightForAnimal } from '../../calcs/window-helpers.js';
import {
  deriveBullExposureIntervals,
  pregnancyCheckAnimalIds,
  formatPregCheckProtocolSummaryForFilter,
  dueBandForFemale,
  hasConfirmedBredDateMissing,
} from '../../calcs/bull-exposure.js';
import { assessOpenAnimal } from '../assistant/farm-reads.js';
import { arePregCheckSettingsReleased } from '../settings/preg-check-settings.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { isUnweanedAdgReleased, isWeightRefreshRunsReleased } from '../../data/schema-release.js';
import { isAnimalArchived, formatStandardsList } from '../cert/certification-helpers.js';
import { disqualifiedBadge, archivedBadge } from '../cert/certification-fields.js';
import { openUnweanedAdgSheet } from './unweaned-adg-sheet.js';
import { openAnimalsPastRefreshSheet } from './refresh-past-weights-sheet.js';
import { openGroupSheet } from './groups/group-sheet.js';
import { openSplitGroupSheet } from './groups/split-group-sheet.js';
import { openClassesManager } from './managers/classes-manager.js';
import { openTreatmentsManager } from './managers/treatments-manager.js';
import { openAISiresManager } from './managers/ai-sires-manager.js';
import { openGroupWeightsSheet } from './weights/group-weights-sheet.js';
import { openPregCheckSettingsDialog } from './reproduction/preg-check-settings-dialog.js';
import { openAnimalSheet } from './forms/animal-sheet.js';

export { openGroupSheet };
export { openClassesManager };
export { findAnimalChildRecords } from './detail/animal-removal.js';
export { openAnimalSheet };

// ─── State ──────────────────────────────────────────────────────────────
let unsubs = [];
/** @type {Set<string>} live group ids multi-select OR. Empty + !cullsSelected = All. */
let selectedGroupIds = new Set();
/** Culls exclusive with All and every live group. */
let cullsSelected = false;
/** @type {Set<string>} species keys multi-select OR. Empty = All (no species filter). */
let selectedSpecies = new Set();
/** @type {Set<string>} multi-select class filter (OR). Empty = inactive. */
let selectedClassIds = new Set();
/** @type {Set<'open'|'confirmed_bred'|'pregnancy_check'>} status multi-select. Empty = inactive. */
let selectedStatuses = new Set();
/** Missing-weight filter (AND). Cleared when pool has none or Reset. */
let missingWeightFilter = false;
let searchQuery = '';
let showArchivedGroups = false;  // OI-0090 / SP-11 Part 4
/** Session-only. Lists archived animals on the Animals screen once capture is released. */
let showArchivedAnimals = false;
let sortColumn = 'tag';
let sortAsc = true;

// ─── Main Entry ─────────────────────────────────────────────────────────

export function renderAnimalsScreen(container) {
  unsubs.forEach(fn => fn());
  unsubs = [];
  // Visit-local. A new visit starts unchecked. Not stored.
  let includeRechecks = false;
  let visibleAnimalIds = [];
  let visibleRecheckIds = [];

  const operations = getAll('operations');
  const farms = getAll('farms');
  if (!operations.length || !farms.length) {
    container.appendChild(el('div', { className: 'empty' }, [t('error.generic')]));
    return;
  }
  const operationId = operations[0].id;
  const farmId = getActiveFarmId() || farms[0].id;
  const unitSys = getUnitSystem();

  // ── Containers ──
  const filterWrap = el('div', { className: 'agc-wrap' });
  const adgConfirm = isUnweanedAdgReleased()
    ? el('div', { 'data-testid': 'adg-confirm', role: 'status' })
    : null;
  const actionsBar = el('div', {
    className: 'animals-actions-bar',
    'data-testid': 'animals-actions-bar',
    role: 'group',
    'aria-label': 'Animals actions',
  });
  const groupsCard = el('div', { className: 'card', style: { marginBottom: '8px' } });
  const showingWrap = el('div', { 'data-testid': 'animals-showing-wrap' });
  const animalListWrap = el('div', { 'data-testid': 'animals-list' });
  let latestBatchAnimals = [];

  container.appendChild(filterWrap);
  if (adgConfirm) container.appendChild(adgConfirm);
  container.appendChild(actionsBar);
  container.appendChild(groupsCard);
  container.appendChild(showingWrap);
  container.appendChild(animalListWrap);

  // Health sheet wrappers
  container.appendChild(renderWeightSheetMarkup());
  container.appendChild(renderBcsSheetMarkup());
  container.appendChild(renderTreatmentSheetMarkup());
  container.appendChild(renderBreedingSheetMarkup());
  container.appendChild(renderHeatSheetMarkup());
  container.appendChild(renderCalvingSheetMarkup());

  // ── Render functions ──
  function activeMemberships() {
    return getAll('animalGroupMemberships').filter(m => !m.dateLeft);
  }

  function animalsAfterGroupsFilter() {
    const allAnimals = getAll('animals');
    const memberships = activeMemberships();
    if (cullsSelected) {
      return allAnimals.filter(a => a.active === false && (showArchivedAnimals || !isAnimalArchived(a)));
    }
    let filtered = allAnimals.filter(a => a.active !== false && (showArchivedAnimals || !isAnimalArchived(a)));
    if (selectedGroupIds.size > 0) {
      const ids = new Set(
        memberships.filter(m => selectedGroupIds.has(m.groupId)).map(m => m.animalId),
      );
      filtered = filtered.filter(a => ids.has(a.id));
    }
    return filtered;
  }

  function animalsAfterSpeciesFilter(groupPool) {
    if (selectedSpecies.size === 0) return groupPool;
    const classById = new Map(getAll('animalClasses').map(c => [c.id, c]));
    return groupPool.filter(a => {
      const cls = a.classId ? classById.get(a.classId) : null;
      return cls && selectedSpecies.has(cls.species);
    });
  }

  function animalsAfterClassFilter(speciesPool) {
    if (selectedClassIds.size === 0) return speciesPool;
    return speciesPool.filter(a => a.classId && selectedClassIds.has(a.classId));
  }

  /** Ac: All / live groups → active; Culls → culled. Farm-wide pool for Pf. */
  function viewPoolForMissingWeight() {
    const all = getAll('animals');
    if (cullsSelected) return all.filter(a => a.active === false && (showArchivedAnimals || !isAnimalArchived(a)));
    return all.filter(a => a.active !== false && (showArchivedAnimals || !isAnimalArchived(a)));
  }

  /** Mw: no recorded weight on or before today (class default does not count). */
  function animalHasMissingWeight(animalId, weightRecords, today) {
    return !latestWeightForAnimal(weightRecords, animalId, today);
  }

  function distinctSpeciesInPool(pool) {
    const classById = new Map(getAll('animalClasses').map(c => [c.id, c]));
    const set = new Set();
    for (const a of pool) {
      const cls = a.classId ? classById.get(a.classId) : null;
      if (cls?.species) set.add(cls.species);
    }
    return [...set].sort();
  }

  function classesWithAnimalsInPool(pool) {
    const counts = new Map();
    for (const a of pool) {
      if (!a.classId) continue;
      counts.set(a.classId, (counts.get(a.classId) || 0) + 1);
    }
    return getAll('animalClasses')
      .filter(c => !c.archived && counts.has(c.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function poolHasFemale(pool) {
    return pool.some(a => a.sex === 'female');
  }

  function recheckStatusActive() {
    return selectedStatuses.has('pregnancy_check')
      || selectedStatuses.has('open')
      || selectedStatuses.has('confirmed_bred');
  }

  function clearIncludeRechecksIfHidden() {
    if (!recheckStatusActive()) includeRechecks = false;
  }

  /** Drop invalid child selections when a parent changes (R2). Search stays. */
  function pruneChildFilters() {
    const groupPool = animalsAfterGroupsFilter();
    const availableSpecies = new Set(distinctSpeciesInPool(groupPool));
    for (const s of [...selectedSpecies]) {
      if (!availableSpecies.has(s)) selectedSpecies.delete(s);
    }
    const speciesPool = animalsAfterSpeciesFilter(groupPool);
    const availableClasses = new Set(classesWithAnimalsInPool(speciesPool).map(c => c.id));
    for (const id of [...selectedClassIds]) {
      if (!availableClasses.has(id)) selectedClassIds.delete(id);
    }
    const classPool = animalsAfterClassFilter(speciesPool);
    if (!poolHasFemale(classPool)) {
      selectedStatuses.clear();
      includeRechecks = false;
    }
  }

  function resetFilterRows() {
    selectedGroupIds = new Set();
    cullsSelected = false;
    selectedSpecies = new Set();
    selectedClassIds = new Set();
    selectedStatuses = new Set();
    missingWeightFilter = false;
    includeRechecks = false;
  }

  function activeFilterLabels() {
    clearIncludeRechecksIfHidden();
    const parts = [];
    if (selectedStatuses.has('pregnancy_check')) parts.push(t('animal.filterPregnancyCheck'));
    if (selectedStatuses.has('open')) parts.push(t('animal.filterOpen'));
    if (selectedStatuses.has('confirmed_bred')) parts.push(t('animal.filterConfirmedBred'));
    if (includeRechecks && recheckStatusActive()) parts.push(t('animal.includeRechecks'));
    for (const sp of distinctSpeciesInPool(animalsAfterGroupsFilter())) {
      if (selectedSpecies.has(sp)) parts.push(t(`animal.species.${sp}`) || sp);
    }
    const classes = getAll('animalClasses')
      .filter(c => selectedClassIds.has(c.id))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    for (const cls of classes) parts.push(t('animal.worksheetFilterClass', { name: cls.name }));
    if (cullsSelected) {
      parts.push(t('animal.cullsChip') || 'Culls');
    } else if (selectedGroupIds.size > 0) {
      const groups = getAll('groups').filter(g => !g.archivedAt && selectedGroupIds.has(g.id));
      for (const group of groups) parts.push(t('animal.worksheetFilterGroup', { name: group.name }));
    }
    if (missingWeightFilter) parts.push(t('animal.filterMissingWeight'));
    if (showArchivedAnimals) parts.push(t('cert.showArchived'));
    if (searchQuery) parts.push(t('animal.worksheetFilterSearch', { text: searchQuery }));
    return parts;
  }

  function liveGroupCardStats(g) {
    const animals = getAll('animals');
    const memberships = activeMemberships();
    const groupAnimalIds = new Set(memberships.filter(m => m.groupId === g.id).map(m => m.animalId));
    const groupAnimals = animals.filter(a => groupAnimalIds.has(a.id) && !isAnimalArchived(a));
    const headCount = groupAnimals.reduce((sum, a) => sum + animalHeadCount(a), 0);

    let females = 0;
    let males = 0;
    for (const a of groupAnimals) {
      const heads = animalHeadCount(a);
      if (a.sex === 'female') females += heads;
      else if (a.sex === 'male') males += heads;
    }
    const sexLine = [females > 0 ? `${females} female` : null, males > 0 ? `${males} male` : null].filter(Boolean).join(', ');

    const weightRecords = getAll('animalWeightRecords');
    const classes = getAll('animalClasses');
    let totalWeightKg = 0;
    for (const a of groupAnimals) {
      const latestW = latestWeightForAnimal(weightRecords, a.id);
      const cls = a.classId ? classes.find(c => c.id === a.classId) : null;
      if (a.isBulk === true) {
        const heads = animalHeadCount(a);
        totalWeightKg += latestW?.weightKg ?? ((cls?.defaultWeightKg ?? 0) * heads);
      } else {
        totalWeightKg += latestW?.weightKg ?? cls?.defaultWeightKg ?? 0;
      }
    }
    const avgWeightDisplay = headCount > 0 ? display(totalWeightKg / headCount, 'weight', unitSys, 0) : '—';
    const dmiKg = totalWeightKg * 0.025;
    const dmiDisplay = display(dmiKg, 'weight', unitSys, 0);
    const placement = resolveGroupCurrentPlacement(g.id);
    return {
      sexLine,
      headCount,
      avgWeightDisplay,
      dmiDisplay,
      isPlaced: placement.placed,
      locName: placement.displayName,
    };
  }

  /**
   * #532 Ck1: one shared handler per tile. The checkbox sits inside the tile and has no handler of its
   * own, so a tap on it (or Space) bubbles to the tile's click once: one toggle per tap, never two.
   * `renderAll()` rebuilds the tiles, so focus goes back to the same checkbox (by test id) when the
   * tap came from the checkbox.
   */
  function tileToggle(checkTestId, mutate) {
    return (e) => {
      const fromCheckbox = e?.target?.tagName === 'INPUT' || document.activeElement?.dataset?.testid === checkTestId;
      mutate();
      pruneChildFilters();
      renderAll();
      if (fromCheckbox) container.querySelector(`[data-testid="${checkTestId}"]`)?.focus();
    };
  }

  /** #532 Ck1: the real checkbox at the start of a tile (accessible name, app green accent). */
  function tileCheckbox(testId, checked, label) {
    const box = el('input', {
      type: 'checkbox',
      'data-testid': testId,
      'aria-label': label,
      className: 'animals-tile-check',
      style: { width: '18px', height: '18px', margin: '0', flex: '0 0 auto', accentColor: 'var(--color-green-base)' },
    });
    box.checked = !!checked;
    return box;
  }

  function buildLiveGroupFilterCard(g) {
    const stats = liveGroupCardStats(g);
    const isSelected = selectedGroupIds.has(g.id);
    return el('div', {
      className: `groups-grid-tile${isSelected ? ' groups-grid-tile--selected active' : ''}`,
      'data-testid': `group-tile-${g.id}`,
      style: { borderLeft: `3px solid ${g.color || 'var(--green)'}` },
      onClick: tileToggle(`group-tile-check-${g.id}`, () => {
        if (isSelected) selectedGroupIds.delete(g.id);
        else selectedGroupIds.add(g.id);
        cullsSelected = false;
      }),
    }, [
      el('div', { className: 'animals-tile-head', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
        tileCheckbox(`group-tile-check-${g.id}`, isSelected,
          (t('animal.groupFilterCheck') || 'Filter by {name}').replace('{name}', g.name)),
        el('div', { style: { fontSize: '14px', fontWeight: '600' } }, [
          g.name, ' ',
          stats.isPlaced
            ? el('span', { className: 'badge bt' }, [`active \u00B7 ${stats.locName}`])
            : el('span', { className: 'badge bb' }, ['unplaced']),
        ]),
      ]),
      stats.sexLine ? el('div', { style: { fontSize: '12px', color: 'var(--text2)', marginTop: '2px' } }, [stats.sexLine]) : null,
      el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, [
        `${stats.headCount} head \u00B7 avg ${stats.avgWeightDisplay} \u00B7 DMI target ${stats.dmiDisplay}/day`,
      ]),
      el('div', {
        style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' },
        onClick: (e) => e.stopPropagation(),
      }, [
        el('button', { className: 'btn btn-outline btn-xs', onClick: () => openGroupSheet(g, operationId) }, ['Edit']),
        stats.isPlaced ? el('button', { className: 'btn btn-outline btn-xs', onClick: () => openSplitGroupSheet(g, operationId) }, ['Split']) : null,
        livingCompositesInGroup(g.id).length
          ? el('button', {
            className: 'btn btn-outline btn-xs',
            'data-testid': `group-cull-${g.id}`,
            onClick: () => openCullFromGroupCard(g, operationId),
          }, [t('animal.cullGroupCard') || 'Cull'])
          : null,
      ].filter(Boolean)),
    ].filter(Boolean));
  }

  function renderFilterHeader() {
    clearIncludeRechecksIfHidden();
    clear(filterWrap);
    const groups = getAll('groups').filter(g => !g.archivedAt);
    const cullCount = getAll('animals').filter(a => a.active === false && (showArchivedAnimals || !isAnimalArchived(a))).length;
    const allSelected = !cullsSelected && selectedGroupIds.size === 0;

    // Row 1 — Groups: large cards, horizontal scroll (R7). All → live groups → Culls.
    const groupsRow = el('div', {
      className: 'animals-groups-filter-row',
      'data-testid': 'animals-groups-filter',
    });

    groupsRow.appendChild(el('div', {
      className: `groups-grid-tile animals-filter-tile-all${allSelected ? ' groups-grid-tile--selected active' : ''}`,
      'data-testid': 'animals-filter-all',
      onClick: tileToggle('animals-filter-all-check', () => {
        selectedGroupIds = new Set();
        cullsSelected = false;
      }),
    }, [
      el('div', { className: 'animals-tile-head', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
        tileCheckbox('animals-filter-all-check', allSelected, t('animal.groupFilterCheckAll') || 'Show all animals'),
        el('div', { style: { fontSize: '14px', fontWeight: '600' } }, [t('animal.filter.all') || 'All']),
      ]),
      el('div', { style: { fontSize: '12px', color: 'var(--text2)', marginTop: '4px' } }, [
        t('animal.filterAllHint') || 'All active animals',
      ]),
    ]));

    for (const g of groups) {
      groupsRow.appendChild(buildLiveGroupFilterCard(g));
    }

    if (cullCount > 0) {
      groupsRow.appendChild(el('div', {
        className: `groups-grid-tile animals-filter-tile-culls agc-chip-culls${cullsSelected ? ' groups-grid-tile--selected active' : ''}`,
        'data-testid': 'animals-chip-culls',
        onClick: tileToggle('animals-chip-culls-check', () => {
          cullsSelected = !cullsSelected;
          if (cullsSelected) selectedGroupIds = new Set();
        }),
      }, [
        el('div', { className: 'animals-tile-head', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
          tileCheckbox('animals-chip-culls-check', cullsSelected, t('animal.groupFilterCheckCulls') || 'Filter by Culls'),
          el('div', { style: { fontSize: '14px', fontWeight: '600' } }, [
            `${t('animal.cullsChip') || 'Culls'} (${cullCount})`,
          ]),
        ]),
        el('div', { style: { fontSize: '12px', color: 'var(--text2)', marginTop: '4px' } }, [
          t('animal.filterCullsHint') || 'Culled animals only',
        ]),
      ]));
    }
    filterWrap.appendChild(groupsRow);

    const groupPool = animalsAfterGroupsFilter();
    const speciesKeys = distinctSpeciesInPool(groupPool);
    const speciesPool = animalsAfterSpeciesFilter(groupPool);
    const classList = classesWithAnimalsInPool(speciesPool);
    const classPool = animalsAfterClassFilter(speciesPool);
    const showStatus = poolHasFemale(classPool);

    // Row 2 — Species chips (R4)
    const speciesChips = el('div', {
      className: 'agc-chips agc-chips-scroll',
      'data-testid': 'animals-species-chips',
    });
    const speciesAllOn = selectedSpecies.size === 0;
    speciesChips.appendChild(el('span', {
      className: `agc-chip${speciesAllOn ? ' active' : ''}`,
      'data-testid': 'animals-chip-species-all',
      onClick: () => {
        selectedSpecies = new Set();
        pruneChildFilters();
        renderAll();
      },
    }, [t('animal.filter.all') || 'All']));
    for (const sp of speciesKeys) {
      const isOn = selectedSpecies.has(sp);
      speciesChips.appendChild(el('span', {
        className: `agc-chip${isOn ? ' active' : ''}`,
        'data-testid': `animals-chip-species-${sp}`,
        onClick: () => {
          if (isOn) selectedSpecies.delete(sp);
          else selectedSpecies.add(sp);
          pruneChildFilters();
          renderAll();
        },
      }, [t(`animal.species.${sp}`) || sp]));
    }
    filterWrap.appendChild(speciesChips);

    // Row 3 — Class chips (R5; only classes with animals in Groups+Species pool)
    if (classList.length) {
      const classChips = el('div', {
        className: 'agc-chips agc-chips-scroll agc-chips-secondary',
        'data-testid': 'animals-class-chips',
      });
      for (const cls of classList) {
        const isOn = selectedClassIds.has(cls.id);
        classChips.appendChild(el('span', {
          className: `agc-chip${isOn ? ' active' : ''}`,
          'data-testid': `animals-chip-class-${cls.id}`,
          onClick: () => {
            if (isOn) selectedClassIds.delete(cls.id);
            else selectedClassIds.add(cls.id);
            pruneChildFilters();
            renderAll();
          },
        }, [cls.name]));
      }
      filterWrap.appendChild(classChips);
    }

    // Row 4 — Open / Confirmed bred / Pregnancy Check (R1 female gate)
    if (showStatus) {
      const statusChips = el('div', {
        className: `agc-chips agc-chips-scroll agc-chips-secondary${recheckStatusActive() ? ' animals-status-chips-wrap' : ''}`,
        'data-testid': 'animals-status-chips',
      });
      const openOn = selectedStatuses.has('open');
      const bredOn = selectedStatuses.has('confirmed_bred');
      const pregOn = selectedStatuses.has('pregnancy_check');
      const afterStatusToggle = () => {
        clearIncludeRechecksIfHidden();
        renderAll();
      };
      statusChips.appendChild(el('span', {
        className: `agc-chip${openOn ? ' active' : ''}`,
        'data-testid': 'animals-chip-status-open',
        onClick: () => {
          if (openOn) selectedStatuses.delete('open');
          else selectedStatuses.add('open');
          afterStatusToggle();
        },
      }, [t('animal.filterOpen') || 'Open']));
      statusChips.appendChild(el('span', {
        className: `agc-chip${bredOn ? ' active' : ''}`,
        'data-testid': 'animals-chip-status-confirmed-bred',
        onClick: () => {
          if (bredOn) selectedStatuses.delete('confirmed_bred');
          else {
            selectedStatuses.add('confirmed_bred');
            selectedStatuses.delete('pregnancy_check');
          }
          afterStatusToggle();
        },
      }, [t('animal.filterConfirmedBred') || 'Confirmed bred']));
      statusChips.appendChild(el('span', {
        className: `agc-chip${pregOn ? ' active' : ''}`,
        'data-testid': 'animals-chip-status-pregnancy-check',
        onClick: () => {
          if (pregOn) selectedStatuses.delete('pregnancy_check');
          else {
            selectedStatuses.add('pregnancy_check');
            selectedStatuses.delete('confirmed_bred');
          }
          afterStatusToggle();
        },
      }, [t('animal.filterPregnancyCheck') || 'Pregnancy Check']));
      if (recheckStatusActive()) {
        const box = el('input', {
          type: 'checkbox',
          'data-testid': 'animals-include-rechecks',
        });
        box.checked = includeRechecks;
        box.addEventListener('change', () => {
          includeRechecks = box.checked;
          renderAll();
          container.querySelector('[data-testid="animals-include-rechecks"]')?.focus();
        });
        statusChips.appendChild(el('label', { className: 'animals-include-rechecks' }, [
          box,
          t('animal.includeRechecks'),
        ]));
      }
      filterWrap.appendChild(statusChips);

      // Protocol summary stays with the filters. Preg check settings is on the actions bar.
      if (pregOn) {
        const farmSettingsRow = getAll('farmSettings')[0] || null;
        const summaryText = formatPregCheckProtocolSummaryForFilter(farmSettingsRow, selectedSpecies);
        const protoRow = el('div', {
          className: 'animals-preg-check-protocol-row',
          style: {
            display: 'flex', alignItems: 'flex-start', gap: '8px',
            margin: '4px 0 2px', flexWrap: 'wrap',
          },
        });
        protoRow.appendChild(el('div', {
          className: 'animals-preg-check-protocol',
          'data-testid': 'animals-preg-check-protocol',
          style: {
            fontSize: '12px',
            color: 'var(--text2)',
            padding: '4px 8px',
            background: 'var(--bg2, var(--bg))',
            borderRadius: 'var(--radius)',
            border: '0.5px solid var(--border)',
            whiteSpace: 'pre-line',
            flex: '1 1 auto',
          },
        }, [summaryText]));
        filterWrap.appendChild(protoRow);
      }
    }

    // Missing weight pill — after Class / Status; not female-gated (Pf + Ac + Pl + Sp)
    {
      const todayStr = getLocalTodayStr();
      const weightRecordsForPill = getAll('animalWeightRecords');
      const mwPool = viewPoolForMissingWeight();
      const poolHasMissing = mwPool.some(a => animalHasMissingWeight(a.id, weightRecordsForPill, todayStr));
      if (!poolHasMissing) missingWeightFilter = false;
      if (poolHasMissing) {
        const mwChips = el('div', {
          className: 'agc-chips agc-chips-scroll agc-chips-secondary',
          'data-testid': 'animals-missing-weight-chips',
        });
        const mwOn = missingWeightFilter;
        mwChips.appendChild(el('span', {
          className: `agc-chip${mwOn ? ' active' : ''}`,
          'data-testid': 'animals-chip-missing-weight',
          onClick: () => {
            missingWeightFilter = !missingWeightFilter;
            renderAll();
          },
        }, [t('animal.filterMissingWeight') || 'Missing weight']));
        filterWrap.appendChild(mwChips);
      }
    }

    // Search + Reset + Clear search (R8)
    const searchInput = el('input', {
      type: 'search', placeholder: t('animal.searchPlaceholder') || 'Search by tag, EID, class…',
      value: searchQuery,
      'data-testid': 'animals-search-input',
      style: { width: '100%', padding: '9px 32px 9px 12px', border: '0.5px solid var(--border2)', borderRadius: 'var(--radius)', fontSize: '14px', background: 'var(--bg)', color: 'var(--text)', fontFamily: 'inherit', boxSizing: 'border-box' },
    });
    searchInput.addEventListener('input', () => { searchQuery = searchInput.value; renderAnimalList(); });
    filterWrap.appendChild(el('div', { style: { position: 'relative' } }, [searchInput]));

    filterWrap.appendChild(el('div', {
      className: 'animals-filter-actions',
      style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginTop: '7px', flexWrap: 'wrap' },
    }, [
      el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
        el('button', {
          className: 'btn btn-outline btn-xs',
          'data-testid': 'animals-filter-reset',
          onClick: () => { resetFilterRows(); renderAll(); },
        }, [t('animal.filterReset') || 'Reset']),
        el('button', {
          className: 'btn btn-outline btn-xs',
          'data-testid': 'animals-filter-clear-search',
          onClick: () => { searchQuery = ''; renderAll(); },
        }, [t('animal.filterClearSearch') || 'Clear search']),
      ]),
    ]));
  }

  function refreshBatchWeightsButton(eligible) {
    latestBatchAnimals = eligible;
    const button = actionsBar.querySelector('[data-testid="animals-batch-weights-open"]');
    if (!button) return;
    const eligibleCount = eligible.length;
    const batchName = eligibleCount === 0
      ? t('animal.batchWeightsNone')
      : eligibleCount === 1
        ? t('animal.batchWeightsForOne')
        : t('animal.batchWeightsForMany', { count: eligibleCount });
    button.disabled = eligibleCount === 0;
    button.setAttribute('aria-label', batchName);
    if (eligibleCount === 0) button.setAttribute('title', batchName);
    else button.removeAttribute('title');
  }

  function renderActionsBar() {
    clear(actionsBar);
    const showStatus = poolHasFemale(animalsAfterClassFilter(animalsAfterSpeciesFilter(animalsAfterGroupsFilter())));
    const pregOn = selectedStatuses.has('pregnancy_check');
    const farmSettingsRow = getAll('farmSettings')[0] || null;

    actionsBar.appendChild(el('button', {
      className: 'btn btn-green btn-xs',
      style: { whiteSpace: 'nowrap' },
      onClick: () => openAnimalSheet(null, operationId, farmId),
    }, ['+ Add animal']));
    actionsBar.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-outline btn-xs',
      'data-testid': 'animals-record-birth',
      style: { whiteSpace: 'nowrap' },
      onClick: () => openRecordBirthSheet({ operationId, farmId }),
    }, [t('fieldMode.recordBirth')]));
    actionsBar.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-outline btn-xs',
      'data-testid': 'animals-assign-newborn',
      style: { whiteSpace: 'nowrap' },
      onClick: () => openAssignBabySheet({ operationId }),
    }, [t('fieldMode.assignNewborn')]));
    actionsBar.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-outline btn-xs',
      'data-testid': 'animals-batch-weights-open',
      style: { whiteSpace: 'nowrap' },
      onClick: () => {
        const animals = latestBatchAnimals.slice();
        if (!animals.length) return;
        openGroupWeightsSheet({
          animals,
          subtitle: batchWeightsSubtitle(animals.length),
        }, operationId);
      },
    }, [t('animal.batchWeights')]));
    refreshBatchWeightsButton(latestBatchAnimals);

    if (isUnweanedAdgReleased()) {
      actionsBar.appendChild(el('button', {
        type: 'button',
        className: 'btn btn-outline btn-xs',
        'data-testid': 'animals-unweaned-adg-open',
        style: { whiteSpace: 'nowrap' },
        onClick: () => openUnweanedAdgSheet({ operationId, confirmEl: adgConfirm }),
      }, [t('adg.open')]));
    }
    if (isWeightRefreshRunsReleased() && isCurrentUserOwnerOrAdmin(operationId)) {
      const helpId = 'animals-refresh-past-weights-help';
      let help = '';
      if (cullsSelected) help = t('animal.pastRefresh.disabledCulls');
      else if (selectedGroupIds.size === 0) help = t('animal.pastRefresh.disabledAll');
      actionsBar.appendChild(el('button', {
        type: 'button',
        className: 'btn btn-outline btn-xs',
        'data-testid': 'animals-refresh-past-weights-open',
        style: { whiteSpace: 'nowrap' },
        disabled: !!help,
        title: help || undefined,
        'aria-describedby': help ? helpId : undefined,
        onClick: () => {
          if (cullsSelected || selectedGroupIds.size === 0) return;
          openAnimalsPastRefreshSheet(operationId, {
            selectedGroupIds: new Set(selectedGroupIds),
            cullsSelected,
            selectedSpecies: new Set(selectedSpecies),
            selectedClassIds: new Set(selectedClassIds),
            selectedStatuses: new Set(selectedStatuses),
            missingWeightFilter,
            searchQuery,
            showArchivedAnimals,
          });
        },
      }, [t('animal.pastRefresh.open')]));
      if (help) {
        actionsBar.appendChild(el('div', {
          id: helpId,
          className: 'animals-refresh-past-weights-help',
          'data-testid': helpId,
        }, [help]));
      }
    }
    if (showStatus) {
      actionsBar.appendChild(el('button', {
        type: 'button',
        className: 'btn btn-outline btn-xs',
        'data-testid': 'animals-preg-worksheet',
        style: { whiteSpace: 'nowrap' },
        onClick: () => openPregWorksheet({
          fromAnimals: {
            animalIds: visibleAnimalIds.slice(),
            recheckIds: visibleRecheckIds.slice(),
            filters: activeFilterLabels(),
          },
        }),
      }, [t('animal.pregWorksheet')]));
    }
    if (showStatus && pregOn && arePregCheckSettingsReleased() && farmSettingsRow?.id) {
      actionsBar.appendChild(el('button', {
        type: 'button',
        className: 'btn btn-outline btn-xs',
        'data-testid': 'animals-preg-check-settings',
        style: { whiteSpace: 'nowrap' },
        onClick: () => openPregCheckSettingsDialog(farmSettingsRow, () => renderAll()),
      }, [t('animal.pregCheckSettings') || 'Preg check settings']));
    }
    actionsBar.appendChild(el('button', {
      className: 'btn btn-outline btn-xs',
      style: { whiteSpace: 'nowrap' },
      onClick: () => openClassesManager(operationId),
    }, ['\uD83D\uDC04 Classes']));
    actionsBar.appendChild(el('button', {
      className: 'btn btn-outline btn-xs',
      style: { whiteSpace: 'nowrap' },
      onClick: () => openTreatmentsManager(operationId),
    }, ['\uD83D\uDC89 Treatments']));
    actionsBar.appendChild(el('button', {
      className: 'btn btn-outline btn-xs',
      style: { whiteSpace: 'nowrap' },
      onClick: () => openAISiresManager(operationId),
    }, ['\uD83D\uDC02 AI Sires']));
  }

  function renderGroupsList() {
    clear(groupsCard);
    const allGroups = getAll('groups');
    const groups = allGroups.filter(g => !g.archivedAt);
    const archived = allGroups.filter(g => g.archivedAt);

    // Header — Groups title, Show archived toggle, + Add group
    const header = el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '8px', flexWrap: 'wrap' } }, [
      el('div', { className: 'sec', style: { margin: '0' } }, ['Groups']),
      el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
        archived.length ? el('label', {
          'data-testid': 'groups-show-archived-toggle',
          style: { fontSize: '11px', color: 'var(--text2)', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' },
        }, [
          el('input', {
            type: 'checkbox',
            checked: showArchivedGroups,
            onChange: (e) => { showArchivedGroups = e.target.checked; renderGroupsList(); },
          }),
          `Show archived (${archived.length})`,
        ]) : null,
        el('button', { className: 'btn btn-green btn-xs', onClick: (e) => { e.stopPropagation(); openGroupSheet(null, operationId); } }, ['+ Add group']),
      ].filter(Boolean)),
    ]);
    groupsCard.appendChild(header);

    // Active group cards live in the Groups filter row (animals-groups-filter).
    // Lower 2-column active grid removed — not duplicated here.


    if (!groups.length) {
      groupsCard.appendChild(el('div', { className: 'empty' }, ['No groups yet. Add one to organize your herd.']));
    }

    // OI-0090 / SP-11 Part 4: archived groups section — shown when Show archived toggle is on.
    if (showArchivedGroups && archived.length) {
      groupsCard.appendChild(el('div', { className: 'sec', style: { marginTop: '14px', marginBottom: '6px', color: 'var(--text2)' } }, ['Archived groups']));
      const eventGws = getAll('eventGroupWindows');
      for (const g of archived) {
        const gwsForGroup = eventGws.filter(w => w.groupId === g.id);
        const eventCount = gwsForGroup.length;
        const lastGw = gwsForGroup.slice().sort((a, b) => (b.dateLeft || b.dateJoined || '').localeCompare(a.dateLeft || a.dateJoined || ''))[0];
        const lastHead = lastGw ? lastGw.headCount : 0;
        const archivedOn = g.archivedAt ? g.archivedAt.slice(0, 10) : '—';
        const deleteDisabled = eventCount > 0;

        groupsCard.appendChild(el('div', {
          'data-testid': `archived-group-row-${g.id}`,
          style: { borderLeft: `3px solid ${g.color || 'var(--text2)'}`, marginBottom: '6px', padding: '10px 12px', opacity: '0.85' },
        }, [
          el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' } }, [
            el('div', {}, [
              el('div', { style: { fontSize: '14px', fontWeight: '600' } }, [
                g.name, ' ',
                el('span', { className: 'badge bb', style: { fontSize: '10px' } }, ['archived']),
              ]),
              el('div', { style: { fontSize: '12px', color: 'var(--text2)', marginTop: '2px' } }, [
                `Archived ${archivedOn}${lastHead ? ` \u00B7 last headcount ${lastHead}` : ''}${eventCount ? ` \u00B7 ${eventCount} event${eventCount === 1 ? '' : 's'}` : ''}`,
              ]),
            ]),
            el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
              el('button', {
                className: 'btn btn-green btn-xs',
                'data-testid': `archived-group-reactivate-${g.id}`,
                onClick: () => { reactivateGroup(g.id); },
              }, ['Reactivate']),
              el('button', {
                className: 'btn btn-outline btn-xs',
                'data-testid': `archived-group-delete-${g.id}`,
                style: {
                  color: deleteDisabled ? 'var(--text2)' : 'var(--red)',
                  borderColor: deleteDisabled ? 'var(--border)' : 'var(--red)',
                  opacity: deleteDisabled ? '0.5' : '1',
                  cursor: deleteDisabled ? 'not-allowed' : 'pointer',
                },
                title: deleteDisabled ? `This group is on ${eventCount} event(s). Archive instead to preserve history.` : '',
                onClick: () => {
                  if (deleteDisabled) return;
                  if (!confirm(`Delete ${g.name}? This cannot be undone.`)) return;
                  remove('groups', g.id, 'groups');
                },
              }, ['Delete']),
            ]),
          ]),
        ]));
      }
    }
  }

  function headAndRecords(animals) {
    let head = 0;
    for (const animal of animals) head += animalHeadCount(animal);
    return { records: animals.length, head };
  }

  // Culls and Show archived animals change the view pool. They are not narrowing filters.
  function narrowingFilterActive() {
    return selectedGroupIds.size > 0
      || selectedSpecies.size > 0
      || selectedClassIds.size > 0
      || selectedStatuses.size > 0
      || missingWeightFilter
      || searchQuery !== '';
  }

  function filteredCountLabel(shown, total) {
    const bulk = total.some(animal => animal.isBulk === true);
    const shownStats = headAndRecords(shown);
    const totalStats = headAndRecords(total);
    if (!bulk) {
      if (!narrowingFilterActive()) {
        return totalStats.records === 1
          ? t('animal.listCountOne')
          : t('animal.listCountMany', { total: totalStats.records });
      }
      return t('animal.listCountFiltered', {
        shown: shownStats.records,
        total: totalStats.records,
      });
    }
    if (!narrowingFilterActive()) {
      return totalStats.records === 1
        ? t('animal.listCountHeadOneRecord', { head: totalStats.head })
        : t('animal.listCountHeadRecords', {
          head: totalStats.head,
          records: totalStats.records,
        });
    }
    if (shownStats.records === 1) {
      return t('animal.listCountHeadFilteredOneRecord', {
        shownHead: shownStats.head,
        totalHead: totalStats.head,
        totalRecords: totalStats.records,
      });
    }
    return t('animal.listCountHeadFilteredRecords', {
      shownHead: shownStats.head,
      shownRecords: shownStats.records,
      totalHead: totalStats.head,
      totalRecords: totalStats.records,
    });
  }

  // Group names only when the live group tiles are the only narrowing.
  // Show archived animals is not a narrowing filter. Otherwise name the list.
  function batchWeightsSubtitle(count) {
    const otherNarrowing = selectedSpecies.size > 0
      || selectedClassIds.size > 0
      || selectedStatuses.size > 0
      || missingWeightFilter
      || searchQuery !== '';
    const one = count === 1;
    if (!cullsSelected && !otherNarrowing && selectedGroupIds.size > 0) {
      const name = getAll('groups')
        .filter(g => !g.archivedAt && selectedGroupIds.has(g.id))
        .map(g => g.name)
        .join(', ');
      return one
        ? t('animal.batchWeightsNamedOne', { name })
        : t('animal.batchWeightsNamedMany', { name, count });
    }
    if (!cullsSelected && !otherNarrowing && selectedGroupIds.size === 0) {
      return one
        ? t('animal.batchWeightsAllOne')
        : t('animal.batchWeightsAllMany', { count });
    }
    return one
      ? t('animal.batchWeightsFilteredOne')
      : t('animal.batchWeightsFilteredMany', { count });
  }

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

    if (includeRechecks && recheckStatusActive()) {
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

    visibleAnimalIds = filtered.map(a => a.id);
    visibleRecheckIds = filtered.filter(a => recheckMarkedIds.has(a.id)).map(a => a.id);
    const visibleRecheckSet = new Set(visibleRecheckIds);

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
        onClick: () => { if (sortColumn === col) sortAsc = !sortAsc; else { sortColumn = col; sortAsc = true; } renderAnimalList(); },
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
            showArchivedAnimals = !!event.target.checked;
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
          selectedGroupIds = new Set();
          cullsSelected = false;
          pruneChildFilters();
          renderAll();
        },
      }, [t('animal.filterShowingClear') || 'Clear']),
    ]));
  }

  /** #532: a selected group id with no live group (archived or deleted since) is dropped. */
  function dropStaleSelectedGroups() {
    const live = new Set(getAll('groups').filter(g => !g.archivedAt).map(g => g.id));
    const kept = [...selectedGroupIds].filter(id => live.has(id));
    if (kept.length === selectedGroupIds.size) return;
    selectedGroupIds = new Set(kept);
    pruneChildFilters();
  }

  function renderAll() {
    dropStaleSelectedGroups();
    renderFilterHeader();
    renderShowingLine();
    renderActionsBar();
    renderGroupsList();
    renderAnimalList();
  }

  renderAll();

  // Subscriptions
  const reRenderAll = () => renderAll();
  unsubs.push(subscribe('groups', reRenderAll));
  unsubs.push(subscribe('animalClasses', reRenderAll));
  unsubs.push(subscribe('animals', reRenderAll));
  unsubs.push(subscribe('animalGroupMemberships', reRenderAll));
  unsubs.push(subscribe('animalWeightRecords', () => renderAnimalList()));
  unsubs.push(subscribe('animalBcsScores', () => renderAnimalList()));
}