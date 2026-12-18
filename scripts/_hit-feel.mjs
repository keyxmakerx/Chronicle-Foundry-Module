/**
 * Pure rules for the hit on a token when Draw Steel applies damage: how much
 * damage the update dealt, how hard the hit plays, and which way the target
 * rocks. Strength comes only from the roll everyone saw in chat (its tier and
 * whether it was a critical), never from Stamina, because a monster's
 * Stamina bar may be hidden or deliberately wrong.
 */

/**
 * The damage an actor update dealt, worked out the way Draw Steel works out
 * the number it floats over the token. 0 for anything that isn't damage.
 * @param {object} changed  the update's changes
 * @param {object} options  the update's options (Draw Steel puts `ds` there)
 */
export function damageFromUpdate(changed, options) {
  const lost = staminaLost(changed, options);
  return lost > 0 ? lost : 0;
}

/** The Stamina an actor update gave back (a heal), worked out the same way. */
export function healFromUpdate(changed, options) {
  const lost = staminaLost(changed, options);
  return lost < 0 ? -lost : 0;
}

function staminaLost(changed, options) {
  const before = options?.ds?.previousStamina;
  const stamina = changed?.system?.stamina;
  if (!before || !stamina) return 0;
  const value = Number(stamina.value ?? before.value) || 0;
  const temp = Number(stamina.temporary ?? before.temporary) || 0;
  return ((Number(before.value) || 0) - value) + ((Number(before.temporary) || 0) - temp);
}

/** The damage a minion squad update dealt, as Draw Steel reports it. */
export function damageFromSquadUpdate(options) {
  const diff = Number(options?.ds?.staminaDiff) || 0;
  return diff > 0 ? diff : 0;
}

/** The Stamina a minion squad update gave back. */
export function healFromSquadUpdate(options) {
  const diff = Number(options?.ds?.staminaDiff) || 0;
  return diff < 0 ? -diff : 0;
}

/**
 * The tier and critical of the power roll behind a hit, or null when there
 * is none or this person can't see it (a GM's private roll must not show
 * through how hard the hit plays). Draw Steel keeps each roll in a part of
 * the chat message, and its damage origin names that part; a message with
 * targets has one part per target, so the tier is the target's own.
 * @param {object} message  a Draw Steel ChatMessage, or null
 * @param {object} origin  Draw Steel's damage origin ({messageId, partId})
 * @param {object} actor  the actor that took the damage
 * @param {(roll: object) => boolean} [judge]  whether a power roll is a critical
 *   hit (crit-rule.mjs); without it nothing is, rather than trusting Draw
 *   Steel's `isCritical`, which ignores the action type
 */
export function rollResult(message, origin, actor, judge) {
  const system = message?.system;
  const parts = system?.parts;
  if (!parts || message.isContentVisible === false) return null;
  const part = (origin?.partId && parts.get?.(origin.partId)) || null;
  if (part) {
    if (part.isContentVisible === false) return null;
    const tier = Number(part.tier);
    if (!(tier >= 1 && tier <= 3)) return null;
    const critical = typeof judge === 'function' && (part.rolls ?? []).some((roll) => judge(roll) === true);
    return { tier, critical };
  }
  // Damage applied without naming its part: Draw Steel's own lookup, no critical.
  const anyPart = parts.find?.((p) => p.type === 'targetResult' || p.type === 'abilityResult');
  if (anyPart?.isContentVisible === false) return null;
  const tier = Number(system.tierFor?.(actor));
  return tier >= 1 && tier <= 3 ? { tier, critical: false } : null;
}

const STRENGTH = {
  1: { holdMs: 50, push: 3 },
  2: { holdMs: 80, push: 6 },
  3: { holdMs: 110, push: 10 },
};

/**
 * How hard the hit plays. A roll nobody could see plays as a middling hit
 * with no critical ring, so it reveals nothing.
 * @param {{tier: number, critical: boolean}|null} result
 */
export function hitStrength(result) {
  const tier = result?.tier >= 1 && result?.tier <= 3 ? result.tier : 2;
  const critical = !!result?.critical;
  const base = STRENGTH[critical ? 3 : tier];
  return { tier: result ? tier : null, critical, holdMs: base.holdMs, push: base.push };
}

/**
 * What plays at a motion level: Full plays the hold, flash, rock and ring;
 * Calm only a soft flash; Off nothing.
 * @param {'full'|'calm'|'off'} motion
 */
export function hitPlan(motion) {
  if (motion === 'off') return null;
  if (motion === 'calm') return { flash: 'soft', rock: false, ring: false };
  return { flash: 'bright', rock: true, ring: true };
}

/**
 * What a heal plays at a motion level: Full a green glow that rises off the
 * token, Calm the glow held in place and faded, Off nothing. A heal never
 * rocks the token: it is relief, not impact.
 * @param {'full'|'calm'|'off'} motion
 */
export function healPlan(motion) {
  if (motion === 'off') return null;
  return { rise: motion !== 'calm' };
}

/**
 * Which way and how far the target rocks: away from the attacker, or
 * straight back (up the screen) when the attacker isn't on this scene.
 * @param {{x: number, y: number}|null} from  the attacker's centre
 * @param {{x: number, y: number}} to  the target's centre
 * @param {number} distance  in canvas pixels
 */
export function rockVector(from, to, distance) {
  const dx = from ? to.x - from.x : 0;
  const dy = from ? to.y - from.y : -1;
  const len = Math.hypot(dx, dy);
  if (!len) return { x: 0, y: -distance };
  return { x: (dx / len) * distance, y: (dy / len) * distance };
}

/** The colour of each result, the same as the sheet's fills; a critical is gold. */
export const HIT_COLOURS = { 1: '#c85a4f', 2: '#c9a04a', 3: '#5fae5a', critical: '#f0d9a8', none: '#ffffff' };

/** A heal's green, the light green Draw Steel floats a heal's number in. */
export const HEAL_COLOUR = '#90ee90';

export function hitColour(strength) {
  if (strength?.critical) return HIT_COLOURS.critical;
  return HIT_COLOURS[strength?.tier] ?? HIT_COLOURS.none;
}
