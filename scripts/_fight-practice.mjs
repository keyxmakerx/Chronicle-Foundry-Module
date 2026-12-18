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

/**
 * What ending a practice fight does to one creature's effects: the ones
 * gained in practice go, the ones it lost (taken off, saved against, run
 * out) come back as they were, and the ones it kept get their old ending
 * (and the start it is timed from) and on/off state back. Older snapshots hold only ids, so nothing can be
 * put back from them; those only lose what was gained.
 * @param {(string|{_id: string})[]} before  The snapshot: effect data, or ids.
 * @param {{id: string, duration?: object, start?: object, disabled?: boolean}[]} now
 * @returns {{remove: string[], add: object[], reset: object[]}}
 */
export function effectRestorePlan(before, now) {
  const kept = new Map();
  for (const e of before ?? []) {
    if (typeof e === 'string') kept.set(e, null);
    else if (e?._id) kept.set(e._id, e);
  }
  const present = new Set();
  const remove = [];
  const reset = [];
  for (const e of now ?? []) {
    if (!e?.id) continue;
    present.add(e.id);
    if (!kept.has(e.id)) { remove.push(e.id); continue; }
    const was = kept.get(e.id);
    if (!was) continue;
    const same = (k) => JSON.stringify(was[k] ?? null) === JSON.stringify(e[k] ?? null);
    if (!same('duration') || !same('start') || !!was.disabled !== !!e.disabled) {
      reset.push({ _id: e.id, duration: was.duration ?? {}, start: was.start ?? {}, disabled: !!was.disabled });
    }
  }
  const add = [...kept.values()].filter((e) => e && !present.has(e._id));
  return { remove, add, reset };
}

/** Is this combat a practice fight? Practice is the Director's alone: players are shown none of it. */
export function isPractice(combat, scope) {
  return !!combat?.getFlag?.(scope, 'fight')?.practice;
}

/** Is any practice fight set up or running? While one is, the Director's chat is for Directors only. */
export function practiceUnderway(combats, scope) {
  for (const c of combats ?? []) if (isPractice(c, scope)) return true;
  return false;
}

/** A chat message made during practice, which never reaches players or Chronicle. */
export function practiceMessage(message, scope) {
  return !!message?.flags?.[scope]?.practice;
}
