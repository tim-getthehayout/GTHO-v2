import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { Sheet } from '../../../ui/sheet.js';
import { getAll, getById, add, remove } from '../../../data/store.js';
import { requireTreatmentCategory } from '../../health/reference-tables.js';
import * as TreatmentTypeEntity from '../../../entities/treatment-type.js';


// ─── Treatments Manager Sheet ───────────────────────────────────────────

export function openTreatmentsManager(operationId) {
  const wrapId = 'manage-treatments-wrap';
  if (!document.getElementById(wrapId)) {
    document.body.appendChild(el('div', { className: 'sheet-wrap', id: wrapId, style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => treatSheet?.close() }),
      el('div', { className: 'sheet-panel', id: 'manage-treatments-panel', style: { maxHeight: 'min(90dvh, 90vh)', overflowY: 'auto' } }),
    ]));
  }
  let treatSheet = new Sheet(wrapId);
  const panel = document.getElementById('manage-treatments-panel');
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));

  panel.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' } }, [
    el('div', { style: { fontSize: '16px', fontWeight: '600' } }, ['Treatment types']),
    el('button', { className: 'btn btn-outline btn-xs', onClick: () => treatSheet.close() }, ['Done']),
  ]));
  panel.appendChild(el('div', { style: { fontSize: '13px', color: 'var(--text2)', marginBottom: '12px' } }, ['Define treatment types used when logging health events.']));

  const typesList = el('div', { style: { marginBottom: '12px' } });
  function renderTypesList() {
    clear(typesList);
    const types = getAll('treatmentTypes');
    for (const tt of types) {
      typesList.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderBottom: '0.5px solid var(--border)' } }, [
        el('div', {}, [
          el('span', { style: { fontSize: '13px', fontWeight: '500' } }, [`\uD83D\uDC89 ${tt.name}`]),
          tt.categoryId ? el('span', { className: 'badge bb', style: { fontSize: '10px', marginLeft: '6px' } }, [getById('treatmentCategories', tt.categoryId)?.name || '—']) : null,
        ].filter(Boolean)),
        el('button', { style: { border: 'none', background: 'transparent', color: 'var(--text2)', cursor: 'pointer', fontSize: '16px', padding: '0 2px' }, onClick: () => { remove('treatmentTypes', tt.id, 'treatment_types'); renderTypesList(); } }, ['\u00D7']),
      ]));
    }
  }
  renderTypesList();
  panel.appendChild(typesList);

  panel.appendChild(el('div', { className: 'div' }));
  panel.appendChild(el('div', { style: { fontSize: '13px', fontWeight: '600', marginBottom: '8px' } }, ['Add treatment type']));

  const ttNameInput = el('input', { 'data-testid': 'treatment-manager-name', type: 'text', placeholder: 'e.g. Vaccinate \u2014 BVD', style: { width: '100%', padding: '9px 10px', border: '0.5px solid var(--border2)', borderRadius: 'var(--radius)', fontSize: '13px', background: 'var(--bg)', boxSizing: 'border-box', fontFamily: 'inherit' } });
  const ttCatSelect = el('select', { 'data-testid': 'treatment-manager-category', style: { height: '100%', padding: '9px 8px', border: '0.5px solid var(--border2)', borderRadius: 'var(--radius)', fontSize: '13px', background: 'var(--bg)', color: 'var(--text)', fontFamily: 'inherit', width: '100%' } }, [
    el('option', { value: '' }, [t('health.typeCategory')]),
    ...getAll('treatmentCategories').filter(category => !category.archived && category.operationId === operationId).map(category => el('option', { value: category.id }, [category.name])),
  ]);
  panel.appendChild(el('div', { style: { display: 'flex', gap: '8px', marginBottom: '8px' } }, [
    el('div', { className: 'field', style: { flex: '2', margin: '0' } }, [ttNameInput]),
    el('div', { className: 'field', style: { flex: '1', margin: '0' } }, [ttCatSelect]),
  ]));

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'treatment-manager-status' });
  panel.appendChild(statusEl);
  panel.appendChild(el('button', { className: 'btn btn-green btn-sm', style: { padding: '10px 16px' }, onClick: () => {
    clear(statusEl);
    try {
      const categoryId = requireTreatmentCategory(ttCatSelect.value, operationId);
      const rec = TreatmentTypeEntity.create({ operationId, name: ttNameInput.value.trim(), categoryId });
      add('treatmentTypes', rec, TreatmentTypeEntity.validate, TreatmentTypeEntity.toSupabaseShape, 'treatment_types');
      ttNameInput.value = '';
      renderTypesList();
    } catch (error) { statusEl.textContent = error.message; }
  } }, ['Add']));

  treatSheet.open();
}
