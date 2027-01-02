/**
 * Moves on the board: the leaps, charges, roars, summons and big villain
 * moments that no spell, blow or level 1 look draws. Which move an ability
 * plays, which pick wins, and how long each lasts. No Foundry and no drawing
 * here, so tools/test-move-fx.mjs runs all of it. The pieces are
 * _move-fx-parts.mjs, the moves _move-fx-plays.mjs; move-fx.mjs plays them.
 *
 * A move never takes the place of a look that already plays: it is asked
 * only for an ability that would show nothing, and for holy and sonic
 * damage, which otherwise borrow lightning. Picks follow the order the other
 * looks use, under the key `move` beside `spell` and `blow`.
 */

import { abilityLookKey, offered } from './_condition-variants.mjs';

/** Every move a pick may name. */
export const MOVES = Object.freeze(['leap', 'charge', 'burrow', 'wave', 'guard', 'roar', 'rise', 'mob', 'shadow', 'window']);
/** The moves that follow the user's own token, so they wait for it to be moved. */
export const TRAVEL_MOVES = Object.freeze(['leap', 'charge', 'burrow']);
/** The moves drawn on the user alone; the rest need a target. */
export const OWN_MOVES = Object.freeze(['roar', 'rise', 'wave']);
/** The key a move pick is kept under in a look map. */
export const MOVE_KEY = 'move';

/** A pick that says to draw no move at all. */
export const NO_MOVE = 'none';
/** How an enemy can go when a hero drops it (endings.mjs). */
export const ENDINGS = Object.freeze(['stone', 'under', 'ash']);

/** How long each move plays, in seconds. */
export const MOVE_LENGTH = Object.freeze({ stone: 2.9, under: 3, ash: 3, land: 2.4, swing: 2.6, made: 3.3, together: 3.6, leap: 2.6, charge: 2.8, burrow: 3.3, wave: 2.6, guard: 2.9, roar: 2.8, rise: 3.2, mob: 2.4, shadow: 3.8, window: 3.3 });

/** Words in an ability's name that say what its user does, first match winning. */
const NAME_WORDS = [
  ['burrow', /\bburrow\w*|\btunnel\w*/i],
  ['charge', /\bcharg(?:e|es|ing)\b|\brush(?:es|ing)?\b|\btrampl\w*|\bstamped\w*|\bbarrel\w*|\boverrun\b/i],
  ['leap', /\bleap\w*|\bjump\w*|\bpounc\w*|\bdiv(?:e|es|ing)\b|\bvault\w*|\bbound\b|\bswoop\w*|\bflight\b|\bhop\b/i],
  ['roar', /\broar\w*|\bhowl\w*|\bscream\w*|\bshriek\w*|\bbellow\w*|\bwail\w*|\bscreech\w*|\bshout\w*/i],
  ['rise', /\bsummon(?:s|ing)?\b|\bconjur\w*|\braise\w*|\brise\b|\barise\b|\bspawn\w*|\bcall(?:s|ed)? (?:forth|up)\b|\breinforcements?\b/i],
];

/** Words in an ability's text, read only when its name says nothing. */
const TEXT_WORDS = [
  ['burrow', /\bburrows\b/i],
  ['charge', /\buses? the charge (?:main )?action\b/i],
  ['leap', /\b(?:jumps?|leaps?) (?:up to|into|onto|over|toward)\b/i],
  ['roar', /\bsonic damage\b|\b(?:lets? out|gives?|looses?) a (?:\w+ )?(?:roar|howl|scream|shriek|bellow)\b/i],
  ['rise', /\bsummons? (?:a|an|one|two|three|four|five|six|\d+|up to)\b|\bappears? in (?:an )?unoccupied\b/i],
];

/** What a reaction that steps between someone and a blow does to it. */
const SHIELDS = /\b(?:half|halv\w*|reduc\w*|intercept\w*|instead|new target|becomes the target|takes? the damage)\b/i;

/** A burst that goes through the floor says so; any other stays unseen rather than be given the wrong picture. */
const QUAKES = /\b(?:earth\w*|(?:earth|sea)?quak\w*|tremors?|shockwaves?|shock waves?|stomp\w*|ground (?:shakes?|splits?|cracks?|erupts?|ripples?)|slams? (?:\w+ ){0,4}(?:ground|floor|earth)|ripples?|seismic|fissure\w*|crag)\b/i;

