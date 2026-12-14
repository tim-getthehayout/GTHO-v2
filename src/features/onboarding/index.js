/** @file Onboarding wizard — first-run setup: operation, farm, species, seed data */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { add, addAndAwaitQueue, getAll, getSyncAdapter, isQueueAcked } from '../../data/store.js';
import { listUnacked } from '../../data/unacked.js';
import { bindOnboardingHeldRelease, holdOnboardingWrites } from './held-sync.js';
import { getUser } from '../auth/session.js';
import { isUserProfilesReleased } from '../../data/schema-release.js';
import { saveOwnProfile } from '../profile/profile-store.js';
import { validateProfileAnswers, profileFromMetadata } from '../profile/profile-rules.js';
import { emptyProfileAnswers, knownIdentity, renderProfileFields, profileReviewRows } from '../profile/profile-form.js';
import { create as createOperation, validate as validateOperation, toOnboardingSupabaseShape as opToSb } from '../../entities/operation.js';
import { create as createFarm, validate as validateFarm, toSupabaseShape as farmToSb } from '../../entities/farm.js';
import { create as createFarmSetting, validate as validateFarmSetting, toSupabaseShape as fsToSb } from '../../entities/farm-setting.js';
import { isArchivedMetricsSettingReleased } from '../settings/report-preferences.js';
import { create as createOpMember, validate as validateOpMember, toSupabaseShape as memberToSb } from '../../entities/operation-member.js';
import { create as createUserPref, validate as validateUserPref, toSupabaseShape as prefToSb } from '../../entities/user-preference.js';
import { create as createAnimalClass, validate as validateAnimalClass, toSupabaseShape as classToSb } from '../../entities/animal-class.js';
import { create as createTreatmentCat, validate as validateTreatmentCat, toSupabaseShape as treatCatToSb } from '../../entities/treatment-category.js';
import { create as createInputProductCat, validate as validateInputProductCat, toSupabaseShape as prodCatToSb } from '../../entities/input-product-category.js';
import { create as createForageType, validate as validateForageType, toSupabaseShape as forageToSb } from '../../entities/forage-type.js';
import {
  ANIMAL_CLASSES_BY_SPECIES,
  DEFAULT_TREATMENT_CATEGORIES,
  DEFAULT_INPUT_PRODUCT_CATEGORIES,
  DEFAULT_FORAGE_TYPES,
} from './seed-data.js';

/**
 * Check if onboarding is needed (no operations exist for this user).
 * @returns {boolean}
 */
export function needsOnboarding() {
  return getAll('operations').length === 0;
}

/**
 * Render the onboarding wizard.
 * Signup hardening (brief §4; once 069 is released): an "About you" step before the review asks how they
 * found GTHO, intended use and herd size (required), phone and website (optional), and name / country /
 * state when the signup metadata lacks them. The review shows the answers; Confirm saves them with
 * profile_completed_at (executeOnboarding). Before 069 is released the wizard is the four steps as before.
 * @param {HTMLElement} container
 * @param {Function} onComplete - Called when onboarding finishes
 * @param {{profilesReleased?: boolean, execute?: Function}} [opts]
 */
