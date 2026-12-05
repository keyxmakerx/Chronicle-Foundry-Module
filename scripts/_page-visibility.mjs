/**
 * Whether players can open a Chronicle page, from what sync already knows of
 * it or, failing that, its journal's ownership. Anything else counts as hidden: this decides what may be written
 * into documents every player can read. Pure: `tools/test-page-visibility.mjs`.
 */
import { inDmOnlyCategory } from './_dm-only-category.mjs';

/**
 * 'open' (the campaign default or everyone), 'hidden' (private, in a
 * Director-only category, or a visibility not recognised) or 'custom' (grants
 * decide, which only the page's journal records).
 * @param {object|null} entity
 * @param {Map<number, object>} [types] categories, for the Director-only mark
 * @returns {'open'|'hidden'|'custom'}
 */
export function pageAccessOf(entity, types) {
  if (!entity || entity.is_private === true || inDmOnlyCategory(entity, types)) return 'hidden';
  const v = entity.visibility;
  if (v === undefined || v === null || v === '' || v === 'default' || v === 'everyone') return 'open';
  return v === 'custom' ? 'custom' : 'hidden';
}

/**
 * @param {'open'|'hidden'|'custom'|undefined} access from `pageAccessOf`; undefined when the page is unknown
 * @param {number|null|undefined} journalDefaultLevel the page's journal's default ownership, when it has one
 * @param {number} observerLevel Foundry's OBSERVER level
 * @returns {boolean}
 */
export function playersCanOpenPage(access, journalDefaultLevel, observerLevel) {
  if (access === 'open') return true;
  if (access === 'hidden') return false;
  // Custom grants, or a page this sync hasn't listed yet (a catch-up connect
  // walks no pages): its journal's ownership is what players can already
  // open, so it decides. No journal means hidden.
  return typeof journalDefaultLevel === 'number' && journalDefaultLevel >= observerLevel;
}
