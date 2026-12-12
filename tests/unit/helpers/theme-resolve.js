/**
 * @file Shared theme-contrast helpers (moved out of theme-contrast.test.js for OI-0315).
 * Parses the REAL src/styles/main.css, resolves var() / color-mix() against the light
 * and dark :root token blocks, and computes WCAG contrast. Behaviour is unchanged.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const CSS = readFileSync(resolve(process.cwd(), 'src/styles/main.css'), 'utf8');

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
      // skip @rule (media/keyframes) but extract nested style rules for dark media
      const atStart = i;
      while (i < n && css[i] !== '{') i++;
      if (i >= n) break;
      const atHeader = css.slice(atStart, i).trim();
      let depth = 0, bodyStart = i + 1;
      for (; i < n; i++) {
        if (css[i] === '{') depth++;
        else if (css[i] === '}') {
          depth--;
          if (depth === 0) { i++; break; }
        }
      }
      const body = css.slice(bodyStart, i - 1);
      if (/prefers-color-scheme\s*:\s*dark/.test(atHeader)) {
        for (const nested of parseRules(body)) {
          nested.darkOnly = true;
          rules.push(nested);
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
    rules.push({ selectors: sel.split(',').map(s => s.trim()).filter(Boolean), decls, rawSel: sel, darkOnly: false });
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

export function lightAndDarkTokens(css) {
  const plain = stripComments(css);
  const darkMedia = plain.match(/@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{/);
  let lightBlock = plain;
  let darkBody = '';
  if (darkMedia) {
    const start = darkMedia.index;
    let i = start + darkMedia[0].length - 1;
    let depth = 0;
    for (; i < plain.length; i++) {
      if (plain[i] === '{') depth++;
      else if (plain[i] === '}') {
        depth--;
        if (depth === 0) { darkBody = plain.slice(start + darkMedia[0].length, i); break; }
      }
    }
    lightBlock = plain.slice(0, start) + plain.slice(i + 1);
  }
  const light = parseRootTokens(lightBlock);
  // Dark :root overrides live inside the media body
  const darkRoot = parseRootTokens(darkBody.includes(':root') ? darkBody : '');
  // Also handle bare custom props if nested under :root in media
  const dark = { ...light, ...darkRoot };
  return { light, dark };
}

/** Tokens declared in the dark :root block only (no light fallthrough). */
export function darkRootOverrides(css) {
  const plain = stripComments(css);
  const m = plain.match(/@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{/);
  if (!m) return {};
  let i = m.index + m[0].length - 1, depth = 0, body = '';
  for (; i < plain.length; i++) {
    if (plain[i] === '{') depth++;
    else if (plain[i] === '}') { depth--; if (depth === 0) { body = plain.slice(m.index + m[0].length, i); break; } }
  }
  return parseRootTokens(body);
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

/** jsdom 29's evaluateMediaList only matches plain media types (`all`/`screen`);
 * `@media (prefers-color-scheme: dark)` never matches, and getComputedStyle
 * does not resolve var() (TODO in CSSStyleDeclaration-impl). Equivalent of a
 * matching prefers-color-scheme: unwrap the *entire* dark media block into the
 * cascade (tokens + all nested rules, not one extracted selector) and flatten
 * var()/color-mix to literals so computed colors are real rgb values. */
export function unwrapDarkMedia(css, { applyDark }) {
  const parts = [];
  let i = 0;
  const headerRe = /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{/;
  while (i < css.length) {
    const rest = css.slice(i);
    const found = rest.search(headerRe);
    if (found < 0) {
      parts.push(css.slice(i));
      break;
    }
    const start = i + found;
    parts.push(css.slice(i, start));
    const header = rest.slice(found).match(headerRe)[0];
    let j = start + header.length - 1;
    let depth = 0;
    for (; j < css.length; j++) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') {
        depth--;
        if (depth === 0) { j++; break; }
      }
    }
    const body = css.slice(start + header.length, j - 1);
    if (applyDark) parts.push(body);
    i = j;
  }
  return parts.join('');
}

export function flattenCssVars(css, tokens) {
  return css.replace(/:\s*([^;{}]+)/g, (full, val) => {
    if (!/var\(|color-mix\(/i.test(val)) return full;
    const resolved = resolveValue(val.trim(), tokens);
    const hex = parseHex(resolved);
    return `: ${hex || resolved}`;
  });
}

export function cssForColorScheme(css, scheme) {
  const tokens = scheme === 'dark' ? DARK : LIGHT;
  return flattenCssVars(unwrapDarkMedia(stripComments(css), { applyDark: scheme === 'dark' }), tokens);
}


