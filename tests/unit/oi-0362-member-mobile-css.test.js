/** @file OI-0362 — narrow Member Management rows stack only inside the sheet. */
import { describe, it, expect } from 'vitest';
import { readMainCssSource } from '../helpers/main-css-source.js';

const css = readMainCssSource();

function ruleBody(selector) {
  const re = new RegExp(`(?:^|[}\\n])\\s*${selector}\\s*\\{([^}]*)\\}`, 'm');
  const match = css.match(re);
  expect(match, `missing rule ${selector}`).toBeTruthy();
  return match[1];
}

function oi0362Block() {
  const start = css.search(/\/\* OI-0362:[\s\S]*?\*\/\s*@media \(max-width: 699px\)\s*\{/);
  expect(start, 'missing OI-0362 mobile member block').toBeGreaterThan(-1);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(start, i + 1);
    }
  }
  throw new Error('unclosed OI-0362 media query');
}

function selectorsIn(block) {
  const open = block.indexOf('{');
  const inner = block.slice(open + 1, block.lastIndexOf('}'));
  const selectors = [];
  let depth = 0;
  let buf = '';
  for (const ch of inner) {
    if (ch === '{') {
      if (depth === 0) selectors.push(buf.trim());
      depth += 1;
      buf = '';
    } else if (ch === '}') {
      depth -= 1;
    } else if (depth === 0) {
      buf += ch;
    }
  }
  return selectors.flatMap((sel) => sel.split(',').map((part) => part.trim()).filter(Boolean));
}

describe('OI-0362 member row mobile CSS', () => {
  it('stacks member rows only under #member-mgmt-sheet-panel at max-width 699px', () => {
    expect(css.match(/@media \(max-width: 699px\)/g)).toHaveLength(1);
    const block = oi0362Block();
    expect(block).toMatch(/#member-mgmt-sheet-panel \.member-row\s*\{[^}]*flex-direction:\s*column/);
    expect(block).toMatch(/align-items:\s*stretch/);
    expect(block).toMatch(/gap:\s*var\(--space-2\)/);
    expect(block).toMatch(/#member-mgmt-sheet-panel \.member-row-info\s*\{[^}]*flex:\s*none/);
    expect(block).toMatch(/width:\s*100%/);
    expect(block).toMatch(/overflow-wrap:\s*anywhere/);
    const selectors = selectorsIn(block);
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) {
      expect(selector.startsWith('#member-mgmt-sheet-panel')).toBe(true);
    }
  });

  it('leaves the base member-row and sheet-panel rules unchanged', () => {
    const row = ruleBody('\\.member-row');
    expect(row).toMatch(/display:\s*flex/);
    expect(row).toMatch(/justify-content:\s*space-between/);
    expect(row).toMatch(/align-items:\s*flex-start/);
    expect(row).toMatch(/padding:\s*var\(--space-3\)/);
    expect(row).toMatch(/gap:\s*var\(--space-3\)/);
    expect(row).not.toMatch(/flex-direction/);

    const info = ruleBody('\\.member-row-info');
    expect(info).toMatch(/flex:\s*1/);
    expect(info).toMatch(/min-width:\s*0/);
    expect(info).not.toMatch(/width:\s*100%/);

    const actions = ruleBody('\\.member-row-actions');
    expect(actions).toMatch(/display:\s*flex/);
    expect(actions).toMatch(/gap:\s*var\(--space-2\)/);
    expect(actions).toMatch(/flex-wrap:\s*wrap/);
    expect(actions).toMatch(/align-items:\s*center/);
    expect(actions).not.toMatch(/width:\s*100%/);

    const panel = ruleBody('\\.sheet-panel');
    expect(panel).toMatch(/position:\s*relative/);
    expect(panel).toMatch(/z-index:\s*1/);
    expect(panel).toMatch(/background:\s*var\(--bg\)/);
    expect(panel).toMatch(/border-radius:\s*var\(--radius-xl\)/);
    expect(panel).toMatch(/padding:\s*16px 16px 24px/);
    expect(panel).toMatch(/padding-left:\s*calc\(16px \+ var\(--safe-left\)\)/);
    expect(panel).toMatch(/padding-right:\s*calc\(16px \+ var\(--safe-right\)\)/);
    expect(panel).toMatch(/width:\s*min\(92vw,\s*680px\)/);
    expect(panel).toMatch(/max-height:\s*min\(90dvh,\s*90vh\)/);
    expect(panel).toMatch(/overflow-y:\s*auto/);
    expect(panel).not.toMatch(/member-mgmt/);
    expect(panel).not.toMatch(/flex-direction/);
  });
});
