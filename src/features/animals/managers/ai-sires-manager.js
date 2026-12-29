import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { Sheet } from '../../../ui/sheet.js';
import { getAll, add, remove } from '../../../data/store.js';
import * as AiBullEntity from '../../../entities/ai-bull.js';

// ─── AI Sires Manager Sheet ────────────────────────────────────────────

export function openAISiresManager(operationId) {
  const wrapId = 'manage-ai-bulls-wrap';
  if (!document.getElementById(wrapId)) {
    document.body.appendChild(el('div', { className: 'sheet-wrap', id: wrapId, style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => siresSheet?.close() }),
      el('div', { className: 'sheet-panel', id: 'manage-ai-bulls-panel', style: { maxHeight: 'min(90dvh, 90vh)', overflowY: 'auto' } }),
    ]));
  }
  let siresSheet = new Sheet(wrapId);
  const panel = document.getElementById('manage-ai-bulls-panel');
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));

  panel.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' } }, [
    el('div', { style: { fontSize: '16px', fontWeight: '600' } }, ['AI sires']),
    el('button', { className: 'btn btn-outline btn-xs', onClick: () => siresSheet.close() }, ['Done']),
  ]));
  panel.appendChild(el('div', { style: { fontSize: '13px', color: 'var(--text2)', marginBottom: '12px' } }, [t('manualEntry.sireReferenceHint')]));

  const bullsList = el('div', { style: { marginBottom: '12px' } });
  function renderBullsList() {
    clear(bullsList);
    const bulls = getAll('aiBulls');
    for (const b of bulls) {
      bullsList.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderBottom: '0.5px solid var(--border)' } }, [
        el('div', {}, [
          el('div', { style: { fontSize: '13px', fontWeight: '600' } }, [
            b.name, b.regNum ? el('span', { style: { fontSize: '11px', color: 'var(--text2)', marginLeft: '6px' } }, [b.regNum]) : null,
          ].filter(Boolean)),
          (b.breed || b.epds) ? el('div', { style: { fontSize: '11px', color: 'var(--text2)' } }, [[b.breed, b.epds].filter(Boolean).join(' \u00B7 ')]) : null,
        ].filter(Boolean)),
        el('button', { style: { border: 'none', background: 'transparent', color: 'var(--text2)', cursor: 'pointer', fontSize: '16px' }, onClick: () => { remove('aiBulls', b.id, 'ai_bulls'); renderBullsList(); } }, ['\u00D7']),
      ]));
    }
  }
  renderBullsList();
  panel.appendChild(bullsList);
  panel.appendChild(el('div', { className: 'div' }));
  panel.appendChild(el('div', { style: { fontSize: '13px', fontWeight: '600', marginBottom: '8px' } }, ['Add sire']));

  const sireStatus = el('div', { className: 'auth-error', 'data-testid': 'ai-manager-status' });
  panel.appendChild(sireStatus);
  const sInputs = {};
  sInputs.name = el('input', { 'data-testid': 'ai-manager-name', type: 'text', placeholder: 'e.g. Connealy Confidence' });
  sInputs.reg = el('input', { 'data-testid': 'ai-manager-reg', type: 'text', placeholder: 'e.g. 17760326' });
  sInputs.breed = el('input', { 'data-testid': 'ai-manager-breed', type: 'text', placeholder: 'e.g. Angus' });
  sInputs.epds = el('input', { 'data-testid': 'ai-manager-epds', type: 'text', placeholder: 'e.g. CE+8 BW-1.2 WW+68' });

  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [el('label', {}, ['Sire name *']), sInputs.name]),
    el('div', { className: 'field' }, [el('label', {}, ['Reg #']), sInputs.reg]),
  ]));
  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [el('label', {}, ['Breed']), sInputs.breed]),
    el('div', { className: 'field' }, [el('label', {}, ['EPDs']), sInputs.epds]),
  ]));

  panel.appendChild(el('button', { className: 'btn btn-green btn-sm', style: { width: 'auto', padding: '10px 20px' }, onClick: () => {
    const name = sInputs.name.value.trim();
    if (!name) return;
    clear(sireStatus);
    try {
      const rec = AiBullEntity.create({ operationId, name, regNum: sInputs.reg.value.trim() || null, breed: sInputs.breed.value.trim() || null, epds: sInputs.epds.value.trim() || null });
      add('aiBulls', rec, AiBullEntity.validate, AiBullEntity.toSupabaseShape, 'ai_bulls');
    } catch (error) { sireStatus.textContent = error.message; return; }
    sInputs.name.value = ''; sInputs.reg.value = ''; sInputs.breed.value = ''; sInputs.epds.value = '';
    renderBullsList();
  } }, ['Add sire']));

  siresSheet.open();
}

export function openAddAiBullSubDialog(operationId, onSelected) {
  const overlay = el('div', {
    'data-testid': 'add-ai-bull-overlay',
    style: {
      position: 'fixed', top: '0', left: '0', right: '0', bottom: '0',
      background: 'rgba(0,0,0,0.5)', zIndex: '320',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    },
  });
  const card = el('div', { className: 'card', style: { padding: 'var(--space-5)', maxWidth: '380px', width: '90%' } });

  card.appendChild(el('div', { style: { fontSize: '16px', fontWeight: '600', marginBottom: 'var(--space-3)' } }, ['Add AI bull']));

  const nameInput = el('input', { type: 'text', placeholder: 'Name (required)', 'data-testid': 'add-ai-bull-name' });
  const tagInput = el('input', { type: 'text', placeholder: 'Tag (optional)', 'data-testid': 'add-ai-bull-tag' });
  const breedInput = el('input', { type: 'text', placeholder: 'Breed (optional)', 'data-testid': 'add-ai-bull-breed' });

  card.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Name']), nameInput]));
  card.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Tag']), tagInput]));
  card.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Breed']), breedInput]));

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'add-ai-bull-status' });
  card.appendChild(statusEl);

  card.appendChild(el('div', { className: 'btn-row' }, [
    el('button', {
      className: 'btn btn-green',
      'data-testid': 'add-ai-bull-save',
      onClick: () => {
        clear(statusEl);
        const name = nameInput.value.trim();
        if (!name) { statusEl.appendChild(el('span', {}, ['Name is required'])); return; }
        try {
          const rec = AiBullEntity.create({
            operationId,
            name,
            tag: tagInput.value.trim() || null,
            breed: breedInput.value.trim() || null,
          });
          add('aiBulls', rec, AiBullEntity.validate, AiBullEntity.toSupabaseShape, 'ai_bulls');
          overlay.remove();
          if (onSelected) onSelected(rec.id);
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
      },
    }, ['Add bull']),
    el('button', {
      className: 'btn btn-outline',
      'data-testid': 'add-ai-bull-cancel',
      onClick: () => overlay.remove(),
    }, ['Cancel']),
  ]));

  overlay.appendChild(card);
  document.body.appendChild(overlay);
  // Focus the name input so the farmer can start typing immediately.
  setTimeout(() => nameInput.focus(), 0);
}
