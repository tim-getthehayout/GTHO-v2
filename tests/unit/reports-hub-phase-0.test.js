
/**
 * Reports hub Phase 0: mobile More menu, hub landing, per-report routes, old-link redirects.
 * Design brief REPORTS_HUB_PHASES_LOCKED_2026-12-23.md section 2.
 */
import { describe, it, expect, beforeEach, beforeAll, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { _reset, add } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import {
  renderReportsScreen, renderReportRoute, REPORT_ROUTE_KEYS,
} from '../../src/features/reports/index.js';
import {
  getReportsTab, setReportsTab, consumePendingReportsTab,
} from '../../src/features/reports/report-tab-state.js';
import { route, initRouter, getRoutes } from '../../src/ui/router.js';
import '../../src/calcs/register-all.js';

vi.mock('../../src/features/auth/session.js', () => ({
  getUser: vi.fn(() => ({ id: 'u1', email: 'tim@example.com' })),
  logout: vi.fn(),
}));

const OP = '00000000-0000-0000-0000-0000000000aa';
const FARM = '00000000-0000-0000-0000-0000000000bb';
const KEYS = ['feed', 'dmiByGroup', 'dmiByAnimal', 'dmiForecast', 'storedFeed', 'npk', 'farmBalance', 'response', 'mapData', 'locationReport', 'hayHarvested', 'storedFeedInventory', 'storedFeedTrace', 'animals', 'season', 'certifier-packet', 'surveys', 'weaning'];

beforeAll(() => setLocale('en', en));

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  window.location.hash = '#/';
  consumePendingReportsTab();
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
});

afterEach(() => {
  consumePendingReportsTab();
  document.body.innerHTML = '';
});

function mount() {
  const root = document.createElement('main');
  document.body.appendChild(root);
  return root;
}

const q = (root, id) => root.querySelector('[data-testid="' + id + '"]');

describe('Reports hub landing', () => {
  it('shows the hub with cards grouped by category and no tab strip', () => {
    const root = mount();
    renderReportsScreen(root);
    expect(q(root, 'reports-hub')).not.toBeNull();
    expect(root.querySelector('.tab-strip')).toBeNull();
    expect(root.querySelector('h1').textContent).toBe('Reports');
    const categories = [...root.querySelectorAll('[data-testid^="reports-hub-category-"]')].map((s) => s.querySelector('h2').textContent);
    expect(categories).toEqual(['Feed & intake', 'Stored feed & harvest', 'Land & nutrients', 'Animals']);
    const inCat = (c) => [...q(root, 'reports-hub-category-' + c).querySelectorAll('[data-report-key]')].map((a) => a.dataset.reportKey);
    expect(inCat('feedIntake')).toEqual(['feed', 'dmiByGroup', 'dmiByAnimal', 'dmiForecast']);
    expect(inCat('storedFeedHarvest')).toEqual(['storedFeed', 'hayHarvested', 'storedFeedInventory', 'storedFeedTrace']);
    expect(inCat('landNutrients')).toEqual(['npk', 'farmBalance', 'response', 'mapData', 'locationReport']);
    expect(inCat('animals')).toEqual(['animals', 'season', 'certifier-packet', 'surveys', 'weaning']);
    for (const key of KEYS) {
      expect(q(root, 'reports-card-' + key).getAttribute('href')).toBe('#/reports/' + key);
    }
    expect(q(root, 'reports-card-hayHarvested').textContent).toBe('Hay harvested');
    expect(q(root, 'reports-card-response').textContent).toBe('Response');
  });

  it('keeps the shipped keys and registers one exact route per key in main.js', () => {
    expect(REPORT_ROUTE_KEYS).toEqual(KEYS);
    const main = readFileSync('src/main.js', 'utf8');
    expect(main).toContain("route('#/reports', renderReportsScreen);");
    expect(main).toContain('for (const key of REPORT_ROUTE_KEYS) route(');
    expect(main).toContain('renderReportRoute(key)');
    expect(Array.isArray(getRoutes())).toBe(true);
  });

  it('each report route renders the back link and the unchanged report content', () => {
    for (const key of KEYS) {
      const root = mount();
      renderReportRoute(key)(root);
      const back = q(root, 'reports-back-link');
      expect(back.textContent).toBe('\u2039 Reports');
      expect(back.getAttribute('href')).toBe('#/reports');
      expect(q(root, 'reports-tab-content').dataset.reportKey).toBe(key);
      expect(q(root, 'reports-hub')).toBeNull();
    }
    const s = mount();
    renderReportRoute('surveys')(s);
    expect(q(s, 'reports-placeholder-pasture-surveys').textContent).toContain('Pasture Surveys reports coming soon.');
    const w = mount();
    renderReportRoute('weaning')(w);
    expect(q(w, 'reports-placeholder-weaning').textContent).toContain('Weaning reports coming soon.');
  });
});

