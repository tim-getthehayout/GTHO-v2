// ─── State ──────────────────────────────────────────────────────────────
export let unsubs = [];
/** @type {Set<string>} live group ids multi-select OR. Empty + !cullsSelected = All. */
export let selectedGroupIds = new Set();
/** Culls exclusive with All and every live group. */
export let cullsSelected = false;
/** @type {Set<string>} species keys multi-select OR. Empty = All (no species filter). */
export let selectedSpecies = new Set();
/** @type {Set<string>} multi-select class filter (OR). Empty = inactive. */
export let selectedClassIds = new Set();
/** @type {Set<'open'|'confirmed_bred'|'pregnancy_check'>} status multi-select. Empty = inactive. */
export let selectedStatuses = new Set();
/** Missing-weight filter (AND). Cleared when pool has none or Reset. */
export let missingWeightFilter = false;
export let searchQuery = '';
export let showArchivedGroups = false;  // OI-0090 / SP-11 Part 4
/** Session-only. Lists archived animals on the Animals screen once capture is released. */
export let showArchivedAnimals = false;
export let sortColumn = 'tag';
export let sortAsc = true;

export let animalSheet = null;

export function setUnsubs(nextValue) {
  unsubs = nextValue;
  return nextValue;
}

export function setSelectedGroupIds(nextValue) {
  selectedGroupIds = nextValue;
  return nextValue;
}

export function setCullsSelected(nextValue) {
  cullsSelected = nextValue;
  return nextValue;
}

export function setSelectedSpecies(nextValue) {
  selectedSpecies = nextValue;
  return nextValue;
}

export function setSelectedClassIds(nextValue) {
  selectedClassIds = nextValue;
  return nextValue;
}

export function setSelectedStatuses(nextValue) {
  selectedStatuses = nextValue;
  return nextValue;
}

export function setMissingWeightFilter(nextValue) {
  missingWeightFilter = nextValue;
  return nextValue;
}

export function setSearchQuery(nextValue) {
  searchQuery = nextValue;
  return nextValue;
}

export function setShowArchivedGroups(nextValue) {
  showArchivedGroups = nextValue;
  return nextValue;
}

export function setShowArchivedAnimals(nextValue) {
  showArchivedAnimals = nextValue;
  return nextValue;
}

export function setSortColumn(nextValue) {
  sortColumn = nextValue;
  return nextValue;
}

export function setSortAsc(nextValue) {
  sortAsc = nextValue;
  return nextValue;
}

export function setAnimalSheet(nextValue) {
  animalSheet = nextValue;
  return nextValue;
}
