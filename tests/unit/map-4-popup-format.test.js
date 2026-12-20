/** @file MAP-4 popup format (P1–P13). E-2 is a hand-built row, not a live read. */
import { describe, it, expect, beforeAll } from 'vitest';
import '../../src/calcs/register-all.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { importedPopupLines, importedStyle } from '../../src/features/map/imported-layer.js';
import { NO_DATA_FILL } from '../../src/calcs/map-heat.js';
import { importedBreakdownLines, importedNpkGroupText } from '../../src/features/map/imported-format.js';
import { computeImportedFertilityMap } from '../../src/calcs/imported-fertility.js';
import {
  loc, event, pw, gw, ctxOf, bales,
} from '../fixtures/bale-grazed-533.js';

beforeAll(() => setLocale('en', enLocale));

const ACRES = 1.46;
const HA = ACRES / 2.47105;

/** kg chosen so imperial per-acre text is the E-2 check (one decimal). */
const E2 = {
  eligible: true,
  unknown: false,
  partial: true,
  hasArea: true,
  areaHectares: HA,
  importedNKg: 38.0791,
  importedPKg: 8.1456,
  importedKKg: 26.4236,
  residualNKg: 1.5894,
  residualPKg: 0.2649,
  residualKKg: 1.4569,
  residualDash: false,
  totalNKg: 39.6685,
  totalPKg: 8.4105,
  totalKKg: 27.8805,
  storedPctOfDmi: 53,
  baleDays: 0,
  feedCheckNeeded: false,
};

const LINE = /^(\S.*)- N [+\u2212]?[\d.,]+ · P [+\u2212]?[\d.,]+ · K [+\u2212]?[\d.,]+ lb\/ac/;

describe('P1–P4 E-2 popup', () => {
  const lines = () => importedPopupLines(E2, 'imperial');

  it('P1 order and labels, one decimal, unit once, no leftover line', () => {
    const text = lines().map(l => l.text);
    expect(text[0]).toBe('Net Nutrient Flow:');
    expect(text[1]).toMatch(/^Livestock- N [\d.,]+ · P [\d.,]+ · K [\d.,]+ lb\/ac/);
    expect(text[2]).toMatch(/^Residual Feed \(Est\.\)- N [\d.,]+ · P [\d.,]+ · K [\d.,]+ lb\/ac/);
    expect(text[3]).toMatch(/^Net- N \+[\d.,]+ · P \+[\d.,]+ · K \+[\d.,]+ lb\/ac/);
    expect(text[4]).toBe('Stored feed: 53% of intake');
    expect(text[5]).toBe('Bale-grazed: 0 days');
    expect(text.join('\n')).not.toMatch(/Leftover hay NPK|not in the shading/);
    for (const line of text.slice(1, 4)) {
      expect(line).toMatch(LINE);
      expect(line.match(/lb\/ac/g)).toHaveLength(1);
      expect(line).toMatch(/·/);
    }
  });

  it('P2 E-2 check values', () => {
    const text = lines().map(l => l.text);
    expect(text[1]).toBe('Livestock- N 57.5 · P 12.3 · K 39.9 lb/ac (partial)');
    expect(text[2]).toBe('Residual Feed (Est.)- N 2.4 · P 0.4 · K 2.2 lb/ac');
    expect(text[3]).toBe('Net- N +59.9 · P +12.7 · K +42.1 lb/ac (partial)');
  });

  it('P3 partial sits on Livestock and Total only', () => {
    const text = lines().map(l => l.text);
    expect(text[1].endsWith(' (partial)')).toBe(true);
    expect(text[2]).not.toMatch(/partial/);
    expect(text[3]).toMatch(/ \(partial\)$/);
    const plain = importedPopupLines({ ...E2, partial: false }, 'imperial').map(l => l.text);
    expect(plain[1]).not.toMatch(/partial/);
    expect(plain[3]).not.toMatch(/partial/);
  });

  it('P4 residual states, including the dash and the Total marker', () => {
    const none = importedPopupLines({
      ...E2, partial: false, residualNKg: 0, residualPKg: 0, residualKKg: 0, residualDash: false,
      totalNKg: E2.importedNKg, totalPKg: E2.importedPKg, totalKKg: E2.importedKKg,
    }, 'imperial');
    expect(none.map(l => l.text).join('\n')).not.toMatch(/Residual Feed/);
    expect(none.find(l => l.text.startsWith('Net-')).text).toMatch(/^Net- N \+/);
    const mixed = importedPopupLines({ ...E2, partial: false }, 'imperial');
    expect(mixed[2].text).toBe('Residual Feed (Est.)- N 2.4 · P 0.4 · K 2.2 lb/ac');
    const skipped = importedPopupLines({
      ...E2, partial: true, residualDash: true, residualNKg: null, residualPKg: null, residualKKg: null,
      totalNKg: E2.importedNKg, totalPKg: E2.importedPKg, totalKKg: E2.importedKKg,
    }, 'imperial');
    expect(skipped[2].text).toBe('Residual Feed (Est.)- —');
    expect(skipped[2].title).toBeUndefined();
    expect(skipped[3].text).toBe('Net- N +57.5 · P +12.3 · K +39.9 lb/ac (partial) (residual not counted)');
  });
});