describe('old links and redirects', () => {
  it('the default feed tab is not pending, so #/reports shows the hub', () => {
    expect(getReportsTab()).toBe('feed');
    expect(consumePendingReportsTab()).toBeNull();
    window.location.hash = '#/reports';
    const root = mount();
    renderReportsScreen(root);
    expect(q(root, 'reports-hub')).not.toBeNull();
    expect(window.location.hash).toBe('#/reports');
  });

  it('a pending tab set off the hub opens that report once via replaceState', () => {
    window.location.hash = '#/feed';
    setReportsTab('storedFeed');
    expect(window.location.hash).toBe('#/feed');
    window.location.hash = '#/reports';
    const root = mount();
    renderReportsScreen(root);
    expect(window.location.hash).toBe('#/reports/storedFeed');
    expect(q(root, 'reports-back-link')).not.toBeNull();
    expect(q(root, 'reports-tab-content').dataset.reportKey).toBe('storedFeed');

    window.location.hash = '#/reports';
    const again = mount();
    renderReportsScreen(again);
    expect(q(again, 'reports-hub')).not.toBeNull();
    expect(window.location.hash).toBe('#/reports');
  });

  it('a direct report route clears a pending tab left by an old-link caller', () => {
    window.location.hash = '#/feed';
    setReportsTab('storedFeed');
    expect(window.location.hash).toBe('#/feed');
    const root = mount();
    renderReportRoute('npk')(root);
    expect(q(root, 'reports-tab-content').dataset.reportKey).toBe('npk');
    expect(consumePendingReportsTab()).toBeNull();
  });

  it('an unknown pending key falls back to the hub and does not change the hash', () => {
    window.location.hash = '#/reports';
    setReportsTab('nope');
    expect(window.location.hash).toBe('#/reports');
    const root = mount();
    renderReportsScreen(root);
    expect(q(root, 'reports-hub')).not.toBeNull();
    expect(window.location.hash).toBe('#/reports');
    expect(consumePendingReportsTab()).toBeNull();
  });

  it('setReportsTab on the hub opens that report now and leaves no pending key', () => {
    const container = mount();
    route('#/reports', renderReportsScreen);
    route('#/reports/storedFeed', renderReportRoute('storedFeed'));
    window.location.hash = '#/reports';
    initRouter(container);
    expect(q(container, 'reports-hub')).not.toBeNull();
    setReportsTab('storedFeed');
    expect(window.location.hash).toBe('#/reports/storedFeed');
    expect(consumePendingReportsTab()).toBeNull();
    expect(q(container, 'reports-tab-content').dataset.reportKey).toBe('storedFeed');
    window.location.hash = '#/reports';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(q(container, 'reports-hub')).not.toBeNull();
    expect(window.location.hash).toBe('#/reports');
  });

  it('setReportsTab applies a known key on a hub query that is not a report tab', () => {
    const container = mount();
    route('#/reports', renderReportsScreen);
    route('#/reports/npk', renderReportRoute('npk'));
    window.location.hash = '#/reports?view=1';
    initRouter(container);
    setReportsTab('npk');
    expect(window.location.hash).toBe('#/reports/npk');
    expect(consumePendingReportsTab()).toBeNull();
    expect(q(container, 'reports-tab-content').dataset.reportKey).toBe('npk');

    window.location.hash = '#/reports?tab=nope';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    setReportsTab('storedFeed');
    expect(window.location.hash).toBe('#/reports/storedFeed');
    expect(consumePendingReportsTab()).toBeNull();
  });

  it('setReportsTab does not apply when the hash already names a valid report tab', () => {
    window.location.hash = '#/reports?tab=feed';
    setReportsTab('storedFeed');
    expect(window.location.hash).toBe('#/reports?tab=feed');
    expect(consumePendingReportsTab()).toBe('storedFeed');
  });

  function backOnce() {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(window.location.hash), 50);
      window.addEventListener('popstate', () => {
        clearTimeout(timer);
        resolve(window.location.hash);
      }, { once: true });
      window.history.back();
    });
  }

  it('a plain click on the Reports back link replaces history so Back does not return to the report', async () => {
    const container = mount();
    route('#/before', (c) => { c.textContent = 'BEFORE'; });
    route('#/reports', renderReportsScreen);
    route('#/reports/feed', renderReportRoute('feed'));
    // Drain any async popstate queued by beforeEach's location.hash assignment in jsdom.
    await new Promise((r) => setTimeout(r, 0));
    window.history.pushState(null, '', '#/before');
    initRouter(container);
    expect(container.textContent).toBe('BEFORE');
    window.history.pushState(null, '', '#/reports');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(q(container, 'reports-hub')).not.toBeNull();
    window.history.pushState(null, '', '#/reports/feed');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(q(container, 'reports-tab-content').dataset.reportKey).toBe('feed');
    const lenBefore = window.history.length;
    const back = q(container, 'reports-back-link');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    back.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(window.history.length).toBe(lenBefore);
    expect(window.location.hash).toBe('#/reports');
    expect(q(container, 'reports-hub')).not.toBeNull();
    expect(await backOnce()).not.toBe('#/reports/feed');
    expect(await backOnce()).toBe('#/before');
  });

  it('a modified click on the Reports back link does not replace history', () => {
    const root = mount();
    window.location.hash = '#/reports/feed';
    renderReportRoute('feed')(root);
    const back = q(root, 'reports-back-link');
    for (const init of [
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
    ]) {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
      let prevented = false;
      const stop = (e) => { prevented = e.defaultPrevented; e.preventDefault(); };
      back.addEventListener('click', stop);
      back.dispatchEvent(event);
      back.removeEventListener('click', stop);
      expect(prevented).toBe(false);
      expect(window.location.hash).toBe('#/reports/feed');
    }
  });

  it('#/reports?tab=<key> opens that report; an unknown tab shows the hub', () => {
    window.location.hash = '#/reports?tab=hayHarvested';
    let root = mount();
    renderReportsScreen(root);
    expect(window.location.hash).toBe('#/reports/hayHarvested');
    expect(q(root, 'reports-tab-content').dataset.reportKey).toBe('hayHarvested');

    window.location.hash = '#/reports?tab=response';
    root = mount();
    renderReportsScreen(root);
    expect(window.location.hash).toBe('#/reports/response');

    window.location.hash = '#/reports?tab=nope';
    root = mount();
    renderReportsScreen(root);
    expect(q(root, 'reports-hub')).not.toBeNull();
  });

  it('the router sends an unknown #/reports/<key> to the hub and other unknown hashes to the dashboard', () => {
    route('#/', (c) => { c.textContent = 'DASH'; });
    route('#/reports', (c) => { c.textContent = 'HUB'; });
    route('#/reports/feed', (c) => { c.textContent = 'FEED'; });
    const container = mount();
    window.location.hash = '#/reports/nope';
    initRouter(container);
    expect(container.textContent).toBe('HUB');
    window.location.hash = '#/reports/feed';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(container.textContent).toBe('FEED');
    window.location.hash = '#/elsewhere';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(container.textContent).toBe('DASH');
  });

  it('Feed Budget Open in Reports goes straight to #/reports/storedFeed', () => {
    const src = readFileSync('src/features/feed/stored-feed-plan-card.js', 'utf8');
    expect(src).toContain("setReportsTab('storedFeed'); globalThis.location.hash = '#/reports/storedFeed';");
  });
});