export function renderOnboarding(container, onComplete, opts = {}) {
  let step = 1;
  const withProfile = opts.profilesReleased ?? isUserProfilesReleased();
  const execute = opts.execute ?? executeOnboarding;
  const totalSteps = withProfile ? 5 : 4;
  const PROFILE_STEP = 4;
  const REVIEW_STEP = withProfile ? 5 : 4;
  const data = {
    operationName: '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    unitSystem: 'imperial',
    farmName: '',
    farmArea: '',
    species: [],
    profile: null,
  };
  const profileAnswers = emptyProfileAnswers();

  function render() {
    clear(container);
    const wizard = el('div', { className: 'onboarding', 'data-testid': 'onboarding-wizard' }, [
      renderDots(),
      renderStep(),
    ]);
    container.appendChild(wizard);
  }

  function renderDots() {
    const dots = [];
    for (let i = 1; i <= totalSteps; i++) {
      dots.push(el('span', {
        className: `wizard-dot${i === step ? ' active' : ''}${i < step ? ' done' : ''}`,
        'data-testid': `onboarding-dot-${i}`,
      }));
    }
    return el('div', { className: 'wizard-dots' }, dots);
  }

  function renderStep() {
    if (step === 1) return renderStep1();
    if (step === 2) return renderStep2();
    if (step === 3) return renderStep3();
    if (withProfile && step === PROFILE_STEP) return renderProfileStep();
    return renderStep4();
  }

  function renderProfileStep() {
    const identity = knownIdentity(null, getUser());
    const errorEl = el('div', { className: 'auth-error', 'data-testid': 'onboarding-profile-error' });
    return el('div', { className: 'wizard-step', 'data-testid': 'onboarding-profile-step' }, [
      el('h2', { className: 'wizard-step-title' }, [t('profile.stepTitle')]),
      el('p', { className: 'form-hint' }, [t('profile.intro')]),
      renderProfileFields(profileAnswers, { role: 'owner', askIdentity: !identity }),
      errorEl,
      el('div', { className: 'btn-row wizard-actions' }, [
        el('button', {
          className: 'btn btn-outline',
          'data-testid': 'onboarding-back-profile',
          onClick: () => { step = 3; render(); },
        }, [t('action.back')]),
        el('button', {
          className: 'btn btn-green',
          'data-testid': 'onboarding-next-profile',
          onClick: () => {
            clear(errorEl);
            const out = validateProfileAnswers(profileAnswers, { role: 'owner', askIdentity: !identity });
            if (out.error) {
              errorEl.appendChild(el('span', {}, [t(out.error)]));
              return;
            }
            data.profile = { ...(identity ?? {}), ...out.row };
            step = REVIEW_STEP;
            render();
          },
        }, [t('action.next')]),
      ]),
    ]);
  }

  function renderStep1() {
    const nameInput = el('input', {
      type: 'text',
      className: 'auth-input',
      placeholder: t('onboarding.operationName'),
      value: data.operationName,
      'data-testid': 'onboarding-operation-name',
    });

    const tzInput = el('input', {
      type: 'text',
      className: 'auth-input',
      placeholder: t('onboarding.timezone'),
      value: data.timezone,
      'data-testid': 'onboarding-timezone',
    });

    return el('div', { className: 'wizard-step' }, [
      el('h2', { className: 'wizard-step-title' }, [t('onboarding.step1Title')]),
      el('label', { className: 'form-label' }, [t('onboarding.operationName')]),
      nameInput,
      el('label', { className: 'form-label' }, [t('onboarding.timezone')]),
      tzInput,
      el('label', { className: 'form-label' }, [t('settings.unitSystem')]),
      el('div', { className: 'btn-row' }, [
        el('button', {
          className: `btn btn-sm ${data.unitSystem === 'imperial' ? 'btn-green' : 'btn-outline'}`,
          'data-testid': 'onboarding-unit-imperial',
          onClick: () => { data.unitSystem = 'imperial'; render(); },
        }, [t('settings.imperial')]),
        el('button', {
          className: `btn btn-sm ${data.unitSystem === 'metric' ? 'btn-green' : 'btn-outline'}`,
          'data-testid': 'onboarding-unit-metric',
          onClick: () => { data.unitSystem = 'metric'; render(); },
        }, [t('settings.metric')]),
      ]),
      el('div', { className: 'btn-row wizard-actions' }, [
        el('button', {
          className: 'btn btn-green',
          'data-testid': 'onboarding-next-1',
          onClick: () => {
            data.operationName = nameInput.value.trim();
            data.timezone = tzInput.value.trim() || 'UTC';
            if (!data.operationName) return;
            step = 2;
            render();
          },
        }, [t('action.next')]),
      ]),
    ]);
  }

  function renderStep2() {
    const nameInput = el('input', {
      type: 'text',
      className: 'auth-input',
      placeholder: t('onboarding.farmName'),
      value: data.farmName,
      'data-testid': 'onboarding-farm-name',
    });

    const areaInput = el('input', {
      type: 'number',
      className: 'auth-input',
      placeholder: t('onboarding.farmArea'),
      value: data.farmArea,
      'data-testid': 'onboarding-farm-area',
    });

    return el('div', { className: 'wizard-step' }, [
      el('h2', { className: 'wizard-step-title' }, [t('onboarding.step2Title')]),
      el('label', { className: 'form-label' }, [t('onboarding.farmName')]),
      nameInput,
      el('label', { className: 'form-label' }, [t('onboarding.farmArea')]),
      areaInput,
      el('p', { className: 'form-hint' }, [t('onboarding.farmAreaOptional')]),
      el('div', { className: 'btn-row wizard-actions' }, [
        el('button', {
          className: 'btn btn-outline',
          'data-testid': 'onboarding-back-2',
          onClick: () => { step = 1; render(); },
        }, [t('action.back')]),
        el('button', {
          className: 'btn btn-green',
          'data-testid': 'onboarding-next-2',
          onClick: () => {
            data.farmName = nameInput.value.trim();
            data.farmArea = areaInput.value;
            if (!data.farmName) return;
            step = 3;
            render();
          },
        }, [t('action.next')]),
      ]),
    ]);
  }

  function renderStep3() {
    const speciesOptions = [
      { key: 'beef_cattle', label: t('onboarding.beefCattle') },
      { key: 'dairy_cattle', label: t('onboarding.dairyCattle') },
      { key: 'sheep', label: t('onboarding.sheep') },
      { key: 'goat', label: t('onboarding.goat') },
    ];

    const errorEl = el('div', { className: 'auth-error', 'data-testid': 'onboarding-species-error' });

    const toggles = speciesOptions.map(opt => {
      const isSelected = data.species.includes(opt.key);
      return el('button', {
        type: 'button',
        className: `species-toggle${isSelected ? ' selected' : ''}`,
        'data-testid': `onboarding-species-${opt.key}`,
        onClick: () => {
          if (data.species.includes(opt.key)) {
            data.species = data.species.filter(s => s !== opt.key);
          } else {
            data.species.push(opt.key);
          }
          render();
        },
      }, [opt.label]);
    });

    return el('div', { className: 'wizard-step' }, [
      el('h2', { className: 'wizard-step-title' }, [t('onboarding.step3Title')]),
      el('p', { className: 'form-hint' }, [t('onboarding.step3Desc')]),
      el('div', { className: 'species-grid', 'data-testid': 'onboarding-species-grid' }, toggles),
      errorEl,
      el('div', { className: 'btn-row wizard-actions' }, [
        el('button', {
          className: 'btn btn-outline',
          'data-testid': 'onboarding-back-3',
          onClick: () => { step = 2; render(); },
        }, [t('action.back')]),
        el('button', {
          className: 'btn btn-green',
          'data-testid': 'onboarding-next-3',
          onClick: () => {
            clear(errorEl);
            if (data.species.length === 0) {
              errorEl.appendChild(el('span', {}, [t('onboarding.noSpecies')]));
              return;
            }
            step = 4; // the profile step when 069 is released, else the review
            render();
          },
        }, [t('action.next')]),
      ]),
    ]);
  }

  function renderStep4() {
    const classCount = data.species.reduce((sum, s) => sum + (ANIMAL_CLASSES_BY_SPECIES[s]?.length || 0), 0);
    const speciesLabels = {
      beef_cattle: t('onboarding.beefCattle'),
      dairy_cattle: t('onboarding.dairyCattle'),
      sheep: t('onboarding.sheep'),
      goat: t('onboarding.goat'),
    };

    const statusEl = el('div', { className: 'auth-info', 'data-testid': 'onboarding-status' });

    return el('div', { className: 'wizard-step' }, [
      el('h2', { className: 'wizard-step-title' }, [t('onboarding.step4Title')]),
      el('p', { className: 'form-hint' }, [t('onboarding.step4Desc')]),
      el('div', { className: 'card review-card' }, [
        el('div', { className: 'review-row' }, [
          el('span', { className: 'review-label' }, [t('onboarding.operationLabel')]),
          el('span', { className: 'review-value' }, [data.operationName]),
        ]),
        el('div', { className: 'review-row' }, [
          el('span', { className: 'review-label' }, [t('settings.unitSystem')]),
          el('span', { className: 'review-value' }, [data.unitSystem === 'metric' ? t('settings.metric') : t('settings.imperial')]),
        ]),
        el('div', { className: 'review-row' }, [
          el('span', { className: 'review-label' }, [t('onboarding.farmLabel')]),
          el('span', { className: 'review-value' }, [data.farmName]),
        ]),
        el('div', { className: 'review-row' }, [
          el('span', { className: 'review-label' }, [t('onboarding.speciesLabel')]),
          el('span', { className: 'review-value' }, [data.species.map(s => speciesLabels[s]).join(', ')]),
        ]),
        el('div', { className: 'review-row' }, [
          el('span', { className: 'review-label' }),
          el('span', { className: 'review-value form-hint' }, [t('onboarding.classesWillSeed', { count: classCount })]),
        ]),
        ...profileReviewRows(withProfile ? data.profile : null).map(([labelKey, value]) => el('div', { className: 'review-row', 'data-testid': 'onboarding-review-profile' }, [
          el('span', { className: 'review-label' }, [t(labelKey)]),
          el('span', { className: 'review-value' }, [value]),
        ])),
      ]),
      statusEl,
      el('div', { className: 'btn-row wizard-actions' }, [
        el('button', {
          className: 'btn btn-outline',
          'data-testid': 'onboarding-back-4',
          onClick: () => { step = withProfile ? PROFILE_STEP : 3; render(); },
        }, [t('action.back')]),
        el('button', {
          className: 'btn btn-green',
          'data-testid': 'onboarding-confirm',
          onClick: async (e) => {
            e.target.disabled = true;
            statusEl.textContent = t('onboarding.creating');
            try {
              await execute(data);
              onComplete();
            } catch {
              statusEl.textContent = t('error.generic');
              e.target.disabled = false;
            }
          },
        }, [t('action.confirm')]),
      ]),
    ]);
  }

  render();
}

