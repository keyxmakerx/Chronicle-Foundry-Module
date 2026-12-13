/**
 * Pure helpers for the Chronicle screen's sidebar tab and theme
 * (chronicle-screen.mjs, player-notebook.mjs). Pinned by
 * tools/test-chronicle-screen.mjs.
 */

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
