/**
 * Pure helpers for the Chronicle screen's sidebar tab and theme
 * (chronicle-screen.mjs, player-notebook.mjs). Pinned by
 * tools/test-chronicle-screen.mjs.
 */

/** How far the title row moves, in pixels, before a press becomes a drag. */
export const PULL_START = 6;

/**
 * What the sidebar showed before the screen came up, so × puts it back: the
 * tab that was open, and whether the sidebar was folded away.
 * @param {{expanded?: boolean, tabGroups?: {primary?: string}}|null} sidebar
 * @param {string} name - the screen tab's key
 * @param {{tab: string, folded: boolean}} last - what was noted before
 * @returns {{tab: string, folded: boolean}}
 */
export function sidebarBefore(sidebar, name, last) {
  const tab = sidebar?.tabGroups?.primary;
  const folded = sidebar?.expanded === false;
  if (tab && tab !== name) return { tab, folded };
  // Already on the screen's tab: unfolding it is the only news.
  return folded ? { ...last, folded } : last;
}

/**
 * Where the window goes when the title row is let go over the table: under
 * the pointer as it was held, and wholly on screen.
 * @param {{x: number, y: number}} at - the pointer
 * @param {{x: number, y: number}} grip - where in the title row it was held
 * @param {{width: number, height: number}} size - the window's size
 * @param {{width: number, height: number}} view - the browser window
 * @returns {{left: number, top: number, width: number, height: number}}
 */
export function dropPlace(at, grip, size, view) {
  const width = Math.round(Math.min(size.width, view.width));
  const height = Math.round(Math.min(size.height, view.height));
  const keep = (v, room) => Math.round(Math.max(0, Math.min(v, room)));
  return {
    left: keep(at.x - Math.min(grip.x, width), view.width - width),
    top: keep(at.y - grip.y, view.height - height),
    width,
    height,
  };
}

/**
 * Sidebar.TABS with the screen's tab placed right after Combat, as the
 * signed layout puts it. Foundry draws the tabs in key order, so the object
 * is rebuilt; without a Combat tab the screen's goes last.
 * @param {Record<string, object>} tabs - Sidebar.TABS as it stands
 * @param {string} name - the screen tab's key
 * @param {object} entry - its descriptor
 * @returns {Record<string, object>}
 */
export function tabsWithScreen(tabs, name, entry) {
  const entries = Object.entries(tabs).filter(([k]) => k !== name);
  const at = entries.findIndex(([k]) => k === 'combat');
  entries.splice(at < 0 ? entries.length : at + 1, 0, [name, entry]);
  return Object.fromEntries(entries);
}

/**
 * Whether the Foundry box an element sits in is dark. v13+ marks the body
 * and each themed window theme-dark or theme-light, and the nearest wins, as
 * it does for the --cs-* colours; v12 has a dark sidebar and light windows.
 * @param {{closest?: Function}|null} el
 * @returns {boolean}
 */
export function foundryIsDark(el) {
  const themed = el?.closest?.('.theme-dark, .theme-light');
  if (themed) return themed.classList.contains('theme-dark');
  return Boolean(el?.closest?.('#sidebar'));
}