/**
 * Save a later onboarding row. When `held` is set, persist locally only and
 * collect a table/id ref for the held list; otherwise queue immediately
 * (online path, member already acked). Release re-reads the current local
 * row, so this must not snapshot `toSb(record)` at hold time.
 */
function addLater(entityType, record, validateFn, toSb, table, held) {
  if (held) {
    add(entityType, record, validateFn);
    held.entries.push({ table, entityType, id: record.id, operation: 'insert' });
    return;
  }
  add(entityType, record, validateFn, toSb, table);
}

function isRowUnacked(table, id) {
  return listUnacked().some(mark => mark.table === table && mark.id === id);
}

/** Re-send an already-persisted row without adding a second local record. */
async function awaitExistingInsert(table, record, toSb) {
  const adapter = getSyncAdapter();
  if (!adapter || typeof adapter.enqueueWrite !== 'function') return { confirmed: false, outcome: null };
  const handle = adapter.enqueueWrite(table, toSb(record), 'insert');
  const outcome = await handle.result;
  if (isQueueAcked(outcome)) return { confirmed: true, outcome };
  if (outcome?.queued || outcome?.waiting === 'auth' || outcome?.auth === true || outcome?.cancelled) {
    return { confirmed: false, outcome };
  }
  const error = new Error(outcome?.error || 'sync-failed');
  error.outcome = outcome;
  throw error;
}

