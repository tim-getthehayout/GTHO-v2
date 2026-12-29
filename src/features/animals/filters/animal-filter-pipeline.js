import { t } from '../../../i18n/i18n.js';
import { getAll } from '../../../data/store.js';
import { animalHeadCount, latestWeightForAnimal } from '../../../calcs/window-helpers.js';
import { isAnimalArchived } from '../../cert/certification-helpers.js';
import {
  selectedGroupIds,
  cullsSelected,
  selectedSpecies,
  selectedClassIds,
  selectedStatuses,
  missingWeightFilter,
  searchQuery,
  showArchivedAnimals,
  setSelectedGroupIds,
  setCullsSelected,
  setSelectedSpecies,
  setSelectedClassIds,
  setSelectedStatuses,
  setMissingWeightFilter,
} from '../state/animals-state.js';

export function createAnimalFilterPipeline(visit) {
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
    if (!recheckStatusActive()) visit.includeRechecks = false;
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
      visit.includeRechecks = false;
    }
  }

  function resetFilterRows() {
    setSelectedGroupIds(new Set());
    setCullsSelected(false);
    setSelectedSpecies(new Set());
    setSelectedClassIds(new Set());
    setSelectedStatuses(new Set());
    setMissingWeightFilter(false);
    visit.includeRechecks = false;
  }

  function activeFilterLabels() {
    clearIncludeRechecksIfHidden();
    const parts = [];
    if (selectedStatuses.has('pregnancy_check')) parts.push(t('animal.filterPregnancyCheck'));
    if (selectedStatuses.has('open')) parts.push(t('animal.filterOpen'));
    if (selectedStatuses.has('confirmed_bred')) parts.push(t('animal.filterConfirmedBred'));
    if (visit.includeRechecks && recheckStatusActive()) parts.push(t('animal.includeRechecks'));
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

  return { activeMemberships, animalsAfterGroupsFilter, animalsAfterSpeciesFilter, animalsAfterClassFilter, viewPoolForMissingWeight, animalHasMissingWeight, distinctSpeciesInPool, classesWithAnimalsInPool, poolHasFemale, recheckStatusActive, clearIncludeRechecksIfHidden, pruneChildFilters, resetFilterRows, activeFilterLabels, filteredCountLabel };
}
