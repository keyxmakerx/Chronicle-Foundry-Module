/**
 * Moves on the board: the leaps, charges, roars, summons and big villain
 * moments that no spell, blow or level 1 look draws. Which move an ability
 * plays, which pick wins, and how long each lasts. No Foundry and no drawing
 * here, so tools/test-move-fx.mjs runs all of it. The pieces are
 * _move-fx-parts.mjs, the moves _move-fx-plays.mjs; move-fx.mjs plays them.
 *
 * A move never takes the place of a look that already plays: it is asked
 * only for an ability that would show nothing, for holy, sonic, acid and
 * poison damage, which otherwise borrow another element, and for a creature
 * that is a swarm, which has no blade to swing. Picks follow the order the other
 * looks use, under the key `move` beside `spell` and `blow`.
 */

import { abilityLookKey, offered } from './_condition-variants.mjs';

/** Every move a pick may name. */
export const MOVES = Object.freeze(['leap', 'charge', 'burrow', 'wave', 'guard', 'roar', 'rise', 'mob', 'shadow', 'window',
  'aside', 'answer', 'plan', 'song', 'lane', 'cups', 'beast', 'lift', 'sundial', 'drain', 'acid', 'blight', 'maw', 'swarm', 'gale', 'sun1', 'sun2', 'sun3']);
/** The moves drawn in _move-fx-plays-more.mjs. */
export const MORE_MOVES = Object.freeze(MOVES.slice(MOVES.indexOf('aside')));
/** The moves that follow the user's own token, so they wait for it to be moved. */
export const TRAVEL_MOVES = Object.freeze(['leap', 'charge', 'burrow']);
/** The moves drawn on the user alone; the rest need a target. */
export const OWN_MOVES = Object.freeze(['roar', 'rise', 'wave', 'aside', 'song', 'cups', 'beast', 'sundial', 'sun1']);
/** The moves drawn on enemies only, and those drawn on friends only. */
export const FOE_MOVES = Object.freeze(['answer', 'lane', 'beast', 'drain', 'acid', 'blight', 'maw', 'swarm', 'gale', 'sun1', 'sun2', 'sun3']);
export const FRIEND_MOVES = Object.freeze(['plan', 'song']);
/** The moves that have nothing left to draw once every target is out of sight. */
export const AIMED_MOVES = Object.freeze(['swing', 'made', 'together', 'guard', 'mob', 'window', 'answer', 'plan', 'lane', 'lift', 'drain', 'acid', 'blight', 'maw', 'swarm', 'gale', 'sun2', 'sun3']);
/** The moves that hold on to someone, so they follow a token that is really moved meanwhile. */
export const FOLLOWING = Object.freeze(['song', 'lane', 'drain', 'sun2']);
/** The key a move pick is kept under in a look map. */
export const MOVE_KEY = 'move';

/** A pick that says to draw no move at all. */
export const NO_MOVE = 'none';
/** How an enemy can go when a hero drops it (endings.mjs). */
export const ENDINGS = Object.freeze(['stone', 'under', 'ash']);

/** How long each move plays, in seconds. */
export const MOVE_LENGTH = Object.freeze({ aside: 2.3, answer: 2.2, plan: 3.1, song: 5, lane: 2.9, cups: 3.1, beast: 3.3, lift: 3, sundial: 3, drain: 2.9, acid: 3, blight: 3.3, maw: 3.1, swarm: 3.6, gale: 2.5, sun1: 3.6, sun2: 3.5, sun3: 4.4,
  stone: 2.9, under: 3, ash: 3, land: 2.4, swing: 2.6, made: 3.3, together: 3.6, leap: 2.6, charge: 2.8, burrow: 3.3, wave: 2.6, guard: 2.9, roar: 2.8, rise: 3.2, mob: 2.4, shadow: 3.8, window: 3.3 });

