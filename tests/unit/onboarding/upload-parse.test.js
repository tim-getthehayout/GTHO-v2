/**
 * @file #437 PR D Phase 2 D3a — browser spreadsheet readers (Design ruling 8, 14, 15): CSV
 * delimiters, quotes, BOM, caps; the in-repo XLSX reader on hand-built zips, including
 * malformed, encrypted, zip64 and over-budget ("bomb") files. Nothing here touches the network.
 */
import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import {
  SPREADSHEET_LIMITS, UploadParseError, spreadsheetKind, fileLabel, detectDelimiter, parseCsvText,
  parseCsvBytes, buildRowsJson, readSpreadsheetFile, headerNames, tableFromRecords,
} from '../../../src/features/onboarding/client/upload-parse.js';
import { openWorkbook, readCentralDirectory, serialToIsoDate, columnIndex, XLSX_GUARDS } from '../../../src/features/onboarding/client/upload-xlsx.js';

const enc = (s) => new TextEncoder().encode(s);
const code = async (p) => { try { await p; } catch (e) { return e instanceof UploadParseError ? e.code : 'other:' + e.message; } return 'none'; };
const codeSync = (f) => { try { f(); } catch (e) { return e instanceof UploadParseError ? e.code : 'other:' + e.message; } return 'none'; };

/** A minimal zip writer: {name, data, store?, flags?} entries. CRC is not checked by the reader. */
function zip(files, { zip64 = false } = {}) {
  const locals = []; const centrals = []; let offset = 0;
  for (const f of files) {
    const raw = typeof f.data === 'string' ? enc(f.data) : f.data;
    const body = f.store ? raw : new Uint8Array(deflateRawSync(raw));
    const name = enc(f.name);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(6, f.flags ?? 0, true); lh.setUint16(8, f.store ? 0 : 8, true);
    lh.setUint32(18, body.length, true); lh.setUint32(22, raw.length, true); lh.setUint16(26, name.length, true);
    locals.push(new Uint8Array(lh.buffer), name, body);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(8, f.flags ?? 0, true); ch.setUint16(10, f.store ? 0 : 8, true);
    ch.setUint32(20, body.length, true); ch.setUint32(24, f.fakeSize ?? raw.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, zip64 ? 0xffffffff : offset, true);
    centrals.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const cdSize = centrals.reduce((n, b) => n + b.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true); eocd.setUint16(8, files.length, true); eocd.setUint16(10, files.length, true);
  eocd.setUint32(12, cdSize, true); eocd.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, new Uint8Array(eocd.buffer)];
  const out = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
  let at = 0; for (const b of parts) { out.set(b, at); at += b.length; }
  return out;
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
function workbook(sheets, { shared = [], extra = [] } = {}) {
  const wb = '<workbook ' + NS + '><sheets>' + sheets.map((s, i) => '<sheet name="' + s.name + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"' + (s.hidden ? ' state="hidden"' : '') + '/>').join('') + '</sheets></workbook>';
  const rels = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '</Relationships>';
  const sst = '<sst ' + NS + '>' + shared.map((s) => '<si><t>' + s + '</t></si>').join('') + '</sst>';
  const styles = '<styleSheet ' + NS + '><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>';
  return zip([
    { name: 'xl/workbook.xml', data: wb }, { name: 'xl/_rels/workbook.xml.rels', data: rels },
    { name: 'xl/sharedStrings.xml', data: sst }, { name: 'xl/styles.xml', data: styles },
    ...sheets.map((s, i) => ({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: '<worksheet ' + NS + '><sheetData>' + s.rows + '</sheetData></worksheet>' })),
    ...extra,
  ]);
}
const fileOf = (name, bytes) => ({ name, size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) });

describe('CSV', () => {
  it('detects comma, semicolon and tab delimiters', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
  });
  it('reads quotes, doubled quotes, embedded newlines and a BOM', () => {
    const bytes = enc('\ufeffName,Notes\n"Smith, J","said ""hi""\nthen left"\nB,\n');
    const t = parseCsvBytes(bytes);
    expect(t.header).toEqual(['Name', 'Notes']);
    expect(t.rows).toEqual([['Smith, J', 'said "hi"\nthen left'], ['B', '']]);
  });
  it('drops blank lines, pads short rows and names blank headers', () => {
    const t = parseCsvBytes(enc('Tag,,Weight\n\n1,a\n,,\n2,b,300\n'));
    expect(t.header).toEqual(['Tag', 'Column 2', 'Weight']);
    expect(t.rows).toEqual([['1', 'a', ''], ['2', 'b', '300']]);
  });
  it('refuses an unterminated quote and non-UTF-8 bytes as unreadable', () => {
    expect(codeSync(() => parseCsvText('a,"b\n1,2'))).toBe('upload-unreadable');
    expect(codeSync(() => parseCsvBytes(new Uint8Array([0x61, 0x2c, 0xff, 0xfe, 0x0a, 0x31, 0x2c, 0x32])))).toBe('upload-unreadable');
  });
  it('takes 2,000 rows and refuses 2,001', () => {
    const csv = (n) => enc('Tag\n' + Array.from({ length: n }, (_, i) => String(i + 1)).join('\n'));
    expect(parseCsvBytes(csv(2000)).rows).toHaveLength(2000);
    expect(codeSync(() => parseCsvBytes(csv(2001)))).toBe('upload-too-many-rows');
  });
  it('refuses more than 60 used columns and a header-only file', () => {
    const wide = Array.from({ length: 61 }, (_, i) => 'c' + i).join(',');
    expect(codeSync(() => parseCsvBytes(enc(wide + '\n' + wide)))).toBe('upload-too-many-columns');
    expect(codeSync(() => parseCsvBytes(enc('Tag,Name\n')))).toBe('upload-no-rows');
  });
});

