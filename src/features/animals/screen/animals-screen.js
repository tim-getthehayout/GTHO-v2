import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { getAll, subscribe, getActiveFarmId, resolveGroupCurrentPlacement } from '../../../data/store.js';
import { getUnitSystem } from '../../../utils/preferences.js';
import { display } from '../../../utils/units.js';
import { renderWeightSheetMarkup } from '../../health/weight.js';
import { renderBcsSheetMarkup } from '../../health/bcs.js';
import { renderTreatmentSheetMarkup } from '../../health/treatment.js';
import { renderBreedingSheetMarkup } from '../../health/breeding.js';
import { renderHeatSheetMarkup } from '../../health/heat.js';
import { renderCalvingSheetMarkup } from '../../health/calving.js';
import { openCullFromGroupCard, livingCompositesInGroup } from '../cull-sheet.js';
import { animalHeadCount, latestWeightForAnimal } from '../../../calcs/window-helpers.js';
import { formatPregCheckProtocolSummaryForFilter } from '../../../calcs/bull-exposure.js';
import { getLocalTodayStr } from '../../../utils/date-utils.js';
import { isUnweanedAdgReleased } from '../../../data/schema-release.js';
import { isAnimalArchived } from '../../cert/certification-helpers.js';
import { openGroupSheet } from '../groups/group-sheet.js';
import { openSplitGroupSheet } from '../groups/split-group-sheet.js';
import {
  unsubs,
  selectedGroupIds,
  cullsSelected,
  selectedSpecies,
  selectedClassIds,
  selectedStatuses,
  missingWeightFilter,
  searchQuery,
  showArchivedAnimals,
  setUnsubs,
  setSelectedGroupIds,
  setCullsSelected,
  setSelectedSpecies,
  setMissingWeightFilter,
  setSearchQuery,
} from '../state/animals-state.js';
import { createAnimalFilterPipeline } from '../filters/animal-filter-pipeline.js';
import { createAnimalsActionsBar } from './animals-actions-bar.js';
import { createGroupsList } from '../groups/groups-list.js';
import { createAnimalList } from '../list/animal-list.js';

// ─── Main Entry ─────────────────────────────────────────────────────────

export function renderAnimalsScreen(container) {
  unsubs.forEach(fn => fn());
  setUnsubs([]);
  // Visit-local. A new visit starts unchecked. Not stored.
  const visit = {
    includeRechecks: false,
    visibleAnimalIds: [],
    visibleRecheckIds: [],
  };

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
  visit.latestBatchAnimals = [];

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

  Object.assign(visit, { container, operationId, farmId, unitSys, filterWrap, adgConfirm, actionsBar, groupsCard, showingWrap, animalListWrap });
  Object.assign(visit, createAnimalFilterPipeline(visit));
  Object.assign(visit, createAnimalsActionsBar(visit));
  Object.assign(visit, createGroupsList(visit));
  Object.assign(visit, createAnimalList(visit));
  const { activeMemberships, animalsAfterGroupsFilter, animalsAfterSpeciesFilter, animalsAfterClassFilter, viewPoolForMissingWeight, animalHasMissingWeight, distinctSpeciesInPool, classesWithAnimalsInPool, poolHasFemale, recheckStatusActive, clearIncludeRechecksIfHidden, pruneChildFilters, resetFilterRows, renderActionsBar, renderGroupsList, renderAnimalList, renderShowingLine } = visit;

  // ── Render functions ──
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
        setCullsSelected(false);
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
        setSelectedGroupIds(new Set());
        setCullsSelected(false);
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
          setCullsSelected(!cullsSelected);
          if (cullsSelected) setSelectedGroupIds(new Set());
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
        setSelectedSpecies(new Set());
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
        box.checked = visit.includeRechecks;
        box.addEventListener('change', () => {
          visit.includeRechecks = box.checked;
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
      if (!poolHasMissing) setMissingWeightFilter(false);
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
            setMissingWeightFilter(!missingWeightFilter);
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
    searchInput.addEventListener('input', () => { setSearchQuery(searchInput.value); renderAnimalList(); });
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
          onClick: () => { setSearchQuery(''); renderAll(); },
        }, [t('animal.filterClearSearch') || 'Clear search']),
      ]),
    ]));
  }

  /** #532: a selected group id with no live group (archived or deleted since) is dropped. */
  function dropStaleSelectedGroups() {
    const live = new Set(getAll('groups').filter(g => !g.archivedAt).map(g => g.id));
    const kept = [...selectedGroupIds].filter(id => live.has(id));
    if (kept.length === selectedGroupIds.size) return;
    setSelectedGroupIds(new Set(kept));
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

  visit.renderAll = renderAll;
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
