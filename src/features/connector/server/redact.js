/**
 * @file #437 060 §6.4 `intent_redacted`: the same note with values removed. Digits become `#`;
 * quoted strings and any string value found in the tool args become `[name]`.
 * The original intent is stored too (Cp=A); the redacted copy is what reviewers see first.
 */
const MAX = 500;

function argStrings(value, out) {
  if (typeof value === 'string') { if (value.trim().length >= 2) out.add(value.trim()); }
  else if (Array.isArray(value)) for (const v of value) argStrings(v, out);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) argStrings(v, out);
  return out;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** @param {string} intent @param {object} args the tool args (without intent) */
export function redactIntent(intent, args = {}) {
  let text = String(intent ?? '');
  // Longest first so a value that contains another is replaced whole.
  const values = [...argStrings(args, new Set())].sort((a, b) => b.length - a.length);
  for (const v of values) text = text.replace(new RegExp(escape(v), 'gi'), '[name]');
  text = text.replace(/"[^"\n]*"|“[^”\n]*”/g, '[name]');
  text = text.replace(/(^|[\s(])'([^'\n]+)'(?=$|[\s.,!?;:)])/g, '$1[name]');
  text = text.replace(/\d/g, '#');
  return text.slice(0, MAX);
}
