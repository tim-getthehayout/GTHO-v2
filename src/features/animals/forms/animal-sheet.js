import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { Sheet } from '../../../ui/sheet.js';
import { isCertificationCaptureReleased } from '../../../data/schema-release.js';
import { openCullSheet, buildCulledBanner } from '../cull-sheet.js';
import { isCertificationRecordsReleased } from '../../../data/schema-release.js';
import { isAnimalArchived } from '../../cert/certification-helpers.js';
import { renderAttachmentsSection } from '../../cert/attachments-section.js';
import { mountAnimalCertSection } from '../cert-capture.js';
import { animalSheet, setAnimalSheet } from '../state/animals-state.js';
import { deleteAnimalFromEdit, archiveAnimalFromEdit, restoreAnimalFromEdit } from '../detail/animal-removal.js';
import { saveAnimal } from './save-animal.js';
import { buildAnimalIdentityFields } from './animal-identity-fields.js';
import { buildAnimalWeightFields } from './animal-weight-fields.js';
import { buildAnimalDamFields } from './animal-dam-fields.js';
import { buildAnimalSireFields } from './animal-sire-fields.js';
import { buildAnimalDetailSections } from '../detail/animal-detail-sections.js';

// ─── Animal Sheet (Add/Edit) ────────────────────────────────────────────

function ensureAnimalSheetDOM() {
  if (document.getElementById('ae-sheet-wrap')) return;
  document.body.appendChild(el('div', { className: 'sheet-wrap', id: 'ae-sheet-wrap', style: { zIndex: '210' } }, [
    el('div', { className: 'sheet-backdrop', onClick: () => animalSheet?.close() }),
    el('div', { className: 'sheet-panel', id: 'ae-sheet-panel', style: { maxHeight: 'min(92dvh, 92vh)', overflowY: 'auto' } }),
  ]));
}

export function openAnimalSheet(existingAnimal, operationId, farmId) {
  ensureAnimalSheetDOM();
  if (!animalSheet) setAnimalSheet(new Sheet('ae-sheet-wrap'));
  const panel = document.getElementById('ae-sheet-panel');
  if (!panel) return;
  clear(panel);

  const { isEdit, unitSys, classes, previousGroupId, inputs, sexState, kind, kindButtons, setSyncKind, runSyncKind, tagRow, classFilterSlot, lotTotalEl, compositeBlock, groupPicker } =
    buildAnimalIdentityFields({ existingAnimal, operationId, panel });
  const { weightRecords, weightRow } = buildAnimalWeightFields({ existingAnimal, operationId, panel, isEdit, unitSys, inputs, lotTotalEl, groupPicker });
  const { allAnimals, damRow } = buildAnimalDamFields({ existingAnimal, operationId, panel, isEdit, classes, inputs, kind, classFilterSlot });
  const { sireRow } = buildAnimalSireFields({ existingAnimal, operationId, panel, inputs, allAnimals });

  // Notes
  inputs.notes = el('input', { type: 'text', value: existingAnimal?.notes || '' });
  panel.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Notes']), inputs.notes]));
  const certSlot = el('div', { 'data-testid': 'animal-cert-slot' });
  panel.appendChild(certSlot);
  inputs.certReady = mountAnimalCertSection(certSlot, { existingAnimal, operationId, inputs });
  if (isEdit && isCertificationRecordsReleased()) {
    const animalAttachments = renderAttachmentsSection({
      operationId,
      subjectType: 'animal',
      subjectId: existingAnimal.id,
      saved: true,
    });
    if (animalAttachments) panel.appendChild(animalAttachments);
  }

  // OI-0132 / SP-14: Birth date now lives in the Dam+Birth-date shared row
  // above. `inputs.birthDate` was created there; `inputs.name` is still stubbed
  // here because the Name field was dropped in a prior UI pass.
  buildAnimalDetailSections({ existingAnimal, operationId, panel, isEdit, unitSys, inputs, weightRecords, allAnimals });

  // ── Cull section (individuals and composites) ──
  if (isEdit) {
    panel.appendChild(el('div', { style: { marginTop: '10px' } }));
    if (existingAnimal.active === false) {
      panel.appendChild(buildCulledBanner(existingAnimal, () => animalSheet.close()));
    } else {
      panel.appendChild(el('button', {
        className: 'btn btn-sm',
        style: { width: 'auto', background: 'var(--amber)', color: 'white' },
        'data-testid': 'open-cull-sheet',
        onClick: () => openCullSheet(existingAnimal, operationId, () => animalSheet.close()),
      }, [t('animal.cullAnimal')]));
    }
  }

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'animal-edit-status' });
  panel.appendChild(statusEl);

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '10px' } }, [
    el('button', { className: 'btn btn-green', onClick: () => saveAnimal(existingAnimal, sexState, inputs, operationId, farmId, previousGroupId, statusEl) }, ['Save']),
    isEdit && isCertificationCaptureReleased()
      ? (isAnimalArchived(existingAnimal)
        ? el('button', {
          className: 'btn btn-outline',
          style: { width: 'auto', padding: '12px 16px' },
          'data-testid': `animal-restore-${existingAnimal.id}`,
          onClick: () => restoreAnimalFromEdit(existingAnimal.id),
        }, [t('cert.restore')])
        : el('button', {
          className: 'btn btn-outline',
          style: { width: 'auto', padding: '12px 16px' },
          'data-testid': `animal-archive-${existingAnimal.id}`,
          onClick: () => archiveAnimalFromEdit(existingAnimal.id),
        }, [t('cert.archive')]))
      : (isEdit ? el('button', {
        className: 'btn btn-red',
        style: { width: 'auto', padding: '12px 16px' },
        'data-testid': 'animal-delete-btn',
        onClick: () => deleteAnimalFromEdit(existingAnimal.id, statusEl),
      }, ['Delete']) : null),
    el('button', { className: 'btn btn-outline', onClick: () => animalSheet.close() }, ['Cancel']),
  ].filter(Boolean)));

  inputs.kind = kind;
  setSyncKind(() => {
    const composite = kind.value === 'composite';
    tagRow.style.display = composite ? 'none' : '';
    compositeBlock.style.display = composite ? '' : 'none';
    damRow.style.display = composite ? 'none' : 'flex';
    sireRow.style.display = composite ? 'none' : '';
    if (!isEdit) weightRow.style.display = composite ? 'none' : '';
    for (const [key, btn] of Object.entries(kindButtons)) {
      btn.className = kind.value === key ? 'btn btn-teal btn-xs' : 'btn btn-outline btn-xs';
    }
  });
  runSyncKind();

  animalSheet.open();
}

// OI-0093: openAnimalMoveSheet removed along with the bulk action bar. Per-animal
// group changes now flow through Edit Animal → group picker. Group-level moves
// use the Move wizard (Events screen).
