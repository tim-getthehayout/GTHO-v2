/**
 * @file #516 Rc1 — the lock hook Recast reads. Slice 3 (plan month locks,
 * Le1 + Os1) registers the real check; until then nothing is locked, so this
 * answers false for every line. Recast never touches a line this reports as
 * locked, and the preview shows it as "locked".
 */
let lockCheck = () => false;

/** True when the line's month is locked (slice 3). Nothing is locked yet. */
export function isPlanLineLocked(line) {
  return !!lockCheck(line);
}

/**
 * Slice 3 registers `(line) => boolean`. Returns a function that restores the
 * previous check (tests use it so no lock leaks between cases).
 */
export function setPlanLineLockCheck(fn) {
  const previous = lockCheck;
  lockCheck = typeof fn === 'function' ? fn : () => false;
  return () => { lockCheck = previous; };
}
