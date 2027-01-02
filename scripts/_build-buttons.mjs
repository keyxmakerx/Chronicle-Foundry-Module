/**
 * Pure rules for the Actors tab's "Build a monster" and "Build your hero":
 * who sees which, and the Chronicle address each opens. Chronicle checks the
 * person again on its own side; a button here is never a permission.
 * `tools/test-build-buttons.mjs`.
 */
import { usersWithHero } from './_player-hero.mjs';

/**
 * Which button this person gets.
 * @param {object} p
 * @param {boolean} p.isGM
 * @param {boolean} p.connected - the world has a Chronicle address and campaign
 * @param {number|null} [p.creatureTypeId] - Chronicle's creature category, null while creatures don't come in
 * @param {string} [p.heroType] - the actor type of a hero players may make, '' when they can't
 * @param {boolean} [p.linked] - this Foundry user is matched to a campaign member
 * @param {{id: string}} [p.user]
 * @param {Array<object>} [p.actors]
 * @returns {'monster'|'hero'|null}
 */
export function buildKind({ isGM, connected, creatureTypeId = null, heroType = '', linked = false, user = null, actors = [] }) {
  if (!connected) return null;
  if (isGM) return Number.isInteger(creatureTypeId) && creatureTypeId > 0 ? 'monster' : null;
  if (!heroType || !linked || !user?.id) return null;
  return usersWithHero({ actors, users: [user], actorType: heroType }).has(user.id) ? null : 'hero';
}

/**
 * The page the button opens: only ever the saved Chronicle address, with
 * nothing secret in it.
 * @returns {string} '' when there is no usable address
 */
export function buildUrl({ apiUrl, campaignId, kind, creatureTypeId = null }) {
  let base;
  try {
    const u = new URL(String(apiUrl ?? '').trim());
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return '';
    base = `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
  if (!campaignId) return '';
  const campaign = `${base}/campaigns/${encodeURIComponent(campaignId)}`;
  if (kind === 'hero') return `${campaign}/characters/new`;
  if (kind === 'monster' && Number.isInteger(creatureTypeId)) return `${campaign}/entities/new?type=${creatureTypeId}`;
  return '';
}

/**
 * Open the page in its own window with no way back to this one. Opened empty
 * first, because a window opened with `noopener` reports nothing, and a
 * blocked one must be told from an open one.
 * @param {string} url
 * @param {(url: string, name: string, features: string) => Window|null} open
 * @returns {boolean} false when the browser blocked it
 */
export function openAlone(url, open) {
  const win = open('', '_blank', 'popup,width=1200,height=860');
  if (!win) return false;
  win.opener = null;
  win.location.replace(url);
  return true;
}
