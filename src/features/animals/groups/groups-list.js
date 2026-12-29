import { el, clear } from '../../../ui/dom.js';
import { getAll, remove, reactivateGroup } from '../../../data/store.js';
import { showArchivedGroups, setShowArchivedGroups } from '../state/animals-state.js';
import { openGroupSheet } from './group-sheet.js';

export function createGroupsList(visit) {
  const { operationId, groupsCard } = visit;

  function renderGroupsList() {
    clear(groupsCard);
    const allGroups = getAll('groups');
    const groups = allGroups.filter(g => !g.archivedAt);
    const archived = allGroups.filter(g => g.archivedAt);

    // Header — Groups title, Show archived toggle, + Add group
    const header = el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '8px', flexWrap: 'wrap' } }, [
      el('div', { className: 'sec', style: { margin: '0' } }, ['Groups']),
      el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
        archived.length ? el('label', {
          'data-testid': 'groups-show-archived-toggle',
          style: { fontSize: '11px', color: 'var(--text2)', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' },
        }, [
          el('input', {
            type: 'checkbox',
            checked: showArchivedGroups,
            onChange: (e) => { setShowArchivedGroups(e.target.checked); renderGroupsList(); },
          }),
          `Show archived (${archived.length})`,
        ]) : null,
        el('button', { className: 'btn btn-green btn-xs', onClick: (e) => { e.stopPropagation(); openGroupSheet(null, operationId); } }, ['+ Add group']),
      ].filter(Boolean)),
    ]);
    groupsCard.appendChild(header);

    // Active group cards live in the Groups filter row (animals-groups-filter).
    // Lower 2-column active grid removed — not duplicated here.


    if (!groups.length) {
      groupsCard.appendChild(el('div', { className: 'empty' }, ['No groups yet. Add one to organize your herd.']));
    }

    // OI-0090 / SP-11 Part 4: archived groups section — shown when Show archived toggle is on.
    if (showArchivedGroups && archived.length) {
      groupsCard.appendChild(el('div', { className: 'sec', style: { marginTop: '14px', marginBottom: '6px', color: 'var(--text2)' } }, ['Archived groups']));
      const eventGws = getAll('eventGroupWindows');
      for (const g of archived) {
        const gwsForGroup = eventGws.filter(w => w.groupId === g.id);
        const eventCount = gwsForGroup.length;
        const lastGw = gwsForGroup.slice().sort((a, b) => (b.dateLeft || b.dateJoined || '').localeCompare(a.dateLeft || a.dateJoined || ''))[0];
        const lastHead = lastGw ? lastGw.headCount : 0;
        const archivedOn = g.archivedAt ? g.archivedAt.slice(0, 10) : '—';
        const deleteDisabled = eventCount > 0;

        groupsCard.appendChild(el('div', {
          'data-testid': `archived-group-row-${g.id}`,
          style: { borderLeft: `3px solid ${g.color || 'var(--text2)'}`, marginBottom: '6px', padding: '10px 12px', opacity: '0.85' },
        }, [
          el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' } }, [
            el('div', {}, [
              el('div', { style: { fontSize: '14px', fontWeight: '600' } }, [
                g.name, ' ',
                el('span', { className: 'badge bb', style: { fontSize: '10px' } }, ['archived']),
              ]),
              el('div', { style: { fontSize: '12px', color: 'var(--text2)', marginTop: '2px' } }, [
                `Archived ${archivedOn}${lastHead ? ` \u00B7 last headcount ${lastHead}` : ''}${eventCount ? ` \u00B7 ${eventCount} event${eventCount === 1 ? '' : 's'}` : ''}`,
              ]),
            ]),
            el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
              el('button', {
                className: 'btn btn-green btn-xs',
                'data-testid': `archived-group-reactivate-${g.id}`,
                onClick: () => { reactivateGroup(g.id); },
              }, ['Reactivate']),
              el('button', {
                className: 'btn btn-outline btn-xs',
                'data-testid': `archived-group-delete-${g.id}`,
                style: {
                  color: deleteDisabled ? 'var(--text2)' : 'var(--red)',
                  borderColor: deleteDisabled ? 'var(--border)' : 'var(--red)',
                  opacity: deleteDisabled ? '0.5' : '1',
                  cursor: deleteDisabled ? 'not-allowed' : 'pointer',
                },
                title: deleteDisabled ? `This group is on ${eventCount} event(s). Archive instead to preserve history.` : '',
                onClick: () => {
                  if (deleteDisabled) return;
                  if (!confirm(`Delete ${g.name}? This cannot be undone.`)) return;
                  remove('groups', g.id, 'groups');
                },
              }, ['Delete']),
            ]),
          ]),
        ]));
      }
    }
  }

  return { renderGroupsList };
}
