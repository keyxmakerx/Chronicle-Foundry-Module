/**
 * What a Chronicle mention (`<a data-mention-id>` in page text), a mention of
 * a Foundry scene and any other link inside Chronicle become on screen in
 * Foundry. The saved page keeps Chronicle's own link, so a push
 * sends it back unchanged; only the drawn link is swapped. Its href is a
 * Chronicle path, which inside Foundry would leave the game, so it is never
 * drawn as it is. Pure: `tools/test-mention-links.mjs`.
 */

export const MENTION_SELECTOR = 'a[data-mention-id]';
/** A Foundry scene mentioned in page text, with the scene's id. */
export const SCENE_SELECTOR = 'span[data-type="foundry-scene"][data-scene-id]';
/** Any other link to a page of the Chronicle site, saved as a site path: a note, a rule. */
export const SITE_LINK_SELECTOR = 'a[href^="/campaigns/"]:not([data-mention-id])';

/**
 * The name to show: Chronicle writes "@Name"; Foundry's links carry no "@".
 * @param {string} text
 * @returns {string}
 */
export function mentionLabel(text) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.replace(/^@/, '').trim() || t;
}

/**
 * The Chronicle address for a mention, only on the Chronicle site itself.
 * @param {string|null|undefined} href - as Chronicle saved it, usually a site path
 * @param {string|null|undefined} siteBase - the apiUrl setting
 * @returns {string|null}
 */
export function chronicleMentionUrl(href, siteBase) {
  const base = String(siteBase ?? '').trim().replace(/\/+$/, '');
  const h = String(href ?? '').trim();
  if (!base || !h) return null;
  let site;
  try {
    site = new URL(base);
  } catch {
    return null;
  }
  if (site.protocol !== 'https:' && site.protocol !== 'http:') return null;
  let url;
  try {
    url = h.startsWith('/') && !h.startsWith('//') ? new URL(base + h) : new URL(h);
  } catch {
    return null;
  }
  return url.origin === site.origin ? url.href : null;
}

/**
 * Decide how one mention is drawn for this user.
 * - The mentioned page has a journal here the user may read: a Foundry link to it.
 * - Otherwise, for the GM: a link that opens the page in Chronicle, or the
 *   name as plain text.
 * - Otherwise, for a player: `hiddenLabel` as plain text, never the name,
 *   as Chronicle shows a page the viewer can't open.
 * @param {{id: string, text: string, href?: string|null}} mention
 * @param {object} ctx
 * @param {(entityId: string) => ({id: string, canRead: boolean}|null)} ctx.journalFor
 * @param {boolean} ctx.isGM
 * @param {string|null} [ctx.siteBase]
 * @param {string} [ctx.hiddenLabel] - what a player sees instead of the name
 * @returns {{kind: 'journal', label: string, journalId: string}
 *   | {kind: 'chronicle', label: string, url: string}
 *   | {kind: 'text', label: string}}
 */
export function mentionTarget(mention, { journalFor, isGM, siteBase, hiddenLabel = 'a hidden page' }) {
  const label = mentionLabel(mention?.text);
  const id = String(mention?.id ?? '').trim();
  const journal = id ? journalFor(id) : null;
  if (journal?.canRead) return { kind: 'journal', label, journalId: journal.id };
  if (isGM) {
    const url = chronicleMentionUrl(mention?.href, siteBase);
    if (url) return { kind: 'chronicle', label, url };
    return { kind: 'text', label };
  }
  return { kind: 'text', label: hiddenLabel };
}

/**
 * Decide how a link to another Chronicle page is drawn. Its words are the
 * writer's own, so they stay as they are for everyone; only where it goes
 * changes. A page with a journal here this user may read opens that journal,
 * the GM's other links open Chronicle, and a player, who may have no
 * Chronicle account, reads plain text.
 * @param {string|null|undefined} href
 * @param {{journalFor: Function, isGM: boolean, siteBase?: string|null}} ctx - as in `mentionTarget`
 * @returns {{kind: 'journal', journalId: string}|{kind: 'chronicle', url: string}|{kind: 'text'}}
 */
export function siteLinkTarget(href, { journalFor, isGM, siteBase }) {
  const id = /^\/campaigns\/[^/]+\/entities\/([^/?#]+)/.exec(String(href ?? ''))?.[1];
  const journal = id ? journalFor(id) : null;
  if (journal?.canRead) return { kind: 'journal', journalId: journal.id };
  const url = isGM ? chronicleMentionUrl(href, siteBase) : null;
  return url ? { kind: 'chronicle', url } : { kind: 'text' };
}
