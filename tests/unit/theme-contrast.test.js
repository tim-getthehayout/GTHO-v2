/**
 * @file Theme contrast for named surfaces against the REAL main.css stylesheet.
 * Resolves declared color/background var() chains (including color-mix) against
 * light and dark token blocks parsed from :root.
 *
 * Remaining hardcoded colors outside this tint/selected set (for the PR notes):
 * - Solid fills still using raw --color-*-base (buttons, dots, legends, sync)
 * - dashboard Feed / Sub-Move quick-action buttons (green-base / teal outline)
 * (OI-0315: .invite-banner and the V1 aliases now follow the tint pair in dark; see dark-mode-surfaces-guard.test.js)
 * - legend capacity swatch #D4A76A, various white text on solid brand fills
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execSync } from 'node:child_process';

import {
  CSS,
  DARK,
  LIGHT,
  RULES,
  contrastRatio,
  cssForColorScheme,
  forceTheme,
  declared,
  findRule,
  parseHex,
  resolveValue,
  surfaceStyles,
} from './helpers/theme-resolve.js';

describe('theme tokens and base rule from real main.css', () => {
  it('defaults :root to color-scheme: light; [data-theme="dark"] sets dark (OI-0317)', () => {
    expect(CSS).toMatch(/:root\s*\{[^}]*color-scheme:\s*light;/s);
    expect(CSS).toMatch(/:root\[data-theme="dark"\]\s*\{[^}]*color-scheme:\s*dark;/s);
  });

  it('defines tint / on-tint tokens for each hue family', () => {
    for (const hue of ['green', 'amber', 'teal', 'purple', 'red', 'blue', 'tan']) {
      expect(LIGHT[`--tint-${hue}`]).toBe(`var(--color-${hue}-light)`);
      expect(LIGHT[`--on-tint-${hue}`]).toBe(`var(--color-${hue}-dark)`);
      expect(DARK[`--tint-${hue}`]).toMatch(/color-mix\(in srgb/);
      expect(DARK[`--on-tint-${hue}`]).toMatch(/color-mix\(in srgb/);
    }
  });

  it('parses light and dark --text / --bg / --surface-selected', () => {
    expect(parseHex(resolveValue(LIGHT['--text'], LIGHT))).toBe('#1a1a18');
    expect(parseHex(resolveValue(LIGHT['--bg'], LIGHT))).toBe('#ffffff');
    expect(parseHex(resolveValue(LIGHT['--surface-selected'], LIGHT))).toBe('#eaf3de');
    expect(parseHex(resolveValue(DARK['--text'], DARK))).toBe('#e8e6de');
    expect(parseHex(resolveValue(DARK['--bg'], DARK))).toBe('#1a1a18');
    expect(parseHex(resolveValue(DARK['--surface-selected'], DARK))).toBe('#2c2c28');
  });

  it('themes input, textarea, select, button and placeholders once', () => {
    for (const tag of ['input', 'textarea', 'select', 'button']) {
      const rule = findRule(RULES, tag);
      expect(rule, tag).toBeTruthy();
      expect(declared(rule, 'color')).toBe('var(--text)');
    }
  });
});

/** Light-mode expected computed colors (today's palette) — must not regress. */
const LIGHT_UNCHANGED = [
  { sel: '.dsk-nav-item.active', bg: '#eaf3de', fg: '#3b6d11' },
  { sel: '.batch-sel.on', bg: '#eaf3de', fg: '#1a1a18' },
  { sel: '.loc-picker-item.selected', bg: '#eaf3de', fg: '#1a1a18' },
  { sel: '.dest-type-card.selected', bg: '#eaf3de', fg: '#3b6d11' },
  { sel: '.badge-green', bg: '#eaf3de', fg: '#3b6d11' },
  { sel: '.badge-teal', bg: '#e1f5ee', fg: '#0f6e56' },
  { sel: '.badge-purple', bg: '#eeedfe', fg: '#3c3489' },
  { sel: '.badge-amber', bg: '#faeeda', fg: '#854f0b' },
  { sel: '.bg', bg: '#eaf3de', fg: '#3b6d11' },
  { sel: '.ba', bg: '#faeeda', fg: '#854f0b' },
  { sel: '.bt', bg: '#e1f5ee', fg: '#0f6e56' },
  { sel: '.bp', bg: '#eeedfe', fg: '#3c3489' },
  { sel: '.br', bg: '#fcebeb', fg: '#a32d2d' },
  { sel: '.cat-pill.cp-idea.sel', bg: '#eaf3de', fg: '#3b6d11' },
  { sel: '.cat-pill.cp-bug.sel', bg: '#fcebeb', fg: '#a32d2d' },
  { sel: '.now-chip', bg: '#ffffff', fg: '#3b6d11' },
  { sel: '.dash-chip-green', bg: '#f4f8ec', fg: '#3b6d11' },
  { sel: '.dash-btn-amber', bg: '#fdf6ea', fg: '#8b6914' },
];

