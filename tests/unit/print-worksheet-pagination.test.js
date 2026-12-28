/** @file Print pagination for the preg-check worksheet and the certifier audit packet.
 * Brief session_briefs/PRINT_WORKSHEET_PAGINATION_FIX_2026-12-28.md §6.1 and §6.2.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { _reset, add, setSyncAdapter } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { openPregWorksheet } from '../../src/features/animals/preg-worksheet.js';
import { resetSheetScrollLock } from '../../src/ui/sheet.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as ClassEntity from '../../src/entities/animal-class.js';

const css = readFileSync(resolve(process.cwd(), 'src/styles/main.css'), 'utf8');

const OP = '00000000-0000-4000-8000-000000028001';
const FARM = '00000000-0000-4000-8000-000000028002';
const COW = '00000000-0000-4000-8000-000000028003';

function blockFrom(marker, until) {
  const start = css.indexOf(marker);
  const end = css.indexOf(until, start);
  return { start, end, text: start < 0 || end < 0 ? '' : css.slice(start, end) };
}

describe('print pagination CSS', () => {
  const pagination = blockFrom('/* Print pagination:', '.animals-batch-weights-header');

  it('adds one print reset after the certifier block and before setup chat, feed history, and milk', () => {
    expect(pagination.start).toBeGreaterThan(css.indexOf('@page certifierPacket'));
    expect(pagination.start).toBeGreaterThan(css.lastIndexOf('body.printing-certifier-packet #certifier-packet-print .reports-flag'));
    expect(pagination.end).toBeGreaterThan(pagination.start);
    expect(pagination.start).toBeLessThan(css.indexOf('.feed-history-toggle {'));
    expect(pagination.start).toBeLessThan(css.indexOf('OI-0325: the setup chat as a menu item'));
    expect(pagination.start).toBeLessThan(css.indexOf('#494 Milk page'));
    expect(pagination.text.match(/@media print/g)).toHaveLength(1);
    expect(pagination.text).toContain('The sheet scroll lock');
    expect(pagination.text).toContain('phone shell');
    expect(pagination.text).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('resets overflow, height, and max-height on the preg and certifier page roots', () => {
    const rule = pagination.text.match(
      /html:has\(body\.printing-preg-worksheet\),\s*body\.printing-preg-worksheet,\s*html:has\(body\.printing-certifier-packet\),\s*body\.printing-certifier-packet\s*\{([^}]*)\}/,
    );
    expect(rule).not.toBeNull();
    expect(rule[1]).toMatch(/overflow:\s*visible !important;/);
    expect(rule[1]).toMatch(/height:\s*auto !important;/);
    expect(rule[1]).toMatch(/max-height:\s*none !important;/);
  });

  it('pins the preg-check worksheet to its own Letter page with a 0.5in bottom margin', () => {
    expect(pagination.text).toMatch(/@page pregWorksheet \{\s*size: Letter portrait;\s*margin: 0\.5in;\s*margin-bottom: 0\.5in;/);
    expect(pagination.text).toMatch(/body\.printing-preg-worksheet #preg-worksheet-print \{\s*page: pregWorksheet;\s*\}/);
    expect(css).toContain('@page { size: Letter portrait; margin: 0.5in; }');
    expect(css).toMatch(/@page certifierPacket \{\s*size: Letter landscape;\s*margin: 0\.4in;\s*\}/);
  });

  it('keeps repeating table headers and unsplit rows for both print surfaces', () => {
    expect(css).toContain('body.printing-preg-worksheet #preg-worksheet-print thead { display: table-header-group; }');
    expect(css).toMatch(/body\.printing-preg-worksheet #preg-worksheet-print tr,\s*body\.printing-preg-worksheet #preg-worksheet-print td \{\s*break-inside: avoid;\s*page-break-inside: avoid;\s*\}/);
    expect(css).toMatch(/body\.printing-certifier-packet #certifier-packet-print thead \{\s*display: table-header-group;\s*\}/);
    expect(css).toMatch(/body\.printing-certifier-packet #certifier-packet-print tr,\s*body\.printing-certifier-packet #certifier-packet-print h3,\s*body\.printing-certifier-packet #certifier-packet-print h4 \{\s*break-inside: avoid;\s*page-break-inside: avoid;\s*\}/);
  });

  it('leaves the phone Animals filter rule and the iOS 16px input floor as the last rules', () => {
    const tail = css.trimEnd();
    const filterAt = tail.lastIndexOf('/* Animals: on a phone the filter block scrolls with the list.');
    const floorAt = tail.lastIndexOf('/* Mobile polish: iOS Safari zooms the page when a focused control is under 16px. */');
    expect(filterAt).toBeGreaterThan(tail.indexOf('#494 Milk page'));
    expect(floorAt).toBeGreaterThan(filterAt);
    expect(tail.slice(filterAt, floorAt)).toMatch(/@media \(max-width: 899px\) \{\s*\.agc-wrap \{\s*position: static;\s*\}\s*\}/);
    const floor = tail.slice(floorAt);
    expect(floor).toMatch(/@media \(max-width: 899px\)/);
    expect(floor).toMatch(/font-size: 16px !important;/);
    expect(floor.split('{').length - 1).toBe(2);
    expect(tail.endsWith('}')).toBe(true);
    expect(tail.endsWith(floor)).toBe(true);
  });
});

describe('preg worksheet print root under the sheet scroll lock', () => {
  beforeEach(() => {
    _reset();
    localStorage.clear();
    document.body.innerHTML = '';
    document.body.className = '';
    document.body.style.overflow = '';
    document.documentElement.style.overflow = '';
    resetSheetScrollLock();
    setLocale('en', enLocale);
    setSyncAdapter({
      push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
      delete: () => {}, isOnline: () => true, getStatus: () => 'idle',
      onStatusChange: () => {},
    });
    add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
      OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
    add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'North Farm' }),
      FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
    add('animalClasses', ClassEntity.create({
      id: COW, operationId: OP, name: 'Cows', species: 'beef_cattle', role: 'cow',
    }), ClassEntity.validate, ClassEntity.toSupabaseShape, 'animal_classes');
    add('animals', AnimalEntity.create({
      id: '00000000-0000-4000-8000-0000000280d1',
      operationId: OP, sex: 'female', tagNum: 'D1', name: 'Daisy', classId: COW, confirmedBred: false,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
  });

  afterEach(() => {
    document.getElementById('preg-worksheet-print')?.remove();
    document.getElementById('preg-worksheet-sheet-wrap')?.remove();
    document.body.classList.remove('printing-preg-worksheet');
    resetSheetScrollLock();
  });

  it('mounts the print root on the body while the sheet lock is hidden, and Close removes both', () => {
    openPregWorksheet({ pregnancyCheckOn: false, species: new Set(), groupIds: new Set() });
    const root = document.getElementById('preg-worksheet-print');
    expect(root).toBeTruthy();
    expect(root.parentElement).toBe(document.body);
    expect(document.body.classList.contains('printing-preg-worksheet')).toBe(true);
    expect(document.body.style.overflow).toBe('hidden');
    document.querySelector('[data-testid="preg-worksheet-close"]').click();
    expect(document.getElementById('preg-worksheet-print')).toBeNull();
    expect(document.body.classList.contains('printing-preg-worksheet')).toBe(false);
  });
});
