/**
 * The level 1 hero abilities' looks on the board: which look an ability
 * plays, which pick wins when someone has chosen one, each look's clock and
 * where it sits. No Foundry and no drawing here, so tools/test-spell-fx-level1.mjs
 * runs all of it. The pictures are _spell-fx-level1-shader.mjs; spell-fx.mjs
 * plays them.
 *
 * Four looks stand for the families of ability that no spell or blow draws:
 * mend (a Recovery spent on an ally), rally (an edge or a surge given to an
 * ally), judge (a mark or a judgment on an enemy) and mind (a psionic strike).
 * An ability is read by its name, then its words, and only when it plays no
 * spell and no blow; a psionic strike is the one exception, since psychic
 * damage would otherwise draw a shadow comet. Picks follow the order spells
 * use, under the key `level1` beside `spell` and `blow`.
 *
 * Like a blow, a look never moves a token: its shake and knock-back are the
 * drawing's own, kept small enough that what rides on the target stays on its disc.
 */

import { abilityLookKey, offered } from './_condition-variants.mjs';
import { strikeFrame } from './_spell-fx.mjs';
import { KNOCK_MAX, SHAKE_KEPT } from './_spell-fx-blow.mjs';

/** Every look a pick may name. */
export const LEVEL1_LOOKS = Object.freeze(['mend', 'rally', 'judge', 'mind']);
/** The looks that land on an ally; the rest land on an enemy. */
export const ALLY_LOOKS = Object.freeze(['mend', 'rally']);
/** The key a pick is kept under in a look map, beside `spell` and `blow`. */
export const LEVEL1_KEY = 'level1';
/** How long a look plays, in seconds; each fades out by 2.8 on its own clock. */
export const LEVEL1_LENGTH = 2.8;

/** A damage type that already draws a spell of its own. */
const ELEMENTAL_DAMAGE = /\b(?:fire|cold|lightning|sonic|holy|acid|poison|corruption) damage\b/i;

/** Words, first match winning, that name a family. Order matters: a mark outranks a rider's bane. */
const WORDS = [
  ['judge', /\bjudg(?:e|es|ed|ment)\b|\bmark(?:s|ed)?\b|\boverwatch\b/i],
  ['mend', /\bspends? (?:a |an |one |their |his |her |its |your )?recover(?:y|ies)\b|\bregains? (?:\d+|[a-z]+) stamina\b|\bheals?\b/i],
  ['rally', /\b(?:gains?|has|have|gets?) an edge\b|\bsurges?\b|\bfree strike\b/i],
];

/**
 * The look an ability plays, or null when it plays none. The ability must
 * play no spell and no blow (the caller asks those first), except a psionic
 * strike, which is the mind look. The caller finds the target.
 * @param {{keywords?: Iterable<string>, name?: unknown, text?: unknown, distanceType?: unknown}} info
 * @returns {string|null}
 */
export function level1For({ keywords = [], name = '', text = '', distanceType } = {}) {
  const words = new Set([...(keywords ?? [])].map((k) => String(k).toLowerCase()));
  // Psychic damage only: a psionic bolt of fire or cold keeps the element's own spell.
  if (words.has('psionic') && words.has('strike') && !words.has('weapon') && !words.has('area') && ['melee', 'ranged', 'meleeRanged'].includes(String(distanceType)) && /\bdamage\b/i.test(String(text)) && !ELEMENTAL_DAMAGE.test(String(text))) return 'mind';
  const named = (s) => WORDS.find(([, re]) => re.test(String(s ?? '')))?.[0] ?? null;
  const look = named(name) ?? named(text);
  // A boon lands on an ally, so an ability that never mentions one gives none.
  return look === 'rally' && !/\ball(?:y|ies)\b/i.test(String(text)) ? null : look;
}

