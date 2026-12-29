/** @file PR E: mobile #app resets min-height so the base 100vh min-height cannot clip the bottom menu. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readMainCssSource } from '../helpers/main-css-source.js';

const css = readMainCssSource();
const indexHtml = readFileSync('index.html', 'utf8');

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

describe('PR E mobile #app min-height', () => {
  it('resets min-height on the phone shell and keeps page-height sizing', () => {
    const start = css.search(/@media \(max-width: 899px\) \{\s*html,\s*body/);
    expect(start).toBeGreaterThan(-1);
    const block = mediaBlockAt(start);
    const app = block.match(/#app\s*\{([^}]*)\}/);
    expect(app, 'missing mobile #app rule').toBeTruthy();
    const declarations = app[1].replace(/\/\*[\s\S]*?\*\//g, '');
    expect(declarations).toMatch(/min-height:\s*0\s*;/);
    expect(declarations).toMatch(/(?:^|[^-\w])height:\s*100%/);
    expect(declarations).toMatch(/max-height:\s*100%/);
    expect(declarations).not.toMatch(/vh/);
    expect(declarations).not.toMatch(/dvh/);
  });

  it('leaves the base and desktop #app rules at min-height 100vh', () => {
    const baseAt = css.indexOf('#app {');
    expect(baseAt).toBeGreaterThan(-1);
    expect(css.slice(0, baseAt)).not.toMatch(/@media/);
    const base = css.slice(baseAt).match(/#app\s*\{([^}]*)\}/);
    expect(base[1]).toMatch(/min-height:\s*100vh/);

    const desktopAt = css.search(/@media \(min-width: 900px\) \{\s*#app \{/);
    expect(desktopAt).toBeGreaterThan(-1);
    const desktop = mediaBlockAt(desktopAt).match(/#app\s*\{([^}]*)\}/);
    expect(desktop[1]).toMatch(/min-height:\s*100vh/);
  });

  it('keeps the iPhone status bar style at default', () => {
    expect(indexHtml).toContain('apple-mobile-web-app-status-bar-style" content="default"');
  });
});
