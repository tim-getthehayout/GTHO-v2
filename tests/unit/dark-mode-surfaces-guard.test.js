/**
 * @file OI-0315 guard: no light fill with light text (or dark ink on a dark surface) in dark mode.
 * Spec: session_briefs/DARK_MODE_CONTRAST_OI-0315_2026-12-11.md `4.
 *  G1 token completeness: every legacy alias and tint token is remapped in the dark :root block.
 *  G2 CSS sweep: every main.css rule, resolved in dark, outside an allowlist.
 *  G3 JS source sweep: undefined var(--x), light hex backgrounds, raw --color-*-light/-dark in src/**.
 *  G4 rendered check: the real deliver-feed, feed-check and move-feed-out sheets mounted in jsdom with
 *     the dark (and light) stylesheet; every text element vs its effective background >= 4.5:1.
 * Failure messages name the selector or file:line and the ratio.
 */
import { vi } from 'vitest';
vi.mock('../../src/data/schema-release.js', async (original) => ({ ...(await original()), RELEASED_SCHEMA_VERSION: 41 }));
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import {
  CSS, DARK, LIGHT, RULES, contrastRatio, cssForColorScheme, darkRootOverrides, forceTheme,
  parseHex, relativeLuminance, resolveValue,
} from './helpers/theme-resolve.js';
import { applyTheme, _resetThemeForTests } from '../../src/utils/theme.js';
import { _reset, add, getAll, setSyncAdapter } from '../../src/data/store.js';
import { openDeliverFeedSheet } from '../../src/features/feed/delivery.js';
import { openFeedCheckSheet } from '../../src/features/feed/check.js';
import { openMoveFeedOutSheet } from '../../src/features/events/move-feed-out.js';
import { resetForms, seed, OP as MOP, FARM as MFARM } from './manual-entry-helpers.js';
import { placeInitialBalance } from '../../src/features/feed/batch-balances.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as EventEntity from '../../src/entities/event.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as PaddockWindowEntity from '../../src/entities/event-paddock-window.js';
import * as BatchEntity from '../../src/entities/batch.js';
import * as FeedTypeEntity from '../../src/entities/feed-type.js';
import * as FeedEntryEntity from '../../src/entities/event-feed-entry.js';

const HUES = ['green', 'amber', 'teal', 'purple', 'red', 'blue'];
const MIN = 4.5;
const fmt = (n) => n.toFixed(2);
const hex = (value, tokens) => parseHex(resolveValue(value, tokens));
const DARK_OVERRIDES = darkRootOverrides(CSS);

