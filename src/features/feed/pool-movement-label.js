/** Farmer words for a pool transfer row. */
import { t } from '../../i18n/i18n.js';

/** "moved in" / "moved out", or "" for any other kind. */
export function poolMovementWord(kind) {
  if (kind === 'pool_carry') return t('pool.movedIn');
  if (kind === 'pool_removal') return t('pool.movedOut');
  return '';
}
