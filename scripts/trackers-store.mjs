/**
 * Chronicle Sync - one way to read the trackers board
 *
 * The DM Screen's tab, the Satchel's tab and the ribbon all read the board
 * here: a GM from Chronicle directly, a player through the active GM's
 * client (trackers-relay.mjs). Nothing is kept; each caller holds its own
 * copy and refreshes on TRACKERS_CHANGED_HOOK.
 */

import { boardModel } from './_tracker-view.mjs';
import { boardErrorFrom } from './_trackers-relay.mjs';
import { askTrackers } from './trackers-relay.mjs';

/**
 * @param {() => import('./api-client.mjs').ChronicleAPI|null} getApi
 * @param {'gm'|'player'} viewer
 * @returns {Promise<{ok: true, groups: object[]}|{ok: false, code: string}>}
 */
export async function loadBoard(getApi, viewer) {
  if (viewer === 'player') {
    const reply = await askTrackers();
    if (!reply.ok) return { ok: false, code: reply.error?.code ?? 'unreachable' };
    return { ok: true, groups: boardModel({ data: reply.data }, { viewer: 'player' }) };
  }
  const api = getApi?.();
  if (!api) return { ok: false, code: 'off' };
  try {
    return { ok: true, groups: boardModel(await api.get('/trackers/board'), { viewer: 'gm' }) };
  } catch (err) {
    return { ok: false, code: boardErrorFrom(err).code };
  }
}
