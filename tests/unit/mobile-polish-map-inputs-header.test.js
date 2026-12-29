/** @file Mobile polish: map scroll, 16px input floor, header line, Move Step 3, Deliver Feed, Calendar Pick date. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { readMainCssSource } from '../helpers/main-css-source.js';
import { renderToolbar } from '../../src/features/events/rotation-calendar/toolbar.js';
import { resetCalendarState, setJump } from '../../src/features/events/calendar-state.js';

const css = readMainCssSource();
const html = readFileSync('index.html', 'utf8');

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

function mediaBlock(preludeRe) {
  const start = css.search(preludeRe);
  expect(start, `missing media query ${preludeRe}`).toBeGreaterThan(-1);
  return mediaBlockAt(start);
}

describe('mobile polish map scroll', () => {
  it('lets the portrait Map grow in the shell, after the phone Map rules and before phone landscape', () => {
    const phoneStart = css.search(/@media \(max-width: 899px\) \{\s*\.app-content:has\(\.loc-mgmt-map\)/);
    const scrollStart = css.search(/@media \(max-width: 899px\) and \(min-height: 501px\)\s*\{/);
    const landStart = css.search(/@media \(orientation: landscape\) and \(max-height: 500px\)\s*\{/);
    expect(phoneStart).toBeGreaterThan(-1);
    expect(scrollStart).toBeGreaterThan(phoneStart);
    expect(landStart).toBeGreaterThan(scrollStart);

    const phone = mediaBlockAt(phoneStart);
    expect(phone).not.toMatch(/#app:has\(\.loc-mgmt-map\)/);
    expect(phone).not.toMatch(/overflow:\s*hidden/);
    expect(phone).not.toMatch(/overflow-y:\s*auto/);
    expect(phone).toMatch(/display:\s*flex/);
    expect(phone).toMatch(/flex-direction:\s*column/);
    expect(phone).toMatch(/padding-bottom:\s*12px/);
    expect(phone).toMatch(/\.farm-map-canvas\s*\{[^}]*min-height:\s*260px/);

    const block = mediaBlock(/@media \(max-width: 899px\) and \(min-height: 501px\)\s*\{/);
    expect(block.startsWith('@media (max-width: 899px) and (min-height: 501px)')).toBe(true);
    expect(block).not.toMatch(/overflow-y:\s*auto/);
    expect(block).not.toMatch(/min-height:\s*100%/);
    expect(block).toMatch(/\.app-content:has\(\.loc-mgmt-map\) \.events-screen\s*\{[^}]*height:\s*auto/);
    expect(block).toMatch(/\.app-content:has\(\.loc-mgmt-map\) \.events-screen\s*\{[^}]*flex-shrink:\s*0/);
    expect(block).toMatch(/\.app-content:has\(\.loc-mgmt-map\) \.calendar-container\s*\{[^}]*flex-shrink:\s*0/);
    expect(block).toMatch(/\.app-content:has\(\.loc-mgmt-map\) \.calendar-container\s*\{[^}]*height:\s*auto/);
    expect(block).toMatch(/\.app-content:has\(\.loc-mgmt-map\) \.loc-mgmt-map,/);
    expect(block).toMatch(/\.app-content:has\(\.loc-mgmt-map\) \.farm-map-screen\s*\{[^}]*flex-shrink:\s*0/);
    expect(block).toMatch(/\.app-content:has\(\.loc-mgmt-map\) \.farm-map-screen\s*\{[^}]*min-height:\s*auto/);
    expect(block).not.toMatch(/min-width:\s*900px/);
    expect(block).not.toMatch(/orientation:\s*landscape/);
    expect(block).not.toMatch(/min-height:\s*260px/);
  });

  it('keeps phone landscape compact and non-scrolling, and leaves the desktop Map height unchanged', () => {
    const landscape = mediaBlock(/@media \(orientation: landscape\) and \(max-height: 500px\)\s*\{/);
    expect(landscape).toMatch(/padding-bottom:\s*4px/);
    expect(landscape).toMatch(/\.app-content:has\(\.loc-mgmt-map\)\s*\{[^}]*overflow:\s*hidden/);
    expect(landscape).toMatch(/\.calendar-container\s*\{[^}]*flex:\s*1 1 auto/);
    expect(landscape).toMatch(/\.calendar-container\s*\{[^}]*min-height:\s*0/);
    expect(landscape).toMatch(/\.farm-map-canvas\s*\{[^}]*min-height:\s*0/);
    expect(landscape).not.toMatch(/overflow-y:\s*auto/);
    expect(landscape).not.toMatch(/\.events-screen/);

    const desktop = mediaBlock(/@media \(min-width: 900px\)\s*\{\s*\.farm-map-canvas/);
    expect(desktop).toMatch(/height:\s*calc\(100dvh - 260px\)/);
    expect(desktop).not.toMatch(/overflow-y:\s*auto/);
    expect(desktop).not.toMatch(/\.loc-mgmt-map/);
  });
});

describe('mobile polish 16px input floor', () => {
  it('forces 16px on text-entry controls below 900px and leaves checkbox, radio and range alone', () => {
    const start = css.lastIndexOf('@media (max-width: 899px)');
    expect(start).toBeGreaterThan(-1);
    const block = mediaBlockAt(start);
    expect(block).toMatch(/input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\):not\(\[type="range"\]\)/);
    expect(block).toMatch(/select/);
    expect(block).toMatch(/textarea/);
    expect(block).toMatch(/font-size:\s*16px !important/);
    expect(block).not.toMatch(/min-height:\s*501px/);
    expect(css.trimEnd().endsWith(block.trimEnd())).toBe(true);
  });

  it('index.html does not lock pinch zoom', () => {
    expect(html).not.toMatch(/maximum-scale/);
    expect(html).not.toMatch(/user-scalable/);
    expect(html).toMatch(/width=device-width, initial-scale=1\.0, viewport-fit=cover/);
  });
});

describe('mobile polish header and view strip', () => {
  function headerBlock() {
    const blocks = [];
    const re = /@media \(max-width: 899px\) \{/g;
    let match = re.exec(css);
    while (match) {
      blocks.push(mediaBlockAt(match.index));
      match = re.exec(css);
    }
    const block = blocks.find(b => b.includes('.header-dev-mode-chip') && b.includes('.header-strip__mode'));
    expect(block, 'missing single-line header rule').toBeTruthy();
    return block;
  }

  it('keeps the DEV MODE chip, badge and view name on one line below 900px', () => {
    const block = headerBlock();
    expect(block).toMatch(/\.header-dev-mode-chip,/);
    expect(block).toMatch(/\[data-testid="dev-mode-badge"\],/);
    expect(block).toMatch(/\.header-strip__mode\s*\{[^}]*white-space:\s*nowrap/);
    expect(block).toMatch(/\.header-strip__mode\s*\{[^}]*flex-shrink:\s*0/);
    expect(block).not.toMatch(/min-height:\s*501px/);
  });

  it('Amendment 1: lets the build stamp shrink with an ellipsis instead of pushing the right controls off the phone', () => {
    const block = headerBlock();
    const stamp = block.match(/\n\s*\.header-build-stamp\s*\{([^}]*)\}/);
    expect(stamp, 'missing build stamp rule').toBeTruthy();
    expect(stamp[1]).toMatch(/white-space:\s*nowrap/);
    expect(stamp[1]).toMatch(/overflow:\s*hidden/);
    expect(stamp[1]).toMatch(/text-overflow:\s*ellipsis/);
    expect(stamp[1]).toMatch(/min-width:\s*0/);
    expect(stamp[1]).toMatch(/max-width:\s*100%/);
    expect(stamp[1]).not.toMatch(/flex-shrink:\s*0/);
    expect(block).not.toMatch(/\.header-build-stamp,/);
  });

  it('Amendment 1: lets the right header cluster shrink, and wrap onto its own row below 480px', () => {
    const block = headerBlock();
    expect(block).toMatch(/@media \(min-width: 480px\) and \(max-width: 899px\)\s*\{\s*\.header-right\s*\{[^}]*min-width:\s*0/);
    expect(block).toMatch(/@media \(max-width: 479px\)\s*\{\s*\.header-bar\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(block).toMatch(/@media \(max-width: 479px\)[\s\S]*\.header-right\s*\{[^}]*max-width:\s*100%/);
  });

  it('Amendment 1: lets the view strip wrap so the single-line view name drops to a second row', () => {
    const block = headerBlock();
    const strip = block.match(/\n\s*\.header-strip\s*\{([^}]*)\}/);
    expect(strip, 'missing .header-strip wrap rule').toBeTruthy();
    expect(strip[1]).toMatch(/flex-wrap:\s*wrap/);
    expect(strip[1]).toMatch(/gap:\s*var\(--space-2\)/);
  });
});

describe('mobile polish Amendment 1 map date row', () => {
  it('wraps the phone date range so both 16px date pills keep their full date', () => {
    const block = mediaBlock(/@media \(max-width: 599px\)\s*\{\s*\.farm-map-heat\s*\{/);
    expect(block).toMatch(/\.farm-map-heat-range\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(block).toMatch(/\.farm-map-heat-range\s*\{[^}]*gap:\s*4px 6px/);
    expect(block).not.toMatch(/\.farm-map-heat-range\s*\{[^}]*flex-wrap:\s*nowrap/);
    expect(block).toMatch(/\.farm-map-heat-label\s*\{[^}]*flex:\s*1 1 140px/);
    expect(block).toMatch(/\.farm-map-heat-label\s*\{[^}]*min-width:\s*0/);
    expect(block).toMatch(/\.farm-map-heat-range \.btn\s*\{[^}]*flex:\s*0 0 auto/);
  });

  it('keeps the phone-landscape date range on one non-wrapping row', () => {
    const landscape = css.slice(css.indexOf('/* Phone landscape: the Map chrome is one grid row'));
    expect(landscape).toMatch(/\.app-content:has\(\.loc-mgmt-map\) \.farm-map-heat-range \{ flex-wrap: nowrap;/);
  });
});

describe('mobile polish Amendment 2 phone-landscape date pills', () => {
  it('lets the landscape 16px date pills size to the full date instead of pinning 112px', () => {
    const start = css.indexOf('/* Phone landscape: the Map chrome is one grid row');
    expect(start).toBeGreaterThan(-1);
    const landscape = mediaBlockAt(css.indexOf('@media', start));
    expect(landscape.startsWith('@media (orientation: landscape) and (max-height: 500px)')).toBe(true);
    const rule = landscape.match(/\.app-content:has\(\.loc-mgmt-map\) \.farm-map-heat-date\s*\{([^}]*)\}/);
    expect(rule, 'missing landscape date pill rule').toBeTruthy();
    expect(rule[1]).not.toMatch(/width:\s*112px/);
    expect(rule[1]).toMatch(/width:\s*auto/);
    expect(rule[1]).toMatch(/min-width:\s*150px/);
    expect(rule[1]).toMatch(/max-width:\s*none/);
    expect(landscape).toMatch(/\.app-content:has\(\.loc-mgmt-map\) \.farm-map-heat-range \{ flex-wrap: nowrap;/);
    expect(landscape).toMatch(/overflow-x:\s*auto/);
  });

  it('keeps the landscape legend from shrinking under the wider date pills', () => {
    const start = css.indexOf('/* Phone landscape: the Map chrome is one grid row');
    expect(start).toBeGreaterThan(-1);
    const landscape = mediaBlockAt(css.indexOf('@media', start));
    expect(landscape.startsWith('@media (orientation: landscape) and (max-height: 500px)')).toBe(true);
    const rule = landscape.match(/\.app-content:has\(\.loc-mgmt-map\) \.farm-map-heat-legend\s*\{([^}]*)\}/);
    expect(rule, 'missing landscape legend rule').toBeTruthy();
    expect(rule[1]).toMatch(/flex:\s*0\s+0\s+auto/);
    expect(rule[1]).not.toMatch(/min-width:\s*0/);
    expect(rule[1]).toMatch(/min-width:\s*260px/);
    expect(rule[1]).toMatch(/max-width:\s*420px/);
  });
});

describe('mobile polish Move Step 3 and Deliver Feed', () => {
  it('lets Move Step 3 date and time inputs shrink inside the section', () => {
    const rule = css.match(/\.close-open-section input\.auth-input\[type="date"\],\s*\.close-open-section input\.auth-input\[type="time"\]\s*\{([^}]*)\}/);
    expect(rule, 'missing close-open date/time rule').toBeTruthy();
    expect(rule[1]).toMatch(/min-width:\s*0/);
    expect(rule[1]).toMatch(/max-width:\s*100%/);
    expect(rule[1]).toMatch(/-webkit-appearance:\s*none/);
    expect(rule[1]).toMatch(/appearance:\s*none/);
  });

  it('keeps 8px between a Deliver Feed batch row and its circle', () => {
    const rule = css.match(/\.batch-sel\s*\{([^}]*)\}/);
    expect(rule, 'missing .batch-sel').toBeTruthy();
    expect(rule[1]).toMatch(/gap:\s*8px/);
    expect(rule[1]).toMatch(/justify-content:\s*space-between/);
  });
});

describe('mobile polish Calendar Pick date', () => {
  it('hides the empty pill visually without display:none or visibility:hidden', () => {
    const rules = [...css.matchAll(/([^{]+)\{([^}]*)\}/g)].filter(m => m[1].includes('.toolbar__date-input'));
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule[2]).not.toMatch(/display:\s*none/);
      expect(rule[2]).not.toMatch(/visibility:\s*hidden/);
    }
    const hidden = css.match(/\.toolbar__pick-date--empty \.toolbar__date-input\s*\{([^}]*)\}/);
    expect(hidden, 'missing empty pick-date rule').toBeTruthy();
    expect(hidden[1]).toMatch(/position:\s*absolute/);
    expect(hidden[1]).toMatch(/width:\s*1px/);
    expect(hidden[1]).toMatch(/height:\s*1px/);
    expect(hidden[1]).toMatch(/opacity:\s*0/);
    expect(hidden[1]).toMatch(/pointer-events:\s*none/);
    const wrap = css.match(/\.toolbar__pick-date\s*\{([^}]*)\}/);
    expect(wrap, 'missing .toolbar__pick-date').toBeTruthy();
    expect(wrap[1]).toMatch(/position:\s*relative/);
  });

  describe('renderToolbar pick date', () => {
    beforeEach(() => {
      resetCalendarState();
    });

    function pickDate() {
      const root = renderToolbar(() => {});
      const wrap = root.querySelector('.toolbar__pick-date');
      const input = wrap.querySelector('input.toolbar__date-input');
      const button = wrap.querySelector('button');
      return { wrap, input, button };
    }

    it('adds the empty class until a custom date is chosen', () => {
      const empty = pickDate();
      expect(empty.wrap.classList.contains('toolbar__pick-date--empty')).toBe(true);
      expect(empty.input.className).toBe('toolbar__date-input');
      expect(empty.input.getAttribute('aria-label')).toBe('Pick a date to jump to');
      expect(empty.input.getAttribute('value')).toBe('');
      expect(empty.button.textContent).toBe('Pick date\u2026');

      setJump('2026-06-15');
      const chosen = pickDate();
      expect(chosen.wrap.classList.contains('toolbar__pick-date--empty')).toBe(false);
      expect(chosen.wrap.className).toBe('toolbar__pick-date');
      expect(chosen.input.className).toBe('toolbar__date-input');
      expect(chosen.input.getAttribute('aria-label')).toBe('Pick a date to jump to');
      expect(chosen.input.getAttribute('value')).toBe('2026-06-15');
    });

    it('calls showPicker when the browser provides it', () => {
      const { input, button } = pickDate();
      const showPicker = vi.fn();
      input.showPicker = showPicker;
      const focus = vi.spyOn(input, 'focus');
      const click = vi.spyOn(input, 'click');
      button.click();
      expect(showPicker).toHaveBeenCalledOnce();
      expect(focus).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
    });

    it('falls back to focus and click when showPicker is missing', () => {
      const { input, button } = pickDate();
      input.showPicker = undefined;
      const focus = vi.spyOn(input, 'focus');
      const click = vi.spyOn(input, 'click');
      button.click();
      expect(focus).toHaveBeenCalledOnce();
      expect(click).toHaveBeenCalledOnce();
    });

    it('falls back to focus and click when showPicker throws', () => {
      const { input, button } = pickDate();
      input.showPicker = () => { throw new Error('picker blocked'); };
      const focus = vi.spyOn(input, 'focus');
      const click = vi.spyOn(input, 'click');
      button.click();
      expect(focus).toHaveBeenCalledOnce();
      expect(click).toHaveBeenCalledOnce();
    });
  });
});
