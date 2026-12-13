/* global ReadableStream */
/**
 * @file #437 PR D Phase 2 D3a — the in-repo XLSX reader (Design ruling 8, option a). Loaded only
 * when the farmer picks an .xlsx (dynamic import, own chunk). No npm dependency: the zip central
 * directory is read here, entries inflate with the browser's DecompressionStream('deflate-raw'),
 * and the XML is read with DOMParser. Cached formula values are used; nothing is ever fetched
 * (external links and references are ignored, and any DOCTYPE is refused).
 *
 * Guards (ruling 8):
 *   - entries in the central directory: at most XLSX_GUARDS.maxEntries (a real one-sheet workbook
 *     has about 10; 500 leaves room for many sheets and styles parts);
 *   - total decompressed bytes over every part read: at most XLSX_GUARDS.maxInflatedBytes (50 MB).
 *     A 10 MB file of 2,000 x 60 cells inflates to well under 20 MB in practice; 50 MB stops a zip
 *     bomb long before it can hurt a phone. Counted while inflating (headers are not trusted);
 *   - encrypted entries, zip64 archives and methods other than stored or deflate are refused with
 *     a friendly message (upload-encrypted, upload-zip64, upload-unreadable).
 */
import { UploadParseError } from './upload-parse.js';

export const XLSX_GUARDS = Object.freeze({
  maxEntries: 500,
  maxInflatedBytes: 50 * 1024 * 1024,
  maxSheets: 50,
  /** Review N1: used columns of real data (the §4.1 sanity cap); empty styled cells never count. */
  maxColumns: 60,
});

const u16 = (v, o) => v.getUint16(o, true);
const u32 = (v, o) => v.getUint32(o, true);

