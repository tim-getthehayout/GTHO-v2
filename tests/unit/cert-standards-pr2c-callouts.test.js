import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('../../src/features/settings/member-management.js', () => ({
  getCurrentUserRole: vi.fn(async () => globalThis.__gthoCertRole || 'owner'),
}));

import { update } from '../../src/data/store.js';
import * as Operation from '../../src/entities/operation.js';
import * as Grazing from '../../src/entities/grazing-season.js';
import * as Animal from '../../src/entities/animal.js';
import * as AnimalClass from '../../src/entities/animal-class.js';
import * as Group from '../../src/entities/group.js';
import * as FeedType from '../../src/entities/feed-type.js';
import * as Batch from '../../src/entities/batch.js';
import * as Supplement from '../../src/entities/supplement-log.js';
import { addDays } from '../../src/utils/date-utils.js';
import { toCsv } from '../../src/utils/csv.js';
import { OP, resetForms, seed } from './manual-entry-helpers.js';
import { readReportFarm } from '../../src/features/reports/report-period.js';
import { renderReportPage } from '../../src/features/reports/index.js';
import { dmiByAnimalCsvModel, renderDmiByAnimalReport } from '../../src/features/reports/dmi-by-animal-report.js';
import { dmiByGroupCsvModel, renderDmiByGroupReport } from '../../src/features/reports/dmi-by-group-report.js';
import { renderGrazingSeasonsCard } from '../../src/features/settings/grazing-seasons.js';
import {
  animalShareCell,
  certificationCalloutsCsvModel,
  renderCertificationCalloutBody,
  renderCertificationCalloutsSection,
  resetCertificationCalloutState,
} from '../../src/features/reports/cert-callouts.js';
import { nopClassRows } from '../../src/calcs/certification-thresholds.js';

const STATUS_WORDS = [
  'Met', 'Below threshold', 'Attention', 'Not configured', 'Not started', 'In progress',
  'Exempt', 'Not applicable', 'No threshold', 'None found',
];

function setStandards(standards) {
  update('operations', OP, {
    timezone: 'UTC',
    certificationStandards: standards,
  }, Operation.validate, Operation.toSupabaseShape, 'operations');
}

function addSeason(year, start, end, extra = {}) {
  return seed('grazingSeasons', Grazing, {
    operationId: OP,
    seasonYear: year,
    startDate: start,
    endDate: end,
    ...extra,
  });
}

function mount(node) {
  const host = document.createElement('div');
  host.appendChild(node);
  document.body.appendChild(host);
  return host;
}

function endedSeason(days) {
  const end = addDays(readReportFarm().today, -1);
  const start = addDays(end, -(days - 1));
  return { year: Number(end.slice(0, 4)), start, end };
}

beforeEach(() => {
  resetForms('metric');
  resetCertificationCalloutState();
  setStandards([]);
  globalThis.__gthoCertRole = 'owner';
  window.location.hash = '#/reports/season';
});

describe('callout gate', () => {
  it('renders nothing while records are held or no standard is on', () => {
    setStandards(['nop', 'opt', 'aga']);
    expect(renderCertificationCalloutsSection({ certRecordsReleased: false })).toBeNull();
    expect(renderDmiByGroupReport({ certRecordsReleased: false }).querySelector('[data-testid="reports-dmi-group-nop-callout"]')).toBeNull();
    expect(renderDmiByAnimalReport({ certRecordsReleased: false }).querySelector('[data-testid="reports-dmi-animal-opt-callout"]')).toBeNull();
    expect(renderGrazingSeasonsCard(OP, { certRecordsReleased: false })).toBeNull();

    setStandards([]);
    const page = document.createElement('div');
    renderReportPage(page, 'season');
    expect(page.querySelector('[data-testid="reports-season-cert-callouts"]')).toBeNull();
    expect(page.textContent).not.toContain('Certification threshold callouts');
    expect(page.textContent).not.toContain('Below threshold');
  });

  it('shows only the enabled standard, in NOP, OPT, AGA order', () => {
    const { year, start, end } = endedSeason(120);
    addSeason(year, start, end);
    for (const standards of [['nop'], ['opt'], ['aga'], ['aga', 'nop', 'opt']]) {
      resetCertificationCalloutState();
      setStandards(standards);
      const section = renderCertificationCalloutsSection();
      const blocks = [...section.querySelectorAll('[data-testid^="reports-cert-callouts-"]')]
        .map((node) => node.getAttribute('data-testid'))
        .filter((id) => ['reports-cert-callouts-nop', 'reports-cert-callouts-opt', 'reports-cert-callouts-aga'].includes(id));
      const order = ['nop', 'opt', 'aga'].filter((code) => standards.includes(code));
      expect(blocks).toEqual(order.map((code) => `reports-cert-callouts-${code}`));
    }
  });
});

