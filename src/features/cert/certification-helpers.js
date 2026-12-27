/** @file Phase 2 PR 2A pure certification helpers. No DOM. Brief CERTIFICATION_STANDARDS_PR2A_2026-12-26.md §3. */

import { isCertificationCaptureReleased, isCertificationRecordsReleased } from '../../data/schema-release.js';
import { normalizeStandardsArray } from '../../entities/operation.js';
import { addDays } from '../../utils/date-utils.js';

export const CERT_STANDARDS = ['aga', 'nop', 'opt'];

export const CERT_STANDARD_LABELS = {
  aga: 'AGA Grassfed',
  nop: 'USDA Organic (NOP)',
  opt: 'OPT Grass-Fed Organic',
};

export const CERT_STANDARD_SHORT = {
  aga: 'AGA',
  nop: 'NOP',
  opt: 'OPT',
};

export const FORAGE_CROP_STAGES = {
  vegetative: 'Vegetative',
  boot: 'Boot',
  late_boot: 'Late boot',
  headed_pre_dough: 'Headed (pre-dough)',
  dough_or_later: 'Dough or later',
  mature: 'Mature',
  not_applicable: 'Not applicable',
  unknown: 'Unknown',
};

export const ORIGIN_TYPES = {
  born_on_farm: 'Born on farm',
  purchased: 'Purchased',
  unknown: 'Unknown',
};

export const SOURCE_PROGRAM_STATUSES = {
  aga_certified: 'AGA Certified',
  aga_stocker: 'AGA Stocker',
  nop_certified: 'NOP Certified',
  opt_certified: 'OPT Certified',
  none: 'None',
  unknown: 'Unknown',
};

export const EXIT_TYPES = {
  sold: 'Sold',
  harvested: 'Harvested',
  died: 'Died',
  other: 'Other',
};

export const TREATMENT_CLASSES = {
  antibiotic: 'Antibiotic',
  hormone: 'Hormone',
  synthetic_parasiticide: 'Synthetic parasiticide',
  vaccine: 'Vaccine',
  mineral_supplement: 'Mineral / supplement',
  other: 'Other',
};

export const CONFINEMENT_REASONS = {
  inclement_weather: 'Inclement weather',
  health_safety: 'Health / safety',
  birthing_weaning: 'Birthing / weaning',
  shearing_sorting_handling: 'Shearing / sorting / handling',
  pasture_protection: 'Pasture / soil protection',
  breeding: 'Breeding',
  night_confinement: 'Night confinement',
  other: 'Other',
};

const EM_DASH = '\u2014';

export function getOperationStandards(operation) {
  if (!isCertificationCaptureReleased()) return [];
  return normalizeStandardsArray(operation?.certificationStandards);
}

export function hasAnyStandard(standards) {
  return Array.isArray(standards) && standards.length > 0;
}

export function hasStandard(standards, code) {
  return Array.isArray(standards) && standards.includes(code);
}

export function shouldWarnOptWithoutNop(standards) {
  return hasStandard(standards, 'opt') && !hasStandard(standards, 'nop');
}

/**
 * Local calendar date of an ISO timestamp in the farm IANA zone, plus 10 calendar days.
 * The +10 step uses UTC date arithmetic on the YYYY-MM-DD string so the result does not
 * depend on the process timezone.
 */
export function optNoticeDeadlineDate(disqualifiedAtIso, tz) {
  if (!disqualifiedAtIso) return null;
  const date = new Date(disqualifiedAtIso);
  if (Number.isNaN(date.getTime())) return null;
  const zone = tz || 'UTC';
  let localYmd;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const year = parts.find((part) => part.type === 'year')?.value;
    const month = parts.find((part) => part.type === 'month')?.value;
    const day = parts.find((part) => part.type === 'day')?.value;
    if (!year || !month || !day) return null;
    localYmd = `${year}-${month}-${day}`;
  } catch {
    return null;
  }
  return addDays(localYmd, 10);
}

