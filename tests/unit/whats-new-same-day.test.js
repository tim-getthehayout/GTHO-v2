/** @file The "App updated" toast also follows changes to the latest release's lines. */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { RELEASE_NOTES } from '../../src/data/release-notes.js';
import * as whatsNew from '../../src/pwa/whats-new.js';
import { resetSheetScrollLock } from '../../src/ui/sheet.js';

const SIG_KEY = 'gtho_whats_new_last_seen_sig';
const ID_KEY = 'gtho_whats_new_last_seen';

beforeAll(() => setLocale('en', en));
beforeEach(() => {
  whatsNew.closeWhatsNew();
  resetSheetScrollLock();
  document.body.innerHTML = '';
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  whatsNew.closeWhatsNew();
  resetSheetScrollLock();
  document.body.innerHTML = '';
  localStorage.clear();
});

const original = () => [
  { id: '2026-12-29', date: '2026-12-29', title: 'Today', highlights: ['First change.'] },
  { id: '2026-12-28', date: '2026-12-28', title: 'Yesterday', highlights: ['Earlier change.'] },
];

function load(releases, extra = {}) {
  const showNotice = vi.fn(() => whatsNew.showAppUpdatedToast());
  document.querySelector('[data-testid="whats-new-updated-toast"]')?.remove();
  const decision = whatsNew.runAppUpdateNotice({ releases, brandNewDevice: false, showNotice, ...extra });
  const toast = document.querySelector('[data-testid="whats-new-updated-toast"]');
  expect(Boolean(toast)).toBe(showNotice.mock.calls.length > 0);
  return { decision, toast: Boolean(toast), text: toast ? toast.textContent : '' };
}

describe('App updated toast and same-day release lines', () => {
  it('same id and same lines: no toast', () => {
    localStorage.setItem(ID_KEY, '2026-12-28');
    expect(load(original()).toast).toBe(true);
    expect(load(original()).decision).toEqual({ action: 'none', storeId: null });
  });

  it('same id with a line added shows the toast, writes both keys, and does not show on reload', () => {
    localStorage.setItem(ID_KEY, '2026-12-28');
    load(original());
    const before = localStorage.getItem(SIG_KEY);

    const changed = original();
    changed[0].highlights.push('Another change the same day.');
    const first = load(changed);
    expect(first.toast).toBe(true);
    expect(first.text).toContain('App updated');
    expect(first.text).toContain("What's new");
    expect(localStorage.getItem(ID_KEY)).toBe('2026-12-29');
    expect(localStorage.getItem(SIG_KEY)).toMatch(/^[0-9a-f]{8}$/);
    expect(localStorage.getItem(SIG_KEY)).not.toBe(before);

    expect(load(changed).toast).toBe(false);

    const edited = original();
    edited[0].highlights[0] = 'First change, reworded.';
    edited[0].highlights.push('Another change the same day.');
    expect(load(edited).toast).toBe(true);
    expect(load(edited).toast).toBe(false);
  });

  it('a new id shows the toast', () => {
    localStorage.setItem(ID_KEY, '2026-12-29');
    const next = [
      { id: '2026-12-30', date: '2026-12-30', title: 'Tomorrow', highlights: ['First change.'] },
      ...original(),
    ];
    expect(load(next).toast).toBe(true);
    expect(localStorage.getItem(ID_KEY)).toBe('2026-12-30');
    expect(load(next).toast).toBe(false);
  });

  it('a matching id without a signature shows the toast once', () => {
    localStorage.setItem(ID_KEY, '2026-12-29');
    expect(localStorage.getItem(SIG_KEY)).toBeNull();
    expect(load(original()).toast).toBe(true);
    expect(localStorage.getItem(ID_KEY)).toBe('2026-12-29');
    expect(localStorage.getItem(SIG_KEY)).toBeTruthy();
    expect(load(original()).toast).toBe(false);
  });

  it("opening What's new writes both keys, so a later load shows no toast", () => {
    const latest = RELEASE_NOTES[0];
    localStorage.setItem(ID_KEY, latest.id);
    whatsNew.openWhatsNew({ trigger: null });
    whatsNew.closeWhatsNew();
    expect(localStorage.getItem(ID_KEY)).toBe(latest.id);
    expect(localStorage.getItem(SIG_KEY)).toMatch(/^[0-9a-f]{8}$/);
    expect(load(RELEASE_NOTES).toast).toBe(false);
  });

  it('no stored id keeps the current first-load behavior', () => {
    expect(load(original(), { brandNewDevice: true })).toEqual({
      decision: { action: 'silent-store', storeId: '2026-12-29' }, toast: false, text: '',
    });
    expect(localStorage.getItem(ID_KEY)).toBe('2026-12-29');
    expect(load(original(), { brandNewDevice: true }).toast).toBe(false);

    localStorage.clear();
    const returning = load(original(), { brandNewDevice: false });
    expect(returning.decision).toEqual({ action: 'notice', storeId: '2026-12-29' });
    expect(returning.toast).toBe(true);
    expect(localStorage.getItem(ID_KEY)).toBe('2026-12-29');
    expect(load(original(), { brandNewDevice: false }).toast).toBe(false);
  });

  it('the signature is deterministic and ignores object key order and whitespace around lines', async () => {
    const signature = whatsNew.releaseSignature;
    expect(typeof signature).toBe('function');
    const entry = original()[0];
    const sig = signature(entry);
    expect(sig).toMatch(/^[0-9a-f]{8}$/);
    expect(signature({ highlights: ['  First change. \n'], title: 'Other title', id: '2026-12-29', date: '2026-12-29' })).toBe(sig);

    vi.resetModules();
    const reloaded = await import('../../src/pwa/whats-new.js');
    expect(reloaded.releaseSignature(entry)).toBe(sig);

    expect(signature({ ...entry, id: '2026-12-30' })).not.toBe(sig);
    expect(signature({ ...entry, highlights: ['One', 'Two'] }))
      .not.toBe(signature({ ...entry, highlights: ['Two', 'One'] }));
  });
});
