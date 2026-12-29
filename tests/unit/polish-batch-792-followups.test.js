/** Polish batch 792 follow-ups: hidden pin cue, hidden voice status, Residual Height at 320px. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readMainCssSource } from '../helpers/main-css-source.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { resetForms } from './manual-entry-helpers.js';
import { openTodoSheet } from '../../src/features/todos/todo-sheet.js';
import { mountPushToTalk, unmountPushToTalk } from '../../src/features/assistant/client/push-to-talk.js';
import { renderResidualHeight } from '../../src/features/observations/_shared.js';

const css = readMainCssSource();

function ruleBodies(source, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, 'g');
  const bodies = [];
  let match = re.exec(source);
  while (match) {
    bodies.push(match[1].replace(/\s+/g, ' ').trim());
    match = re.exec(source);
  }
  return bodies;
}

describe('CSS guards', () => {
  it('hides the pin cue and voice status, fits suffix inputs, and keeps the button rule', () => {
    const pinAt = css.indexOf('.todo-pin-cue {');
    const pinWindow = css.slice(pinAt, pinAt + 400);
    expect(pinAt).toBeGreaterThan(-1);
    expect(ruleBodies(css, '.todo-pin-cue')[0]).toMatch(/display:\s*flex/);
    expect(pinWindow).toContain('/* display: flex would otherwise override the hidden attribute (empty cue with no pin). */');
    expect(ruleBodies(css, '.todo-pin-cue[hidden]')).toEqual(['display: none;']);

    const badgeRule = '.gtho-ptt-badge[hidden] { display: none; }';
    const statusHidden = '.gtho-ptt-status[hidden] { display: none; }';
    const badgeAt = css.indexOf(badgeRule);
    expect(badgeAt).toBeGreaterThan(-1);
    expect(css.slice(badgeAt, badgeAt + badgeRule.length + 1 + statusHidden.length)).toBe(`${badgeRule}\n${statusHidden}`);
    expect(ruleBodies(css, '.gtho-ptt-status')[0]).toMatch(/display:\s*flex/);
    expect(ruleBodies(css, '.gtho-ptt-status[hidden]')).toEqual(['display: none;']);

    const anchor = '.input-suffix .obs-compact-input { padding-right: 28px; }';
    const anchorAt = css.indexOf(anchor);
    const after = css.slice(anchorAt, anchorAt + 500);
    expect(anchorAt).toBeGreaterThan(-1);
    expect(after).toContain('/* Residual Height: the default-size number input overflows the sheet at 320px. */');
    expect(after).toMatch(/\.input-suffix\s*\{\s*max-width:\s*100%;\s*box-sizing:\s*border-box;\s*\}/);
    expect(ruleBodies(css, '.input-suffix > input')).toEqual(['max-width: 100%; box-sizing: border-box;']);

    expect(css).toContain('.btn[hidden] { display: none; }');
    expect(css).not.toContain('[hidden] { display: none !important');
    expect(css).not.toMatch(/(^|\n)\s*\[hidden\]\s*\{/);
    expect(css).not.toContain('.btn-row[hidden]');
  });
});

describe('todo pin cue', () => {
  beforeEach(() => {
    resetForms();
  });

  it('hides the cue on a new todo with no pin', () => {
    openTodoSheet();
    const cue = document.querySelector('[data-testid="todo-pin-cue"]');
    expect(cue).toBeTruthy();
    expect(cue.hidden).toBe(true);
  });

  it('shows Point on map and Clear pin when a pin is set, and Clear pin hides it', () => {
    openTodoSheet({
      id: '00000000-0000-4000-8000-000000000792',
      title: 'Fix the gate',
      pointLat: 35.225,
      pointLng: -80.845,
    });
    const cue = document.querySelector('[data-testid="todo-pin-cue"]');
    expect(cue.hidden).toBe(false);
    expect(cue.textContent).toContain('Point on map');
    const clear = cue.querySelector('[data-testid="todo-clear-pin"]');
    expect(clear.textContent).toBe('Clear pin');
    clear.click();
    expect(cue.hidden).toBe(true);
  });
});

describe('voice status', () => {
  afterEach(() => {
    unmountPushToTalk();
    document.body.replaceChildren();
  });

  it('mounts the status bubble hidden', () => {
    const handle = mountPushToTalk({
      scope: () => ({ operationId: '00000000-0000-4000-8000-000000000001', actorId: 'u' }),
      online: () => true,
      offlineNotes: { list: async () => [], save: () => {} },
    }, {}, { compact: true });
    expect(handle).toBeTruthy();
    const status = document.querySelector('[data-testid="ptt-status"]');
    expect(status).toBeTruthy();
    expect(status.hidden).toBe(true);
    expect(status.classList.contains('gtho-ptt-status')).toBe(true);
  });
});

describe('Residual Height', () => {
  beforeEach(() => {
    setLocale('en', en);
    document.body.replaceChildren();
  });

  it('renders the compact input inside an input suffix', () => {
    const view = renderResidualHeight(10, 'imperial');
    document.body.appendChild(view.container);
    const input = document.querySelector('[data-testid="obs-card-residual-height"]');
    expect(input).toBe(view.input);
    expect(input.classList.contains('obs-compact-input')).toBe(true);
    expect(input.parentElement.classList.contains('input-suffix')).toBe(true);
    expect(view.container.querySelector('.input-suffix > input')).toBe(input);
  });
});
