/**
 * @file Shared theme-contrast helpers (moved out of theme-contrast.test.js for OI-0315).
 * Parses the REAL src/styles/main.css, resolves var() / color-mix() against the light
 * and dark :root token blocks, and computes WCAG contrast.
 *
 * OI-0317 mapping: dark mode is `:root[data-theme="dark"]` (tokens) and
 * `:root[data-theme="dark"] <selector>` (component overrides) instead of
 * `@media (prefers-color-scheme: dark)`. parseRules strips that prefix and marks the
 * rule darkOnly, exactly as it marked rules nested in the old media block, so
 * findRule / surfaceStyles / the G2 sweep see the same selectors and flags as before.
 * cssForColorScheme now keeps the dark rules in place (jsdom matches attribute
 * selectors), so a rendered check must also put data-theme on <html> (forceTheme).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const CSS = readFileSync(resolve(process.cwd(), 'src/styles/main.css'), 'utf8');

export const DARK_PREFIX = ':root[data-theme="dark"]';
export const LIGHT_PREFIX = ':root[data-theme="light"]';

/** `:root[data-theme="dark"] .x` -> { theme: 'dark', sel: '.x' }; the bare prefix maps to `:root`. */
function themedSelector(sel) {
  for (const [prefix, theme] of [[DARK_PREFIX, 'dark'], [LIGHT_PREFIX, 'light']]) {
    if (sel.startsWith(prefix)) return { theme, sel: sel.slice(prefix.length).trim() || ':root' };
  }
  return { theme: null, sel };
}

export function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Walk balanced braces; return outer-level `selector { decls }` rules. */
export function parseRules(css) {
  const rules = [];
  let i = 0;
  const n = css.length;
  while (i < n) {
    while (i < n && /\s/.test(css[i])) i++;
    if (i >= n) break;
    if (css.startsWith('@', i)) {
      // skip @rule (media/keyframes); dark mode is no longer a media block (OI-0317)
      while (i < n && css[i] !== '{') i++;
      if (i >= n) break;
      let depth = 0;
      for (; i < n; i++) {
        if (css[i] === '{') depth++;
        else if (css[i] === '}') {
          depth--;
          if (depth === 0) { i++; break; }
        }
      }
      continue;
    }
    const selStart = i;
    while (i < n && css[i] !== '{') i++;
    if (i >= n) break;
    const sel = css.slice(selStart, i).trim();
    let depth = 0, bodyStart = i + 1;
    for (; i < n; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') {
        depth--;
        if (depth === 0) { i++; break; }
      }
    }
    if (!sel || sel.startsWith('@')) continue;
    const body = css.slice(bodyStart, i - 1);
    // only flat decls (no nested rules)
    if (body.includes('{')) continue;
    const decls = {};
    for (const part of body.split(';')) {
      const idx = part.indexOf(':');
      if (idx < 0) continue;
      const prop = part.slice(0, idx).trim().toLowerCase();
      const val = part.slice(idx + 1).trim();
      if (prop) decls[prop] = val;
    }
    const themed = sel.split(',').map(s => themedSelector(s.trim())).filter(x => x.sel);
    const theme = themed.length && themed.every(x => x.theme === themed[0].theme) ? themed[0].theme : null;
    const selectors = theme ? themed.map(x => x.sel) : sel.split(',').map(s => s.trim()).filter(Boolean);
    rules.push({ selectors, decls, rawSel: sel, darkOnly: theme === 'dark', lightOnly: theme === 'light' });
  }
  return rules;
}

export function parseRootTokens(block) {
  const tokens = {};
  const root = block.match(/:root\s*\{([^{}]*)\}/);
  if (!root) return tokens;
  for (const part of root[1].split(';')) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    const prop = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (prop.startsWith('--')) tokens[prop] = val;
  }
  return tokens;
}

/** The plain `:root { … }` light token block (the first bare :root; themed :root[...] blocks never match). */
export function lightAndDarkTokens(css) {
  const light = parseRootTokens(stripComments(css));
  const dark = { ...light, ...darkRootOverrides(css) };
  return { light, dark };
}

/** Tokens declared in the `:root[data-theme="dark"]` block only (no light fallthrough). */
export function darkRootOverrides(css) {
  const m = stripComments(css).match(/:root\[data-theme="dark"\]\s*\{([^{}]*)\}/);
  return m ? parseRootTokens(`:root {${m[1]}}`) : {};
}