describe('mobile bottom nav More', () => {
  async function mountHeader(hash) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    window.location.hash = hash;
    const { renderHeader } = await import('../../src/ui/header.js');
    const app = document.createElement('div');
    app.id = 'app';
    document.body.appendChild(app);
    renderHeader(app);
    return app;
  }

  it('shows Home | Animals | Todos | Locations & Rotation | Feed | More', async () => {
    const app = await mountHeader('#/');
    const labels = [...app.querySelectorAll('[data-testid="bottom-nav"] .bnav-label')].map((n) => n.textContent);
    expect(labels).toEqual(['Home', 'Animals', 'Todos', 'Locations & Rotation', 'Feed', 'More']);
    expect(app.querySelector('[data-testid="bnav-settings"]')).toBeNull();
    expect(en.nav.more).toBe('More');
  });

  it('More opens a sheet listing Reports and Settings, and choosing one navigates', async () => {
    const app = await mountHeader('#/');
    app.querySelector('[data-testid="bnav-more"]').click();
    const wrap = document.getElementById('more-sheet-wrap');
    expect(wrap.classList.contains('open')).toBe(true);
    const rows = [...wrap.querySelectorAll('.more-sheet-item')];
    expect(rows.map((r) => [r.textContent, r.getAttribute('href')])).toEqual([['Reports', '#/reports'], ['Settings', '#/settings']]);
    rows[0].click();
    expect(window.location.hash).toBe('#/reports');
    expect(wrap.classList.contains('open')).toBe(false);
    expect(app.querySelector('[data-testid="bnav-more"]').getAttribute('aria-expanded')).toBe('false');
  });

  it('marks the More sheet as a dialog, moves focus, and returns it on Escape or backdrop', async () => {
    const app = await mountHeader('#/reports/hayHarvested');
    const more = app.querySelector('[data-testid="bnav-more"]');
    expect(more.getAttribute('aria-controls')).toBe('more-sheet-wrap');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    more.click();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const panel = document.getElementById('more-sheet-panel');
    expect(panel.getAttribute('aria-modal')).toBe('true');
    expect(panel.getAttribute('role')).toBe('dialog');
    const reportsRow = document.querySelector('[data-testid="more-sheet-reports"]');
    expect(document.activeElement).toBe(reportsRow);
    expect(reportsRow.getAttribute('aria-current')).toBe('page');
    expect(document.querySelector('[data-testid="more-sheet-settings"]').hasAttribute('aria-current')).toBe(false);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(document.getElementById('more-sheet-wrap').classList.contains('open')).toBe(false);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(more);

    more.click();
    expect(document.activeElement).toBe(document.querySelector('[data-testid="more-sheet-reports"]'));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(document.getElementById('more-sheet-wrap').classList.contains('open')).toBe(false);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(more);

    more.click();
    document.querySelector('[data-testid="more-sheet-backdrop"]').click();
    expect(document.getElementById('more-sheet-wrap').classList.contains('open')).toBe(false);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(more);
  });

  it('marks Settings as the current More row on #/settings', async () => {
    const app = await mountHeader('#/settings');
    app.querySelector('[data-testid="bnav-more"]').click();
    expect(document.querySelector('[data-testid="more-sheet-settings"]').getAttribute('aria-current')).toBe('page');
    expect(document.querySelector('[data-testid="more-sheet-reports"]').hasAttribute('aria-current')).toBe(false);
  });

  it('a rebuilt More button shows the sheet is still open', async () => {
    const app = await mountHeader('#/');
    app.querySelector('[data-testid="bnav-more"]').click();
    const { renderHeader } = await import('../../src/ui/header.js');
    const again = document.createElement('div');
    document.body.appendChild(again);
    renderHeader(again);
    expect(again.querySelector('[data-testid="bnav-more"]').getAttribute('aria-expanded')).toBe('true');
    expect(app.querySelector('[data-testid="bnav-more"]').getAttribute('aria-expanded')).toBe('true');
  });

  it('More is active on Reports, report sub-routes, and Settings; the sheet rows highlight too', async () => {
    const app = await mountHeader('#/');
    const more = app.querySelector('[data-testid="bnav-more"]');
    const go = (h) => { window.location.hash = h; window.dispatchEvent(new HashChangeEvent('hashchange')); };
    expect(more.classList.contains('active')).toBe(false);
    for (const h of ['#/reports', '#/reports/hayHarvested', '#/reports?tab=npk', '#/settings', '#/settings/calculations']) {
      go(h);
      expect(more.classList.contains('active'), h).toBe(true);
    }
    go('#/feed');
    expect(more.classList.contains('active')).toBe(false);

    go('#/reports/response');
    more.click();
    expect(document.querySelector('[data-testid="more-sheet-reports"]').classList.contains('active')).toBe(true);
    expect(document.querySelector('[data-testid="more-sheet-settings"]').classList.contains('active')).toBe(false);
    go('#/settings');
    expect(document.querySelector('[data-testid="more-sheet-reports"]').classList.contains('active')).toBe(false);
    expect(document.querySelector('[data-testid="more-sheet-settings"]').classList.contains('active')).toBe(true);
  });

  it('desktop sidebar Reports stays highlighted on #/reports/<key>', async () => {
    const app = await mountHeader('#/reports/storedFeed');
    expect(app.querySelector('[data-testid="nav-reports"]').classList.contains('active')).toBe(true);
  });
});