const named = (words, s) => words.find(([, re]) => re.test(String(s ?? '')))?.[0] ?? null;

/**
 * The move an ability plays, or null. The caller asks only when nothing else
 * would play, or when the spell it found is borrowed (`borrowed`).
 * @param {object} info
 * @param {unknown} [info.name]
 * @param {unknown} [info.text]  abilityText's words
 * @param {unknown} [info.distanceType]
 * @param {unknown[]} [info.damageTypes]
 * @param {unknown} [info.type]  Draw Steel's ability type: main, maneuver, triggered, villain
 * @param {boolean} [info.onAlly]  the card names an ally as a target
 * @returns {string|null}
 */
export function moveFor({ name = '', text = '', distanceType, damageTypes = [], type, onAlly = false } = {}) {
  const byName = named(NAME_WORDS, name);
  if (byName) return byName;
  if (damageTypes[0] === 'sonic') return 'roar';
  if (damageTypes[0] === 'holy') return 'window';
  if (String(type) === 'villain') return 'shadow';
  const words = String(text ?? '');
  if (/trigger/i.test(String(type)) && onAlly && SHIELDS.test(words)) return 'guard';
  const byText = named(TEXT_WORDS, words);
  if (byText) return byText;
  return String(distanceType) === 'burst' && /\bdamage\b/i.test(words) && QUAKES.test(`${name} ${words}`) ? 'wave' : null;
}

/** Whether the spell guessed for these damage types is another element standing in: holy and sonic have none of their own. */
export function borrowed(damageTypes = []) {
  return damageTypes[0] === 'holy' || damageTypes[0] === 'sonic';
}

/**
 * The move an ability plays once every choice has had its say: the campaign's
 * pick for this ability, then the user's own (a hero's only when the campaign
 * offers it). A pick may give a move to an ability that guesses none.
 * @param {string|null} base
 * @param {object} [from]
 * @param {unknown[]} [from.abilityNames]
 * @param {{looks?: object|null, hero?: boolean}|null} [from.caster]
 * @param {object|null} [from.campaign]  Chronicle's `effect_looks`
 * @returns {{move: string|null, picked: boolean}} picked: someone chose it, so it outranks a guessed look
 */
export function pickMove(base, { abilityNames = [], caster = null, campaign = null } = {}) {
  const out = { move: MOVES.includes(base) ? base : null, picked: false };
  const take = (v) => { if (MOVES.includes(v)) { out.move = v; out.picked = true; } else if (v === NO_MOVE) { out.move = null; out.picked = false; } };
  const keys = abilityNames.map(abilityLookKey).filter(Boolean);
  for (const key of keys) take(campaign?.abilities?.[key]?.[MOVE_KEY]);
  const own = caster?.looks && typeof caster.looks === 'object' ? caster.looks : null;
  if (own) {
    for (const key of keys) {
      const v = own[key]?.[MOVE_KEY];
      if (MOVES.includes(v) && (!caster.hero || offered(campaign, MOVE_KEY, v))) take(v);
    }
  }
  return out;
}

/**
 * The squares a minion's squad strikes from: each on its own side of the
 * target, a beat apart. Angles in radians, for `count` tokens.
 */
export function mobBeats(count) {
  return Array.from({ length: count }, (_, i) => 0.5 + i * Math.min(0.12, 0.7 / Math.max(1, count)));
}

/**
 * A clear place beside the user for something to be called up: the first
 * square round it that no token seen stands on, or the nearest side if all
 * are taken. Lengths are grid squares.
 * @param {{x: number, y: number, r: number}} a
 * @param {{x: number, y: number, r: number}[]} others
 */
export function clearSpot(a, others) {
  const d = a.r + 1.05;
  const spots = [Math.PI, 0, Math.PI / 2, -Math.PI / 2, 2.36, 0.79, -2.36, -0.79].map((g) => ({ x: a.x + Math.cos(g) * d, y: a.y + Math.sin(g) * d }));
  return spots.find((s) => others.every((o) => Math.hypot(o.x - s.x, o.y - s.y) > o.r + 0.5)) ?? spots[0];
}