describe('rows.json and file checks', () => {
  it('builds the v1 rows.json and refuses over 4 MB', () => {
    const r = buildRowsJson({ header: ['A'], rows: [['1']] });
    expect(JSON.parse(r.text)).toEqual({ v: 1, sheet: null, header: ['A'], rows: [['1']], row_count: 1, col_count: 1 });
    const big = Array.from({ length: 2000 }, () => ['x'.repeat(2100)]);
    expect(codeSync(() => buildRowsJson({ header: ['A'], rows: big }))).toBe('upload-too-large');
  });
  it('knows csv and xlsx only, and labels by the file name', async () => {
    expect(spreadsheetKind('Herd.XLSX')).toBe('xlsx');
    expect(spreadsheetKind('a.csv')).toBe('csv');
    expect(spreadsheetKind('a.xls')).toBe(null);
    expect(fileLabel('Herd 2026.xlsx')).toContain('Herd 2026');
    expect(await code(readSpreadsheetFile(fileOf('a.numbers', enc('x'))))).toBe('upload-type');
    expect(await code(readSpreadsheetFile({ name: 'a.csv', size: SPREADSHEET_LIMITS.readBytes + 1, arrayBuffer: async () => new ArrayBuffer(0) }))).toBe('upload-too-large');
  });
});