/** Words in an ability's name that say what its user does, first match winning. */
const NAME_WORDS = [
  ['swarm', /\bswarms?\b(?! of spirits)|\bplague of (?:bats|rats|flies|locusts|insects|vermin)\b/i],
  ['drain', /\b(?:devour|drink|drain|siphon|steal)\w* (?:\w+ )?(?:souls?|blood|life|vitality|essence)\b|\bleech\b/i],
  ['maw', /\bengulf\w*|\bdevour\w*|\bswallow\w*|\bgulp\b|\bconsume\b|\bmaw\b/i],
  ['burrow', /\bburrow\w*|\btunnel\w*/i],
  ['charge', /\bcharg(?:e|es|ing)\b|\brush(?:es|ing)?\b|\btrampl\w*|\bstamped\w*|\bbarrel\w*|\boverrun\b/i],
  ['leap', /\bleap\w*|\bjump\w*|\bpounc\w*|\bdiv(?:e|es|ing)\b|\bvault\w*|\bbound\b|\bswoop\w*|\bflight\b|\bhop\b/i],
  ['roar', /\broar\w*|\bhowl\w*|\bscream\w*|\bshriek\w*|\bbellow\w*|\bwail\w*|\bscreech\w*|\bshout\w*|\bpower chord\b/i],
  ['rise', /\bsummon(?:s|ing)?\b|\bconjur\w*|\braise\w*|\brise\b|\barise\b|\bspawn\w*|\bcall(?:s|ed)? (?:forth|up)\b|\breinforcements?\b/i],
  ['song', /\bsong\b|\bballad\b|\blullaby\b|\bserenade\b|\banthem\b/i],
  ['gale', /\bgusts?\b|\bgales?\b|\bhurricanes?\b|\bwhirlwinds?\b/i],
];

/** Words in an ability's text, read only when its name says nothing. */
const TEXT_WORDS = [
  ['burrow', /\bburrows\b/i],
  ['charge', /\buses? the charge (?:main )?action\b/i],
  ['leap', /\b(?:jumps?|leaps?) (?:up to|into|onto|over|toward)\b/i],
  ['roar', /\bsonic damage\b|\b(?:lets? out|gives?|looses?) a (?:\w+ )?(?:roar|howl|scream|shriek|bellow)\b/i],
  ['rise', /\bsummons? (?:a|an|one|two|three|four|five|six|\d+|up to)\b|\bappears? in (?:an )?unoccupied\b/i],
];

/**
 * Words for what an ability does, read after everything above has nothing to
 * say. An unclear ability gets no move, so each of these asks for the whole
 * phrase the books use.
 */
const DEED_WORDS = [
  ['beast', /\b(?:animal|hybrid|beast) form\b|\btransforms? into an? (?:\w+ )?(?:wolf|bear|beast|panther|boar|lion|tiger)\b/i],
  ['cups', /\billusory (?:\w+ )?(?:duplicates?|copies|images?)\b|\bhallucinatory illusions? of\b|\b(?:turns?|becomes?|is|are) (?:both )?invisible\b/i],
  ['maw', /\btarget is swallowed\b|\buses Engulf\b/],
  ['drain', /\bregains? Stamina equal to (?:half )?(?:the|that) (?:\w+ )?damage\b|\bregains? Stamina equal to the amount\b/i],
  ['lane', /\btaunted\b/i],
  ['sundial', /\btakes? (?:an additional|another|an extra|their|its) turn\b|\b(?:additional|extra|second) (?:main action|turn)\b|\bhasted?\b/i],
  ['lift', /\bvertical (?:push|pull|slide)\b|\b(?:is|are) lifted\b|\blevitat\w+|\bgravity\b/i],
];
/** What an order does: someone else's move or strike, now. */
const ORDERS = /\b(?:targets?|ally|allies|them)\b[^.]{0,80}?\b(?:(?:can|may) (?:immediately )?(?:move(?! through)|shift|charge|make a (?:\w+ ){0,2}free strike|use (?:a|their|one) (?:\w+ )?signature)|shifts? up to|moves? up to|makes? a (?:\w+ ){0,2}free strike)\b/i;
/** What a reaction to one's own hurt does to it. */
const HALVED = /\b(?:takes? )?half (?:the |that )?(?:\w+ )?damage\b|\bdamage\b[^.]{0,30}\bhalved\b|\bhalves? (?:the|that) damage\b/i;
/** A strike given back to whoever set the reaction off. */
const BACK = /\b(?:free strike|strike|ability)\b[^.]{0,30}\b(?:against|on|targeting) (?:the )?(?:triggering|attacker|creature who|that (?:creature|enemy))/i;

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
 * @param {string[]} [info.keywords]  the ability's own
 * @param {number} [info.foes]  how many enemies the card names
 * @param {boolean} [info.rolled]  it has a power roll, so what its tiers say may not have happened
 * @returns {string|null}
 */
