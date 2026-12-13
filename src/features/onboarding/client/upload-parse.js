/**
 * @file #437 PR D Phase 2 D3a — spreadsheet intake in the browser (brief §4.1, §4.2; Design rulings
 * 8 and 14). CSV is parsed here with no dependency; XLSX goes through the lazily loaded
 * upload-xlsx.js chunk. Only the parsed rows ever leave the device, as one rows.json object
 * (header, cell strings, sheet name, row count); the original file is never uploaded.
 */

/** Browser-side caps (the server re-checks every one, T30). */
export const SPREADSHEET_LIMITS = Object.freeze({
  /** §4.1: the file read in the browser. */
  readBytes: 10 * 1024 * 1024,
  /** §9 item 7: data rows per file (the secret may set it lower; never higher). */
  rows: 2000,
  /** §4.1 Design sanity cap. */
  columns: 60,
  /** Ruling 14: the serialized rows.json, checked here and again in upload_done. */
  rowsJsonBytes: 4 * 1024 * 1024,
  /** Ruling 14: longer cells are kept but their row is left out ("cell too long (column X)"). */
  cellChars: 500,
});

/** The kinds a farmer may pick in D3a (§4.12: Choose file with CSV and XLSX only). */
export const SPREADSHEET_ACCEPT = '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A refusal with one of the §4.13 codes; the app shows it in words (onboarding.guided.upload.*). */
export class UploadParseError extends Error {
  constructor(code, detail = {}) { super(code); this.code = code; this.detail = detail; }
}

/** 'csv' | 'xlsx' | null from the file name (types like .xls, .ods, .numbers are refused). */
export function spreadsheetKind(name) {
  const n = String(name ?? '').toLowerCase().trim();
  if (n.endsWith('.csv')) return 'csv';
  if (n.endsWith('.xlsx')) return 'xlsx';
  return null;
}

/** The farmer's file name as the label: trimmed, control characters dropped, 1–120 characters. */
export function fileLabel(name) {
  const clean = [...String(name ?? '')].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('').trim();
  return (clean || 'Spreadsheet').slice(0, 120);
}

const DELIMITERS = [',', ';', '\t'];

/** The delimiter of the first record (comma, semicolon or tab), counting outside quotes. */
export function detectDelimiter(text) {
  const counts = new Map(DELIMITERS.map((d) => [d, 0]));
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, counts.get(ch) + 1);
  }
  let best = ',';
  for (const d of DELIMITERS) if (counts.get(d) > counts.get(best)) best = d;
  return best;
}

/** RFC 4180 records (quotes, doubled quotes, CR/LF inside quotes). Stops past maxRecords. */
export function parseCsvText(text, { delimiter = detectDelimiter(text), maxRecords = Infinity } = {}) {
  const records = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  const pushCell = () => { row.push(cell); cell = ''; };
  const pushRow = () => { pushCell(); records.push(row); row = []; };
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 2; continue; }
        quoted = false; i += 1; continue;
      }
      cell += ch; i += 1; continue;
    }
    if (ch === '"' && cell === '') { quoted = true; i += 1; continue; }
    if (ch === delimiter) { pushCell(); i += 1; continue; }
    if (ch === '\r' || ch === '\n') {
      pushRow();
      if (records.length > maxRecords) return { records, delimiter, truncated: true };
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    cell += ch; i += 1;
  }
  if (quoted) throw new UploadParseError('upload-unreadable');
  if (cell !== '' || row.length) pushRow();
  return { records, delimiter, truncated: false };
}

const blankRecord = (r) => r.every((c) => String(c ?? '').trim() === '');

/** Review N3: a column name the model sees is at most 120 characters. */
export const HEADER_CHARS = 120;

/**
 * Header names: blanks become "Column N", names are cut to 120 characters, and a repeated name
 * becomes "Name (2)", "Name (3)" (review N2), so the upload is never refused after it is sent.
 */
export function headerNames(cells) {
  const seen = new Set();
  return cells.map((h, c) => {
    const base = (h || ('Column ' + (c + 1))).slice(0, HEADER_CHARS);
    let name = base;
    for (let n = 2; seen.has(name); n += 1) name = base.slice(0, HEADER_CHARS - String(n).length - 3) + ' (' + n + ')';
    seen.add(name);
    return name;
  });
}

