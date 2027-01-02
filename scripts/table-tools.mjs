/**
 * Chronicle Sync - the way into Table tools
 *
 * The one screen holds everything Table tools does, so the window's own files
 * are fetched only when that screen could not run and somebody asks for it.
 */

/**
 * @param {() => import('./api-client.mjs').ChronicleAPI|null} getApi
 * @param {string} [tab] - a tab to land on, such as `trackers` or `waiting`
 */
export async function openTableTools(getApi, tab = '') {
  const { openDMScreen } = await import('./dm-screen.mjs');
  openDMScreen(getApi, { tab });
}