describe('light-mode computed colors unchanged for listed selectors', () => {
  for (const row of LIGHT_UNCHANGED) {
    it(row.sel, () => {
      const styles = surfaceStyles(RULES, row.sel, { tag: 'div', darkOnly: false });
      const bg = parseHex(resolveValue(styles.background, LIGHT));
      const fg = parseHex(resolveValue(styles.color, LIGHT));
      expect(bg, `${row.sel} bg`).toBe(row.bg);
      expect(fg, `${row.sel} fg`).toBe(row.fg);
    });
  }
});

describe('real-stylesheet contrast ≥ 4.5:1 in both schemes', () => {
  const surfaces = [
    { name: 'input', selector: 'input', tag: 'input' },
    { name: 'textarea', selector: 'textarea', tag: 'textarea' },
    { name: 'select', selector: 'select', tag: 'select' },
    { name: 'button', selector: 'button', tag: 'button' },
    { name: 'placeholder', selector: 'input::placeholder', tag: 'input', colorDecl: 'var(--text2)', bgDecl: 'var(--bg)' },
    { name: '.field input', selector: '.field input', tag: 'input' },
    { name: '.obs-compact-input', selector: '.obs-compact-input', tag: 'input' },
    { name: '.obs-input', selector: '.obs-input', tag: 'input' },
    { name: '.events-log__filter select', selector: '.events-log__filter select', tag: 'select' },
    { name: 'assistant-text (base input)', selector: 'input', tag: 'input' },
    { name: '.gtho-ptt-end', selector: '.gtho-ptt-end', tag: 'button' },
    { name: '.gtho-ptt-log', selector: '.gtho-ptt-log', tag: 'button' },
    { name: '.groups-grid-tile--selected', selector: '.groups-grid-tile--selected', tag: 'div', bgFallback: 'var(--surface-selected)', colorDecl: 'var(--text)' },
    { name: 'selected tile outline pill (.btn-outline)', selector: '.btn-outline', tag: 'button', bgFallback: 'var(--surface-selected)' },
    // Tint / selected set
    { name: '.dsk-nav-item.active', selector: '.dsk-nav-item.active', tag: 'button' },
    { name: '.batch-sel.on', selector: '.batch-sel.on', tag: 'div' },
    { name: '.loc-picker-item.selected', selector: '.loc-picker-item.selected', tag: 'div' },
    { name: '.dest-type-card.selected', selector: '.dest-type-card.selected', tag: 'div' },
    { name: '.badge-green', selector: '.badge-green', tag: 'span' },
    { name: '.badge-teal', selector: '.badge-teal', tag: 'span' },
    { name: '.badge-purple', selector: '.badge-purple', tag: 'span' },
    { name: '.badge-amber', selector: '.badge-amber', tag: 'span' },
    { name: '.bg', selector: '.bg', tag: 'span' },
    { name: '.ba', selector: '.ba', tag: 'span' },
    { name: '.bt', selector: '.bt', tag: 'span' },
    { name: '.bp', selector: '.bp', tag: 'span' },
    { name: '.br', selector: '.br', tag: 'span' },
    { name: '.cat-pill.cp-idea.sel', selector: '.cat-pill.cp-idea.sel', tag: 'button' },
    { name: '.cat-pill.cp-bug.sel', selector: '.cat-pill.cp-bug.sel', tag: 'button' },
    { name: '.cat-pill.cp-ux.sel', selector: '.cat-pill.cp-ux.sel', tag: 'button' },
    { name: '.cat-pill.cp-feature.sel', selector: '.cat-pill.cp-feature.sel', tag: 'button' },
    { name: '.cat-pill.cp-calc.sel', selector: '.cat-pill.cp-calc.sel', tag: 'button' },
    { name: '.now-chip', selector: '.now-chip', tag: 'span' },
    { name: '.dash-chip-green', selector: '.dash-chip-green', tag: 'span' },
    { name: '.dash-btn-amber', selector: '.dash-btn-amber', tag: 'button' },
    // Guided setup chat polish (brief 2026-12-10, item 1): the farmer's bubble was --green-l with
    // inherited --text (about 1.1:1 in dark mode).
    { name: '.guided-bubble-user', selector: '.guided-bubble-user', tag: 'div' },
    { name: '.guided-bubble-assistant', selector: '.guided-bubble-assistant', tag: 'div' },
  ];

  const darkSelected = new Set([
    '.dsk-nav-item.active',
    '.batch-sel.on',
    '.loc-picker-item.selected',
    '.dest-type-card.selected',
  ]);

  function resolvedPair(surface, tokens, scheme) {
    let colorDecl = surface.colorDecl;
    let bgDecl = surface.bgDecl;
    const useDark = scheme === 'dark' && darkSelected.has(surface.selector);
    if (!colorDecl || !bgDecl) {
      const styles = surfaceStyles(RULES, surface.selector, {
        tag: surface.tag || 'input',
        pageBg: surface.bgFallback || 'var(--bg)',
        darkOnly: useDark ? true : false,
      });
      // For dark selected, prefer dark-only override when present
      if (useDark) {
        const darkStyles = surfaceStyles(RULES, surface.selector, { tag: surface.tag || 'div', darkOnly: true });
        if (darkStyles.rule) {
          colorDecl = colorDecl || darkStyles.color;
          bgDecl = bgDecl || darkStyles.background;
        }
      }
      colorDecl = colorDecl || styles.color;
      bgDecl = bgDecl || styles.background;
      if (surface.selector === '.groups-grid-tile--selected') {
        colorDecl = 'var(--text)';
        bgDecl = styles.background || 'var(--surface-selected)';
      }
      if (surface.selector === '.btn-outline') {
        colorDecl = styles.color || 'var(--text)';
        bgDecl = 'var(--surface-selected)';
      }
    }
    const fg = parseHex(resolveValue(colorDecl, tokens));
    const bg = parseHex(resolveValue(bgDecl, tokens));
    return { colorDecl, bgDecl, fg, bg };
  }

  for (const [scheme, tokens] of [['light', LIGHT], ['dark', DARK]]) {
    describe(scheme, () => {
      for (const surface of surfaces) {
        it(`${surface.name} contrast`, () => {
          const { colorDecl, bgDecl, fg, bg } = resolvedPair(surface, tokens, scheme);
          expect(fg, `${surface.name} fg from ${colorDecl}`).toBeTruthy();
          expect(bg, `${surface.name} bg from ${bgDecl}`).toBeTruthy();
          const ratio = contrastRatio(fg, bg);
          expect(ratio, `${surface.name} ${fg} on ${bg} (${colorDecl} / ${bgDecl}) = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
        });
      }
    });
  }
});

describe('dark-mode selection indicator ≥ 3:1 vs --bg', () => {
  const selectors = [
    '.dsk-nav-item.active',
    '.batch-sel.on',
    '.loc-picker-item.selected',
    '.dest-type-card.selected',
    '.cat-pill.cp-idea.sel',
  ];
  const pageBg = parseHex(resolveValue('var(--bg)', DARK));
  const green = parseHex(resolveValue('var(--color-green-base)', DARK));

  it('green-base indicator clears 3:1 on dark --bg', () => {
    expect(pageBg).toBe('#1a1a18');
    expect(green).toBe('#639922');
    expect(contrastRatio(green, pageBg)).toBeGreaterThanOrEqual(3);
  });

  for (const sel of selectors) {
    it(`${sel} declares a 2px green indicator in dark only`, () => {
      const darkRule = findRule(RULES, sel, { darkOnly: true });
      expect(darkRule, `${sel} dark rule`).toBeTruthy();
      const border = declared(darkRule, 'border') || '';
      const borderWidth = declared(darkRule, 'border-width') || '';
      const borderColor = declared(darkRule, 'border-color') || '';
      const shadow = declared(darkRule, 'box-shadow') || '';
      const hasInset = /inset\s+0\s+0\s+0\s+2px\s+var\(--color-green-base\)/.test(shadow);
      const hasBorder = (borderWidth === '2px' && /green-base/.test(borderColor))
        || /2px\s+solid\s+var\(--color-green-base\)/.test(border);
      expect(hasInset || hasBorder, `${sel} indicator decls ${JSON.stringify(darkRule.decls)}`).toBe(true);
      // Light must NOT gain a new 2px green indicator rule.
      const lightRule = findRule(RULES, sel, { darkOnly: false });
      const lightShadow = declared(lightRule, 'box-shadow') || '';
      expect(lightShadow).not.toMatch(/inset\s+0\s+0\s+0\s+2px/);
    });
  }
});



/** Baseline commit whose light chip hex must stay locked (Design HOLD on PR #44).
 * Frozen under tests/fixtures/light-lock-aa2f48bf/ so CI shallow clones don't
 * need git history. Integrity test compares to `git show` when the commit is present. */
const LIGHT_LOCK_COMMIT = 'aa2f48bf';
const LIGHT_LOCK_FIXTURES = resolve(process.cwd(), 'tests/fixtures/light-lock-aa2f48bf');

function lightLockFixture(name) {
  return readFileSync(resolve(LIGHT_LOCK_FIXTURES, name));
}

function gitHasObject(rev) {
  try {
    execSync(`git cat-file -e ${rev}`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function parseRuleDecls(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`${escaped}\\s*\\{([^}]+)\\}`);
  const m = css.match(re);
  if (!m) return null;
  const decls = {};
  for (const part of m[1].split(';')) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    decls[part.slice(0, idx).trim().toLowerCase()] = part.slice(idx + 1).trim();
  }
  return decls;
}

describe('light chip colors locked to aa2f48bf (not remapped tint-green)', () => {
  const baselineCss = lightLockFixture('main.css.txt').toString('utf8');
  const baselineDash = lightLockFixture('dashboard-index.js.txt').toString('utf8');
  const baselineNow = parseRuleDecls(baselineCss, '.now-chip');

  it.skipIf(!gitHasObject(LIGHT_LOCK_COMMIT))('fixtures are byte-identical to git show aa2f48bf', () => {
    expect(lightLockFixture('main.css.txt')).toEqual(execSync(`git show ${LIGHT_LOCK_COMMIT}:src/styles/main.css`));
    expect(lightLockFixture('dashboard-index.js.txt')).toEqual(execSync(`git show ${LIGHT_LOCK_COMMIT}:src/features/dashboard/index.js`));
  });

  it('reads .now-chip light bg #fff from aa2f48bf', () => {
    expect(baselineNow?.background?.toLowerCase()).toBe('#fff');
  });

  it('current .now-chip light resolves to aa2f48bf white + green-dark', () => {
    const styles = surfaceStyles(RULES, '.now-chip', { tag: 'span', darkOnly: false });
    expect(parseHex(resolveValue(styles.background, LIGHT))).toBe('#ffffff');
    expect(parseHex(resolveValue(styles.color, LIGHT))).toBe('#3b6d11');
  });

  it('current .dash-chip-green light matches aa2f48bf inline #F4F8EC/#3B6D11', () => {
    expect(baselineDash).toMatch(/background:\s*'#F4F8EC'/);
    expect(baselineDash).toMatch(/color:\s*'#3B6D11'/);
    const styles = surfaceStyles(RULES, '.dash-chip-green', { tag: 'span', darkOnly: false });
    expect(parseHex(resolveValue(styles.background, LIGHT))).toBe('#f4f8ec');
    expect(parseHex(resolveValue(styles.color, LIGHT))).toBe('#3b6d11');
  });

  it('current .dash-btn-amber light matches aa2f48bf #FDF6EA/#8B6914', () => {
    expect(baselineDash).toMatch(/background:\s*'#FDF6EA'/);
    expect(baselineDash).toMatch(/color:\s*'#8B6914'/);
    const styles = surfaceStyles(RULES, '.dash-btn-amber', { tag: 'button', darkOnly: false });
    expect(parseHex(resolveValue(styles.background, LIGHT))).toBe('#fdf6ea');
    expect(parseHex(resolveValue(styles.color, LIGHT))).toBe('#8b6914');
  });
});

describe('dark category selections use surface-selected + text (not hue tint)', () => {
  for (const sel of [
    '.cat-pill.cp-bug.sel',
    '.cat-pill.cp-ux.sel',
    '.cat-pill.cp-feature.sel',
    '.cat-pill.cp-calc.sel',
    '.cat-pill.cp-idea.sel',
    '.cat-pill.cp-roadblock.sel',
    '.cat-pill.cp-question.sel',
  ]) {
    it(sel, () => {
      const dark = findRule(RULES, sel, { darkOnly: true });
      expect(dark, `${sel} dark rule`).toBeTruthy();
      expect(declared(dark, 'background')).toBe('var(--surface-selected)');
      expect(declared(dark, 'color')).toBe('var(--text)');
      expect(declared(dark, 'border-width')).toBe('2px');
      expect(declared(dark, 'border-color')).toBe('var(--color-green-base)');
    });
  }
});

describe('rendered sample screens — jsdom getComputedStyle contrast', () => {
  let styleEl;

  function applyColorScheme(scheme) {
    styleEl.textContent = cssForColorScheme(CSS, scheme);
    document.documentElement.removeAttribute('style');
    forceTheme(scheme);
  }

  beforeAll(() => {
    styleEl = document.createElement('style');
    applyColorScheme('light');
    document.head.appendChild(styleEl);
  });
  afterAll(() => {
    styleEl?.remove();
    document.documentElement.removeAttribute('style');
    document.documentElement.removeAttribute('data-theme');
    document.body.innerHTML = '';
  });

  function mountSampleScreen() {
    document.body.innerHTML = '';
    const screen = document.createElement('div');
    screen.setAttribute('data-testid', 'theme-sample-screen');
    screen.innerHTML = `
      <input data-testid="sample-input" />
      <textarea data-testid="sample-textarea"></textarea>
      <select data-testid="sample-select"><option>A</option></select>
      <button data-testid="sample-button">Go</button>
      <span class="now-chip" data-testid="sample-now-chip">NOW</span>
      <span class="dash-chip-green" data-testid="sample-dash-chip">Graze</span>
      <button class="dash-btn-amber" data-testid="sample-dash-amber">Feed Check</button>
      <button class="cat-pill cp-idea sel" data-testid="sample-cat-pill">Idea</button>
      <button class="gtho-ptt-end" data-testid="sample-ptt-end">End</button>
      <button class="gtho-ptt-log" data-testid="sample-ptt-log">Log</button>
    `;
    document.body.appendChild(screen);
    return screen;
  }

  /** Actual computed color only — never substitute an expected value. */
  function computedHex(el, cssProp) {
    const raw = getComputedStyle(el)[cssProp];
    expect(raw, `${cssProp} from getComputedStyle`).toBeTruthy();
    const m = String(raw).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    expect(m, `${cssProp} must be a resolved rgb color, got ${raw}`).toBeTruthy();
    const hex = `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
    return hex;
  }

  it('mounts sample controls and locks light chip colors; all samples ≥4.5:1', () => {
    applyColorScheme('light');
    mountSampleScreen();
    const chip = document.querySelector('[data-testid="sample-now-chip"]');
    const styles = surfaceStyles(RULES, '.now-chip', { tag: 'span', darkOnly: false });
    const expectedBg = parseHex(resolveValue(styles.background, LIGHT));
    const expectedFg = parseHex(resolveValue(styles.color, LIGHT));
    expect(expectedBg).toBe('#ffffff');
    expect(expectedFg).toBe('#3b6d11');
    expect(computedHex(chip, 'backgroundColor')).toBe(expectedBg);
    expect(computedHex(chip, 'color')).toBe(expectedFg);
    for (const [sel, tag] of [
      ['.now-chip', 'span'],
      ['.dash-chip-green', 'span'],
      ['.dash-btn-amber', 'button'],
      ['.cat-pill.cp-idea.sel', 'button'],
      ['.gtho-ptt-end', 'button'],
      ['.gtho-ptt-log', 'button'],
      ['input', 'input'],
      ['textarea', 'textarea'],
      ['select', 'select'],
      ['button', 'button'],
    ]) {
      const s = surfaceStyles(RULES, sel, { tag, darkOnly: false });
      const fg = parseHex(resolveValue(s.color, LIGHT));
      const bg = parseHex(resolveValue(s.background || 'var(--bg)', LIGHT));
      expect(contrastRatio(fg, bg), `${sel} light`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('does not substitute an expected color when computed text is black', () => {
    applyColorScheme('light');
    mountSampleScreen();
    const chip = document.querySelector('[data-testid="sample-now-chip"]');
    chip.style.color = 'rgb(0, 0, 0)';
    expect(computedHex(chip, 'color')).toBe('#000000');
    expect(computedHex(chip, 'color')).not.toBe('#3b6d11');
  });

  it('dark cat-pill sample getComputedStyle resolves to surface-selected + text (≥4.5:1)', () => {
    const darkRule = findRule(RULES, '.cat-pill.cp-idea.sel', { darkOnly: true });
    const expectedFg = parseHex(resolveValue(declared(darkRule, 'color'), DARK));
    const expectedBg = parseHex(resolveValue(declared(darkRule, 'background'), DARK));
    expect(expectedBg).toBe(parseHex(resolveValue('var(--surface-selected)', DARK)));
    expect(expectedFg).toBe(parseHex(resolveValue('var(--text)', DARK)));
    expect(contrastRatio(expectedFg, expectedBg)).toBeGreaterThanOrEqual(4.5);

    applyColorScheme('dark');
    mountSampleScreen();
    const pill = document.querySelector('[data-testid="sample-cat-pill"]');
    expect(computedHex(pill, 'backgroundColor')).toBe(expectedBg);
    expect(computedHex(pill, 'color')).toBe(expectedFg);
    applyColorScheme('light');
  });
});
