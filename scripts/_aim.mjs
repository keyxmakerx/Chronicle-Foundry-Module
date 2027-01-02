/**
 * Chronicle Sync - ability then target (pure)
 *
 * "I use this ability": the creatures it can reach light up and a click
 * picks one. This reads an ability's own distance and target fields (Draw
 * Steel's `system.distance` and `system.target`) into a plan, measures in
 * squares the way the rules do (from the nearest square each creature takes
 * up, diagonals counting as one), and says who a click may pick.
 */

const REACH_TYPES = new Set(['melee', 'ranged', 'meleeRanged']);
const KINDS = {
  creature: { others: 'any', self: false },
  creatureObject: { others: 'any', self: false },
  enemy: { others: 'enemy', self: false },
  enemyObject: { others: 'enemy', self: false },
  ally: { others: 'ally', self: false },
  selfOrAlly: { others: 'ally', self: true },
  selfOrCreature: { others: 'any', self: true },
};

/**
 * How an ability picks its targets, or null when it is not a "pick N within
 * reach" ability (self, areas, "each creature", no power roll).
 * @param {{power?: {roll?: {enabled?: boolean}}, distance?: object, target?: object}} system
 * @param {{anyUse?: boolean}} [opts]  true also takes an ability with no roll of its own
 * @returns {{count: number, reach: number, others: string, self: boolean}|null}
 */
export function aimPlan(system, { anyUse = false } = {}) {
  if (!system || (!anyUse && !system.power?.roll?.enabled)) return null;
  const d = system.distance ?? {};
  const kind = KINDS[system.target?.type];
  const count = Number(system.target?.value);
  if (!REACH_TYPES.has(d.type) || !kind || !Number.isInteger(count) || count < 1) return null;
  const primary = Number(d.primary) || 0;
  const secondary = Number(d.secondary) || 0;
  const reach = d.type === 'meleeRanged' ? Math.max(primary, secondary) : primary;
  if (!(reach >= 1)) return null;
  return { count, reach, ...kind };
}

/**
 * Squares between two creatures' spaces: the gap between their nearest
 * squares, a diagonal counting as one; next to each other is 1.
 * @param {{x: number, y: number, w: number, h: number}} a  Grid column and row of the top-left square, and size in squares.
 * @param {{x: number, y: number, w: number, h: number}} b
 */
export function squaresBetween(a, b) {
  const gap = (s1, l1, s2, l2) => Math.max(0, s2 - (s1 + l1 - 1), s1 - (s2 + l2 - 1));
  const dx = gap(a.x, Math.max(1, a.w), b.x, Math.max(1, b.w));
  const dy = gap(a.y, Math.max(1, a.h), b.y, Math.max(1, b.h));
  return Math.max(dx, dy);
}

/**
 * Who a click may pick, and how each token looks while picking.
 * @param {{count: number, reach: number, others: string, self: boolean}} plan
 * @param {{self: boolean, sameSide: boolean, neutral: boolean, squares: number}} c
 * @returns {'pick'|'far'|null}  null: not one this ability can target.
 */
export function aimLook(plan, c) {
  if (c.self) return plan.self ? 'pick' : null;
  if (plan.others === 'enemy' && (c.sameSide || c.neutral)) return null;
  if (plan.others === 'ally' && !c.sameSide) return null;
  return c.squares <= plan.reach ? 'pick' : 'far';
}

/**
 * The centre of every square a creature takes up, in pixels. An area hits a
 * creature when any of these lies inside it, so a big creature with one
 * square in a burst is in the burst.
 * @param {{x: number, y: number, w: number, h: number}} space  As for squaresBetween.
 * @param {number} size  Pixels per square.
 */
export function squareCentres(space, size) {
  const out = [];
  for (let i = 0; i < Math.max(1, space.w); i += 1) {
    for (let j = 0; j < Math.max(1, space.h); j += 1) {
      out.push({ x: (space.x + i + 0.5) * size, y: (space.y + j + 0.5) * size });
    }
  }
  return out;
}