export function formatTriState(val, { csv = false } = {}) {
  if (val === true) return 'Yes';
  if (val === false) return 'No';
  return csv ? '' : EM_DASH;
}

export function formatStandardsList(arr, { csv = false } = {}) {
  const codes = normalizeStandardsArray(arr);
  if (!codes.length) return csv ? '' : EM_DASH;
  return codes.map((code) => CERT_STANDARD_SHORT[code]).join(', ');
}

export function formatLabel(map, code, { csv = false } = {}) {
  if (code == null || code === '' || !map[code]) return csv ? '' : EM_DASH;
  return map[code];
}

export function formatText(value, { csv = false } = {}) {
  if (value == null || value === '') return csv ? '' : EM_DASH;
  return String(value);
}

/** Screen affidavit cell: Yes (ref) / Yes / No / —. */
export function formatAffidavitScreen(received, ref) {
  if (received === true && ref) return `Yes (${ref})`;
  if (received === true) return 'Yes';
  if (received === false) return 'No';
  return EM_DASH;
}

/** Screen exit cell: Sold — Dest / Sold / —. */
export function formatExitScreen(exitType, destination) {
  const label = EXIT_TYPES[exitType];
  if (!label) return EM_DASH;
  if (destination) return `${label} ${EM_DASH} ${destination}`;
  return label;
}

export function isAnimalArchived(animal) {
  if (!isCertificationCaptureReleased()) return false;
  return animal?.archivedAt != null;
}

export function isTreatmentArchived(treatment) {
  if (!isCertificationCaptureReleased()) return false;
  return treatment?.archivedAt != null;
}

export function batchHasAttestation(batch) {
  if (!batch) return false;
  return batch.forageCropStage != null
    || batch.grainFreeAttested != null
    || batch.organicCertified != null
    || (typeof batch.organicCertificateRef === 'string' && batch.organicCertificateRef.trim() !== '')
    || (typeof batch.supplierAttestationRef === 'string' && batch.supplierAttestationRef.trim() !== '');
}

export function animalHasCertData(animal) {
  if (!animal) return false;
  return animal.originType != null
    || animal.bornRaisedUsa != null
    || (typeof animal.sourceFarm === 'string' && animal.sourceFarm.trim() !== '')
    || animal.sourceProgramStatus != null
    || animal.acquiredDate != null
    || animal.agaAffidavitReceived != null
    || (typeof animal.agaAffidavitRef === 'string' && animal.agaAffidavitRef.trim() !== '')
    || animal.exitType != null
    || (typeof animal.exitDestination === 'string' && animal.exitDestination.trim() !== '')
    || (Array.isArray(animal.disqualifiedStandards) && animal.disqualifiedStandards.length > 0)
    || animal.disqualifiedAt != null
    || (typeof animal.disqualificationReason === 'string' && animal.disqualificationReason.trim() !== '')
    || animal.certifierNotifiedAt != null;
}

export function windowHasConfinement(pw) {
  if (!pw) return false;
  return pw.confinementReason != null
    || (typeof pw.confinementNote === 'string' && pw.confinementNote.trim() !== '');
}

/** Date-only input stored at noon UTC so the calendar day does not shift on display. */
export function dateInputToNoonUtc(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  if (!match) return null;
  return `${match[1]}T12:00:00.000Z`;
}

export function noonUtcToDateInput(iso) {
  if (typeof iso !== 'string' || iso.length < 10) return '';
  return iso.slice(0, 10);
}

export function readTriStateSelect(value) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

export function triStateSelectValue(value) {
  if (value === true) return 'true';
  if (value === false) return 'false';
  return '';
}