describe('P8–P10 hover, states and metric units', () => {
  it('P8 each line hovers only its own P₂O₅ / K₂O', () => {
    const lines = importedPopupLines(E2, 'imperial');
    expect(lines[0].title).toBeUndefined();
    expect(lines[1].title).toMatch(/P₂O₅/);
    expect(lines[1].title).toMatch(/K₂O/);
    expect(lines[1].title).not.toMatch(/N [\d.,]+/);
    expect(lines[2].title).not.toBe(lines[1].title);
    expect(lines[3].title).not.toBe(lines[1].title);
    expect(lines[2].title).not.toMatch(/ \/ P /);
  });

  it('P9 unknown, no acreage, ineligible and feed check', () => {
    expect(importedPopupLines({ ...E2, unknown: true }, 'imperial')[0].text).toBe('Net Nutrient Flow: No data');
    const noAc = importedPopupLines({ ...E2, hasArea: false, partial: true, residualDash: true, residualNKg: null, residualPKg: null, residualKKg: null }, 'imperial');
    expect(noAc[0].text).toBe('Net Nutrient Flow:');
    expect(noAc[1].text).toMatch(/ lb \(partial\)$/);
    expect(noAc[1].text).not.toMatch(/No acreage/);
    expect(noAc.find(l => l.text.startsWith('Net-')).text).toMatch(/ \(partial\) \(residual not counted\) · No acreage$/);
    expect(importedPopupLines({ eligible: false }, 'imperial')).toEqual([{ text: 'Not a pasture or mixed-use paddock' }]);
    expect(importedPopupLines({ ...E2, feedCheckNeeded: true }, 'imperial').at(-1).text).toBe('Feed check needed');
  });

  it('P10 metric kg/ha once, suffixes still after the unit', () => {
    const lines = importedPopupLines(E2, 'metric');
    expect(lines[1].text).toMatch(/kg\/ha \(partial\)$/);
    expect(lines[2].text).toMatch(/kg\/ha$/);
    expect(lines[3].text).toMatch(/kg\/ha \(partial\)$/);
    for (const line of lines.slice(1, 4)) expect(line.text.match(/kg\/ha/g)).toHaveLength(1);
  });

  it('P12 the connector fallback matches the loaded locale, and the keys live in en.json', () => {
    const loaded = importedBreakdownLines(E2, 'imperial').map(l => l.text);
    setLocale('xx', {});
    const bare = importedBreakdownLines(E2, 'imperial').map(l => l.text);
    setLocale('en', enLocale);
    expect(bare).toEqual(loaded);
    expect(enLocale.map.imported.heading).toBe('Net Nutrient Flow:');
    expect(enLocale.map.imported.lineResidualDash).toBe('Residual Feed (Est.)- —');
    expect(enLocale.calculations.hayDefaults.heading).toContain('Default hay NPK %');
    expect(enLocale.map.imported.popupLeftover).toBeUndefined();
    const group = importedNpkGroupText(E2.importedNKg, E2.importedPKg, E2.importedKKg, {
      unitSystem: 'imperial', hasArea: true, areaHectares: HA,
    });
    expect(group).toBe('N 57.5 · P 12.3 · K 39.9 lb/ac');
    expect(loaded[1]).toBe('Livestock- ' + group + ' (partial)');
  });
});

