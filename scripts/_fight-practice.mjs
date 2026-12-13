/**
 * Chronicle Sync - is an actor in a practice fight? (pure)
 *
 * A practice fight changes real sheets and puts them back when it ends, so
 * nothing it does is Chronicle's to hear: actor sync asks this before
 * pushing. Only a started fight counts; before round 1 the sheets are still
 * the real ones.
 */

/**
 * @param {{id?: string}|null} actor
 * @param {Iterable<object>} combats  Foundry Combat documents (or stand-ins).
 * @param {string} scope  The module's flag scope.
 */
export function inPracticeFight(actor, combats, scope) {
  if (!actor?.id) return false;
  for (const combat of combats ?? []) {
    if (!combat?.started) continue;
    const fight = combat.getFlag?.(scope, 'fight');
    if (!fight?.practice) continue;
    for (const c of combat.combatants ?? []) {
      if (c?.actor === actor || c?.actor?.id === actor.id) return true;
    }
  }
  return false;
}
