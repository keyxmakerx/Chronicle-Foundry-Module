/**
 * Chronicle Sync - Draw Steel's critical hit, as a pure rule.
 *
 * A critical hit is a natural 19 or 20 (the two d10, before modifiers) on an
 * ability roll made as a main action. Maneuvers, tests and every other power
 * roll never crit, whatever the dice show. Some abilities crit lower: a
 * talent's ability that says "critical hit on a natural 17 or higher" while
 * the talent is strained. Draw Steel's own `isCritical` ignores the action
 * type, so everything here asks the ability instead.
 *
 * Plain data in, plain data out; the Foundry reads are in crit-rule.mjs.
 * tools/test-crit-rule.mjs runs it.
 */

/** The natural number a critical needs unless something lowers it. */
export const CRIT_THRESHOLD = 19;

/** The lowest a threshold can go: two d10 total at least 2. */
const MIN_THRESHOLD = 2;

/** Tag Chronicle's crit rule gates on, sent for a roll made as a main action. */
export const MAIN_ACTION_TAG = 'main-action';

/** Ability action types that are a main action ("action" is the old name for "main"). */
export function isMainActionType(type) {
  return type === 'main' || type === 'action';
}

/**
 * The natural total of a power roll: its first die term, active dice only, no
 * modifiers. A Roll or its plain JSON; null when there is no die term.
 */
export function naturalOf(roll) {
  const terms = Array.isArray(roll?.dice) && roll.dice.length ? roll.dice : (Array.isArray(roll?.terms) ? roll.terms : []);
  const term = terms.find((t) => Array.isArray(t?.results));
  if (!term) return null;
  let sum = 0;
  for (const r of term.results) {
    if (r?.active === false || r?.discarded || r?.rerolled) continue;
    sum += Number(r?.result) || 0;
  }
  return sum;
}

/** Whether a roll is an ability roll, and its ability's uuid. */
export function abilityOf(roll) {
  const o = roll?.options;
  return o?.type === 'ability' && typeof o.ability === 'string' && o.ability ? o.ability : null;
}

/**
 * The lower number an ability's own text names ("the ability roll scores a
 * critical hit on a natural 17 or higher"), or null.
 * @param {string} text  the ability's text, tags allowed
 */
export function loweredThresholdIn(text) {
  const plain = String(text ?? '').replace(/<[^>]*>/g, ' ');
  const m = /critical hit on a natural (\d{1,2}) or higher/i.exec(plain);
  return m ? Number(m[1]) : null;
}

/**
 * Whether a power roll is a critical hit.
 * @param {object} p
 * @param {number|null} p.natural  the roll's natural total
 * @param {string} [p.rollType]  the roll's `options.type`
 * @param {number} [p.criticalThreshold]  the roll's `options.criticalThreshold`
 * @param {string} [p.actionType]  the ability's `system.type`
 * @param {string} [p.abilityText]  the ability's text, for a lowered number
 * @param {boolean} [p.strained]  the actor is strained
 * @returns {{critical: boolean, threshold: number}}
 */
export function critVerdict({ natural, rollType, criticalThreshold, actionType, abilityText, strained } = {}) {
  let threshold = Number(criticalThreshold) > 0 ? Number(criticalThreshold) : CRIT_THRESHOLD;
  const lowered = strained ? loweredThresholdIn(abilityText) : null;
  if (lowered !== null && lowered < threshold) threshold = lowered;
  threshold = Math.max(MIN_THRESHOLD, threshold);
  const critical = rollType === 'ability' && isMainActionType(actionType)
    && Number.isFinite(natural) && natural !== null && natural >= threshold;
  return { critical, threshold };
}

/**
 * One verdict per die result across a message's rolls, in the order the 3D
 * dice read them: the two d10 of a critical roll are 'succ', every other die
 * ''. `isCritical` judges one roll.
 * @param {object[]} rolls  plain roll data
 * @param {(roll: object) => boolean} isCritical
 */
export function dieVerdicts(rolls, isCritical) {
  const out = [];
  for (const roll of Array.isArray(rolls) ? rolls : []) {
    const crit = safely(isCritical, roll);
    let first = true;
    for (const term of Array.isArray(roll?.terms) ? roll.terms : []) {
      const results = Array.isArray(term?.results) ? term.results : [];
      const pair = crit && first && Number(term?.faces) === 10 && results.length === 2;
      if (results.length) first = false;
      for (const r of results) out.push(pair && r?.active !== false && !r?.discarded ? 'succ' : '');
    }
  }
  return out;
}

function safely(fn, arg) {
  try {
    return !!fn(arg);
  } catch {
    return false;
  }
}

/**
 * The `critTags` a relayed roll carries: the main-action tag for an ability
 * roll whose ability is a main action, nothing for any other roll.
 * @param {object} roll
 * @param {(abilityUuid: string) => string|undefined} abilityTypeOf
 * @returns {string[]|undefined}
 */
export function critTagsFor(roll, abilityTypeOf) {
  const uuid = abilityOf(roll);
  if (!uuid || typeof abilityTypeOf !== 'function') return undefined;
  try {
    return isMainActionType(abilityTypeOf(uuid)) ? [MAIN_ACTION_TAG] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The words under a critical roll. `name` is who acts; a lowered threshold
 * leads, as "Critical hit on 17."
 * @param {{threshold: number}} verdict
 * @param {(key: string, data?: object) => string} t  localizer
 */
export function critNote(verdict, name, t) {
  const lead = verdict.threshold < CRIT_THRESHOLD ? `${t('CHRONICLE.Crit.Lowered', { n: verdict.threshold })} ` : '';
  return lead + t('CHRONICLE.Crit.Note', { name });
}
