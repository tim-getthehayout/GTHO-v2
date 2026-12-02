/**
 * @file #540 D — Edit Animal class filter by species (Sc1, brief CALVING_OFFSPRING_DEFAULTS_2026-12-02.md R10).
 * Species known = the selected dam's class species, else the animal's saved class species, else the
 * species of a class picked in this session. Known: non-archived classes of that species, all roles.
 * Unknown (or "Show classes for all species"): every non-archived class grouped by species. The current
 * class always stays listed and selected, labelled when it is off-species or archived. Save guard: a
 * dam/class species mismatch introduced in this session blocks Save; an untouched legacy one warns.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { SPECIES_ORDER } from '../health/calving-defaults.js';

export function attachClassSpeciesFilter({ select, slot, classes, animals, existingAnimal, damSelect, isComposite = () => false }) {
  const byId = new Map((classes || []).map(c => [c.id, c]));
  const animalById = new Map((animals || []).map(a => [a.id, a]));
  const initial = { classId: existingAnimal?.classId || '', damId: existingAnimal?.damId || '' };
  const savedSpecies = existingAnimal?.classId ? byId.get(existingAnimal.classId)?.species ?? null : null;
  let pickedSpecies = null;
  let rendered = false;
  let showAll = false;

  const damSpecies = () => {
    if (isComposite() || !damSelect?.value) return null;
    const dam = animalById.get(damSelect.value);
    return dam?.classId ? byId.get(dam.classId)?.species ?? null : null;
  };
  const knownSpecies = () => damSpecies() || savedSpecies || pickedSpecies || null;

  const message = el('div', { className: 'form-hint', 'data-testid': 'edit-animal-class-species-msg', hidden: true });
  const showAllBtn = el('button', {
    type: 'button', className: 'btn-link btn-xs', 'data-testid': 'edit-animal-class-show-all',
    style: { background: 'none', border: 'none', padding: '0', color: 'var(--green)', cursor: 'pointer', fontSize: '11px' },
    onClick: () => { showAll = true; render(); },
  }, [t('animal.classShowAllSpecies')]);
  if (slot) { slot.appendChild(showAllBtn); slot.appendChild(message); }

  const label = (cls, species) => {
    if (cls.archived) return t('animal.classArchivedLabel', { name: cls.name });
    if (species && cls.species !== species) return t('animal.classOtherSpeciesLabel', { name: cls.name });
    return cls.name;
  };

  function render() {
    const selected = rendered ? (select.value || '') : initial.classId;
    rendered = true;
    const species = showAll ? null : knownSpecies();
    clear(select);
    select.appendChild(el('option', { value: '' }, ['— none —']));
    const current = selected ? byId.get(selected) : null;
    if (species) {
      const list = classes.filter(c => !c.archived && c.species === species);
      if (current && !list.includes(current)) list.unshift(current);
      for (const c of list) select.appendChild(el('option', { value: c.id }, [label(c, species)]));
    } else {
      for (const sp of SPECIES_ORDER) {
        const list = classes.filter(c => c.species === sp && (!c.archived || c === current));
        if (!list.length) continue;
        select.appendChild(el('optgroup', { label: t(`animal.species.${sp}`) },
          list.map(c => el('option', { value: c.id }, [label(c, null)]))));
      }
      const orphan = classes.filter(c => !SPECIES_ORDER.includes(c.species) && (!c.archived || c === current));
      for (const c of orphan) select.appendChild(el('option', { value: c.id }, [label(c, null)]));
    }
    select.value = selected;
    select.dataset.species = species || '';
    syncMessage();
  }

  function check() {
    const dSp = damSpecies();
    const cls = select.value ? byId.get(select.value) : null;
    if (!dSp || !cls || cls.species === dSp) return { error: null, warning: null };
    const introduced = select.value !== initial.classId || (damSelect?.value || '') !== initial.damId;
    return introduced
      ? { error: t('animal.classSpeciesMismatch'), warning: null }
      : { error: null, warning: t('animal.classSpeciesMismatchLegacy') };
  }

  function syncMessage() {
    const { error, warning } = check();
    message.hidden = !error && !warning;
    message.textContent = error || warning || '';
    message.dataset.state = error ? 'error' : (warning ? 'warning' : '');
    message.style.color = error ? 'var(--red, #d33)' : 'var(--amber, #b7791f)';
  }

  select.addEventListener('change', () => {
    if (!knownSpecies() && select.value) pickedSpecies = byId.get(select.value)?.species ?? null;
    render();
  });
  damSelect?.addEventListener('change', render);
  render();
  return { check, render, knownSpecies };
}