export const SUPPLEMENT_KINDS = {
  energy_supplement: 'Energy supplement',
  alfalfa_meal_pellets: 'Alfalfa meal / pellets',
  sprouted_fodder: 'Sprouted fodder',
  manufactured_feed_cubes_pellets: 'Manufactured feed cubes / pellets',
  molasses: 'Molasses',
  mineral_vitamin: 'Mineral / vitamin',
  other: 'Other',
};

export const ATTACHMENT_KINDS = {
  organic_certificate: 'Organic certificate',
  supplier_attestation: 'Supplier attestation',
  aga_appendix_d: 'Appendix D affidavit',
  antibiotic_receipt: 'Antibiotic receipt',
  tear_tag: 'Tear tag',
  pasture_plan: 'Pasture plan',
  other: 'Other',
};

export const SUPPLEMENT_UNITS = ['kg', 'lb', 'g', 'oz', 'bale', 'sq bale', 'ton', 'bag'];

export const ATTACHMENT_MIME_TYPES = [
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
];

export const ATTACHMENT_MAX_BYTES = 10485760;

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Inclusive day count from YYYY-MM-DD strings. UTC date arithmetic, stable across time zones. */
export function inclusiveDays(startDate, endDate) {
  const start = YMD.exec(startDate || '');
  const end = YMD.exec(endDate || '');
  if (!start || !end) return null;
  const a = Date.UTC(Number(start[1]), Number(start[2]) - 1, Number(start[3]));
  const b = Date.UTC(Number(end[1]), Number(end[2]) - 1, Number(end[3]));
  return Math.round((b - a) / 86400000) + 1;
}

/** Ids of non-archived ranges that overlap another non-archived range, inclusive of both ends. */
export function grazingSeasonOverlaps(rows) {
  const active = (rows || []).filter((row) => row && row.archivedAt == null && row.startDate && row.endDate);
  const ids = new Set();
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i];
      const b = active[j];
      if (a.startDate <= b.endDate && b.startDate <= a.endDate) {
        ids.add(a.id);
        ids.add(b.id);
      }
    }
  }
  return ids;
}

/**
 * Amount per head. Uses the entered head count, else a bulk lot's head count.
 * A group's current head count is not used.
 */
export function supplementPerHead(row, animal) {
  const amount = Number(row?.amount);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  let heads = null;
  if (row?.headCount != null && row.headCount !== '') {
    const entered = Number(row.headCount);
    if (Number.isInteger(entered) && entered > 0) heads = entered;
  } else if (animal?.isBulk && Number(animal.bulkHeadCount) > 0) {
    heads = Number(animal.bulkHeadCount);
  }
  if (!heads) return null;
  return amount / heads;
}

/** Safe storage file name: letters, digits, dot, underscore, hyphen. Max 120. Fallback `file`. */
export function sanitizeAttachmentFileName(name) {
  const base = String(name || '').split(/[/\\]/).pop() || '';
  let cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^[^A-Za-z0-9]+/, '');
  if (!cleaned) return 'file';
  const dot = cleaned.lastIndexOf('.');
  const ext = dot > 0 ? cleaned.slice(dot).replace(/[^A-Za-z0-9._-]/g, '') : '';
  const stem = dot > 0 ? cleaned.slice(0, dot) : cleaned;
  if (cleaned.length <= 120 && /^[A-Za-z0-9]/.test(cleaned)) return cleaned;
  const room = Math.max(1, 120 - ext.length);
  const cut = (stem || 'file').replace(/^[^A-Za-z0-9]+/, '').slice(0, room) || 'file';
  return `${cut}${ext}`.slice(0, 120);
}

export function attachmentStoragePath(operationId, id, fileName) {
  return `${operationId}/${id}/${fileName}`;
}

export function isCertRecordArchived(row) {
  if (!isCertificationRecordsReleased()) return false;
  return row?.archivedAt != null;
}

export function countActiveAttachments(rows, subjectType, subjectId) {
  return (rows || []).filter((row) => row
    && row.subjectType === subjectType
    && row.subjectId === subjectId
    && row.archivedAt == null).length;
}
