/**
 * The abilities whose look was chosen by name. Chronicle keeps that list
 * (hero_styles.js, vendored) and previews from it on a hero's Effects tab;
 * the board reads the same copy so the two agree. An ability not on it is
 * read by its words (level1For, spellFor, blowFor). No Foundry here, so
 * tools/test-spell-fx-named.mjs runs all of it.
 */

import { lookOf } from '../vendor/chronicle/hero_styles.js';
import { abilityLookKey, offered } from './_condition-variants.mjs';
import { BLOWS, BLOW_KEY } from './_spell-fx-blow.mjs';
import { LEVEL1_LOOKS } from './_spell-fx-level1.mjs';
import { SPELL_KEY, parseSpellPick } from './_spell-fx.mjs';

/** The kinds of pick that replace a listed look, and which values are real ones (a typo is passed over). */
const INSTEAD = [[SPELL_KEY, (v) => !!parseSpellPick(v)], [BLOW_KEY, (v) => BLOWS.includes(v)]];

/**
 * The look Chronicle's list names for an ability, or null when it names none.
 * Someone who picked a spell or a blow for this very ability chose against
 * the list, so their pick stands.
 * @param {unknown} name
 * @param {object} [from]
 * @param {{looks?: object|null, hero?: boolean}|null} [from.caster]
 * @param {object|null} [from.campaign]  Chronicle's `effect_looks`
 * @returns {string|null}
 */
export function namedLook(name, { caster = null, campaign = null } = {}) {
  // Asked by name alone, lookOf answers only from the list.
  const look = lookOf({ name });
  if (!LEVEL1_LOOKS.includes(look)) return null;
  const key = abilityLookKey(name);
  const theirs = campaign?.abilities?.[key];
  const own = caster?.looks?.[key];
  const picked = INSTEAD.some(([k, real]) => real(theirs?.[k])
    || (real(own?.[k]) && (!caster.hero || offered(campaign, k, own[k]))));
  return picked ? null : look;
}
