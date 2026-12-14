/** @file #437 PR D D1b-2 — the one-screen guided bootstrap (brief §3.1, T1). */
import { describe, it, expect, vi } from 'vitest';
import { renderGuidedBootstrap, bootstrapData, deviceTimeZone } from '../../../src/features/onboarding/bootstrap.js';

const intlWith = (zone) => ({ DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: zone }) }) });
const q = (root, id) => root.querySelector(`[data-testid="${id}"]`);
const type = (input, value) => { input.value = value; input.dispatchEvent(new Event('input')); };
// Schema 69 released: the guided bootstrap also asks the "About you" questions (no signed-in metadata here).
const answerProfile = (root) => {
  const pick = (id, v) => { const s = q(root, id); s.value = v; s.dispatchEvent(new Event('change')); };
  const nameInput = q(root, 'profile-full-name');
  if (nameInput) { type(nameInput, 'Ann Lee'); pick('profile-country', 'IE'); }
  pick('profile-how-heard', 'friend');
  pick('profile-intended-use', 'own_farm');
  pick('profile-herd-size', '25_100');
};

describe('guided bootstrap', () => {
  it('reads the device time zone and never falls back to UTC silently', () => {
    expect(deviceTimeZone(intlWith('America/New_York'))).toBe('America/New_York');
    expect(deviceTimeZone(intlWith(undefined))).toBeNull();
    expect(deviceTimeZone({})).toBeNull();
    expect(bootstrapData({ operationName: 'Hill Farm', unitSystem: 'imperial', species: ['sheep'], timezone: '' })).toEqual({ error: 'onboarding.guided.timezoneRequired' });
  });

  it('builds exactly the wizard data shape; farm name defaults to the operation name', () => {
    expect(bootstrapData({ operationName: ' Hill Farm ', farmName: '', unitSystem: 'metric', species: ['goat', 'sheep', 'x'], farmArea: ' 12 ', timezone: 'Europe/Dublin' }))
      .toEqual({ data: { operationName: 'Hill Farm', timezone: 'Europe/Dublin', unitSystem: 'metric', farmName: 'Hill Farm', farmArea: '12', species: ['sheep', 'goat'] } });
    expect(bootstrapData({ operationName: 'A', unitSystem: 'imperial', species: [], timezone: 'UTC' })).toEqual({ error: 'onboarding.noSpecies' });
    expect(bootstrapData({ operationName: '', unitSystem: 'imperial', species: ['sheep'], timezone: 'UTC' })).toEqual({ error: 'onboarding.guided.operationNameRequired' });
  });

  it('one screen: fills in, calls executeOnboarding once with the answers, then completes', async () => {
    const root = document.createElement('div');
    const execute = vi.fn(async () => {});
    const onComplete = vi.fn();
    renderGuidedBootstrap(root, { onComplete, execute, intl: intlWith('America/Chicago') });
    expect(q(root, 'onboarding-bootstrap')).not.toBeNull();
    expect(q(root, 'onboarding-wizard')).toBeNull();
    expect(q(root, 'bootstrap-timezone-value').textContent).toBe('America/Chicago');
    type(q(root, 'bootstrap-operation-name'), 'Joseph Farm');
    expect(q(root, 'bootstrap-farm-name').value).toBe('Joseph Farm');
    q(root, 'bootstrap-unit-metric').click();
    q(root, 'bootstrap-species-dairy_cattle').click();
    answerProfile(root);
    q(root, 'bootstrap-confirm').click();
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(execute).toHaveBeenCalledTimes(1);
    // Exact: the wizard data shape plus the About-you answers as data.profile (no extra or missing keys).
    expect(execute.mock.calls[0][0]).toEqual({
      operationName: 'Joseph Farm', timezone: 'America/Chicago', unitSystem: 'metric', farmName: 'Joseph Farm', farmArea: '', species: ['dairy_cattle'],
      profile: {
        full_name: 'Ann Lee', country: 'IE', region: null, how_heard: 'friend', how_heard_other: null,
        intended_use: 'own_farm', herd_size_band: '25_100', website: null, phone: null,
      },
    });
  });

  it('Change opens the time zone field; a device with no zone shows the field at once', () => {
    const root = document.createElement('div');
    renderGuidedBootstrap(root, { execute: vi.fn(), intl: intlWith('America/Chicago') });
    expect(q(root, 'bootstrap-timezone')).toBeNull();
    q(root, 'bootstrap-timezone-change').click();
    expect(q(root, 'bootstrap-timezone').value).toBe('America/Chicago');
    const bare = document.createElement('div');
    renderGuidedBootstrap(bare, { execute: vi.fn(), intl: {} });
    expect(q(bare, 'bootstrap-timezone').value).toBe('');
  });

  it('a validation miss or a failed save stays on the screen with a message', async () => {
    const root = document.createElement('div');
    const execute = vi.fn(async () => { throw new Error('offline'); });
    const onComplete = vi.fn();
    renderGuidedBootstrap(root, { onComplete, execute, intl: intlWith('UTC') });
    q(root, 'bootstrap-confirm').click();
    expect(q(root, 'bootstrap-error').textContent).not.toBe('');
    expect(execute).not.toHaveBeenCalled();
    type(q(root, 'bootstrap-operation-name'), 'A');
    q(root, 'bootstrap-species-sheep').click();
    answerProfile(root);
    q(root, 'bootstrap-confirm').click();
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(q(root, 'bootstrap-error').textContent).not.toBe(''));
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('with no injected execute, the default handler refuses without a signed-in user: error shown, not completed', async () => {
    const root = document.createElement('div');
    const onComplete = vi.fn();
    renderGuidedBootstrap(root, { onComplete, intl: intlWith('UTC'), profilesReleased: true });
    type(q(root, 'bootstrap-operation-name'), 'A');
    q(root, 'bootstrap-species-sheep').click();
    answerProfile(root);
    q(root, 'bootstrap-confirm').click();
    // 'error.generic' is the failed-save message; a validation miss would show its own key.
    await vi.waitFor(() => expect(q(root, 'bootstrap-error').textContent).toBe('error.generic'));
    expect(onComplete).not.toHaveBeenCalled();
    expect(q(root, 'bootstrap-confirm').disabled).toBe(false);
  });
});
