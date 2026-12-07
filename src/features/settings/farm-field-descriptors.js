/**
 * @file The Settings → Farm numeric field descriptors (moved unchanged from settings/index.js so
 * the guided-setup server save converts with the same descriptors; #437 PR D §15 ruling 5).
 * Descriptor keys are documented in unit-descriptor.js.
 */
export const FARM_FIELD_DESCRIPTORS = Object.freeze([
  { key: 'defaultAuWeightKg',         labelKey: 'settings.auWeight',         measureType: 'weight',  precision: { metric: 1, imperial: 0 } },
  { key: 'defaultResidualHeightCm',   labelKey: 'settings.residualHeight',   measureType: 'length',  precision: { metric: 1, imperial: 1 } },
  { key: 'defaultUtilizationPct',     labelKey: 'settings.utilizationPct',   measureType: null,      unitLabelKey: 'unit.pct',  precision: { metric: 0, imperial: 0 } },
  { key: 'defaultRecoveryMinDays',    labelKey: 'settings.recoveryMinDays',  measureType: null,      unitLabelKey: 'unit.days', precision: { metric: 0, imperial: 0 } },
  { key: 'defaultRecoveryMaxDays',    labelKey: 'settings.recoveryMaxDays',  measureType: null,      unitLabelKey: 'unit.days', precision: { metric: 0, imperial: 0 } },
  { key: 'nPricePerKg',               labelKey: 'settings.nPrice',           measureType: 'weight',  inverted: true, currency: true, precision: { metric: 4, imperial: 4 } },
  { key: 'pPricePerKg',               labelKey: 'settings.pPrice',           measureType: 'weight',  inverted: true, currency: true, precision: { metric: 4, imperial: 4 } },
  { key: 'kPricePerKg',               labelKey: 'settings.kPrice',           measureType: 'weight',  inverted: true, currency: true, precision: { metric: 4, imperial: 4 } },
  { key: 'defaultManureRateKgPerDay', labelKey: 'settings.manureRate',       measureType: 'weight',  perDay: true,   precision: { metric: 1, imperial: 0 } },
  { key: 'feedDayGoal',               labelKey: 'settings.feedDayGoal',      measureType: null,      unitLabelKey: 'unit.days', precision: { metric: 0, imperial: 0 } },
  { key: 'forageQualityScaleMin',     labelKey: 'settings.forageQualityMin', measureType: null,      unitLabelKey: null, precision: { metric: 0, imperial: 0 } },
  { key: 'forageQualityScaleMax',     labelKey: 'settings.forageQualityMax', measureType: null,      unitLabelKey: null, precision: { metric: 0, imperial: 0 } },
  { key: 'baleRingResidueDiameterCm', labelKey: 'settings.baleRingDiameter', measureType: 'length',  displayUnit: 'ft', precision: { metric: 1, imperial: 1 } },
]);
