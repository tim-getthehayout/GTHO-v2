import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { getAll, isCurrentUserOwnerOrAdmin } from '../../../data/store.js';
import { openAssignBabySheet } from '../dam-assignment.js';
import { openRecordBirthSheet } from '../birth-flow.js';
import { openPregWorksheet } from '../preg-worksheet.js';
import { arePregCheckSettingsReleased } from '../../settings/preg-check-settings.js';
import { isUnweanedAdgReleased, isWeightRefreshRunsReleased } from '../../../data/schema-release.js';
import { openUnweanedAdgSheet } from '../unweaned-adg-sheet.js';
import { openAnimalsPastRefreshSheet } from '../refresh-past-weights-sheet.js';
import {
  selectedGroupIds,
  cullsSelected,
  selectedSpecies,
  selectedClassIds,
  selectedStatuses,
  missingWeightFilter,
  searchQuery,
  showArchivedAnimals,
} from '../state/animals-state.js';
import { openClassesManager } from '../managers/classes-manager.js';
import { openTreatmentsManager } from '../managers/treatments-manager.js';
import { openAISiresManager } from '../managers/ai-sires-manager.js';
import { openGroupWeightsSheet } from '../weights/group-weights-sheet.js';
import { openAnimalSheet } from '../forms/animal-sheet.js';
import { openPregCheckSettingsDialog } from '../reproduction/preg-check-settings-dialog.js';

export function createAnimalsActionsBar(visit) {
  const { operationId, farmId, adgConfirm, actionsBar, animalsAfterGroupsFilter, animalsAfterSpeciesFilter, animalsAfterClassFilter, poolHasFemale, activeFilterLabels } = visit;
  function renderAll() { return visit.renderAll(); }

  function refreshBatchWeightsButton(eligible) {
    visit.latestBatchAnimals = eligible;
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
        const animals = visit.latestBatchAnimals.slice();
        if (!animals.length) return;
        openGroupWeightsSheet({
          animals,
          subtitle: batchWeightsSubtitle(animals.length),
        }, operationId);
      },
    }, [t('animal.batchWeights')]));
    refreshBatchWeightsButton(visit.latestBatchAnimals);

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
            animalIds: visit.visibleAnimalIds.slice(),
            recheckIds: visit.visibleRecheckIds.slice(),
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

  return { refreshBatchWeightsButton, renderActionsBar };
}
