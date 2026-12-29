import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { getAll } from '../../../data/store.js';
import { isAnimalArchived } from '../../cert/certification-helpers.js';
import { openAddAiBullSubDialog } from '../managers/ai-sires-manager.js';

export function buildAnimalSireFields({ existingAnimal, operationId, panel, inputs, allAnimals }) {
  // Sire picker (OI-0099 Class B B1: three modes — Animal in herd / AI bull / None,
  // with an inline Add AI bull sub-dialog). Replaces the legacy freeform `sireTag`
  // input which had no matching entity field and was silently dropped on save.
  //
  // Mutual exclusivity: only one of sireAnimalId / sireAiBullId is populated at a
  // time; the mode controls which FK is written. "None" writes both to null.
  //
  // Semantic note: ai_bulls will effectively hold historical/external non-AI bulls
  // that farmers add inline. The table name is a v1-era artifact; renaming/
  // splitting is a future OI (deferred per OI-0099 spec).
  const sireSelection = {
    mode: existingAnimal?.sireAnimalId ? 'animal'
      : existingAnimal?.sireAiBullId ? 'aiBull'
        : 'none',
    sireAnimalId: existingAnimal?.sireAnimalId || null,
    sireAiBullId: existingAnimal?.sireAiBullId || null,
  };

  const sireModeBar = el('div', {
    'data-testid': 'sire-mode-bar',
    style: { display: 'flex', gap: '4px', marginBottom: '6px' },
  });
  const sireListContainer = el('div', {
    'data-testid': 'sire-list-container',
    style: { maxHeight: '160px', overflowY: 'auto', border: '0.5px solid var(--border)', borderRadius: 'var(--radius)', padding: '4px' },
  });
  const sireSummary = el('div', {
    'data-testid': 'sire-summary',
    style: { fontSize: '11px', color: 'var(--text2)', marginTop: '4px' },
  });

  function listedSires() {
    const list = allAnimals.filter(a => a.sex === 'male' && a.active !== false && a.isBulk !== true && !isAnimalArchived(a));
    if (sireSelection.sireAnimalId && !list.some(a => a.id === sireSelection.sireAnimalId)) {
      const extra = allAnimals.find(a => a.id === sireSelection.sireAnimalId);
      if (extra && extra.sex === 'male' && extra.isBulk !== true) list.push(extra);
    }
    return list;
  }
  function labelForAnimal(a) {
    const tag = a.tagNum ? String(a.tagNum) : '';
    const name = a.name ? String(a.name) : '';
    const label = (tag && name) ? `${tag} \u2014 ${name}` : (tag || name || a.eid || t('animal.unnamed'));
    return a.active === false ? t('health.calvingSireInactive', { name: label }) : label;
  }
  function labelForBull(b) {
    const name = b.name || t('animal.unnamed');
    const tag = b.tag ? ` \u00B7 ${b.tag}` : '';
    const breed = b.breed ? `  [${b.breed}]` : '';
    return `${name}${tag}${breed}`;
  }
  function updateSireSummary() {
    clear(sireSummary);
    if (sireSelection.mode === 'animal' && sireSelection.sireAnimalId) {
      const a = allAnimals.find(x => x.id === sireSelection.sireAnimalId);
      sireSummary.appendChild(el('span', {}, [`Selected: ${a ? labelForAnimal(a) : '(missing)'}`]));
    } else if (sireSelection.mode === 'aiBull' && sireSelection.sireAiBullId) {
      const bulls = getAll('aiBulls');
      const b = bulls.find(x => x.id === sireSelection.sireAiBullId);
      sireSummary.appendChild(el('span', {}, [`Selected: ${b ? labelForBull(b) : '(missing)'}`]));
    } else if (sireSelection.mode === 'none') {
      sireSummary.appendChild(el('span', { style: { fontStyle: 'italic' } }, ['No sire set']));
    } else {
      sireSummary.appendChild(el('span', { style: { fontStyle: 'italic' } }, ['Select a sire below']));
    }
  }

  function renderSirePicker() {
    clear(sireModeBar);
    const modes = [
      { key: 'animal', label: 'Animal in herd' },
      { key: 'aiBull', label: 'AI bull' },
      { key: 'none', label: 'None' },
    ];
    for (const m of modes) {
      const active = sireSelection.mode === m.key;
      sireModeBar.appendChild(el('button', {
        type: 'button',
        className: active ? 'btn btn-teal btn-xs' : 'btn btn-outline btn-xs',
        'data-testid': `sire-mode-${m.key}`,
        onClick: () => {
          // OI-0099: mutual exclusivity — switching mode clears the other FK.
          sireSelection.mode = m.key;
          if (m.key === 'animal') sireSelection.sireAiBullId = null;
          if (m.key === 'aiBull') sireSelection.sireAnimalId = null;
          if (m.key === 'none') {
            sireSelection.sireAnimalId = null;
            sireSelection.sireAiBullId = null;
          }
          renderSirePicker();
        },
      }, [m.label]));
    }

    clear(sireListContainer);
    if (sireSelection.mode === 'animal') {
      const males = listedSires();
      if (!males.length) {
        sireListContainer.appendChild(el('div', {
          style: { fontSize: '12px', color: 'var(--text2)', fontStyle: 'italic', padding: '6px' },
        }, ['No male animals in this operation yet.']));
      } else {
        for (const a of males) {
          const isSel = sireSelection.sireAnimalId === a.id;
          sireListContainer.appendChild(el('div', {
            className: `loc-picker-item${isSel ? ' selected' : ''}`,
            'data-testid': `sire-animal-${a.id}`,
            onClick: () => {
              sireSelection.sireAnimalId = a.id;
              sireSelection.sireAiBullId = null;
              renderSirePicker();
            },
          }, [el('span', {}, [labelForAnimal(a)])]));
        }
      }
    } else if (sireSelection.mode === 'aiBull') {
      // Inline "+ Add AI bull" action at the top of the list.
      sireListContainer.appendChild(el('div', {
        className: 'loc-picker-item',
        'data-testid': 'sire-add-ai-bull',
        style: { color: 'var(--teal)', fontWeight: '500' },
        onClick: () => openAddAiBullSubDialog(operationId, (newBullId) => {
          sireSelection.sireAiBullId = newBullId;
          sireSelection.sireAnimalId = null;
          renderSirePicker();
        }),
      }, [el('span', {}, ['+ Add AI bull'])]));

      const bulls = getAll('aiBulls').filter(b => b.operationId === operationId && !b.archived);
      if (!bulls.length) {
        sireListContainer.appendChild(el('div', {
          style: { fontSize: '12px', color: 'var(--text2)', fontStyle: 'italic', padding: '6px' },
        }, ['No AI bulls on file. Use + Add AI bull above.']));
      } else {
        for (const b of bulls) {
          const isSel = sireSelection.sireAiBullId === b.id;
          sireListContainer.appendChild(el('div', {
            className: `loc-picker-item${isSel ? ' selected' : ''}`,
            'data-testid': `sire-ai-bull-${b.id}`,
            onClick: () => {
              sireSelection.sireAiBullId = b.id;
              sireSelection.sireAnimalId = null;
              renderSirePicker();
            },
          }, [el('span', {}, [labelForBull(b)])]));
        }
      }
    } else {
      sireListContainer.appendChild(el('div', {
        style: { fontSize: '12px', color: 'var(--text2)', fontStyle: 'italic', padding: '6px' },
      }, ['No sire will be saved on this animal.']));
    }

    updateSireSummary();
  }
  renderSirePicker();

  // Shim the picker output to the `inputs.*` accessor pattern saveAnimal reads.
  inputs.sireAnimalId = { get value() { return sireSelection.mode === 'animal' ? (sireSelection.sireAnimalId || '') : ''; } };
  inputs.sireAiBullId = { get value() { return sireSelection.mode === 'aiBull' ? (sireSelection.sireAiBullId || '') : ''; } };

  const sireRow = el('div', { className: 'field', 'data-testid': 'sire-picker' }, [
    el('label', {}, ['Sire']),
    sireModeBar,
    sireListContainer,
    sireSummary,
  ]);
  panel.appendChild(sireRow);

  return { sireRow };
}