/** The central directory: [{name, method, flags, compSize, size, offset}] after every guard. */
export function readCentralDirectory(bytes, guards = XLSX_GUARDS) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22 || u32(view, 0) !== 0x04034b50) throw new UploadParseError('upload-unreadable');
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (u32(view, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new UploadParseError('upload-unreadable');
  if (eocd >= 20 && u32(view, eocd - 20) === 0x07064b50) throw new UploadParseError('upload-zip64');
  const count = u16(view, eocd + 10);
  const cdSize = u32(view, eocd + 12);
  const cdOffset = u32(view, eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new UploadParseError('upload-zip64');
  if (count > guards.maxEntries) throw new UploadParseError('upload-unreadable', { entries: count });
  if (cdOffset + cdSize > eocd) throw new UploadParseError('upload-unreadable');
  const entries = [];
  let p = cdOffset;
  for (let n = 0; n < count; n += 1) {
    if (p + 46 > bytes.length || u32(view, p) !== 0x02014b50) throw new UploadParseError('upload-unreadable');
    const flags = u16(view, p + 8);
    const method = u16(view, p + 10);
    const compSize = u32(view, p + 20);
    const size = u32(view, p + 24);
    const nameLen = u16(view, p + 28);
    const extraLen = u16(view, p + 30);
    const commentLen = u16(view, p + 32);
    const offset = u32(view, p + 42);
    if (compSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) throw new UploadParseError('upload-zip64');
    if (flags & 0x1) throw new UploadParseError('upload-encrypted');
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.push({ name, method, flags, compSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/**
 * Inflates one entry, counting bytes against the shared budget (budget.left). Over budget is
 * refused as upload-too-large before the whole entry is held in memory.
 */
export async function inflateEntry(bytes, entry, budget) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.offset;
  if (at + 30 > bytes.length || u32(view, at) !== 0x04034b50) throw new UploadParseError('upload-unreadable');
  const start = at + 30 + u16(view, at + 26) + u16(view, at + 28);
  const data = bytes.subarray(start, start + entry.compSize);
  if (data.length !== entry.compSize) throw new UploadParseError('upload-unreadable');
  if (entry.method === 0) {
    budget.left -= data.length;
    if (budget.left < 0) throw new UploadParseError('upload-too-large');
    return data;
  }
  if (entry.method !== 8) throw new UploadParseError('upload-unreadable');
  const source = new ReadableStream({ start(c) { c.enqueue(data.slice()); c.close(); } });
  const reader = source.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      budget.left -= value.length;
      if (budget.left < 0) throw new UploadParseError('upload-too-large');
      parts.push(value);
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    if (err instanceof UploadParseError) throw err;
    throw new UploadParseError('upload-unreadable');
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const part of parts) { out.set(part, o); o += part.length; }
  return out;
}

/** Parses XML without ever loading anything: any DOCTYPE (entities, external DTDs) is refused. */
export function parseXml(bytes) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new UploadParseError('upload-unreadable'); }
  if (/<!DOCTYPE/i.test(text)) throw new UploadParseError('upload-unreadable');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new UploadParseError('upload-unreadable');
  return doc;
}

const byLocal = (node, name) => [...node.getElementsByTagName('*')].filter((n) => n.localName === name);
const childByLocal = (node, name) => [...node.childNodes].filter((n) => n.nodeType === 1 && n.localName === name);
const textOf = (node) => byLocal(node, 't').map((t) => t.textContent ?? '').join('');

/** A1-style column letters to a 0-based index. */
export function columnIndex(ref) {
  const letters = /^([A-Z]+)/.exec(String(ref ?? '').toUpperCase())?.[1] ?? '';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
/** A custom number format is a date when it has d, m or y outside quotes and brackets. */
export function isDateFormatCode(code) {
  const bare = String(code ?? '').replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
  return /[dy]/i.test(bare) || /m/i.test(bare.replace(/[hs]+:?m+|m+:?s+/gi, ''));
}

/** An Excel serial day to YYYY-MM-DD (1900 or 1904 system); the time of day is dropped. */
export function serialToIsoDate(serial, date1904 = false) {
  const n = Number(serial);
  if (!Number.isFinite(n)) return String(serial);
  const days = Math.floor(n) + (date1904 ? 1462 : 0);
  // 1900 system: day 60 is the fictitious 1900-02-29; serial 1 is 1900-01-01.
  const ms = Date.UTC(1899, 11, 30) + (days < 61 && !date1904 ? days + 1 : days) * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Opens a workbook: {sheets: [{name}], readSheet(index, {maxRecords}) -> records}.
 * Records are arrays of cell strings (shared strings, inline strings, cached formula values,
 * TRUE/FALSE as true/false, date-formatted numbers as YYYY-MM-DD).
 */
export async function openWorkbook(bytes, guards = XLSX_GUARDS) {
  const entries = readCentralDirectory(bytes, guards);
  const byName = new Map(entries.map((e) => [e.name.replace(/^\//, ''), e]));
  const budget = { left: guards.maxInflatedBytes };
  const read = async (name) => {
    const entry = byName.get(name);
    return entry ? parseXml(await inflateEntry(bytes, entry, budget)) : null;
  };
  const workbook = await read('xl/workbook.xml');
  if (!workbook) throw new UploadParseError('upload-unreadable');
  const rels = await read('xl/_rels/workbook.xml.rels');
  const targets = new Map(rels ? byLocal(rels, 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]) : []);
  const date1904 = byLocal(workbook, 'workbookPr').some((n) => /^(1|true)$/.test(n.getAttribute('date1904') ?? ''));
  const sheets = byLocal(workbook, 'sheet').slice(0, guards.maxSheets).map((s) => {
    const rid = s.getAttribute('r:id') ?? [...s.attributes].find((a) => a.localName === 'id')?.value;
    let target = String(targets.get(rid) ?? '');
    target = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
    return { name: s.getAttribute('name') ?? 'Sheet', path: target, hidden: (s.getAttribute('state') ?? 'visible') !== 'visible' };
  }).filter((s) => !s.hidden && byName.has(s.path));
  if (!sheets.length) throw new UploadParseError('upload-no-rows');
  let shared = null;
  let dateStyles = null;
  async function sharedStrings() {
    if (shared) return shared;
    const doc = await read('xl/sharedStrings.xml');
    shared = doc ? childByLocal(doc.documentElement, 'si').map(textOf) : [];
    return shared;
  }
  async function styles() {
    if (dateStyles) return dateStyles;
    const doc = await read('xl/styles.xml');
    dateStyles = new Set();
    if (doc) {
      const custom = new Map(byLocal(doc, 'numFmt').map((f) => [Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode')]));
      const xfs = byLocal(doc, 'cellXfs')[0];
      (xfs ? childByLocal(xfs, 'xf') : []).forEach((xf, i) => {
        const id = Number(xf.getAttribute('numFmtId') ?? 0);
        if (BUILTIN_DATE_FORMATS.has(id) || (custom.has(id) && isDateFormatCode(custom.get(id)))) dateStyles.add(i);
      });
    }
    return dateStyles;
  }
  async function readSheet(index, { maxRecords = Infinity } = {}) {
    const sheet = sheets[index];
    if (!sheet) throw new UploadParseError('upload-no-rows');
    const doc = await read(sheet.path);
    const strings = await sharedStrings();
    const dates = await styles();
    const records = [];
    for (const row of byLocal(doc, 'row')) {
      if (records.length > maxRecords) break;
      const out = [];
      let next = 0;
      for (const c of childByLocal(row, 'c')) {
        const ref = c.getAttribute('r');
        const col = ref ? columnIndex(ref) : next;
        if (col < 0 || col > 16383) throw new UploadParseError('upload-unreadable');
        next = col + 1;
        const type = c.getAttribute('t') ?? 'n';
        const v = childByLocal(c, 'v')[0]?.textContent ?? '';
        let value;
        if (type === 's') value = strings[Number(v)] ?? '';
        else if (type === 'inlineStr') value = childByLocal(c, 'is').map(textOf).join('');
        else if (type === 'b') value = v === '1' ? 'true' : v === '0' ? 'false' : v;
        else if (type === 'e') value = '';
        else if (type === 'n' && v !== '' && dates.has(Number(c.getAttribute('s') ?? -1))) value = serialToIsoDate(v, date1904);
        else value = v;
        // Review N1: an empty or formatting-only cell (out to column XFD) never widens the row, so
        // rows are only as wide as their last cell with data; data past column 60 is refused here.
        if (String(value).trim() === '') continue;
        if (col >= guards.maxColumns) throw new UploadParseError('upload-too-many-columns', { columns: col + 1, cap: guards.maxColumns });
        out[col] = value;
      }
      if (out.length) records.push(Array.from({ length: out.length }, (_, i) => out[i] ?? ''));
    }
    return records;
  }
  return { sheets: sheets.map(({ name }) => ({ name })), readSheet };
}