/**
 * Execute the onboarding save sequence (#388 / I.3).
 * Sends `operations`, then the bootstrap owner `operation_members` row, each
 * awaited and queue-confirmed, before any other row is queued. Offline or
 * signed out, the member is held until `operations` is server-acked, then
 * later rows are held until the member is acked — persisted, keyed to the
 * member id. A failed or dead-lettered confirm throws so later rows are not
 * sent; a later refused member flush leaves the hold in place and surfaces
 * the existing sync-error path. Insert, not upsert (OI-0054). The first
 * member row is the owner, with user_id = the caller. A retry after a failed
 * confirm reuses the existing local operation (and member, if present).
 * @param {object} data wizard answers
 */
export async function executeOnboarding(data) {
  const user = getUser();
  const userId = user?.id;
  if (!userId) throw new Error('onboarding-requires-signed-in-user');

  // Signup hardening §4, §5: the first-run answers (069 released) are saved first, online, with
  // profile_completed_at, so guided setup can start right after. Offline they wait and go out on
  // reconnect (test 22); a failed profile save never stops the farm being created.
  if (data.profile && isUserProfilesReleased()) {
    const stamp = new Date().toISOString();
    await saveOwnProfile(userId, { ...data.profile, profile_completed_at: stamp, prompt_seen_at: stamp });
  }
  // §4: the owner's full name becomes the owner member's display name (new operations only).
  const ownerName = data.profile?.full_name || profileFromMetadata(user?.user_metadata).full_name || null;

  // 1. Create (or reuse) the operation and wait for the queue to settle it.
  let operation = getAll('operations')[0];
  let opConfirmed;
  if (operation) {
    opConfirmed = !isRowUnacked('operations', operation.id);
  } else {
    operation = createOperation({
      name: data.operationName,
      timezone: data.timezone,
      unitSystem: data.unitSystem,
    });
    const opResult = await addAndAwaitQueue('operations', operation, validateOperation, opToSb, 'operations');
    opConfirmed = opResult.confirmed;
  }

  // 2. Create (or reuse) the bootstrap owner member and wait before any other send.
  const existingMember = getAll('operationMembers').find(row => row.operationId === operation.id && row.userId === userId);
  let member = existingMember;
  let memberConfirmed = false;
  if (existingMember) {
    memberConfirmed = !isRowUnacked('operation_members', member.id);
    // A failed confirm can leave the member in the store with no later rows
    // and no unacked mark (adapters that do not persist marks). Re-send it
    // so a retry does not queue farm-scoped rows ahead of a member ack.
    if (opConfirmed && !getAll('farms').length) {
      const memberResult = await awaitExistingInsert('operation_members', member, memberToSb);
      memberConfirmed = memberResult.confirmed;
    }
  } else {
    member = createOpMember({
      operationId: operation.id,
      userId,
      displayName: ownerName || user?.email?.split('@')[0] || 'Owner',
      email: user?.email || '',
      role: 'owner',
      acceptedAt: new Date().toISOString(),
    });
    if (opConfirmed) {
      const memberResult = await addAndAwaitQueue('operationMembers', member, validateOpMember, memberToSb, 'operation_members');
      memberConfirmed = memberResult.confirmed;
    } else {
      add('operationMembers', member, validateOpMember);
    }
  }

  // Already completed locally (retry after a finished first attempt).
  if (getAll('farms').length) return;

  const held = memberConfirmed ? null : { entries: [] };

  // 3. Create farm
  const farm = createFarm({
    operationId: operation.id,
    name: data.farmName,
    areaHectares: data.farmArea ? parseFloat(data.farmArea) : null,
  });
  addLater('farms', farm, validateFarm, farmToSb, 'farms', held);

  // 4. Create farm_settings with defaults
  const farmSettings = createFarmSetting({
    farmId: farm.id,
    operationId: operation.id,
    // OI-0251: locked default 'include' once schema 50 is released (column is NOT NULL DEFAULT true).
    includeArchivedLocationsInMetrics: isArchivedMetricsSettingReleased() ? true : null,
  });
  addLater('farmSettings', farmSettings, validateFarmSetting, fsToSb, 'farm_settings', held);

  // 5. Create user_preferences with defaults
  const prefs = createUserPref({
    operationId: operation.id,
    userId: userId,
  });
  addLater('userPreferences', prefs, validateUserPref, prefToSb, 'user_preferences', held);

  // 6. Seed animal_classes based on species selection
  for (const species of data.species) {
    const classes = ANIMAL_CLASSES_BY_SPECIES[species] || [];
    for (const cls of classes) {
      const animalClass = createAnimalClass({
        operationId: operation.id,
        name: cls.name,
        species: species,
        role: cls.role,
        defaultWeightKg: cls.defaultWeightKg,
        dmiPct: cls.dmiPct,
        dmiPctLactating: cls.dmiPctLactating,
        excretionNRate: cls.excretionNRate,
        excretionPRate: cls.excretionPRate,
        excretionKRate: cls.excretionKRate,
        weaningAgeDays: cls.weaningAgeDays,
      });
      addLater('animalClasses', animalClass, validateAnimalClass, classToSb, 'animal_classes', held);
    }
  }

  // 7. Seed default treatment_categories
  for (const name of DEFAULT_TREATMENT_CATEGORIES) {
    addLater('treatmentCategories', createTreatmentCat({
      operationId: operation.id,
      name,
      isDefault: true,
    }), validateTreatmentCat, treatCatToSb, 'treatment_categories', held);
  }

  // 8. Seed default input_product_categories
  for (const name of DEFAULT_INPUT_PRODUCT_CATEGORIES) {
    addLater('inputProductCategories', createInputProductCat({
      operationId: operation.id,
      name,
      isDefault: true,
    }), validateInputProductCat, prodCatToSb, 'input_product_categories', held);
  }

  // 9. Seed default forage_types
  for (const ft of DEFAULT_FORAGE_TYPES) {
    addLater('forageTypes', createForageType({
      operationId: operation.id,
      name: ft.name,
      dmPct: ft.dmPct,
      dmKgPerCmPerHa: ft.dmKgPerCmPerHa,
      minResidualHeightCm: ft.minResidualHeightCm,
      utilizationPct: ft.utilizationPct,
      isSeeded: true,
    }), validateForageType, forageToSb, 'forage_types', held);
  }

  if (held) {
    if (!opConfirmed) {
      holdOnboardingWrites({
        memberId: member.id,
        awaiting: { table: 'operations', id: operation.id },
        stages: [
          {
            entries: [{ table: 'operation_members', entityType: 'operationMembers', id: member.id, operation: 'insert' }],
            thenAwait: { table: 'operation_members', id: member.id },
          },
          { entries: held.entries, thenAwait: null },
        ],
      });
    } else {
      holdOnboardingWrites({
        memberId: member.id,
        awaiting: { table: 'operation_members', id: member.id },
        stages: [{ entries: held.entries, thenAwait: null }],
      });
    }
    bindOnboardingHeldRelease(getSyncAdapter());
  }

  // Unit standards are pulled read-only; onboarding never seeds them.
}