/**
 * Header plus data rows from records: blank records dropped, cells trimmed, every row padded to
 * the used width (trailing all-blank columns dropped). Applies the row and column caps.
 */
export function tableFromRecords(records, { maxRows = SPREADSHEET_LIMITS.rows, maxColumns = SPREADSHEET_LIMITS.columns } = {}) {
  const kept = records.map((r) => r.map((c) => String(c ?? '').trim())).filter((r) => !blankRecord(r));
  if (kept.length < 2) throw new UploadParseError('upload-no-rows');
  let used = 0;
  for (const r of kept) for (let c = 0; c < r.length; c += 1) if (r[c] !== '' && c + 1 > used) used = c + 1;
  if (used > maxColumns) throw new UploadParseError('upload-too-many-columns', { columns: used, cap: maxColumns });
  const pad = (r) => Array.from({ length: used }, (_, c) => r[c] ?? '');
  const [head, ...rows] = kept;
  if (rows.length > maxRows) throw new UploadParseError('upload-too-many-rows', { rows: rows.length, cap: maxRows });
  return { header: headerNames(pad(head)), rows: rows.map(pad) };
}

/** A CSV file's bytes to {sheet, header, rows}. UTF-8 only (a BOM is dropped). */
export function parseCsvBytes(bytes, opts = {}) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new UploadParseError('upload-unreadable'); }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const maxRows = opts.maxRows ?? SPREADSHEET_LIMITS.rows;
  const { records } = parseCsvText(text, { maxRecords: maxRows + 50 });
  return { sheet: null, ...tableFromRecords(records, { ...opts, maxRows }) };
}

/**
 * The rows.json object the browser uploads (§4.2) and its UTF-8 size. Over 4 MB is refused
 * (upload-too-large), here and again in upload_done (ruling 14).
 */
export function buildRowsJson({ sheet = null, header, rows }, { maxBytes = SPREADSHEET_LIMITS.rowsJsonBytes } = {}) {
  const body = { v: 1, sheet: sheet ?? null, header, rows, row_count: rows.length, col_count: header.length };
  const text = JSON.stringify(body);
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > maxBytes) throw new UploadParseError('upload-too-large', { bytes, cap: maxBytes });
  return { text, bytes, rowCount: rows.length, colCount: header.length };
}

/**
 * Reads one chosen File. XLSX loads its reader on demand (own chunk). Returns
 * {kind, label, sheets, sheet, header, rows}; with several sheets and no sheet chosen it returns
 * {needsSheet: true, sheets} so the app can ask the farmer which one (ruling 8).
 */
export async function readSpreadsheetFile(file, { sheet = null, maxRows = SPREADSHEET_LIMITS.rows, loadXlsx = () => import('./upload-xlsx.js') } = {}) {
  const kind = spreadsheetKind(file?.name);
  if (!kind) throw new UploadParseError('upload-type');
  if (!(file.size > 0)) throw new UploadParseError('upload-no-rows');
  if (file.size > SPREADSHEET_LIMITS.readBytes) throw new UploadParseError('upload-too-large', { bytes: file.size, cap: SPREADSHEET_LIMITS.readBytes });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const label = fileLabel(file.name);
  if (kind === 'csv') return { kind, label, sheets: null, ...parseCsvBytes(bytes, { maxRows }) };
  const { openWorkbook } = await loadXlsx();
  const book = await openWorkbook(bytes);
  if (book.sheets.length > 1 && sheet === null) return { kind, label, needsSheet: true, sheets: book.sheets.map((s) => s.name) };
  const index = sheet === null ? 0 : book.sheets.findIndex((s) => s.name === sheet);
  if (index < 0) throw new UploadParseError('upload-no-rows');
  const records = await book.readSheet(index, { maxRecords: maxRows + 50 });
  return { kind, label, sheets: book.sheets.map((s) => s.name), sheet: book.sheets[index].name, ...tableFromRecords(records, { maxRows }) };
}