describe('XLSX', () => {
  it('reads shared strings, inline strings, numbers, booleans and date-styled cells', async () => {
    const bytes = workbook([{ name: 'Herd', rows:
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Born</t></is></c><c r="D1" t="s"><v>2</v></c></row>' +
      '<row r="2"><c r="A2"><v>101</v></c><c r="B2" t="b"><v>1</v></c><c r="C2" s="1"><v>45658</v></c><c r="E2" t="e"><v>#N/A</v></c></row>' }],
    { shared: ['Tag', 'Bred', 'Weight'] });
    const out = await readSpreadsheetFile(fileOf('Herd.xlsx', bytes));
    expect(out.sheet).toBe('Herd');
    expect(out.header).toEqual(['Tag', 'Bred', 'Born', 'Weight']);
    expect(out.rows).toEqual([['101', 'true', '2025-01-01', '']]);
  });
  it('asks which sheet when there are several, skips hidden sheets, and reads the one chosen', async () => {
    const row = (v) => '<row r="1"><c r="A1" t="inlineStr"><is><t>H</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>' + v + '</t></is></c></row>';
    const bytes = workbook([{ name: 'One', rows: row('a') }, { name: 'Secret', hidden: true, rows: row('s') }, { name: 'Two', rows: row('b') }]);
    const first = await readSpreadsheetFile(fileOf('w.xlsx', bytes));
    expect(first).toMatchObject({ needsSheet: true, sheets: ['One', 'Two'] });
    const two = await readSpreadsheetFile(fileOf('w.xlsx', bytes), { sheet: 'Two' });
    expect(two.rows).toEqual([['b']]);
  });
  it('converts serials in both date systems', () => {
    expect(serialToIsoDate(1)).toBe('1900-01-01');
    expect(serialToIsoDate(61)).toBe('1900-03-01');
    expect(serialToIsoDate(45658)).toBe('2025-01-01');
    expect(serialToIsoDate(0, true)).toBe('1904-01-01');
    expect(columnIndex('AA10')).toBe(26);
  });
  it('refuses malformed, encrypted and zip64 files with friendly codes', async () => {
    expect(await code(openWorkbook(enc('not a zip at all')))).toBe('upload-unreadable');
    expect(await code(openWorkbook(zip([{ name: 'xl/workbook.xml', data: '<workbook', store: true }])))).toBe('upload-unreadable');
    expect(await code(openWorkbook(zip([{ name: 'xl/workbook.xml', data: '<x/>', flags: 1 }])))).toBe('upload-encrypted');
    expect(await code(openWorkbook(zip([{ name: 'xl/workbook.xml', data: '<x/>' }], { zip64: true })))).toBe('upload-zip64');
  });
  it('refuses a DOCTYPE (no entities, no external references)', async () => {
    const evil = zip([{ name: 'xl/workbook.xml', data: '<!DOCTYPE x [<!ENTITY a SYSTEM "http://example.invalid/">]><workbook>&a;</workbook>' }]);
    expect(await code(openWorkbook(evil))).toBe('upload-unreadable');
  });
  it('stops a decompression bomb at the inflate budget, even when the header lies about size', async () => {
    const bomb = new Uint8Array(XLSX_GUARDS.maxInflatedBytes + 1024).fill(0x20);
    const bytes = zip([{ name: 'xl/workbook.xml', data: bomb, fakeSize: 100 }]);
    expect(bytes.length).toBeLessThan(200_000);
    expect(await code(openWorkbook(bytes))).toBe('upload-too-large');
  });
  it('refuses more zip entries than the cap', () => {
    const many = Array.from({ length: XLSX_GUARDS.maxEntries + 1 }, (_, i) => ({ name: 'f' + i, data: '', store: true }));
    expect(codeSync(() => readCentralDirectory(zip(many)))).toBe('upload-unreadable');
  });
});

describe('review 4463 N1-N3', () => {
  it('N1: empty styled cells out to column XFD never widen the rows', { timeout: 30000 }, async () => {
    let rows = '<row r="1"><c r="A1" t="inlineStr"><is><t>Tag</t></is></c><c r="B1" t="inlineStr"><is><t>Name</t></is></c><c r="XFD1" s="1"/></row>';
    for (let r = 2; r <= 201; r += 1) rows += '<row r="' + r + '"><c r="A' + r + '"><v>' + r + '</v></c><c r="C' + r + '" s="1"/><c r="XFD' + r + '" s="1"><v></v></c></row>';
    for (let r = 202; r <= 400; r += 1) rows += '<row r="' + r + '"><c r="XFD' + r + '" s="1"/></row>';
    const bytes = workbook([{ name: 'S', rows }]);
    const records = await (await openWorkbook(bytes)).readSheet(0);
    expect(Math.max(...records.map((r) => r.length))).toBe(2);
    expect(records).toHaveLength(201);
    const out = await readSpreadsheetFile(fileOf('wide.xlsx', bytes));
    expect(out.header).toEqual(['Tag', 'Name']);
    expect(out.rows).toHaveLength(200);
    expect(out.rows.every((r) => r.length === 2)).toBe(true);
  });
  it('N1: a cell with data past column 60 is refused as too many columns', async () => {
    const rows = '<row r="1"><c r="A1" t="inlineStr"><is><t>Tag</t></is></c><c r="BI1" t="inlineStr"><is><t>Far</t></is></c></row><row r="2"><c r="A2"><v>1</v></c></row>';
    const err = await readSpreadsheetFile(fileOf('far.xlsx', workbook([{ name: 'S', rows }]))).catch((e) => e);
    expect(err.code).toBe('upload-too-many-columns');
  });
  it('N2/N3: column names are cut to 120 characters and repeats become "Name (2)"', () => {
    expect(headerNames(['Name', 'Name', '', 'Name'])).toEqual(['Name', 'Name (2)', 'Column 3', 'Name (3)']);
    const long = 'L'.repeat(300);
    const [a, b] = headerNames([long, long]);
    expect(a).toBe('L'.repeat(120));
    expect(b.length).toBe(120);
    expect(b.endsWith(' (2)')).toBe(true);
    expect(tableFromRecords([['Tag', 'Tag'], ['1', '2']]).header).toEqual(['Tag', 'Tag (2)']);
  });
});
