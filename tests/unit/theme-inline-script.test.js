/** @file OI-0317: the inline <head> theme script in index.html (no flash on load).
 * It must give the same answer as resolveTheme() for every choice x OS cell, and it must sit
 * before the stylesheet so the theme is on <html> before the first paint.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveTheme, THEME_COLOR } from '../../src/utils/theme.js';

const HTML = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
const scripts = [...HTML.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)];
const inline = scripts.find((m) => !/\bsrc=/.test(m[1] || '') && /gtho_theme/.test(m[2]));

function runInline({ stored, osDark, noMatchMedia = false, storageThrows = false }) {
  document.documentElement.removeAttribute('data-theme');
  document.head.innerHTML = '<meta name="color-scheme" content="light"><meta name="theme-color" content="#3B6D11">';
  localStorage.clear();
  if (stored !== undefined) localStorage.setItem('gtho_theme', stored);
  if (noMatchMedia) delete window.matchMedia;
  else window.matchMedia = (q) => ({ media: q, matches: /prefers-color-scheme:\s*dark/.test(q) ? osDark : false });
  const proto = Object.getPrototypeOf(localStorage);
  const realGet = proto.getItem;
  if (storageThrows) proto.getItem = () => { throw new Error('SecurityError'); };
  try {
    new Function(inline[2])();
  } finally {
    proto.getItem = realGet;
  }
  return document.documentElement.getAttribute('data-theme');
}

afterEach(() => { delete window.matchMedia; });

describe('index.html inline theme script', () => {
  it('exists, is a plain classic script (no src, module, defer or async)', () => {
    expect(inline, 'inline gtho_theme script in index.html').toBeTruthy();
    expect(inline[1] || '').not.toMatch(/type=|defer|async/);
  });

  it('comes before the stylesheet link and the app module in document order', () => {
    const at = inline.index;
    const css = HTML.search(/<link rel="stylesheet"/);
    const app = HTML.search(/<script type="module"/);
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(css);
    expect(at).toBeLessThan(app);
    expect(at).toBeLessThan(HTML.indexOf('</head>'));
  });

  it('leaves exactly one color-scheme and one theme-color meta, with no media split', () => {
    expect(HTML.match(/<meta name="theme-color"/g)).toHaveLength(1);
    expect(HTML.match(/<meta name="color-scheme"/g)).toHaveLength(1);
    expect(HTML).not.toMatch(/<meta[^>]*media="\(prefers-color-scheme/);
  });

  beforeEach(() => { document.documentElement.removeAttribute('data-theme'); });

  // Parity: every stored value x OS cell, including the choice beating the opposite OS.
  for (const stored of [undefined, 'light', 'dark', 'system', 'bogus']) {
    for (const osDark of [false, true]) {
      it('stored ' + String(stored) + ', OS ' + (osDark ? 'dark' : 'light') + ' matches resolveTheme()', () => {
        const want = resolveTheme(stored, osDark);
        expect(runInline({ stored, osDark })).toBe(want);
        expect(document.querySelector('meta[name="color-scheme"]').getAttribute('content')).toBe(want);
        expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe(THEME_COLOR[want]);
      });
    }
  }

  it('blocked storage means Match device; a missing matchMedia means light', () => {
    expect(runInline({ storageThrows: true, osDark: true })).toBe('dark');
    expect(runInline({ stored: 'system', noMatchMedia: true })).toBe('light');
    expect(runInline({ stored: 'dark', noMatchMedia: true })).toBe('dark');
  });
});
