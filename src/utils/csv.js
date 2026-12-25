/**
 * @file Reports CSV export (RFC 4180). UTF-8 BOM, CRLF, formula-injection guard
 * on text cells. Numeric cells stay raw, including negatives. Unknown is empty.
 */

const FORMULA_CHARS = new Set(['=', '+', '-', '@', '\t', '\r']);

function isBlank(value) {
  if (value == null) return true;
  if (typeof value === 'number' && Number.isNaN(value)) return true;
  if (typeof value === 'string' && value.trim() === '') return true;
  return false;
}

/** First character that is not a regular space, or '' when the cell is only spaces. */
function firstNonSpace(text) {
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== ' ') return text[i];
  }
  return '';
}

function quoteField(text) {
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function cellText(value, type) {
  if (isBlank(value)) return '';
  if (type === 'number') {
    const n = typeof value === 'number' ? value : Number(String(value).trim());
    if (!Number.isFinite(n)) return '';
    // 15 significant digits drops binary tails (0.30000000000000004) and keeps real precision.
    return quoteField(String(Number(n.toPrecision(15))));
  }
  let text = String(value);
  if (firstNonSpace(text) && FORMULA_CHARS.has(firstNonSpace(text))) text = `'${text}`;
  return quoteField(text);
}

function columnValue(column, row) {
  if (typeof column.accessor === 'function') return column.accessor(row);
  if (typeof column.value === 'function') return column.value(row);
  if (column.key == null) return '';
  return row?.[column.key];
}

/**
 * @param {Array<{ key?: string, header: string, type?: 'text'|'number'|'date', accessor?: Function, value?: Function }>} columns
 * @param {object[]} rows
 * @returns {string} UTF-8 BOM + RFC 4180 CSV
 */
export function toCsv(columns, rows) {
  const list = columns || [];
  const lines = [list.map((col) => cellText(col.header ?? '', 'text')).join(',')];
  for (const row of rows || []) {
    lines.push(list.map((col) => cellText(columnValue(col, row), col.type || 'text')).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

function slugPart(value, fallback) {
  const slug = String(value || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}

/**
 * `<farm>-<report>-<start>_<end>.csv`, or `<farm>-<report>-<today>.csv` when the range is open.
 */
export function csvFilename({ farmName, reportKey, start, end, today } = {}) {
  const farm = slugPart(farmName, 'farm');
  const report = slugPart(reportKey, 'report');
  if (start && end) return `${farm}-${report}-${start}_${end}.csv`;
  return `${farm}-${report}-${today}.csv`;
}

/** Download a CSV blob. The type is text/csv with a UTF-8 charset. */
export function downloadCsv(filename, csvText) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'report.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
