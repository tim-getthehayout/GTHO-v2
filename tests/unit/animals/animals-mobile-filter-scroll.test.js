/** @file Animals mobile: the filter block scrolls with the list.
 * Brief session_briefs/ANIMALS_MOBILE_FILTER_SCROLL_FIX_2026-12-27.md §5, items 1–6.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readMainCssSource } from '../../helpers/main-css-source.js';

const css = readMainCssSource();
const animalsSrc = readFileSync('src/features/animals/screen/animals-screen.js', 'utf8');

const BASE_RULE = '.agc-wrap { position: sticky; top: 0; z-index: 20; background: var(--bg); padding-bottom: 8px; margin-bottom: 4px; }';
const FLOOR_COMMENT = '/* Mobile polish: iOS Safari zooms the page when a focused control is under 16px. */';
const STATIC_BLOCK = `@media (max-width: 899px) {
  .agc-wrap {
    position: static;
  }
}`;

function mediaBlocks(source) {
  const blocks = [];
  const re = /@media\b/g;
  let match = re.exec(source);
  while (match) {
    const start = match.index;
    const open = source.indexOf('{', start);
    let depth = 0;
    let end = open;
    for (let i = open; i < source.length; i += 1) {
      if (source[i] === '{') depth += 1;
      else if (source[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    blocks.push(source.slice(start, end));
    re.lastIndex = end;
    match = re.exec(source);
  }
  return blocks;
}

describe('animals mobile filter scroll', () => {
  it('1. keeps the base .agc-wrap sticky rule unchanged', () => {
    const matches = css.match(/\.agc-wrap \{ position: sticky; top: 0; z-index: 20;/g);
    expect(matches).toHaveLength(1);
    expect(css).toContain(BASE_RULE);
  });

  it('2. has exactly one phone media block that sets .agc-wrap to static', () => {
    const phone = mediaBlocks(css).filter((block) => block.startsWith('@media (max-width: 899px) {'));
    const hits = phone.filter((block) => block.includes('.agc-wrap') && /position:\s*static/.test(block));
    expect(hits).toEqual([STATIC_BLOCK]);
  });

  it('3. places that block after the base rule and immediately before the 16px input floor', () => {
    const baseAt = css.indexOf(BASE_RULE);
    const staticAt = css.indexOf(STATIC_BLOCK);
    const floorAt = css.indexOf(FLOOR_COMMENT);
    expect(baseAt).toBeGreaterThan(-1);
    expect(staticAt).toBeGreaterThan(baseAt);
    expect(floorAt).toBeGreaterThan(staticAt);
    expect(css.slice(staticAt + STATIC_BLOCK.length).trimStart().startsWith(FLOOR_COMMENT)).toBe(true);
    expect(css.split(FLOOR_COMMENT)).toHaveLength(2);
  });

  it('4. does not use !important in the new block', () => {
    expect(STATIC_BLOCK).not.toContain('!important');
    const staticAt = css.indexOf(STATIC_BLOCK);
    expect(css.slice(staticAt, staticAt + STATIC_BLOCK.length)).not.toContain('!important');
  });

  it('5. keeps main.app-content as the phone scroller in the mobile flex shell', () => {
    const shell = mediaBlocks(css).find((block) => (
      block.startsWith('@media (max-width: 899px) {')
      && block.includes('flex: 1 1 0')
      && /\.app-content\s*\{[^}]*overflow-y:\s*auto/.test(block)
    ));
    expect(shell).toBeTruthy();
  });

  it('6. still builds the Animals filter wrap as .agc-wrap and appends it to the screen', () => {
    const createdAt = animalsSrc.indexOf("const filterWrap = el('div', { className: 'agc-wrap' });");
    const appendedAt = animalsSrc.indexOf('container.appendChild(filterWrap);');
    expect(createdAt).toBeGreaterThan(-1);
    expect(appendedAt).toBeGreaterThan(createdAt);
  });
});
