/**
 * @file #526 L1 + W1 + P1: the one layer picker (Normal / Pasture heat / Bale-grazing top 10 / Bale-grazed #533 /
 * Imported fertility, OI-0306),
 * the date range (heat layers only) and the legend. Compact on the phone (CSS); no innerHTML.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { legendModel } from './heat-layer.js';
import { baleFedLegendModel } from './bale-fed-layer.js';
import { importedLegendModel } from './imported-layer.js';

const LAYER_LABEL = {
  normal: 'map.heat.normal', heat: 'map.heat.pasture', bale: 'map.heat.bale', bale_fed: 'map.heat.baleFed', imported: 'map.heat.imported',
};
/** Layers with a narrow-width label (CSS shows it under 420 px). */
const SHORT_LABEL = { bale: 'map.heat.baleShort', bale_fed: 'map.heat.baleFedShort', imported: 'map.heat.importedShort' };

function tierStrip(items) {
  const strip = el('span', { className: 'farm-map-heat-tiers', 'data-testid': 'map-legend-tiers' });
  for (const item of items) {
    const chipClass = item.outline
      ? 'farm-map-heat-tier-chip farm-map-heat-chip-outline'
      : 'farm-map-heat-tier-chip nnf-legend-' + item.tier;
    strip.appendChild(el('span', {
      className: 'farm-map-heat-tier',
      'data-testid': 'map-legend-tier',
      'data-tier': item.tier,
    }, [
      el('i', { className: chipClass }),
      el('span', { className: 'farm-map-heat-tier-label' }, [item.label]),
    ]));
  }
  return strip;
}

/**
 * @param {{ layer: string, onLayer: (layer: string) => void, onRange: (start: string, end: string) => void,
 *   onReset: () => void }} opts
 * @returns {{ root: HTMLElement, update: (state: { layer: string, range: { start: string, end: string }, heat: object|null, unitSystem?: string }) => void }}
 */