export function hexToRgb(hex) {
  const n = hex.replace('#', '');
  return [0, 1, 2].map((i) => parseInt(n.slice(i * 2, i * 2 + 2), 16));
}
export function rgbToHex(rgb) {
  const h = (n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
  return `#${h(rgb[0])}${h(rgb[1])}${h(rgb[2])}`;
}

export function parseHex(color) {
  if (!color) return null;
  const c = color.trim().toLowerCase();
  if (/^#([0-9a-f]{6})$/.test(c)) return c;
  if (/^#([0-9a-f]{3})$/.test(c)) {
    const h = c.slice(1);
    return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`;
  }
  const rgb = c.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  if (rgb) return rgbToHex([+rgb[1], +rgb[2], +rgb[3]]);
  return null;
}

export function mixSrgb(aHex, percent, bHex) {
  const a = hexToRgb(aHex);
  const b = hexToRgb(bHex);
  const p = percent / 100;
  return rgbToHex(a.map((v, i) => v * p + b[i] * (1 - p)));
}

/** Resolve var() and color-mix(in srgb, …) against a token map. */
export function resolveValue(value, tokens, depth = 0) {
  if (!value || depth > 16) return value;
  let out = value.trim();
  const varRe = /var\(\s*(--[\w-]+)\s*(?:,\s*((?:[^()]+|\([^()]*\))*))?\)/i;
  let guard = 0;
  while (varRe.test(out) && guard++ < 30) {
    out = out.replace(varRe, (_, name, fallback) => {
      if (tokens[name] != null) return tokens[name];
      if (fallback != null) return fallback.trim();
      return _;
    });
  }
  // color-mix(in srgb, COLOR p%, COLOR)
  const mixRe = /color-mix\(\s*in\s+srgb\s*,\s*([^,]+?)\s+(\d+(?:\.\d+)?)%\s*,\s*([^)]+?)\s*\)/i;
  guard = 0;
  while (mixRe.test(out) && guard++ < 10) {
    out = out.replace(mixRe, (_, c1, pct, c2) => {
      const a = parseHex(resolveValue(c1.trim(), tokens, depth + 1));
      const b = parseHex(resolveValue(c2.trim(), tokens, depth + 1));
      if (!a || !b) return _;
      return mixSrgb(a, Number(pct), b);
    });
  }
  return out.trim();
}

export function relativeLuminance(hex) {
  const rgb = hexToRgb(hex).map((c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
export function contrastRatio(fg, bg) {
  const L1 = relativeLuminance(fg);
  const L2 = relativeLuminance(bg);
  return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
}

export function findRule(rules, needle, { darkOnly = null } = {}) {
  let found = null;
  for (const rule of rules) {
    if (darkOnly === true && !rule.darkOnly) continue;
    if (darkOnly === false && rule.darkOnly) continue;
    // Prefer light/default when darkOnly is unspecified; dark overrides asked explicitly.
    if (darkOnly == null && rule.darkOnly) continue;
    if (darkOnly === true && rule.lightOnly) continue;
    if (rule.selectors.includes(needle)) found = rule;
  }
  return found;
}
export function declared(rule, prop) {
  return rule?.decls?.[prop] ?? null;
}

export function surfaceStyles(rules, selector, { tag = 'input', pageBg = 'var(--bg)', darkOnly = null } = {}) {
  const rule = findRule(rules, selector, { darkOnly });
  // Prefer light/default rule; for dark-only overrides merge over base
  const baseRule = darkOnly ? findRule(rules, selector, { darkOnly: false }) : null;
  const tagRule = findRule(rules, tag, { darkOnly: false });
  const color = declared(rule, 'color') || declared(baseRule, 'color') || declared(tagRule, 'color') || 'var(--text)';
  const background = declared(rule, 'background')
    || declared(rule, 'background-color')
    || declared(baseRule, 'background')
    || declared(baseRule, 'background-color')
    || declared(tagRule, 'background')
    || pageBg;
  return { color, background, rule, baseRule };
}

export const PLAIN = stripComments(CSS);
export const { light: LIGHT, dark: DARK } = lightAndDarkTokens(CSS);
export const RULES = parseRules(PLAIN);

/** Put the resolved theme on <html>, the way index.html's head script and src/utils/theme.js do.
 * jsdom matches `:root[data-theme="dark"] …` selectors natively, so this is what turns the dark
 * component overrides on or off in a rendered check. */
export function forceTheme(scheme, doc = globalThis.document) {
  doc.documentElement.setAttribute('data-theme', scheme === 'dark' ? 'dark' : 'light');
}

export function flattenCssVars(css, tokens) {
  return css.replace(/:\s*([^;{}]+)/g, (full, val) => {
    if (!/var\(|color-mix\(/i.test(val)) return full;
    const resolved = resolveValue(val.trim(), tokens);
    const hex = parseHex(resolved);
    return `: ${hex || resolved}`;
  });
}

/** jsdom's getComputedStyle does not resolve var() (TODO in CSSStyleDeclaration-impl), so every
 * var()/color-mix is flattened to a literal with the scheme's tokens. The `:root[data-theme="dark"]`
 * rules stay in the sheet and apply only while <html data-theme="dark"> (call forceTheme). */
export function cssForColorScheme(css, scheme) {
  const tokens = scheme === 'dark' ? DARK : LIGHT;
  return flattenCssVars(stripComments(css), tokens);
}


