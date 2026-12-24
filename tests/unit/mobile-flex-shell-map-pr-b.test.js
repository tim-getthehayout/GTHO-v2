/** @file PR B: phone 100dvh flex shell, in-flow bottom menu, Map portrait clearance, route scroll reset. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { initRouter, route } from '../../src/ui/router.js';

const css = readFileSync('src/styles/main.css', 'utf8');

function mediaBlockAt(start) {
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(start, i + 1);
    }
  }
  throw new Error('unclosed media query');
}

function shellBlock() {
  const start = css.search(/@media \(max-width: 899px\) \{\s*html,\s*body/);
  expect(start, 'missing mobile flex shell').toBeGreaterThan(-1);
  return mediaBlockAt(start);
}

describe('mobile flex shell', () => {
  it('locks html and body, and lays the phone app out as a 100dvh column under 900px', () => {
    const block = shellBlock();
    expect(block.startsWith('@media (max-width: 899px)')).toBe(true);
    expect(block).not.toMatch(/min-width:\s*900px/);

    const root = block.match(/html,\s*body\s*\{([^}]*)\}/);
    expect(root, 'missing html, body lock').toBeTruthy();
    expect(root[1]).toMatch(/height:\s*100%/);
    expect(root[1]).toMatch(/overflow:\s*hidden/);
    expect(root[1]).toMatch(/overscroll-behavior:\s*none/);

    const app = block.match(/#app\s*\{([^}]*)\}/);
    expect(app, 'missing #app shell').toBeTruthy();
    const vh = app[1].search(/height:\s*100vh/);
    const dvh = app[1].search(/height:\s*100dvh/);
    expect(vh).toBeGreaterThan(-1);
    expect(dvh).toBeGreaterThan(vh);
    expect(app[1]).toMatch(/max-height:\s*100dvh/);
    expect(app[1]).toMatch(/overflow:\s*hidden/);
    expect(app[1]).toMatch(/display:\s*flex/);
    expect(app[1]).toMatch(/flex-direction:\s*column/);

    const header = block.match(/\.app-header\s*\{([^}]*)\}/);
    expect(header[1]).toMatch(/flex-shrink:\s*0/);
    expect(header[1]).toMatch(/position:\s*relative/);
    expect(header[1]).toMatch(/order:\s*1/);

    const content = block.match(/\.app-content\s*\{([^}]*)\}/);
    expect(content[1]).toMatch(/flex:\s*1 1 0/);
    expect(content[1]).toMatch(/min-height:\s*0/);
    expect(content[1]).toMatch(/order:\s*2/);
    expect(content[1]).toMatch(/overflow-y:\s*auto/);

    const nav = block.match(/\.bottom-nav\s*\{([^}]*)\}/);
    expect(nav[1]).toMatch(/position:\s*relative/);
    expect(nav[1]).toMatch(/flex-shrink:\s*0/);
    expect(nav[1]).toMatch(/order:\s*3/);
  });

  it('still hides the bottom menu in field mode, and leaves the desktop grid at 900px and up', () => {
    expect(css).toMatch(/body\.field-mode \.bottom-nav \{ display: none !important; \}/);
    const start = css.search(/@media \(min-width: 900px\) \{\s*#app \{/);
    expect(start).toBeGreaterThan(-1);
    const block = mediaBlockAt(start);
    const app = block.match(/#app\s*\{([^}]*)\}/);
    expect(app[1]).toMatch(/display:\s*grid/);
    expect(app[1]).toMatch(/grid-template-columns:\s*220px 1fr/);
    expect(app[1]).toMatch(/grid-template-rows:\s*auto 1fr/);
    expect(app[1]).toMatch(/grid-template-areas:\s*"sidebar header" "sidebar content"/);
    expect(app[1]).not.toMatch(/100dvh/);
  });

  it('keeps the 16px input floor as the last rule in main.css', () => {
    const tail = css.trimEnd();
    const idx = tail.lastIndexOf('/* Mobile polish: iOS Safari zooms the page');
    expect(idx).toBeGreaterThan(0);
    const last = tail.slice(idx);
    expect(last).toMatch(/@media \(max-width: 899px\)/);
    expect(last).toMatch(/font-size:\s*16px !important/);
    expect(tail.endsWith(last.trimEnd())).toBe(true);
    expect(last.split('{').length - 1).toBe(2);
  });
});

describe('Map portrait clearance', () => {
  function mapRules() {
    const start = css.indexOf('/* OI-0263 / #418 Ex1: the map sits');
    const end = css.indexOf('.map-picker-overlay');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return css.slice(start, end);
  }

  it('drops the #app map lock and the 100% min-heights, and keeps a 260px portrait canvas', () => {
    const map = mapRules();
    expect(map).not.toMatch(/#app:has\(\.loc-mgmt-map\)/);
    expect(map).not.toMatch(/min-height:\s*100%/);
    const phoneStart = css.search(/@media \(max-width: 899px\) \{\s*\.app-content:has\(\.loc-mgmt-map\)/);
    const phone = mediaBlockAt(phoneStart);
    const canvas = phone.match(/\.app-content:has\(\.loc-mgmt-map\) \.farm-map-canvas\s*\{([^}]*)\}/);
    expect(canvas).toBeTruthy();
    expect(canvas[1]).toMatch(/flex:\s*1 1 auto/);
    expect(canvas[1]).toMatch(/height:\s*auto/);
    expect(canvas[1]).toMatch(/min-height:\s*260px/);
  });

  it('uses 4px of bottom padding on the short landscape Map and does not scroll it', () => {
    const start = css.search(/@media \(orientation: landscape\) and \(max-height: 500px\)\s*\{/);
    const block = mediaBlockAt(start);
    const content = block.match(/\.app-content:has\(\.loc-mgmt-map\)\s*\{([^}]*)\}/);
    expect(content).toBeTruthy();
    expect(content[1]).toMatch(/padding-bottom:\s*4px/);
    expect(content[1]).toMatch(/overflow:\s*hidden/);
    expect(content[1]).not.toMatch(/43px/);
  });
});

describe('route scroll reset', () => {
  it('sets the content scroll back to the top when the route changes', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    let top = 0;
    Object.defineProperty(container, 'scrollTop', {
      configurable: true,
      get() { return top; },
      set(value) { top = value; },
    });
    route('#/shell-home', (c) => { c.textContent = 'home'; });
    route('#/shell-next', (c) => { c.textContent = 'next'; });
    window.location.hash = '#/shell-home';
    initRouter(container);
    container.scrollTop = 120;
    expect(container.scrollTop).toBe(120);
    window.location.hash = '#/shell-next';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(container.textContent).toBe('next');
    expect(container.scrollTop).toBe(0);
  });
});