/* ───────────────────────── G1: tokens ───────────────────────── */
describe('G1 dark token completeness', () => {
  it(':root defaults to color-scheme: light and [data-theme="dark"] sets dark (OI-0317)', () => {
    expect(CSS).toMatch(/:root\s*\{[^}]*color-scheme:\s*light;/s);
    expect(CSS).toMatch(/:root\[data-theme="dark"\]\s*\{[^}]*color-scheme:\s*dark;/s);
    expect(CSS).toMatch(/:root\[data-theme="light"\]\s*\{[^}]*color-scheme:\s*light;/s);
  });

  it('no @media (prefers-color-scheme) remains in main.css: the dark tokens are written once (OI-0317)', () => {
    expect(CSS).not.toMatch(/@media[^{]*prefers-color-scheme/);
    expect(CSS.match(/:root\[data-theme="dark"\]\s*\{/g)).toHaveLength(1);
  });

  const tokens = ['--green-l2', '--tint-green-strong'];
  for (const h of HUES) tokens.push(`--${h}-l`, `--${h}-d`);
  for (const h of [...HUES, 'tan']) tokens.push(`--tint-${h}`, `--on-tint-${h}`);

  for (const name of tokens) {
    it(`${name} has a dark override`, () => {
      expect(DARK_OVERRIDES[name], `${name} missing from the dark :root block`).toBeTruthy();
    });
  }

  it('aliases point at the tint pair in dark and keep light values unchanged', () => {
    for (const h of HUES) {
      expect(DARK_OVERRIDES[`--${h}-l`]).toBe(`var(--tint-${h})`);
      expect(DARK_OVERRIDES[`--${h}-d`]).toBe(`var(--on-tint-${h})`);
      expect(LIGHT[`--${h}-l`]).toBe(`var(--color-${h}-light)`);
      expect(LIGHT[`--${h}-d`]).toBe(`var(--color-${h}-dark)`);
    }
    expect(DARK_OVERRIDES['--green-l2']).toBe('var(--tint-green-strong)');
    expect(LIGHT['--green-l2']).toBe('var(--color-green-light-2)');
    expect(hex('var(--tint-green-strong)', LIGHT)).toBe('#97c459');
  });

  const bg = hex('var(--bg)', DARK);
  const text = hex('var(--text)', DARK);
  for (const h of [...HUES, 'tan']) {
    const tint = hex(`var(--tint-${h})`, DARK);
    const on = hex(`var(--on-tint-${h})`, DARK);
    it(`${h}: text on tint, on-tint on tint and on-tint on --bg are >= 4.5:1`, () => {
      expect(contrastRatio(text, tint), `--text on --tint-${h}`).toBeGreaterThanOrEqual(MIN);
      expect(contrastRatio(on, tint), `--on-tint-${h} on --tint-${h}`).toBeGreaterThanOrEqual(MIN);
      expect(contrastRatio(on, bg), `--on-tint-${h} on --bg`).toBeGreaterThanOrEqual(MIN);
    });
  }
  it('--tint-green-strong carries --text at >= 4.5:1 in dark', () => {
    expect(contrastRatio(text, hex('var(--tint-green-strong)', DARK))).toBeGreaterThanOrEqual(MIN);
  });
  it('--ink-on-fill is one colour in both schemes and reads on the tan hay fill', () => {
    expect(DARK_OVERRIDES['--ink-on-fill']).toBeUndefined();
    expect(contrastRatio(hex('var(--ink-on-fill)', DARK), '#d4a76a')).toBeGreaterThanOrEqual(MIN);
  });
});

/* ───────────────────────── G2: CSS sweep ───────────────────────── */
/** Non-text fills and the fixed tan hay fill the brief audited and left alone. selector -> reason. */
const G2_LIGHT_FILL_ALLOW = {
  '.legend__swatch--hay': 'legend swatch for the tan hay fill; no text',
  '.legend__swatch--nodata': 'legend swatch; no text',
  '.farm-map-heat-chip-nodata': 'map legend chip, data colour; no text',
  '.wizard-dot.done': 'progress dot; no text',
  '.wiz-dot.done': 'progress dot; no text',
  '.past-block--stored-feed': 'fixed tan hay fill with --ink-on-fill text (7.9:1)',
  '.future-block--never-grazed': 'fixed tan hay fill with --ink-on-fill text',
  '.future-block__segment--tan': 'fixed tan hay fill with --ink-on-fill text',
  '.export-toast': 'inverted pill by design: --text fill with --bg text (same pattern as ui/toast.js)',
};
/** Dark-ink text the brief audited as sitting on a data-colour fill set at runtime. selector -> reason. */
const G2_DARK_INK_ALLOW = {
  '.paddock-rank-badge': 'text sits on a map heat-colour fill set inline, with a white ring (class E data colour)',
};
/** Translucent tokens (--border: rgba(255,255,255,.1)) are lines, not fills. */
const isTranslucent = (value, tokens) => {
  const m = resolveValue(value, tokens).match(/rgba\([^)]*,\s*([\d.]+)\s*\)/i);
  return !!m && Number(m[1]) < 0.5;
};
const TEXT_DARK_INK_RE = /--color-[a-z]+-dark|--(?:green|amber|teal|purple|red|blue)-d\b|#[0-9a-f]{3,6}\b/i;

const SELECTOR_DECLS = new Map();
for (const rule of RULES) {
  for (const sel of rule.selectors) SELECTOR_DECLS.set(sel, { ...(SELECTOR_DECLS.get(sel) || {}), ...rule.decls });
}

describe('G2 main.css rules resolved in dark', () => {
  const lightFills = [];
  const darkInk = [];
  const darkBg = hex('var(--bg)', DARK);
  for (const [sel, decls] of SELECTOR_DECLS) {
    const bgRaw = decls['background-color'] || (decls.background && !/gradient|url\(/.test(decls.background) ? decls.background : null);
    const bgHex = bgRaw && !isTranslucent(bgRaw, DARK) ? hex(bgRaw, DARK) : null;
    const isLight = bgHex && relativeLuminance(bgHex) > 0.4;
    if (isLight && !G2_LIGHT_FILL_ALLOW[sel]) {
      lightFills.push(`${sel}: background ${bgRaw} resolves to ${bgHex} in dark`);
    }
    if (isLight && G2_LIGHT_FILL_ALLOW[sel] && decls.color) {
      const fg = hex(decls.color, DARK);
      if (fg && contrastRatio(fg, bgHex) < MIN) lightFills.push(`${sel}: ${decls.color} on ${bgHex} is ${fmt(contrastRatio(fg, bgHex))}:1`);
    }
    if (!bgRaw && decls.color && TEXT_DARK_INK_RE.test(decls.color) && !G2_DARK_INK_ALLOW[sel]) {
      const fg = hex(decls.color, DARK);
      if (fg && contrastRatio(fg, darkBg) < MIN) {
        darkInk.push(`${sel}: ${decls.color} resolves to ${fg}, ${fmt(contrastRatio(fg, darkBg))}:1 on --bg`);
      }
    }
  }
  it('no rule paints a light fill in dark mode (allowlist: non-text swatches and the tan hay fill)', () => {
    expect(lightFills).toEqual([]);
  });
  it('no rule sets dark-ink text on the dark background (4.5:1)', () => {
    expect(darkInk).toEqual([]);
  });
  it('allowlist entries still exist in main.css', () => {
    for (const sel of [...Object.keys(G2_LIGHT_FILL_ALLOW), ...Object.keys(G2_DARK_INK_ALLOW)]) expect(SELECTOR_DECLS.has(sel), sel).toBe(true);
  });
});

/* ───────────────────────── G3: JS source sweep ───────────────────────── */
function walk(dir, out = []) {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, f.name);
    if (f.isDirectory()) walk(p, out);
    else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}
const SRC = walk(resolve(process.cwd(), 'src')).map((f) => ({ file: relative(process.cwd(), f), lines: readFileSync(f, 'utf8').split('\n') }));

/** Undefined tokens that predate OI-0315 (not light-on-light; reported to Design). token -> reason. */
const G3_UNDEFINED_ALLOW = {
  '--color-green': 'src/features/amendments/npk-prices.js: border-left colour on the current NPK price card; undefined so no border is drawn (both schemes)',
  '--green-base': 'src/features/events/rotation-calendar/past-block.js: strip band shades; undefined so the band is transparent (both schemes)',
  '--green-dark': 'same as --green-base',
  '--green-light': 'same as --green-base',
};
/** Raw --color-*-light / -dark are chart data colours here, not text on a fill. file -> reason. */
const G3_RAW_COLOR_ALLOW = {
  'src/features/events/rotation-calendar/past-block.js': { re: /./, why: 'stored-feed strip band shades (chart data colours)' },
  'src/ui/dmi-chart.js': { re: /./, why: 'DMI chart stripe colours (chart data colours)' },
  'src/features/events/rotation-calendar/calendar-grid.js': { re: /--color-amber-dark/, why: 'solid amber-dark fill with white text (brief §2): the alias would turn pale in dark' },
};

describe('G3 JS source sweep', () => {
  const defined = new Set([...CSS.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  for (const { lines } of SRC) {
    for (const l of lines) {
      for (const m of l.matchAll(/['"](--[\w-]+)['"]\s*:|setProperty\(\s*['"](--[\w-]+)/g)) defined.add(m[1] || m[2]);
    }
  }

  it('every var(--name) used in src/ resolves to a defined token', () => {
    const bad = [];
    for (const { file, lines } of SRC) {
      lines.forEach((l, i) => {
        for (const m of l.matchAll(/var\(\s*(--[\w-]+)/g)) {
          if (!defined.has(m[1]) && !G3_UNDEFINED_ALLOW[m[1]]) bad.push(`${file}:${i + 1} uses undefined ${m[1]}`);
        }
      });
    }
    expect(bad).toEqual([]);
  });

  it('no inline background paints a light literal colour (add "// theme-ok: reason" to allow)', () => {
    const bad = [];
    for (const { file, lines } of SRC) {
      lines.forEach((l, i) => {
        if (!/background/i.test(l) || /theme-ok/.test(l)) return;
        // only the value assigned to background / backgroundColor, not a colour: 'white' later on the line
        const values = [...l.matchAll(/background(?:Color|-color)?['"]?\s*[:=]\s*([^,;}]*(?:\([^)]*\)[^,;}]*)*)/g)].map((m) => m[1]);
        const lits = values.flatMap((v) => [...v.matchAll(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+|['"]white['"]/g)].map((m) => m[0]));
        for (const lit of lits) {
          const h = lit.replace(/['"]/g, '') === 'white' ? '#ffffff' : parseHex(lit);
          if (h && relativeLuminance(h) > 0.5) bad.push(`${file}:${i + 1} background ${lit} (${h})`);
        }
      });
    }
    expect(bad).toEqual([]);
  });

  it('inline styles use the tint pair, not raw var(--color-*-light / -dark)', () => {
    const bad = [];
    for (const { file, lines } of SRC) {
      const allow = G3_RAW_COLOR_ALLOW[file];
      lines.forEach((l, i) => {
        if (allow && allow.re.test(l)) return;
        const m = l.match(/var\(--color-(?:green|amber|teal|purple|red|blue|tan|yellow)-(?:light-2|light|dark)\b/);
        if (m) bad.push(`${file}:${i + 1} ${m[0]})`);
      });
    }
    expect(bad).toEqual([]);
  });

  it('G3 allowlists are not stale', () => {
    for (const name of Object.keys(G3_UNDEFINED_ALLOW)) expect(defined.has(name), name + ' is defined now, drop it from the allowlist').toBe(false);
    for (const f of Object.keys(G3_RAW_COLOR_ALLOW)) expect(SRC.some((s) => s.file === f), f).toBe(true);
  });
});

/* ───────────────────────── G4: rendered sheets ───────────────────────── */
let styleEl;
let restoreStyleShim;

/** jsdom's cssstyle drops "background: var(--x)" set through el.style.background; keep it as background-color. */
function installBackgroundShim() {
  let proto = Object.getPrototypeOf(document.createElement('div').style);
  let desc = null;
  while (proto && !desc) { desc = Object.getOwnPropertyDescriptor(proto, 'background'); if (!desc) proto = Object.getPrototypeOf(proto); }
  if (!desc) return () => {};
  Object.defineProperty(proto, 'background', {
    configurable: true,
    get() { return desc.get.call(this); },
    set(v) {
      if (/^\s*(?:var\([^)]*\)|#[0-9a-f]{3,8}|rgba?\([^)]*\))\s*$/i.test(String(v))) this.backgroundColor = v;
      else desc.set.call(this, v);
    },
  });
  return () => Object.defineProperty(proto, 'background', desc);
}

/** OI-0317: the theme is forced on <html> whatever the OS says. matchMedia is stubbed to the
 * opposite scheme so a check can only pass through data-theme, never through the OS preference. */
function stubOs(prefersDark) {
  window.matchMedia = (q) => ({ media: q, matches: /prefers-color-scheme:\s*dark/.test(q) ? prefersDark : false, addEventListener() {}, removeEventListener() {} });
}
function applyScheme(scheme) {
  stubOs(scheme !== 'dark');
  styleEl.textContent = cssForColorScheme(CSS, scheme);
  forceTheme(scheme);
}

/** Resolve var()/color-mix in inline styles so jsdom's own cascade and inheritance can compute them. */
function flattenInline(root, tokens) {
  for (const e of [root, ...root.querySelectorAll('[style]')]) {
    for (const prop of ['color', 'backgroundColor']) {
      const raw = e.style?.[prop];
      if (raw && /var\(|color-mix\(/.test(raw)) {
        const h = parseHex(resolveValue(raw, tokens));
        if (h) e.style[prop] = h;
      }
    }
  }
}
function rgbOf(value) {
  const m = String(value || '').match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
  if (!m) return null;
  const a = m[4] == null ? 1 : Number(m[4]);
  return { hex: '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join(''), a };
}
function effectiveBg(el, pageBg) {
  for (let a = el; a; a = a.parentElement) {
    const c = rgbOf(getComputedStyle(a).backgroundColor);
    if (c && c.a > 0.5) return c.hex;
  }
  return pageBg;
}
function describeEl(e) {
  return `<${e.tagName.toLowerCase()}${e.className ? '.' + String(e.className).split(' ').join('.') : ''}> "${(e.textContent || '').trim().slice(0, 30)}"`;
}
/**
 * Pairs below AA that predate OI-0315 in BOTH schemes and are not light-on-light (reported to Design):
 * white on a solid brand fill (brief class E note), --amber text on neutrals, and --text3 hint text.
 */
const BRAND_FILLS = ['#639922', '#ba7517', '#185fa5', '#e24b4a', '#1d9e75'];
/**
 * Design review 4426 N1: the text-colour exemptions apply only to the specific foreground/background
 * pairs seen in the rendered sheets, not to that text colour on any background.
 * fg on bg -> reason.
 */
const KNOWN_SUB_AA_PAIRS = {
  '#ba7517 on #242420': 'dark: --amber cost text on --bg2 (4.19:1)',
  '#ba7517 on #f5f5f3': 'light: --amber cost text on --bg2 (3.41:1)',
  '#6b6b67 on #1a1a18': 'dark: --text3 hint text on --bg (3.26:1)',
  '#9c9a94 on #ffffff': 'light: --text3 hint text on --bg (2.81:1)',
};
function isKnownSubAa(fg, bg) {
  if (fg === '#ffffff' && BRAND_FILLS.includes(bg)) return true;
  return Object.hasOwn(KNOWN_SUB_AA_PAIRS, fg + ' on ' + bg);
}
/** Every element that owns a text node: computed colour vs effective background. */
function textContrastFailures(root, scheme) {
  const tokens = scheme === 'dark' ? DARK : LIGHT;
  flattenInline(root, tokens);
  const pageBg = hex('var(--bg)', tokens);
  const failures = [];
  let checked = 0;
  for (const e of [root, ...root.querySelectorAll('*')]) {
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const fg = rgbOf(getComputedStyle(e).color);
    if (!fg) continue;
    const bg = effectiveBg(e, pageBg);
    const ratio = contrastRatio(fg.hex, bg);
    checked++;
    if (ratio < MIN && !isKnownSubAa(fg.hex, bg)) failures.push(`${scheme}: ${describeEl(e)} ${fg.hex} on ${bg} = ${fmt(ratio)}:1`);
  }
  return { failures, checked };
}

const OP = '00000000-0000-0000-0000-0000000000aa';
const FARM = '00000000-0000-0000-0000-0000000000bb';
const EVT = '00000000-0000-0000-0000-0000000000e1';
const LOC = '00000000-0000-0000-0000-0000000001a1';
const FT = '00000000-0000-0000-0000-0000000000f1';
const B1 = '00000000-0000-0000-0000-0000000000b1';
const B2 = '00000000-0000-0000-0000-0000000000b2';

function seedScaffold() {
  add('operations', OperationEntity.create({ id: OP, name: 'Test Op', unitSystem: 'metric' }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Test Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('events', EventEntity.create({ id: EVT, operationId: OP, farmId: FARM, dateIn: '2026-04-01' }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  add('feedTypes', FeedTypeEntity.create({ id: FT, operationId: OP, name: 'Hay', category: 'forage', unit: 'bale' }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  for (const [id, name] of [[B1, 'Round bale hay'], [B2, 'Second cut hay']]) {
    add('batches', BatchEntity.create({ id, operationId: OP, feedTypeId: FT, name, unit: 'bale', quantity: 10, remaining: 10, weightPerUnitKg: 20, dmPct: 85, costPerUnit: 55 }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  }
  add('locations', LocationEntity.create({ id: LOC, operationId: OP, farmId: FARM, name: 'G-1' }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  add('eventPaddockWindows', PaddockWindowEntity.create({ id: 'pw-1', operationId: OP, eventId: EVT, locationId: LOC, dateOpened: '2026-04-30' }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
}

describe('G4 rendered sheets, text vs effective background', () => {
  beforeAll(() => {
    restoreStyleShim = installBackgroundShim();
    styleEl = document.createElement('style');
    document.head.appendChild(styleEl);
  });
  afterAll(() => {
    restoreStyleShim?.();
    styleEl?.remove();
    document.body.innerHTML = '';
  });

  describe('deliver-feed sheet (Tim t2243u)', { timeout: 30000 }, () => {
    let panel;
    beforeEach(() => {
      _reset();
      document.body.innerHTML = '';
      setSyncAdapter(null);
      seedScaffold();
      openDeliverFeedSheet(getAll('events').find((e) => e.id === EVT), OP);
      panel = document.getElementById('deliver-feed-sheet-panel');
      panel.querySelectorAll('.batch-sel')[0].click(); // select the first batch: card, quantity row, stepper
    });

    it('renders the selected card, quantity row and both stepper buttons', () => {
      expect(panel.querySelectorAll('.batch-sel.on').length).toBe(1);
      expect(panel.querySelector('.qty-val')).toBeTruthy();
      expect(panel.querySelectorAll('.qty-btn').length).toBe(2);
    });

    for (const scheme of ['dark', 'light']) {
      it(`${scheme}: every text element is >= 4.5:1 on its effective background`, () => {
        applyScheme(scheme);
        const plus = [...panel.querySelectorAll('.qty-btn')].find((b) => b.textContent === '+');
        plus.click();
        plus.click();
        const { failures, checked } = textContrastFailures(panel, scheme);
        expect(checked).toBeGreaterThan(8);
        expect(failures).toEqual([]);
      });
    }

    it('dark: the quantity row and steppers are not pale fills', () => {
      applyScheme('dark');
      flattenInline(panel, DARK);
      for (const sel of ['.qty-btn', '.qty-val']) {
        const bg = effectiveBg(panel.querySelector(sel), hex('var(--bg)', DARK));
        expect(relativeLuminance(bg), `${sel} background ${bg}`).toBeLessThan(0.2);
      }
    });

    it('light: keeps today\'s #eaf3de fill and #97c459 steppers', () => {
      applyScheme('light');
      flattenInline(panel, LIGHT);
      expect(rgbOf(getComputedStyle(panel.querySelector('.qty-btn')).backgroundColor).hex).toBe('#97c459');
      expect(effectiveBg(panel.querySelector('.qty-val'), '#ffffff')).toBe('#eaf3de');
    });
  });

  describe('feed-check sheet (steppers, consumed text)', () => {
    for (const scheme of ['dark', 'light']) {
      it(`${scheme}: every text element is >= 4.5:1`, () => {
        _reset();
        document.body.innerHTML = '';
        setSyncAdapter(null);
        seedScaffold();
        add('eventFeedEntries', FeedEntryEntity.create({ operationId: OP, eventId: EVT, batchId: B1, locationId: LOC, date: '2026-04-29', quantity: 3 }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
        openFeedCheckSheet(getAll('events').find((e) => e.id === EVT), OP);
        const panel = document.getElementById('feed-check-sheet-panel');
        applyScheme(scheme);
        const { failures, checked } = textContrastFailures(panel, scheme);
        expect(checked).toBeGreaterThan(3);
        expect(failures).toEqual([]);
      });
    }
  });

  describe('move-feed-out sheet (selected row)', () => {
    for (const scheme of ['dark', 'light']) {
      it(`${scheme}: every text element is >= 4.5:1`, () => {
        resetForms();
        for (const [id, type] of [['barn', 'storage'], ['pasture', 'confinement']]) seed('locations', LocationEntity, { id, farmId: MFARM, name: id, type });
        const event = seed('events', EventEntity, { id: 'source', farmId: MFARM });
        seed('eventPaddockWindows', PaddockWindowEntity, { eventId: 'source', locationId: 'pasture', dateOpened: '2026-11-05' });
        seed('batches', BatchEntity, { id: 'hay', name: 'Hay', feedTypeId: 'hay-type', unit: 'bale', quantity: 10, remaining: 6 });
        placeInitialBalance({ operationId: MOP, batchId: 'hay', locationId: 'barn', quantity: 6 });
        seed('eventFeedEntries', FeedEntryEntity, { id: 'original', eventId: event.id, locationId: 'pasture', batchId: 'hay', sourceLocationId: 'barn', date: '2026-11-09', time: '13:00', quantity: 4 });
        openMoveFeedOutSheet(event, MOP, MFARM, { preselectBatchId: 'hay', preselectLocationId: 'pasture' });
        const panel = document.querySelector('#move-feed-out-panel');
        applyScheme(scheme);
        const { failures, checked } = textContrastFailures(panel, scheme);
        expect(checked).toBeGreaterThan(2);
        expect(failures).toEqual([]);
      });
    }
  });
});

/* ───────── Design review 4426 B1: past calendar blocks, stored-feed x linked ───────── */
describe('G4 rendered past blocks: stored-feed x linked, all four class combos', () => {
  let styleEl2;
  beforeAll(() => {
    styleEl2 = document.createElement('style');
    document.head.appendChild(styleEl2);
  });
  afterAll(() => {
    styleEl2?.remove();
    document.body.innerHTML = '';
  });
  /** The four combinations of the two modifier classes a past block can carry (past-block.js:213-215). */
  const COMBOS = [
    { name: 'neither (plain past block)', cls: 'past-block', knownBelowAa: 'white on --color-green-base (brief class E note, 3.44:1)' },
    { name: 'linked alone', cls: 'past-block past-block--linked', knownBelowAa: 'white on --tint-green-strong #97c459 in light (~2:1; Design N3)' },
    { name: 'stored-feed alone', cls: 'past-block past-block--stored-feed' },
    { name: 'stored-feed and linked', cls: 'past-block past-block--stored-feed past-block--linked' },
  ];
  function mount(cls) {
    document.body.innerHTML = '';
    const b = document.createElement('div');
    b.className = cls;
    b.style.position = 'static';
    const line = document.createElement('div');
    line.className = 'past-block__line1';
    line.textContent = 'Bale grazed block';
    b.appendChild(line);
    document.body.appendChild(b);
    return line;
  }
  for (const scheme of ['dark', 'light']) {
    for (const c of COMBOS) {
      const mustPass = !c.knownBelowAa || (c.name === 'linked alone' && scheme === 'dark');
      it(`${scheme}: ${c.name}${mustPass ? ' is >= 4.5:1' : ' is a known below-AA pair (reported, not fixed here)'}`, () => {
        styleEl2.textContent = cssForColorScheme(CSS, scheme);
        stubOs(scheme !== 'dark');
        forceTheme(scheme);
        const line = mount(c.cls);
        const fg = rgbOf(getComputedStyle(line).color).hex;
        const bg = effectiveBg(line, hex('var(--bg)', scheme === 'dark' ? DARK : LIGHT));
        const ratio = contrastRatio(fg, bg);
        if (mustPass) expect(ratio, `${scheme} ${c.cls}: ${fg} on ${bg} = ${fmt(ratio)}:1`).toBeGreaterThanOrEqual(MIN);
        else expect(ratio, `${scheme} ${c.cls}: ${fg} on ${bg} = ${fmt(ratio)}:1 (known below AA)`).toBeLessThan(MIN);
      });
    }
  }
  it('light: stored-feed and linked keeps the same text colour as stored-feed alone (#1a1a18)', () => {
    styleEl2.textContent = cssForColorScheme(CSS, 'light');
    stubOs(true);
    forceTheme('light');
    const a = rgbOf(getComputedStyle(mount('past-block past-block--stored-feed')).color).hex;
    const b = rgbOf(getComputedStyle(mount('past-block past-block--stored-feed past-block--linked')).color).hex;
    expect(a).toBe('#1a1a18');
    expect(b).toBe('#1a1a18');
  });
});

/* ───────── OI-0317 smoke: the real theme path (applyTheme('system') with the OS in dark) ───────── */
describe('G1 smoke through applyTheme: Match device with the OS in dark', () => {
  let styleEl3;
  const realMatchMedia = window.matchMedia;
  beforeAll(() => {
    styleEl3 = document.createElement('style');
    document.head.appendChild(styleEl3);
  });
  afterAll(() => {
    styleEl3?.remove();
    window.matchMedia = realMatchMedia;
    _resetThemeForTests();
    document.documentElement.removeAttribute('data-theme');
    document.body.innerHTML = '';
  });
  it('resolves data-theme to dark and a native input reads >= 4.5:1 on the dark --bg', () => {
    _resetThemeForTests();
    document.documentElement.removeAttribute('data-theme');
    stubOs(true);
    expect(applyTheme('system')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    styleEl3.textContent = cssForColorScheme(CSS, 'dark');
    document.body.innerHTML = '';
    const input = document.createElement('input');
    input.value = 'Paddock 7';
    document.body.appendChild(input);
    const fg = rgbOf(getComputedStyle(input).color).hex;
    const bg = effectiveBg(input, hex('var(--bg)', DARK));
    expect(fg).toBe(hex('var(--text)', DARK));
    expect(bg).toBe(hex('var(--bg)', DARK));
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(MIN);
    // A dark-only component override applies through the attribute the real path set.
    const pill = document.createElement('button');
    pill.className = 'cat-pill cp-idea sel';
    pill.textContent = 'Idea';
    document.body.appendChild(pill);
    expect(rgbOf(getComputedStyle(pill).backgroundColor).hex).toBe(hex('var(--surface-selected)', DARK));
  });
});
