/**
 * @file Viewport layout. The app's desktop chrome (sidebar, etc.) starts at
 * 900px (`min-width: 900px` in main.css). Screens that branch on desktop vs
 * phone use the same breakpoint.
 */
export const DESKTOP_MIN_WIDTH = 900;

/** True when the viewport is at the desktop breakpoint (sidebar visible). */
export function isDesktopLayout(win = globalThis) {
  return (win.innerWidth ?? 0) >= DESKTOP_MIN_WIDTH;
}
