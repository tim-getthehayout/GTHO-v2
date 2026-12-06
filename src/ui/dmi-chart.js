/** @file Shared DMI 3-day stacked bar chart — used by event detail sheet and dashboard card.
 *
 * OI-0119 — five statuses + deficit segment + no_pasture_data CTAs.
 * Status branches: actual | estimated | needs_check | no_animals | no_pasture_data.
 * `estimated` with `deficitKg > 0` renders a red segment atop the stored stack.
 * `hint: 'assumed_full_cover'` emits a small "(Fix cover)" chip beneath the bar.
 *
 * #655 (OI-0295): a day is MEASURED only when `status === 'actual'` and DMI-8's
 * additive `measured` flag is not false (callers that omit the flag behave as
 * `measured = status === 'actual'`). A measured day's label is what the feed
 * checks measured (`storedDmiKg + pastureDmiKg`), never the calculated need;
 * every other day draws as a striped estimate labelled with the calculated
 * need. The scale comes from the drawn stacks so no bar outgrows its number.
 */

import { el } from './dom.js';
import { t } from '../i18n/i18n.js';
import { formatMeasure, shortUnit } from '../utils/units.js';

const COLOR_PASTURE = '#A5C56B';
const COLOR_PASTURE_STRIPED = 'repeating-linear-gradient(45deg, #A5C56B, #A5C56B 4px, #C2DB9B 4px, #C2DB9B 8px)';
const COLOR_STORED = 'var(--color-tan-base)';
const COLOR_STORED_STRIPED = 'repeating-linear-gradient(45deg, var(--color-tan-base), var(--color-tan-base) 4px, var(--color-tan-light) 4px, var(--color-tan-light) 8px)';
const COLOR_DEFICIT = '#E05656';
const COLOR_DEFICIT_STRIPED = 'repeating-linear-gradient(45deg, #E05656, #E05656 4px, #F0A0A0 4px, #F0A0A0 8px)';
const COLOR_GREY_BAR = 'var(--bg3, #eee)';
const COLOR_NEUTRAL_TEXT = 'var(--color-tan-dark)';

/** #655 R4: measured only for status 'actual' unless DMI-8 says `measured: false`. */
function isMeasuredDay(r) {
  return r?.status === 'actual' && r.measured !== false;
}

/** #655 R1: what the bar shows as its number. Measured → hay eaten plus implied pasture (no deficit); else calculated total. */
function consumptionKg(r) {
  if (isMeasuredDay(r)) return (r.storedDmiKg || 0) + (r.pastureDmiKg || 0);
  return r.totalDmiKg || 0;
}

/**
 * Render a 3-day DMI stacked bar chart.
 * @param {Array<{ date: string, label: string, result: { status: string, totalDmiKg?: number, storedDmiKg?: number, pastureDmiKg?: number, deficitKg?: number, reason?: string, pwId?: string, locationId?: string, hint?: string } }>} days - 3 entries, oldest first
 * @param {string} unitSys - 'imperial' or 'metric'
 * @param {object} [opts]
 * @param {boolean} [opts.compact]
 * @param {(reason: string, ctx: { pwId?: string, locationId?: string }) => void} [opts.onNoPastureData] - CTA callback for no_pasture_data + assumed_full_cover.
 * @returns {HTMLElement}
 */