/**
 * The look an ability plays, after every choice has had its say: the world's,
 * the campaign's default, the campaign's pick for this ability, then the
 * user's own (a hero's only when the campaign offers that look). A pick that
 * names no look is passed over, so a typo never plays another.
 * @param {string|null} base  what the ability itself suggests (level1For)
 * @param {object} [from]
 * @param {unknown[]} [from.abilityNames]
 * @param {{looks?: object|null, hero?: boolean}|null} [from.caster]
 * @param {object|null} [from.campaign]  Chronicle's `effect_looks`
 * @param {string} [from.worldLook]  the world's look ('auto' keeps the guess)
 * @returns {string|null}
 */
export function pickLevel1(base, { abilityNames = [], caster = null, campaign = null, worldLook } = {}) {
  if (!LEVEL1_LOOKS.includes(base)) return null;
  let out = base;
  const take = (v) => { if (typeof v === 'string' && LEVEL1_LOOKS.includes(v)) out = v; };
  take(worldLook);
  take(campaign?.defaults?.[LEVEL1_KEY]);
  const keys = abilityNames.map(abilityLookKey).filter(Boolean);
  for (const key of keys) take(campaign?.abilities?.[key]?.[LEVEL1_KEY]);
  const own = caster?.looks && typeof caster.looks === 'object' ? caster.looks : null;
  if (own) {
    for (const key of keys) {
      const v = own[key]?.[LEVEL1_KEY];
      if (LEVEL1_LOOKS.includes(v) && (!caster.hero || offered(campaign, LEVEL1_KEY, v))) take(v);
    }
  }
  return out;
}

/**
 * The page's own clocks: when the look lands, and the shake and knock-back
 * it gives what it draws on the target. The shaders' own constants are the
 * same numbers (the test checks).
 */
export const LEVEL1_CLOCKS = Object.freeze({
  mend: { hit: 0.86 },
  rally: { hit: 0.69 },
  judge: { hit: 0.82, shake: 3, shakeRate: 11, push: 4, pushRate: 7, wobble: 18 },
  mind: { hit: 0.6, shake: 2.4, shakeRate: 9, push: 6, pushRate: 6, wobble: 21 },
});

const clampKnock = (kb) => Math.max(-KNOCK_MAX, Math.min(KNOCK_MAX, kb));

/**
 * A look's clock at a moment of real time: the time its picture is drawn at,
 * how far what it draws on the target is driven back, and the shake.
 * @param {string} look  one of LEVEL1_LOOKS
 * @param {number} t  seconds since it began
 * @returns {{t: number, kb: number, shk: number[]}}
 */
export function level1Clock(look, t) {
  const o = LEVEL1_CLOCKS[look];
  const h = t - (o?.hit ?? 0);
  if (!o?.shake || h <= 0) return { t, kb: 0, shk: [0, 0] };
  const s = o.shake * Math.exp(-h * o.shakeRate) * SHAKE_KEPT;
  return { t, kb: clampKnock(o.push * Math.exp(-h * o.pushRate) * Math.sin(h * o.wobble)), shk: [s * Math.sin(t * 97), s * Math.cos(t * 113)] };
}

/**
 * Where a look sits: strikeFrame's numbers, with Ar the caster's real centre
 * (the floor marks stay off it). The caster's hand sits just off its edge, as
 * the page placed it, so a near ally still gets a thread from the hand.
 * @param {{org: number[], ppu: number, B: number[]}} geo  spellGeometry's answer
 * @param {number} height  the canvas height in backing pixels
 * @param {{caster?: number, target?: number}} [radii]
 */
export function level1Frame(geo, height, radii) {
  const f = strikeFrame(geo, height, radii);
  return { ...f, Ar: f.A };
}

/**
 * The frame's uniforms for one moment.
 * @param {ReturnType<typeof level1Frame>} frame
 * @param {ReturnType<typeof level1Clock>} clock
 */
export function level1Uniforms(frame, clock) {
  return { A: frame.A, B: frame.B, D: frame.D, F: frame.F, Ar: frame.Ar, uOrg: frame.uOrg, uPx: frame.uPx, rA: frame.rA, rB: frame.rB, t: clock.t, kb: clock.kb, shk: clock.shk };
}
