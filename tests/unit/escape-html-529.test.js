/** @file #529 escapeHtml escapes & < > " ' (the map's two private copies were no-ops). */
import { describe, it, expect, beforeEach } from 'vitest';
import { escapeHtml } from '../../src/utils/escape-html.js';
import { paddockPopup } from '../../src/features/map/paddock-facts.js';
import { addPaddockLabel } from '../../src/features/map/labels.js';
import { _reset } from '../../src/data/store.js';

const EVIL = '<img src=x onerror=alert(1)>';

describe('escapeHtml (#529)', () => {
  it('escapes & < > " and \' to entities', () => {
    expect(escapeHtml('&')).toBe('&amp;');
    expect(escapeHtml('<')).toBe('&lt;');
    expect(escapeHtml('>')).toBe('&gt;');
    expect(escapeHtml('"')).toBe('&quot;');
    expect(escapeHtml("'")).toBe('&#39;');
    expect(escapeHtml(EVIL)).toBe('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('escapes the ampersand first-class (no double escaping of its own output)', () => {
    expect(escapeHtml('A & B <c>')).toBe('A &amp; B &lt;c&gt;');
    expect(escapeHtml('&lt;')).toBe('&amp;lt;');
  });

  it('plain text is unchanged; null and undefined are empty; numbers become text', () => {
    expect(escapeHtml('North Pasture 2')).toBe('North Pasture 2');
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml(12)).toBe('12');
  });

  it('is what a parser reads back as the original text', () => {
    const d = document.createElement('div');
    d.innerHTML = escapeHtml(`${EVIL} & "q" 'r'`);
    expect(d.children).toHaveLength(0);
    expect(d.textContent).toBe(`${EVIL} & "q" 'r'`);
  });
});

describe('map name sinks (#529)', () => {
  beforeEach(() => _reset());

  it('the Normal popup renders a hostile name and field code as text', () => {
    const html = paddockPopup({ id: 'x', name: EVIL, fieldCode: "'><script>alert(2)</script>", areaHectares: 2 });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    const d = document.createElement('div');
    d.innerHTML = html;
    expect(d.querySelector('img, script')).toBeNull();
    expect(d.querySelector('strong').textContent).toBe(`${EVIL} ('><script>alert(2)</script>)`);
  });

  it('the name label renders a hostile name as text', () => {
    let icon = null;
    const L = {
      divIcon: (o) => { icon = o; return o; },
      marker: () => ({ addTo() { return this; } }),
    };
    addPaddockLabel(L, {}, { name: EVIL, centroidLat: 35, centroidLng: -80 });
    expect(icon.html).toBe('&lt;img src=x onerror=alert(1)&gt;');
    const d = document.createElement('div');
    d.innerHTML = icon.html;
    expect(d.querySelector('img')).toBeNull();
    expect(d.textContent).toBe(EVIL);
  });
});