export function createHeatControls({ layer, onLayer, onRange, onReset }) {
  const root = el('div', { className: 'farm-map-heat', 'data-testid': 'map-heat-controls' });
  const picker = el('div', {
    className: 'farm-map-heat-picker', role: 'group', 'aria-label': t('map.heat.layerLabel'), 'data-testid': 'map-layer-picker',
  });
  const buttons = {};
  for (const key of ['normal', 'heat', 'bale', 'bale_fed', 'imported']) {
    buttons[key] = el('button', {
      type: 'button',
      className: 'btn btn-outline btn-sm farm-map-heat-btn',
      'data-testid': `map-layer-${key}`,
      'aria-pressed': key === layer ? 'true' : 'false',
      onClick: () => onLayer(key),
    }, SHORT_LABEL[key]
      // Rule 9: under 420 px wide the short label shows (CSS); the full name stays the accessible name.
      // #533: Bale-grazed uses the same mechanism ("Bale days" on a phone).
      ? [el('span', { className: 'farm-map-heat-btn-long' }, [t(LAYER_LABEL[key])]), el('span', { className: 'farm-map-heat-btn-short' }, [t(SHORT_LABEL[key])])]
      : [t(LAYER_LABEL[key])]);
    if (SHORT_LABEL[key]) buttons[key].setAttribute('aria-label', t(LAYER_LABEL[key]));
    picker.appendChild(buttons[key]);
  }
  const startInput = el('input', {
    type: 'date', className: 'farm-map-heat-date', 'data-testid': 'map-range-start', 'aria-label': t('map.heat.rangeStart'),
    onChange: (e) => onRange(e.target.value, endInput.value),
  });
  const endInput = el('input', {
    type: 'date', className: 'farm-map-heat-date', 'data-testid': 'map-range-end', 'aria-label': t('map.heat.rangeEnd'),
    onChange: (e) => onRange(startInput.value, e.target.value),
  });
  const reset = el('button', {
    type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'map-range-reset', onClick: () => onReset(),
  }, [t('map.heat.resetRange')]);
  const range = el('div', { className: 'farm-map-heat-range', 'data-testid': 'map-range' }, [
    el('label', { className: 'farm-map-heat-label' }, [el('span', { className: 'farm-map-heat-label-text' }, [t('map.heat.rangeStart')]), startInput]),
    el('label', { className: 'farm-map-heat-label' }, [el('span', { className: 'farm-map-heat-label-text' }, [t('map.heat.rangeEnd')]), endInput]),
    reset,
  ]);
  const message = el('div', { className: 'farm-map-heat-message', 'data-testid': 'map-heat-message', role: 'status' });
  const legend = el('div', { className: 'farm-map-heat-legend', 'data-testid': 'map-heat-legend' });
  root.appendChild(picker);
  root.appendChild(range);
  root.appendChild(message);
  root.appendChild(legend);

  function update({ layer: current, range: win, heat, unitSystem }) {
    for (const [key, b] of Object.entries(buttons)) b.setAttribute('aria-pressed', key === current ? 'true' : 'false');
    const isHeat = current !== 'normal';
    range.hidden = !isHeat;
    legend.hidden = !isHeat;
    if (startInput.value !== win.start) startInput.value = win.start;
    if (endInput.value !== win.end) endInput.value = win.end;
    // Reset only matters once the range was customised.
    reset.disabled = !!win.isDefault;
    message.textContent = '';
    clear(legend);
    if (!isHeat || !heat) return;
    if (heat.emptyRange) { message.textContent = t('map.heat.emptyRange'); return; }
    const imported = current === 'imported';
    if (current !== 'bale_fed' && !imported && !heat.knownCount) message.textContent = t('map.heat.noneKnown');
    const model = current === 'bale_fed' ? baleFedLegendModel(heat)
      : (imported ? importedLegendModel(heat, unitSystem) : legendModel(current, heat, unitSystem));
    // OI-0306: the Imported fertility unit line is its own sentence (brief §6).
    if (model.unit) legend.appendChild(el('span', { className: 'farm-map-heat-unit' }, [imported ? model.unit : t('map.heat.legendUnit', { unit: model.unit })]));
    if (model.diverging) {
      legend.appendChild(el('span', { className: 'farm-map-heat-diverging', 'data-testid': 'map-legend-diverging' }, [
        el('span', { 'data-testid': 'map-legend-loss' }, [model.loss]),
        el('span', { className: 'farm-map-heat-diverging-bar', 'data-testid': 'map-legend-bar' }),
        el('span', { 'data-testid': 'map-legend-gain' }, [model.gain]),
        el('span', { className: 'farm-map-heat-diverging-zero', 'data-testid': 'map-legend-zero' }, [model.zero]),
      ]));
    }
    if (model.tiers) {
      legend.appendChild(tierStrip(model.items));
    } else {
      if (model.high) legend.appendChild(el('span', { className: 'farm-map-heat-end', 'data-testid': 'map-legend-high' }, [model.high]));
      for (const item of model.items) {
        legend.appendChild(el('span', { className: 'farm-map-heat-swatch', 'data-testid': 'map-legend-item' }, [
          item.outline
            ? el('i', { className: 'farm-map-heat-chip farm-map-heat-chip-outline' })
            : el('i', { className: 'farm-map-heat-chip', style: { background: item.color } }),
          item.label ? el('span', { className: 'farm-map-heat-swatch-label' }, [item.label]) : '',
        ].filter(Boolean)));
      }
      if (model.low) legend.appendChild(el('span', { className: 'farm-map-heat-end', 'data-testid': 'map-legend-low' }, [model.low]));
    }
    if (model.caption) legend.appendChild(el('span', { className: 'farm-map-heat-caption', 'data-testid': 'map-legend-caption' }, [model.caption]));
    if (current === 'heat' || current === 'bale' || imported) {
      legend.appendChild(el('span', { className: 'farm-map-heat-swatch', 'data-testid': 'map-legend-nodata' }, [
        el('i', { className: 'farm-map-heat-chip farm-map-heat-chip-nodata' }),
        el('span', { className: 'farm-map-heat-swatch-label' }, [t('map.heat.legendNoData')]),
      ]));
    }
  }

  return { root, update };
}
