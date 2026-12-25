/**
 * Wide report tables show a sideways-scroll hint. A table that fits does not.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { renderSortableTable } from '../../src/features/reports/report-table.js';

beforeAll(() => setLocale('en', en));

const columns = [{ key: 'name', header: 'Field', cell: (row) => row.name }];
const rows = [{ name: 'North field' }];

function mountTable() {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  renderSortableTable(parent, {
    columns,
    rows,
    sort: { key: 'name', dir: 'asc' },
    onSort: () => {},
  });
  return parent;
}

describe('report table sideways scroll hint', () => {
  const box = { scroll: 0, client: 0, throwOnRead: false };

  beforeEach(() => {
    box.scroll = 0;
    box.client = 0;
    box.throwOnRead = false;
    const read = (key) => function readWidth() {
      if (!this.classList || !this.classList.contains('reports-table-scroll')) return 0;
      if (box.throwOnRead) throw new Error('scroll measure after detach');
      return box[key];
    };
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(read('scroll'));
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(read('client'));
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('shows the hint when the table is wider than the scroller, and hides it when the table fits', () => {
    box.scroll = 800;
    box.client = 300;
    const wide = mountTable();
    const hint = wide.querySelector('[data-testid="reports-table-scroll-hint"]');
    expect(hint).not.toBeNull();
    expect(hint.textContent).toBe('Scroll sideways to see all columns →');
    expect(hint.classList.contains('reports-note')).toBe(true);
    const wrap = wide.querySelector('.reports-table-scroll');
    expect(hint.nextElementSibling).toBe(wrap);
    expect(wrap.getAttribute('tabindex')).toBe('0');
    expect(wrap.getAttribute('aria-label')).toBe('Report table, scrolls sideways');
    expect(wide.querySelector('td').textContent).toBe('North field');

    document.body.replaceChildren();
    box.scroll = 300;
    box.client = 300;
    const fit = mountTable();
    expect(fit.querySelector('[data-testid="reports-table-scroll-hint"]')).toBeNull();
    expect(fit.querySelector('td').textContent).toBe('North field');
  });

  it('treats one extra pixel as fitting and two extra pixels as overflow', () => {
    box.scroll = 301;
    box.client = 300;
    const edge = mountTable();
    expect(edge.querySelector('[data-testid="reports-table-scroll-hint"]')).toBeNull();
    document.body.replaceChildren();
    box.scroll = 302;
    const over = mountTable();
    expect(over.querySelector('[data-testid="reports-table-scroll-hint"]')).not.toBeNull();
  });

  it('hides the hint on resize when the table then fits, and drops the listener after the table leaves', () => {
    box.scroll = 800;
    box.client = 300;
    const parent = mountTable();
    expect(parent.querySelector('[data-testid="reports-table-scroll-hint"]')).not.toBeNull();
    box.scroll = 300;
    window.dispatchEvent(new Event('resize'));
    expect(parent.querySelector('[data-testid="reports-table-scroll-hint"]')).toBeNull();

    parent.remove();
    box.throwOnRead = true;
    expect(() => window.dispatchEvent(new Event('resize'))).not.toThrow();
    expect(() => window.dispatchEvent(new Event('resize'))).not.toThrow();
  });
});
