/**
 * Where a map page's local pins are kept (`_local-pins.mjs` has the rules):
 * shared ones in the page flags, unshared ones in this client's own setting.
 */
import { FLAG_SCOPE, MODULE_ID } from './constants.mjs';
import { splitPins, mergePins, pinsOfPage, withPagePins } from './_local-pins.mjs';

const SETTING = 'gmLocalPins';

const kept = (page) => {
  try {
    return pinsOfPage(game.settings.get(MODULE_ID, SETTING), page.id);
  } catch {
    return [];
  }
};

async function keep(page, pins) {
  await game.settings.set(MODULE_ID, SETTING, withPagePins(game.settings.get(MODULE_ID, SETTING), page.id, pins));
}

/**
 * The pins this user sees on a page: the flag pins players may see, an
 * unshared one left in the flags by an older version only for a GM, and this
 * client's own kept pins.
 * @param {JournalEntryPage} page
 * @param {boolean} isGM
 */
export function pagePins(page, isGM) {
  const flagged = page.getFlag(FLAG_SCOPE, 'pins') || [];
  return mergePins(isGM ? flagged : splitPins(flagged).open, kept(page));
}

/**
 * Save a page's pins: kept-apart ones to this client first, so a failure
 * between the two never leaves one in the flags.
 * @param {JournalEntryPage} page
 * @param {object[]} pins
 */
export async function savePagePins(page, pins) {
  const { open, gmOnly } = splitPins(pins);
  await keep(page, gmOnly);
  await page.setFlag(FLAG_SCOPE, 'pins', open);
}

/**
 * Move an unshared pin an older version left in the page flags to this
 * client's setting, then take it out of the flags. Nothing is deleted: the
 * pin is saved before it leaves the flags.
 * @param {JournalEntryPage} page
 * @returns {Promise<boolean>} whether anything moved
 */
export async function moveUnsharedPinsOut(page) {
  const flagged = page.getFlag(FLAG_SCOPE, 'pins');
  if (!Array.isArray(flagged)) return false;
  const { open, gmOnly } = splitPins(flagged);
  if (!gmOnly.length) return false;
  await keep(page, mergePins(kept(page), gmOnly));
  await page.setFlag(FLAG_SCOPE, 'pins', open);
  return true;
}

/** How many local pins a page has for this user, shared or not. */
export function pageHasPins(page) {
  return pagePins(page, true).length > 0;
}
