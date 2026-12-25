/**
 * Reports CSV export: RFC 4180, UTF-8 BOM, formula guard, filenames.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { toCsv, csvFilename, downloadCsv } from '../../src/utils/csv.js';

describe('toCsv', () => {
  it('writes a BOM, CRLF rows, and quotes commas, quotes and line breaks', () => {
    const csv = toCsv(
      [
        { key: 'name', header: 'Name', type: 'text' },
        { key: 'note', header: 'Note', type: 'text' },
      ],
      [
        { name: 'North, paddock', note: 'say "hi"' },
        { name: 'line\nbreak', note: 'line\rreturn' },
      ],
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.slice(1)).toBe(
      'Name,Note\r\n'
      + '"North, paddock","say ""hi"""\r\n'
      + '"line\nbreak","line\rreturn"',
    );
  });

  it('guards formula characters on text cells and leaves negative numbers raw', () => {
    const csv = toCsv(
      [
        { key: 'name', header: 'Name', type: 'text' },
        { key: 'n', header: 'N', type: 'number' },
        { key: 'd', header: 'Date', type: 'date' },
      ],
      [
        { name: '=cmd', n: -12.5, d: '2026-03-01' },
        { name: '+plus', n: 0, d: '2026-12-24' },
        { name: '-note', n: null, d: null },
        { name: '@sum', n: undefined, d: undefined },
        { name: '  =spaced', n: Number.NaN, d: '' },
        { name: '\tcmd', n: 'nope', d: '\rstart' },
      ],
    );
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('Name,N,Date');
    expect(lines[1]).toBe("'=cmd,-12.5,2026-03-01");
    expect(lines[2]).toBe("'+plus,0,2026-12-24");
    expect(lines[3]).toBe("'-note,,");
    expect(lines[4]).toBe("'@sum,,");
    expect(lines[5]).toBe("'  =spaced,,");
    expect(lines[6]).toBe("'\tcmd,,\"'\rstart\"");
  });

  it('writes unknown as an empty cell and keeps a real zero', () => {
    const csv = toCsv(
      [{ key: 'n', header: 'Amount', type: 'number' }],
      [{ n: null }, { n: undefined }, { n: Number.NaN }, { n: 0 }, { n: '' }],
    );
    expect(csv.slice(1)).toBe('Amount\r\n\r\n\r\n\r\n0\r\n');
  });

  it('drops binary tails on numeric cells and keeps 15 significant digits', () => {
    const csv = toCsv(
      [
        { key: 'weight', header: 'Weight', type: 'number' },
        { key: 'other', header: 'Other', type: 'number' },
      ],
      [{ weight: 50596.028999999995, other: 26.455439999999996 }],
    );
    expect(csv.slice(1)).toBe('Weight,Other\r\n50596.029,26.45544');

    const cell = (n) => {
      const out = toCsv([{ key: 'n', header: 'N', type: 'number' }], [{ n }]);
      return out.slice(1).split('\r\n')[1];
    };
    expect(cell(0.30000000000000004)).toBe('0.3');
    expect(cell(4646.236649997795)).toBe('4646.2366499978');
    expect(cell(1 / 3)).toBe('0.333333333333333');
    expect(cell(3e-7)).toBe('3e-7');
    expect(cell(0.000123456789123)).toBe('0.000123456789123');
    expect(cell(0)).toBe('0');
    expect(cell(12)).toBe('12');
    expect(cell(1000)).toBe('1000');
    expect(cell(null)).toBe('');
    expect(cell(undefined)).toBe('');
    expect(cell('')).toBe('');
    expect(cell(Number.NaN)).toBe('');

    const negative = toCsv(
      [
        { key: 'name', header: 'Name', type: 'text' },
        { key: 'n', header: 'N', type: 'number' },
      ],
      [
        { name: '=cmd', n: -50596.028999999995 },
        { name: '-note', n: -0.30000000000000004 },
        { name: 'plain', n: -12.5 },
      ],
    );
    const lines = negative.slice(1).split('\r\n');
    expect(lines[1]).toBe("'=cmd,-50596.029");
    expect(lines[2]).toBe("'-note,-0.3");
    expect(lines[3]).toBe('plain,-12.5');
    expect(lines[1].split(',')[1].startsWith("'")).toBe(false);
    expect(lines[1].split(',')[1].startsWith('"')).toBe(false);
  });

  it('reads a column through an accessor', () => {
    const csv = toCsv(
      [{ header: 'Twice', type: 'number', accessor: (row) => row.n * 2 }],
      [{ n: 1.5 }],
    );
    expect(csv.slice(1)).toBe('Twice\r\n3');
  });
});

describe('csvFilename', () => {
  it('slugs the farm and the report key, and uses the range or today', () => {
    expect(csvFilename({
      farmName: 'Oak Hill!',
      reportKey: 'dmiByGroup',
      start: '2026-01-01',
      end: '2026-06-01',
    })).toBe('oak-hill-dmi-by-group-2026-01-01_2026-06-01.csv');
    expect(csvFilename({ farmName: 'North Farm', reportKey: 'mapData', today: '2026-12-24' }))
      .toBe('north-farm-map-data-2026-12-24.csv');
    expect(csvFilename({
      farmName: 'North',
      reportKey: 'hayHarvested',
      start: '2026-01-01',
      end: '2026-12-31',
    })).toBe('north-hay-harvested-2026-01-01_2026-12-31.csv');
    expect(csvFilename({ farmName: '', reportKey: 'storedFeedInventory', today: '2026-12-24' }))
      .toBe('farm-stored-feed-inventory-2026-12-24.csv');
  });

  it('keeps a farm-zone date string as the file date', () => {
    const today = '2026-12-24';
    expect(csvFilename({ farmName: 'Farm', reportKey: 'mapData', today })).toContain(today);
    const csv = toCsv([{ key: 'd', header: 'Date', type: 'date' }], [{ d: today }]);
    expect(csv.slice(1)).toBe(`Date\r\n${today}`);
  });
});

describe('downloadCsv', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('downloads a csv blob and revokes the object url', () => {
    const created = [];
    const revoked = [];
    const prevCreate = URL.createObjectURL;
    const prevRevoke = URL.revokeObjectURL;
    URL.createObjectURL = (blob) => {
      created.push(blob);
      return 'blob:report';
    };
    URL.revokeObjectURL = (url) => revoked.push(url);
    const clicks = [];
    const prevClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function click() {
      clicks.push(this.download);
    };
    downloadCsv('oak-hill-map-data-2026-12-24.csv', '\uFEFFa,b');
    HTMLAnchorElement.prototype.click = prevClick;
    URL.createObjectURL = prevCreate;
    URL.revokeObjectURL = prevRevoke;
    expect(created).toHaveLength(1);
    expect(created[0].type).toBe('text/csv;charset=utf-8');
    expect(clicks).toEqual(['oak-hill-map-data-2026-12-24.csv']);
    expect(revoked).toEqual(['blob:report']);
    expect(document.querySelector('a')).toBeNull();
  });
});
