/**
 * A Draw Steel companion takes its turn as part of its hero's turn, so in a
 * fight the pet and its hero share one initiative group. This plans the
 * groups from what the combat holds; the caller writes them.
 *
 * Rules: a pet already in a group stays where the GM put it; a hero in a
 * squad is left alone (squads are for minions); a hero in an ordinary group
 * takes the pet into it; an ungrouped hero and its ungrouped pets get a new
 * group together.
 */

/**
 * @param {object} p
 * @param {{id: string, actorId: string|null, groupId: string|null}[]} p.combatants
 * @param {{id: string, type: string}[]} p.groups
 * @param {{petActorId: string, heroActorId: string}[]} p.pets
 * @returns {{heroActorId: string, groupId: string|null, combatantIds: string[]}[]}
 *   groupId null means make a new group holding combatantIds (hero first).
 */
export function companionTurnPlan({ combatants = [], groups = [], pets = [] }) {
  const typeOf = new Map(groups.map((g) => [g.id, g.type]));
  const byHero = new Map();
  for (const { petActorId, heroActorId } of pets) {
    if (!petActorId || !heroActorId || petActorId === heroActorId) continue;
    const hero = combatants.find((c) => c.actorId === heroActorId);
    if (!hero) continue;
    const loose = combatants.filter((c) => c.actorId === petActorId && !c.groupId);
    if (!loose.length) continue;
    if (hero.groupId && typeOf.get(hero.groupId) !== 'base') continue;
    let step = byHero.get(heroActorId);
    if (!step) {
      step = { heroActorId, groupId: hero.groupId || null, combatantIds: hero.groupId ? [] : [hero.id] };
      byHero.set(heroActorId, step);
    }
    for (const c of loose) if (!step.combatantIds.includes(c.id)) step.combatantIds.push(c.id);
  }
  return [...byHero.values()].filter((s) => s.combatantIds.length > (s.groupId ? 0 : 1));
}