describe('P5–P7 and P13 shading on Total', () => {
  /**
   * Synthetic stand-in: the real Down East bin moves cannot be reproduced without prod data.
   * Ten 4-ha paddocks: six grazing paddocks with no feed entries, so their only value is a tested leftover (distinct, small),
   * and four bale-grazed paddocks. 'tested' has N/P/K percents; 'hay' ("Round bale- Grass") takes the
   * grass default; 'plain' (category other, neutral name) has no percent and no default, so it is skipped.
   */
  const TESTED_KG = { Grass0: 10, Grass1: 20, Grass2: 30, Grass3: 40, Grass4: 50, Grass5: 60 };
  function farm({ tested = {}, defaulted = {}, plain = {} } = {}) {
    const locations = [];
    const spec = { events: [], paddockWindows: [], groupWindows: [], feedEntries: [], checks: [] };
    const memberships = [];
    const herd = [];
    const weights = [];
    let n = 0;
    const addPad = (name, { days, flagged }) => {
      const i = n++;
      locations.push(loc(name, { areaHectares: 4 }));
      const gid = 'grp' + i;
      const close = '2026-10-' + String(1 + days).padStart(2, '0');
      spec.events.push(event('e' + i, close));
      spec.paddockWindows.push(pw('pw' + i, 'e' + i, name, '2026-10-01', close, { noPasture: flagged }));
      spec.groupWindows.push({ ...gw('gw' + i, 'e' + i, '2026-10-01', close), groupId: gid });
      for (let k = 0; k < 10; k++) {
        const aid = 'a' + i + '_' + k;
        herd.push({ id: aid, classId: 'ac1', archived: false, status: 'active' });
        memberships.push({ id: 'm' + aid, animalId: aid, groupId: gid, dateJoined: '2026-01-01', dateLeft: null });
        weights.push({ animalId: aid, weightKg: 453.6, recordedAt: '2026-09-01' });
      }
      const left = [['tested', tested[name]], ['hay', defaulted[name]], ['plain', plain[name]]].filter(([, kg]) => kg > 0);
      if (left.length) {
        spec.checks.push({
          feedChecks: [{ id: 'fc-' + name, eventId: 'e' + i, date: close, time: '00:00', isCloseReading: true }],
          feedCheckItems: left.map(([ft, kg], j) => ({
            id: 'fci-' + name + j, feedCheckId: 'fc-' + name, locationId: name, feedTypeId: ft,
            remainingQuantity: kg, weightPerUnitKgSnapshot: 1, dmPctSnapshot: 100,
          })),
        });
      }
    };
    for (let i = 0; i < 6; i++) addPad('Grass' + i, { days: 3 + i, flagged: false });
    addPad('BaleA', { days: 8, flagged: true });
    addPad('BaleB', { days: 9, flagged: true });
    addPad('BaleC', { days: 10, flagged: true });
    addPad('BaleMost', { days: 16, flagged: true });
    const ctx = {
      ...ctxOf({ locations, ...spec }),
      memberships, animals: herd, animalWeightRecords: weights,
      feedTypes: [
        { id: 'hay', name: 'Round bale- Grass', category: 'hay', dmPct: 90 },
        { id: 'tested', name: 'Tested hay', category: 'other', dmPct: 90, nPct: 2, pPct: 0.3, kPct: 2 },
        { id: 'plain', name: 'Round bale', category: 'other', dmPct: 90 },
      ],
    };
    const map = computeImportedFertilityMap(locations, ctx, {
      windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today: ctx.today,
    });
    return { locations, map };
  }
  const netOf = (pack, name) => pack.map.byLocation.get(name).netNpkPerHa;

  it('P5 a skipped residual adds 0 and never blanks the paddock', () => {
    const { map } = farm({ plain: { Grass2: 500 } });
    const row = map.byLocation.get('Grass2');
    expect(row.status).toBe('known');
    expect(row.residualDash).toBe(true);
    expect(row.residualNpkKg).toBeNull();
    expect(row.residualSkipped).toBe(1);
    expect(row.totalNpkKg).toBe(row.importedNpkKg);
    expect(row.totalNpkPerHa).toBe(row.importedNpkPerHa);
    expect(row.status).toBe('known');
    expect(row.shadeV).toBe(row.netNpkPerHa);
  });

  it('P6 bins and cuts follow Total per area, not livestock alone', () => {
    const { locations, map } = farm({ tested: TESTED_KG });
    const rows = locations.map(l => map.byLocation.get(l.id));
    const totals = rows.map(r => r.totalNpkPerHa).sort((a, b) => a - b);
    expect(map.cuts).toBeNull();
    expect(rows.slice(0, 6).every(r => r.importedNpkPerHa === 0)).toBe(true);
    expect(rows.slice(0, 6).every(r => r.netNpkPerHa === r.totalNpkPerHa)).toBe(true);
    const nets = rows.slice(0, 6).map(r => r.netNpkPerHa);
    for (let i = 1; i < nets.length; i++) expect(nets[i]).toBeGreaterThan(nets[i - 1]);
  });

  it('P7 and P13 a default-percent leftover moves one paddock up exactly one bin; bale-day paddocks stay in the top two', () => {
    const before = farm({ tested: TESTED_KG });
    const after = farm({ tested: TESTED_KG, defaulted: { Grass2: 25 } });
    expect(netOf(after, 'Grass2')).toBeGreaterThan(netOf(before, 'Grass2'));
    for (const pack of [before, after]) {
      const rows = pack.locations.map(l => pack.map.byLocation.get(l.id));
      const bale = ['BaleA', 'BaleB', 'BaleC', 'BaleMost'].map(name => pack.map.byLocation.get(name).netNpkPerHa);
      const rest = rows.filter(r => !['BaleA', 'BaleB', 'BaleC', 'BaleMost'].includes(r.name)).map(r => r.netNpkPerHa);
      expect(Math.min(...bale)).toBeGreaterThan(Math.max(...rest));
      expect(pack.map.byLocation.get('BaleMost').netNpkPerHa).toBe(Math.max(...rows.map(r => r.netNpkPerHa)));
    }
    expect(after.map.byLocation.get('Grass2').residualSource).toBe('mixed');
    expect(after.map.byLocation.get('Grass2').residualDefaultKinds).toEqual(['grass']);
  });
  it('unknown livestock with a residual still shows "No data", and the residual does not leak into the lines or shading', () => {
    const spec = {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('pw-ev1', 'ev1', 'L1', '2026-10-01', '2026-10-11', { noPasture: false })],
      groupWindows: [gw('gw-ev1', 'ev1', '2026-10-01', '2026-10-11')],
      // Hay fed with no weight / DM: the grazing days are unknown.
      feedEntries: [bales('ev1', 'L1', '2026-10-01', 2, { weightPerUnitKgSnapshot: null, dmPctSnapshot: null })],
      // Close reading with 1 bale left, weighed, on a grass feed type with no %: the residual is counted from the grass default.
      checks: [{
        feedChecks: [{ id: 'fc-ev1', eventId: 'ev1', date: '2026-10-11', time: '00:00', isCloseReading: true }],
        feedCheckItems: [{
          id: 'fci-ev1', feedCheckId: 'fc-ev1', locationId: 'L1', feedTypeId: 'grass',
          remainingQuantity: 1, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85,
        }],
      }],
    };
    const locations = [loc('L1'), loc('L2')];
    const ctx = {
      ...ctxOf({ locations, ...spec }),
      feedTypes: [{ id: 'grass', name: 'Round bale- Grass', category: 'hay', dmPct: 85 }],
    };
    const map = computeImportedFertilityMap(locations, ctx, {
      windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today: ctx.today,
    });
    const row = map.byLocation.get('L1');
    expect(row.unknown).toBe(true);
    expect(row.status).toBe('unknown');
    // The residual itself is known and counted...
    expect(row.residualDash).toBe(false);
    expect(row.residualNpkKg).toBeGreaterThan(0);
    expect(row.residualSource).toBe('default');
    // ...but livestock and Total stay unknown, and the paddock is not shaded.
    expect(row.importedNpkKg).toBeNull();
    expect(row.totalNpkKg).toBeNull();
    expect(row.totalNpkPerHa).toBeNull();
    expect(row.shadeV).toBeNull();
    expect(importedStyle(row).fillColor).toBe(NO_DATA_FILL);

    const lines = importedPopupLines(row, 'imperial');
    expect(lines[0].text).toBe('Net Nutrient Flow: No data');
    const text = lines.map(l => l.text).join('\n');
    expect(text).not.toMatch(/Livestock-|Residual Feed|Total-/);
    expect(lines.every(l => l.title == null)).toBe(true);
  });
});