export function renderDmiChart(days, unitSys, opts = {}) {
  const compact = opts.compact ?? false;
  const barHeight = compact ? 80 : 120;

  // Find max drawn stack for scaling (#655 R2): measured days use hay +
  // implied pasture, estimated days keep the calculated total; the deficit
  // segment sits on top inside the same scale so no bar overflows its number.
  let maxKg = 0;
  for (const d of days) {
    const r = d.result || {};
    const dayTotal = consumptionKg(r) + (r.deficitKg || 0);
    if (dayTotal > maxKg) maxKg = dayTotal;
  }
  if (maxKg <= 0) maxKg = 1;

  // OI-0278 S2: values in the farm unit via the shared helper; the unit sits
  // in the "lb DMI today" label (Ua short label), bar labels are numbers only.
  const us = unitSys === 'metric' ? 'metric' : 'imperial';
  const toDisplay = (kg) => formatMeasure(kg, 'weight', { unitSystem: us, unitInHeader: true, decimals: 0 });
  const unit = shortUnit('weight', us);

  // Right-side today value uses the most recent bar that has a total.
  const todayResult = days[days.length - 1]?.result;
  // #655 R1: a measured today shows what the checks measured; an estimate is unchanged.
  const todayMeasured = isMeasuredDay(todayResult);
  const todayShownKg = todayResult ? consumptionKg(todayResult) : 0;
  const todayDmi = todayMeasured || todayShownKg ? toDisplay(todayShownKg) : '\u2014';
  // Hover figures carry the unit ("1,928 lb"); bar lines stay number only.
  const withUnit = (kg) => formatMeasure(kg, 'weight', { unitSystem: us, decimals: 0 });

  const anyDeficit = days.some(d => (d.result?.deficitKg || 0) > 0);

  const barsEl = el('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-end', flex: '1' } });

  for (const d of days) {
    const r = d.result || {};

    // no_animals: blank space at bar height, em-dash label, day label only.
    if (r.status === 'no_animals') {
      barsEl.appendChild(el('div', { style: { flex: '1', textAlign: 'center' } }, [
        el('div', { style: { fontSize: '10px', color: 'var(--text3, #999)', marginBottom: '4px' } }, ['\u2014']),
        el('div', { style: { height: `${barHeight}px` } }),
        el('div', { style: { fontSize: '10px', color: 'var(--text2)', marginTop: '4px' } }, [d.label]),
      ]));
      continue;
    }

    // no_pasture_data: grey short bar + label + CTA link.
    if (r.status === 'no_pasture_data') {
      const reason = r.reason || 'missing_observation';
      const ctaText = reason === 'missing_forage_type' ? 'Set forage type' : 'Add pre-graze';
      const children = [
        el('div', { style: { fontSize: '10px', color: 'var(--text3, #999)', marginBottom: '4px' } }, ['\u2014']),
        el('div', { style: { height: `${barHeight * 0.3}px`, background: COLOR_GREY_BAR, borderRadius: '4px 4px 0 0' } }),
        el('div', { style: { fontSize: '10px', color: 'var(--text2)', marginTop: '4px' } }, [d.label]),
      ];
      if (opts.onNoPastureData) {
        children.push(el('div', {
          style: { fontSize: '9px', color: 'var(--color-teal-base)', cursor: 'pointer', marginTop: '2px' },
          onClick: () => opts.onNoPastureData(reason, { pwId: r.pwId, locationId: r.locationId }),
        }, [ctaText]));
      } else {
        children.push(el('div', { style: { fontSize: '9px', color: 'var(--text2)', marginTop: '2px' } }, [ctaText]));
      }
      barsEl.appendChild(el('div', { style: { flex: '1', textAlign: 'center' } }, children));
      continue;
    }

    // needs_check: legacy fallback. Grey short bar.
    if (r.status === 'needs_check') {
      barsEl.appendChild(el('div', { style: { flex: '1', textAlign: 'center' } }, [
        el('div', { style: { fontSize: '10px', color: 'var(--text3, #999)', marginBottom: '4px' } }, ['\u2014']),
        el('div', { style: { height: `${barHeight * 0.3}px`, background: COLOR_GREY_BAR, borderRadius: '4px 4px 0 0' } }),
        el('div', { style: { fontSize: '10px', color: 'var(--text2)', marginTop: '4px' } }, ['Feed check needed']),
        el('div', { style: { fontSize: '10px', color: 'var(--text2)' } }, [d.label]),
      ]));
      continue;
    }

    // actual | estimated: stacked pasture + stored (+ deficit on top).
    // #655: only a measured day is labelled with its feed-check consumption.
    const measured = isMeasuredDay(r);
    const isEstimated = !measured;
    const pasture = r.pastureDmiKg || 0;
    const stored = r.storedDmiKg || 0;
    const deficit = r.deficitKg || 0;
    const need = r.totalDmiKg || 0;
    const shownKg = consumptionKg(r);
    const totalDisplay = toDisplay(shownKg);
    const deficitDisplay = deficit > 0 ? toDisplay(deficit) : null;

    const pastureH = (pasture / maxKg) * barHeight;
    const storedH = (stored / maxKg) * barHeight;
    const deficitH = (deficit / maxKg) * barHeight;

    const pastureStyle = {
      height: `${pastureH}px`,
      background: isEstimated ? COLOR_PASTURE_STRIPED : COLOR_PASTURE,
      borderRadius: deficit > 0 || stored > 0 ? '0' : '4px 4px 0 0',
    };
    const storedStyle = {
      height: `${storedH}px`,
      background: isEstimated ? COLOR_STORED_STRIPED : COLOR_STORED,
      borderRadius: deficit > 0 ? '0' : (pasture > 0 ? '0' : '4px 4px 0 0'),
    };
    const deficitStyle = {
      height: `${deficitH}px`,
      background: isEstimated ? COLOR_DEFICIT_STRIPED : COLOR_DEFICIT,
      borderRadius: '4px 4px 0 0',
    };

    // Stack top-to-bottom: deficit (top) → pasture → stored (bottom).
    // Column is flex-column with justify-content: flex-end (bottom-anchored).
    const stackChildren = [];
    if (deficitH > 0) stackChildren.push(el('div', { style: deficitStyle }));
    if (pastureH > 0) stackChildren.push(el('div', { style: pastureStyle }));
    if (storedH > 0) stackChildren.push(el('div', { style: storedStyle }));
    // Fallback zero-height container to keep layout consistent.
    if (stackChildren.length === 0) stackChildren.push(el('div', { style: { height: '0px' } }));

    const labelText = d.label + (isEstimated ? ` (est.) · ${t('dmi.forecast')}` : ` · ${t('dmi.actual')}`);
    const labelChildren = [labelText];
    if (deficitDisplay) {
      labelChildren.push(' ');
      labelChildren.push(el('span', {
        style: { color: COLOR_DEFICIT, fontWeight: '600' },
      }, [`+${deficitDisplay} deficit`]));
    }

    // #655 R1: measured-day helper lines under the number (neutral tan, not red).
    // Hay above need: label = hay, "+N over target". Grazing day with hay below
    // need: label = hay + implied pasture, "hay N" keeps the measured part visible.
    const helperLines = [];
    if (measured) {
      const overKg = stored - need;
      const overDisplay = overKg > 0 ? toDisplay(overKg) : null;
      if (overDisplay && overDisplay !== '0') {
        helperLines.push(el('div', {
          'data-testid': 'dmi-chart-over-target',
          style: { fontSize: '9px', color: COLOR_NEUTRAL_TEXT, marginBottom: '2px' },
        }, [t('dmi.chartOverTarget', { over: overDisplay })]));
      } else if (pasture > 0 && stored < need) {
        // Design 2026-12-06: hay N only when stored feed is in play that day
        // (delivered on or before the day and measured by a check). `hay 0` is
        // correct then. Omit the line on a pure-pasture day (no stored feed
        // in the window). storedDmiKg > 0 is sufficient; storedInPlay covers
        // the measured-but-zero case. Callers that omit the flag hide the line
        // when stored is 0.
        const storedInPlay = stored > 0 || d.storedInPlay === true || r.storedInPlay === true;
        if (storedInPlay) {
          helperLines.push(el('div', {
            'data-testid': 'dmi-chart-hay-line',
            style: { fontSize: '9px', color: COLOR_NEUTRAL_TEXT, marginBottom: '2px' },
          }, [t('dmi.chartHay', { hay: toDisplay(stored) })]));
        }
      }
    }

    // #655 R5: hover text on each bar column (farm units).
    const hoverText = measured
      ? t(pasture > 0 ? 'dmi.hoverMeasuredPasture' : 'dmi.hoverMeasured', {
        hay: withUnit(stored), target: withUnit(need), pasture: withUnit(pasture),
      })
      : t('dmi.hoverEstimate', { target: withUnit(need) });

    const barContent = [
      el('div', { style: { fontSize: '10px', color: 'var(--text2)', marginBottom: '4px' } }, [totalDisplay]),
      ...helperLines,
      el('div', { style: { display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: `${barHeight}px` } }, stackChildren),
      el('div', { style: { fontSize: '10px', color: 'var(--text2)', marginTop: '4px' } }, labelChildren),
    ];

    // Hint chip (e.g., "(Fix cover)" when cover was null and defaulted to 100).
    if (r.hint === 'assumed_full_cover') {
      const chipProps = {
        style: {
          fontSize: '9px',
          color: 'var(--color-teal-base)',
          marginTop: '2px',
          cursor: opts.onNoPastureData ? 'pointer' : 'default',
        },
      };
      if (opts.onNoPastureData) {
        chipProps.onClick = () => opts.onNoPastureData('assumed_full_cover', { pwId: r.pwId, locationId: r.locationId });
      }
      barContent.push(el('div', chipProps, ['(Fix cover)']));
    }

    barsEl.appendChild(el('div', {
      'data-dmi-date': d.date,
      'data-dmi-status': r.status,
      'data-dmi-measured': measured ? 'true' : 'false',
      title: hoverText,
      style: { flex: '1', textAlign: 'center' },
    }, barContent));
  }

  // Legend — always-on swatches + deficit only when present.
  const legendChildren = [
    el('span', {}, [
      el('span', { style: { display: 'inline-block', width: '8px', height: '8px', background: COLOR_PASTURE, borderRadius: '2px', marginRight: '3px' } }),
      'grazing',
    ]),
    el('span', {}, [
      el('span', { style: { display: 'inline-block', width: '8px', height: '8px', background: COLOR_STORED, borderRadius: '2px', marginRight: '3px' } }),
      'stored',
    ]),
  ];
  if (anyDeficit) {
    legendChildren.push(el('span', {}, [
      el('span', { style: { display: 'inline-block', width: '8px', height: '8px', background: COLOR_DEFICIT, borderRadius: '2px', marginRight: '3px' } }),
      'deficit',
    ]));
  }

  // OI-0279: name any per-class DMI % fallback (one line per distinct note).
  const basisNotes = [...new Set(days.map(d => d.basisNote).filter(Boolean))];
  const rightLabel = el('div', {
    style: { textAlign: 'right', minWidth: compact ? '60px' : '80px', paddingLeft: '8px' },
    ...(basisNotes.length ? { title: basisNotes.join('; '), 'data-testid': 'dmi-chart-basis-note' } : {}),
  }, [
    el('div', { style: { fontSize: compact ? '18px' : '26px', fontWeight: '700', color: 'var(--text)' } }, [todayDmi]),
    el('div', { style: { fontSize: '11px', color: 'var(--text2)' } }, [`${unit} DMI today`]),
    ...(['actual','estimated'].includes(todayResult?.status) ? [el('div', { 'data-testid': 'dmi-today-status', style: { fontSize: '11px', color: 'var(--text2)' } }, [t(todayMeasured ? 'dmi.actual' : 'dmi.forecast')])] : []),
    el('div', { style: { display: 'flex', gap: '8px', marginTop: '6px', fontSize: '10px', flexWrap: 'wrap', justifyContent: 'flex-end' } }, legendChildren),
  ]);

  return el('div', { style: { display: 'flex', alignItems: 'flex-end' } }, [barsEl, rightLabel]);
}