export function moveFor({ name = '', text = '', distanceType, damageTypes = [], type, onAlly = false, keywords = [], foes = 0, rolled = false } = {}) {
  const byName = named(NAME_WORDS, name);
  if (byName) return byName;
  if (damageTypes[0] === 'sonic') return 'roar';
  if (damageTypes[0] === 'holy') return 'window';
  const words = String(text ?? '');
  const said = named(DEED_WORDS, words), deed = rolled && ['cups', 'beast', 'sundial'].includes(said) ? null : said;
  const weapon = keywords.some((k) => String(k).toLowerCase() === 'weapon');
  if (String(type) === 'villain') return deed === 'beast' ? deed : 'shadow';
  if (damageTypes[0] === 'acid') return 'acid';
  if (damageTypes[0] === 'poison') return 'blight';
  if (keywords.some((k) => String(k).toLowerCase() === 'performance')) return 'song';
  const reaction = /trigger/i.test(String(type));
  if (reaction && onAlly && SHIELDS.test(words)) return 'guard';
  if (reaction && !onAlly && HALVED.test(words)) return 'aside';
  const byText = named(TEXT_WORDS, words);
  if (byText) return byText;
  if (String(distanceType) === 'burst' && /\bdamage\b/i.test(words) && QUAKES.test(`${name} ${words}`)) return 'wave';
  if (reaction && BACK.test(words)) return 'answer';
  if (onAlly && ORDERS.test(words)) return 'plan';
  if (deed) return deed;
  return foes > 1 && !weapon && ['burst', 'cube', 'line'].includes(String(distanceType)) && /\bpush/i.test(words) ? 'gale' : null;
}

/** Whether the spell guessed for these damage types is another element standing in: holy, sonic, acid and poison have none of their own. */
export function borrowed(damageTypes = []) {
  return ['holy', 'sonic', 'acid', 'poison'].includes(damageTypes[0]);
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

/** Which animals a swarm is made of, by its own name and its ability's. */
export function swarmKind(...names) {
  const s = names.join(' ');
  if (/\bbats?\b/i.test(s)) return 'bats';
  return /\b(?:fl(?:y|ies)|insects?|locusts?|wasps?|hornets?|bees?|beetles?|gnats?)\b/i.test(s) ? 'flies' : 'rats';
}

/** The light of a villain's black sun, the same for all three acts: by what the villain is. */
const SUNS = { ember: [1.7, 0.62, 0.18], bone: [1.35, 1.2, 0.95], blood: [1.6, 0.13, 0.09], drowned: [0.3, 0.95, 0.85] };
export function sunFor(keywords = []) {
  const s = keywords.join(' ').toLowerCase();
  if (/undead/.test(s)) return SUNS.bone;
  if (/demon|abyssal|devil|infernal|vampire/.test(s)) return SUNS.blood;
  return /aberration|voiceless|olothec|plant|fey|ooze|aquatic/.test(s) ? SUNS.drowned : SUNS.ember;
}

/**
 * Which act of the black sun a villain action is: a villain has an opener, one
 * that holds the crowd and a last one, kept in that order. Any other number of
 * them tells no story, so the shadow plays.
 * @param {{id: string, sort?: number}[]} actions  the villain's own
 * @param {string} id  the one used
 * @param {number} foes  how many enemies it names
 */
export function villainAct(actions, id, foes) {
  const at = [...actions].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)).findIndex((a) => a.id === id);
  return actions.length === 3 && at >= 0 && (at === 0 || foes) ? `sun${at + 1}` : 'shadow';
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