describe('season callouts', () => {
  function onlyNopSeason(year, start, end) {
    resetForms('metric');
    resetCertificationCalloutState();
    setStandards(['nop']);
    addSeason(year, start, end);
  }

  it('states length, progress, and an unstarted season that already meets the day minimum', () => {
    const short = endedSeason(119);
    onlyNopSeason(short.year, short.start, short.end);
    const below = renderCertificationCalloutsSection();
    const belowRow = below.querySelector('[data-testid="reports-cert-callout-nop-season-length"]');
    expect(belowRow.textContent).toContain('Below threshold');
    expect(belowRow.textContent).toContain('119 declared days; NOP needs at least 120.');
    expect(below.querySelector('[data-testid="reports-cert-callouts-advisory"]').textContent)
      .toBe('Advisory only. These callouts compare your records with the standards you selected. They are not a certification decision.');

    const met = endedSeason(120);
    onlyNopSeason(met.year, met.start, met.end);
    const metSection = renderCertificationCalloutsSection();
    expect(metSection.querySelector('[data-testid="reports-cert-callout-nop-season-length"]').textContent)
      .toContain('120 declared days; NOP needs at least 120.');
    expect(metSection.querySelector('[data-testid="reports-cert-callout-nop-season-length-badge"]').textContent).toContain('Met');

    const today = readReportFarm().today;
    onlyNopSeason(Number(today.slice(0, 4)), addDays(today, -5), addDays(today, 5));
    const progress = renderCertificationCalloutsSection();
    expect(progress.querySelector('[data-testid="reports-cert-callouts-in-progress"]').textContent)
      .toContain('Season in progress. Pasture share is counted through');
    expect(progress.querySelector('[data-testid="reports-cert-callout-nop-season-length"]').textContent).toContain('In progress');
    expect(progress.querySelector('[data-testid="reports-cert-callout-nop-pasture-class"]').textContent).not.toContain('Below threshold');

    const futureStart = addDays(today, 30);
    onlyNopSeason(Number(futureStart.slice(0, 4)), futureStart, addDays(futureStart, 199));
    const future = renderCertificationCalloutsSection();
    expect(future.querySelector('[data-testid="reports-cert-callout-nop-season-length"]').textContent).toContain('Met');
    expect(future.querySelector('[data-testid="reports-cert-callout-nop-pasture-class"]').textContent)
      .toContain('The declared season starts after today.');
    expect(future.querySelector('[data-testid="reports-cert-callout-nop-pasture-class"]').textContent).toContain('Not started');
  });

  it('says the season is not configured, and OPT without NOP shows the prerequisite', () => {
    setStandards(['opt']);
    const section = renderCertificationCalloutsSection();
    expect(section.querySelector('[data-testid="reports-cert-callouts-season-line"]').textContent)
      .toContain(`No declared grazing season for ${readReportFarm().today.slice(0, 4)}.`);
    expect(section.querySelector('[data-testid="reports-cert-callout-opt-prerequisite"]').textContent)
      .toContain('OPT requires NOP organic certification, or applying for both together.');
    expect(section.querySelector('[data-testid="reports-cert-callout-opt-season-length"]').textContent).toContain('Not configured');
    expect(section.querySelector('[data-testid="reports-cert-callouts-year"]').options).toHaveLength(2);

    setStandards(['nop', 'opt']);
    resetCertificationCalloutState();
    const both = renderCertificationCalloutsSection();
    expect(both.querySelector('[data-testid="reports-cert-callout-opt-prerequisite"]')).toBeNull();
  });

  it('keeps the chosen year while the tab is open and does not write the URL', () => {
    setStandards(['aga']);
    const first = renderCertificationCalloutsSection();
    const select = first.querySelector('[data-testid="reports-cert-callouts-year"]');
    const other = [...select.options].map((option) => option.value).find((value) => value !== select.value);
    select.value = other;
    select.dispatchEvent(new Event('change'));
    expect(window.location.hash).toBe('#/reports/season');
    const second = renderCertificationCalloutsSection();
    expect(second.querySelector('[data-testid="reports-cert-callouts-year"]').value).toBe(other);
    expect(second.querySelector('[data-testid="reports-cert-callout-aga-season-length"]').textContent).toContain('Not configured');
  });

  it('lists a grain batch from a supplement log and exports the status word', () => {
    const { year, start, end } = endedSeason(150);
    addSeason(year, start, end);
    setStandards(['nop', 'opt', 'aga']);
    const cow = seed('animals', Animal, { id: 'cow-1', operationId: OP, sex: 'female', name: 'Daisy' });
    const type = seed('feedTypes', FeedType, { name: 'Oats', category: 'grain', unit: 'kg' });
    const batch = seed('batches', Batch, {
      name: 'Spring oats',
      batchNumber: '1042',
      feedTypeId: type.id,
      quantity: 10,
      remaining: 10,
      unit: 'kg',
      grainFreeAttested: false,
      organicCertified: false,
      forageCropStage: 'dough_or_later',
    });
    seed('supplementLogs', Supplement, {
      operationId: OP,
      fedOn: start,
      animalId: cow.id,
      batchId: batch.id,
      supplementName: 'Oats',
      amount: 1,
      unit: 'kg',
    });
    const section = renderCertificationCalloutsSection();
    const grain = section.querySelector('[data-testid="reports-cert-callout-opt-forage-grain"]');
    expect(grain.textContent).toContain('Attention');
    expect(grain.textContent).toContain('Spring oats (1042) (grain feed)');
    expect(grain.textContent).toContain('Spring oats (1042) (not grain-free)');
    expect(grain.textContent).toContain('Spring oats (1042) (crop stage: Dough or later)');
    expect(section.querySelector('[data-testid="reports-cert-callout-nop-organic-feed"]').textContent)
      .toContain('Spring oats (1042) (not certified organic)');
    expect(section.querySelector('[data-testid="reports-cert-callout-aga-forage-grain"]').textContent)
      .toContain('(crop stage: Dough or later)');
    expect(section.querySelector('[data-testid="reports-cert-callouts-implied-note"]').textContent)
      .toContain('implied pasture intake');

    const model = certificationCalloutsCsvModel({
      seasonYear: year,
      summaries: [],
      nopClasses: [],
      optAnimals: [],
    });
    expect(model.columns.map((column) => column.header)).toEqual([
      'Season year', 'Standard', 'Check', 'Subject', 'Value', 'Threshold', 'Status', 'Detail',
    ]);
    const words = [...section.querySelectorAll('.cert-badge')].map((badge) => (
      [...badge.querySelectorAll('span')].at(-1).textContent.trim()
    ));
    expect(words.length).toBeGreaterThan(0);
    expect(words.every((word) => STATUS_WORDS.includes(word))).toBe(true);
    const live = certificationCalloutsCsvModel({
      seasonYear: year,
      summaries: [{
        standard: 'opt',
        check: 'forage-grain',
        status: 'attention',
        value: '',
        threshold: '',
        flagItems: [{ name: 'Spring oats', batchNumber: '1042', reason: 'grain', stage: null }],
      }],
      nopClasses: [],
      optAnimals: [],
    });
    expect(live.rows).toHaveLength(1);
    expect(live.rows[0].status).toBe('Attention');
    expect(live.rows[0].detail).toContain('Spring oats (1042) (grain feed)');
    expect(toCsv(live.columns, live.rows)).not.toContain('\u2713');

    const names = [];
    const orig = HTMLAnchorElement.prototype.click;
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:callouts');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    HTMLAnchorElement.prototype.click = function capture() { names.push(this.download); };
    section.querySelector('[data-testid="reports-cert-callouts-csv"]').click();
    HTMLAnchorElement.prototype.click = orig;
    expect(names).toEqual(['certification-threshold-callouts.csv']);
    expect(section.querySelector('[data-testid="reports-csv-export"]')).toBeNull();
  });

  it('shows the same pasture-share text in metric and imperial', () => {
    const rows = nopClassRows({
      standards: ['nop'],
      animalClasses: [{ id: 'cows', species: 'beef_cattle', role: 'cow', name: 'Cows' }],
      animals: [{ id: 'a', name: 'Ann', classId: 'cows', active: true }],
      animalTotals: [{ animalId: 'a', pastureKg: 29.96, totalKg: 100 }],
    });
    const view = {
      seasonYear: 2026,
      standards: ['nop'],
      seasonState: 'ended',
      declaredDays: 120,
      ranges: [{ start: '2026-04-01', end: '2026-07-29' }],
      countedThrough: '2026-07-29',
      summaries: [],
      nopClasses: rows,
      optAnimals: [],
      notes: ['implied'],
    };
    resetForms('metric');
    const metric = renderCertificationCalloutBody(view).textContent;
    resetForms('imperial');
    const imperial = renderCertificationCalloutBody(view).textContent;
    expect(metric).toContain('29.96%');
    expect(imperial).toBe(metric);
    const table = renderCertificationCalloutBody(view).querySelector('table');
    expect(table.getAttribute('data-testid')).toBe('reports-cert-nop-classes-table');
    expect(table.closest('.reports-table-scroll')).not.toBeNull();
    expect(table.querySelector('th').firstChild.textContent).toBe('Type and class');
  });

  it('gives every badge an icon and a status word', () => {
    const { year, start, end } = endedSeason(120);
    addSeason(year, start, end);
    setStandards(['nop', 'opt', 'aga']);
    const section = renderCertificationCalloutsSection();
    const badges = [...section.querySelectorAll('.cert-badge')];
    expect(badges.length).toBeGreaterThan(0);
    for (const badge of badges) {
      const icon = badge.querySelector('[aria-hidden="true"]');
      expect(icon).not.toBeNull();
      expect(icon.textContent.length).toBeGreaterThan(0);
      const word = [...badge.querySelectorAll('span')].at(-1).textContent.trim();
      expect(STATUS_WORDS).toContain(word);
    }
  });

  it('places the callouts after declared grazing seasons on the Season page', () => {
    setStandards(['nop']);
    const page = document.createElement('div');
    renderReportPage(page, 'season');
    const grazing = page.querySelector('[data-testid="reports-season-grazing-seasons"]');
    const callouts = page.querySelector('[data-testid="reports-season-cert-callouts"]');
    expect(grazing).not.toBeNull();
    expect(callouts).not.toBeNull();
    expect(grazing.compareDocumentPosition(callouts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('DMI columns', () => {
  function hash(route, start, end) {
    window.location.hash = `#/reports/${route}?start=${start}&end=${end}`;
  }

  it('shows the NOP column only when the period is one continuous declared season', () => {
    const { year, start, end } = endedSeason(120);
    setStandards(['nop']);
    addSeason(year, start, end);
    seed('groups', Group, { id: 'g1', name: 'Herd' });
    hash('dmiByGroup', start, end);
    const shown = renderDmiByGroupReport();
    const header = shown.querySelector('[data-testid="reports-dmi-group-nop-callout"]');
    expect(header.firstChild.textContent).toBe('NOP pasture share');
    expect(header.getAttribute('title')).toBe('Group figure. NOP judges each type and class; see Season.');
    expect(shown.querySelector('[data-testid="reports-dmi-group-nop-callout-note"]').textContent)
      .toBe('Group figure. NOP judges each type and class; see Season.');
    const herd = [...shown.querySelectorAll('tbody tr')].find((row) => row.textContent.includes('Herd'));
    expect(herd.textContent).toContain('Attention');
    const csvOn = dmiByGroupCsvModel([{ name: 'Herd', pastureKg: 0, totalKg: 0, groupId: 'g1' }], 'metric', true);
    expect(csvOn.columns.at(-1).header).toBe('NOP pasture share status');
    expect(csvOn.rows[0].nopPastureShareStatus).toBe('Attention');
    const csvOff = dmiByGroupCsvModel([{ name: 'Herd', pastureKg: 0, totalKg: 0 }], 'metric');
    expect(csvOff.columns.map((column) => column.header)).not.toContain('NOP pasture share status');

    hash('dmiByGroup', start, addDays(end, -1));
    expect(renderDmiByGroupReport().querySelector('[data-testid="reports-dmi-group-nop-callout"]')).toBeNull();

    document.body.replaceChildren();
    addSeason(year, addDays(end, 10), addDays(end, 40));
    hash('dmiByGroup', start, end);
    expect(renderDmiByGroupReport().querySelector('[data-testid="reports-dmi-group-nop-callout"]')).toBeNull();

    setStandards([]);
    hash('dmiByGroup', start, end);
    expect(renderDmiByGroupReport().querySelector('[data-testid="reports-dmi-group-nop-callout"]')).toBeNull();
  });

  it('shows the OPT column with the age note and a status word in the CSV', () => {
    const { year, start, end } = endedSeason(160);
    setStandards(['opt']);
    addSeason(year, start, end);
    seed('animals', Animal, { id: 'cow-1', operationId: OP, sex: 'female', name: 'Daisy' });
    hash('dmiByAnimal', start, end);
    const shown = renderDmiByAnimalReport();
    expect(shown.querySelector('[data-testid="reports-dmi-animal-opt-callout"]').firstChild.textContent).toBe('OPT pasture share');
    const cell = animalShareCell({ animalId: 'cow-1', pastureKg: 70, totalKg: 100 }, end);
    expect(cell.textContent).toContain('Met');
    expect(cell.textContent).toContain('Age not recorded');
    const model = dmiByAnimalCsvModel([
      { animalId: 'cow-1', name: 'Daisy', pastureKg: 70, totalKg: 100 },
    ], 'imperial', false, false, end);
    expect(model.columns.at(-1).header).toBe('OPT pasture share status');
    expect(model.rows[0].optPastureShareStatus).toBe('Met');
    const hidden = dmiByAnimalCsvModel([
      { animalId: 'cow-1', name: 'Daisy', pastureKg: 70, totalKg: 100 },
    ], 'metric', false, true);
    expect(hidden.columns.map((column) => column.header)).not.toContain('OPT pasture share status');
    expect(hidden.columns.at(-1).header).toBe('Attachments');

    setStandards([]);
    expect(renderDmiByAnimalReport().querySelector('[data-testid="reports-dmi-animal-opt-callout"]')).toBeNull();
    expect(renderDmiByAnimalReport({ certRecordsReleased: false }).textContent).not.toContain('OPT pasture share');
  });
});

describe('settings season length', () => {
  async function paint() {
    const card = renderGrazingSeasonsCard(OP);
    expect(card).not.toBeNull();
    mount(card);
    await vi.waitFor(() => {
      expect(card.querySelector('[data-testid="settings-grazing-seasons-readonly-note"], [data-testid="settings-grazing-season-add"]')).not.toBeNull();
    });
    return card;
  }

  it('shows a read-only length badge for NOP and OPT and skips AGA', async () => {
    const { year, start, end } = endedSeason(120);
    addSeason(year, start, end);
    setStandards(['aga']);
    const aga = await paint();
    expect(aga.querySelector('[data-testid="settings-grazing-seasons-length-summary"]')).toBeNull();

    document.body.replaceChildren();
    setStandards(['nop', 'opt']);
    globalThis.__gthoCertRole = 'team_member';
    const card = await paint();
    expect(card.querySelector('[data-testid="settings-grazing-season-add"]')).toBeNull();
    const summary = card.querySelector('[data-testid="settings-grazing-seasons-length-summary"]');
    expect(summary.textContent).toContain(`${year}:`);
    expect(summary.textContent).toContain('declared days');
    expect(summary.querySelector(`[data-testid="settings-grazing-season-length-${year}-nop"]`).textContent).toContain('Met');
    expect(summary.querySelector(`[data-testid="settings-grazing-season-length-${year}-opt"]`).textContent).toContain('Below threshold');
    expect(summary.querySelector(`[data-testid="settings-grazing-season-length-${year}-aga"]`)).toBeNull();
    expect(summary.querySelector('input, button')).toBeNull();
  });
});

describe('scope guards', () => {
  it('has no innerHTML in the new or edited callout files', () => {
    const files = [
      'src/calcs/certification-thresholds.js',
      'src/features/reports/cert-callouts.js',
      'src/features/reports/index.js',
      'src/features/reports/dmi-by-group-report.js',
      'src/features/reports/dmi-by-animal-report.js',
      'src/features/reports/report-table.js',
      'src/features/settings/grazing-seasons.js',
    ];
    for (const file of files) expect(readFileSync(file, 'utf8')).not.toMatch(/innerHTML/);
  });
});
