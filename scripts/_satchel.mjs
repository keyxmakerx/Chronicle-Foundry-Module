/**
 * Pure helpers for the Satchel window (scripts/satchel.mjs).
 * tools/test-satchel.mjs pins them.
 */

/** The Satchel's tabs, in the order they are drawn. */
export const SATCHEL_TABS = ['notebook', 'quests', 'stash', 'letters', 'crafting', 'cutscenes', 'trackers', 'cards'];

/** A known tab, or the notebook for anything else. */
export function satchelTab(tab) {
  return SATCHEL_TABS.includes(tab) ? tab : 'notebook';
}

/**
 * Whose stash the Stash tab (and whose crafting the Crafting tab) shows: the
 * player's assigned character when it is a synced one they may open, else
 * their first such actor by name, so the choice is the same every time.
 * @param {{character?: object|null}} user
 * @param {object[]} actors
 * @param {{linked: (a: object) => boolean, allowed: (a: object) => boolean}} test
 * @returns {object|null}
 */
export function stashActor(user, actors, { linked, allowed }) {
  const ok = (a) => !!a && linked(a) && allowed(a);
  if (ok(user?.character)) return user.character;
  return (Array.isArray(actors) ? actors : [])
    .filter(ok)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.id).localeCompare(String(b.id)))[0] ?? null;
}

/**
 * Whether the Cut scenes tab is offered: when Chronicle has the add-on on,
 * or when this client already holds a scene it may watch again.
 * @param {{available: boolean, remembered: number}} p
 * @returns {boolean}
 */
export function showCutscenesTab({ available, remembered }) {
  return !!available || remembered > 0;
}

/**
 * Whether the Trackers tab is offered: to players, whose view of the board
 * comes through the GM's client. A GM reads them in Table tools.
 * @param {{isGM: boolean}} user
 * @returns {boolean}
 */
export function showTrackersTab(user) {
  return !user?.isGM;
}
